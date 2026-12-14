/**
 * The development seed: every dev sign-in account, and for Dev Host and Dev
 * Host 2 a lobby game of every format (sampleGames.ts). Run it with
 * `bun run db:seed`; seed.ts checks the database is local first.
 */
import { err, ok, type Result } from "neverthrow";

import { DEV_ACCOUNTS, upsertDevUser } from "@/server/auth/devLogin";
import type { GameServiceError } from "@/server/games/gameService";

import { ensureSampleGames, SAMPLE_GAMES } from "./sampleGames";

export type SeedReport = {
  account: string;
  /** Sample games it now has; 0 for accounts without sample games. */
  sampleGames: number;
  created: number;
  replaced: number;
}[];

/**
 * Idempotent: running it again only adds what's missing. With `fresh`, each
 * host's sample games are deleted and made again, unplayed. Games that didn't
 * come from the seed are never touched.
 */
export async function seedDevDatabase({
  fresh = false,
}: { fresh?: boolean } = {}): Promise<Result<SeedReport, GameServiceError>> {
  const report: SeedReport = [];
  for (const account of DEV_ACCOUNTS) {
    const user = await upsertDevUser(account);
    if (!account.sampleGames) {
      report.push({
        account: account.name,
        sampleGames: 0,
        created: 0,
        replaced: 0,
      });
      continue;
    }
    const samples = await ensureSampleGames(user.id, { fresh });
    if (samples.isErr()) return err(samples.error);
    report.push({
      account: account.name,
      sampleGames: SAMPLE_GAMES.length,
      created: samples.value.created,
      replaced: samples.value.deleted,
    });
  }
  return ok(report);
}
