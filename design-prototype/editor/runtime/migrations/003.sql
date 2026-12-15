CREATE TABLE participant_cities (
  email text PRIMARY KEY,
  city integer NOT NULL
);
CREATE TABLE site_documents (
  kind text PRIMARY KEY,
  name text NOT NULL,
  file bytea NOT NULL
);
