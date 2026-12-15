CREATE TABLE mail_jobs (
  id uuid PRIMARY KEY,
  visitor text NOT NULL,
  code_hash text NOT NULL,
  payload bytea,
  state text NOT NULL CHECK (state IN ('queued', 'sending', 'sent', 'failed', 'expired')),
  reason text,
  created bigint NOT NULL,
  expires bigint NOT NULL CHECK (expires > created),
  due bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 4),
  CHECK ((state IN ('queued', 'sending')) = (payload IS NOT NULL))
);
CREATE INDEX mail_pending ON mail_jobs (due, created) WHERE state = 'queued';
CREATE INDEX mail_sending ON mail_jobs (due) WHERE state = 'sending';
CREATE INDEX mail_visitor ON mail_jobs (visitor) WHERE state = 'queued';
CREATE INDEX mail_depth ON mail_jobs (created) WHERE state IN ('queued', 'sending');
CREATE INDEX mail_gc ON mail_jobs (created) WHERE payload IS NULL;
