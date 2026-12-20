import { createHash } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import type { StaffRoleName } from "@/utils/capabilities";
import type { GameSettings } from "@/types";
import type { Prisma } from "@/generated/prisma/client";
import { CHAT_LIMITS } from "@/utils/chatLimits";

export { CHAT_LIMITS } from "@/utils/chatLimits";

export type ChatBodyError =
  | { kind: "empty" }
  | { kind: "tooLong"; maxBytes: number }
  | { kind: "forbiddenCharacter" };

// Control characters other than newline and tab, plus bidi embedding,
// override and isolate controls that could make text render misleadingly.
const FORBIDDEN =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

/** Normalizes and checks a plain-text message body. */
export function normalizeChatBody(raw: string): Result<string, ChatBodyError> {
  const body = raw.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (body.length === 0) return err({ kind: "empty" });
  if (FORBIDDEN.test(body)) return err({ kind: "forbiddenCharacter" });
  if (Buffer.byteLength(body, "utf8") > CHAT_LIMITS.maxMessageBytes) {
    return err({ kind: "tooLong", maxBytes: CHAT_LIMITS.maxMessageBytes });
  }
  return ok(body);
}

export const hashBody = (body: string) =>
  createHash("sha256").update(body).digest("hex");

/** The chat identity of a player or a staff member. */
export type ChatActor =
  | { kind: "player"; gameUserId: string; gameTeamId: string | null }
  | { kind: "staff"; userId: string; role: StaffRoleName };

export function actorKey(actor: ChatActor): string {
  return actor.kind === "player"
    ? `player:${actor.gameUserId}`
    : `staff:${actor.userId}`;
}

export const GAME_CHANNEL_KEY = "game";
export const teamChannelKey = (gameTeamId: string) => `team:${gameTeamId}`;

export function chatUsage(settings: Prisma.JsonValue) {
  const options = settings as GameSettings | null;
  return {
    onDemand: options?.chatOnDemand === true,
    teamChat: options?.teamChatOff !== true,
  };
}

/**
 * The channels an actor can read: everyone sees the game channel; in team
 * games players also see their current team's channel and staff see every
 * team's.
 */
export function channelKeysForActor(
  game: { isTeamGame: boolean; teamIds: readonly string[]; teamChat?: boolean },
  actor: ChatActor,
): string[] {
  if (!game.isTeamGame) return [GAME_CHANNEL_KEY];
  if (actor.kind === "staff") {
    return [GAME_CHANNEL_KEY, ...game.teamIds.map(teamChannelKey)];
  }
  return game.teamChat !== false && actor.gameTeamId
    ? [GAME_CHANNEL_KEY, teamChannelKey(actor.gameTeamId)]
    : [GAME_CHANNEL_KEY];
}

/**
 * Who may mute whom. Every staff role can mute players; owners and co-hosts
 * can also mute other helpers (co-hosts and moderators). Nobody can mute the
 * owner or themselves.
 */
export function canMute(
  muter: StaffRoleName,
  target: { kind: "player" } | { kind: "staff"; role: StaffRoleName },
  sameAccount: boolean,
): boolean {
  if (sameAccount) return false;
  if (target.kind === "player") return true;
  if (target.role === "owner") return false;
  if (muter === "owner") return true;
  if (muter === "cohost") return true;
  return false;
}

/** Who sent a projected message, as stored; never sent to the display. */
export type ProjectedSender = {
  staff: boolean;
  /** Null when the message's player row is missing. */
  player: {
    index: number;
    name: string;
    removed: boolean;
    teamName: string | null;
  } | null;
};

/**
 * The sender line on the audience display. Anonymous by default: "Player 3 ·
 * Team 2". With names on: "Nova · Team 2". Teams only show in team games
 * (an individual game's team is the player). Staff show as "Organizer", and
 * a removed player never shows their old name or number.
 */
export function projectedSenderLabel(
  sender: ProjectedSender,
  { named, teamGame }: { named: boolean; teamGame: boolean },
): string {
  if (sender.staff) return "Organizer";
  const player = sender.player;
  if (!player) return "Player";
  if (player.removed) return "Removed player";
  const who = named ? player.name : `Player ${player.index}`;
  return teamGame && player.teamName ? `${who} · ${player.teamName}` : who;
}
