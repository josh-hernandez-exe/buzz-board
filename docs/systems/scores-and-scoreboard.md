# Scores and scoreboard

How a game's scores are stored, changed, undone and shown: one score writer, a full snapshot per change, and immutable evidence beside it.

## At a glance

| | |
| --- | --- |
| **Code** | [scoreService.ts](../../src/server/scores/scoreService.ts) (`runScoreCommand`, `scoreCommandInTx`), [scoreMath.ts](../../src/server/scores/scoreMath.ts), Points per tap: [scoreSteps.ts (server)](../../src/server/scores/scoreSteps.ts), [scoreSteps.ts (rules)](../../src/utils/scoreSteps.ts), [ScoreStepsSetting](../../src/app/_components/client/ScoreStepsSetting/index.tsx), [standings.ts](../../src/utils/standings.ts), score procedures in [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts), projections in [common.ts](../../src/server/db/common.ts), [scoreboard pages](../../src/app/game/[gameId]/scoreboard/page.tsx), [ScoresPanel](../../src/app/_components/client/ScoresPanel/index.tsx), [GameAdminScoreboardAdvancedControl](../../src/app/_components/client/GameAdminScoreboardAdvancedControl/index.tsx), [GamePublicScoreboardTeamCard](../../src/app/_components/client/GamePublicScoreboardTeamCard/index.tsx), [FinalStandings](../../src/app/_components/client/FinalStandings/index.tsx) |
| **Data** | [Scoreboard](../database.md#scoreboard), [ScoreboardState](../database.md#scoreboardstate), [ScoreEffect](../database.md#scoreeffect), [GameOperation](../database.md#gameoperation) |
| **Tests** | [scoreMath](../../tests/unit/server/scores/scoreMath.test.ts), Points per tap: [rules](../../tests/unit/utils/scoreSteps.test.ts), [ScoresPanel](../../tests/unit/app/_components/client/ScoresPanel/ScoresPanel.test.tsx), [Room tab editor](../../tests/unit/app/_components/client/HostRoomPanel/HostRoomPanel.test.tsx), [routers](../../tests/integration/scoreSteps.test.ts), [standings](../../tests/unit/utils/standings.test.ts), [advanced control](../../tests/unit/app/_components/client/GameAdminScoreboardAdvancedControl/GameAdminScoreboardAdvancedControl.test.tsx), [scoreboard](../../tests/integration/scoreboard.test.ts), [scoreEffects](../../tests/integration/scoreEffects.test.ts), [gameKit](../../tests/integration/gameKit.test.ts) |
| **Related docs** | [game-transactions](game-transactions.md), [api-layer](api-layer.md), [live-updates](live-updates.md), [game-kit](game-kit.md), [roster-and-teams](roster-and-teams.md), [buzzer](buzzer.md), [load-scaling](../load-scaling.md) |

## Overview

- A game has one `Scoreboard`. Its current scores are a single JSON map in one `ScoreboardState` row, keyed by `GameTeam.id`.
- Scores are never stored on `GameTeam` and are never summed from effects. Every change writes a **new** full snapshot and moves pointers.
- `runScoreCommand` is the only write path for manual scores. It takes the game lock, applies one command (`add`, `set`, `undo`, `redo`), and writes the new state, the pointers, an idempotency receipt and per-team audit rows in one transaction.
- Hosts and co-hosts (the `runGame` capability) can change scores. Moderators cannot. Anyone can read the scores that the audience projection exposes.
- Game modes award points through the same writer, inside their own transaction ([Game Kit integration](#game-kit-integration)).

## Architecture

```mermaid
flowchart LR
  UI["Host desk: ScoresPanel, advanced tools, AwardPoints"] -->|"addScore, setScore, undoScore, redoScore"| R["gameAdmin router (runGame)"]
  Kit["Game Kit mode action"] -->|"scoreCommandInTx"| W
  R --> W["runScoreCommand under withGameLock"]
  W --> S[("ScoreboardState snapshots")]
  W --> P[("Scoreboard pointers")]
  W --> O[("GameOperation receipt")]
  W --> E[("ScoreEffect audit rows")]
  R -->|"after commit: emitUpdatedGameState"| B["Change bus"]
  B --> F["GameFeed reloads state"]
  F --> Pub["Public projection: audience display"]
  F --> Priv["Private projection: players and staff"]
```

The write side never reads effects. The read side (`getPublicGameState`, `getPrivateGameState`) reads only `Scoreboard.currentState`.

## Data

| Model | Role | Notes |
| --- | --- | --- |
| [Scoreboard](../database.md#scoreboard) | One per game (`gameId` unique). Holds the history pointers. | `currentStateId` (unique FK to a state), `pastStateIds` and `futureStateIds` (JSON arrays of state IDs). |
| [ScoreboardState](../database.md#scoreboardstate) | One immutable snapshot of **all** scores. | `state` is `{ "<gameTeamId>": <number> }`. A team with no entry scores 0. Rows are deleted only when the game is (cascade). |
| [GameOperation](../database.md#gameoperation) | Idempotency receipt, unique on `(gameId, requestId)`. | `action` (`score.add`, `score.set`, `score.undo`, `score.redo`), `actorUserId`, `payloadHash` (SHA-256 of the canonical command JSON), `result` (`{ scoreboardStateId, effects }`). |
| [ScoreEffect](../database.md#scoreeffect) | What one operation did to one team. | `delta`, `scoreBefore`, `scoreAfter`, `scoreboardStateId` (the state current after the operation). Unique on `(operationId, gameTeamId)`. `gameTeamId` is deliberately **not** a foreign key, so the evidence survives a team being removed. |

A new game gets its `Scoreboard` and an initial empty `{}` state in `createGame` ([gameService.ts](../../src/server/games/gameService.ts)). `runScoreCommand` fails with `scoreboardNotFound` if a game has no current state.

Example state, for a game with teams `t1` and `t2`:

```json
{ "ckx...t1": 15, "ckx...t2": -5 }
```

Zero and negative scores are valid. `parseScoreMap` drops non-number and non-finite values, so legacy or damaged entries read as 0.

## Undo and redo pointers

History is a stack of state IDs, not of commands.

- `pastStateIds`: earlier states, oldest first. The last element is what undo returns to.
- `currentStateId`: the state the game shows.
- `futureStateIds`: states undo stepped over. The **first** element is what redo returns to.

| Command | New `currentStateId` | `pastStateIds` | `futureStateIds` |
| --- | --- | --- | --- |
| `add` or `set` that changes a score | a newly created state | old past plus old current | emptied (the redo branch is discarded) |
| `add` or `set` that changes nothing | unchanged | unchanged | unchanged (receipt only, no undo step) |
| `undo` | `past.at(-1)` | past without its last element | old current put in front of future |
| `redo` | `future[0]` | old past plus old current | future without its first element |
| Game Kit score barrier | unchanged | emptied | emptied |

`undo` and `redo` fail with `nothingToUndo` and `nothingToRedo` when the list is empty. If the target ID is not a state of this scoreboard they fail with `historyCorrupt` and change nothing.

There is **no length limit** on `pastStateIds`, unlike the buzzer's history ([buzzer](buzzer.md#undo-and-redo-history)) and Game Kit's mode history, which keep 50. Every change adds a snapshot row, and rows are never pruned before the game is deleted.

```mermaid
flowchart TD
  A["Start: past [], current S0, future []"] -->|"add +10 to A"| B["past [S0], current S1, future []"]
  B -->|"add +20 to A"| C["past [S0, S1], current S2, future []"]
  C -->|"undo"| D["past [S0], current S1, future [S2]"]
  D -->|"undo"| E["past [], current S0, future [S1, S2]"]
  E -->|"redo"| F["past [S0], current S1, future [S2]"]
  F -->|"add +5 to A: S2 is orphaned"| G["past [S0, S1], current S3, future []"]
  G -->|"mode awards points: new S4, then barrier"| H["past [], current S4, future []"]
```

Every state from `S0` to `S4` stays stored throughout; only the pointers move. After the last step the host cannot undo back into `S3`, but its row still exists.

## Applying a change

### Where changes come from

| Source | Procedure | Notes |
| --- | --- | --- |
| Quick per-team +/- ([ScoresPanel](../../src/app/_components/client/ScoresPanel/index.tsx)) | `addScore` | Choose an amount in **Points per tap** (the smallest is selected first; see [Points per tap choices](#points-per-tap-choices)), then add or subtract it for one team. **More score tools** accepts other amounts and exact scores. Disabled when the game is finished. |
| "Award N to Team" (the buzzer panel's `AwardPoints`) | `addScore` | Awards to the team holding the buzz. Marking correct does not award points; the two are separate actions. |
| Advanced tools ([GameAdminScoreboardAdvancedControl](../../src/app/_components/client/GameAdminScoreboardAdvancedControl/index.tsx)) | `addScore`, `setScore` | Several teams at once, with "Buzzer Selected" and "Buzzer Rejected" selectors. The amount must match `/^-?\d+$/`. Subtract sends a negative `add`. |
| Undo score and Redo | `undoScore`, `redoScore` | Shown in the Scores panel; the advanced control shows them only when not embedded. |
| A running game mode | internal | See [Game Kit integration](#game-kit-integration). |

Every client action calls `newRequestId()` ([requestId.ts](../../src/utils/requestId.ts)), which returns 32 hex characters.

### Points per tap choices

The Scores panel's dropdown is for fast fixes, so it offers the amounts this game actually awards. `gameAdmin.scoreSteps` resolves the list on the server and returns `{ steps, source, gameSteps }`, where `source` is `custom`, `game` or `default` and `gameSteps` is what the game's values would be:

```mermaid
flowchart TD
  Q["gameAdmin.scoreSteps (runGame)"] --> C{"Game.settings.scoreSteps<br/>saved and valid?"}
  C -- yes --> Custom["The host's list<br/>source: custom"]
  C -- no --> M{"The mode's content<br/>(running copy, else the draft)<br/>has point values?"}
  M -- yes --> Game["The game's values<br/>source: game"]
  M -- no --> Default["1 to 10, 25, 50, 100<br/>source: default"]
```

- **The game's values** ([scoreSteps.ts](../../src/utils/scoreSteps.ts), `gameScoreSteps`): Ranked Answers takes every row of every main and spare board through `pointsFor` (a row's own points, or points by rank, times the board's or the rules' multiplier), plus `missPenalty` when it is above 0. Practice boards are left out because they never score. Category Grid takes every clue value; a `clueValue` penalty uses the same values. Sequential Quiz takes `pointsPerQuestion`. A game with no mode, or content that doesn't parse, has none.
- At most 20 amounts (`SCORE_STEP_LIMITS.maxSteps`). When the game has more distinct values, the most common are kept (ties keep the smaller value), then the list is sorted.
- **The host's list** is saved by `gameAdmin.setScoreSteps` from the Room tab's **Points per tap** editor. It takes `{ steps: number[] | null }`: 1 to 20 whole numbers from 1 to 1,000,000, stored sorted with repeats removed (`scoreStepsSchema`); `null` removes the key to use the game's values again. It reads the other settings inside the game lock, so a concurrent `freezeTeams` change is kept, and writes nothing when the list is unchanged. It publishes nothing, because the list is not part of any broadcast state.
- **Staff only.** The game's values can repeat points of Ranked Answers rows that are still hidden, so both procedures need `runGame`, and `getPrivateGameState` removes `scoreSteps` from the settings every member receives. A saved list that no longer parses is ignored rather than failing the panel.
- The list is saved in `Game.settings`, so it is copied on duplicate. The Scores panel refetches it on mount, so a board edited on another tab shows the next time Play opens; another host's desk picks up a new list when its panel next mounts or the window regains focus. Until it loads, the panel offers the default list. When the list changes, the chosen amount is kept if it is still offered, otherwise the smallest is selected.

### Individual games

In an individual game each player has a backing `GameTeam` named after them. That team is the scoring unit, so scores are keyed by its ID exactly as in a team game. Renaming a player renames the backing team, and removing a player keeps the team (and so the score and the evidence). The scoreboard page sorts an individual game by score and shows the member's name.

### Score math

[scoreMath.ts](../../src/server/scores/scoreMath.ts) is pure and has no database access. Limits come from `SCORE_LIMITS`, which [gameRules.ts](../../src/utils/gameRules.ts) re-exports for the UI.

| Rule | Value | Error |
| --- | --- | --- |
| Amounts must be integers | `Number.isInteger`; fractions are **rejected, never rounded** | `invalidAmount` |
| Size of one `add` delta | at most 1,000,000 in either direction (`maxAbsDelta`) | `invalidAmount` |
| Size of a resulting score (`add` or `set`) | at most 1,000,000,000 in either direction (`maxAbsScore`) | `scoreOutOfRange` |
| Empty `changes` | not allowed | `noChanges` |
| A change that leaves every score as it was | allowed; produces no effects | none |
| Legacy fractional balances | read as stored; `ScoreEffect` columns are `Float` so they are recorded exactly | none |

`diffScores(from, to)` is used for undo and redo. It covers the union of both maps' keys, sorted by team ID, and drops zero deltas.

### One score change

```mermaid
sequenceDiagram
  autonumber
  participant H as Host browser
  participant T as tRPC gameAdmin.addScore
  participant S as runScoreCommand
  participant D as PostgreSQL
  participant B as Change bus and GameFeed
  H->>T: "{ requestId, changes }"
  T->>T: "staffProcedure(runGame): owner or co-host"
  T->>S: "actor, requestId, kind add"
  S->>D: "BEGIN, lock the Game row (withGameLock)"
  S->>D: "GameOperation by (gameId, requestId)"
  alt "seen before, same action, actor and hash"
    D-->>S: "stored result"
    S-->>T: "replayed: true, no writes"
  else "seen before, anything differs"
    S-->>T: "requestIdReused (CONFLICT)"
  else "new request"
    S->>D: "game not finished, load current state, teams belong to this game"
    S->>S: "addScores: integers, bounds, effects"
    S->>D: "INSERT ScoreboardState (full map)"
    S->>D: "UPDATE Scoreboard: current, past + old current, future []"
    S->>D: "INSERT GameOperation, then ScoreEffect rows"
    S->>D: "COMMIT"
    S-->>T: "operationId, scoreboardStateId, effects"
  end
  T->>B: "after commit: emitUpdatedGameState (failure is only logged)"
  B-->>H: "live stream: new public and private state"
```

`scoreCommand` in [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts) publishes after every successful command, including a replay. That costs one extra reload and is harmless. A publish failure is logged and the saved change is still reported as saved.

## Idempotency and audit

- **Request ID.** `requestId` is 8 to 64 characters of `A-Za-z0-9_-`. `GameOperation` is unique on `(gameId, requestId)`, so a retry of a committed request returns the original result with `replayed: true` and applies nothing. Concurrent retries serialize on the game lock, so exactly one applies (tested in [scoreEffects.test.ts](../../tests/integration/scoreEffects.test.ts)).
- **Same ID, different request.** If the action, the actor or the payload hash differ, the command fails with `requestIdReused` (CONFLICT). The hash sorts keys, so object key order does not matter.
- **Legacy input.** `addScore` and `setScore` still accept the bare `{ teamId: amount }` record that older clients send. The server then invents `server-<uuid>` as the request ID, so there is no retry protection. `undoScore` and `redoScore` do the same when called with no input.
- **Failures leave no receipt.** `planCommand` checks everything before the first write, so a refused command writes nothing and the same ID can be retried after the cause is fixed.
- **No-op commands.** A command that changes nothing still writes its `GameOperation` (so retries are answered), but no state and no effects.
- **Shared receipt table.** `GameOperation` is also used by roster, chat and Game Kit actions. The `action` string tells them apart, and a request ID is unique per game across all of them.

**Evidence versus the current total.** The current total is only ever `Scoreboard.currentState`. `ScoreEffect` rows are an append-only log of what each operation did to each team:

- An undo or redo writes its own effects (the difference between the two states). Nothing is ever deleted, so evidence of a change that was later undone, or whose redo branch was discarded, remains.
- Effects are not used to compute scores, and they are not shown to players or the audience.
- For a game whose changes all went through the writer, the sum of a team's `delta` equals its current score. This is tested under concurrent changes in [scoreEffects.test.ts](../../tests/integration/scoreEffects.test.ts), and the backup rehearsal ([backup-rehearsal.ts](../../scripts/ops/backup-rehearsal.ts)) compares a marker game's scores with its restored effects. A legacy balance from before effects existed has no effect rows, so it is an opening balance with no recorded provenance.

## Audience projection

Both projections are built in [common.ts](../../src/server/db/common.ts) from one query that includes `scoreboard.currentState`. Updates reach clients through [live-updates](live-updates.md).

| Data | Public (`public.currentGameState`, `public.gameState`) | Players and staff (`gameGeneral.*`) |
| --- | --- | --- |
| Team name, index, `score`, buzzer state | yes | yes |
| Number of players per team | yes (non-removed count only) | yes, with the players |
| Player names and IDs, captain, avatars | no | yes |
| Who buzzed | team only: `buzzQueue` has `position`, `gameTeamId` and `status` | `buzzWinner` and queue entries with `gameUserId` and entry IDs |
| Join code | only while joining is open and the game is not finished, otherwise `null` | yes |
| Game settings, chat setting, team assignment, captains-only | no | yes |
| Game mode view | `publicGameModeView` (hidden content never included) | same, per role |
| Score history, `ScoreEffect`, `GameOperation`, other states | no | no (never exposed through the state queries) |

Access and rendering:

- The anonymous audience display, `/game/<id>/scoreboard/public`, calls the public query and has no controls. It shows the leading team with a star, the queue, the join code or QR code while joining is open, final standings when the game is finished, and sound only after "Turn on sound".
- The same public route accepts `?view=scores` for compact score cards, queue, final standings and optional projected Everyone chat, or `?view=questions` for the current mode or buzzer status. Both omit the join panel and start silent. No separate score read is needed.
- Players can expand the host-style score tiles using the existing member state. Their own score stays visible even outside the individual top ten. Player and member scoreboard sound choices are independent of scoring and of other tabs.
- Owners and co-hosts can opt in to [projecting new Everyone chat messages](./chat.md#audience-projection) beside the board on this same public stream. Each shows a sender label (`Player 3 · Team 2` by default, or the display name once the host chooses names; `Organizer` for staff). There is no composer or history browser.
- `/game/<id>/scoreboard` requires a staff or player session (`gameAuth`) and otherwise redirects to the public page. It shows the private state live, with a star for the leader once the best score is above 0.
- The public query returns `NOT_FOUND` for an unknown game.
- The display link is the only protection: anyone with it sees the scores ([help article](../../src/help/articles/scoreboards-and-display.md)).

### Standings

[standings.ts](../../src/utils/standings.ts) sorts by score, highest first, then by name with a fixed `en` locale so the order does not depend on the runtime. Ties share a place (1, 1, 3). `winnerLine` produces "X wins!" or "A, B and C tie for first!", and `ordinal` writes "1st", "2nd". `FinalStandings` renders this for a finished game. `LiveFinalStandings` shows it only when `status` is `finished` and highlights the viewer's team.

## Game Kit integration

Modes such as Ranked Answers and Category Grid award points as part of a host action, in [gameKit.ts](../../src/server/modes/gameKit.ts):

1. `actInModeSession` (or `undoInModeSession`) runs inside `withGameLock`.
2. `applyModeScores` drops zero amounts and teams deleted since, then calls `scoreCommandInTx` with `{ kind: "add", changes }` and the request ID `<requestId>-score`. This is the same function `runScoreCommand` wraps, in the **same transaction** as the mode's own state update. Either both commit or neither does.
3. `scoreHistoryBarrier` then empties `pastStateIds` and `futureStateIds` on the scoreboard. The scoreboard's own undo can no longer step back into points a mode gave. The mode's Undo reverses them instead (it applies the negated points through the same path). `handOffToBasic` sets the same barrier.
4. The mode action also writes its own receipt, so the mode's request ID and the `-score` request ID are separate `GameOperation` rows. A mode undo writes only the `-score` receipt.

Manual changes made after a barrier are undoable again, back to (but not beyond) the barrier. See [game-kit](game-kit.md) for the rest of the runner.

## Rules and invariants

- Every score write goes through `scoreCommandInTx`. Nothing else writes `ScoreboardState` or the pointers, except the barrier and game creation.
- All score writes hold the game lock, so they serialize with buzzer and roster changes ([game-transactions](game-transactions.md)).
- Scores are read-only after a game is finished (`gameFinished`). Reopening the game (within 24 hours) allows corrections.
- Only teams of this game can be scored (`unknownTeams`). A team removed later keeps its entry in old states and its `ScoreEffect` rows.
- A state row is immutable once written.
- A new change always clears the redo branch.
- Undo and redo never touch the buzzer, teams or mode state. The buzzer has its own history.

## Errors and edge cases

| Condition | Error (tRPC code) |
| --- | --- |
| Not owner or co-host | `FORBIDDEN` from `staffProcedure("runGame")` |
| Game finished | `gameFinished` (`PRECONDITION_FAILED`, "This game has finished.") |
| `changes` empty | `BAD_REQUEST`, "Choose at least one team" |
| Team not in this game | `unknownTeams` (`BAD_REQUEST`) |
| Fraction or `add` delta beyond ±1,000,000 | `invalidAmount` (`BAD_REQUEST`) |
| Result beyond ±1,000,000,000 | `scoreOutOfRange` (`BAD_REQUEST`) |
| Nothing to undo or redo | `nothingToUndo`, `nothingToRedo` (`BAD_REQUEST`); the undo message says mode points are undone with the mode's own Undo |
| Request ID reused for something else | `requestIdReused` (`CONFLICT`) |
| Lock wait, pool wait, deadlock | `busy` (`CONFLICT`); nothing was saved, retry with the same ID |
| Target state missing or in another scoreboard | `historyCorrupt` (`INTERNAL_SERVER_ERROR`); nothing applied |
| Scoreboard row missing | `scoreboardNotFound` (`NOT_FOUND`) |
| A Points per tap list that is empty, has more than 20 amounts, or has an amount that isn't a whole number from 1 to 1,000,000 | `BAD_REQUEST` (input validation). The Room tab editor checks the same rules first (`parseScoreSteps`) and says which amount is wrong |

Edge cases:

- Setting a team to its current value, or adding 0, is accepted and does nothing. It does not add an undo step.
- An undo or redo between two states with identical scores has no effects but still moves the pointers.
- Two hosts changing scores at once apply one after the other; both changes are kept.
- Error text is mapped in [errors.ts](../../src/server/api/errors.ts).

## Changing this subsystem

- Changing limits: edit `SCORE_LIMITS`, then the error text in [errors.ts](../../src/server/api/errors.ts), the `scoreLimits` help fact ([scoreboards-and-display.md](../../src/help/articles/scoreboards-and-display.md)) and the unit tests.
- Adding a command kind: extend `ScoreCommand`, `ACTION` and `planCommand`; make sure the payload hash covers every field; add integration cases for replay and `requestIdReused`.
- Adding a score write path elsewhere: use `scoreCommandInTx` inside an existing game lock. Decide explicitly whether it needs a history barrier.
- Capping history: change `planCommand` and the barrier together, and test that undo, redo and effects stay consistent.
- Changing a projection: keep [PublicGameState](../../src/types.ts) free of player data, update the privacy table above, and the public page tests.
- Changing Points per tap: a new mode, or a new way a mode awards points, needs a case in `gameScoreSteps` and in [scoreSteps.test.ts](../../tests/unit/utils/scoreSteps.test.ts). Keep `scoreSteps` out of the member game state, and update the Help article ([scoreboards-and-display.md](../../src/help/articles/scoreboards-and-display.md)) and [game-lifecycle](game-lifecycle.md)'s settings table.
- Schema changes need a migration and an update to [database.md](../database.md); `scripts/load/run.ts` and `gameService.createGame` create scoreboards directly.
- Update [buzzer](buzzer.md), [game-kit](game-kit.md) and the Help article if the user-visible behavior changes, plus the integration tests ([scoreboard.test.ts](../../tests/integration/scoreboard.test.ts), [scoreEffects.test.ts](../../tests/integration/scoreEffects.test.ts)).
