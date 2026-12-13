import type { Adapter, AdapterSession } from "next-auth/adapters";

import { hashToken } from "@/server/utils/tokenHash";

/**
 * Wraps an Auth.js adapter so the session cookie value is stored as a SHA-256
 * hash. Auth.js only ever sees the raw value (it needs it to set and read the
 * cookie); the database only ever sees the hash, so a copy of the database
 * cannot be used to sign in as anyone.
 */
export function withHashedSessionTokens(adapter: Adapter): Adapter {
  // Hand back the value Auth.js asked about, not the stored hash.
  const asIssued = <T extends AdapterSession | null | undefined>(
    session: T,
    sessionToken: string,
  ): T => (session ? { ...session, sessionToken } : session);

  return {
    ...adapter,
    createSession: adapter.createSession
      ? async (session) =>
          asIssued(
            await adapter.createSession!({
              ...session,
              sessionToken: hashToken(session.sessionToken),
            }),
            session.sessionToken,
          )
      : undefined,
    getSessionAndUser: adapter.getSessionAndUser
      ? async (sessionToken) => {
          const found = await adapter.getSessionAndUser!(
            hashToken(sessionToken),
          );
          return found
            ? { ...found, session: asIssued(found.session, sessionToken) }
            : null;
        }
      : undefined,
    updateSession: adapter.updateSession
      ? async (session) =>
          asIssued(
            await adapter.updateSession!({
              ...session,
              sessionToken: hashToken(session.sessionToken),
            }),
            session.sessionToken,
          )
      : undefined,
    deleteSession: adapter.deleteSession
      ? async (sessionToken) =>
          asIssued(
            (await adapter.deleteSession!(hashToken(sessionToken))) ??
              undefined,
            sessionToken,
          )
      : undefined,
  };
}
