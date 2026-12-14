/**
 * Every rule option and play style, one board at a time. The board's rows
 * are worth 50/40/30/20/10 so each test's points are easy to check.
 */
import { describe, expect, it } from "vitest";

import {
  contentSchema,
  optionsFor,
  preflight,
  PRESETS,
  presetRules,
  resolveRules,
  rulesSchema,
  type Content,
  type Rules,
} from "@/utils/rankedAnswers/content";
import {
  apply,
  currentTurnTeam,
  eligibleBuzzTeams,
  initialState,
  stealersOf,
  undoTo,
  type Action,
  type EngineState,
} from "@/utils/rankedAnswers/engine";
import { projectPublic } from "@/utils/rankedAnswers/projection";

const board = (id: string, role: "main" | "practice" | "spare" = "main") => ({
  id,
  role,
  prompt: `Board ${id}`,
  answers: [50, 40, 30, 20, 10].map((points, i) => ({
    id: `${id}-a${i + 1}`,
    text: `Answer ${i + 1}`,
    aliases: [],
    points,
  })),
});

function content(rules: Partial<Rules>): Content {
  return contentSchema.parse({
    rules: {
      playStyle: "classic",
      pointValuesByRank: [50, 40, 30, 20, 10],
      multiplier: 1,
      strikes: 3,
      turnCycles: 2,
      allPlayRounds: 3,
      faceOffMethod: "buzzer",
      ...rules,
    },
    boards: [board("b1"), board("b2"), board("p", "practice")],
  });
}

const a = (n: number, b = "b1") => `${b}-a${n}`;

function play(c: Content, teams: string[], actions: Action[]) {
  let state: EngineState = initialState(teams);
  const totals: Record<string, number> = Object.fromEntries(
    teams.map((t) => [t, 0]),
  );
  for (const action of actions) {
    const step = apply(c, state, action)._unsafeUnwrap();
    state = step.state;
    for (const [t, p] of Object.entries(step.scores)) totals[t]! += p;
  }
  return { state, totals, board: state.board! };
}

const two = ["A", "B"];
const four = ["A", "B", "C", "D"];
const start = (boardId = "b1"): Action => ({ type: "startBoard", boardId });
const answer = (n: number | null, b = "b1"): Action => ({
  type: "answer",
  answerId: n === null ? null : a(n, b),
});
const strikes = (k: number) => Array.from({ length: k }, () => answer(null));

describe("rule options", () => {
  it("fills in each style's defaults, so drafts saved before the options still load", () => {
    const old = rulesSchema.parse({
      playStyle: "faceOffLadder",
      pointValuesByRank: [30, 20, 10, 5],
      multiplier: 1,
      strikes: 3,
      turnCycles: 2,
      allPlayRounds: 3,
      faceOffMethod: "secret",
    });
    expect(resolveRules(old)).toMatchObject({
      stealBy: "everyone",
      allowPass: true,
      scoring: "bank",
      stealReward: "bankPlusRow",
      stealWinner: "bestRow",
      sharedAnswers: "full",
      raceLockout: "untilNextFind",
      missPenalty: 0,
      targetScore: null,
    });
    // Saved before the two-team style was retired: loads as the classic
    // feud ladder, whose steal default (every other team) is the same as
    // the old one with two teams.
    const legacy = contentSchema.parse({
      rules: { ...old, playStyle: "classic" },
      boards: [],
    });
    expect(legacy.rules.playStyle).toBe("faceOffLadder");
    expect(resolveRules(legacy.rules).stealBy).toBe("everyone");
  });

  it("every preset is valid and passes preflight at its smallest team count", () => {
    for (const preset of PRESETS) {
      const rules = presetRules(preset.id, preset.teams[0]);
      const c = contentSchema.parse({
        rules,
        boards: [board("b1"), board("s", "spare")],
      });
      expect(preflight(c, preset.teams[0]).blocking, preset.id).toEqual([]);
    }
  });

  it("only shows the options that matter for a style", () => {
    const o = optionsFor(presetRules("allPlay", 10));
    expect(o.sharedAnswers).toBe(true);
    expect(o.stealBy).toBe(false);
    expect(o.missPenalty).toBe(false);
    expect(optionsFor(presetRules("classic", 2)).allowPass).toBe(true);
    expect(optionsFor(presetRules("noFaceOff", 2)).allowPass).toBe(false);
    expect(
      optionsFor({ ...presetRules("classic", 2), scoring: "direct" })
        .stealReward,
    ).toBe(false);
  });
});

describe("face-off styles", () => {
  it("no face-off: teams take turns playing whole boards", () => {
    const c = content({ faceOffMethod: "none" });
    const first = play(c, two, [start()]);
    expect(first.board).toMatchObject({ phase: "control", control: "A" });

    const second = play(c, two, [start(), { type: "closeBoard" }, start("b2")]);
    expect(second.board).toMatchObject({ phase: "control", control: "B" });
  });

  it("no face-off with more teams: every team plays a board in turn", () => {
    const c = contentSchema.parse({
      ...content({ playStyle: "faceOffLadder", faceOffMethod: "none" }),
      boards: ["b1", "b2", "b3", "b4"].map((id) => board(id)),
    });
    const controls: string[] = [];
    let state = initialState(four);
    for (const id of ["b1", "b2", "b3", "b4"]) {
      state = apply(c, state, start(id))._unsafeUnwrap().state;
      controls.push(state.board!.control!);
      expect(state.board!.faceOffTeams[0]).toBe(state.board!.control);
      state = apply(c, state, { type: "closeBoard" })._unsafeUnwrap().state;
    }
    expect(controls).toEqual(["A", "B", "C", "D"]);
  });

  it("no pass: the face-off winner plays", () => {
    const c = content({ allowPass: false });
    const { board: b } = play(c, two, [
      start(),
      {
        type: "faceOff",
        answers: [
          { team: "A", answerId: a(2) },
          { team: "B", answerId: a(3) },
        ],
      },
    ]);
    expect(b).toMatchObject({ phase: "control", control: "A", bank: 70 });
  });

  it("direct scoring: rows score for whoever found them, and a steal is just the row", () => {
    const c = content({ scoring: "direct" });
    const { board: b, totals } = play(c, two, [
      start(),
      {
        type: "faceOff",
        answers: [
          { team: "A", answerId: a(2) },
          { team: "B", answerId: a(3) },
        ],
      },
      { type: "playOrPass", play: true },
      answer(4),
      ...strikes(3),
      { type: "steal", answers: { B: a(1) } },
    ]);
    expect(totals).toEqual({ A: 40 + 20, B: 30 + 50 });
    expect(b).toMatchObject({ phase: "closed", bank: 0, bankWinners: [] });
  });

  it("no steal: striking out ends the board and the playing team keeps the bank", () => {
    const c = content({ stealBy: "none", faceOffMethod: "none" });
    const { board: b, totals } = play(c, two, [
      start(),
      answer(1),
      ...strikes(3),
    ]);
    expect(b.phase).toBe("closed");
    expect(totals).toEqual({ A: 50, B: 0 });
  });

  it("head-to-head: only the face-off opponent may steal", () => {
    const c = content({ playStyle: "faceOffLadder", stealBy: "opponent" });
    const { state } = play(c, four, [
      start(),
      {
        type: "faceOff",
        answers: [
          { team: "A", answerId: a(1) },
          { team: "B", answerId: null },
        ],
      },
      { type: "playOrPass", play: true },
      ...strikes(3),
    ]);
    expect(stealersOf(c.rules, state.board!)).toEqual(["B"]);
    const refused = apply(c, state, {
      type: "steal",
      answers: { C: a(2) },
    });
    expect(refused._unsafeUnwrapErr()).toEqual({
      kind: "unknownTeam",
      team: "C",
    });
  });

  it("every correct stealer can take the bank", () => {
    const c = content({
      playStyle: "faceOffLadder",
      stealWinner: "allCorrect",
      faceOffMethod: "none",
    });
    const { totals } = play(c, four, [
      start(),
      answer(1),
      ...strikes(3),
      { type: "steal", answers: { B: a(2), C: a(5), D: null } },
    ]);
    // Bank 50 to both correct stealers, plus each one's own row.
    expect(totals).toEqual({ A: 0, B: 50 + 40, C: 50 + 10, D: 0 });
  });

  it("a steal can be worth only the row, leaving the bank with the playing team", () => {
    const c = content({ stealReward: "rowOnly", faceOffMethod: "none" });
    const { totals, board: b } = play(c, two, [
      start(),
      answer(1),
      ...strikes(3),
      { type: "steal", answers: { B: a(2) } },
    ]);
    expect(totals).toEqual({ A: 50, B: 40 });
    expect(b.bankWinners).toEqual(["A"]);
  });

  it("a miss penalty comes off the playing team for each strike", () => {
    const c = content({
      missPenalty: 5,
      faceOffMethod: "none",
      stealBy: "none",
    });
    const { totals } = play(c, two, [start(), answer(2), ...strikes(3)]);
    expect(totals).toEqual({ A: 40 - 15, B: 0 });
  });

  it("a practice board never changes scores, even with a penalty", () => {
    const c = content({ missPenalty: 5, faceOffMethod: "none" });
    const { totals } = play(c, two, [start("p"), answer(1, "p"), answer(null)]);
    expect(totals).toEqual({ A: 0, B: 0 });
  });
});

describe("turn styles", () => {
  it("resumes legacy Pass-along for every configured cycle despite a retained round-robin flag", () => {
    const c = content({
      playStyle: "passAlong",
      turnCycles: 2,
      endOnEmptyCycle: true,
    });
    const { state } = play(c, two, [start(), answer(null)]);
    // Older running boards recorded the turn but not the cycle fields.
    delete state.board!.cycle;
    delete state.board!.cycleUsed;
    const next = apply(c, state, answer(null))._unsafeUnwrap().state;
    expect(next.board).toMatchObject({ phase: "turns", cycle: 2 });
    expect(currentTurnTeam(next.board!)).toBe("A");
    const last = apply(c, next, answer(null))._unsafeUnwrap().state;
    expect(
      apply(c, last, answer(null))._unsafeUnwrap().state.board,
    ).toMatchObject({
      phase: "closed",
      endedBy: "outOfTurns",
    });
    expect(optionsFor(c.rules).endOnEmptyCycle).toBe(false);
  });

  it("pass-along: a team keeps the turn until it misses", () => {
    const c = content({ playStyle: "passAlong", turnCycles: 1 });
    const { board: b, totals } = play(
      c,
      ["A", "B", "C"],
      [
        start(),
        answer(1),
        answer(2),
        answer(null), // A misses: B's turn
        answer(3),
        answer(null), // C's turn
      ],
    );
    expect(totals).toEqual({ A: 90, B: 30, C: 0 });
    expect(
      projectPublic(c, { ...initialState([]), board: b }, "running").board,
    ).toMatchObject({ currentTeam: "C", keepTurnOnHit: true });
    const after = apply(
      c,
      { ...initialState(["A", "B", "C"]), board: b },
      answer(null),
    );
    expect(after._unsafeUnwrap().state.board!.phase).toBe("closed");
  });

  it("round robin: a miss penalty applies to the team whose turn it was", () => {
    const c = content({ playStyle: "roundRobin", missPenalty: 3 });
    const { totals } = play(c, two, [start(), answer(null), answer(1)]);
    expect(totals).toEqual({ A: -3, B: 50 });
  });

  it("resumes a legacy fixed turn without resetting the cycle or eliminating anyone", () => {
    const c = content({ playStyle: "roundRobin", strikes: 1 });
    const { state, board: b } = play(c, two, [start(), answer(null)]);
    delete b.cycle;
    delete b.cycleUsed;
    delete b.teamStrikes;
    delete b.speakerHistory;
    expect(currentTurnTeam(b)).toBe("B");
    const { state: next } = apply(c, state, answer(null))._unsafeUnwrap();
    expect(next.board).toMatchObject({ cycle: 2, lockedOut: [] });
    expect(currentTurnTeam(next.board!)).toBe("A");
    expect(resolveRules(c.rules)).toMatchObject({
      rotateSpeakers: false,
      teamStrikeLimit: null,
      possession: "oneGuess",
    });
  });

  it("a sole survivor can play beyond the fixed cycle limit until striking out", () => {
    const c = content({
      playStyle: "roundRobin",
      turnCycles: 1,
      teamStrikeLimit: 1,
    });
    const { board, totals } = play(c, two, [
      start(),
      answer(null),
      answer(1),
      answer(2),
      answer(null),
    ]);
    expect(totals).toEqual({ A: 0, B: 90 });
    expect(board.endedBy).toBe("allOut");
  });

  it("fixed streaks lose the turn on a duplicate, skip teams that are out, and allow a free pass", () => {
    const c = content({
      playStyle: "roundRobin",
      possession: "streak",
      teamStrikeLimit: 1,
      missPenalty: 5,
    });
    const {
      state,
      board: b,
      totals,
    } = play(
      c,
      ["A", "B", "C"],
      [
        start(),
        { type: "answer", answerId: a(1), speakerId: "a1" },
        { type: "answer", answerId: a(1), speakerId: "a2" },
        { type: "passTurn", team: "B" },
        { type: "answer", answerId: a(2), speakerId: "c1" },
        { type: "passTurn", team: "C" },
      ],
    );
    expect(totals).toEqual({ A: 45, B: 0, C: 40 });
    expect(b).toMatchObject({
      lockedOut: ["A"],
      cycle: 2,
      cycleUsed: [],
      teamStrikes: { A: 1 },
    });
    expect(b.speakerHistory).toEqual([
      { team: "A", speakerId: "a1" },
      { team: "A", speakerId: "a2" },
      { team: "C", speakerId: "c1" },
    ]);
    expect(currentTurnTeam(b)).toBe("B");
    expect(apply(c, state, { type: "passTurn", team: "C" }).isErr()).toBe(true);
    expect(
      apply(c, state, {
        type: "raceAnswer",
        team: "C",
        answerId: a(3),
      }).isErr(),
    ).toBe(true);
  });
});

describe("buzzer round robin", () => {
  const race = (
    team: string,
    n: number | null,
    speakerId?: string,
  ): Action => ({
    type: "raceAnswer",
    team,
    answerId: n === null ? null : a(n),
    speakerId,
  });
  const pass = (team: string): Action => ({ type: "passTurn", team });

  it("races the unplayed teams in any order; a strike ends possession, not necessarily board eligibility", () => {
    const c = content({
      playStyle: "buzzRotation",
      teamStrikeLimit: 2,
      missPenalty: 3,
      turnCycles: 1,
    });
    const teams = ["A", "B", "C"];
    const {
      state,
      board: b,
      totals,
    } = play(c, teams, [start(), race("C", 1), race("A", 1, "a1")]);
    expect(eligibleBuzzTeams(b)).toEqual(["B"]);
    expect(b).toMatchObject({
      phase: "race",
      teamStrikes: { A: 1 },
      lockedOut: [],
      cycleUsed: ["C", "A"],
    });
    expect(totals).toEqual({ A: -3, B: 0, C: 50 });
    for (const action of [race("C", 2), pass("A"), race("other", 2)]) {
      expect(apply(c, state, action).isErr()).toBe(true);
    }
    expect(
      apply(c, state, {
        type: "raceAnswer",
        team: "B",
        answerId: "unknown",
      })._unsafeUnwrapErr(),
    ).toEqual({ kind: "unknownAnswer" });
    const next = apply(c, state, pass("B"))._unsafeUnwrap();
    expect(next.scores).toEqual({});
    expect(eligibleBuzzTeams(next.state.board!)).toEqual(teams);
    const out = apply(c, next.state, race("A", null, "a2"))._unsafeUnwrap();
    expect(out.state.board).toMatchObject({
      cycle: 2,
      teamStrikes: { A: 2 },
      lockedOut: ["A"],
      cycleUsed: ["A"],
    });
    const third = apply(
      c,
      apply(c, out.state, pass("B"))._unsafeUnwrap().state,
      pass("C"),
    )._unsafeUnwrap().state;
    expect(eligibleBuzzTeams(third.board!)).toEqual(["B", "C"]);
    expect(third.board!.cycle).toBe(3);
    expect(apply(c, third, race("A", 3))._unsafeUnwrapErr()).toMatchObject({
      kind: "teamLockedOut",
    });
  });

  it("does not cap cycles, even with one survivor; all out closes and a new board starts fresh", () => {
    const c = content({ playStyle: "buzzRotation", turnCycles: 1 });
    const { state } = play(c, two, [
      start(),
      race("A", null, "a1"),
      ...Array.from({ length: 6 }, () => pass("B")),
    ]);
    expect(eligibleBuzzTeams(state.board!)).toEqual(["B"]);
    expect(state.board!.cycle).toBe(7);
    const out = apply(c, state, race("B", null))._unsafeUnwrap();
    expect(out.state.board).toMatchObject({
      phase: "closed",
      endedBy: "allOut",
    });
    expect(eligibleBuzzTeams(out.state.board!)).toEqual([]);
    const fresh = apply(c, out.state, start("b2"))._unsafeUnwrap();
    expect(fresh.state.board).toMatchObject({
      phase: "race",
      cycle: 1,
      cycleUsed: [],
      lockedOut: [],
      teamStrikes: {},
      speakerHistory: [],
      control: null,
    });
    expect(eligibleBuzzTeams(fresh.state.board!)).toEqual(two);
  });

  it("holds the fair streak without a second buzz, releases on pass or miss, and ends only on a full empty cycle", () => {
    const c = content({
      playStyle: "buzzRotation",
      possession: "streak",
      teamStrikeLimit: 2,
      endOnEmptyCycle: true,
    });
    const { state, board: b } = play(c, two, [
      start(),
      race("B", 2, "player-one"),
      race("B", 1, "player-two"),
    ]);
    const view = projectPublic(c, state, "running").board!;
    expect(view).toMatchObject({
      eligibleBuzzTeams: [],
      phase: "race",
      control: "B",
      cycle: 1,
      teamStrikes: {},
      keepTurnOnHit: true,
    });
    expect(view).not.toHaveProperty("speakerHistory");
    expect(JSON.stringify(view)).not.toContain("player-one");
    expect(b.speakerHistory).toEqual([
      { team: "B", speakerId: "player-one" },
      { team: "B", speakerId: "player-two" },
    ]);
    expect(apply(c, state, race("A", 3)).isErr()).toBe(true);
    expect(apply(c, state, pass("A")).isErr()).toBe(true);
    const relinquished = apply(c, state, pass("B"))._unsafeUnwrap().state;
    expect(eligibleBuzzTeams(relinquished.board!)).toEqual(["A"]);
    const next = apply(c, relinquished, race("A", 1))._unsafeUnwrap().state;
    expect(next.board).toMatchObject({
      phase: "race",
      cycle: 2,
      lockedOut: [],
      teamStrikes: { A: 1 },
    });
    const miss = apply(c, next, race("B", null))._unsafeUnwrap().state;
    const end = apply(c, miss, pass("A"))._unsafeUnwrap().state;
    expect(end.board).toMatchObject({
      phase: "closed",
      endedBy: "emptyCycle",
      teamStrikes: { A: 1, B: 1 },
    });
  });

  it("rehearses for zero points and undo restores the speaker, strike, turn and visible rows", () => {
    const c = content({
      playStyle: "buzzRotation",
      possession: "streak",
      teamStrikeLimit: 1,
      missPenalty: 4,
      rotateSpeakers: true,
    });
    const { state: startState } = play(c, two, [start("p")]);
    const found = apply(c, startState, {
      type: "raceAnswer",
      team: "A",
      answerId: a(1, "p"),
      speakerId: "private-player",
    })._unsafeUnwrap();
    const miss = apply(
      c,
      found.state,
      race("A", null, "other-player"),
    )._unsafeUnwrap();
    expect(found.scores).toEqual({});
    expect(miss.scores).toEqual({});
    expect(miss.state.board).toMatchObject({ control: null, lockedOut: ["A"] });
    const restored = undoTo(miss.state, found.state);
    expect(restored.board).toMatchObject({
      control: "A",
      cycleUsed: [],
      teamStrikes: {},
      lockedOut: [],
      speakerHistory: [{ team: "A", speakerId: "private-player" }],
    });
    expect(eligibleBuzzTeams(restored.board!)).toEqual([]);
    const beforeFind = undoTo(restored, startState);
    expect(eligibleBuzzTeams(beforeFind.board!)).toEqual(two);
    expect(beforeFind.board!.speakerHistory).toEqual([]);
    const publicBoard = projectPublic(c, beforeFind, "running").board!;
    expect(publicBoard.rows[0]).toMatchObject({
      leftover: true,
      teams: [],
      points: 0,
    });
    expect(publicBoard.rows[1]).toMatchObject({ text: null, points: null });
  });
});

describe("buzz race", () => {
  const race = (team: string, n: number | null): Action => ({
    type: "raceAnswer",
    team,
    answerId: n === null ? null : a(n),
  });

  it("a wrong answer sits the team out until the next answer is found", () => {
    const c = content({ playStyle: "buzzRace" });
    const { state } = play(c, four, [start(), race("A", null)]);
    expect(state.board!.lockedOut).toEqual(["A"]);
    expect(apply(c, state, race("A", 1))._unsafeUnwrapErr()).toEqual({
      kind: "teamLockedOut",
      team: "A",
    });

    const { board: b, totals } = play(c, four, [
      start(),
      race("A", null),
      race("B", 2),
    ]);
    expect(totals).toMatchObject({ A: 0, B: 40 });
    expect(b.lockedOut).toEqual([]);
  });

  it("if every team misses the same answer, everyone gets another go", () => {
    const c = content({ playStyle: "buzzRace" });
    const { board: b } = play(c, two, [
      start(),
      race("A", null),
      race("B", null),
    ]);
    expect(b).toMatchObject({ phase: "race", lockedOut: [] });
  });

  it("after-strikes lockout: a team sits out the board after its misses; all out closes it", () => {
    const c = content({
      playStyle: "buzzRace",
      raceLockout: "afterStrikes",
      strikes: 2,
    });
    const { board: b } = play(c, two, [
      start(),
      race("A", null),
      race("A", 1),
      race("A", null),
    ]);
    expect(b.lockedOut).toEqual(["A"]);
    const out = play(c, two, [
      start(),
      race("A", null),
      race("A", null),
      race("B", null),
      race("B", null),
    ]);
    expect(out.board.phase).toBe("closed");
  });

  it("no lockout: a team can try again at once; the board closes when all are found", () => {
    const c = content({ playStyle: "buzzRace", raceLockout: "none" });
    const { board: b, totals } = play(c, two, [
      start(),
      race("A", null),
      race("A", 1),
      race("B", 2),
      race("A", 3),
      race("B", 4),
      race("B", 5),
    ]);
    expect(b.phase).toBe("closed");
    expect(totals).toEqual({ A: 80, B: 70 });
  });
});

describe("all-play shared answers", () => {
  const round = (answers: Record<string, number | null>): Action => ({
    type: "allPlayRound",
    answers: Object.fromEntries(
      Object.entries(answers).map(([t, n]) => [t, n === null ? null : a(n)]),
    ),
  });

  it("split: teams finding the same row share its points", () => {
    const c = content({ playStyle: "allPlay", sharedAnswers: "split" });
    const { totals } = play(
      c,
      ["A", "B", "C"],
      [start(), round({ A: 1, B: 1, C: 3 })],
    );
    expect(totals).toEqual({ A: 25, B: 25, C: 30 });
  });

  it("unique only: a row found by several teams scores for nobody", () => {
    const c = content({ playStyle: "allPlay", sharedAnswers: "uniqueOnly" });
    const { totals, board: b } = play(
      c,
      ["A", "B", "C"],
      [start(), round({ A: 1, B: 1, C: 3 })],
    );
    expect(totals).toEqual({ A: 0, B: 0, C: 30 });
    // The shared row is still shown, so it can't be scored later.
    expect(b.revealed.map((r) => r.rank).sort()).toEqual([1, 3]);
  });

  it("rounds per board: the board closes after that many rounds, rows left hidden", () => {
    const c = content({ playStyle: "allPlay", allPlayRounds: 2 });
    const miss = round({ A: null, B: 2 });
    expect(play(c, two, [start(), miss]).board.phase).toBe("allPlay");
    const { board: b, totals } = play(c, two, [start(), miss, miss]);
    expect(b.phase).toBe("closed");
    // The repeat in round 2 scores nothing; rows 1, 3, 4 and 5 stay hidden.
    expect(totals).toEqual({ A: 0, B: 40 });
    expect(b.revealed.map((r) => r.rank)).toEqual([2]);
  });
});

describe("target score", () => {
  it("is part of the public view", () => {
    const c = content({ targetScore: 300 });
    const { state } = play(c, two, [start()]);
    expect(projectPublic(c, state, "running").targetScore).toBe(300);
  });
});

describe("open answering", () => {
  const credit = (n: number, teams: string[]): Action => ({
    type: "credit",
    answerId: a(n),
    teams,
  });

  it("any team, any order: every team that got a row scores it", () => {
    const c = content({ playStyle: "open" });
    const { totals, board: b } = play(
      c,
      ["A", "B", "C"],
      [start(), credit(3, ["C"]), credit(1, ["A", "B"]), credit(5, [])],
    );
    expect(totals).toEqual({ A: 50, B: 50, C: 30 });
    expect(b.phase).toBe("open");
    expect(b.revealed.find((r) => r.rank === 5)).toMatchObject({
      teams: [],
      points: 0,
    });
  });

  it("refuses an answer already on the board, and closes when all are found", () => {
    const c = content({ playStyle: "open" });
    const { state } = play(c, two, [start(), credit(1, ["A"])]);
    expect(apply(c, state, credit(1, ["B"]))._unsafeUnwrapErr()).toEqual({
      kind: "answerShown",
    });
    const all = play(c, two, [
      start(),
      ...[1, 2, 3, 4, 5].map((n) => credit(n, ["A"])),
    ]);
    expect(all.board.phase).toBe("closed");
  });

  it("split and unique-only sharing, and a miss penalty", () => {
    const split = play(
      content({ playStyle: "open", sharedAnswers: "split" }),
      two,
      [start(), credit(1, ["A", "B"])],
    );
    expect(split.totals).toEqual({ A: 25, B: 25 });
    const unique = play(
      content({ playStyle: "open", sharedAnswers: "uniqueOnly" }),
      two,
      [start(), credit(1, ["A", "B"]), credit(2, ["B"])],
    );
    expect(unique.totals).toEqual({ A: 0, B: 40 });
    const penalty = play(content({ playStyle: "open", missPenalty: 4 }), two, [
      start(),
      { type: "miss", team: "A" },
    ]);
    expect(penalty.totals).toEqual({ A: -4, B: 0 });
  });

  it("is suggested for three or more teams", () => {
    expect(presetRules("open", 5).playStyle).toBe("open");
    expect(resolveRules(presetRules("open", 5)).sharedAnswers).toBe("full");
  });
});
