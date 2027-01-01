// One SQLite-backed Durable Object serializes all locations. No await between
// cleanup and increment. Request 61 or order attempt 11 is denied before auth.
export function allow(sql, peer, post, now=Date.now()) {
    const minute = Math.floor(now/60000);
    sql.exec("DELETE FROM limits WHERE window < ?",minute);
    const rows = sql.exec(`
        INSERT INTO limits (peer, window, hits, posts) VALUES (?, ?, 1, ?)
        ON CONFLICT(peer) DO UPDATE SET hits=hits+1, posts=posts+excluded.posts
        WHERE hits < 60 AND posts+excluded.posts <= 10
        RETURNING hits`,peer,minute,post ? 1 : 0);
    return rows.toArray().length === 1;
}

export function initialize(sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS limits (
        peer TEXT PRIMARY KEY, window INTEGER NOT NULL,
        hits INTEGER NOT NULL, posts INTEGER NOT NULL)`);
    sql.exec("CREATE INDEX IF NOT EXISTS expiry ON limits(window)");
}
