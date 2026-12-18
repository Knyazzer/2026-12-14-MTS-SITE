CREATE TABLE card_generation_jobs (
  id uuid PRIMARY KEY,
  author text NOT NULL,
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  state text NOT NULL CHECK (state IN ('queued', 'processing', 'ready', 'failed')),
  created bigint NOT NULL,
  expires bigint NOT NULL CHECK (expires > created),
  lease_id uuid,
  lease_until bigint,
  provider_id text,
  source bytea,
  result bytea,
  charge text NOT NULL DEFAULT 'none' CHECK (charge IN ('none', 'spent', 'uncertain')),
  reason text,
  UNIQUE (author, input_hash),
  CHECK ((state = 'processing') = (lease_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK (state <> 'queued' OR source IS NOT NULL),
  CHECK (state <> 'processing' OR source IS NOT NULL OR provider_id IS NOT NULL),
  CHECK (state NOT IN ('queued', 'processing') OR charge = 'none'),
  CHECK (state NOT IN ('ready', 'failed') OR source IS NULL)
);

CREATE INDEX card_generation_pending ON card_generation_jobs (created, id) WHERE state = 'queued';
CREATE INDEX card_generation_processing ON card_generation_jobs (lease_until) WHERE state = 'processing';
CREATE INDEX card_generation_expiry ON card_generation_jobs (expires) WHERE result IS NOT NULL;
