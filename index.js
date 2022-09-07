const { GoogleAuth } = require('google-auth-library');
const { Pool } = require('pg');
//const { SecretManagerServiceClient } = require('@google-cloud/secret-manager');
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

async function getFhirResource(fhirResourceType, fhirResourceId) {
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

function extractPatientFields(fhirResource) {
  let mrn;
  let home;
  let mobile;

  fhirResource.identifier.forEach((function(resource) {
    if (resource.type.coding[0].code === 'MRN') {
      mrn = resource.value;
    }
  }));

  fhirResource.telecom.forEach((function(resource) {
    if (resource.system === 'phone' && resource.use === "home") {
      home = resource.value;
    } 
    if (resource.system === 'phone' && resource.use === "mobile") {
      mobile = resource.value;
    } 
  }));
 
  const row = [fhirResource.id, fhirResource.name[0].given[0], fhirResource.name[0].family, mrn, fhirResource.address[0].city, mobile, home, fhirResource.birthDate]; //come back to address and how we want to store it

  return row;
}

async function updateDB(fhirResource, fhirResourceType) {
  const { dbCredentials: { databaseName, host, username, password } } = config;

  //const password = await accessSecret();

  const credentials = {
    user: username,
    host: host,
    database: databaseName,
    password: password,
  };

  let values;

  switch(fhirResourceType) {
    case 'Patient': 
      values = extractPatientFields(fhirResource);
      break;
    case 'Appointment': 
      //values = extractAppointmentFields(fhirResource);
      break;
    default:
      console.log('err fhir resource was:', fhirResourceType)
      break;
  }

  //const values = extractPatientFields(fhirResource);

  const text = `INSERT INTO patients (fhir_resource_id, first_name, last_name, mrn, address, mobile_phone, home_phone, date_of_birth, create_time, update_time)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
  ON CONFLICT (fhir_resource_id) DO UPDATE SET (fhir_resource_id, first_name, last_name, mrn, address, mobile_phone, home_phone, date_of_birth, create_time, update_time)
  = ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())`;
  

  const pool = new Pool(credentials);
  await pool.connect().then(client => {
      return client.query(text, values)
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

