import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CREDENTIAL_ROUTE_TIMEOUT_MS,
  cookieCredentialIsValid,
  forgetCredential,
} from "@/app/_hooks/gameCredentialRoute";

/** Rejects like a real fetch/body read does once its signal is aborted. */
function untilAborted(signal: AbortSignal | null | undefined) {
  return new Promise<never>((_, reject) => {
    signal?.addEventListener("abort", () =>
      reject(new DOMException("The operation was aborted.", "AbortError")),
    );
  });
}

describe("game credential route helpers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("answers from the route when it responds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ valid: true })),
    );

    await expect(cookieCredentialIsValid("game-1")).resolves.toBe(true);
  });

  it("gives up on a request that never answers instead of hanging", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => untilAborted(init?.signal)),
    );

    const answer = cookieCredentialIsValid("game-1");
    await vi.advanceTimersByTimeAsync(CREDENTIAL_ROUTE_TIMEOUT_MS);

    await expect(answer).resolves.toBe(false);
  });

  it("gives up when the response body never finishes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => ({
        ok: true,
        json: () => untilAborted(init?.signal),
      })),
    );

    const answer = forgetCredential("game-1");
    await vi.advanceTimersByTimeAsync(CREDENTIAL_ROUTE_TIMEOUT_MS);

    await expect(answer).resolves.toBe(false);
  });

  it("does not leave a deadline timer behind after a quick answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ cleared: true })),
    );

    await forgetCredential("game-1");

    expect(vi.getTimerCount()).toBe(0);
  });
});
