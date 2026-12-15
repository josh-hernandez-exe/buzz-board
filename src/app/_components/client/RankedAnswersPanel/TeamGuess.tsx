"use client";

import { useState, type ReactNode } from "react";

import { BuzzedInNotice } from "@/app/_components/client/GameWhoBuzzedIn";
import { useLiveGameState } from "@/app/_components/client/LiveGameState";
import { Button } from "@/app/_components/ui/button";
import { HotkeyHint } from "@/app/_components/client/HotkeyHint";
import type { HostRowAction } from "@/app/_components/client/RankedAnswersBoard";
import { cn } from "@/app/_lib/utils";
import { useHotkeys } from "@/utils/useHotkeys";
import type { BoardState } from "@/utils/rankedAnswers/engine";

/** Repeating a speaker by override starts a fresh rotation among the willing players. */
function usedThisRotation(history: string[], members: Set<string>) {
  const used = new Set<string>();
  for (const id of history) {
    if (!members.has(id)) continue;
    if (used.has(id)) used.clear();
    used.add(id);
    if (used.size === members.size) used.clear();
  }
  return used;
}

export function TurnDesk({
  board,
  children,
}: {
  board: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section
        aria-label="Current turn"
        className="bg-surface-sunken flex min-w-0 flex-col gap-3 rounded-lg p-3 lg:col-start-2 lg:row-start-1"
      >
        {children}
      </section>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">{board}</div>
    </div>
  );
}

export function TeamGuess({
  team,
  board,
  heading,
  buzzedBy,
  buzzer,
  rotate,
  disabled,
  shown,
  onJudge,
  onPass,
  renderBoard,
  hidden,
  wrongLabel,
  children,
}: {
  team: string;
  board: BoardState;
  heading: ReactNode;
  buzzedBy: string | null;
  /** The phone buzzer picks the team: say so when the host called it instead. */
  buzzer: boolean;
  rotate: boolean;
  disabled: boolean;
  shown: { id: string; text: string }[];
  onJudge: (id: string | null, speakerId?: string) => void;
  onPass: () => void;
  renderBoard: (action?: HostRowAction) => ReactNode;
  hidden: { id: string; rank: number }[];
  wrongLabel: string;
  children: ReactNode;
}) {
  const live = useLiveGameState().data;
  const floor = live?.gameTeams.find((t) => t.id === team);
  const members = Object.values(live?.gameUsers ?? {})
    .filter((p) => p.gameTeamId === team)
    .sort((a, b) => a.index - b.index);
  const history = (board.speakerHistory ?? [])
    .filter((entry) => entry.team === team)
    .map((entry) => entry.speakerId);
  const used = usedThisRotation(history, new Set(members.map((p) => p.id)));
  const [override, setOverride] = useState(false);
  const [selected, setSelected] = useState("");
  const eligible = members.filter(
    (p) =>
      !rotate ||
      override ||
      (!used.has(p.id) && (members.length === 1 || p.id !== history.at(-1))),
  );
  const current = eligible.some((p) => p.id === selected) ? selected : "";
  const needsSpeaker = rotate && !override && !current;
  const judge = (id: string | null) => onJudge(id, current || undefined);
  const blocked = disabled || needsSpeaker;
  const shortcuts = useHotkeys(
    {
      ...Object.fromEntries(
        hidden.map((a) => [String(a.rank % 10), () => judge(a.id)]),
      ),
      x: () => judge(null),
    },
    !blocked,
  );
  return (
    <TurnDesk
      board={renderBoard({
        pick: (rank) => {
          const answer = hidden.find((a) => a.rank === rank);
          if (answer) judge(answer.id);
        },
        disabled: blocked,
        shortcuts,
      })}
    >
      {heading}
      {live && buzzedBy ? (
        <div role="status">
          <BuzzedInNotice state={live} teamId={team} userId={buzzedBy} />
        </div>
      ) : (
        buzzer && (
          <p role="status" className="text-muted-foreground text-xs">
            Called by host
          </p>
        )
      )}
      {children}
      <div className="flex flex-col gap-2 text-sm">
        {members.length ? (
          <ul aria-label="Team roster" className="flex flex-wrap gap-1.5">
            {members.map((p) => (
              <li
                key={p.id}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-xs",
                  p.id === current
                    ? "border-primary bg-primary/10 font-semibold"
                    : "border-border",
                )}
              >
                {p.name}
                {floor?.captainId === p.id && (
                  <>
                    <span aria-hidden="true"> ★</span>
                    <span className="sr-only">, captain</span>
                  </>
                )}
                {history.includes(p.id) && (
                  <>
                    <span aria-hidden="true"> ✓</span>
                    <span className="sr-only">, answered this board</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-xs">No players</p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label className="flex items-center gap-2">
            Speaker
            <select
              className="field px-2 py-1"
              value={current}
              disabled={disabled}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">
                {rotate && !override ? "Choose…" : "Unnamed"}
              </option>
              {eligible.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          {rotate && (
            <label
              className="flex items-center gap-1 text-xs"
              title="Skip the rotation: repeat a volunteer, or leave the speaker unnamed"
            >
              <input
                type="checkbox"
                checked={override}
                onChange={(e) => {
                  setOverride(e.target.checked);
                  setSelected("");
                }}
              />
              Override rotation
            </label>
          )}
        </div>
        {needsSpeaker && (
          <p className="text-muted-foreground text-xs">
            Pick the speaker first.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-start gap-2">
        <Button
          variant="destructive"
          disabled={blocked}
          onClick={() => judge(null)}
        >
          {wrongLabel}
        </Button>
        <Button
          variant="outline"
          disabled={disabled}
          onClick={onPass}
          title="Ends the turn with no points and no strike"
        >
          Pass / timeout
        </Button>
        {shown.length > 0 && (
          <details className="text-sm">
            <summary
              className="cursor-pointer py-2"
              title="A repeat of a shown answer counts as a miss"
            >
              Duplicate…
            </summary>
            <div className="mt-1 flex flex-wrap gap-2">
              {shown.map((row) => (
                <Button
                  key={row.id}
                  size="sm"
                  variant="outline"
                  aria-label={`Duplicate: ${row.text}`}
                  disabled={disabled || needsSpeaker}
                  onClick={() => judge(row.id)}
                >
                  {row.text}
                </Button>
              ))}
            </div>
          </details>
        )}
      </div>
      <HotkeyHint
        parts={[
          [
            hidden.some((a) => a.rank === 10) ? "1–9, 0 for #10" : "1–9",
            "answer",
          ],
          ["X", "miss"],
        ]}
      />
    </TurnDesk>
  );
}
