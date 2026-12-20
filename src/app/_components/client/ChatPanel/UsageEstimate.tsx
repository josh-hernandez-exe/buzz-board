"use client";

import { useState } from "react";
import { estimateGameSql, gamesRemaining } from "@/utils/gameUsage";

export function UsageEstimate({
  enabled,
  projection,
  teams,
  onDemand,
}: {
  enabled: boolean;
  projection: boolean;
  teams: number;
  onDemand: boolean;
}) {
  const [players, setPlayers] = useState("50");
  const [minutes, setMinutes] = useState("60");
  const [messages, setMessages] = useState("50");
  const [readers, setReaders] = useState("");
  const count = Number(players);
  const viewing = onDemand && readers ? Number(readers) : count;
  const valid =
    Number.isInteger(count) &&
    count >= 5 &&
    count <= 100 &&
    Number.isInteger(Number(minutes)) &&
    Number(minutes) >= 1 &&
    Number(minutes) <= 1440 &&
    (!enabled ||
      (messages !== "" &&
        Number.isInteger(Number(messages)) &&
        Number(messages) >= 0 &&
        Number(messages) <= 1000000 &&
        Number.isInteger(viewing) &&
        viewing >= 1 &&
        viewing <= count));
  const sql = valid
    ? estimateGameSql({
        chat: enabled,
        players: count,
        minutes: Number(minutes),
        messages: Number(messages),
        readers: viewing,
        teams,
        projection,
      })
    : null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      <label>
        Players (5–100)
        <input
          className="field w-full"
          type="number"
          min={5}
          max={100}
          value={players}
          onChange={(e) => setPlayers(e.target.value)}
        />
      </label>
      <label>
        Minutes (1–1,440)
        <input
          className="field w-full"
          type="number"
          min={1}
          max={1440}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      {enabled && (
        <>
          <label>
            Total messages (0–1,000,000)
            <input
              className="field w-full"
              type="number"
              min={0}
              max={1000000}
              value={messages}
              onChange={(e) => setMessages(e.target.value)}
            />
          </label>
          {onDemand && (
            <label>
              Players reading chat (blank means everyone)
              <input
                className="field w-full"
                type="number"
                min={1}
                max={count}
                value={readers}
                onChange={(e) => setReaders(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      <p role="status">
        {sql === null
          ? "Use whole numbers in range, with at most one reader per player."
          : `About ${sql.toLocaleString("en-US")} SQL statements per game. Monthly estimate: ${gamesRemaining(200000, sql)} Free / ${gamesRemaining(1000000, sql)} Starter games.`}
      </p>
      <p className="text-muted-foreground">
        Planning only, not live usage. Assumes 13 boards, one display, one
        server, no prior usage and a 20% reserve.
        {enabled &&
          (teams
            ? " Assumes 80% team messages."
            : " All messages go to Everyone.")}
      </p>
    </div>
  );
}
