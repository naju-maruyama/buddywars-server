-- Buddy Wars: 001 friend feature. Run as neondb_owner on the intended TEST database.
-- Existing account/profile/deck tables are not modified.
BEGIN;
CREATE TABLE IF NOT EXISTS friend_requests (
    id uuid PRIMARY KEY,
    user_low bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requester_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    state varchar(12) NOT NULL CHECK (state IN ('PENDING','ACCEPTED','DECLINED','CANCELLED','REMOVED')),
    requested_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT friend_pair_unique UNIQUE (user_low, user_high),
    CONSTRAINT friend_pair_order CHECK (user_low < user_high),
    CONSTRAINT friend_requester_member CHECK (requester_id IN (user_low,user_high))
);
CREATE INDEX IF NOT EXISTS friend_requests_high_idx ON friend_requests(user_high);
CREATE INDEX IF NOT EXISTS friend_requests_sender_time_idx ON friend_requests(requester_id, requested_at);
CREATE TABLE IF NOT EXISTS user_blocks (
    id uuid PRIMARY KEY,
    blocker_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_blocks_pair_unique UNIQUE (blocker_id,blocked_id),
    CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS user_blocks_target_idx ON user_blocks(blocked_id);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='buddywars_dev') THEN
        GRANT SELECT, INSERT, UPDATE ON friend_requests TO buddywars_dev;
        GRANT SELECT, INSERT, DELETE ON user_blocks TO buddywars_dev;
    END IF;
END $$;
COMMIT;
