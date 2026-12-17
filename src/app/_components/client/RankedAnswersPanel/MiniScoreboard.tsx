"use client";

import { cn } from "@/app/_lib/utils";
import type { PrivateGameState } from "@/types";
import type { PublicBoard } from "@/utils/rankedAnswers/projection";

type Tone = "active" | "out" | "muted" | "plain";
export type TeamTile = { label: string | null; tone: Tone };

type LiveBuzzer = Pick<PrivateGameState, "game" | "buzzWinner" | "buzzQueue">;

/**
 * What each team is doing on the board right now, in a word or two. Uses
 * only shared state (the board and the buzzer), so every host desk agrees.
 * Unlike the player cards' buzzer state, it tells a team that has played
 * this cycle apart from one struck out of the board.
 */
export function teamTiles(
  teamIds: string[],
  board: PublicBoard | null,
  live: LiveBuzzer,
): Record<string, TeamTile> {
  const queue = live.game.buzzerMode === "queue";
  const holder = queue
    ? live.buzzQueue.find((e) => e.status === "answering")?.gameTeamId
    : live.buzzWinner?.gameTeamId;
  const waiting = queue
    ? live.buzzQueue
        .filter((e) => e.status === "waiting")
        .map((e) => e.gameTeamId)
    : [];
  const b = board && board.phase !== "closed" ? board : null;
  const turnStyle = b?.phase === "race" || b?.phase === "turns";
  const floor =
    b?.phase === "race"
      ? (b.control ??
        (holder && b.eligibleBuzzTeams.includes(holder) ? holder : null))
      : b?.phase === "turns"
        ? b.currentTeam
        : b?.phase === "control"
          ? b.control
          : null;

  const tile = (t: string): TeamTile => {
    if (t === floor) return { label: "Answering", tone: "active" };
    if (b?.phase === "steal" && b.stealers.includes(t))
      return { label: "Stealing", tone: "active" };
    if (t === holder) return { label: "Buzzed in", tone: "active" };
    if (b && !b.teams.includes(t))
      return { label: "Not playing", tone: "muted" };
    if (b?.lockedOut.includes(t)) return { label: "Out", tone: "out" };
    if (turnStyle && b?.cycleUsed.includes(t))
      return { label: "Played", tone: "muted" };
    const spot = waiting.indexOf(t);
    if (spot >= 0) return { label: `#${spot + 1} in line`, tone: "plain" };
    if (b?.phase === "faceOff" && b.faceOffTeams.includes(t))
      return { label: "Face-off", tone: "plain" };
    if (b?.phase === "playOrPass" && b.faceOffWinner === t)
      return { label: "Play or pass", tone: "active" };
    return { label: null, tone: "plain" };
  };
  return Object.fromEntries(teamIds.map((t) => [t, tile(t)]));
}

const toneClass: Record<Tone, string> = {
  active: "border-accent bg-accent-soft",
  out: "border-destructive bg-surface-sunken text-muted-foreground",
  muted: "border-border bg-surface-sunken text-muted-foreground",
  plain: "border-border bg-surface",
};

/**
 * The audience scoreboard in miniature, for hosts and players: each team's
 * score and what it's doing, in words as well as colour.
 */
export function MiniScoreboard({
  teams,
  board,
  live,
}: {
  teams: { id: string; name: string; score: number; buzzerState?: string }[];
  board: PublicBoard | null;
  live: LiveBuzzer;
}) {
  const tiles = teamTiles(
    teams.map((t) => t.id),
    board,
    live,
  );
  return (
    // Two columns on a phone keep every team and its name in view; a row
    // that scrolls would hide a team's state from the host.
    <ul
      aria-label={
        live.game.playerGrouping === "individual"
          ? "Player scores"
          : "Team scores"
      }
      className="grid max-h-48 min-w-0 flex-1 grid-cols-2 gap-1.5 overflow-auto sm:flex"
    >
      {teams.map((t) => {
        const { label, tone } =
          !board && t.buzzerState === "rejected"
            ? { label: "Out", tone: "out" as const }
            : tiles[t.id]!;
        return (
          <li
            key={t.id}
            data-testid="desk-team"
            data-state={label ?? ""}
            title={t.name}
            className={cn(
              "flex min-w-0 flex-col rounded-md border px-2 py-0.5 text-xs sm:min-w-[5.5rem] sm:flex-1 sm:basis-0",
              toneClass[tone],
            )}
          >
            <span className="flex items-baseline justify-between gap-1">
              <span className="truncate font-medium">{t.name}</span>
              <strong className="text-foreground text-sm tabular-nums">
                {t.score}
              </strong>
            </span>
            {/* Keep the line when empty, so tiles never change height. */}
            <span
              className={cn(
                "truncate font-semibold",
                tone === "out" && "text-destructive",
              )}
            >
              {label ?? "\u00a0"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
