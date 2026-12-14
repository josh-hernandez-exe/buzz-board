/**
 * The Ranked Answers engine: (state, host action) -> (new state, points to
 * award). Pure and deterministic, so the server runs it inside the same
 * transaction that writes scores, and tests can replay whole boards.
 *
 * The host judges every answer (spoken, or posted in team chat) and records
 * the outcome; the engine applies the rules. Rules are documented in
 * docs/game-flow/ranked-answers-rules.md.
 */
import { err, ok, type Result } from "neverthrow";

import {
  isFaceOffStyle,
  isRotationStyle,
  pointsFor,
  resolveRules,
  type Board,
  type Content,
  type Rules,
} from "./content";

export type Phase =
  | "faceOff"
  | "playOrPass"
  | "control"
  | "steal"
  | "turns"
  | "race"
  | "open"
  | "allPlay"
  | "closed";

export type RevealedRow = {
  rank: number;
  /** Teams credited with finding it (none for leftovers and bank rows). */
  teams: string[];
  points: number;
  /** Shown when the board closed, for 0 points. */
  leftover: boolean;
};

export type BoardState = {
  boardId: string;
  /** Teams playing this board (all teams, or the tied teams for a spare). */
  teams: string[];
  phase: Phase;
  revealed: RevealedRow[];
  strikes: number;
  bank: number;
  /** Face-off styles: the two teams facing off, and the winner. */
  faceOffTeams: string[];
  faceOffWinner: string | null;
  control: string | null;
  /** Round robin: turn order and turns used. All-play: rounds used. */
  order: string[];
  turn: number;
  /** Round robin: the turn of the latest find on this board. */
  lastFindTurn?: number;
  /** Fixed or buzzer rotation: current 1-based cycle, and possessions completed in it. */
  cycle?: number;
  cycleUsed?: string[];
  /** Turn styles: why the board closed on its own. */
  endedBy?: "cleared" | "emptyCycle" | "outOfTurns" | "allOut";
  round: number;
  /** Points each team earned on this board (after any miss penalties). */
  awarded: Record<string, number>;
  bankWinners: string[];
  /** Teams sitting out after misses (until next find or board, depending on rules). */
  lockedOut?: string[];
  /** Misses per team on this board, including repeats. */
  teamStrikes?: Record<string, number>;
  /** Host only: judged attempts, in order. Never included in the public view. */
  speakerHistory?: { team: string; speakerId: string }[];
  /** Host only: phone that opened the current streak, not necessarily its speaker. */
  streakBuzzedBy?: string | null;
  /** Voided: every point it gave or took was taken back. */
  voided?: boolean;
};

export type EngineState = {
  /** All teams in their frozen order. */
  teams: string[];
  board: BoardState | null;
  boardsPlayed: string[];
  /** Main boards started so far: drives rotation and face-off pairs. */
  mainStarted: number;
  finished: boolean;
  /**
   * Boards that have shown any answer to players. Kept through every undo,
   * so a seen board can never be played again with its answers hidden.
   */
  spent?: string[];
};

export type FaceOffAnswer = { team: string; answerId: string | null };

export type Action =
  | { type: "startBoard"; boardId: string; teams?: string[] }
  /** Buzzer face-off: in buzz order. Secret: both answers. */
  | { type: "faceOff"; answers: FaceOffAnswer[] }
  | { type: "playOrPass"; play: boolean }
  /** The playing team's answer (face-off styles) or the current team's turn (round robin). null is a miss/strike. */
  | { type: "answer"; answerId: string | null; speakerId?: string }
  /** Give up this possession without a guess, strike, speaker or penalty. */
  | { type: "passTurn"; team: string; expectedWindow?: number }
  | {
      type: "assignFloor";
      team: string;
      expectedHolder: string | null;
      expectedWindow: number;
    }
  | { type: "steal"; answers: Record<string, string | null> }
  | { type: "allPlayRound"; answers: Record<string, string | null> }
  /** Open answering: reveal a row for every team that got it (none = just reveal). */
  | { type: "credit"; answerId: string; teams: string[] }
  /** Open answering: a wrong answer, which only matters with a miss penalty. */
  | { type: "miss"; team: string }
  /** Buzz race: the team that buzzed, and its answer (null = wrong). */
  | {
      type: "raceAnswer";
      team: string;
      answerId: string | null;
      speakerId?: string;
      expectedWindow?: number;
      /** Supplied by the server under the room lock, never by the host. */
      claim?: { gameTeamId: string; gameUserId: string | null } | null;
    }
  /** Host closes the board early, for example for time. */
  | { type: "closeBoard" }
  /** A flawed board: take back every point it gave or took, and close it. */
  | { type: "voidBoard" }
  | { type: "revealRemaining" }
  | { type: "finish" };

export type EngineError =
  | { kind: "wrongPhase"; phase: Phase | "noBoard" | "finished" }
  | { kind: "unknownBoard" }
  | { kind: "boardAlreadyPlayed" }
  | { kind: "unknownAnswer" }
  | { kind: "unknownTeam"; team: string }
  | { kind: "teamLockedOut"; team: string }
  | { kind: "answerShown" }
  | { kind: "badTeams" };

export type Step = {
  state: EngineState;
  /** Points to add to each team's score, from this action. */
  scores: Record<string, number>;
};

export function initialState(teams: string[]): EngineState {
  return {
    teams,
    board: null,
    boardsPlayed: [],
    mainStarted: 0,
    finished: false,
  };
}

/** Rotated order: the starting team moves one place per board. */
export function rotate(teams: string[], by: number): string[] {
  const start = by % teams.length;
  return [...teams.slice(start), ...teams.slice(0, start)];
}

/** Face-off pair for the n-th main board (pairs rotate through the teams). */
export function faceOffPair(teams: string[], n: number): string[] {
  if (teams.length <= 2) return [...teams];
  return [teams[(2 * n) % teams.length]!, teams[(2 * n + 1) % teams.length]!];
}

/**
 * Who may steal once the playing team has struck out: the face-off
 * opponent, every other team, or nobody, by the rules.
 */
export function stealersOf(rules: Rules, b: BoardState): string[] {
  const { stealBy } = resolveRules(rules);
  if (stealBy === "none" || !b.control) return [];
  const others = b.teams.filter((t) => t !== b.control);
  if (stealBy === "everyone") return others;
  const opponent = b.faceOffTeams.filter((t) => t !== b.control);
  return opponent.length > 0 ? opponent : others.slice(0, 1);
}

/** The fallback reconstructs progress in fixed-order games saved without cycle fields. */
export function rotationProgress(b: BoardState) {
  return {
    cycle: b.cycle ?? Math.floor(b.turn / b.order.length) + 1,
    cycleUsed: b.cycleUsed ?? b.order.slice(0, b.turn % b.order.length),
  };
}

/** The team answering now, in fixed order. */
export function currentTurnTeam(b: BoardState): string | null {
  if (b.phase !== "turns") return null;
  const { cycleUsed } = rotationProgress(b);
  return (
    b.order.find((t) => !b.lockedOut?.includes(t) && !cycleUsed.includes(t)) ??
    null
  );
}

/** Teams that can win a fresh buzz. A held streak needs no new buzz. */
export function eligibleBuzzTeams(b: BoardState): string[] {
  if (b.phase !== "race" || b.control !== null) return [];
  return remainingRaceTeams(b);
}

/** A host correction may change possession, never lockouts or cycle order. */
export function remainingRaceTeams(b: BoardState): string[] {
  return b.teams.filter(
    (t) => !b.lockedOut?.includes(t) && !b.cycleUsed?.includes(t),
  );
}

const rankOf = (board: Board, answerId: string | null) => {
  const i = board.answers.findIndex((a) => a.id === answerId);
  return i < 0 ? null : i + 1;
};

const isHidden = (b: BoardState, rank: number) =>
  !b.revealed.some((r) => r.rank === rank);

export function apply(
  content: Content,
  state: EngineState,
  action: Action,
): Result<Step, EngineError> {
  const { rules } = content;
  const opts = resolveRules(rules);
  if (state.finished) return err({ kind: "wrongPhase", phase: "finished" });
  const scores: Record<string, number> = {};
  const award = (b: BoardState, team: string, points: number) => {
    if (points === 0) return;
    b.awarded[team] = (b.awarded[team] ?? 0) + points;
    scores[team] = (scores[team] ?? 0) + points;
  };

  if (action.type === "finish") {
    if (state.board && state.board.phase !== "closed") {
      return err({ kind: "wrongPhase", phase: state.board.phase });
    }
    return ok({ state: { ...state, finished: true }, scores });
  }

  if (action.type === "startBoard") {
    if (state.board && state.board.phase !== "closed") {
      return err({ kind: "wrongPhase", phase: state.board.phase });
    }
    const board = content.boards.find((b) => b.id === action.boardId);
    if (!board) return err({ kind: "unknownBoard" });
    if (state.boardsPlayed.includes(board.id)) {
      return err({ kind: "boardAlreadyPlayed" });
    }
    const teams = action.teams ?? state.teams;
    if (
      teams.length < 2 ||
      teams.some((t) => !state.teams.includes(t)) ||
      new Set(teams).size !== teams.length
    ) {
      return err({ kind: "badTeams" });
    }
    const n = state.mainStarted;
    const style = rules.playStyle;
    const faceOffStyle = isFaceOffStyle(style);
    const noFaceOff = faceOffStyle && opts.faceOffMethod === "none";
    // Without a face-off, every team takes a turn playing, board by board;
    // the next team in the rotation is its opponent.
    const pair = !faceOffStyle
      ? []
      : noFaceOff
        ? rotate(teams, n).slice(0, 2)
        : faceOffPair(teams, n);
    const turnStyle = style === "roundRobin" || style === "passAlong";
    const next: BoardState = {
      boardId: board.id,
      teams,
      phase: noFaceOff
        ? "control"
        : faceOffStyle
          ? "faceOff"
          : turnStyle
            ? "turns"
            : style === "buzzRace" || style === "buzzRotation"
              ? "race"
              : style === "open"
                ? "open"
                : "allPlay",
      revealed: [],
      strikes: 0,
      bank: 0,
      faceOffTeams: pair,
      faceOffWinner: noFaceOff ? pair[0]! : null,
      control: noFaceOff ? pair[0]! : null,
      order: turnStyle ? rotate(teams, n) : [...teams],
      turn: 0,
      ...(isRotationStyle(style) ? { cycle: 1, cycleUsed: [] } : {}),
      round: 0,
      awarded: {},
      bankWinners: [],
      lockedOut: [],
      teamStrikes: {},
      speakerHistory: [],
    };
    return ok({
      state: {
        ...state,
        board: next,
        boardsPlayed: [...state.boardsPlayed, board.id],
        mainStarted: n + (board.role === "main" ? 1 : 0),
      },
      scores,
    });
  }

  const current = state.board;
  if (!current) return err({ kind: "wrongPhase", phase: "noBoard" });
  const board = content.boards.find((x) => x.id === current.boardId)!;
  // Practice boards play normally but never change scores.
  const scoring = board.role !== "practice";
  const b: BoardState = structuredClone(current);
  const points = (rank: number) =>
    scoring ? pointsFor(rules, board, rank) : 0;
  const allFound = () => b.revealed.length === board.answers.length;
  const reveal = (rank: number, teams: string[], pts: number) =>
    b.revealed.push({ rank, teams, points: pts, leftover: false });
  const done = (s: BoardState): Result<Step, EngineError> => {
    const spent = state.spent ?? [];
    return ok({
      state: {
        ...state,
        board: s,
        spent:
          s.revealed.length > 0 && !spent.includes(s.boardId)
            ? [...spent, s.boardId]
            : spent,
      },
      scores,
    });
  };
  const needPhase = (...phases: Phase[]) =>
    phases.includes(b.phase)
      ? null
      : err({ kind: "wrongPhase" as const, phase: b.phase });
  const checkTeams = (teams: string[], allowed: string[]) => {
    const bad = teams.find((t) => !allowed.includes(t));
    return bad ? err({ kind: "unknownTeam" as const, team: bad }) : null;
  };
  const checkAnswers = (ids: (string | null)[]) =>
    ids.some((id) => id !== null && rankOf(board, id) === null)
      ? err({ kind: "unknownAnswer" as const })
      : null;
  const resolveBank = (winners: string[]) => {
    b.bankWinners = b.bank > 0 ? winners : [];
    for (const t of winners) award(b, t, b.bank);
    b.phase = "closed";
  };
  const direct = opts.scoring === "direct";
  /** A row found while a team holds the board: banked, or scored at once. */
  const bankOrAward = (rank: number, team: string | null) => {
    const p = points(rank);
    if (direct && team) {
      reveal(rank, [team], p);
      award(b, team, p);
    } else {
      reveal(rank, [], p);
      b.bank += p;
    }
  };
  const penalize = (team: string) => {
    if (scoring && opts.missPenalty > 0) award(b, team, -opts.missPenalty);
  };
  const recordSpeaker = (team: string, speakerId: string | undefined) => {
    if (speakerId) (b.speakerHistory ??= []).push({ team, speakerId });
  };
  const strike = (team: string) => {
    const misses = (b.teamStrikes?.[team] ?? 0) + 1;
    b.teamStrikes = { ...b.teamStrikes, [team]: misses };
    penalize(team);
    return misses;
  };
  /** End one team's possession, not one guess: a streak can contain several finds. */
  const rotationAttempt = (
    team: string,
    rank: number | null,
    pass: boolean,
  ) => {
    const found = rank !== null && isHidden(b, rank);
    if (found) {
      const p = points(rank);
      reveal(rank, [team], p);
      award(b, team, p);
      b.lastFindTurn = b.turn;
    } else if (!pass) {
      const misses = strike(team);
      if (opts.teamStrikeLimit !== null && misses >= opts.teamStrikeLimit) {
        (b.lockedOut ??= []).push(team);
      }
    }

    if (found && opts.possession === "streak" && !allFound()) {
      if (b.phase === "race") b.control = team;
      return done(b);
    }
    b.control = null;
    delete b.streakBuzzedBy;
    const { cycle, cycleUsed } = rotationProgress(b);
    const used = [...cycleUsed, team];
    b.cycle = cycle;
    b.cycleUsed = used;
    b.turn++;
    const active = b.teams.filter((t) => !b.lockedOut?.includes(t));
    if (allFound()) b.endedBy = "cleared";
    else if (!active.length) b.endedBy = "allOut";
    else if (active.every((t) => used.includes(t))) {
      const cycleStart = b.turn - used.length;
      if (opts.endOnEmptyCycle && (b.lastFindTurn ?? -1) < cycleStart) {
        b.endedBy = "emptyCycle";
      } else if (
        rules.playStyle !== "buzzRotation" &&
        active.length > 1 &&
        b.cycle >= rules.turnCycles
      ) {
        b.endedBy = "outOfTurns";
      } else {
        b.cycle++;
        b.cycleUsed = [];
      }
    }
    if (b.endedBy) b.phase = "closed";
    return done(b);
  };
  const mayTakeRaceTurn = (team: string) =>
    b.control ? b.control === team : eligibleBuzzTeams(b).includes(team);

  switch (action.type) {
    case "assignFloor": {
      if (b.phase !== "race" || rules.playStyle !== "buzzRotation")
        return err({ kind: "wrongPhase", phase: b.phase });
      if (!remainingRaceTeams(b).includes(action.team))
        return err({ kind: "teamLockedOut", team: action.team });
      b.control = action.team;
      delete b.streakBuzzedBy;
      return done(b);
    }
    case "faceOff": {
      const wrong =
        needPhase("faceOff") ??
        checkTeams(
          action.answers.map((a) => a.team),
          b.faceOffTeams,
        ) ??
        checkAnswers(action.answers.map((a) => a.answerId));
      if (wrong) return wrong;
      if (
        action.answers.length === 0 ||
        action.answers.length > 2 ||
        new Set(action.answers.map((a) => a.team)).size !==
          action.answers.length
      ) {
        return err({ kind: "badTeams" });
      }
      // Only rows still hidden count: repeating an answer already on the
      // board (from an earlier face-off attempt) is a miss.
      const ranks = action.answers.map((a) => {
        const r = rankOf(board, a.answerId);
        return r !== null && isHidden(b, r) ? r : null;
      });
      const [first, second] = action.answers;
      const r1 = ranks[0] ?? null;
      const r2 = ranks[1] ?? null;
      const topHidden =
        board.answers.findIndex((_a, i) => isHidden(b, i + 1)) + 1;
      let winner: string | null;
      if (rules.faceOffMethod === "buzzer") {
        // The top remaining answer wins at once.
        if (r1 !== null && r1 === topHidden) winner = first!.team;
        else if (!second) winner = r1 !== null ? first!.team : null;
        else if (r1 === null && r2 === null) winner = null;
        else
          winner =
            (r1 ?? Infinity) <= (r2 ?? Infinity) ? first!.team : second.team;
      } else {
        winner =
          second && r1 !== r2
            ? (r1 ?? Infinity) < (r2 ?? Infinity)
              ? first!.team
              : second.team
            : null;
      }
      action.answers.forEach((a, i) => {
        const r = ranks[i] ?? null;
        if (r !== null && isHidden(b, r)) bankOrAward(r, a.team);
      });
      if (winner) {
        b.faceOffWinner = winner;
        if (opts.allowPass) {
          b.phase = "playOrPass";
        } else {
          b.control = winner;
          b.phase = "control";
        }
      }
      if (allFound()) resolveBank(winner ? [winner] : []);
      return done(b);
    }
    case "playOrPass": {
      const wrong = needPhase("playOrPass");
      if (wrong) return wrong;
      const winner = b.faceOffWinner!;
      const other = b.faceOffTeams.find((t) => t !== winner)!;
      b.control = action.play ? winner : other;
      b.phase = "control";
      return done(b);
    }
    case "answer": {
      const wrong =
        needPhase("control", "turns") ?? checkAnswers([action.answerId]);
      if (wrong) return wrong;
      const rank = rankOf(board, action.answerId);
      const found = rank !== null && isHidden(b, rank);
      const team = b.phase === "control" ? b.control! : currentTurnTeam(b)!;
      recordSpeaker(team, action.speakerId);
      if (b.phase === "control") {
        if (found) {
          bankOrAward(rank, b.control);
          if (allFound()) resolveBank([b.control!]);
        } else {
          b.strikes++;
          penalize(b.control!);
          if (b.strikes >= rules.strikes) {
            if (stealersOf(rules, b).length > 0) b.phase = "steal";
            else resolveBank([b.control!]);
          }
        }
        return done(b);
      }
      return rotationAttempt(team, rank, false);
    }
    case "passTurn": {
      const wrong =
        needPhase("turns", "race") ?? checkTeams([action.team], b.teams);
      if (wrong) return wrong;
      const eligible =
        b.phase === "turns"
          ? currentTurnTeam(b) === action.team
          : mayTakeRaceTurn(action.team);
      if (!eligible) return err({ kind: "teamLockedOut", team: action.team });
      if (isRotationStyle(rules.playStyle))
        return rotationAttempt(action.team, null, true);
      return done(b);
    }
    case "steal": {
      const stealers = stealersOf(rules, b);
      const wrong =
        needPhase("steal") ??
        checkTeams(Object.keys(action.answers), stealers) ??
        checkAnswers(Object.values(action.answers));
      if (wrong) return wrong;
      const hits = Object.entries(action.answers)
        .map(([team, id]) => ({ team, rank: rankOf(board, id) }))
        .filter(
          (h): h is { team: string; rank: number } =>
            h.rank !== null && isHidden(b, h.rank),
        );
      if (hits.length === 0) {
        resolveBank([b.control!]);
        return done(b);
      }
      const best = Math.min(...hits.map((h) => h.rank));
      for (const rank of new Set(hits.map((h) => h.rank))) {
        const finders = hits.filter((h) => h.rank === rank).map((h) => h.team);
        const p = points(rank);
        reveal(rank, finders, p);
        for (const t of finders) award(b, t, p);
      }
      if (direct || opts.stealReward === "rowOnly") {
        // The stealers had their rows; the playing team keeps any bank.
        resolveBank([b.control!]);
      } else if (opts.stealWinner === "allCorrect") {
        resolveBank([...new Set(hits.map((h) => h.team))]);
      } else {
        resolveBank(hits.filter((h) => h.rank === best).map((h) => h.team));
      }
      return done(b);
    }
    case "allPlayRound": {
      const wrong =
        needPhase("allPlay") ??
        checkTeams(Object.keys(action.answers), b.teams) ??
        checkAnswers(Object.values(action.answers));
      if (wrong) return wrong;
      const finders = new Map<number, string[]>();
      for (const team of b.teams) {
        const rank = rankOf(board, action.answers[team] ?? null);
        if (rank === null || !isHidden(b, rank)) continue;
        finders.set(rank, [...(finders.get(rank) ?? []), team]);
      }
      for (const [rank, teams] of [...finders].sort((x, y) => x[0] - y[0])) {
        const p = points(rank);
        const each =
          teams.length === 1 || opts.sharedAnswers === "full"
            ? p
            : opts.sharedAnswers === "split"
              ? Math.floor(p / teams.length)
              : 0;
        reveal(rank, teams, each);
        for (const t of teams) award(b, t, each);
      }
      b.round++;
      if (allFound() || b.round >= rules.allPlayRounds) b.phase = "closed";
      return done(b);
    }
    case "credit": {
      const wrong =
        needPhase("open") ??
        checkTeams(action.teams, b.teams) ??
        checkAnswers([action.answerId]);
      if (wrong) return wrong;
      if (new Set(action.teams).size !== action.teams.length) {
        return err({ kind: "badTeams" });
      }
      const rank = rankOf(board, action.answerId)!;
      if (!isHidden(b, rank)) return err({ kind: "answerShown" });
      const p = points(rank);
      const n = action.teams.length;
      const each =
        n <= 1 || opts.sharedAnswers === "full"
          ? p
          : opts.sharedAnswers === "split"
            ? Math.floor(p / n)
            : 0;
      reveal(rank, action.teams, n === 0 ? 0 : each);
      for (const t of action.teams) award(b, t, each);
      if (allFound()) b.phase = "closed";
      return done(b);
    }
    case "miss": {
      const wrong = needPhase("open") ?? checkTeams([action.team], b.teams);
      if (wrong) return wrong;
      penalize(action.team);
      return done(b);
    }
    case "raceAnswer": {
      const wrong =
        needPhase("race") ??
        checkTeams([action.team], b.teams) ??
        checkAnswers([action.answerId]);
      if (wrong) return wrong;
      const locked = b.lockedOut ?? [];
      if (!mayTakeRaceTurn(action.team)) {
        return err({ kind: "teamLockedOut", team: action.team });
      }
      const rank = rankOf(board, action.answerId);
      recordSpeaker(action.team, action.speakerId);
      if (rules.playStyle === "buzzRotation") {
        if (!b.control) b.streakBuzzedBy = action.claim?.gameUserId ?? null;
        return rotationAttempt(action.team, rank, false);
      }
      if (rank !== null && isHidden(b, rank)) {
        const p = points(rank);
        reveal(rank, [action.team], p);
        award(b, action.team, p);
        // A find gives everyone waiting out another go.
        if (opts.raceLockout === "untilNextFind") b.lockedOut = [];
        if (allFound()) {
          b.phase = "closed";
          b.endedBy = "cleared";
        }
        return done(b);
      }
      const misses = strike(action.team);
      if (
        opts.raceLockout === "untilNextFind" ||
        (opts.raceLockout === "afterStrikes" && misses >= rules.strikes)
      ) {
        b.lockedOut = [...locked, action.team];
      }
      if (b.teams.every((t) => b.lockedOut?.includes(t))) {
        if (opts.raceLockout === "afterStrikes") {
          // Everyone has struck out of this board.
          b.phase = "closed";
          b.endedBy = "allOut";
        } else {
          // Nobody could find another: everyone gets another go.
          b.lockedOut = [];
        }
      }
      return done(b);
    }
    case "voidBoard": {
      if (b.voided) return err({ kind: "wrongPhase", phase: b.phase });
      for (const [team, p] of Object.entries(b.awarded)) award(b, team, -p);
      b.awarded = {};
      b.bank = 0;
      b.bankWinners = [];
      b.phase = "closed";
      if (rules.playStyle === "buzzRotation") b.control = null;
      b.voided = true;
      return done(b);
    }
    case "closeBoard": {
      if (b.phase === "closed")
        return err({ kind: "wrongPhase", phase: b.phase });
      // Face-off styles: a bank already built goes to the playing team (or
      // the face-off winner if play hadn't started).
      const holder = b.control ?? b.faceOffWinner;
      if (b.bank > 0 && holder && b.bankWinners.length === 0) {
        resolveBank([holder]);
      }
      b.phase = "closed";
      if (rules.playStyle === "buzzRotation") b.control = null;
      return done(b);
    }
    case "revealRemaining": {
      const wrong = needPhase("closed");
      if (wrong) return wrong;
      board.answers.forEach((_a, i) => {
        if (isHidden(b, i + 1)) {
          b.revealed.push({
            rank: i + 1,
            teams: [],
            points: 0,
            leftover: true,
          });
        }
      });
      return done(b);
    }
  }
}

/**
 * Undo: go back to `previous`, but rows already shown to everyone stay
 * shown, for 0 points. They're marked as leftovers, so nobody can score
 * them later. An answer is never hidden again once people have seen it.
 */
export function undoTo(
  current: EngineState,
  previous: EngineState,
): EngineState {
  const restored: EngineState = structuredClone(previous);
  const now = current.board;
  const then = restored.board;
  if (now && now.boardId === then?.boardId) {
    for (const row of now.revealed) {
      if (!then.revealed.some((r) => r.rank === row.rank)) {
        then.revealed.push({ ...row, teams: [], points: 0, leftover: true });
      }
    }
  }
  // Boards whose answers were seen stay used up, however far back the undo
  // goes, so they can't come back with those answers hidden.
  const spent = new Set([...(previous.spent ?? []), ...(current.spent ?? [])]);
  if (now && now.revealed.length > 0) spent.add(now.boardId);
  restored.spent = [...spent];
  for (const id of spent) {
    if (!restored.boardsPlayed.includes(id)) restored.boardsPlayed.push(id);
  }
  return restored;
}
