-- Credentials are stored as SHA-256 hashes (hex), not as issued.
--
-- The existing values are hashed in place, so every credential already in a
-- browser keeps working: the application hashes what it is shown and finds
-- the same row. (Both tokens are 256 bits of randomness, so an unsalted hash
-- is enough; nothing here is a password.)
--
-- This cannot be undone: the original values are gone. Rolling back the
-- application code after this migration signs every player and host out.
-- `sha256(bytea)` is built in from PostgreSQL 11.

-- GameUser: the player credential.
ALTER TABLE "GameUser" RENAME COLUMN "token" TO "tokenHash";
ALTER INDEX "GameUser_token_key" RENAME TO "GameUser_tokenHash_key";
UPDATE "GameUser" SET "tokenHash" = encode(sha256(convert_to("tokenHash", 'UTF8')), 'hex');

-- Session: the Auth.js session cookie value.
UPDATE "Session" SET "sessionToken" = encode(sha256(convert_to("sessionToken", 'UTF8')), 'hex');
