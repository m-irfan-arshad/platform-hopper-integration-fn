const { GoogleAuth } = require('google-auth-library');
const { Pool } = require('pg');
const { SecretManagerServiceClient } = require('@google-cloud/secret-manager');
const config = require('./config');

async function accessSecret() {
  const { app: { secretName, projectId } } = config;

  const client = new SecretManagerServiceClient();

  // Access the secret.
  const [accessResponse] = await client.accessSecretVersion({
    name: `projects/${projectId}/secrets/${secretName}/versions/latest`,
  });

  const responsePayload = accessResponse.payload.data.toString('utf8');
  return responsePayload;
}
async function getFhirResource (fhirResourceType, fhirResourceId) {
  let response;
  const { app: { projectId, cloudRegion, datasetId, fhirStoreId, googleAuthUrl } } = config;

  const auth = new GoogleAuth({
    scopes: googleAuthUrl,
  });

  const resourceType = fhirResourceType;
  const resourceId = fhirResourceId;
  const urlGet = `https://healthcare.googleapis.com/v1/projects/${projectId}/locations/${cloudRegion}/datasets/${datasetId}/fhirStores/${fhirStoreId}/fhir/${resourceType}/${resourceId}`;

  const client = await auth.getClient();

  try {
    response = await client.request({ url: urlGet, method: 'GET' });
    const resource = response.data;
    console.log(`Resource found: ${JSON.stringify(resource)}`);
    return resource;
  }
  catch(error) {
    throw new Error('error getting fhir resource', JSON.stringify(error));
  }
};

function extractPatientFields(patientResource) {
  let mrn;
  let home;
  let mobile;

  patientResource.identifier.forEach((function(resource) {
    if (resource.type.coding[0].code === 'MRN') {
      mrn = resource.value;
    }
  }));

  patientResource.telecom.forEach((function(resource) {
    if (resource.system === 'phone' && resource.use === "home") {
      home = resource.value;
    } 
    if (resource.system === 'phone' && resource.use === "mobile") {
      mobile = resource.value;
    } 
  }));
 
  const row = [patientResource.id, patientResource.name[0].given[0], patientResource.name[0].family, mrn, formatAddress(patientResource.address[0]), mobile, home, patientResource.birthDate];
  return row;
}

function extractEncounterFields(encounterResource) {
  encounterResource.class.forEach((function(resource) {
    if (resource.coding[0].code === '') { // TODO: actual parsing of encounter
      mrn = resource.value;
    }
  }));
  return [encounterResource.class]
}

async function extractAppointmentFields(appointmentResource, pool) {
  let providerName;
  let patientId;
  let locationName;

  try {
    await Promise.all(appointmentResource.participant.map(async (resource) => {
      if (resource.actor) {
        const resourceType = resource.actor.reference.split('/')[0];
        const resourceId = resource.actor.reference.split('/')[1];
  
        if (resourceType === 'Patient') {
          patientId = await pool.query("SELECT patient_id FROM patients WHERE fhir_resource_id = $1;", [resourceId]);
          patientId = patientId.rows[0].patient_id;  
        }
  
        if (resourceType === 'Location') {
          console.log("getting location object")
          const locationObject = await getFhirResource('Location', resourceId);
          locationName = locationObject.name;
        }
  
        if (resourceType === 'Practitioner') {
          if (resource.type[0].coding[0].display === 'Primary') {
            const providerObject = await getFhirResource('Practitioner', resourceId);
            providerName = providerObject.name[0].family + ', ' + providerObject.name[0].given[0];
          }
        }
      }
    }));
  } catch (err) {
    throw new Error("Something went badly wrong! ", err);
  }
  
  const row = [appointmentResource.id, patientId, appointmentResource.start, providerName, locationName];
  return row;
}

async function updateDB(fhirResource, fhirResourceType) {
  const { dbCredentials: { databaseName, host, username } } = config;

  const password = await accessSecret();

  const credentials = {
    user: username,
    host: host,
    database: databaseName,
    password: password,
  };

  const pool = new Pool(credentials);
  let values;
  let query;

  switch(fhirResourceType) {
    case 'Patient': 
      values = extractPatientFields(fhirResource);
      query = `INSERT INTO patients (fhir_resource_id, first_name, last_name, mrn, address, mobile_phone, home_phone, date_of_birth, create_time, update_time)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
        ON CONFLICT (fhir_resource_id) DO UPDATE SET (fhir_resource_id, first_name, last_name, mrn, address, mobile_phone, home_phone, date_of_birth, create_time, update_time)
        = ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())`;

      break;
    case 'Appointment': 
      values = await extractAppointmentFields(fhirResource, pool);
      query = `INSERT INTO cases (fhir_resource_id, patient_id, procedure_date, provider_name, location_name, create_time, update_time)
        VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
        ON CONFLICT (fhir_resource_id) DO UPDATE SET (fhir_resource_id, patient_id, procedure_date, provider_name, location_name, create_time, update_time)
        = ($1, $2, $3, $4, $5, NOW(), NOW())`;
      break;
    case 'Encounter':
      values = extractEncounterFields(fhirResource)
      query = `UPDATE cases (admission_type) = ($1)`

    default:
      console.log('err fhir resource was:', fhirResourceType)
      break;
  }


  await pool.connect().then(client => {
      return client.query(query, values)
          .then(() => {
              client.release();
          })
          .catch(e => {
              client.release();
              console.log(e.stack);
          })
  }).finally(() => pool.end());

  return pool;
}

exports.helloPubSub = (event, context) => {  
  let data = event.data;
  let buff = Buffer.from(data, 'base64');
  let text = buff.toString('ascii');

  const fhirResourceType = text.split('/')[9];
  const fhirResourceId = text.split('/')[10];
  const fhirResourcePromise = getFhirResource(fhirResourceType, fhirResourceId);

  fhirResourcePromise.then((fhirResourceJSON) =>  updateDB(fhirResourceJSON, fhirResourceType));    
};

/* Helper Funcs */

function formatAddress(address) {
  return "" + address.line[0] + " " + address.city + ", " + address.state + ", " + address.postalCode;
}

