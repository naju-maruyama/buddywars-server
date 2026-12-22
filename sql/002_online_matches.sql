-- Phase 6: run once in the PostgreSQL database used by this server.
BEGIN;
CREATE TABLE IF NOT EXISTS online_matches (
  match_id uuid PRIMARY KEY,
  ended_at timestamptz NOT NULL,
  host_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guest_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host_public boolean NOT NULL,
  guest_public boolean NOT NULL,
  host_world text NOT NULL,
  guest_world text NOT NULL,
  host_buddy text NOT NULL,
  guest_buddy text NOT NULL,
  host_life integer NOT NULL,
  guest_life integer NOT NULL,
  host_first boolean NOT NULL,
  host_won boolean NOT NULL,
  turn_no integer NOT NULL CHECK (turn_no > 0),
  reason varchar(16) NOT NULL CHECK (reason IN ('LIFE','DECK','CHESS','DISCONNECT','SURRENDER')),
  CONSTRAINT online_match_two_players CHECK (host_id <> guest_id)
);
CREATE INDEX IF NOT EXISTS online_matches_host_date ON online_matches(host_id,ended_at DESC,match_id DESC);
CREATE INDEX IF NOT EXISTS online_matches_guest_date ON online_matches(guest_id,ended_at DESC,match_id DESC);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='buddywars_dev') THEN
    GRANT SELECT, INSERT ON online_matches TO buddywars_dev;
  END IF;
END $$;
COMMIT;
