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

async function updateDB(fhirResource) {
  const { dbCredentials: { databaseName, host, username } } = config;

  const password = await accessSecret();

  const credentials = {
    user: username,
    host: host,
    database: databaseName,
    password: password,
  };

   const text = `INSERT INTO appointments (id, appointmentStart, appointmentStatus, json) VALUES ($1, $2, $3, $4)`;
   const values = [fhirResource.id, fhirResource.start, fhirResource.status, JSON.stringify(fhirResource)];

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
};

