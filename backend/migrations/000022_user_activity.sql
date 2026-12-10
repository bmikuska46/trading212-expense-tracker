-- Users remember when they last signed in and when they last used the app,
-- because sessions are deleted on sign-out and expiry and take that history
-- with them. last_seen_at is refreshed at most every few minutes.
ALTER TABLE users ADD COLUMN last_login_at TEXT;
ALTER TABLE users ADD COLUMN last_seen_at TEXT;

-- A session's expiry is always 30 days after the request that last set it,
-- so the sessions still stored give the best start for both columns.
UPDATE users SET
    last_login_at = (SELECT MAX(created_at) FROM sessions WHERE sessions.user_id = users.id),
    last_seen_at = (SELECT MAX(strftime('%Y-%m-%dT%H:%M:%SZ', expires_at, '-30 days'))
        FROM sessions WHERE sessions.user_id = users.id);
