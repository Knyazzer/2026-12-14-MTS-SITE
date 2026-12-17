ALTER TABLE mail_jobs
  ADD COLUMN request_id uuid,
  ADD COLUMN provider_job_id text,
  ADD COLUMN provider_status text,
  ADD COLUMN provider_reason text,
  ADD COLUMN provider_http integer,
  ADD COLUMN provider_code integer,
  ADD COLUMN provider_at bigint,
  ADD COLUMN recipient_smtp_code integer,
  ADD COLUMN finished_at bigint;

CREATE UNIQUE INDEX mail_provider_job ON mail_jobs (provider_job_id) WHERE provider_job_id IS NOT NULL;
CREATE INDEX mail_request_id ON mail_jobs (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX mail_diagnostics_latest ON mail_jobs (created DESC);

CREATE TABLE map_votes (
  author text PRIMARY KEY,
  city integer NOT NULL CHECK (city >= 0),
  region integer NOT NULL CHECK (region BETWEEN 0 AND 7),
  fx integer NOT NULL CHECK (fx BETWEEN 0 AND 14)
);
