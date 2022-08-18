const config = {
    app: {
        projectId: 'medtel-349114',
        cloudRegion: 'us-east4',
        datasetId: 'datastore',
        fhirStoreId: 'adamStore',
        googleAuthUrl: 'https://www.googleapis.com/auth/cloud-platform',
        secretName: 'hopperIntegrationFn'
    },
    dbCredentials: {
        databaseName: 'postgres',
        host: '/cloudsql/medtel-349114:us-east4:instance1',
        username: 'postgres',
    }
};

module.exports = config;