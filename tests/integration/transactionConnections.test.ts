/**
 * The app's pg connections run one query at a time inside interactive
 * transactions, where Prisma 7 sometimes sends overlapping queries
 * (prisma/orm#31409). pg 8 warns about those and pg 9 will refuse them.
 */
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createGame, db } from "../support/integration";

/** Most queries pg was asked to run at once on one connection. */
function watchOverlap() {
  const inFlight = new WeakMap<object, number>();
  let most = 0;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- applied with its own `this` below
  const query = pg.Client.prototype.query as (...args: unknown[]) => unknown;
  function counted(this: pg.Client, ...args: unknown[]) {
    const result = query.apply(this, args);
    if (!(result instanceof Promise)) return result;
    const now = (inFlight.get(this) ?? 0) + 1;
    inFlight.set(this, now);
    most = Math.max(most, now);
    const done = () => inFlight.set(this, (inFlight.get(this) ?? 1) - 1);
    result.then(done, done);
    return result;
  }
  vi.spyOn(pg.Client.prototype, "query").mockImplementation(counted);
  return () => most;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transaction connections", () => {
  it("run an include's relation queries one at a time", async () => {
    const { game } = await createGame({ teams: 2 });
    const most = watchOverlap();

    const loaded = await db.$transaction((tx) =>
      tx.game.findUniqueOrThrow({
        where: { id: game.id },
        include: { gameTeams: true, gameAdmins: true, chatChannels: true },
      }),
    );

    expect(loaded.gameTeams).toHaveLength(2);
    expect(loaded.gameAdmins.length).toBeGreaterThan(0);
    expect(most()).toBe(1);
  });

  it("run a findUnique beside other tx calls one at a time", async () => {
    const { game } = await createGame({ teams: 2 });
    const most = watchOverlap();

    const [found, teams] = await db.$transaction((tx) =>
      Promise.all([
        tx.game.findUnique({ where: { id: game.id } }),
        tx.gameTeam.findMany({ where: { gameId: game.id } }),
      ]),
    );

    expect(found?.id).toBe(game.id);
    expect(teams).toHaveLength(2);
    expect(most()).toBe(1);
  });

  it("send a timed-out transaction's ROLLBACK after its last query", async () => {
    const { game } = await createGame({ teams: 0 });
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockHeld = new Promise<void>((resolve) => (locked = resolve));
    const holder = db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "Game" WHERE id = ${game.id} FOR UPDATE`;
        locked();
        await released;
      },
      { timeout: 10_000 },
    );
    await lockHeld;
    const most = watchOverlap();

    const waiting = db.$transaction(
      (tx) =>
        tx.$executeRaw`SELECT 1 FROM "Game" WHERE id = ${game.id} FOR UPDATE`,
      { timeout: 300 },
    );
    const outcome = waiting.then(
      () => "committed",
      () => "rolled back",
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    release();

    expect(await outcome).toBe("rolled back");
    await holder;
    expect(most()).toBe(1);
  });
});
