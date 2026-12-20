# Game transactions

How every change to a game is serialized, made safe to retry and announced: the per-game row lock (`withGameLock`), the `GameOperation` receipts that make requests idempotent, the optimistic-concurrency counters that refuse stale screens, and the rule that live updates are published only after commit.

## At a glance

| | |
| --- | --- |
| **Code** | [src/server/db/](../../src/server/db/) ([index.ts](../../src/server/db/index.ts), [adapter.ts](../../src/server/db/adapter.ts), [gameTransaction.ts](../../src/server/db/gameTransaction.ts), [common.ts](../../src/server/db/common.ts)). Receipts and version checks live in the services that use the lock: [scoreService.ts](../../src/server/scores/scoreService.ts), [gameKit.ts](../../src/server/modes/gameKit.ts), [rosterService.ts](../../src/server/roster/rosterService.ts), [buzzerService.ts](../../src/server/buzzer/buzzerService.ts), [chatService.ts](../../src/server/chat/chatService.ts), [gameService.ts](../../src/server/games/gameService.ts) |
| **Data** | [`GameOperation`](../database.md#gameoperation), [`ScoreEffect`](../database.md#scoreeffect), [`Game`](../database.md#game) (the locked row), plus the version columns on [`GameUser`](../database.md#gameuser), [`GameTeam`](../database.md#gameteam), [`GameMode`](../database.md#gamemode), [`TeamAnswer`](../database.md#teamanswer) and [`ChatChannel`](../database.md#chatchannel) |
| **Tests** | [gameTransaction.test.ts](../../tests/integration/gameTransaction.test.ts), [transactionConnections.test.ts](../../tests/integration/transactionConnections.test.ts), [adapter.test.ts](../../tests/unit/server/db/adapter.test.ts), [scoreEffects.test.ts](../../tests/integration/scoreEffects.test.ts), [scoreboard.test.ts](../../tests/integration/scoreboard.test.ts), [buzzer.test.ts](../../tests/integration/buzzer.test.ts), [buzzerQueue.test.ts](../../tests/integration/buzzerQueue.test.ts), [teamRandomization.test.ts](../../tests/integration/teamRandomization.test.ts), [gameKit.test.ts](../../tests/integration/gameKit.test.ts), [rankedAnswers.test.ts](../../tests/integration/rankedAnswers.test.ts), [sequentialQuiz.test.ts](../../tests/integration/sequentialQuiz.test.ts), [chat.test.ts](../../tests/integration/chat.test.ts), [lifecycle.test.ts](../../tests/integration/lifecycle.test.ts), [staff.test.ts](../../tests/integration/staff.test.ts) |
| **Related docs** | [api-layer.md](./api-layer.md), [scores-and-scoreboard.md](./scores-and-scoreboard.md), [buzzer.md](./buzzer.md), [chat.md](./chat.md), [game-kit.md](./game-kit.md), [roster-and-teams.md](./roster-and-teams.md), [game-lifecycle.md](./game-lifecycle.md), [live-updates.md](./live-updates.md), [load scaling](../load-scaling.md), [testing](../testing.md) |

## Overview

PostgreSQL is the only source of truth for a game. Several people write to one game at once (a co-host and a moderator, forty players buzzing, a retried request after a bad connection), so every write that reads shared state before changing it follows one pattern:

1. Enter `withGameLock(gameId, work)`: one database transaction that takes a row lock on the game.
2. Inside it, look for a receipt for this request, check any version the client sent, then validate and write.
3. Commit. The lock is released.
4. Only then, in the router, publish "game changed" ([live-updates.md](./live-updates.md)).

Three separate mechanisms cooperate and are easy to confuse:

| Mechanism | Answers the question | Where |
| --- | --- | --- |
| The game row lock | "Who goes first?" Writers to one game run one at a time | `withGameLock` |
| Receipts and request keys | "Did I already do this exact request?" A retry changes nothing twice | `GameOperation` and per-feature unique keys |
| Version counters | "Is this screen still current?" A stale edit is refused, not merged | `expectedStep`, `draftRevision`, `nameVersion`, `baseRevision` |

It deliberately does not retry. A lock that cannot be had in time becomes a `busy` result and the client retries with the same request ID. Nothing in this layer merges conflicting edits.

## Architecture

```mermaid
flowchart TD
  Router["tRPC router"] -->|"calls one service"| Svc["Service function"]
  Svc -->|"write path"| Lock["withGameLock"]
  Svc -.->|"unlocked paths"| Plain["db.$transaction or single statement"]
  Lock --> Tx["Transaction: set_config lock_timeout, FOR NO KEY UPDATE on Game"]
  Tx --> Work["work(tx): receipt check, version check, writes"]
  Work -->|"returns ok or err"| Commit["COMMIT"]
  Work -->|"throws"| Rollback["ROLLBACK, error propagates"]
  Tx -->|"lock timeout, deadlock, no connection"| Busy["err busy"]
  Tx -->|"no such game"| NotFound["err gameNotFound"]
  Chat["lockChatGate: advisory lock on chat:gameId"] -.->|"inside the same tx"| Work
  Commit --> Back["Result back to the router"]
  Back --> Emit["emitUpdatedGameState"]
```

`src/server/db/` contains four small modules:

- [index.ts](../../src/server/db/index.ts) creates the one Prisma client (`db`) from the generated client in `src/generated/prisma` ([database.md](../database.md#how-the-code-reaches-the-database)). It logs `query`, `error` and `warn` in development and only `error` otherwise, and is stored on `globalThis.prisma` outside production so hot reloads reuse it, and with it the one connection pool. It connects with `pgAdapter(DATABASE_URL)`.
- [adapter.ts](../../src/server/db/adapter.ts) builds that driver adapter. Prisma 7 sends its SQL through the `pg` driver's pool inside the server process, so this module keeps Prisma 6's pool behaviour and URL parameters (below).
- [gameTransaction.ts](../../src/server/db/gameTransaction.ts) has `withGameLock`, `isBusyError`, `lockChatGate`, `GameTx` and `GameTransactionError`.
- [common.ts](../../src/server/db/common.ts) is the read side of live updates: `getPublicGameState`, `getPrivateGameState`, `answerProgress` and `GameNotFoundError`. These are plain unlocked reads used by the live feeds and the `currentGameState` queries; they never write.

### The connection pool

`pgAdapterConfig` reads the `DATABASE_URL`, removes the parameters `pg` does not understand and sets the pool:

| Setting | Default | `DATABASE_URL` parameter |
| --- | --- | --- |
| Pool size | Physical CPU cores × 2 + 1, counted as Prisma 6 counted them (`physicalCores` reads `/proc/cpuinfo`), so each host gets the pool it had before: 5 on a 4-vCPU Codespace with 2 cores, 3 where one core is visible | `connection_limit` ([load scaling](../load-scaling.md) measured that a larger pool made contention worse) |
| Wait for a pooled connection | 10 s, then pg's error `timeout exceeded when trying to connect`. The same limit applies to opening a new connection (Prisma 6 had a separate 5 s) | `pool_timeout` in seconds; `0` waits forever |
| Idle connections | Closed after 300 s, so the pool survives the quiet time between buzzer windows | |
| Schema | `public` | `schema` |
| Prepared statements | Each statement with parameters is named after its SQL (`statementName`), so PostgreSQL parses and plans it once per connection | `pgbouncer=true` turns this off, for a pooler in transaction mode |
| TLS | `sslmode=prefer`, `require` and `verify-ca` are passed as `verify-full`, which is what `pg` does with them anyway, without its warning on every start | `sslmode` |

An invalid `connection_limit` or `pool_timeout` makes `pgAdapter` throw an error naming the parameter when `db` is first imported, so no query runs with a pool nobody asked for.

Every pooled connection is a `SerialClient`, which runs one query at a time. Inside an interactive transaction Prisma 7 sometimes sends a query while the transaction's connection is still busy with another: the relations of an `include`, a `findUnique` beside other `tx` calls in one `Promise.all` (several services do this), and the `ROLLBACK` of a transaction that timed out ([prisma/orm#31409](https://github.com/prisma/orm/issues/31409)). `pg` 8 queues such a query itself but warns that `pg` 9 will refuse it; `SerialClient` queues it first, in the same order, so results are unchanged and nothing is logged. [transactionConnections.test.ts](../../tests/integration/transactionConnections.test.ts) checks that no connection ever has two queries in flight.

## `withGameLock`

```ts
withGameLock(gameId, work, { client, maxWait, timeout, lockTimeoutMs, lockFirst })
  : Promise<Result<T, GameTransactionError>>
```

| Aspect | Behaviour |
| --- | --- |
| What is locked | The single `Game` row for `gameId`, with `SELECT id FROM "Game" WHERE id = $1 FOR NO KEY UPDATE`, as the first statement after setting the lock timeout |
| Scope | Per game. Requests for different games never wait for each other. Reads (`getPublicGameState` and friends) never take it |
| Why `NO KEY UPDATE` | Inserts into tables that reference `Game` (chat messages, buzz claims, score effects) take a key-share lock on the game row for their foreign-key check. `FOR NO KEY UPDATE` does not conflict with that, so those inserts do not queue behind a writer, while two `FOR NO KEY UPDATE` writers (and a delete of the game) still exclude each other |
| Isolation level | Prisma's default for PostgreSQL: **read committed**. No `isolationLevel` is passed. Correctness comes from the lock plus re-reading inside it, not from serializable isolation |
| Timeouts | `maxWait` 5000 ms (waiting for a pooled connection), `timeout` 10000 ms (whole transaction), `lockTimeoutMs` 5000 ms (PostgreSQL `lock_timeout`, set with `set_config('lock_timeout', ..., true)` so it is local to this transaction and also covers later lock waits inside `work`, such as the chat gate) |
| Retries | None. Contention is reported, not hidden |
| Missing game | The lock query returns no row: `work` is not run and the result is `err({kind: "gameNotFound"})` |
| Busy | `err({kind: "busy", gameId, cause})` when `isBusyError` is true. It is logged as a warning |
| Anything else | Rethrown; the transaction rolls back |

`isBusyError` is true for PostgreSQL codes `40001` (serialization failure), `40P01` (deadlock) and `55P03` (lock timeout), read from the Prisma error's `meta.code` or the message, for Prisma `P2034` (treated as `40001`), and for Prisma `P2028` (a transaction that could not start within `maxWait`, usually an exhausted pool). All of these mean nothing was saved.

A transaction's `maxWait` must stay below the pool's wait (10 s). Then a transaction that can't get a connection fails first with `P2028`, which is busy, rather than with the pool's own `timeout exceeded when trying to connect`, which isn't. Every transaction in the app uses Prisma's default `maxWait` of 2 s, or 5 s in `withGameLock`. A single query outside a transaction that waits out the pool gets the pool's error and becomes an internal error, as Prisma 6's `P2024` did.

`lockFirst: false` skips the lock statement for a caller whose first statement takes the row lock itself. The only user is first-buzz (`claimFirstBuzz`), which starts with a conditional `UPDATE "Game" SET "isBuzzerListening" = false WHERE ... AND "isBuzzerListening" ... RETURNING`. The first buzz closes the window and holds the lock for a few milliseconds; each concurrent buzz waits on that row, re-evaluates the `WHERE` after the first commits, matches nothing and answers straight away. Within one process, `claimsInFlight` additionally lets only one claim per game open a transaction, so a room full of waiting buzzes does not hold the connection pool (see [buzzer.md](./buzzer.md)).

### Two ways out of `work`

| `work` does | Result |
| --- | --- |
| Returns a value, including a neverthrow `err(...)` | The transaction **commits**. The outer `Result` is `ok(value)`, where `value` may itself be a domain `err` |
| Throws | The transaction **rolls back** and the exception propagates (a domain error thrown inside is not turned into `busy`) |

So a domain `err` does not undo writes made before it. Services therefore validate before they write and return domain errors first; where they must undo a write they throw. The only deliberate case is the first-buzz claim: it has already closed the window when it discovers that the team is not allowed to buzz, so it throws `BuzzRejected` to roll the update back and converts it to an `err` outside the transaction.

Services unwrap the double result with a local `flatten()` (`Result<Result<T, E>, GameTransactionError>` to `Result<T, E | GameTransactionError>`), so routers see one `Result` whose error union already contains `busy` and `gameNotFound` ([api-layer.md](./api-layer.md#error-model) maps both).

### The chat gate

Chat has a second lock so message traffic does not queue behind game writes. `lockChatGate(tx, gameId, "shared" | "exclusive")` takes a transaction-scoped PostgreSQL advisory lock keyed on `hashtextextended('chat:<gameId>', 0)`:

- A send takes it **shared**. Sends do not block each other, and do not touch the game row, so buzzes and scores never wait for chat. Because `sendMessage` does not use `withGameLock`, it runs in a plain `db.$transaction` and maps `isBusyError` to `chatBusy`.
- Anything that decides whether a send is allowed takes it **exclusive**, inside `withGameLock`: `muteActor`, `setChannelPolicy`, `setChatEnabled`, `setChatUsage`, projection changes and `finishGame` (chat closes for players at the same moment). No send can interleave with them.

## Services that take the lock

Every function below runs its writes inside `withGameLock` for the game it changes.

| Service | Functions |
| --- | --- |
| [scoreService](../../src/server/scores/scoreService.ts) | `runScoreCommand` (add, set, undo, redo). `scoreCommandInTx` is the same body for callers already holding the lock |
| [rosterService](../../src/server/roster/rosterService.ts) | `randomizeTeams`, `addTeam`, `setTeamSwitching`, `renamePlayer`, `renameTeam`, `movePlayer`, `removePlayer` |
| [captains](../../src/server/roster/captains.ts) | `setCaptain`, `setCaptainsOnly` (`repairCaptains(tx)` runs inside other transactions) |
| [gameKit](../../src/server/modes/gameKit.ts) | `saveModeDraft`, `startModeSession`, `actInModeSession`, `undoInModeSession`, `handOffToBasic`, `discardModeDraft` |
| [sequentialQuizService](../../src/server/modes/sequentialQuizService.ts) | `submitTeamAnswer` |
| [identityService](../../src/server/identity/identityService.ts) | `linkPlayerToAccount`, `createRecoveryLink`, `redeemRecovery` |
| [buzzerService](../../src/server/buzzer/buzzerService.ts) | `hostAction` (open, pause, reset, set mode, judge), `moveInHistory` (undo, redo), `claimFirstBuzz` (`lockFirst: false`), `queueBuzzIn`. `releaseTeamsFromQueue(tx)` runs in the caller's transaction |
| [chatService](../../src/server/chat/chatService.ts) | `removeMessage`, `muteActor`, `unmuteActor`, `setChannelPolicy`, `pinMessage`, `clearHistory`, `setChatEnabled`, `setChatUsage`, `setChatProjection`, `setChatProjectionNames` |
| [gameService](../../src/server/games/gameService.ts) | `joinGame` (next player index and team balance), `finishGame`, `reopenGame`, `setJoiningOpen`, `setTeamAssignment`, `deleteGame` |
| [staffService](../../src/server/staff/staffService.ts) | `acceptStaffInvite`, `setStaffRole`, `removeStaff` |
| [gameAdmin router](../../src/server/api/routers/gameAdmin.ts) | `removeTeam` (inline `withGameLock` plus `releaseTeamsFromQueue`) |

Writes that deliberately do **not** take it:

| Write | Why it is safe, or the caveat |
| --- | --- |
| `createGame`, `duplicateGame` | Plain `db.$transaction`; the game does not exist yet. Retries are deduplicated by `Game.creationRequestId` (see below) |
| `chat.sendMessage` | Own advisory gate; message order uses a per-channel sequence and the `(gameId, actorKey, requestId)` key |
| `createStaffInvite`, `revokeInvite` | Single-row inserts and `updateMany`; invite redemption itself locks (`acceptStaffInvite`) |
| `cleanupChat`, scheduled `ops` scripts | Maintenance outside request paths ([operations](../operations.md)) |

## Idempotency

A client chooses a request ID per intended change and resends the same ID on a retry. What "the same" means differs per feature.

### The `GameOperation` receipt

`GameOperation` is a per-game ledger of changes that were applied. Its columns are `gameId`, `requestId` (at most 64 characters), `action`, `actorUserId`, `payloadHash` (SHA-256 of the canonical payload), a small `result` JSON and `createdAt`. `@@unique([gameId, requestId])` is the idempotency key: a request ID is unique **per game**, so two games can use the same ID independently. Receipts are removed with the game (`onDelete: Cascade`); the actor link is `SetNull` if the user account is deleted.

The receipt is written **in the same transaction** as the change it describes. A change and its receipt therefore commit together or not at all, and because writers to a game are serialized by the lock, a second identical request always finds the first one's receipt.

```mermaid
flowchart TD
  A["Request arrives with requestId"] --> B["Inside the lock: find receipt by gameId and requestId"]
  B -->|"none"| N["Validate, write, create receipt, commit"]
  B -->|"found"| C{"Same action, same actor, same payload hash?"}
  C -->|"yes"| R["Return the stored result, replayed true, no writes"]
  C -->|"no"| X["err requestIdReused, CONFLICT"]
```

| Case | Score commands and `randomizeTeams` |
| --- | --- |
| Same payload, same actor | Replay. Scores return `{operationId, replayed: true, scoreboardStateId, effects}` from the stored `result`; `randomizeTeams` returns `{changed: false}` and the router does not publish |
| Same request ID, different payload | `requestIdReused` (`CONFLICT` "This request ID was already used for a different change.") |
| Same request ID, different actor | `requestIdReused`. A receipt is bound to the account that made it, so a co-host cannot replay the owner's request |
| Same request ID, different game | Independent. The key includes `gameId` |
| Concurrent identical requests | All queue on the lock; the first writes, the rest find its receipt. Eight simultaneous `addScore` calls with one ID apply exactly once |

The payload hash is a SHA-256 of the key-sorted JSON of the command (`payloadHash` in `scoreService`), or of `{lockTeams}` for `randomizeTeams`. The action is `score.add`, `score.set`, `score.undo`, `score.redo` or `roster.randomizeTeams`.

### Other receipt users

| User | What it stores | Retry behaviour |
| --- | --- | --- |
| Mode `act` ([gameKit.ts](../../src/server/modes/gameKit.ts)) | `<kind>.<action type>`, the actor, a hash of the action, and `{step, scores}` | A receipt with the same request ID, action, actor and hash returns `{step, replayed: true}`, checked **before** the step check. A different action, actor or hash is `requestIdReused`, as for scores. Points awarded by the action use a nested score receipt with ID `<requestId>-score` |
| Mode `undo` | No receipt of its own; the nested `<requestId>-score` receipt if points are reversed | A retried undo normally finds the step moved on and returns `stepConflict`, not a replay |
| `handOffToBasic` | `mode.handoff` with a random `handoff-<uuid>` request ID | Audit only; a repeated call finds no running mode and does nothing |
| Chat moderation | `chat.*` actions with request IDs `mod-<uuid>` and the details (target, channel, reason) in `result` | Audit log, not a retry key. The scheduled cleanup strips `reason` after 30 days |

Receipts also serve other readers: `deleteGame` counts them to decide whether a lobby is unused, and the stale-game cleanup ([staleGames.ts](../../scripts/ops/staleGames.ts)) treats a game with recent receipts as active.

### Idempotency that does not use `GameOperation`

| Feature | Key | Same request | Different request |
| --- | --- | --- | --- |
| Chat send | `ChatMessage` unique `(gameId, actorKey, requestId)` plus `bodyHash` | The same message, `replayed: true`; a redacted message returns its tombstone | `requestIdReused` for a different channel or text. A concurrent retry that loses the insert race hits the unique violation and replays |
| First buzz | `BuzzClaim` unique `(gameId, requestId)` and `(gameId, window)` | `{accepted: true, replayed: true}` for the same player | `requestIdReused` for a different player |
| Queue buzz | `BuzzQueueEntry` unique `(gameId, requestId)`, `(gameId, window, position)` | replay for the same player | `requestIdReused` |
| Create or duplicate a game | `Game` unique `(createdById, creationRequestId)` | The existing game. Looked up before the transaction and again after a unique violation; up to 5 attempts, which also absorb join-code collisions | A request ID belongs to one host, so other hosts never see it |

### `ScoreEffect`

Each score operation that changes a team's total also writes `ScoreEffect` rows linked to its `GameOperation` by `operationId` (cascade): the actual `delta`, `scoreBefore` and `scoreAfter` per scoring unit, and the `scoreboardStateId` that resulted. `@@unique([operationId, gameTeamId])` keeps one effect per team per operation. The team id is deliberately not a foreign key, so the evidence survives deleting the team. Effects are written by `scoreEffect.createMany` after the receipt, only if there is something to record. They are evidence for audits and tests; totals always come from the scoreboard's current state, never from summing effects ([scores-and-scoreboard.md](./scores-and-scoreboard.md)). A command that changes nothing still gets a receipt (so its retry is recognised) but adds no undo step and no effects.

## Optimistic concurrency

Locking decides the order of writes; it cannot tell a writer that its screen is out of date. These counters do, and each is checked inside the lock so the check and the write are atomic. A failed check is a domain error, never a silent overwrite.

| Field | Model | Checked by | Sent by | On mismatch |
| --- | --- | --- | --- | --- |
| `GameMode.step` | [`GameMode`](../database.md#gamemode) | `actInModeSession` (skipped for actions a mode marks `ignoresStep`, so two hosts can mark different answers at once) and `undoInModeSession`; incremented on every act and undo | Mode `act` and `undo` as `expectedStep` | `stepConflict` (`CONFLICT`) with the current step |
| `GameMode.draftRevision` | `GameMode` | `saveModeDraft`; 0 means "no draft yet", the first save sets 1 | Mode `saveDraft` as `expectedRevision` | `draftConflict` with the current revision |
| `GameUser.nameVersion` | [`GameUser`](../database.md#gameuser) | `renamePlayer` when `expectedNameVersion` is given; incremented on a name change | `gameUser.changeName`, `gameAdmin.roster.renamePlayer` | `nameChanged` |
| `GameTeam.nameVersion` | [`GameTeam`](../database.md#gameteam) | `renameTeam` when `expectedNameVersion` is given; incremented on a rename (and when an individual player's name changes their unit) | `gameUser.changeTeamName`, `gameAdmin.roster.renameTeam` | `nameChanged` |
| `TeamAnswer.revision` | [`TeamAnswer`](../database.md#teamanswer) | `submitTeamAnswer`, comparing `baseRevision` with the stored revision (0 if none) | Quiz `submitAnswer` as `baseRevision` | `answerConflict` with the saved text and who saved it |

Related counters that are not write guards: `ChatChannel.revision` and `modifiedRevision` let a reader ask for "changes since" (see [chat.md](./chat.md)); `Game.buzzerWindow` and `buzzerWindowHigh` number questions so a window is never reused after an undo (see [buzzer.md](./buzzer.md)); the quiz `grade` action carries the previous verdicts it saw (`from`) for `gradeConflict` and `staleQuestion` ([game-kit.md](./game-kit.md)).

## Post-commit side effects

`emitUpdatedGameState({gameId})` tells every instance's live feeds that a game changed. Routers call it after the service has returned, which is after the transaction committed, and never from inside `work`:

- A rolled-back transaction must not announce a change that did not happen, and a viewer woken early could read the old state.
- The notification goes over Redis. A slow or failed publish must never be reported as a failed save, and it must not hold a pooled connection or the game row lock while it waits.
- The message carries no data, only the game id. Feeds reload state from PostgreSQL, so a lost or duplicated message is harmless.

`GameChangeBus.notify` delivers to this process's listeners directly and catches publish errors (logging a warning), so it never throws. If a notification is lost, viewers catch up on the next change or when their stream reconnects; the chat feed and public snapshots with active chat projection also re-check every 5 seconds ([live-updates.md](./live-updates.md)). Whether to emit is the router's call: replays and `changed: false` results usually skip it, `gameControl` publishes only when something changed, `scoreCommand` publishes after every success, and the three mode routers always publish.

## Flows

### A normal commit

```mermaid
sequenceDiagram
  participant R as Router
  participant S as Service
  participant L as withGameLock
  participant DB as PostgreSQL
  participant E as Change bus
  R->>S: addScore(requestId, changes)
  S->>L: withGameLock(gameId, work)
  L->>DB: BEGIN
  L->>DB: set_config lock_timeout 5000ms, local
  L->>DB: SELECT id FROM Game FOR NO KEY UPDATE
  DB-->>L: row locked
  L->>DB: find GameOperation by gameId and requestId, none
  L->>DB: insert ScoreboardState, update Scoreboard
  L->>DB: insert GameOperation, then ScoreEffect rows
  L->>DB: COMMIT, lock released
  L-->>S: ok(ok(result))
  S-->>R: ok(result), replayed false
  R->>E: emitUpdatedGameState(gameId)
```

### An idempotent retry

The first response was lost (or the client double-submitted); the same request ID is sent again.

```mermaid
sequenceDiagram
  participant C as Client
  participant R as Router
  participant L as withGameLock
  participant DB as PostgreSQL
  C->>R: addScore(requestId X, changes A)
  R->>L: first call
  L->>DB: lock, write, receipt X, COMMIT
  R--xC: response lost
  C->>R: addScore(requestId X, changes A)
  R->>L: second call
  L->>DB: lock Game row
  L->>DB: find receipt X
  Note over L,DB: same action, actor and payload hash
  L->>DB: COMMIT, nothing written
  L-->>R: ok(stored result, replayed true)
  R-->>C: same result as the first call
  C->>R: addScore(requestId X, changes B)
  R->>L: third call, different payload
  L-->>R: err requestIdReused
  R-->>C: CONFLICT, request ID already used
```

### A concurrent conflict

Two hosts have the same mode screen open at step 7 and act at the same moment; separately, an overloaded server answers `busy`.

```mermaid
sequenceDiagram
  participant H1 as Host 1
  participant H2 as Host 2
  participant L as withGameLock
  participant DB as PostgreSQL
  H1->>L: act, expectedStep 7, requestId A
  H2->>L: act, expectedStep 7, requestId B
  L->>DB: Host 1 locks the Game row
  Note over L,DB: Host 2 waits on the same row, limit 5 s
  L->>DB: step is 7, apply, step becomes 8, receipt A, COMMIT
  L-->>H1: ok step 8
  L->>DB: Host 2 gets the lock, reads step 8
  L-->>H2: err stepConflict, step 8
  Note over H2: Screen refreshes from the live update and the host decides again
  H2->>L: act, requestId C, waits too long
  L-->>H2: err busy after lock_timeout, nothing saved
  Note over H2: Same request ID may be resent safely
```

## Rules and invariants

- Every write that reads shared game state before changing it runs in `withGameLock` for that game ([gameTransaction.ts](../../src/server/db/gameTransaction.ts)). Chat sends are the one designed exception and use the shared chat gate.
- Inside `work`, check the receipt first, then versions, then rules, then write; return domain errors before any write, or throw to roll back.
- A receipt is written in the same transaction as the change. A request ID is scoped to its game (or, for creation, its host), and a receipt is bound to its action, actor and payload.
- A `GameOperation` row is evidence of an applied change, never a plan; `ScoreEffect` rows are never summed.
- Version checks use the value read inside the lock; the client's copy is only a claim about what it saw.
- A change that must also change scores does it in the same transaction with `scoreCommandInTx` and a derived request ID (`<requestId>-score`), so a mode step and its points commit together.
- `busy` and `chatBusy` mean nothing was saved and the same request ID may be resent.
- Live updates are published after commit, from routers, and never fail the request.

## Errors and edge cases

- **`busy`**: lock wait over 5 s, deadlock, serialization failure, or no pooled connection within 5 s. `CONFLICT` with a Help link ("The game is busy"). Under extreme load ([load scaling](../load-scaling.md)) this is the intended refusal instead of unbounded queues; one room has one lock, so a single huge room has a throughput ceiling that more hardware does not remove.
- **`gameNotFound`**: the game was deleted between the page load and the call; `work` never ran.
- **`requestIdReused`**: a client bug or a collision. IDs must be random per intended change, and reused only for retries of that same change.
- **Retried mode undo** returns `stepConflict`, not a replay, because the first undo already moved the step.
- **Replays do not republish.** A retry that finds a receipt changes nothing, so routers that skip on `replayed`/`changed: false` send no notification; `scoreCommand` still does, which is harmless.
- **A process crash between commit and emit** loses only the notification; the data is saved, and viewers catch up on their next change or reconnect.

## Changing this subsystem

- [groupReads](../../src/server/db/groupReads.ts) shares queued, viewer-independent reads only until dispatch. Never group writes, locks or actor-specific results. With Prisma's `relationJoins` preview, nested relations may use joins by default, including inside transactions. Regenerate the client and run transaction and concurrency tests when changing the generator.

- New write path on a game: run it in `withGameLock`, put the receipt check and version check before the writes, return domain errors before writing, and add a concurrent-retry test beside the existing ones in [tests/integration](../../tests/integration/).
- New retryable operation: choose a receipt (`GameOperation` with a stable `action` and payload hash) or a feature-specific unique key; decide what a different actor or payload means (`requestIdReused`), and document it in the tables above.
- New optimistic version: add the column in `prisma/schema.prisma` and a migration ([database.md](../database.md)), check it inside the lock, add the error to the service type and to `baseError` in [errors.ts](../../src/server/api/errors.ts) ([api-layer.md](./api-layer.md)).
- Changing a timeout or the lock mode: update the table above, [load scaling](../load-scaling.md) if the measured behaviour changes, and `tests/integration/gameTransaction.test.ts`. Keep every `maxWait` below the pool's wait so an exhausted pool still reads as `busy`.
- Changing the pool, the driver adapter or a `DATABASE_URL` parameter ([adapter.ts](../../src/server/db/adapter.ts)): update [the connection pool](#the-connection-pool), its unit tests in [adapter.test.ts](../../tests/unit/server/db/adapter.test.ts), and rerun [transactionConnections.test.ts](../../tests/integration/transactionConnections.test.ts) and a [load run](../operations.md#load-runner) before and after.
- New unlocked write: justify it in the table above, and check it cannot race another writer of the same row.
- New `isBusyError` case or a retry policy: update the `busy` mapping and Help text ([help-system.md](./help-system.md)).
- Emit changes: keep the call in the router after the service returns, never inside `work`.
