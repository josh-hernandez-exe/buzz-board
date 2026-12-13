import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  createTRPCRouter,
  protectedUserProcedure,
  publicProcedure,
} from "@/server/api/trpc";
import {
  linkedPlayers,
  previewRecovery,
  redeemRecovery,
  resumeLinkedPlayer,
} from "@/server/identity/identityService";
import { enforceRateLimit } from "@/server/api/enforceRateLimit";
import { setCredentialCookie } from "@/server/auth/gameCredential";
import { gameCredentialCookieName } from "@/utils/gameCredential";
import { clientAddress } from "@/server/utils/rateLimit";

import { getPublicGameState } from "@/server/db/common";
import { joinGame, resumePreview } from "@/server/games/gameService";
import { toTRPCError } from "@/server/api/errors";

import {
  emitUpdatedGameState,
  endWhenGameDeleted,
  liveFeeds,
} from "@/server/utils/events";

export const publicRouter = createTRPCRouter({
  joinGame: publicProcedure
    .input(
      z.object({
        gameCode: z.string().trim().toUpperCase().max(6),
        token: z.string().max(200).optional(),
        /**
         * Resume the player this browser's credential cookie holds. Without
         * it (and without a token) a join always creates a new player.
         */
        resume: z.boolean().optional(),
        /** Omitted by pre-PR05 clients; those players get "Player N". */
        nickname: z.string().max(400).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const address = clientAddress(ctx.headers);
      await enforceRateLimit("join", address);
      const result = await joinGame({
        gameCode: input.gameCode,
        token: input.token,
        resume: input.resume,
        cookieToken: (gameId) => ctx.cookie(gameCredentialCookieName(gameId)),
        nickname: input.nickname,
      });
      if (result.isErr()) {
        if (result.error.kind === "gameNotFound") {
          await enforceRateLimit("unknownCode", address);
        }
        throw toTRPCError(result.error);
      }

      if (!result.value.resumed) {
        await emitUpdatedGameState({ gameId: result.value.gameId });
      }
      const { fromCookie, ...joined } = result.value;
      setCredentialCookie(ctx.resHeaders, {
        gameId: joined.gameId,
        token: joined.token,
        requestHeaders: ctx.headers,
      });
      // A browser that already holds the credential is not sent it again.
      return fromCookie ? { ...joined, token: undefined } : joined;
    }),
  /** Players in this game saved to the signed-in account. */
  linkedPlayers: publicProcedure
    .input(z.object({ gameCode: z.string().trim().toUpperCase().max(6) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session?.user?.id;
      if (!userId) return [];
      return linkedPlayers({ gameCode: input.gameCode, userId });
    }),
  /** Gets back in as a player saved to the signed-in account. */
  resumeLinked: protectedUserProcedure
    .input(
      z.object({
        gameCode: z.string().trim().toUpperCase().max(6),
        gameUserId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await enforceRateLimit("join", `account:${userId}`, "account");
      const result = await resumeLinkedPlayer({ ...input, userId });
      if (result.isErr()) throw toTRPCError(result.error);
      setCredentialCookie(ctx.resHeaders, {
        gameId: result.value.gameId,
        token: result.value.token,
        requestHeaders: ctx.headers,
      });
      return { ...result.value, resumed: true };
    }),
  /** What a recovery link restores, without using it. */
  recoveryPreview: publicProcedure
    .input(z.object({ token: z.string().min(16).max(200) }))
    .query(async ({ input }) => previewRecovery({ token: input.token })),
  /** Uses a recovery link once and returns the player's new credential. */
  redeemRecovery: publicProcedure
    .input(z.object({ token: z.string().min(16).max(200) }))
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimit("redeemLink", clientAddress(ctx.headers));
      const result = await redeemRecovery({ token: input.token });
      if (result.isErr()) throw toTRPCError(result.error);
      // Ends live streams still open with the replaced credential.
      await emitUpdatedGameState({ gameId: result.value.gameId });
      setCredentialCookie(ctx.resHeaders, {
        gameId: result.value.gameId,
        token: result.value.token,
        requestHeaders: ctx.headers,
      });
      return { ...result.value, resumed: true };
    }),
  /**
   * Who a credential would resume as, so the join screen can offer
   * "Resume as …" explicitly. Only the credential's holder can ask: the
   * credential is this browser's cookie, or a `token` an older client kept.
   */
  resumePreview: publicProcedure
    .input(
      z.object({
        gameCode: z.string().trim().toUpperCase().max(6),
        token: z.string().max(200).optional(),
      }),
    )
    .query(async ({ ctx, input }) =>
      resumePreview({
        ...input,
        cookieToken: (gameId) => ctx.cookie(gameCredentialCookieName(gameId)),
      }),
    ),
  currentGameState: publicProcedure
    .input(z.object({ gameId: z.string() }))
    .query(async ({ ctx: _, input }) => {
      const { gameId } = input;

      const result = await getPublicGameState({ gameId });
      if (result.isErr()) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Game not found" });
      }
      return result.value;
    }),

  gameState: publicProcedure
    .input(z.object({ gameId: z.string() }))
    .subscription(async function* ({ input, signal }) {
      yield* endWhenGameDeleted(
        liveFeeds.publicGameState.subscribe(input.gameId, signal),
      );
    }),
});
