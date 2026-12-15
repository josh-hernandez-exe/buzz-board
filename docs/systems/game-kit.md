# Game Kit

Game Kit is the shared runner behind every game mode. A mode such as [Ranked Answers](../game-flow/ranked-answers-mode.md), [Category Grid](../game-flow/category-grid-mode.md) or [Sequential Quiz](../game-flow/sequential-quiz-mode.md) is a small **module**; everything the modes share is written and tested once in [gameKit.ts](../../src/server/modes/gameKit.ts). It's built inside the app, not as a separate platform.

## At a glance

| | |
| --- | --- |
| Code | [src/server/modes/](../../src/server/modes/): [gameKit.ts](../../src/server/modes/gameKit.ts) (the runner) and the three modules [rankedAnswersService.ts](../../src/server/modes/rankedAnswersService.ts), [categoryGridService.ts](../../src/server/modes/categoryGridService.ts), [sequentialQuizService.ts](../../src/server/modes/sequentialQuizService.ts). Mode registry and public view: [modes.ts](../../src/utils/modes.ts), sound cues: [modeSounds.ts](../../src/utils/modeSounds.ts). Pure rules: `src/utils/rankedAnswers/`, `src/utils/categoryGrid/`, `src/utils/sequentialQuiz/`. Routers: [rankedAnswers.ts](../../src/server/api/routers/rankedAnswers.ts), [categoryGrid.ts](../../src/server/api/routers/categoryGrid.ts), [sequentialQuiz.ts](../../src/server/api/routers/sequentialQuiz.ts). Host panels and boards: `src/app/_components/client/` (see [the table of modes](#the-three-shipped-modes)) |
| Data | [GameMode](../database.md#gamemode) (one row per game), [TeamAnswer](../database.md#teamanswer) (Sequential Quiz only), [GameOperation](../database.md#gameoperation) (receipts), [ScoreEffect](../database.md#scoreeffect) and [Scoreboard](../database.md#scoreboard) (points and the undo barrier) |
| Tests | [gameKit.test.ts](../../tests/integration/gameKit.test.ts), [rankedAnswers.test.ts](../../tests/integration/rankedAnswers.test.ts), [rankedPresets.test.ts](../../tests/integration/rankedPresets.test.ts), [categoryGrid.test.ts](../../tests/integration/categoryGrid.test.ts), [sequentialQuiz.test.ts](../../tests/integration/sequentialQuiz.test.ts); unit tests in `tests/unit/utils/{rankedAnswers,categoryGrid,sequentialQuiz}/`, [modes.test.ts](../../tests/unit/utils/modes.test.ts), [modeSounds.test.ts](../../tests/unit/utils/modeSounds.test.ts); host panel components such as the Ranked Answers turn card [TeamGuess.test.tsx](../../tests/unit/app/_components/client/RankedAnswersPanel/TeamGuess.test.tsx), its mini scoreboard [MiniScoreboard.test.tsx](../../tests/unit/app/_components/client/RankedAnswersPanel/MiniScoreboard.test.tsx) and the board status line [boardStatus.test.tsx](../../tests/unit/app/_components/client/RankedAnswersBoard/boardStatus.test.tsx); browser flows in `tests/e2e/` |
| Related docs | Rules and how each mode plays: [Ranked Answers](../game-flow/ranked-answers-mode.md), [Category Grid](../game-flow/category-grid-mode.md), [Sequential Quiz](../game-flow/sequential-quiz-mode.md). Question content and media: [question-bank-and-media.md](./question-bank-and-media.md). Lock and idempotency: [game-transactions.md](./game-transactions.md). Points and the scoreboard: [scores-and-scoreboard.md](./scores-and-scoreboard.md). Push to viewers: [live-updates.md](./live-updates.md). Error mapping: [api-layer.md](./api-layer.md). Game status: [game-lifecycle.md](./game-lifecycle.md) |

## Overview

A game has at most one mode. The mode is set up as a **draft** (any host may edit it before the game starts), frozen as **content** when the host starts it, and then played one **action** at a time. Each action runs the mode's pure `apply` function and persists the new `state`, its undo `history` and any points in one transaction under the game lock.

`GameMode` describes the gameplay, not how players are grouped. `Game.playerGrouping` (`PlayerGrouping`: `individual` or `team`) controls that separate choice; individual players still have backing `GameTeam` scoring units.

The runner owns everything that must be identical for every mode: the lock, retries, stale screens, draft conflicts, preflight, score writes, undo and the handoff back to basic controls. A mode supplies only its rules (a zod schema, a preflight, an engine) and a public projection.

What Game Kit deliberately does not do:
- It has no database table per mode. Content, state and history are JSON on the single `GameMode` row.
- It does not reopen or switch a mode. A started mode ends once, and a different mode means [duplicating the game](./game-lifecycle.md).
- Most modes do not run the buzzer: Category Grid's "Also update the buzzer" mirrors steps from the browser after the action succeeds. Ranked Answers' two buzz-race styles are the exception: the same locked action that changes the board also changes the [physical buzzer window](./buzzer.md#ranked-answers-owns-the-floor-during-a-race).

## Architecture

```mermaid
flowchart TD
  Panel["Host panel (editor, controls)"]
  Router["Mode router (staffProcedure runGame)"]
  Module["ModeModule in the mode's Service file"]
  Pure["content.ts, engine.ts, projection.ts (pure)"]
  Runner["gameKit.ts runner"]
  Lock["withGameLock (Game row FOR NO KEY UPDATE)"]
  Mode[("GameMode row: draft, content, state, history, step")]
  Score["scoreCommandInTx"]
  Ops[("GameOperation, ScoreEffect, Scoreboard")]
  Emit["emitUpdatedGameState (after commit)"]
  Registry["modes.ts: MODE_KINDS, publicGameModeView"]
  Public["Public game state (db/common.ts)"]
  Boards["Player and audience boards"]

  Panel -->|"tRPC"| Router
  Router --> Module
  Module -->|"hooks"| Runner
  Runner -.->|"parseDraft, preflight, apply, undo"| Pure
  Runner --> Lock
  Lock --> Mode
  Runner -->|"same transaction"| Score
  Score --> Ops
  Router --> Emit
  Mode --> Registry
  Registry -->|"projectGrid, projectQuiz, projectPublic"| Public
  Emit -.->|"viewers re-fetch"| Public
  Public --> Boards
```

- The **registry** is [modes.ts](../../src/utils/modes.ts): `MODE_KINDS` (`rankedAnswers`, `categoryGrid`, `sequentialQuiz`), `MODE_LABEL`, `isModeKind`, and `publicGameModeView(mode, answered?)`. The view returns `null` when there is no row, the row is a draft, content or state is missing, the kind is unknown or the content no longer parses (it catches the error), so a broken mode can't break scores, teams, chat or the buzzer. [db/common.ts](../../src/server/db/common.ts) calls it when building both the public and the private game state.
- A **router** calls one service wrapper, throws `toTRPCError` on an error result and calls `emitUpdatedGameState({ gameId })` after the transaction has committed. `saveDraft` and `discardDraft` do not emit: drafts are never public.
- Every host procedure uses `staffProcedure("runGame")` (owners and co-hosts; moderators are refused). Team answers in Sequential Quiz use `protectedGameUserProcedure`, outside the runner.

### The module contract

`ModeModule<Content, State, Action, RuleError>` in [gameKit.ts](../../src/server/modes/gameKit.ts):

| Member | Purpose |
| --- | --- |
| `kind` | The stored `GameMode.kind`. |
| `parseDraft(raw)` | Zod parse returning `Result<Content, string[]>`; unfinished drafts are valid. Also used to read frozen `content` back. |
| `emptyDraft(teamCount)` | The draft shown when no row exists. |
| `preflight(content, teams)` | `{ blocking, warnings }`; `teams` are `{ id, name, players }`. Blocking problems refuse `start`. |
| `initialState(teamIds)` | State at start. |
| `withTeams(state, action, teamIds)` | Brings the state's team list up to the current teams before `apply` (Ranked Answers only does so on `startBoard`). |
| `apply(content, state, action)` | Pure: `Result<{ state, scores }, RuleError>`. `scores` are deltas by team ID. |
| `undo(current, previous)` | The state to restore. Must never hide anything people have seen. |
| `enrich?` | Adds server-side facts to the action before `apply` (Sequential Quiz adds which teams answered, for `resolveRemaining`). |
| `validateAction?`, `sync?` | Ranked Answers checks the host's observed window for race guesses/passes, the held buzz and any named speaker's active team membership under the game lock, and settles the physical race in the same transaction as the board, receipt and score. Technical reset leaves the step alone but invalidates old-window judgments. Undo also resets the race so stale claims cannot be promoted. |
| `validateAction?` | Read-only checks under the lock after engine validation, **before** any writes (Ranked Answers checks the actual floor holder and speaker membership). |
| `sync?` | Runs after a successful start, action or undo, before commit (Ranked Answers races retire stale phone claims and queues and set new eligibility). Never called on a replay or stale step. |
| `ignoresStep?` | Exempts an action from the stale-step check because it carries its own conflict check (Sequential Quiz `grade`). |
| `ruleError` | Wraps the mode's rule error as `modeRule`, `gridRule` or `quizRule`. |

## Data

### The `GameMode` row

One row per game (`gameId` unique, deleted with the game). The columns, and which JSON column holds what:

| Column | Type | Holds |
| --- | --- | --- |
| `kind` | string (32) | `rankedAnswers`, `categoryGrid` or `sequentialQuiz`. |
| `status` | string (16) | `draft` (default), `running` or `ended`. |
| `draft` | JSON | The editable setup, as the mode's schema allows (unfinished is fine). Ranked Answers: `{ rules, boards }`. Category Grid and Sequential Quiz: a shared question bank (`bank`; see [question-bank-and-media.md](./question-bank-and-media.md)). Kept after start but no longer used. |
| `draftRevision` | int | Compare-and-set counter for draft saves. Starts at 1 when the row is created; a missing row counts as 0. |
| `content` | JSON, nullable | The draft frozen at `start`. Never edited afterwards; the engine and projection read this. |
| `state` | JSON, nullable | The engine's state (`EngineState`, `GridState`, `QuizState`). Null until start. |
| `history` | JSON array | Undo stack: `{ state, scores }` entries, where `state` is the state before the action and `scores` the points actually applied (deleted teams skipped). Capped at the last 50 (`HISTORY_LIMIT`). |
| `step` | int | 0 until start, 1 after start, then +1 per action and per undo. The optimistic-concurrency token for hosts. |
| `startedAt`, `endedAt` | datetime | Set by `start` and by the handoff. |

### Other models

| Model | How Game Kit uses it |
| --- | --- |
| [GameOperation](../database.md#gameoperation) | Unique on (`gameId`, `requestId`). `act` writes a receipt with `action` `"<kind>.<action.type>"` (cut to 64 characters), the SHA-256 of the action, and `{ step, scores }`. The handoff writes `mode.handoff` under `handoff-<uuid>`. Points have their own receipt: `<requestId>-score`, action `score.add`. An awarding action therefore leaves two rows. |
| [ScoreEffect](../database.md#scoreeffect) and the score states | Written by `scoreCommandInTx` for each team that got points. |
| [Scoreboard](../database.md#scoreboard) | `pastStateIds` and `futureStateIds` are cleared by the **score-history barrier** after a mode changes scores and at handoff. |
| [TeamAnswer](../database.md#teamanswer) | Sequential Quiz typed answers, one row per game, question key (`"<position>:<questionId>"`) and team. Not part of the runner: saved with its own lock and revision check, so teams never wait on the host. Neither the team nor the user is a foreign key, so an answer stays as evidence if the team is deleted. Text is limited to 500 characters (`QUIZ_LIMITS.maxAnswerLength`). |

## Flows

### GameMode status

```mermaid
stateDiagram-v2
  state "No row" as NoRow
  [*] --> NoRow
  NoRow --> draft: createGame or duplicateGame with a mode, or first saveDraft
  draft --> draft: saveDraft (draftRevision + 1)
  draft --> NoRow: discardDraft
  draft --> running: start
  running --> running: act or undo (step + 1)
  running --> ended: end (handOffToBasic)
  ended --> [*]
```

| Transition | What the runner does |
| --- | --- |
| No row to `draft` | `createGame` and `duplicateGame` insert the row in their own transaction with `draftRevision` 1 (an empty or sample draft, or a copy of the source game's `content ?? draft`). `saveDraft` creates it with revision 1 when none exists. |
| `draft` to `draft` | `saveModeDraft` after the parse, size and revision checks; increments `draftRevision`. |
| `draft` to none | `discardModeDraft` deletes the row only if `kind` matches and `status` is `draft`. Running and ended rows are kept. |
| `draft` to `running` (`startModeSession`) | Under the lock. Refuses a finished game, a missing draft, another kind, a started mode and a draft that no longer parses or whose preflight has blocking problems. Then **freezes** `content = draft`, sets `state = initialState(teamIds)`, `history = []`, `step = 1`, `startedAt = now`. A game still in the lobby becomes `running`. |
| `running` to `ended` (`handOffToBasic`) | Updates only a running row (of the router's kind). One transaction: `status = ended`, `endedAt`, `isBuzzerListening = false`, the score barrier and a `mode.handoff` receipt. Returns `{ changed: false }` when nothing was running. |

There is no way back from `running` or `ended`; a started or ended mode can't be edited (`modeAlreadyStarted`).

### One host action (`act`)

```mermaid
sequenceDiagram
  participant H as Host panel
  participant R as Router
  participant K as Runner (actInModeSession)
  participant D as Database
  participant L as Live bus

  H->>R: act { action, expectedStep, requestId }
  R->>R: staffProcedure("runGame") checks the role
  R->>K: actInModeSession(module, ...)
  K->>D: BEGIN, lock the Game row (5 s lock timeout)
  K->>D: find GameOperation by gameId + requestId
  alt receipt exists, same action, actor and payload hash
    K-->>R: ok { step, replayed: true }
  else receipt exists for anything else
    K-->>R: err requestIdReused
  else new request
    K->>K: running and same kind? expectedStep equals step (unless ignoresStep)?
    K->>K: parse frozen content, withTeams, enrich, apply
    K->>D: score.add via scoreCommandInTx (requestId-score) and set the score barrier
    K->>D: update state, history (last 50), step + 1
    K->>D: create GameOperation receipt
    K->>D: COMMIT
    K-->>R: ok { step, replayed: false }
  end
  R->>L: emitUpdatedGameState({ gameId })
  R-->>H: new step
```

Details that the diagram compresses:
- The receipt check comes before the running and step checks, so a retry of a request that already landed returns success even though `step` has moved on. A receipt only counts as a retry when its `action`, `actorUserId` and `payloadHash` match this call; otherwise the call fails with `requestIdReused` and nothing is written.
- A rule error from `apply` (`ruleError`) or a score error rolls back everything; nothing is half-applied.
- `applyModeScores` drops zero deltas and teams deleted since, passes the rest to `scoreCommandInTx` with `{ kind: "add" }`, and stores the amounts **actually applied** in `history`. If nothing is awarded, no score row or barrier is written.
- A scoring action on a finished game fails with the score writer's `gameFinished`; actions that award no points are not blocked by it.
- The emit is the router's job, after commit, and runs also for a replay.

`undoInModeSession` follows the same lock and stale-step rules but writes no mode receipt: it checks `step`, refuses an empty history (`nothingToUndoInMode`), applies the **negated** `scores` of the last history entry (requestId `<requestId>-score`), sets `state = module.undo(current, previous)`, pops the entry and increments `step`. A retry is stopped by the step check.

### Saving a draft

```mermaid
sequenceDiagram
  participant A as Host A panel
  participant B as Host B panel
  participant R as Router
  participant K as Runner (saveModeDraft)
  participant D as Database

  A->>R: hostView
  R-->>A: draft, draftRevision 3
  B->>R: hostView
  R-->>B: draft, draftRevision 3
  A->>R: saveDraft { draft, expectedRevision 3 }
  R->>K: saveModeDraft
  K->>K: parseDraft, then size check (1 MiB compact JSON)
  K->>D: lock the game, row is a draft of this kind, revision equals 3
  K->>D: update draft, draftRevision 4
  R-->>A: ok { draftRevision 4 }
  B->>R: saveDraft { draft, expectedRevision 3 }
  K->>D: revision is 4, not 3
  R-->>B: CONFLICT (draftConflict, draftRevision 4)
  Note over B: DraftConflict: Keep mine, Use theirs or Download mine
  B->>R: Keep mine: hostView, then saveDraft { expectedRevision 4 }
  R-->>B: ok { draftRevision 5 }
```

- `parseDraft` and the size limit run **before** the lock, so an invalid or oversized draft never queues behind other work. The stored draft is the **parsed** value (for example trimmed text), not the raw input. `MAX_DRAFT_BYTES` (1 MiB) in [modes.ts](../../src/utils/modes.ts) is measured on that parsed draft as compact UTF-8 JSON; the error says how big it is and lists at most 10 issues.
- Panels save by button only (no autosave) and keep a `dirty` flag. A panel adopts another host's newer revision from `hostView` only when it isn't dirty. The save response's `draftRevision` becomes the panel's revision.
- [DraftConflict](../../src/app/_components/client/DraftConflict/index.tsx) is shown for a `CONFLICT` error. **Keep mine** refetches `hostView` for the latest revision and saves over it, **Use theirs** loads the latest draft, **Download mine** exports the local draft first.
- Host panels take the page's `gameId` and render "Loading…" until `hostView` returns a view for that game. The query cache isn't keyed by game, so a cached view from another game's desk could otherwise be edited and saved over this game's draft (tested in [SequentialQuizPanel.test.tsx](../../tests/unit/app/_components/client/SequentialQuizPanel/SequentialQuizPanel.test.tsx)).

### Start, discard and handoff in brief

- `hostView` (`modeHostData`) returns `{ gameId, status, otherMode, draft, draftRevision, preflight, content, state, step, canUndo, teams }`, with `status` `none`, `draft`, `running` or `ended`. If the stored kind differs, `otherMode` names it and the draft is empty. The mode's `*HostView` adds the public `view` (and, for the quiz, `answerProgress`).
- `start` returns `{ step: 1 }`; the Start button is disabled while the panel is dirty or preflight blocks, and the confirmation says content is locked once it starts.
- `end` is labelled "Use basic controls" in the UI and is the only way a running mode ends. See [the handoff policy](#handoff-policy).

## The three shipped modes

| | Ranked Answers | Category Grid | Sequential Quiz |
| --- | --- | --- | --- |
| Kind constant | `MODE_KIND` (`rankedAnswers`) | `GRID_KIND` (`categoryGrid`) | `QUIZ_KIND` (`sequentialQuiz`) |
| Module and service | [rankedAnswersService.ts](../../src/server/modes/rankedAnswersService.ts) (`rankedAnswersModule`) | [categoryGridService.ts](../../src/server/modes/categoryGridService.ts) (`categoryGridModule`) | [sequentialQuizService.ts](../../src/server/modes/sequentialQuizService.ts) (`sequentialQuizModule`; also `submitTeamAnswer`, `myTeamAnswer`, `quizResponses`) |
| Content schema | [content.ts](../../src/utils/rankedAnswers/content.ts): `contentSchema` = `{ rules, boards }`, `LIMITS`, `preflight` | [content.ts](../../src/utils/categoryGrid/content.ts): `bankSchema` (shared question bank), `GRID_LIMITS`, `gridPreflight` | Same `bankSchema`; [content.ts](../../src/utils/sequentialQuiz/content.ts): `QUIZ_LIMITS`, `quizPreflight`, `emptyQuizBank` |
| Engine | [engine.ts](../../src/utils/rankedAnswers/engine.ts): `initialState`, `apply`, `undoTo` | [engine.ts](../../src/utils/categoryGrid/engine.ts): `initialGridState`, `applyGrid`, `undoGrid` | [engine.ts](../../src/utils/sequentialQuiz/engine.ts): `initialQuizState`, `applyQuiz`, `undoQuiz` |
| Public projection | [projection.ts](../../src/utils/rankedAnswers/projection.ts): `projectPublic` | [projection.ts](../../src/utils/categoryGrid/projection.ts): `projectGrid` | [projection.ts](../../src/utils/sequentialQuiz/projection.ts): `projectQuiz` |
| Router | [rankedAnswers.ts](../../src/server/api/routers/rankedAnswers.ts) | [categoryGrid.ts](../../src/server/api/routers/categoryGrid.ts) | [sequentialQuiz.ts](../../src/server/api/routers/sequentialQuiz.ts) (adds `responses`, `myAnswer`, `submitAnswer`) |
| Host panel | [RankedAnswersPanel](../../src/app/_components/client/RankedAnswersPanel/index.tsx) (with [RankedRulesEditor](../../src/app/_components/client/RankedRulesEditor/index.tsx)) | [CategoryGridPanel](../../src/app/_components/client/CategoryGridPanel/index.tsx) | [SequentialQuizPanel](../../src/app/_components/client/SequentialQuizPanel/index.tsx) |
| Player and audience board | [RankedAnswersBoard](../../src/app/_components/client/RankedAnswersBoard/index.tsx) (`LiveRankedAnswersBoard` on the player page) | [CategoryGridBoard](../../src/app/_components/client/CategoryGridBoard/index.tsx) (`LiveCategoryGrid`) | [SequentialQuizBoard](../../src/app/_components/client/SequentialQuizBoard/index.tsx) (`LiveSequentialQuiz`, with `QuizAnswerBox`) |
| Sample content | [sample.ts](../../src/utils/rankedAnswers/sample.ts): practice, three holiday boards and a spare | [sample.ts](../../src/utils/categoryGrid/sample.ts): an invented 5 by 5 holiday grid | [sample.ts](../../src/utils/sequentialQuiz/sample.ts): `sampleQuizBank` (first two rows of the grid sample, 1 point each) |
| Engine actions | `startBoard`, `faceOff`, `playOrPass`, `answer`, `passTurn`, `assignFloor` (fair buzzer rotation; no judgment), `steal`, `allPlayRound`, `credit`, `miss`, `raceAnswer`, `closeBoard`, `voidBoard`, `revealRemaining`, `finish` | `openClue`, `judge`, `revealAnswer`, `closeClue`, `voidClue`, `setSelector`, `finish` | `next`, `lock`, `reopen`, `grade`, `resolveRemaining`, `reveal`, `void`, `finish` |
| Optional hooks | none (`withTeams` only on `startBoard`) | none | `enrich` (`resolveRemaining` gets the teams that answered) and `ignoresStep` (`grade`) |
| Notable limits | 4 to 10 answers per board, 30 boards, six play styles | 8 columns by 10 rows, 200 questions | 200 questions, 500-character team answers |
| Detailed rules | [ranked-answers-mode.md](../game-flow/ranked-answers-mode.md) | [category-grid-mode.md](../game-flow/category-grid-mode.md) | [sequential-quiz-mode.md](../game-flow/sequential-quiz-mode.md) |

Where the modes appear in the app:
- **Host desk:** [GameAdminInfo.tsx](../../src/app/game/[gameId]/admin/GameAdminInfo.tsx) offers the selected mode's setup (all three while none is chosen) only to staff who may run the game. A running Ranked Answers session uses **Play** instead of separate board and buzzer tabs; ending it restores basic Play. Category Grid and Quiz keep their own mode tabs.
- **Player page:** mounts `LiveRankedAnswersBoard`, `LiveCategoryGrid` and `LiveSequentialQuiz`.
- **Audience display:** [PublicScoreboard.tsx](../../src/app/game/[gameId]/scoreboard/public/PublicScoreboard.tsx) renders the boards with `size="large"` only while a mode is `running`, and `ModeEndedNotice` once it has ended.
- **After handoff:** [ModeEndedNotice](../../src/app/_components/client/ModeEndedNotice/index.tsx) tells players and the audience the mode has ended and basic controls are in use.
- **Sound:** [modeSounds.ts](../../src/utils/modeSounds.ts) `modeSoundCues(prev, next)` turns two public views into `reveal`, `correct` or `strike` cues for `GameSoundEffects`.

## Rules and invariants

What the runner guarantees, for every mode:

| Guarantee | How |
| --- | --- |
| One mode per game | One `GameMode` row per game with a `kind`. Saving another kind's draft is refused ("set up for X, discard that setup first") |
| Drafts can't overwrite each other | `draftRevision` compare-and-set. Host views carry `gameId`, and a host panel ignores a view for another game: the browser's query cache isn't keyed by game, so after moving between host desks it can hold the last game's draft |
| Start is safe | Preflight must pass; the draft is frozen as `content`; a lobby game goes live |
| Each host action happens once, in order | Under the game lock; a `GameOperation` receipt per `requestId` (a retry is a no-op); `expectedStep` refuses a stale screen ("another host changed it first") |
| Board and scores always agree | The action's points go through the shared score writer in the same transaction |
| Deleted teams never jam play | Points for teams deleted since are skipped; undo reverses exactly what was applied |
| The scoreboard's own undo can't desync a board | After a mode changes scores, a **score-history barrier** clears the scoreboard's undo/redo stack. Manual changes made after that are undoable as usual. History rows stay stored for review |
| Honest undo | `undoInModeSession` reverses the last action's applied points and calls the module's `undo(current, previous)`, which must never hide anything people have seen |
| Safe recovery | `handOffToBasic` in one transaction: the mode ends for good, the buzzer closes, the score barrier is set, and a `mode.handoff` receipt is written |
| A broken mode never breaks the game | `publicGameModeView` returns nothing for an unknown kind or unreadable content, so scores, teams, chat and the buzzer keep working |

Further invariants, with where they are enforced:
- **Hidden content stays hidden.** Only the projections (`projectGrid`, `projectQuiz`, `projectPublic`) leave the server for players and the display. Unshown answers, accepted answers, host notes and unshown rows are absent from the JSON; the integration tests of all three modes (and the grid and quiz engine tests) assert that hidden text isn't in the serialised state. Quiz answer text reaches only the team that wrote it (`myAnswer`) and owners and co-hosts (`responses`).
- **The frozen `content` is what is played.** `actInModeSession` re-parses `GameMode.content`, never the draft. Editing the draft after start is refused by `saveModeDraft` (`modeAlreadyStarted`).
- **Retries are safe.** `act` by receipt (`requestId`), `undo` by `expectedStep`, `end` by the `updateMany` that matches only a running row, and quiz answers by the `TeamAnswer` `revision` compare. Panels create a fresh `newRequestId()` per click.
- **The lock is the only serialiser.** Everything runs inside `withGameLock` in [gameTransaction.ts](../../src/server/db/gameTransaction.ts): one transaction that takes `SELECT ... FOR NO KEY UPDATE` on the `Game` row (lock timeout 5 s, `maxWait` 5 s, transaction timeout 10 s) and reports `gameNotFound` or `busy`. See [game-transactions.md](./game-transactions.md).
- **Undo depth is bounded.** At most `HISTORY_LIMIT` (50) steps; older entries fall off, after which `nothingToUndoInMode` applies.
- **Team lists follow the room.** `withTeams` and `applyModeScores` use the current teams in index order (`teamsInOrder`), so teams added or deleted after start neither crash `apply` nor receive points they no longer have a row for.

## Errors and edge cases

`GameKitError` in [gameKit.ts](../../src/server/modes/gameKit.ts) is mapped to tRPC errors by `toTRPCError` in [errors.ts](../../src/server/api/errors.ts):

| Error | When | tRPC code |
| --- | --- | --- |
| `gameNotFound` | No such game | `NOT_FOUND` |
| `busy` | The lock wasn't free within 5 s | `CONFLICT` |
| `invalidContent` | A draft or frozen content fails `parseDraft`, or the draft is over `MAX_DRAFT_BYTES` | `BAD_REQUEST` |
| `draftConflict` | `expectedRevision` is not the stored `draftRevision`; carries the current one | `CONFLICT` |
| `stepConflict` | `expectedStep` is not `GameMode.step`; carries the current step | `CONFLICT` |
| `otherMode` | The game's row is another kind | `PRECONDITION_FAILED` |
| `modeAlreadyStarted` | Saving or starting a draft of a mode that has already started | `PRECONDITION_FAILED` |
| `modeNotRunning` | `act` or `undo` with no running mode of this kind | `PRECONDITION_FAILED` |
| `requestIdReused` | `act` with a `requestId` already used for a different action, actor or payload | `CONFLICT` |
| `preflightBlocked` | No saved draft, or blocking preflight problems | `PRECONDITION_FAILED` |
| `nothingToUndoInMode` | Empty history | `PRECONDITION_FAILED` |
| `modeRule`, `gridRule` | The engine refused the action (wrong phase, unknown team, and so on) | `PRECONDITION_FAILED` |
| `quizRule` | Quiz engine refusal: `gradeConflict` and `staleQuestion` are `CONFLICT`, the rest `PRECONDITION_FAILED` | `CONFLICT` or `PRECONDITION_FAILED` |
| `ScoreCommandError` | The score writer refused; `gameFinished` (an awarding action or undo on a finished game) is `PRECONDITION_FAILED` | per [errors.ts](../../src/server/api/errors.ts) |

Edge cases:
- `startModeSession` also refuses a finished game, and a lobby game becomes `running` on start.
- A stored `GameMode` whose content no longer parses still lets the host open `hostView` (`content` is `null`); `publicGameModeView` returns `null`, so players see no mode.
- `hostView` for a kind that differs from the row returns `otherMode` and an empty draft, and the panel shows [`OtherModeNotice`](../../src/app/_components/client/RankedAnswersPanel/index.tsx) instead of an editor.
- Help links in these errors are chosen by error kind, not by mode: `preflightBlocked` and `stepConflict` always point at the Ranked Answers article.

## Adding a mode

1. **Pure files** under `src/utils/<mode>/`:
   - `content.ts`: a zod schema for drafts (unfinished drafts allowed) and `preflight(content, teamCount)` returning `{ blocking, warnings }`.
   - `engine.ts`: `initialState(teams)`, `apply(content, state, action) → Result<{ state, scores }, RuleError>`, and an honest `undo(current, previous)`.
   - `projection.ts`: the public view. It must never include hidden content. Test it with "the hidden text is not in the JSON".
2. **A module** in `src/server/modes/<mode>Service.ts`: a `ModeModule` object (`kind`, `parseDraft`, `emptyDraft`, `preflight`, `initialState`, `withTeams`, `apply`, `undo`, `ruleError`), plus one-line wrappers that call the runner. Two optional hooks: `enrich(tx, gameId, content, state, action)` fills in server-side facts before `apply` (Sequential Quiz adds which teams answered), and `ignoresStep(action)` exempts actions that carry their own conflict check from the stale-step rule (quiz marks carry the verdict the screen showed).
3. **Register** the kind in [modes.ts](../../src/utils/modes.ts) (`MODE_KINDS`, `MODE_LABEL`, a branch in `publicGameModeView`), add a rule-error variant to `ModeRuleError` and its messages in [errors.ts](../../src/server/api/errors.ts).
4. **Router** with `staffProcedure("runGame")`: `hostView`, `saveDraft`, `discardDraft`, `start`, `act`, `undo`, `end`. Copy [categoryGrid.ts](../../src/server/api/routers/categoryGrid.ts), and add it to [root.ts](../../src/server/api/root.ts).
5. **Creating and copying games:** `createGame` and `copiedModeDraft` in [gameService.ts](../../src/server/games/gameService.ts) build the first draft and copy it on duplicate; the create input is in [user.ts](../../src/server/api/routers/user.ts) (one mode per game; the first one given wins). Add a branch to each, and add the mode's games to `SAMPLE_GAMES` in [sampleGames.ts](../../scripts/dev/sampleGames.ts) so the dev seed gives dev hosts one to try without filling in the form.
6. **UI:** a host panel (editor before start, controls after) that takes the page's `gameId` and shows "Loading…" until `hostView` returns that game's view, a public board component (player page and audience display), a desk tab in [GameAdminInfo.tsx](../../src/app/game/[gameId]/admin/GameAdminInfo.tsx), an option in the create form, and a Help article.
7. **Tests:** follow the [testing folder structure](../testing.md#folder-structure):
   - Engine unit tests and randomised invariants tests belong in `tests/unit/utils/<mode>/`, mirroring `src/utils/<mode>/`. See the Ranked Answers [engine tests](../../tests/unit/utils/rankedAnswers/engine.test.ts) and [invariants tests](../../tests/unit/utils/rankedAnswers/fuzz.test.ts).
   - Host-panel component tests belong in `tests/unit/app/_components/client/<Panel>/`. See [SequentialQuizPanel.test.tsx](../../tests/unit/app/_components/client/SequentialQuizPanel/SequentialQuizPanel.test.tsx).
   - API tests (privacy, retry, stale step, undo, deleted team) stay in `tests/integration/<mode>.test.ts`.
   - Add one browser flow in `tests/e2e/<mode>.spec.ts`.

The synthetic "Quiz Maze" module in [gameKit.test.ts](../../tests/integration/gameKit.test.ts) is defined only in the test and runs through the real runner and database, which is the proof that the runner itself needs no change to host a new kind. That test also covers the draft conflict, the preflight block, a replayed request, a stale step, undo, another kind's draft, the handoff and the 1 MiB limit.

## Handoff policy

"Use basic controls" is a **one-way handoff**:
- It ends the mode in this room for good.
- It keeps the room, players, teams, chat and scores.
- It closes the buzzer; nothing reopens by itself.
- It limits the scoreboard's undo to changes made after it.

Going back to the mode, or picking another one, means duplicating the game. Reversible handoff is not supported; it would need a way to reconcile intervening manual score changes with the mode's state.

Duplicating copies the source's `content` (or its `draft` if it never started) as a **new draft** with `draftRevision` 1 in a lobby game; state, history and team answers are not copied.

## Changing this subsystem

- [ ] A change to `ModeModule`, an error kind or the runner steps: update [gameKit.ts](../../src/server/modes/gameKit.ts), `GameKitError` handling in [errors.ts](../../src/server/api/errors.ts) (code and Help link), all three service modules and this page's diagrams and tables; extend [gameKit.test.ts](../../tests/integration/gameKit.test.ts) so the synthetic module proves it.
- [ ] A change to rules or actions of a mode: engine and its unit tests, the router's input schema, the panel, the board, the projection test that hidden text stays hidden, the mode's page in [game-flow](../game-flow/category-grid-mode.md) (one per mode) and its Help article in `src/help/articles/`.
- [ ] A change to a content schema or limit: keep old stored `content` readable (`publicGameModeView` hides a mode that no longer parses), update the preflight, `copiedModeDraft` in [gameService.ts](../../src/server/games/gameService.ts) and [question-bank-and-media.md](./question-bank-and-media.md) for the shared bank.
- [ ] A change to `GameMode` columns in `prisma/schema.prisma`: add a migration, update [database.md](../database.md) and the table in this page.
- [ ] A change to how points are written or undone: also [scores-and-scoreboard.md](./scores-and-scoreboard.md), since the barrier and the `<requestId>-score` receipt live in both.
- [ ] A change to the lock or transaction helper: [game-transactions.md](./game-transactions.md).
- [ ] A new mode: follow [Adding a mode](#adding-a-mode), then add a row to the table of modes and a mode page under `docs/game-flow/`, and give the dev hosts [sample games](./auth-and-identity.md#sample-games) of it.
- [ ] Run `bun run test` (unit and component projects) and `bun run test:integration` for the three modes and `gameKit` (see [testing](../testing.md#running-tests)).
