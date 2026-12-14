"use client";

import { useState, type ReactNode } from "react";

import { useLiveGameState } from "@/app/_components/client/LiveGameState";
import { Button } from "@/app/_components/ui/button";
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

export function TeamGuess({
  team,
  board,
  buzzedBy,
  rotate,
  disabled,
  shown,
  onJudge,
  onPass,
  renderAnswers,
}: {
  team: string;
  board: BoardState;
  buzzedBy: string | null;
  rotate: boolean;
  disabled: boolean;
  shown: { id: string; text: string }[];
  onJudge: (id: string | null, speakerId?: string) => void;
  onPass: () => void;
  renderAnswers: (
    judge: (id: string | null) => void,
    disabled: boolean,
  ) => ReactNode;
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
  return (
    <div className="flex flex-col gap-3">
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
      {renderAnswers(judge, disabled || needsSpeaker)}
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
      <Button
        className="self-start"
        variant="outline"
        disabled={disabled}
        onClick={onPass}
      >
        Pass / timeout — no points or strike
      </Button>
    </div>
  );
}
