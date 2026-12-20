# API layer

The tRPC server every browser and server component talks to: how a request becomes an authenticated context, passes a procedure's authorization, calls a service, and comes back as typed data or a typed, helpful error.

## At a glance

| | |
| --- | --- |
| **Code** | [src/server/api/](../../src/server/api/) ([trpc.ts](../../src/server/api/trpc.ts), [root.ts](../../src/server/api/root.ts), [errors.ts](../../src/server/api/errors.ts), [inertCaller.ts](../../src/server/api/inertCaller.ts), [routers/](../../src/server/api/routers/)), [route.ts](../../src/app/api/trpc/[trpc]/route.ts), [src/trpc/](../../src/trpc/) ([react.tsx](../../src/trpc/react.tsx), [server.ts](../../src/trpc/server.ts), [query-client.ts](../../src/trpc/query-client.ts), [utils.ts](../../src/trpc/utils.ts)), [rateLimit.ts](../../src/server/utils/rateLimit.ts), [events.ts](../../src/server/utils/events.ts), [codeGeneration.ts](../../src/server/utils/codeGeneration.ts), [requestId.ts](../../src/utils/requestId.ts), [logger.ts](../../src/logger.ts) |
| **Data** | Owns no models. Context creation reads [`Game`](../database.md#game), [`GameAdmin`](../database.md#gameadmin), [`GameUser`](../database.md#gameuser) and the NextAuth [`User`](../database.md#user) session; every other read and write goes through a service |
| **Tests** | [inertCaller.test.ts](../../tests/integration/inertCaller.test.ts), [rateLimit.test.ts](../../tests/unit/server/utils/rateLimit.test.ts), [requestId.test.ts](../../tests/unit/utils/requestId.test.ts), [help.test.ts](../../tests/unit/help/help.test.ts) (every `helpHref`, including those in `errors.ts`), the router-level integration suites in [tests/integration](../../tests/integration/) and the caller harness in [tests/support/integration.ts](../../tests/support/integration.ts) |
| **Related docs** | [game-transactions.md](./game-transactions.md), [auth-and-identity.md](./auth-and-identity.md), [staff-and-invites.md](./staff-and-invites.md), [live-updates.md](./live-updates.md), [frontend.md](./frontend.md), [help-system.md](./help-system.md), [chat.md](./chat.md), [game-kit.md](./game-kit.md), [testing](../testing.md), [load scaling](../load-scaling.md) |

## Overview

One tRPC router (`appRouter`) is served at `/api/trpc` by a single Next.js route handler. It is a thin layer: a procedure authorizes the caller, validates input with Zod, calls one service function and translates the result. Game rules, locking and persistence live in the services ([game-transactions.md](./game-transactions.md)); this layer owns:

- **Context**: who is calling (an NextAuth account, a player credential, or nobody) and which game they are talking about, plus a way to set cookies on the response.
- **Procedure builders**: the reusable authorization steps (`protectedGameStaffProcedure`, `staffProcedure("runGame")`, …).
- **The error model**: services return `neverthrow` results; routers throw `toTRPCError(error)`; clients get a code, a message and often a Help link.
- **Cross-cutting limits**: rate limits for joining, recovery links and quiz answers (and, in `rateLimit.ts`, chat), plus request IDs for safe retries.
- **The two clients**: the browser (`src/trpc/react.tsx`) and server components (`src/trpc/server.ts`).

It deliberately does not authenticate (NextAuth and the game credentials are in [auth-and-identity.md](./auth-and-identity.md)), decide staff capabilities (see [staff-and-invites.md](./staff-and-invites.md)), or publish live data itself (it only calls `emitUpdatedGameState`; see [live-updates.md](./live-updates.md)).

## Architecture

```mermaid
flowchart TD
  C["Browser: react.tsx"] -->|"POST /api/trpc, batched, superjson"| R["route.ts: fetchRequestHandler"]
  C -.->|"GET /api/trpc, SSE subscription"| R
  RSC["Server component: server.ts"] -->|"createCaller, no HTTP"| X
  R --> X["createTRPCContext: auth() and gameAuth()"]
  X --> P["Procedure builder middleware"]
  P -->|"UNAUTHORIZED or FORBIDDEN"| E["errorFormatter"]
  P --> Z["Zod input parse"]
  Z -->|"BAD_REQUEST with data.zodError"| E
  Z --> H["Router handler"]
  H --> S["Service function"]
  S --> Res{"Result"}
  Res -->|"err"| T["toTRPCError"]
  T --> E
  Res -->|"ok"| M["emitUpdatedGameState after commit"]
  M --> O["superjson response"]
  E --> O
```

Authorization runs before input parsing because Zod validation is a link in the procedure's middleware chain that comes after the authorization middleware. An unauthorized caller therefore never learns how the input was validated.

## Context

[`createTRPCContext`](../../src/server/api/trpc.ts) runs for every HTTP request and returns `{ headers, resHeaders, cookie, db, session, gameSession }`:

| Field | Source |
| --- | --- |
| `headers` | The request headers (the route copies them; RSC callers copy the incoming page headers and add `x-trpc-source: rsc`) |
| `resHeaders` | The response's headers, passed in by the [route handler](../../src/app/api/trpc/[trpc]/route.ts) from the fetch adapter. A procedure appends `Set-Cookie` here (`setCredentialCookie`). Server-side callers (`gameApi`, tests without one) get a throwaway `Headers`, so what they set is dropped |
| `cookie(name)` | A request cookie's value, from `next/headers` |
| `db` | The shared Prisma client from [src/server/db](../../src/server/db/index.ts) |
| `session` | `auth()` from NextAuth (cached per React render): the signed-in account, or `null` |
| `gameSession` | [`gameAuth`](../../src/server/auth/game.ts): the game being addressed plus who the caller is in it, or `{}` |

`gameAuth` resolves the game id from the first of: an explicit `gameId` argument (used by `gameApi` in server components), the `x-buzz-board-game-id` header, the `buzz-board-game-id` cookie. The player credential comes from the first non-empty of the `x-buzz-board-game-user-token` header, the per-game `HttpOnly` cookie `buzz-board-game-user-token.<gameId>`, then the legacy shared cookie. It returns `{}` when there is no game id or the game does not exist; otherwise the game row plus:

- `gameAdmin`: the `GameAdmin` row for this account and game (a `findUnique` on `userId_gameId`), or `null`.
- `gameUser`: the player whose `tokenHash` matches the hash of the credential (`checkCredential`), or `null` when the credential is unknown, belongs to another game, the player was removed (`removedAt`), or the game was finished longer than the reopen window ago.

Nothing is cached across requests, so a removed helper or player loses access on the very next call (see [staff-and-invites.md](./staff-and-invites.md)).

`initTRPC` is configured with `superjson` as the transformer, an `errorFormatter` (see [Errors](#error-model)) and SSE settings for subscriptions: a ping every 2 s from the server and a client reconnect after 3 s of silence.

## Procedure builders

All builders start from `publicProcedure`, which only adds `timingMiddleware`. In `next dev` the timing middleware also sleeps a random 100-499 ms to expose waterfalls; every call is logged at debug, and calls over 1 s (other than subscriptions, which report their whole life) at info.

| Builder | Who may call | What it adds to `ctx` | Failure |
| --- | --- | --- | --- |
| `publicProcedure` | Anyone | nothing | n/a |
| `protectedUserProcedure` | A signed-in account | `session` narrowed to a non-null user | `UNAUTHORIZED` |
| `protectedGameUserProcedure` | A player whose token matches the addressed game | `gameSession` reduced to a whitelist of game fields plus `gameUser` | `UNAUTHORIZED` "Not a valid game user for this game." |
| `protectedGameStaffProcedure` | Any staff role: the game's creator, or an account with a `GameAdmin` row for this game | `ctx.staffRole` (`owner`, `cohost` or `moderator`), narrowed `session`, `gameSession` with `gameAdmin` | `UNAUTHORIZED` "Not a valid game admin user for this game." |
| `staffProcedure(capability)` | Staff whose role has the capability (`can(role, capability)`) | as `protectedGameStaffProcedure` | `FORBIDDEN` "Your role (X) can't do that." |
| `protectedGameAdminProcedure` | `staffProcedure("runGame")`: owner and co-host | as `staffProcedure` | as `staffProcedure` |
| `protectedGameGeneralProcedure` | A player **or** a staff member of the game | `gameSession` without `gameUser` or `gameAdmin` fields in its type | `UNAUTHORIZED` "Not a valid game member for this game." |

The role is re-derived on every request by `staffRoleFor`, from `createdById` and the `GameAdmin` row (only if that row's `gameId` equals the game), so demotion takes effect immediately. Capabilities are defined in [capabilities.ts](../../src/utils/capabilities.ts):

| Role | Capabilities |
| --- | --- |
| `owner` | `runGame`, `moveRoster`, `moderateNames`, `moderateChat`, `removePlayers`, `recoverGuests`, `manageHelpers`, `deleteGame`, `duplicateGame` |
| `cohost` | the same, except `deleteGame` |
| `moderator` | `moveRoster`, `moderateNames`, `moderateChat`, `removePlayers` |

Two routers define a local builder on top of these:

- [chat.ts](../../src/server/api/routers/chat.ts) `chatProcedure`: `publicProcedure` plus an optional `as: "player" | "staff"` input and a middleware that resolves `ctx.actor` (a player `{gameUserId, gameTeamId}` or staff `{userId, role}`) and `ctx.gameId`. With `as` given, only that identity is used, so a host who also joined as a player never mixes the two. No actor means `UNAUTHORIZED`. `moderatorProcedure` is `staffProcedure("moderateChat")` plus `ctx.staffActor`.
- The three mode routers use `staffProcedure("runGame")` as `hostProcedure`.

## Routers

`appRouter` mounts nine routers: `user`, `public`, `gameUser`, `gameAdmin`, `gameGeneral`, `chat`, `rankedAnswers`, `categoryGrid`, `sequentialQuiz`. "Direct" means the procedure reads or writes through `ctx.db` without a service. "emits" means it calls `emitUpdatedGameState` after the service returns (see [Flows](#flows)).

### `user` and `public` (accounts and joining)

| Procedure | Auth | Service or action |
| --- | --- | --- |
| `user.game.create` | signed-in | `createGame` (optional `requestId`); does not emit |
| `user.game.getAll` | signed-in | direct query of the caller's games |
| `user.deleteGame` | signed-in | `deleteGame` (service checks owner and typed name), emits |
| `user.invite.preview` | public | `previewStaffInvite` |
| `user.invite.accept` | signed-in | `acceptStaffInvite`, emits when something changed |
| `public.joinGame` | public, rate limited | `joinGame` (input `resume?: boolean`); sets the credential cookie, omits the credential from the body when it came from the cookie, emits unless the player resumed |
| `public.linkedPlayers` | public (empty without an account) | `linkedPlayers` |
| `public.resumeLinked` | signed-in, rate limited | `resumeLinkedPlayer` (rotates the credential), sets the cookie |
| `public.recoveryPreview` / `redeemRecovery` | public; redeem is rate limited | `previewRecovery` / `redeemRecovery`, sets the cookie, emits |
| `public.resumePreview` | public | `resumePreview` (`token` optional: falls back to the cookie) |
| `public.currentGameState` | public query | `getPublicGameState` (`NOT_FOUND` on error) |
| `public.gameState` | public subscription | `liveFeeds.publicGameState`, ended when the game is deleted |

### `gameUser` (players) and `gameGeneral` (players and staff)

| Procedure | Auth | Service or action |
| --- | --- | --- |
| `gameUser.ping`, `getSelfInfo`, `getSelfTeamInfo` | player | direct |
| `gameUser.changeName` / `changeTeamName` | player | `renamePlayer` / `renameTeam` |
| `gameUser.handCaptaincy` | player | `setCaptain` |
| `gameUser.changeTeams` | player | `movePlayer` |
| `gameUser.linkAccount` | player and signed-in | `linkPlayerToAccount` |
| `gameUser.buzzIn` | player | `buzzIn` (optional `requestId`); emits unless replayed |
| `gameGeneral.getBasicGameInfo` | player or staff | direct |
| `gameGeneral.currentGameState` | player or staff | `getPrivateGameState` |
| `gameGeneral.gameState` | player or staff, subscription | `liveFeeds.privateGameState`; per update re-checks that the token is still current and the player not removed (or the staff member still staff) |
| `gameGeneral.whoBuzzedIn` | player or staff, subscription | `liveFeeds.whoBuzzedIn` (legacy) |

Most `gameUser` mutations emit when the service reports `changed`.

### `gameAdmin` (staff)

Unless noted the builder is `protectedGameAdminProcedure` (`runGame`).

| Procedure | Auth | Service or action |
| --- | --- | --- |
| `randomizeTeams` | `runGame` | `randomizeTeams` (`requestId` required) |
| `addTeam` | `runGame` | `addTeam` (locked; refuses a finished game and the `maxTeams` limit) |
| `removeTeam` | `runGame` | inline `withGameLock`, `releaseTeamsFromQueue`, reindexes teams |
| `toggleFreezeTeams` | `runGame` | `setTeamSwitching` (locked; reads `Game.settings` inside the lock) |
| `startBuzzer`, `pauseBuzzer`, `resetBuzzer` | `runGame` | `openBuzzer`, `pauseBuzzer`, `resetBuzzer` |
| `buzzer.history` (query), `undo`, `redo`, `judge`, `setMode` | `runGame` | `buzzerHistory`, `undoBuzzer`, `redoBuzzer`, `judgeQueueEntry`, `setBuzzerMode` |
| `addScore`, `setScore` | `runGame` | `runScoreCommand` (`{requestId, changes}` or a legacy bare record) |
| `undoScore`, `redoScore` | `runGame` | `runScoreCommand` (optional `requestId`) |
| `scoreSteps` (query), `setScoreSteps` | `runGame` | `scoreStepsFor`, `setScoreSteps` (locked; reads `Game.settings` inside the lock). Input `{ steps: number[] \| null }` |
| `movePlayerToTeam` | `moveRoster` | `movePlayer` |
| `finishGame`, `reopenGame` | `runGame` | `finishGame`, `reopenGame` |
| `setJoiningOpen`, `setCaptainsOnly`, `setTeamAssignment` | `runGame` | `setJoiningOpen`, `setCaptainsOnly`, `setTeamAssignment` |
| `duplicateGame` | `duplicateGame` | `duplicateGame` (optional `requestId`) |
| `deleteGame` | `deleteGame` | `deleteGame` (owner only) |
| `staff.list` | any staff | `listStaff` |
| `staff.createInvite`, `revokeInvite`, `setRole`, `remove` | `manageHelpers` | `createStaffInvite`, `revokeInvite`, `setStaffRole`, `removeStaff` |
| `roster.list` | any staff | direct |
| `roster.renamePlayer`, `renameTeam` | `moderateNames` | `renamePlayer`, `renameTeam` |
| `roster.setCaptain` | `moveRoster` | `setCaptain` |
| `roster.removePlayer` | `removePlayers` | `removePlayer` |
| `roster.createRecoveryLink` | `recoverGuests` | `createRecoveryLink` |

Helpers at the top of [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts): `gameControl` runs a service, maps the error and publishes only when the result says `changed`; `scoreCommand` supplies `server-<uuid>` as the request ID when a legacy client sends none (so those calls are never deduplicated) and always publishes on success; `publishAfterCommit` wraps the emit in a try/catch that only logs.

### `chat`

| Procedure | Auth | Service or action |
| --- | --- | --- |
| `status`, `channel` (queries) | `chatProcedure` | `chatStatus`, `recentMessages` |
| `live` (subscription) | `chatProcedure` | `liveFeeds.chat` with `projectChatPulse`; re-checks membership and drops identical pulses |
| `send` | `chatProcedure` | `sendMessage` (`requestId` required, chat rate limit); `emitChatChanged` unless replayed |
| `setEnabled` | `runGame` | `setChatEnabled` |
| `setUsage` | `runGame` | `setChatUsage`: `economy`, or `teamChat` / `onDemand` with `enabled`. A change notifies the game topic after commit. |
| `setProjection` | `runGame` | `setChatProjection` sets a fresh Everyone cutoff; the anonymous public game-state loader projects each message's body and sender label only |
| `setProjectionNames` | `runGame` | `setChatProjectionNames` sets (on) or clears (off) the names cutoff; announces with `emitProjectionChanged` and `emitChatChanged` |
| `moderation.recent`, `mutes` | `moderateChat` | `mergedRecent`, `listMutes` |
| `moderation.remove`, `mute`, `unmute`, `setPolicy`, `pin`, `clear` | `moderateChat` | `removeMessage`, `muteActor`, `unmuteActor`, `setChannelPolicy`, `pinMessage`, `clearHistory`; each announces with `emitChatChanged` |

### `rankedAnswers`, `categoryGrid`, `sequentialQuiz` (game modes)

All three share one shape and the `runGame` capability. Each service is a thin wrapper over the shared runner in [gameKit.ts](../../src/server/modes/gameKit.ts); see [game-kit.md](./game-kit.md).

| Procedure | `rankedAnswers` | `categoryGrid` | `sequentialQuiz` | Shared runner |
| --- | --- | --- | --- | --- |
| `hostView` (query) | `hostView` | `gridHostView` | `quizHostView` | plain read |
| `saveDraft` (`expectedRevision`) | `saveDraft` | `saveGridDraft` | `saveQuizDraft` | `saveModeDraft` |
| `discardDraft` | `discardDraft` | `discardGridDraft` | `discardQuizDraft` | `discardModeDraft` |
| `start` | `startMode` | `startGrid` | `startQuiz` | `startModeSession` |
| `act` (`{action, expectedStep, requestId}`) | `actInMode` | `actInGrid` | `actInQuiz` | `actInModeSession` |
| `undo` (`{expectedStep, requestId}`) | `undoInMode` | `undoInGrid` | `undoInQuiz` | `undoInModeSession` |
| `end` ("use basic controls") | `endMode` | `endGrid` | `endQuiz` | `handOffToBasic` |

Their `control()` helper always emits after a successful call, even for a no-op. `sequentialQuiz` adds `responses` (host query), `myAnswer` and `submitAnswer` (player; takes the `teamAnswer` rate limit, then `submitTeamAnswer` with `baseRevision`).

In fair buzzer rotation, `rankedAnswers.act` accepts `assignFloor` with the replacement `team`, `expectedWindow` and `expectedHolder` (team ID or `null` for an unclaimed floor). A changed window or intervening claim prevents the correction; the replacement must still be eligible this cycle. This uses the existing `runGame` role and action receipt, not a second buzzer or score request.

## Error model

Services never throw for expected failures. They return `Result<T, E>` (neverthrow) where `E` is a tagged union with a `kind`. `ServiceError` in [errors.ts](../../src/server/api/errors.ts) is the union of every service's error type, including the transaction errors `gameNotFound` and `busy`.

The routers (not the services) convert:

```ts
const result = await runScoreCommand({ ... });
if (result.isErr()) throw toTRPCError(result.error);
```

neverthrow is not used inside routers, procedures or middleware: they throw. `toTRPCError`:

1. `baseError` is an exhaustive `switch` on `error.kind` returning a `TRPCError` with a code and a message a player or host can act on. Adding a kind to a service type without a case fails type checking.
2. If `ERROR_HELP[kind]` exists (41 kinds today), it returns a `HelpfulTRPCError` carrying `help = helpHref(article, anchor)`.
3. The `errorFormatter` puts that URL in `data.help` (or `null`) and a flattened Zod error in `data.zodError` when the cause was an input validation failure.
4. [`ErrorNotice`](../../src/app/_components/client/ErrorNotice/index.tsx) renders the message and a "What can I do?" link to `data.help`, opened in a new tab so the game page is kept.

Code mapping (see the switch for each message):

| tRPC code | Kinds |
| --- | --- |
| `NOT_FOUND` | `gameNotFound`, `scoreboardNotFound`, `inviteNotFound`, `staffNotFound`, `playerNotFound`, `teamNotFound`, `channelNotFound`, `messageNotFound`, `muteTargetNotFound`, `queueEntryNotFound` |
| `CONFLICT` | `busy`, `requestIdReused`, `stepConflict`, `draftConflict`, `answerConflict`, `nameChanged`, `notListening`, `teamRejected`, `buzzerOpen`, `buzzerOpenModeChange`, `queueEntryNotActive`, `inviteUsed`, `linkedToOtherAccount`, `accountHasOtherPlayer`, and `quizRule` when it is `gradeConflict` or `staleQuestion` |
| `PRECONDITION_FAILED` | `gameFinished`, `teamLimit`, `notFinished`, `reopenExpired`, `cannotDeleteActiveGame`, `shuffleUnavailable`, `inviteRevoked`, `inviteExpired`, `playerLinked`, `chatDisabled`, `chatClosed`, `otherMode`, `modeAlreadyStarted`, `modeNotRunning`, `preflightBlocked`, `modeRule`, `gridRule`, other `quizRule`s, `answersClosed`, `nothingToUndoBuzzer`, `nothingToRedoBuzzer`, `nothingToUndoInMode` |
| `FORBIDDEN` | `joiningClosed`, `notOwner`, `captainOnly`, `notCaptain`, `cannotChangeOwner`, `renameLocked`, `notTeamMember`, `teamSwitchingOff`, `hostAssignsTeams`, `channelStaffOnly`, `muted`, `cannotMute` |
| `BAD_REQUEST` | `invalidName`, `invalidTeamCount`, `confirmationMismatch`, `teamsNotSupported`, `notOnTeam`, `unknownTeams`, `noChanges`, `invalidAmount`, `scoreOutOfRange`, `nothingToUndo`, `nothingToRedo`, `invalidMessage`, `invalidContent`, `emptyAnswer` |
| `TOO_MANY_REQUESTS` | `slowMode`, `chatTooFast`, `chatBusy` (and the router-level rate limits) |
| `SERVICE_UNAVAILABLE` | `chatUnavailable` |
| `UNAUTHORIZED` | `participantNotFound` (and the procedure builders) |
| `INTERNAL_SERVER_ERROR` | `historyCorrupt` |

A few routers throw a plain `TRPCError` directly for conditions that are not service results (a missing session on `gameUser.linkAccount`, a `NOT_FOUND` for `public.currentGameState`, rate limits). The route handler logs errors only in development, to avoid putting request data in production logs.

Help articles are listed in [help-system.md](./help-system.md). A unit test fails if any `helpHref` in `src/` (including `ERROR_HELP`) points at an article or heading that does not exist, so renaming a Help heading means updating `ERROR_HELP`.

## Request IDs and safe retries

A request ID is a client-chosen key that makes a mutation safe to send twice. The server accepts 8-64 characters of `[A-Za-z0-9_-]`; the browser makes them with `newRequestId()` ([requestId.ts](../../src/utils/requestId.ts)): 16 random bytes as 32 hex characters, from `crypto.getRandomValues` (unlike `randomUUID`, it works on plain-http LAN pages).

How each operation uses it (the mechanics are in [game-transactions.md](./game-transactions.md#idempotency)):

| Operation | Retry key | Same ID, same request | Same ID, different request |
| --- | --- | --- | --- |
| Score add, set, undo, redo | `GameOperation (gameId, requestId)` | `replayed: true`, same result | `CONFLICT` `requestIdReused` (different action, actor or payload) |
| Randomize teams | same receipt | `{changed: false}` | `requestIdReused` |
| Mode `act` | same receipt, checked before `expectedStep` | `{step, replayed: true}` | `CONFLICT` `requestIdReused` (different action, actor or payload; see [game-transactions.md](./game-transactions.md#idempotency)) |
| Chat send | `ChatMessage (gameId, actorKey, requestId)` | the same message, `replayed: true` | `requestIdReused` for a different channel or text |
| Buzz | `BuzzClaim` / `BuzzQueueEntry (gameId, requestId)` | `replayed: true` | `requestIdReused` for a different player |
| Create or duplicate game | `Game (createdById, creationRequestId)` | the existing game | scoped per host, so hosts never collide |

The browser does not retry a failed mutation by itself (React Query's mutation retry is off). Idempotency pays off where a component holds one ID across attempts: `GameCreate`, the duplicate-game button and the randomize dialog keep one ID until success or a new dialog; `ChatPanel` keeps one ID per draft and clears it when the text changes. Buzz, score and mode actions mint a fresh ID per click, so a double click is two commands. A `busy` (`CONFLICT`) or `chatBusy` answer means nothing was saved; the user (or a script) resends with the same ID.

## Rate limiting

Limits live in [rateLimit.ts](../../src/server/utils/rateLimit.ts) and routers apply them through `enforceRateLimit` in [enforceRateLimit.ts](../../src/server/api/enforceRateLimit.ts). Only the cases below are limited; buzzing, scoring and other game actions are never rate limited.

| Limit | Applied by | Budget | Key |
| --- | --- | --- | --- |
| `join` | `public.joinGame` (by address), `public.resumeLinked` (by account) | 300 per 60 s | client address, or `account:<userId>` |
| `unknownCode` | `public.joinGame`, after a `gameNotFound` | 30 per 300 s | client address |
| `redeemLink` | `public.redeemRecovery` (by address), `user.invite.accept` (by account) | 30 per 600 s | client address, or `account:<userId>` |
| `teamAnswer` | `sequentialQuiz.submitAnswer` | 60 per 60 s | player id |
| chat | `sendMessage` via `takeChatAllowance` | per person burst (5 per 10 s) and 30 per minute, 50 accepted messages per game per second | game and actor |

The client address is the first entry of `x-forwarded-for`, else `x-real-ip`, else `"unknown"`. The chat budgets come from `CHAT_LIMITS` in [chatLimits.ts](../../src/utils/chatLimits.ts); see [chat.md](./chat.md).

Mechanics: Redis (`KV_URL`) with the key `buzz-board:rate:<name>:<key>`. Each take is an `INCR`; the first increment also sets an `EXPIRE` for the window (`EXPIRE NX` is avoided because KeyDB lacks it), and an over-limit answer reads the `TTL` (re-setting a missing expiry) to say how many seconds to wait. The client waits up to 1 s for its first connection and fails fast afterwards (`disableOfflineQueue`, 2 s connect timeout, backoff up to 5 s).

When Redis is down the two kinds of limit behave differently, on purpose:

- `takeRateLimit` **fails open**: joins, recovery links and quiz answers are allowed. A limit must never stop a game.
- `takeChatAllowance` **fails closed**: the send is refused with `chatUnavailable` (`SERVICE_UNAVAILABLE`), because without counters nothing bounds a flood of messages.
- A single Redis `EVAL` counts all three chat windows with atomic first expiry. It returns zero, a positive retry time or -1 for game pressure. Check scripting support and the [Redis constraints](./chat.md#limits) before switching providers. Ordinary join limits do not use the script.

Signed-in procedures are keyed by account rather than address, so an office sharing one address can accept many invitations while one account cannot guess at them. The over-limit response is `TOO_MANY_REQUESTS` "Too many attempts from this network. Wait N seconds and try again." (an account-keyed limit says "from this account"). Because `unknownCode` is only taken after a miss, a network that has guessed too many codes still joins a real game within the `join` budget.

## Serialization, batching and links

### Player grouping compatibility

The canonical property is `playerGrouping` (`individual` or `team`), using Prisma's `PlayerGrouping` enum. `GameMode` and its public `mode` projection are unchanged.

- `user.game.create` accepts `playerGrouping`, or the legacy `format` property from older open tabs. At least one is required; invalid values and two different values are BAD_REQUEST. Matching values are accepted.
- Create, dashboard, basic-game-info, public/private game-state and legacy who-buzzed-in responses return both `playerGrouping` and the identical `format` alias. Live game-state streams use those same projections, so existing tabs keep their team/individual behavior after deployment.
- Current clients read and send only `playerGrouping`. Remove the deprecated wire alias only after old tabs are retired or an explicit client-version/reload boundary is introduced. Keep the SQL mappings independently: removing a wire alias does not rename database storage.

### Transport

- **superjson** on both sides (`initTRPC`, `httpBatchLink`, `httpSubscriptionLink`, and the query-client dehydrate/hydrate), so `Date`, `Map`, `Set` and `BigInt` survive the wire and server-to-client hydration.
- **Batching**: queries and mutations go through `httpBatchLink` to `/api/trpc`; calls made in the same tick share one HTTP request. Headers are a function (`buildHeaders`) so each request carries the current `x-buzz-board-game-id` and, only in the fallback when the browser refuses the credential cookie, `x-buzz-board-game-user-token` (set through `updateExtraHeaders`) plus `x-trpc-source: nextjs-react`.
- **Subscriptions** use `httpSubscriptionLink` over Server-Sent Events, with `EventSourcePolyfill` so custom headers can carry the game id (and the fallback credential). Only headers that are set are sent, so the cookie path still works. A `splitLink` picks the link by operation type. What the subscriptions stream is in [live-updates.md](./live-updates.md).
- **Query client**: `staleTime` 30 s; the browser keeps one `QueryClient`, the server makes a new one per render, and pending queries are dehydrated so server components can prefetch.
- **Base URL** ([utils.ts](../../src/trpc/utils.ts)): the window origin, else `https://$VERCEL_URL`, else `http://localhost:$PORT`.

## Server-side callers

[server.ts](../../src/trpc/server.ts) is `server-only`. It builds the context for a server component with the page's request headers (plus `x-trpc-source: rsc`), caches it per render, and exports `api` and `HydrateClient` (prefetch on the server, hydrate on the client). `gameApi(gameId)` creates a caller whose context addresses `/game/[gameId]` explicitly through the `x-buzz-board-game-id` header, so a page never falls back to the shared cookie another tab may have left.

`gameApi` wraps its caller in [`inertCaller`](../../src/server/api/inertCaller.ts), a proxy that answers `undefined` for `toJSON` and `then`. React's development debug serialization and `await` probe those properties on anything crossing a server-component boundary; without the proxy each probe "called" a non-existent procedure and caused unhandled rejections. Integration tests build the same context shape without HTTP using `createCaller` (see `callerFor` and `requestCaller` in [tests/support/integration.ts](../../tests/support/integration.ts)).

## Logging

[logger.ts](../../src/logger.ts) exports one tslog `Logger` named `buzz-board`. The level is `LOG_LEVEL` when set, else `info` in production and `debug` otherwise. Server code logs lock contention (`busy`), failed publishes and slow requests; the tRPC route's `onError` logs only when `NODE_ENV` is `development`; the browser's `loggerLink` is on in development and for any error result in other environments.

## Flows

One state-changing request from a host's browser: scoring a team. The same order (authorize, one service call that locks and commits, then publish) holds for every mutation.

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as route.ts
  participant P as Procedure
  participant S as scoreService
  participant DB as PostgreSQL
  participant E as Change bus
  B->>R: POST /api/trpc/gameAdmin.addScore, requestId and changes
  R->>P: createTRPCContext (session, gameSession)
  P->>P: staff role from GameAdmin row, can(role, runGame)
  P->>P: Zod input parse
  P->>S: runScoreCommand(gameId, actorUserId, requestId, command)
  S->>DB: BEGIN, lock Game row, write receipt and state
  DB-->>S: COMMIT
  alt service returned err
    S-->>P: err(kind)
    P-->>B: toTRPCError code, message, data.help
  else ok
    S-->>P: ok(result)
    P->>E: publishAfterCommit(gameId), logged if it fails
    P-->>B: superjson result
  end
```

The emit happens after the service has returned, hence after commit; see [game-transactions.md](./game-transactions.md#post-commit-side-effects).

## Rules and invariants

- A procedure's builder is its authorization. Routers never check roles inline; they choose `staffProcedure(capability)`.
- Staff identity is derived from the database on every request; nothing about a role is cached in a cookie or token.
- Routers throw, services return. Every expected service failure has a `kind` mapped in `baseError`.
- Mutations are emitted after the service resolves, never inside a transaction ([events.ts](../../src/server/utils/events.ts)). `GameChangeBus.notify` never throws, so a failed publish cannot turn a saved change into an error.
- Rate limits are per address or per actor, held in Redis, and never gate gameplay actions.
- Request IDs are per game (or per host for creation). Reuse for something different is refused, not overwritten.
- Subscriptions re-check access on every update, so removal or demotion closes a stream.

## Errors and edge cases

- `busy` (`CONFLICT`): a lock wait, deadlock, serialization failure or no free pooled connection within 5 s. Nothing was saved; retry with the same request ID.
- `gameGeneral.currentGameState` throws the service's raw error rather than a mapped `TRPCError`, so a missing game surfaces as an internal error there (the public query maps it to `NOT_FOUND`).
- Most routers `await emitUpdatedGameState(...)` bare; only `gameAdmin` wraps it. That is safe because `notify` never throws.
- Legacy clients: `addScore` and `setScore` accept a bare `{teamId: amount}` record and get a server-made request ID, so they are not retry-safe.
- Client logs never contain credentials: `updateExtraHeaders` logs only whether a player token is set, `useGameTokenData` logs `hasToken`, and the `loggerLink` in [react.tsx](../../src/trpc/react.tsx) uses `logOperation`, which passes inputs and results through `redactSecrets` ([redact.ts](../../src/utils/redact.ts), any field whose name contains `token`, `secret`, `password`, `authorization` or `cookie`). Keep new client logging free of tokens.
- Mode routers emit even when an action changed nothing, so a stale host screen refreshes.

## Changing this subsystem

- New procedure: pick the narrowest builder; a new capability goes in `capabilities.ts` and [staff-and-invites.md](./staff-and-invites.md). Add it to the router tables above.
- New service error `kind`: add a `baseError` case (the compiler enforces it), decide whether it needs an `ERROR_HELP` entry, and add the Help article text ([help-system.md](./help-system.md)).
- New mutation: take a request ID if a retry could duplicate it, run the write through `withGameLock` ([game-transactions.md](./game-transactions.md)), and emit after the service returns.
- New rate limit: add it to `RATE_LIMITS`, decide fail-open or fail-closed, and update the table above.
- New header or credential: update `buildHeaders`, `gameAuth` and [auth-and-identity.md](./auth-and-identity.md).
- Tests: a router-level integration test using `requestCaller`, and a Redis-free unit test for any new limiter behaviour ([testing](../testing.md)).
