DROP TABLE IF EXISTS patients CASCADE;
DROP TABLE IF EXISTS cases;

CREATE TABLE patients (
   patient_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
   fhir_resource_id TEXT UNIQUE,
   first_name TEXT,
   last_name TEXT,
   mrn TEXT,
   "address" TEXT,
   mobile_phone TEXT,
   home_phone TEXT,
   date_of_birth DATE,
   create_time TIMESTAMP,
   update_time TIMESTAMP
);

CREATE TABLE cases (
   case_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
   patient_id INT references patients,
   procedure_date TIMESTAMP not NULL,
   procedure_location TEXT not NULL,
   proceduralist_id TEXT,
   special_needs JSONB,
   length_of_surgery INTERVAL,
   case_comments TEXT,
   surgical_assistance JSONB,
   anesthesia_notes TEXT,
   admission_type TEXT,
   "procedures" JSONB,
   service_line JSONB,
   procedure_unit TEXT,
   create_time TIMESTAMP,
   update_time TIMESTAMP,
   update_user TEXT
);