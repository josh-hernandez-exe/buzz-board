import { db } from "@/server/db";
import { CHAT_LIMITS, GAME_CHANNEL_KEY } from "@/utils/chatRules";

/** Anonymous allowlist: one MVCC snapshot for both gates, cutoffs and text. */
export async function readProjectedChat(
  gameId: string,
): Promise<string[] | null> {
  const oldest = new Date(Date.now() - CHAT_LIMITS.retentionDays * 86_400_000);
  const [row] = await db.$queryRaw<{ bodies: string[] }[]>`
    SELECT ARRAY(
      SELECT m.body
      FROM "ChatChannel" c JOIN "ChatMessage" m ON m."channelId" = c.id
      WHERE c."gameId" = g.id AND m."gameId" = g.id
        AND c.key = ${GAME_CHANNEL_KEY} AND c."gameTeamId" IS NULL
        AND m.sequence > GREATEST(g."chatProjectionAfterSequence", c."clearedThroughSequence")
        AND m."removedAt" IS NULL AND m."expiredAt" IS NULL
        AND m.body IS NOT NULL AND m."createdAt" >= ${oldest}
      ORDER BY m.sequence DESC LIMIT ${CHAT_LIMITS.projectedMessages}
    ) AS bodies
    FROM "Game" g
    WHERE g.id = ${gameId} AND g."chatEnabled" AND g."chatProjectionAfterSequence" IS NOT NULL
  `;
  return row?.bodies ?? null;
}
