CREATE TABLE IF NOT EXISTS led_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    session TEXT NOT NULL,
    sequence INTEGER NOT NULL CHECK (sequence >= 0),
    choice TEXT CHECK (choice IN ('A', 'B', 'C', 'D', 'E')),
    expires_at INTEGER NOT NULL
) STRICT;
