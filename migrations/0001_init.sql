CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE, -- lower case
  name TEXT NOT NULL,
  password TEXT, -- empty until the invited person chooses one
  owner INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY, -- SHA-256 of the cookie token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- One link per person: the first sign-in, or a new password.
CREATE TABLE invites (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE, -- SHA-256 of the token in the link
  expires_at INTEGER NOT NULL
);

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE push_devices (
  endpoint TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
);

CREATE TABLE addresses (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE, -- '*@domain' is the domain's catch-all
  zone_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('inbox', 'forward', 'both', 'paused')),
  forward_to TEXT,
  colour INTEGER NOT NULL, -- which of the eight tag colours marks its mail
  original_rule TEXT, -- the Cloudflare rule we replaced, so it can be put back
  created_at INTEGER NOT NULL
);

-- Who can read and send from an address. The owner has no hidden access: they are listed here too.
CREATE TABLE address_people (
  address_id TEXT NOT NULL REFERENCES addresses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (address_id, user_id)
);
CREATE INDEX address_people_user ON address_people (user_id);

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  box TEXT NOT NULL,     -- addresses.email that took it in, so '*@domain' for the catch-all; decides who can read it
  address TEXT NOT NULL, -- our address this conversation belongs to
  subject TEXT NOT NULL,
  who TEXT NOT NULL,     -- the other side, for lists
  snippet TEXT NOT NULL,
  folder TEXT NOT NULL CHECK (folder IN ('inbox', 'archive', 'spam', 'trash')),
  unread INTEGER NOT NULL,
  starred INTEGER NOT NULL DEFAULT 0,
  has_in INTEGER NOT NULL,
  has_out INTEGER NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  last_at INTEGER NOT NULL
);
CREATE INDEX threads_folder ON threads (folder, last_at DESC);
CREATE INDEX threads_address ON threads (address, folder, last_at DESC);
CREATE INDEX threads_box ON threads (box, last_at DESC);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  address TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  message_id TEXT NOT NULL, -- without <>
  refs TEXT NOT NULL,       -- JSON array, oldest first
  from_name TEXT NOT NULL,
  from_email TEXT NOT NULL,
  reply_to TEXT,
  to_list TEXT NOT NULL,    -- JSON [{name, email}]
  cc_list TEXT NOT NULL,
  bcc_list TEXT NOT NULL,
  subject TEXT NOT NULL,
  text TEXT NOT NULL,
  has_html INTEGER NOT NULL,
  remote_images INTEGER NOT NULL,
  unverified INTEGER NOT NULL DEFAULT 0, -- failed the sender's own DMARC check
  created_at INTEGER NOT NULL,
  UNIQUE (address, message_id)
);
CREATE INDEX messages_thread ON messages (thread_id, created_at);
CREATE INDEX messages_from ON messages (from_email, created_at DESC);
CREATE INDEX messages_address ON messages (address, created_at DESC);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  cid TEXT
);
CREATE INDEX attachments_message ON attachments (message_id);

CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, -- JSON, only read back by the compose window
  updated_at INTEGER NOT NULL
);

CREATE VIRTUAL TABLE search USING fts5(thread_id UNINDEXED, people, subject, body, tokenize = 'unicode61 remove_diacritics 2');
