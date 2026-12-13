import type { Adapter, AdapterSession } from "next-auth/adapters";
import { describe, expect, it } from "vitest";

import { withHashedSessionTokens } from "@/server/auth/sessionAdapter";
import { hashToken } from "@/server/utils/tokenHash";

/** An in-memory stand-in that stores whatever token it is given. */
function memoryAdapter() {
  const stored = new Map<string, AdapterSession>();
  const user = { id: "u1", email: "u@example.com", emailVerified: null };
  const adapter: Adapter = {
    createSession: (session) => {
      stored.set(session.sessionToken, session);
      return session;
    },
    getSessionAndUser: (sessionToken) => {
      const session = stored.get(sessionToken);
      return session ? { session, user } : null;
    },
    updateSession: (session) => {
      const current = stored.get(session.sessionToken);
      if (!current) return null;
      const next = { ...current, ...session };
      stored.set(next.sessionToken, next);
      return next;
    },
    deleteSession: (sessionToken) => {
      const current = stored.get(sessionToken);
      stored.delete(sessionToken);
      return current;
    },
  };
  return { stored, adapter };
}

describe("withHashedSessionTokens", () => {
  const raw = "raw-cookie-value";
  const expires = new Date("2030-01-01T00:00:00Z");

  it("stores only the hash and hands Auth.js the value it presented", async () => {
    const { stored, adapter } = memoryAdapter();
    const wrapped = withHashedSessionTokens(adapter);

    const created = await wrapped.createSession!({
      sessionToken: raw,
      userId: "u1",
      expires,
    });
    expect(created.sessionToken).toBe(raw);
    expect([...stored.keys()]).toEqual([hashToken(raw)]);

    const found = await wrapped.getSessionAndUser!(raw);
    expect(found?.session.sessionToken).toBe(raw);
    expect(await wrapped.getSessionAndUser!(hashToken(raw))).toBeNull();

    const later = new Date("2031-01-01T00:00:00Z");
    const updated = await wrapped.updateSession!({
      sessionToken: raw,
      expires: later,
    });
    expect(updated?.sessionToken).toBe(raw);
    expect(stored.get(hashToken(raw))?.expires).toEqual(later);

    await wrapped.deleteSession!(raw);
    expect(stored.size).toBe(0);
  });
});
