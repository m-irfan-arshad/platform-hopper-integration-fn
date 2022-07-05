const { GoogleAuth } = require('google-auth-library');
const { Pool } = require('pg');

async function getFhirResource(fhirResourceType, fhirResourceId) {
  const auth = new GoogleAuth({
    scopes: 'https://www.googleapis.com/auth/cloud-platform',
  });

  const projectId = 'medtel-349114';
  const cloudRegion = 'us-central1';
  const datasetId = 'datastore';
  const fhirStoreId = 'adamStore';
  const resourceType = fhirResourceType;
  const resourceId = fhirResourceId;
  const urlGet = `https://healthcare.googleapis.com/v1/projects/${projectId}/locations/${cloudRegion}/datasets/${datasetId}/fhirStores/${fhirStoreId}/fhir/${resourceType}/${resourceId}`;

  const client = await auth.getClient();
  const response = await client.request({ url: urlGet, method: 'GET' });
  const resource = response.data;
  console.log(`Resource found: ${JSON.stringify(resource)}`);
  return resource;
};

async function updateDB(fhirResource) {
  const databaseName = "postgres";
  const instanceName = "medtel-349114:us-east1:instance1";
  const username = "postgres";
  const password = "password";

  const credentials = {
    user: username,
    host: `/cloudsql/${instanceName}`,
    database: databaseName,
    password: password,
  };

   const text = `INSERT INTO appointments (id, appointmentStart, appointmentStatus, json) VALUES ($1, $2, $3, $4)`;
   const values = [fhirResource.id, fhirResource.start, fhirResource.status, JSON.stringify(fhirResource)]; //eventually grab PatientId from actor/reference but which actor do we use?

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

  fhirResourcePromise.then((fhirResourceJSON) =>  updateDB(fhirResourceJSON));    
  //create transform function to flatten out the json object as best as we can
};

