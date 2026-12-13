import type { Adapter, AdapterSession } from "next-auth/adapters";

import { hashToken } from "@/server/utils/tokenHash";

/**
 * Wraps an Auth.js adapter so the session cookie value is stored as a SHA-256
 * hash. Auth.js only ever sees the raw value (it needs it to set and read the
 * cookie); the database only ever sees the hash, so a copy of the database
 * cannot be used to sign in as anyone.
 */
export function withHashedSessionTokens(adapter: Adapter): Adapter {
  const { createSession, getSessionAndUser, updateSession, deleteSession } =
    adapter;
  // Hand back the value Auth.js asked about, not the stored hash.
  const asIssued = <T extends AdapterSession | null | undefined>(
    session: T,
    sessionToken: string,
  ): T => (session ? { ...session, sessionToken } : session);

  return {
    ...adapter,
    createSession: createSession
      ? async (session) =>
          asIssued(
            await createSession({
              ...session,
              sessionToken: hashToken(session.sessionToken),
            }),
            session.sessionToken,
          )
      : undefined,
    getSessionAndUser: getSessionAndUser
      ? async (sessionToken) => {
          const found = await getSessionAndUser(hashToken(sessionToken));
          return found
            ? { ...found, session: asIssued(found.session, sessionToken) }
            : null;
        }
      : undefined,
    updateSession: updateSession
      ? async (session) =>
          asIssued(
            await updateSession({
              ...session,
              sessionToken: hashToken(session.sessionToken),
            }),
            session.sessionToken,
          )
      : undefined,
    deleteSession: deleteSession
      ? async (sessionToken) =>
          asIssued(
            (await deleteSession(hashToken(sessionToken))) ?? undefined,
            sessionToken,
          )
      : undefined,
  };
}
