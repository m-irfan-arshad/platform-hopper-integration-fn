const { GoogleAuth } = require('google-auth-library');
const { Pool } = require('pg');
const { SecretManagerServiceClient } = require('@google-cloud/secret-manager');
const config = require('./config');

async function accessSecret() {
  const { app: { secretName } } = config;

  const client = new SecretManagerServiceClient();

  // Access the secret.
  const [accessResponse] = await client.accessSecretVersion({
    name: `projects/medtel-349114/secrets/${secretName}/versions/latest`,
  });

  const responsePayload = accessResponse.payload.data.toString('utf8');
  console.info(`Payload: ${responsePayload}`);
  return responsePayload;
}
async function getFhirResource (fhirResourceType, fhirResourceId) {
  console.log("inside getFhirResource")
  const { app: { projectId, cloudRegion, datasetId, fhirStoreId, googleAuthUrl } } = config;

  const auth = new GoogleAuth({
    scopes: googleAuthUrl,
  });

  const resourceType = fhirResourceType;
  const resourceId = fhirResourceId;
  const urlGet = `https://healthcare.googleapis.com/v1/projects/${projectId}/locations/${cloudRegion}/datasets/${datasetId}/fhirStores/${fhirStoreId}/fhir/${resourceType}/${resourceId}`;

  const client = await auth.getClient();
  const response = await client.request({ url: urlGet, method: 'GET' });
  const resource = response.data;
  console.log(`Resource found: ${JSON.stringify(resource)}`);
  return resource;
};

module.exports.getFhirResource = getFhirResource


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

async function extractAppointmentFields(appointmentResource, credentials) {

  let procedureUnit;
  let location;
  let fhirId;
  let proceduralistId;
  let patientId;
  let surgicalAssistance = [];

  appointmentResource.participant.forEach((function(resource) {
    const resourceType = resource.actor.reference.split('/')[0];
    const resourceId = resource.actor.reference.split('/')[1]
    if (resourceType === 'Location') {
      procedureUnit = resource.actor.name;
      resource.actor.contact.forEach(contactResource=>{
        if ("address" in contactResource) {
          location = formatAddress(contactResource.address)
        }
      })
      location
    }

    if (resourceType === 'Patient') {
      fhirId = resourceId;
    }

    if (resourceType === 'Practitioner') {
      if (resource.type[0].coding[0].display === 'Primary') {
        proceduralistId = resourceId;
      } else {
        surgicalAssistance.push(resource)
      }
    }

  }));


  if (fhirId) {
    const pool = new Pool(credentials);
    patientId = await pool.query("SELECT patient_id FROM patients WHERE fhir_resource_id = $1;", fhirId).rows[0];
    await pool.end();
  }
  
 
  const row = [patientId, appointmentResource.start, location, proceduralistId, surgicalAssistance, appointmentResource.reason, procedureUnit];
  return row;
}

async function updateDB(fhirResource, fhirResourceType) {
  const { dbCredentials: { databaseName, host, username } } = config;

  const password = await accessSecret();

  console.log("Password: ", password)

  const credentials = {
    user: username,
    host: host,
    database: databaseName,
    password: password,
  };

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
      values = extractAppointmentFields(fhirResource, credentials);
      query = `INSERT INTO cases (patient_id, procedure_date, procedure_location, proceduralist_id, surgical_assistance, "procedures", procedure_unit, create_time, update_time)
        VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
        ON CONFLICT (fhir_resource_id) DO UPDATE SET (patient_id, procedure_date, procedure_location, proceduralist_id, surgical_assistance, "procedures", procedure_unit, create_time, update_time)
        = ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())`;
      break;
    case 'Encounter':
      values = extractEncounterFields(fhirResource)
      query = `UPDATE cases (admission_type) = ($1)`

    default:
      console.log('err fhir resource was:', fhirResourceType)
      break;
  }


  const pool = new Pool(credentials);
  await pool.connect().then(client => {
      return client.query(query, values)
          .then(res => {
              client.release();
              console.log('response',res);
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

