import { createHash } from "node:crypto";

/**
 * The SHA-256 hash (hex) that is stored in place of a credential (player
 * credentials, session cookies, invitation and recovery links). Every one of
 * them is 256 bits of randomness, so an unsalted hash is enough: there is
 * nothing to guess, and a database leak does not reveal anything that can be
 * presented to the server.
 */
export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/**
 * A copy of a stored row without its credential hash, for anything that is
 * sent to a client. The hash cannot be presented to the server, but it still
 * has no reason to leave it.
 */
export function withoutTokenHash<T extends { tokenHash: string }>(
  row: T,
): Omit<T, "tokenHash"> {
  const { tokenHash: _hash, ...rest } = row;
  return rest;
}
