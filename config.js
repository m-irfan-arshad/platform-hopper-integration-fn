const config = {
    app: {
        projectId: 'mt-hp-s-dev',
        cloudRegion: 'us-east4',
        datasetId: 'datastore',
        fhirStoreId: 'finalFhirStore',
        googleAuthUrl: 'https://www.googleapis.com/auth/cloud-platform',
        secretName: 'hopperIntegration'
    },
    dbCredentials: {
        databaseName: 'postgres',
        host: '/cloudsql/mt-hp-s-dev-b7e1:us-east4:hopper-db-dev',
        username: 'postgres',
    }
};

module.exports = config;