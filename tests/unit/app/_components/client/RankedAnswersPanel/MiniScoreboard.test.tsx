/**
 * The host's mini scoreboard follows a real game: board states come from the
 * engine, buzzer state from the live game, as on the host desk.
 */
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { teamTiles } from "@/app/_components/client/RankedAnswersPanel/MiniScoreboard";
import { MiniScoreboard } from "@/app/_components/client/RankedAnswersPanel/MiniScoreboard";
import type { PrivateGameState } from "@/types";
import {
  contentSchema,
  presetRules,
  type Content,
  type PresetId,
} from "@/utils/rankedAnswers/content";
import {
  apply,
  initialState,
  type Action,
  type EngineState,
} from "@/utils/rankedAnswers/engine";
import { projectPublic } from "@/utils/rankedAnswers/projection";

const teams = ["A", "B", "C", "D"];

function content(preset: PresetId): Content {
  return contentSchema.parse({
    rules: presetRules(preset, teams.length),
    boards: ["b1", "b2"].map((id) => ({
      id,
      role: "main",
      prompt: `Board ${id}`,
      answers: [50, 40, 30, 20, 10].map((points, i) => ({
        id: `${id}-a${i + 1}`,
        text: `Answer ${i + 1}`,
        aliases: [],
        points,
      })),
    })),
  });
}

function board(c: Content, actions: Action[]) {
  let state: EngineState = initialState(teams);
  for (const action of actions)
    state = apply(c, state, action)._unsafeUnwrap().state;
  return projectPublic(c, state, "running").board;
}

type Live = Pick<PrivateGameState, "game" | "buzzWinner" | "buzzQueue">;
const live = (over: Partial<Live> = {}): Live => ({
  game: { buzzerMode: "first" } as Live["game"],
  buzzWinner: null,
  buzzQueue: [],
  ...over,
});
const won = (team: string): Partial<Live> => ({
  buzzWinner: { gameTeamId: team, gameUserId: `${team}-phone` },
});

const labels = (b: ReturnType<typeof board>, l: Live = live()) =>
  Object.fromEntries(
    Object.entries(teamTiles(teams, b, l)).map(([t, tile]) => [t, tile.label]),
  );

const start: Action = { type: "startBoard", boardId: "b1" };
const race = (team: string, n: number | null): Action => ({
  type: "raceAnswer",
  team,
  answerId: n === null ? null : `b1-a${n}`,
});

describe("teamTiles: Buzz in and keep answering", () => {
  const c = content("buzzStreak");

  it("is blank until a team buzzes, then names who is answering", () => {
    const b = board(c, [start]);
    expect(labels(b)).toEqual({ A: null, B: null, C: null, D: null });
    expect(labels(b, live(won("C")))).toMatchObject({ C: "Answering" });
  });

  it("keeps the streak team answering after the buzz is used up", () => {
    const b = board(c, [start, race("C", 1)]);
    expect(labels(b)).toEqual({ A: null, B: null, C: "Answering", D: null });
  });

  it("marks a struck-out team Out and a passing team Played until the next cycle", () => {
    const b = board(c, [
      start,
      race("C", 1),
      race("C", null),
      { type: "passTurn", team: "B" },
    ]);
    expect(labels(b)).toEqual({ A: null, B: "Played", C: "Out", D: null });
    expect(teamTiles(teams, b, live()).C!.tone).toBe("out");

    const nextCycle = board(c, [
      start,
      race("C", null),
      { type: "passTurn", team: "B" },
      { type: "passTurn", team: "A" },
      { type: "passTurn", team: "D" },
    ]);
    expect(labels(nextCycle)).toEqual({ A: null, B: null, C: "Out", D: null });
  });

  it("shows the queue order behind the team answering", () => {
    const b = board(c, [start]);
    const queue = live({
      game: { buzzerMode: "queue" } as Live["game"],
      buzzQueue: [
        {
          id: "1",
          position: 1,
          gameTeamId: "A",
          gameUserId: "a",
          status: "answering",
        },
        {
          id: "2",
          position: 2,
          gameTeamId: "D",
          gameUserId: "d",
          status: "waiting",
        },
        {
          id: "3",
          position: 3,
          gameTeamId: "B",
          gameUserId: "b",
          status: "waiting",
        },
      ],
    });
    expect(labels(b, queue)).toEqual({
      A: "Answering",
      B: "#2 in line",
      C: null,
      D: "#1 in line",
    });
  });

  it("clears every label between boards and marks teams left off a board", () => {
    const closed = board(c, [start, race("C", null), { type: "closeBoard" }]);
    expect(labels(closed, live(won("A")))).toMatchObject({ B: null, C: null });

    const tiebreak = board(c, [
      { type: "startBoard", boardId: "b1", teams: ["A", "B"] },
    ]);
    expect(labels(tiebreak)).toEqual({
      A: null,
      B: null,
      C: "Not playing",
      D: "Not playing",
    });
  });
});

describe("teamTiles: other play styles", () => {
  it("fixed turns: the team whose turn it is", () => {
    const b = board(content("roundRobin"), [start]);
    expect(labels(b)).toEqual({ A: "Answering", B: null, C: null, D: null });
  });

  it("buzzer face-off: who buzzed, and who else is facing off", () => {
    const b = board(content("classic"), [start]);
    expect(b!.phase).toBe("faceOff");
    const [first, second] = b!.faceOffTeams;
    expect(labels(b, live(won(second!)))).toMatchObject({
      [first!]: "Face-off",
      [second!]: "Buzzed in",
    });
  });
});

describe("MiniScoreboard", () => {
  const names = teams.map((id, i) => ({
    id,
    name: `Team ${id}`,
    score: i * 10,
  }));

  it("shows each team's name, score and state, keeping a line for blank states", () => {
    const b = board(content("buzzStreak"), [start, race("C", null)]);
    render(<MiniScoreboard teams={names} board={b} live={live(won("A"))} />);
    const list = screen.getByRole("list", { name: "Team scores" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "Team A0Answering",
      "Team B10\u00a0",
      "Team C20Out",
      "Team D30\u00a0",
    ]);
    expect(items.map((li) => li.dataset.state)).toEqual([
      "Answering",
      "",
      "Out",
      "",
    ]);
  });
});
