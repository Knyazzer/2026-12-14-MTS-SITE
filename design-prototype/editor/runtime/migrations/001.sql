-- The first eleven tables retain the SQLite column names and order.
CREATE TABLE admin (
  id integer PRIMARY KEY CHECK (id = 1),
  login text NOT NULL,
  salt text NOT NULL,
  hash bytea NOT NULL
);
CREATE TABLE sessions (hash text PRIMARY KEY, expires bigint NOT NULL);
CREATE INDEX sessions_expiry ON sessions (expires);
CREATE TABLE participant_codes (
  visitor text PRIMARY KEY,
  code text NOT NULL,
  profile text NOT NULL,
  expires bigint NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX codes_expiry ON participant_codes (expires);
CREATE TABLE participant_sessions (hash text PRIMARY KEY, profile text NOT NULL, expires bigint NOT NULL);
CREATE INDEX participants_expiry ON participant_sessions (expires);
CREATE TABLE answer_rounds (round integer PRIMARY KEY, correct text NOT NULL, draw text);
CREATE TABLE entries (
  id serial PRIMARY KEY,
  kind text NOT NULL,
  author text NOT NULL,
  status text NOT NULL,
  data text NOT NULL,
  rev integer NOT NULL DEFAULT 0,
  file bytea,
  mime text
);
CREATE INDEX entries_owner ON entries (author, kind, id DESC);
CREATE INDEX entries_status ON entries (kind, status, id DESC);
CREATE INDEX entries_kind ON entries (kind, id DESC);
CREATE INDEX entries_answers ON entries (((data::jsonb ->> 'round')::integer), id) WHERE kind = 'answers';
CREATE TABLE story_likes (
  story integer NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  author text NOT NULL,
  PRIMARY KEY (story, author)
);
CREATE TABLE blocks (author text PRIMARY KEY);
CREATE TABLE events (author text, name text, value text, created bigint);
CREATE INDEX events_author ON events (author, name);
CREATE INDEX events_created ON events (created);
CREATE TABLE settings (
  id integer PRIMARY KEY CHECK (id = 1),
  data text NOT NULL,
  rev integer NOT NULL DEFAULT 0
);
CREATE TABLE log (at bigint, action text, target integer);

-- seq is assigned by the relay only after the business transaction commits.
CREATE TABLE event_outbox (
  id bigserial PRIMARY KEY,
  seq bigint UNIQUE,
  audience text NOT NULL,
  payload jsonb NOT NULL,
  created bigint NOT NULL
);
CREATE INDEX outbox_pending ON event_outbox (id) WHERE seq IS NULL;
CREATE INDEX outbox_retention ON event_outbox (created) WHERE seq IS NOT NULL;
CREATE TABLE runtime_state (
  id integer PRIMARY KEY CHECK (id = 1),
  cursor bigint NOT NULL DEFAULT 0,
  floor bigint NOT NULL DEFAULT 0,
  phase integer,
  CHECK (floor >= 0 AND cursor >= floor)
);
INSERT INTO runtime_state (id) VALUES (1);

CREATE TABLE receipts (
  principal text NOT NULL,
  route text NOT NULL,
  key text NOT NULL,
  body_hash text NOT NULL,
  result jsonb NOT NULL,
  created bigint NOT NULL,
  PRIMARY KEY (principal, route, key)
);
CREATE INDEX receipts_expiry ON receipts (created);
