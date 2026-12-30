-- Case-insensitive text for emails and slugs. citext is a trusted extension, so the database
-- owner (tf_migrator) can create it. The schema is explicit because the lookup functions name it.
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;
