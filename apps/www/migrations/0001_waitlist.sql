-- People asking for RenkonOS access; one row per normalized email.
CREATE TABLE waitlist (
  email TEXT PRIMARY KEY,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
