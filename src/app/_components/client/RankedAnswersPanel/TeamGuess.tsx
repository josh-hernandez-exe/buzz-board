"use client";

import { useState, type ReactNode } from "react";

import { useLiveGameState } from "@/app/_components/client/LiveGameState";
import { Button } from "@/app/_components/ui/button";
import { HotkeyHint } from "@/app/_components/client/HotkeyHint";
import type { HostRowAction } from "@/app/_components/client/RankedAnswersBoard";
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
  buzzedBy,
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
  buzzedBy: string | null;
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
      {children}
      <fieldset className="border-border flex flex-col gap-2 rounded-lg border p-3 text-sm">
        <legend className="px-1 font-semibold">
          On the floor: {floor?.name ?? "Team"}
        </legend>
        <p>
          {buzzedBy && live?.gameUsers[buzzedBy]
            ? `Buzzed by ${live.gameUsers[buzzedBy].name}.`
            : "Host-called turn."}{" "}
          Select who actually answered, including a teammate answering by text.
        </p>
        {members.length ? (
          <ul
            aria-label="Team roster"
            className="flex flex-wrap gap-x-4 gap-y-1"
          >
            {members.map((p) => (
              <li key={p.id}>
                {p.name}
                {floor?.captainId === p.id && " · captain"}
                {p.id === current && " · current speaker"}
                {history.includes(p.id)
                  ? " · answered this board"
                  : " · not yet heard"}
              </li>
            ))}
          </ul>
        ) : (
          <p>No players on this team.</p>
        )}
        <label className="flex flex-col gap-1">
          Actual speaker
          <select
            className="field px-2 py-1"
            value={current}
            disabled={disabled}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="">
              {rotate && !override
                ? "Choose a speaker…"
                : "Not attributed / private text"}
            </option>
            {eligible.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {rotate && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={override}
              onChange={(e) => {
                setOverride(e.target.checked);
                setSelected("");
              }}
            />
            Host override: skip, repeat a volunteer, or leave speaker unnamed
          </label>
        )}
      </fieldset>
      <p className="text-sm">
        {needsSpeaker
          ? "Choose the speaker, then tap their answer on the board."
          : "Tap a hidden row on the board to score the answer."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="destructive"
          disabled={blocked}
          onClick={() => judge(null)}
        >
          {wrongLabel}
        </Button>
        <Button variant="outline" disabled={disabled} onClick={onPass}>
          Pass / timeout — no points or strike
        </Button>
      </div>
      {shown.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            Duplicate: already revealed (counts as a miss)
          </summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {shown.map((row) => (
              <Button
                key={row.id}
                variant="outline"
                disabled={disabled || needsSpeaker}
                onClick={() => judge(row.id)}
              >
                Duplicate: {row.text}
              </Button>
            ))}
          </div>
        </details>
      )}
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
