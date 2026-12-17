CREATE TABLE mail_requests (
  id uuid PRIMARY KEY,
  email text NOT NULL,
  operation text NOT NULL,
  template text NOT NULL,
  created bigint NOT NULL,
  http_status integer,
  reason text,
  job_id uuid UNIQUE,
  job jsonb
);
CREATE INDEX mail_requests_address ON mail_requests (email, created DESC, id DESC);
CREATE INDEX mail_requests_provider ON mail_requests ((job->>'provider_job_id'))
  WHERE job->>'provider_job_id' IS NOT NULL;

CREATE TABLE mail_request_events (
  request_id uuid NOT NULL REFERENCES mail_requests(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('worker', 'provider')),
  status text NOT NULL,
  at bigint NOT NULL,
  attempt integer NOT NULL DEFAULT 0,
  reason text,
  smtp integer,
  PRIMARY KEY (request_id, source, status, at, attempt)
);

-- Only copy technical fields. The queue retains sole ownership of the encrypted message.
CREATE FUNCTION mail_job_details(job mail_jobs) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT jsonb_build_object(
    'id', job.id, 'request_id', job.request_id, 'created', job.created,
    'state', job.state, 'reason', job.reason, 'finished_at', job.finished_at, 'attempts', job.attempts,
    'provider_job_id', job.provider_job_id, 'provider_status', job.provider_status,
    'provider_at', job.provider_at, 'provider_reason', job.provider_reason,
    'provider_http', job.provider_http, 'provider_code', job.provider_code,
    'recipient_smtp_code', job.recipient_smtp_code
  )
$$;

-- The link hash associates a retained old job with its exact address and purpose.
INSERT INTO mail_requests (id, email, operation, template, created, job_id, job)
SELECT COALESCE(j.request_id,j.id), a.email, 'archived', j.template, j.created, j.id, mail_job_details(j)
FROM mail_jobs j JOIN participant_auth_actions a ON a.hash=j.code_hash
WHERE (j.template='register' AND a.purpose='register') OR (j.template='recovery' AND a.purpose='reset')
ON CONFLICT DO NOTHING;

INSERT INTO mail_request_events (request_id, source, status, at, reason, smtp)
SELECT id, 'provider', job->>'provider_status', (job->>'provider_at')::bigint,
  job->>'provider_reason', (job->>'recipient_smtp_code')::integer
FROM mail_requests WHERE job->>'provider_at' IS NOT NULL AND job->>'provider_status' IS NOT NULL;

CREATE FUNCTION sync_mail_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE request uuid;
BEGIN
  UPDATE mail_requests SET job=mail_job_details(NEW) WHERE job_id=NEW.id RETURNING id INTO request;
  -- Keep real submission outcomes and retries. Local rate deferrals stay in the current job snapshot.
  IF request IS NOT NULL AND NEW.state<>'sending' AND NEW.reason IS DISTINCT FROM 'throttled'
      AND (OLD.state,OLD.reason,OLD.attempts) IS DISTINCT FROM (NEW.state,NEW.reason,NEW.attempts) THEN
    INSERT INTO mail_request_events (request_id,source,status,at,attempt,reason,smtp)
    VALUES (request,'worker',NEW.state,COALESCE(NEW.finished_at,(extract(epoch FROM clock_timestamp())*1000)::bigint),
      NEW.attempts,COALESCE(NEW.provider_reason,NEW.reason),NEW.recipient_smtp_code)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER mail_request_job_outcome AFTER UPDATE OF state,reason,attempts,provider_job_id,provider_status,provider_at
ON mail_jobs FOR EACH ROW EXECUTE FUNCTION sync_mail_request();
