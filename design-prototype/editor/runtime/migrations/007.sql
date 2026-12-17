ALTER TABLE participant_accounts ADD COLUMN registered_at bigint;
ALTER TABLE map_votes ADD COLUMN created bigint;
CREATE INDEX map_votes_created ON map_votes (created) WHERE created IS NOT NULL;
