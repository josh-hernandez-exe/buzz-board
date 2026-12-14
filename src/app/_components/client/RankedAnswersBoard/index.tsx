"use client";

import { useLiveGameState } from "@/app/_components/client/LiveGameState";
import { ModeEndedNotice } from "@/app/_components/client/ModeEndedNotice";
import type {
  PublicBoard,
  PublicModeView,
} from "@/utils/rankedAnswers/projection";

type TeamNames = Record<string, string>;
type BoardBuzzer = {
  game: { isBuzzerListening: boolean };
  gameTeams: { id: string; buzzerState: string }[];
};
export type HostRowAction = {
  pick: (rank: number) => void;
  disabled: boolean;
  shortcuts: boolean;
};

const list = (ids: string[], names: TeamNames) =>
  ids.map((id) => names[id] ?? "a team").join(" and ");

/** One line saying what's happening on the board right now. */
export function boardStatus(
  board: PublicBoard,
  names: TeamNames,
  buzzer?: BoardBuzzer,
): string {
  const name = (id: string | null) => (id ? (names[id] ?? "A team") : "A team");
  switch (board.phase) {
    case "faceOff":
      return `Face-off: ${list(board.faceOffTeams, names).replace(" and ", " vs ")}`;
    case "playOrPass":
      return `${name(board.faceOffWinner)} won the face-off: play or pass?`;
    case "control":
      return `${name(board.control)} is playing`;
    case "steal": {
      const stealers = board.stealers;
      const prize =
        board.bank > 0 && board.stealTakesBank
          ? ` for ${board.bank} points`
          : "";
      return stealers.length === 1
        ? `${name(stealers[0]!)} can steal${prize}!`
        : `Steal! Every other team gets one answer${prize}`;
    }
    case "turns": {
      const progress = board.lockedOut.length
        ? `cycle ${board.cycle}`
        : `${board.turn + 1} of ${board.maxTurns}`;
      return board.keepTurnOnHit
        ? `${name(board.currentTeam)}'s turn: keep going until a miss (${progress})`
        : `${name(board.currentTeam)}'s turn (${progress})`;
    }
    case "allPlay":
      return `Round ${board.round + 1} of ${board.maxRounds}: captains, give your team's answer`;
    case "open":
      return "Shout it out! Any team can answer";
    case "race": {
      const floor =
        board.control ??
        buzzer?.gameTeams.find((t) => t.buzzerState === "selected")?.id;
      if (floor) return `${name(floor)} has the floor.`;
      const race = !buzzer?.game.isBuzzerListening
        ? "Wait for the host to open the buzzer."
        : board.cycleUsed.length
          ? `Cycle ${board.cycle}: ${list(board.eligibleBuzzTeams, names)} can buzz.`
          : "Buzz in to answer!";
      return board.lockedOut.length
        ? `${race} Sitting out: ${list(board.lockedOut, names)}`
        : race;
    }
    case "closed":
      if (board.voided) return "Board voided: no points from this board";
      if (board.bankWinners.length > 0) {
        return `${list(board.bankWinners, names)} ${board.bankWinners.length === 1 ? "takes" : "take"} the bank: ${board.bank} points`;
      }
      if (board.endedBy === "cleared") return "Board cleared!";
      if (board.endedBy === "allOut")
        return "Board over: every team struck out";
      if (board.endedBy === "emptyCycle") {
        return "Board over: a full round found nothing new";
      }
      if (board.endedBy === "outOfTurns") {
        return "Board over: every team has had its turns";
      }
      return "Board over";
  }
}

/**
 * The board as everyone sees it: hidden answers show only their number.
 * `hostAnswers` (host desk only) shows hidden answers dimmed, for reading.
 */
export function RankedAnswersBoard({
  view,
  names,
  buzzer,
  hostAnswers,
  rowAction,
  size = "normal",
  scores,
}: {
  view: PublicModeView;
  names: TeamNames;
  buzzer: BoardBuzzer | undefined;
  hostAnswers?: { text: string; points: number }[];
  rowAction?: HostRowAction;
  size?: "normal" | "large";
  /** Team scores, to announce who reached the target score. */
  scores?: Record<string, number>;
}) {
  const board = view.board;
  const large = size === "large";
  const target = view.targetScore;
  const reached =
    target && scores
      ? Object.entries(scores)
          .filter(([, s]) => s >= target)
          .sort((a, b) => b[1] - a[1])
          .map(([id]) => id)
      : [];
  const targetLine = target ? (
    <p
      data-testid="ranked-target"
      className={`font-bold ${large ? "text-2xl" : "text-sm"} ${
        reached.length > 0 ? "text-stage-highlight" : "text-stage-muted"
      }`}
    >
      {reached.length > 0
        ? `🏆 ${list(reached, names)} reached ${target} points!`
        : `First to ${target} points wins`}
    </p>
  ) : null;
  if (!board) {
    return (
      <section
        aria-label="Ranked Answers board"
        className="stage bg-stage text-stage-foreground rounded-2xl p-6 text-center shadow-lg"
      >
        <p className={large ? "text-3xl font-bold" : "text-lg font-semibold"}>
          {view.finished
            ? "That's the last board!"
            : view.status === "ended"
              ? "Back to the buzzer"
              : "Get ready for the first board"}
        </p>
        {targetLine}
      </section>
    );
  }
  const half = Math.ceil(board.rows.length / 2);
  const columns = [board.rows.slice(0, half), board.rows.slice(half)];

  return (
    <section
      aria-label="Ranked Answers board"
      data-testid="ranked-board"
      className="stage bg-stage text-stage-foreground border-stage-tile-border/40 flex flex-col gap-3 rounded-2xl border p-4 shadow-lg"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          data-testid="ranked-prompt"
          className={`font-extrabold ${large ? "text-5xl" : "text-xl"}`}
        >
          {board.prompt}
        </h2>
        <span className="text-stage-muted text-sm">
          {board.role === "practice"
            ? "Practice board: no points"
            : board.role === "spare"
              ? "Tie-break board"
              : `Board ${view.mainBoardsStarted} of ${view.mainBoardsTotal}`}
          {board.multiplier > 1 && ` · ${board.multiplier}× points`}
        </span>
        {targetLine && <div className="w-full">{targetLine}</div>}
      </header>

      <p
        role="status"
        data-testid="ranked-status"
        className={`font-display text-stage-highlight text-center font-extrabold ${large ? "text-3xl" : "text-lg"}`}
      >
        {boardStatus(board, names, buzzer)}
      </p>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {columns.map((rows, c) => (
          <ol key={c} className="flex flex-col gap-2" start={c * half + 1}>
            {rows.map((row) => {
              const shown = row.text !== null;
              const host = hostAnswers?.[row.rank - 1];
              return (
                <li
                  key={row.rank}
                  data-testid="ranked-row"
                  data-shown={shown}
                  className={`relative flex items-center justify-between gap-2 rounded-md border-2 px-3 ${
                    large ? "py-3 text-2xl" : "py-2"
                  } ${
                    shown
                      ? row.leftover
                        ? "border-stage-tile-border bg-stage-tile text-stage-muted"
                        : "border-stage-highlight bg-stage-tile-revealed font-bold"
                      : "border-stage-tile-border bg-stage-tile"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span className="bg-stage flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold">
                      {row.rank}
                    </span>
                    {!shown && host && rowAction && (
                      <button
                        type="button"
                        className="enabled:hover:ring-stage-highlight focus-visible:ring-stage-highlight absolute inset-0 rounded-sm focus-visible:ring-2 enabled:cursor-pointer enabled:hover:ring-2 disabled:cursor-not-allowed"
                        aria-label={`#${row.rank} ${host.text}`}
                        aria-keyshortcuts={
                          rowAction.shortcuts && !rowAction.disabled
                            ? String(row.rank % 10)
                            : undefined
                        }
                        disabled={rowAction.disabled}
                        onClick={() => rowAction.pick(row.rank)}
                      />
                    )}
                    {shown ? (
                      <span>{row.text}</span>
                    ) : host ? (
                      <span className="text-stage-muted italic">
                        {host.text}
                      </span>
                    ) : (
                      <span className="sr-only">Hidden answer</span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {row.teams.length > 0 && (
                      <span className="text-stage-muted text-xs font-normal">
                        {list(row.teams, names)}
                      </span>
                    )}
                    <span className="min-w-8 text-right font-mono">
                      {shown ? (
                        row.points
                      ) : host ? (
                        <span className="text-stage-muted">{host.points}</span>
                      ) : (
                        ""
                      )}
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        ))}
      </div>

      {(board.phase === "control" ||
        board.phase === "steal" ||
        board.bank > 0) && (
        <div className="flex items-center justify-between gap-4">
          <span
            aria-label={`${board.strikes} of ${board.maxStrikes} strikes`}
            className="flex gap-1"
          >
            {Array.from({ length: board.maxStrikes }, (_, i) => (
              <span
                key={i}
                className={`font-black ${large ? "text-5xl" : "text-2xl"} ${
                  i < board.strikes
                    ? "text-stage-strike"
                    : "text-stage-muted/25"
                }`}
              >
                ✕
              </span>
            ))}
          </span>
          {board.usesBank && (
            <span className={`font-bold ${large ? "text-3xl" : "text-lg"}`}>
              Bank: <span data-testid="ranked-bank">{board.bank}</span>
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/** The board for a player page, from the page's live game state. */
export function LiveRankedAnswersBoard() {
  const { data } = useLiveGameState();
  if (data?.mode?.status === "ended") {
    return (
      <ModeEndedNotice
        mode={data.mode}
        gameFinished={data.game.status === "finished"}
      />
    );
  }
  if (data?.mode?.kind !== "rankedAnswers" || data.mode.status !== "running") {
    return null;
  }
  const names = Object.fromEntries(data.gameTeams.map((t) => [t.id, t.name]));
  const scores = Object.fromEntries(data.gameTeams.map((t) => [t.id, t.score]));
  return (
    <RankedAnswersBoard
      view={data.mode}
      names={names}
      scores={scores}
      buzzer={data}
    />
  );
}
