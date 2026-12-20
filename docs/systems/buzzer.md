# Buzzer

How a buzz is accepted, how the host runs and undoes the buzzer, and what guarantees "exactly one first buzz" in PostgreSQL. This is the implementation page; the gameplay page is [buzzer-queue-and-history](../game-flow/buzzer-queue-and-history.md).

## At a glance

| | |
| --- | --- |
| **Code** | [buzzerService.ts](../../src/server/buzzer/buzzerService.ts), `buzzIn` in [gameUser.ts](../../src/server/api/routers/gameUser.ts), buzzer procedures in [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts), [captains.ts](../../src/server/roster/captains.ts), [gameTransaction.ts](../../src/server/db/gameTransaction.ts), projections in [common.ts](../../src/server/db/common.ts), client: [BuzzerPanel](../../src/app/_components/client/BuzzerPanel/index.tsx), [GameBuzzerTab](../../src/app/_components/client/GameBuzzerTab/index.tsx), [GameWhoBuzzedIn](../../src/app/_components/client/GameWhoBuzzedIn/index.tsx), [buzzerStatus.ts](../../src/app/_components/client/PlayerStatus/buzzerStatus.ts), [HotkeyHint](../../src/app/_components/client/HotkeyHint/index.tsx), [GameSoundEffects](../../src/app/_components/client/GameSoundEffects/index.tsx) |
| **Data** | [Game](../database.md#game) (`isBuzzerListening`, `buzzerWindow`, `buzzerWindowHigh`, `buzzerMode`), [GameTeam](../database.md#gameteam) (`buzzerState`), [BuzzClaim](../database.md#buzzclaim), [BuzzQueueEntry](../database.md#buzzqueueentry), [BuzzerHistory](../database.md#buzzerhistory), enums [BuzzerMode](../database.md#buzzermode), [BuzzerState](../database.md#buzzerstate), [BuzzQueueStatus](../database.md#buzzqueuestatus) |
| **Tests** | [buzzer](../../tests/integration/buzzer.test.ts), [buzzerQueue](../../tests/integration/buzzerQueue.test.ts), [buzzerQueueFuzz](../../tests/integration/buzzerQueueFuzz.test.ts), [captains](../../tests/integration/captains.test.ts), [BuzzerPanel](../../tests/unit/app/_components/client/BuzzerPanel/BuzzerPanel.test.tsx), [buzzerStatus](../../tests/unit/app/_components/client/PlayerStatus/buzzerStatus.test.ts), [buzzerQueue e2e](../../tests/e2e/buzzerQueue.spec.ts), [basicLoop e2e](../../tests/e2e/basicLoop.spec.ts) |
| **Related docs** | [game-transactions](game-transactions.md), [live-updates](live-updates.md), [roster-and-teams](roster-and-teams.md), [scores-and-scoreboard](scores-and-scoreboard.md), [api-layer](api-layer.md), [game-kit](game-kit.md), [load-scaling](../load-scaling.md) |

## Overview

- A **window** is one question. `Game.buzzerWindow` names it; the host opens, closes and resets the buzzer around it.
- Two modes: **first** (default; the first buzz wins and the buzzer closes) and **queue** (every team lines up once per question).
- **PostgreSQL decides who buzzed first.** The decision is one conditional `UPDATE` on the `Game` row, committed together with a `BuzzClaim`. Redis is not part of it: it only carries "this game changed" notifications after the commit ([live-updates](live-updates.md)).
- Host actions run under the game lock and are recorded in `BuzzerHistory`, so each can be undone. A player's buzz is not a host action and is not recorded there.
- Buzzing is never rate limited. See [Idempotency and rate limiting](#idempotency-and-rate-limiting).
- Buzzer state is separate from scores: undoing a buzzer action never changes points ([scores-and-scoreboard](scores-and-scoreboard.md)).

## Architecture

```mermaid
flowchart LR
  P["GameBuzzerTab (player)"] -->|"gameUser.buzzIn"| BI["buzzIn"]
  BI --> SO["settledOutcome: no lock"]
  BI --> CF["claimFirstBuzz: first mode"]
  BI --> QB["queueBuzzIn: queue mode"]
  H["BuzzerPanel (host)"] -->|"gameAdmin.startBuzzer, pauseBuzzer, resetBuzzer, buzzer.*"| HA["hostAction under withGameLock"]
  CF --> DB[("PostgreSQL")]
  QB --> DB
  SO --> DB
  HA --> DB
  DB -->|"after commit: emitUpdatedGameState"| Bus["GameChangeBus (Redis optional)"]
  Bus --> Feed["GameFeed reloads public and private state"]
  Feed --> Clients["Players, host desk, audience display"]
```

## Data

| Model or field | Meaning |
| --- | --- |
| `Game.isBuzzerListening` | Whether buzzes are accepted right now. |
| `Game.buzzerWindow` | The current question number. |
| `Game.buzzerWindowHigh` | The highest window number ever used. Only grows. |
| `Game.buzzerMode` | `first` or `queue`. |
| `GameTeam.buzzerState` | `available`, `selected` (holds the buzz, or is answering, or got it right) or `rejected` (locked out of this question). In an individual game the player's backing team carries it. |
| `BuzzClaim` | The durable first-mode winner: `gameId`, `window`, `gameUserId`, `gameTeamId`, optional `requestId`. Unique on `(gameId, window)` and on `(gameId, requestId)`. User and team IDs are not foreign keys, so the record survives later moves or removals. |
| `BuzzQueueEntry` | One buzz in queue mode: `window`, `position`, team, player, `status`, optional `requestId`. Unique on `(gameId, window, position)` and `(gameId, requestId)`. Rows are never deleted, which is what lets undo restore any status. |
| `BuzzerHistory` | One row per game with `past` and `future` JSON stacks of host actions. |

The buzzer does not use `GameOperation`; its idempotency columns are the `requestId`s on `BuzzClaim` and `BuzzQueueEntry`.

### Windows: `buzzerWindow` and `buzzerWindowHigh`

`newWindow` is one SQL statement that sets **both** columns to `GREATEST(buzzerWindowHigh, buzzerWindow) + 1`. It runs when the host opens the buzzer in first mode, opens it after a correct answer in queue mode, resets ("Next question"), or changes mode.

Undo restores `buzzerWindow` from a snapshot to an older number but never lowers `buzzerWindowHigh`. The next window is numbered above the high-water mark, so a number is never used twice. That matters because `BuzzClaim` is unique per window: without it, an undone window could be reused and its old winner would collide with, or reappear as, the new one (tested in `buzzerQueue.test.ts`: "never reuses a question number after undo").

## First-buzz mode

### What is atomic

Everything in this list is one transaction (`withGameLock` with `lockFirst: false`):

1. The first statement is a raw conditional update. It takes the game row lock and is the decision:

   ```sql
   UPDATE "Game" SET "isBuzzerListening" = false
   WHERE id = $1 AND "isBuzzerListening" AND status <> 'finished' AND "buzzerMode" = 'first'
   RETURNING "buzzerWindow", "captainsOnly", format AS "playerGrouping"
   ```

   Only one transaction can flip `isBuzzerListening` from true to false. Concurrent claims wait for the row lock, then match no row.
2. Under the lock the team is re-read. A `rejected` team, or a non-captain when captains-only applies, throws `BuzzRejected`. The throw rolls the transaction back, including the update, so the buzzer is **still open** for the others.
3. `BuzzClaim` is created for the returned window, `GameTeam.buzzerState` becomes `selected`, and redo is cleared (see [history](#undo-and-redo-history)).

The unique `(gameId, window)` index is the backstop: even if the guarded update were bypassed, the database cannot hold two claims for one window. A unique violation makes the buzz fall back to the committed outcome.

The **durable record** is the `BuzzClaim` row. `GameTeam.buzzerState` is the working copy the UI reads. `getBuzzWinner` reads the claim for the current window, and falls back to a `selected` team with no claim (state left by code from before claims existed) reported with no player.

Live snapshots pass the already-read game mode and window to `getBuzzQueue` (no query in first-buzz mode). The member snapshot uses the first answering or correct entry of that ordered queue, or `firstBuzzWinner` for a first-buzz window. This avoids rereading the window and keeps the winner and displayed queue together. Transactional judging still checks eligibility on its own client.

### What is not atomic, and why that is safe

- `settledOutcome` reads **without** a transaction or the lock (committed state only). A unique player lookup with game and removal filters lets Prisma batch simultaneous requests without caching results. It answers: a retried claim (same `requestId`), a team already `rejected`, a team already `selected`, a finished game, a closed buzzer. These are the answers a locked request would give at that moment, and they can only turn a would-be loser into an immediate refusal. They never create a winner.
- The captain pre-check runs before the transaction so a teammate's buzz does not close the window. It is repeated under the lock, because the captain or the rule may have changed.

### Redis and the per-process claim coalescing

Redis plays no part in deciding. If Redis is down, buzzing still works and streams in the same process keep updating; other processes catch up after it returns (see [live-updates](live-updates.md)).

The only extra coordination is in memory: `claimsInFlight` holds one pending first-buzz claim per game **per server process**. Other buzzes for that game wait for it without holding a database connection, then loop back to `settledOutcome`, which almost always answers "someone else was first". The database still decides across processes. This keeps a room of 60 simultaneous buzzers to at most 3 transactions instead of 60 connections queueing for the lock ([load-scaling](../load-scaling.md)).

```mermaid
sequenceDiagram
  autonumber
  participant P as Player (GameBuzzerTab)
  participant T as gameUser.buzzIn
  participant S as buzzIn service
  participant D as PostgreSQL
  participant B as Change bus
  P->>T: "buzzIn { requestId }"
  T->>T: "protectedGameUserProcedure: credential belongs to this game"
  T->>S: "gameId, gameUserId, requestId"
  S->>D: "settledOutcome: claim by requestId, team state, game state (no lock)"
  alt "decided from committed state"
    D-->>S: "replayed, rejected, closed or finished"
    S-->>T: "outcome"
  else "undecided"
    S->>S: "wait if a claim is in flight for this game here"
    S->>D: "membership, team and captains-only pre-checks"
    S->>D: "BEGIN, then UPDATE Game SET isBuzzerListening = false WHERE listening ... RETURNING window"
    alt "0 rows: someone else closed it"
      S->>D: "COMMIT (nothing written)"
      S->>D: "settledOutcome again, else notListening"
    else "this request closed the window"
      S->>D: "re-read team and captain under the lock"
      S->>D: "INSERT BuzzClaim (gameId, window)"
      S->>D: "UPDATE GameTeam selected, clear redo"
      S->>D: "COMMIT"
    end
    S-->>T: "accepted: true, replayed: false"
  end
  T->>B: "emitUpdatedGameState (only if not replayed)"
  T-->>P: "result"
```

## Queue mode

`queueBuzzIn` always takes the full game lock, because positions must be handed out in order. In one transaction it:

1. Looks up `requestId` in `BuzzQueueEntry`: the same player gets a replayed accept, a different player `requestIdReused`.
2. Refuses a `rejected` team and (when captains-only applies) a non-captain.
3. Returns an accepted replay if the team already has a `waiting` or `answering` entry in this window. A team holds one place per question, so a teammate's buzz or a retry changes nothing.
4. Refuses with `gameFinished` or `notListening` (closed, or not in queue mode).
5. Creates the entry at position `last + 1` with status `waiting`. If nobody is `answering`, `advanceQueue` promotes the earliest waiting entry to `answering` and marks its team `selected`.
6. Clears redo.

A team the host **skipped** has no active entry and may buzz again, getting a new position at the back. A team judged **wrong** is `rejected` and cannot.

```mermaid
sequenceDiagram
  autonumber
  participant P as Player
  participant S as buzzIn service
  participant D as PostgreSQL
  participant B as Change bus
  P->>S: "buzzIn { requestId } (via gameUser.buzzIn)"
  S->>D: "settledOutcome: replay by BuzzClaim.requestId, mode is queue"
  D-->>S: "undecided, mode queue"
  S->>D: "BEGIN, lock the Game row (withGameLock)"
  S->>D: "entry by requestId, team and captain checks"
  S->>D: "active entry for this team in this window?"
  alt "already queued"
    S-->>P: "accepted, replayed: true"
  else "listening and queue mode"
    S->>D: "INSERT BuzzQueueEntry (window, position + 1, waiting)"
    S->>D: "if nobody answering: advanceQueue (earliest waiting becomes answering, team selected)"
    S->>D: "clear redo, COMMIT"
    S->>B: "emitUpdatedGameState (router, after commit)"
    S-->>P: "accepted, replayed: false"
  end
```

### Queue entry statuses

```mermaid
stateDiagram-v2
  [*] --> waiting: player buzzes
  waiting --> answering: advanceQueue, nobody answering
  answering --> correct: judge correct
  answering --> wrong: judge wrong
  answering --> skipped: judge skip
  waiting --> skipped: judge skip, host remove
  answering --> skipped: team deleted or player removed
  waiting --> skipped: team deleted or duplicate place
  answering --> waiting: normalizeQueue keeps one answerer
  correct --> [*]
  wrong --> [*]
  skipped --> [*]
```

Undo and redo can set any entry of the snapshotted window back to the status it had. The three final statuses are final only in the sense that no forward action leaves them.

Effects on `GameTeam.buzzerState` in queue mode: becoming `answering` selects the team; `wrong` rejects it and moves on; skipping an answering entry makes it `available`; `correct` closes the buzzer and **leaves the team selected** so the audience still sees it.

## Host actions

### Ranked Answers owns the floor during a race

In a running **Buzz race** or **Buzzer round robin**, the [Ranked Answers module](../../src/server/modes/rankedAnswersService.ts) controls the physical buzzer. The ordinary first-claim and queue uniqueness rules still apply. Under the game lock, phone presses also check the engine's eligible teams, the player's current room membership and captain rules. A new teammate cannot claim a second place; a team added mid-board does not join that board.

The host may record a manual answer without a phone claim. If a team holds the buzz, a different team's judgment or pass is refused. A supplied speaker must be an active player on the answering team, not necessarily the person who pressed the button.

Ranked race judgments, passes and technical resets must supply the host's observed `expectedWindow`. The server checks it under the game lock, so a delayed reset cannot discard a newer claim, and a delayed judgment cannot score a discarded claim even if the same team buzzes again. A fresh, claim-free host call remains valid. Missing or stale windows return `CONFLICT`; older ranked desks must reload before acting. Ordinary buzzer resets and fixed-order board actions keep their existing input compatibility.

| Board transition | What phones see after commit |
| --- | --- |
| Start plain Buzz race; find a new row | New, closed window. The host chooses when to open. |
| Plain race miss (including a repeated row) or pass | Fresh race among teams still eligible under the **frozen** lockout rule. |
| Show a fair rotation board | New, closed window for streaks (host opens after reading); one-guess rotation opens immediately if an eligible player is present. |
| Complete a fair rotation turn | Fresh race among remaining eligible teams for this cycle if the board continues. |
| Correct the answering team in fair rotation | Staff must match the observed window **and** holder (or absence of a claim). Retire the claim and queue, close phones and assign the eligible replacement. No verdict, score, strike or turn consumed. |
| Keep possession after a find | The board names the streak owner; no team needs or can win another buzz. |
| End/void a board; finish | Closed; even the technical Open action cannot start another race here. |
| Undo a board action | New window using restored board eligibility; open if eligible players remain, not during a restored streak. Seen rows still stay visible. |
| Return to basic controls | Closed, with board lockouts and queue cleared. Ordinary buzzer controls work again. |

[Window replacement](../../src/server/buzzer/rankedWindow.ts), score writes, board history and the action receipt commit together. The old queue's answering entry receives its verdict, and unjudged places are skipped, **never promoted across turns**. Phones send the window they saw: a delayed tap cannot win a newer race. The original claim remains available for an idempotent retry. Technical buzzer undo and queue verdicts cannot change the ranked board. **Reset buzz — no guess** releases the phone claim and closes the window without consuming a turn, recording a speaker or removing any strikes. It does not end a team's board-level streak. Opening requires an eligible team with an active player. Other play styles keep the ordinary buzzer. [Integration coverage](../../tests/integration/rankedBuzzer.test.ts) exercises both arbitration modes through real player and staff mutations.

### Ordinary buzzer controls

Each procedure is `protectedGameAdminProcedure` (the `runGame` capability: owner or co-host; moderators cannot). They go through `gameControl`, which publishes only when `changed` is true, and each is a `hostAction` in [buzzerService.ts](../../src/server/buzzer/buzzerService.ts): lock, snapshot **before**, work, then append to history only if the work changed something.

| Procedure | Service function | Effect | History label |
| --- | --- | --- | --- |
| `startBuzzer` | `openBuzzer` | Refused if finished. No-op if already open. **Queue mode:** after a `correct` entry it makes all teams `available`, calls `newWindow`; otherwise the same window continues. **First mode:** `selected` teams become `rejected`, then `newWindow`. Sets `isBuzzerListening` and moves a lobby game to `running`. | "Open buzzer", "Reopen for others (wrong answer)", "Open buzzer for a new question" |
| `pauseBuzzer` | `pauseBuzzer` | Closes; the queue stays. No-op if already closed. | "Close buzzer" |
| `resetBuzzer` | `resetBuzzer` | "Next question": all teams `available`, `newWindow`, closed. Always recorded, even if nothing visible changed. | "Next question" |
| `buzzer.setMode` | `setBuzzerMode` | Only while closed (`buzzerOpenModeChange` otherwise). Teams `available`, `newWindow`, mode changed. No-op for the same mode. | "Switch to queued buzzing", "Switch to first-buzz wins" |
| `buzzer.judge` `{ entryId, verdict }` | `judgeQueueEntry` | The entry must be in the current window (`queueEntryNotFound`). `correct` and `wrong` need it `answering`; `skip` accepts `answering` or `waiting` (`queueEntryNotActive` otherwise). See the state diagram for the effects. | "Correct: X", "Wrong: X", "Skip: X", "Remove from queue: X" |
| `buzzer.undo`, `buzzer.redo` | `undoBuzzer`, `redoBuzzer` | Move through history. | none |
| `buzzer.history` (query) | `buzzerHistory` | The last 10 labels each way, newest first, for the buttons and "Recent buzzer actions". | none |

First mode has no separate "correct" or "wrong" verdict. "Wrong: let others buzz" is `startBuzzer`, which rejects the selected team. Neither verdict awards points; points are a separate `addScore` call ([scores-and-scoreboard](scores-and-scoreboard.md)).

`releaseTeamsFromQueue` also changes queue state. It is called by team deletion (`removeTeam` in [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts)) and by removing a player in an individual game (`rosterService`). In queue mode it skips that team's `waiting` or `answering` entries in the current window and runs `normalizeQueue`. It is part of the caller's transaction and is **not** an undoable action.

## Captains-only

`mayActForTeam(game, team, gameUserId)` in [captains.ts](../../src/server/roster/captains.ts) is true unless the game is a team game with `captainsOnly`, the team has a captain, and that captain is someone else. It is checked in `claimFirstBuzz` before the claim and again under the lock, and in `queueBuzzIn` after the rejected-team check. A refused buzz returns `captainOnly` naming the captain and never closes the window. The client shows "only your captain, X, can buzz" from `captainFor` in [buzzerStatus.ts](../../src/app/_components/client/PlayerStatus/buzzerStatus.ts), but the server is the enforcement. Team rules: [roster-and-teams](roster-and-teams.md).

## Idempotency and rate limiting

- **Buzz.** `requestId` is optional (8 to 64 characters of `A-Za-z0-9_-`). `GameBuzzerTab` sends a fresh one per click. It is stored on the claim or entry **only when the buzz is accepted**. A retry by the same player then returns `{ accepted: true, replayed: true }` even after the window closed; a different player using it gets `requestIdReused`. A buzz that was refused leaves no record, so a retry is judged again on current state. Without a `requestId`, a retry from a team that already holds the buzz is still answered as replayed from the team state.
- **Replays are quiet.** `gameUser.buzzIn` publishes only for a non-replayed accept.
- **Host actions have no request ID.** They are idempotent by state where it matters: opening an open buzzer, closing a closed one and re-selecting the current mode are no-ops, and a verdict on an entry that is no longer answering is refused. A ranked reset rejects a repeated or stale window. Ordinary `resetBuzzer`, `undo` and `redo` do not: a duplicated request does it again. The panel disables its buttons while a request is pending.
- **Rate limiting.** There is none for buzzing. The Redis-backed limits cover joining and chat, and [operations](../operations.md) states they never apply to buzzing or scoring. Overload shows up as `busy` instead (below).

## Undo and redo history

### What is snapshotted

`takeSnapshot` records everything a host action can change:

```ts
type BuzzerSnapshot = {
  listening: boolean;
  window: number;
  mode: BuzzerMode;
  teams: Record<gameTeamId, BuzzerState>;
  queue: Record<entryId, BuzzQueueStatus>; // entries of the current window only
};
```

Each history entry is `{ label, at, snapshot }`, where the snapshot is the state **before** the action. `BuzzerHistory.past` and `.future` are arrays whose **last** element is the top of the stack (the opposite of the score history, where `future[0]` is next, see [scores-and-scoreboard](scores-and-scoreboard.md#undo-and-redo-pointers)).

### How the stacks move

- A recorded host action pushes onto `past` and **empties `future`**.
- An accepted buzz (first or queue) **empties `future`** with `clearRedo`, because redo would overwrite it. It does not push anything onto `past`.
- Undo pops the top of `past`, snapshots the current state, applies the popped snapshot, and pushes the entry (now holding the snapshot of the state it replaced) onto `future`. Redo is symmetric.
- `writeHistory` trims both stacks to the last `BUZZER_HISTORY_LIMIT` = 50 entries each, oldest dropped first.
- `nothingToUndoBuzzer` and `nothingToRedoBuzzer` (`PRECONDITION_FAILED`) are returned for an empty stack.

### What undo does not roll back

`applySnapshot` restores the game fields, every snapshotted team's state, and the status of every snapshotted queue entry. Teams created since go back to `available`. Rows that did not exist at snapshot time are left alone, so **a player's buzz made after the undone action is kept** (queue entries keep their status; `BuzzClaim` rows are never touched). In queue mode `normalizeQueue` then repairs what the mix can break:

- entries for deleted teams (and removed players in individual games) become `skipped`;
- a team with two active entries keeps its earliest and the other becomes `skipped`;
- only the earliest `answering` entry stays; any others go back to `waiting`;
- if nobody is answering and no entry is `correct`, the first `waiting` entry becomes `answering`;
- exactly one team is `selected`: the answerer, otherwise the team that got it right.

Scores are separate, and `buzzerWindowHigh` is never lowered.

```mermaid
sequenceDiagram
  autonumber
  participant H as Host (BuzzerPanel)
  participant T as gameAdmin.buzzer.undo
  participant S as moveInHistory
  participant D as PostgreSQL
  participant B as Change bus
  H->>T: "undo"
  T->>T: "staffProcedure(runGame): owner or co-host"
  T->>S: "undoBuzzer(gameId)"
  S->>D: "BEGIN, lock the Game row"
  S->>D: "read BuzzerHistory, take top of past"
  alt "past is empty"
    S-->>T: "nothingToUndoBuzzer"
  else "an entry exists"
    S->>D: "takeSnapshot of the current state"
    S->>D: "applySnapshot: game, teams, queue statuses"
    S->>D: "queue mode: normalizeQueue"
    S->>D: "write past without top, future plus entry holding the replaced snapshot (each capped at 50)"
    S->>D: "COMMIT"
    S-->>T: "changed: true"
    T->>B: "emitUpdatedGameState"
  end
  T-->>H: "ok, history query refetched"
```

## What is emitted live

- After a host action that `changed`, and after a non-replayed buzz, the router calls `emitUpdatedGameState`. That sends a data-free "game changed" message on the change bus (Redis pub/sub when configured, in-process otherwise). Each server process's `GameFeed` coalesces the messages, reloads the public and private game state from PostgreSQL once, and hands the newest snapshot to every subscriber ([live-updates](live-updates.md)).
- What clients see is the state, not the event: `game.isBuzzerListening`, `game.buzzerMode`, each team's `buzzerState` and the queue. The public state shows the queue as `position`, team and `status` only. The private state adds `buzzWinner` (with the player) and the queue entries with IDs and players ([scores-and-scoreboard](scores-and-scoreboard.md#audience-projection) lists the public projection).
- A separate `gameGeneral.whoBuzzedIn` subscription still exists for tabs opened before claims existed. Current pages read `buzzWinner` from the game state.
- Publish failures after a commit are logged, never reported as a failed buzz or action.

## Load-scaling behavior

From the comments in `buzzerService.ts` and [load-scaling](../load-scaling.md):

- All writes in one game serialize on the game lock by design; that is what makes first-buzz exact.
- **Coalesced claims:** one first-buzz claim per game per process, others wait without a connection.
- **Lock-free answers:** `settledOutcome` answers retries and clear losers from committed reads, so they never queue for the lock (tested with the lock held by another transaction).
- **Short locked section:** the guarded `UPDATE` is the first statement (`lockFirst: false`), so the transaction holds the lock only for the claim.
- **`FOR NO KEY UPDATE`:** `withGameLock` uses this mode so inserting claims, whose foreign key takes a key-share lock on the game, never waits behind other game writers.
- **Bounded waits:** pool wait 5 s, lock wait 5 s, transaction 10 s; beyond that the request fails as `busy` (`CONFLICT`, "The game is busy with another change. Please try again.") and nothing was saved.
- Queue mode always takes the full lock, a few milliseconds per buzz, because it must number buzzes in order.
- The client keeps the Buzz button enabled while the live stream is reconnecting, so stale state never blocks a real buzz.

## Client side

During live Ranked Answers, **Play** uses the board's controls instead of mounting the basic buzzer and its competing shortcuts. A real buzz selects the floor team. Closing stops new claims without discarding the holder; technical reset discards the buzz without judging it. The desk sends its observed window for open, close and reset, checked under the game lock. A stale action cannot operate on a newer window. Older basic clients may still open and close without a window.

- **`BuzzerPanel`** (host desk, Play tab): open or close, next question, mode select (disabled while open or finished), queue list with Correct, Wrong, Skip and Remove, `AwardPoints` (calls `addScore`), undo and redo buttons that name the action they reverse, and the last 10 actions. Hotkeys come from [useHotkeys](../../src/utils/useHotkeys.ts): O open or close, N next question, and in queue mode C, W, S for the answering entry. They are ignored while typing, with a modifier, in a dialog or on key repeat. Single-key shortcuts are off until the host ticks them on in `HotkeyHint`, per browser (`localStorage`, for WCAG 2.1.4).
- **`GameBuzzerTab`** (player): one Buzz button that calls `gameUser.buzzIn` with `newRequestId()`. Its label comes from `buzzerStatus` and `noBuzzerTurn` in `buzzerStatus.ts`, which also covers turn-based mode boards that do not use the buzzer.
- **`GameWhoBuzzedIn`**: shows the winner (first mode) or the queue panel, calling out the viewer's own team. Its `BuzzedInNotice` (avatar and "X buzzed in.") and `buzzerName` are also used by the Ranked Answers turn card on the host desk, so the host sees the same notice as players.
- **`GameSoundEffects`**: a chime when a team goes `available` to `selected`. Basic play sounds a miss on `selected` to `rejected`; ranked races sound a miss only when that team's strike count increases on the same board. Yielding the floor after a find or pass is not a wrong answer. The audience display keeps sound off until "Turn on sound" is pressed.
- The player page composes these in [user/page.tsx](../../src/app/game/[gameId]/user/page.tsx). `UserGameView` is the host dashboard's "my games" table, not part of buzzing.

## Rules and invariants

- At most one `BuzzClaim` per game and window, enforced by the database.
- At most one `selected` team in first mode.
- A closed buzzer accepts no new buzz; a finished game accepts none and cannot start one (`gameFinished`).
- A window number is never reused ([Windows](#windows-buzzerwindow-and-buzzerwindowhigh)).
- A team in queue mode has at most one `waiting` or `answering` entry per window.
- Mode can change only while the buzzer is closed.
- Every host action and buzz runs inside the game lock; no state is changed outside a transaction.
- A buzz is never lost to an undo; redo is lost to a buzz.
- Finishing a game closes the buzzer; reopening it leaves the buzzer closed.
- Only a player's own credential can buzz (`protectedGameUserProcedure`); a staff session alone cannot. Chat mutes never affect buzzing, and the buzz path has no mute check.

## Errors and edge cases

| Situation | Result (tRPC code) |
| --- | --- |
| Buzzer closed, or the window was just taken | `notListening` (`CONFLICT`, "Game is not listening for buzzers") |
| Team was rejected this question | `teamRejected` (`CONFLICT`, "Game team has already buzzed in.") |
| Ranked board excludes the team, or another team now holds the floor | `rankedTeamIneligible` or `rankedFloorChanged` (`CONFLICT`) |
| Ranked board has no eligible players; technical action would override its floor | `noRankedBuzzers` or `rankedBoardControlsBuzzer` (`PRECONDITION_FAILED`) |
| A speaker supplied on a ranked judgment is absent, removed, or on another team | `rankedSpeakerNotOnTeam` (`BAD_REQUEST`); no points, receipt or window change |
| Player has no team | `notOnTeam` (`BAD_REQUEST`) |
| Unknown player for this game | `participantNotFound` (`UNAUTHORIZED`) |
| Captains-only and not the captain | `captainOnly` (`FORBIDDEN`) |
| Game finished | `gameFinished` (`PRECONDITION_FAILED`) |
| Request ID used by another player | `requestIdReused` (`CONFLICT`) |
| Verdict on an unknown or old-window entry | `queueEntryNotFound` (`NOT_FOUND`) |
| Verdict on an entry that is not answering | `queueEntryNotActive` (`CONFLICT`) |
| Mode change while open | `buzzerOpenModeChange` (`CONFLICT`) |
| Empty undo or redo | `nothingToUndoBuzzer`, `nothingToRedoBuzzer` (`PRECONDITION_FAILED`) |
| Lock or pool wait too long | `busy` (`CONFLICT`); nothing saved |

Edge cases worth knowing:

- A teammate of the first-buzz winner who buzzes afterwards gets `accepted: true, replayed: true` (their team holds the buzz) rather than an error.
- Undoing "Open buzzer" restores the old window number; the claim for the undone window stays in `BuzzClaim` but is no longer current.
- A retry of a winning request that races the original can hit a unique index (same window or same request ID). The violation is caught and the answer comes from committed state.
- Opening the buzzer in the lobby starts the game.
- Messages are mapped in [errors.ts](../../src/server/api/errors.ts), with Help links from the same file.

## Changing this subsystem

- When changing race eligibility or which ranked actions end a possession, check both phone mutation paths, technical host controls, inline speaker validation, and board undo against `rankedBuzzer.test.ts`. Never split the board judgment from its window change.
- Anything that changes who wins, or adds a state to `GameTeam.buzzerState` or `BuzzQueueStatus`, must change `takeSnapshot`, `applySnapshot` and `normalizeQueue` together, and the `BuzzClaim` and `BuzzQueueEntry` uniqueness must still hold. Re-run `buzzer.test.ts`, `buzzerQueue.test.ts` and the fuzz test.
- New host action: wrap it in `hostAction`, return a label, return `null` for a no-op, add a `gameAdmin` procedure with `gameControl`, and add a button, a hotkey if needed and a history test.
- New direct writer of buzzer state (like `releaseTeamsFromQueue`): take the game lock, decide whether it is undoable, and call `normalizeQueue` in queue mode.
- Raising the history depth changes JSON size per game; update `BUZZER_HISTORY_LIMIT`, the integration test that expects 50, and the Help article ([buzzing.md](../../src/help/articles/buzzing.md)).
- New error: add the `kind` to the service types, a case and Help link in [errors.ts](../../src/server/api/errors.ts), and the player or host message.
- Schema changes need a migration, [database.md](../database.md), and updated load scripts ([scripts/load/run.ts](../../scripts/load/run.ts)).
- Update the gameplay page [buzzer-queue-and-history](../game-flow/buzzer-queue-and-history.md), [load-scaling](../load-scaling.md) if the locking changes, and [live-updates](live-updates.md) if the emitted state changes.
