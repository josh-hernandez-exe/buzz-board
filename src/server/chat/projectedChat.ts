import { db } from "@/server/db";
import type { ProjectedMessage } from "@/types";
import {
  CHAT_LIMITS,
  GAME_CHANNEL_KEY,
  projectedSenderLabel,
} from "@/utils/chatRules";

type Row = {
  teamGame: boolean;
  messages: {
    body: string;
    named: boolean;
    staff: boolean;
    index: number | null;
    name: string | null;
    removed: boolean | null;
    teamName: string | null;
  }[];
};

/**
 * Anonymous allowlist: one MVCC snapshot for both gates, cutoffs, text and
 * sender labels. Only the body and the label leave the server.
 */
export async function readProjectedChat(
  gameId: string,
): Promise<ProjectedMessage[] | null> {
  const oldest = new Date(Date.now() - CHAT_LIMITS.retentionDays * 86_400_000);
  const [row] = await db.$queryRaw<Row[]>`
    SELECT g."format" = 'team' AS "teamGame", COALESCE((
      SELECT json_agg(json_build_object(
        'body', m.body,
        'named', g."chatProjectionNamesAfterSequence" IS NOT NULL
          AND m.sequence > g."chatProjectionNamesAfterSequence",
        'staff', m."actorKey" LIKE 'staff:%',
        'index', u.index, 'name', u.name,
        'removed', u."removedAt" IS NOT NULL, 'teamName', t.name
      ) ORDER BY m.sequence DESC)
      FROM (
        SELECT m.body, m.sequence, m."actorKey"
        FROM "ChatChannel" c JOIN "ChatMessage" m ON m."channelId" = c.id
        WHERE c."gameId" = g.id AND m."gameId" = g.id
          AND c.key = ${GAME_CHANNEL_KEY} AND c."gameTeamId" IS NULL
          AND m.sequence > GREATEST(g."chatProjectionAfterSequence", c."clearedThroughSequence")
          AND m."removedAt" IS NULL AND m."expiredAt" IS NULL
          AND m.body IS NOT NULL AND m."createdAt" >= ${oldest}
        ORDER BY m.sequence DESC LIMIT ${CHAT_LIMITS.projectedMessages}
      ) m
      LEFT JOIN "GameUser" u
        ON m."actorKey" LIKE 'player:%' AND u.id = substr(m."actorKey", 8)
        AND u."gameId" = g.id
      LEFT JOIN "GameTeam" t ON t.id = u."gameTeamId"
    ), '[]'::json) AS messages
    FROM "Game" g
    WHERE g.id = ${gameId} AND g."chatEnabled" AND g."chatProjectionAfterSequence" IS NOT NULL
  `;
  if (!row) return null;
  return row.messages.map((m) => ({
    body: m.body,
    sender: projectedSenderLabel(
      {
        staff: m.staff,
        player:
          m.index === null
            ? null
            : {
                index: m.index,
                name: m.name!,
                removed: !!m.removed,
                teamName: m.teamName,
              },
      },
      { named: m.named, teamGame: row.teamGame },
    ),
  }));
}
