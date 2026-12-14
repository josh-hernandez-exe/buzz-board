# Game lifecycle

How a game is created, moves through lobby, running and finished, is duplicated and deleted, and how stale games and old data are found and cleaned up.

## At a glance

| | |
| --- | --- |
| **Code** | [gameService.ts](../../src/server/games/gameService.ts) (create, duplicate, finish, reopen, delete, join settings), [gameRules.ts](../../src/utils/gameRules.ts) (limits and labels), [codeGeneration.ts](../../src/server/utils/codeGeneration.ts) (join codes and tokens), [user.ts](../../src/server/api/routers/user.ts) (`game.create`, `game.getAll`, `deleteGame`), [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts) (host actions), [gameGeneral.ts](../../src/server/api/routers/gameGeneral.ts) and [public.ts](../../src/server/api/routers/public.ts) (state reads and joining), [cleanup.ts](../../scripts/ops/cleanup.ts) and [staleGames.ts](../../scripts/ops/staleGames.ts) |
| **Data** | [Game](../database.md#game), [GameOperation](../database.md#gameoperation); rows created with a game: [GameAdmin](../database.md#gameadmin), [Scoreboard](../database.md#scoreboard), [ScoreboardState](../database.md#scoreboardstate), [GameTeam](../database.md#gameteam), [GameMode](../database.md#gamemode) |
| **UI** | [GameCreate](../../src/app/_components/client/GameCreate/index.tsx), [HostGameBar](../../src/app/_components/client/HostGameBar/index.tsx), [HostRoomPanel](../../src/app/_components/client/HostRoomPanel/index.tsx), [DeleteGameDialog](../../src/app/_components/client/DeleteGameDialog/index.tsx), [UserGameView](../../src/app/_components/client/UserGameView/index.tsx), [dashboard page](../../src/app/dashboard/page.tsx) |
| **Tests** | [lifecycle.test.ts](../../tests/integration/lifecycle.test.ts), [staleGames.test.ts](../../tests/integration/staleGames.test.ts), [codeGeneration.test.ts](../../tests/unit/server/utils/codeGeneration.test.ts), [HostRoomPanel.test.tsx](../../tests/unit/app/_components/client/HostRoomPanel/HostRoomPanel.test.tsx), [hostJourney.spec.ts](../../tests/e2e/hostJourney.spec.ts), [dashboard.spec.ts](../../tests/e2e/dashboard.spec.ts) |
| **Related docs** | [operations](../operations.md) (the cleanup runbook), [roster-and-teams](./roster-and-teams.md), [game-transactions](./game-transactions.md), [staff-and-invites](./staff-and-invites.md), [game-kit](./game-kit.md), [live-updates](./live-updates.md), [database](../database.md) |

## Overview

Any signed-in user can create a game and becomes its owner. A game has a six-character join code, a **player grouping** (`team` or `individual`), a **status** (`lobby`, `running`, `finished`) and a few switches the host controls: whether joining is open, how new players get a team, whether only captains may buzz, and whether chat is on. Player grouping is separate from the optional `GameMode`, which controls the gameplay.

The lifecycle is deliberately small:

- Status changes only through host actions or by starting play. Nothing finishes, expires or deletes a game on a timer.
- The only way data leaves a game is the owner deleting it (everything cascades), or the scheduled cleanup removing old chat text and expired mutes.
- Finishing is reversible for 24 hours (`reopenGame`), then the game is permanent until deleted.

This document does not cover scoring ([scores-and-scoreboard](./scores-and-scoreboard.md)), the buzzer ([buzzer](./buzzer.md)), chat ([chat](./chat.md)) or who may do what ([staff-and-invites](./staff-and-invites.md)).

## Architecture

```mermaid
flowchart LR
  subgraph Client
    CG["GameCreate"]
    HRP["HostRoomPanel / HostGameBar"]
    DD["DeleteGameDialog"]
    JG["JoinGame"]
  end
  subgraph Routers
    UR["user.game.create / getAll / deleteGame"]
    GA["gameAdmin: finishGame, reopenGame, setJoiningOpen, setTeamAssignment, setCaptainsOnly, duplicateGame, deleteGame"]
    PUB["public.joinGame / gameState"]
  end
  GS["gameService.ts"]
  LOCK["withGameLock"]
  DB[("Game and child rows")]
  OPS["scripts/ops/cleanup.ts"]
  CG --> UR
  HRP --> GA
  DD --> UR
  DD --> GA
  JG --> PUB
  UR --> GS
  GA --> GS
  PUB --> GS
  GS --> LOCK --> DB
  GS --> DB
  OPS --> DB
```

Routers stay thin: they authorise, call a `gameService` function, map its `Result` error with `toTRPCError`, then notify live viewers after the commit (`publishAfterCommit` for host actions, `emitUpdatedGameState` elsewhere; see [live-updates](./live-updates.md)). `createGame` and `duplicateGame` use a plain `db.$transaction`; every other lifecycle change runs under `withGameLock` ([game-transactions](./game-transactions.md)).

## Data

### The `Game` row

| Field | Default | Meaning and who writes it |
| --- | --- | --- |
| `id` | `cuid()` | Primary key. Used in every URL (`/game/<id>/admin`, `/user`, `/scoreboard`). |
| `name` | | Trimmed and validated with `normalizeName(name, NAME_LIMITS.maxGameName)`. Never edited after creation. |
| `code` | | Six-character join code, unique (`VarChar(6)`). Set once by `generateShortCode`. |
| `playerGrouping` | `team` | `individual` or `team`. Fixed at creation. Decides whether `GameTeam` rows are created up front and which roster actions exist (see [roster-and-teams](./roster-and-teams.md)). Mapped to the existing SQL column `format`. |
| `status` | `lobby` | `lobby`, `running`, `finished`. See [the state machine](#status-lobby-running-finished). |
| `finishedAt` | `null` | Set by `finishGame`, cleared by `reopenGame`. The reopen window is measured from it. |
| `joiningOpen` | `true` | New players may join. Set by `setJoiningOpen`. Not changed by finishing. |
| `teamAssignment` | `auto` | How a new player gets a team: `auto`, `choose` or `staff`. Team games only. Set by `setTeamAssignment`. |
| `captainsOnly` | `false` | Team games only: only each team's captain may buzz and save quiz answers. Set at creation (kept only for team games) and by `setCaptainsOnly`. Behaviour: [team-captains](../game-flow/team-captains.md). |
| `chatEnabled` | `false` | Chat is off until a host turns it on (`chatService.setChatEnabled`). Owned by [chat](./chat.md). |
| `isBuzzerListening`, `buzzerWindow`, `buzzerWindowHigh`, `buzzerMode` | `false`, `0`, `0`, `first` | Buzzer state, owned by [buzzer](./buzzer.md). `buzzerMode` is chosen at creation. Finishing forces `isBuzzerListening` to `false`. |
| `settings` | `{}` | JSON. Keys `freezeTeams` and `scoreSteps` (below). |
| `data` | `{}` | JSON. Never written; always `{}`. |
| `creationRequestId` | `null` | Client-supplied idempotency key for creation, unique together with `createdById`. |
| `createdById` | | The owner. A foreign key to `User` with no `onDelete` rule, so a user who owns games cannot be deleted (no code path deletes users). |
| `createdAt`, `updatedAt` | `now()`, `@updatedAt` | `updatedAt` feeds [stale detection](#stale-games-and-cleanup). |

`settings` keys in use, typed as `GameSettings` in [types.ts](../../src/types.ts):

| Key | Type | Written by | Read by |
| --- | --- | --- | --- |
| `freezeTeams` | `boolean` | `gameAdmin.toggleFreezeTeams` (team games only) and `randomizeTeams` with `lockTeams` | `movePlayer` (a player move is refused with `teamSwitchingOff`), the team tab and host controls |
| `scoreSteps` | `number[]` | `gameAdmin.setScoreSteps` (removed when set to `null`) | `gameAdmin.scoreSteps` for the Scores panel's **Points per tap**. Removed from the member game state, so players never receive it ([scores and scoreboard](./scores-and-scoreboard.md#points-per-tap-choices)) |

`Game.data`, `GameUser.data`, `GameTeam.data` and `GameAdmin.settings` exist but nothing writes to them. Do not rely on them holding anything.

### `GameOperation`

A receipt, not an event log: one row per host command that must run once. It is unique on `(gameId, requestId)`, stores the `action` name (at most 64 characters), `actorUserId`, a SHA-256 `payloadHash` of the command, and a small `result` JSON returned to a retry. Score commands, `roster.randomizeTeams`, `mode.handoff` and the `chat.*` actions write them. For the lifecycle it matters because operations count as activity for stale detection. They do not stop a lobby from being deleted (see [Deletion](#deletion)).

### What creation writes

`insertGame` writes these rows in one transaction:

| Row | Detail |
| --- | --- |
| `Game` | Fresh `code`; `settings` is `{}` (copied from the source on duplicate); `captainsOnly` only if `playerGrouping` is `team`. |
| `GameAdmin` | `{ userId: owner }`, role `admin`. The owner gets a row even though ownership is `Game.createdById`. |
| `Scoreboard` | Empty, one per game. |
| `ScoreboardState` | The initial state, set as `scoreboard.currentStateId`. |
| `GameTeam` | Team games only: `Team 1` to `Team N`, `index` 1 to N. Individual games get none. Players in individual games get a backing team when they join. |
| `GameMode` | Only if the creator picked a mode (Ranked Answers, Category Grid or Sequential Quiz): `kind`, the `draft` built from the chosen rules (with sample content if requested), `draftRevision: 1`, and the default status `draft`. |

No `GameUser` rows exist at creation: the host plays no part until they join as a player like anyone else.

## Flows

### Creating a game

`user.game.create` takes `name`, `playerGrouping`, `teamCount`, `buzzerMode`, `captainsOnly`, at most one mode (`rankedAnswers`, `categoryGrid` or `sequentialQuiz`; the router uses the first one supplied) and a `requestId` (8 to 64 characters of `[A-Za-z0-9_-]`). Older tabs can still send `format` instead of `playerGrouping`; missing, invalid or conflicting grouping values are rejected with BAD_REQUEST. Responses retain the legacy alias as described in [API compatibility](./api-layer.md#player-grouping-compatibility).

```mermaid
sequenceDiagram
  participant C as GameCreate
  participant R as user.game.create
  participant S as createGame
  participant D as Database
  C->>R: name, playerGrouping, teams, mode, requestId
  R->>R: protectedUserProcedure (signed in)
  R->>S: createGame(owner, input, requestId)
  S->>D: find game by (owner, requestId)
  alt already created
    D-->>S: existing game
    S-->>R: game, replayed
  else new
    loop up to 6 attempts
      S->>D: transaction: Game, GameAdmin, Scoreboard, ScoreboardState, GameTeams, GameMode
      alt unique violation (P2002)
        S->>D: find game by (owner, requestId)
        Note over S: found: a concurrent retry won. Not found: the code collided, draw another
      end
    end
  end
  S-->>R: game
  R-->>C: game id
  C->>C: new requestId, go to /game/id/admin
```

Rules:

- **Idempotency.** The key is `(createdById, creationRequestId)`, so two hosts may reuse the same request ID. A retry returns the same game with `replayed: true` and creates nothing. `GameCreate` keeps its request ID in a ref and replaces it only after a successful create, so a double click or a retry after a lost response is safe.
- **Join code.** `generateShortCode(6)` draws from `A-HJ-NP-Z` and `1-9` (no `I`, `O` or `0`, which are easy to misread). It uses `Math.random`, not a secure source, and joining only ever yields a new player credential, never access to existing players or the host desk. The `maxRepeat: 3` limit is compared with `>`, so one character can appear up to four times in a code. The length is the literal `6`, not `GAME_LIMITS.joinCodeLength`. Collisions rely on the `@unique` index: a unique violation that is not a request ID match draws a new code. The insert is retried five times (six attempts in all); after that the error propagates.
- **Validation errors.** A bad name returns `invalidName` (BAD_REQUEST). A team count outside `GAME_LIMITS.minTeams` to `maxTeams` fails at the input schema, and `invalidTeamCount` ("Choose between 1 and 8 teams.") covers the service.
- **No game lock.** The game does not exist yet, so there is nothing to lock.

### Status: lobby, running, finished

`GameStatus` has three values. Every transition is caused by one named action:

```mermaid
stateDiagram-v2
  [*] --> lobby: createGame / duplicateGame
  lobby --> running: openBuzzer or startModeSession
  lobby --> finished: finishGame
  running --> finished: finishGame
  finished --> running: reopenGame within 24 hours
  finished --> [*]: deleteGame
  lobby --> [*]: deleteGame (no active players) or with finishFirst
  running --> [*]: deleteGame with finishFirst
```

| Transition | Action | Where | What else changes |
| --- | --- | --- | --- |
| create to `lobby` | `createGame`, `duplicateGame` | `gameService.ts` | Rows listed under [What creation writes](#what-creation-writes). |
| `lobby` to `running` | `openBuzzer` | [buzzerService.ts](../../src/server/buzzer/buzzerService.ts) | Same update sets `isBuzzerListening: true`. |
| `lobby` to `running` | `startModeSession` | [gameKit.ts](../../src/server/modes/gameKit.ts) | Starting a mode starts the game. A game already `running` is left alone. |
| `lobby` or `running` to `finished` | `finishGame` (`gameAdmin.finishGame`) | `gameService.ts` | Sets `finishedAt = now` and `isBuzzerListening = false`. Takes the game lock and the chat gate lock (exclusive), so no chat send races the status change. Finishing a finished game is a no-op (`changed: false`). |
| `finished` to `running` | `reopenGame` (`gameAdmin.reopenGame`) | `gameService.ts` | Clears `finishedAt`. The buzzer stays closed until the host opens it. |

There is no manual "start game" action, and nothing moves a game back to `lobby`. A game that was never started and is finished then reopened becomes `running`, not `lobby`.

**The reopen window.** `reopenGame` refuses a game that is not `finished` (`notFinished`) and one whose `finishedAt` is more than `GAME_LIMITS.reopenWindowMs` (24 hours) in the past (`reopenExpired`, "Duplicate it to play again."). The window is measured on the server at the moment of the request. `HostRoomPanel` ticks a one-minute clock so the Reopen button disables itself when the window closes; the server still decides.

**What `finished` changes elsewhere.** The status is read by other services, not just this one:

| Effect | Behaviour |
| --- | --- |
| Joining | A new player is refused with `gameFinished` ("This game has finished.", PRECONDITION_FAILED). A returning player whose token still matches resumes, because the resume check runs first. The public state returns `joinCode: null` once finished. |
| Buzzer and scores | Opening the buzzer, buzzing, adding, setting, undoing and redoing scores, starting a mode and saving quiz answers are refused. |
| Players | Rename, team rename and team moves are refused. Staff may still rename and move players, to fix a final result. |
| Chat | Read-only for players. |
| Live streams | Stay open, so players and the audience still see the final standings. |

These are enforced in each service, not centrally. The host switches `setJoiningOpen`, `setTeamAssignment` and `setCaptainsOnly` have no finished check in the service; the UI disables them. Team add and delete have no server finished check either (see [roster-and-teams](./roster-and-teams.md)).

### Joining, player grouping and team assignment

- **`joiningOpen`** is a plain switch. `setJoiningOpen` is an `updateMany` filtered on the opposite value, so it reports `changed` and only notifies viewers when something moved. When off, `joinGame` returns `joiningClosed` (FORBIDDEN) to anyone not already in the game; players who already joined (and resume with their saved credential) are unaffected. The public state hides the join code when joining is closed or the game is finished.
- **`playerGrouping`** is `individual` or `team` and cannot change. An individual game has no team controls; each player gets a backing team when they join. A team game has `teamCount` teams from creation, and the host can add and delete teams afterwards.
- **`teamAssignment`** (team games only; `setTeamAssignment` returns `teamsNotSupported` otherwise): `auto` puts a new player on the team with the fewest active players, `choose` leaves them teamless until they pick, `staff` leaves them teamless until a host moves them. The labels shown in the UI and Help are in `ASSIGNMENT_LABEL` and `ASSIGNMENT_DESCRIPTION` in `gameRules.ts`. How the modes behave is in [roster-and-teams](./roster-and-teams.md).
- **`captainsOnly`**: see the [team captains](../game-flow/team-captains.md) page. The service sets it, then repairs captains.

### Duplicating

`gameAdmin.duplicateGame` (`staffProcedure("duplicateGame")`: owner and co-host) calls `duplicateGame`, which builds a new game through the same `insertGame` path as a normal create, with an optional `requestId` for the same idempotency. **The person who duplicates owns the copy**, even a co-host.

| Copied | Not copied |
| --- | --- |
| Name as `"<name> (copy)"`, shortened by code points to `NAME_LIMITS.maxGameName` | Players, credentials, recovery links |
| `playerGrouping`, `teamAssignment`, `buzzerMode`, `captainsOnly` | Scores, score history, buzz history, queue |
| `settings` (including `freezeTeams` and `scoreSteps`) | Helpers and invites (the copy has only its owner) |
| Team names, in order (team games) | Chat settings (`chatEnabled` starts `false`) and chat |
| The mode draft for Ranked Answers, Category Grid and Sequential Quiz (the frozen `content` if it was started, else the `draft`) | `joiningOpen` (starts `true`), `status` (starts `lobby`), `finishedAt`, `data` |

A mode the code cannot read is left behind instead of failing the copy. A missing source returns `gameNotFound`. The copy gets a new join code.

Because `settings` is copied, a copy of a game whose teams were locked starts with teams locked. The host unlocks them from the Players tab.

### Deletion

Only the owner (`Game.createdById`) can delete. The dashboard calls `user.deleteGame`; the host desk calls `gameAdmin.deleteGame` (`staffProcedure("deleteGame")`, owner only). Both run `deleteGame` in `gameService.ts` under the game lock.

```mermaid
sequenceDiagram
  participant U as DeleteGameDialog
  participant R as deleteGame procedure
  participant S as deleteGame service
  participant D as Database
  participant L as Live streams
  U->>R: gameId, confirmName, finishFirst
  R->>S: deleteGame(actor, gameId, confirmName, finishFirst)
  S->>D: lock Game row (withGameLock)
  S->>S: actor is createdById, else notOwner
  S->>S: confirmName.trim() equals name, else confirmationMismatch
  S->>S: finished, or lobby with no active players, or finishFirst, else cannotDeleteActiveGame
  S->>D: DELETE Game (cascades)
  S-->>R: ok
  R->>L: emitUpdatedGameState / publishAfterCommit
  L-->>L: open streams end with "This game was deleted by its host."
```

The checks run in this order:

1. The caller created the game (`notOwner`, FORBIDDEN).
2. The typed name equals the game's name after trimming (`confirmationMismatch`, BAD_REQUEST).
3. One of: the game is `finished`; or it is a **lobby with no active players**, meaning `status = lobby` and no `GameUser` with `removedAt` null (removed players and recorded operations such as score changes do not count); or the caller sent `finishFirst: true` ("End it for everyone"). Otherwise `cannotDeleteActiveGame` (PRECONDITION_FAILED).

`user.deleteGame` first checks the game exists and returns NOT_FOUND ("That game no longer exists.") if not, so a second tab deleting the same game gets a clear message.

The UI decides whether to show the "end it for everyone" tick from `playerCount` and `status`. Both the host panel and the dashboard count only **active** players, and the service applies the same rule, so what the dialog offers is what the service accepts.

**What cascades.** `tx.game.delete` removes every row below through `onDelete: Cascade` in [schema.prisma](../../prisma/schema.prisma). Nothing is archived.

| Cascades from `Game` | Notes |
| --- | --- |
| `GameUser`, `GameTeam`, `GameAdmin` | Players (including removed ones), teams and staff rows. `GameTeam.captain` is `SetNull`, so captain links don't block the delete. |
| `Scoreboard`, `ScoreboardState`, `ScoreEffect` | All score history. `ScoreEffect` also cascades from its `GameOperation`. |
| `GameOperation` | Receipts. `actorUser` is `SetNull` on the user side. |
| `BuzzClaim`, `BuzzQueueEntry`, `BuzzerHistory`, `TeamAnswer` | Buzzer and quiz evidence. |
| `GameMode` | Drafts and frozen content. |
| `GameInvite` | Pending and used invitations. |
| `ChatChannel`, `ChatMessage`, `ChatMute` | All chat. |

Not deleted: the `User` rows and accounts of the owner, helpers and linked players. Team ids stored in `ScoreEffect`, `BuzzClaim`, `BuzzQueueEntry` and `TeamAnswer` are not foreign keys (that is why evidence survives deleting a single team), but they all belong to a game and go with it.

**Live streams.** A subscriber's feed reloads on the delete notification, finds no game (`GameNotFoundError`), and `endWhenGameDeleted` turns that into a `NOT_FOUND` error ("This game was deleted by its host.") that ends the stream and shows the viewer a clear message instead of a stale page.

### The dashboard

`user.game.getAll` lists games where the caller is the creator or has a `GameAdmin` row, newest first, with `myRole`, the team count and the active player count. It never sends join credentials. `UserGameView` renders the list (status pill from `STATUS_LABEL`, hide-finished toggle) and offers Delete through the same `DeleteGameDialog`.

## Stale games and cleanup

Cleanup is a **scheduled job**, not part of a request: `bun run ops:cleanup` runs [cleanup.ts](../../scripts/ops/cleanup.ts). The schedule, alert thresholds and how to read the output are in the [operations runbook](../operations.md#scheduled-cleanup); this section records what the code touches.

`cleanupChat()` in [chatService.ts](../../src/server/chat/chatService.ts) does the work:

1. Message bodies older than `CHAT_LIMITS.retentionDays` (7, in [chatLimits.ts](../../src/utils/chatLimits.ts)) get `body = null`, `bodyHash = "redacted"`, `expiredAt = now`. The message row, sender key and timestamps stay. The channel `revision` and `modifiedRevision` are bumped so open chats refresh.
2. `ChatMute` rows with `until < now` are deleted.
3. The `reason` key is removed from `GameOperation.result` for `chat.*` actions older than 30 days.

The script then reports `overdueBodies` (bodies still stored more than 7 days and 2 hours old, which means a run was missed) and `staleUnfinishedGames` in one JSON line. It exits non-zero on failure.

### Retention at a glance

| Data | Removed by | When |
| --- | --- | --- |
| A whole game and every child row | `deleteGame`, by the owner | Only on request. Finished games are kept indefinitely. |
| Chat message text | `ops:cleanup` | After 7 days; the row stays. Reads already hide expired text if a run is missed. |
| Expired chat mutes | `ops:cleanup` | When `until` has passed. |
| Chat moderation reasons | `ops:cleanup` | After 30 days. |
| A team | `removeTeam`, by staff | Immediately; its chat channel cascades with it, its score effects and buzz evidence stay. See [roster-and-teams](./roster-and-teams.md). |
| A removed player | Nothing | The `GameUser` row stays, with `removedAt`, until the game is deleted. |
| Unfinished, idle games | Nothing | Listed only (`staleUnfinishedGames`). The operator decides. |
| Mode draft | `gameKit` discard | When the host discards the mode setup. |
| Expired `GameInvite`, `VerificationToken` and `Session` rows | Nothing in this repository | They stay until their parent is deleted. |

### Stale game detection

`findStaleUnfinishedGames` ([staleGames.ts](../../scripts/ops/staleGames.ts)) takes `{ now, days = STALE_GAME_DAYS }` (7) and returns at most 100 games, oldest first, as `{ id, code, status, updatedAt }`. A game is stale when its `status` is not `finished` and **none** of the following changed since the cutoff:

| Signal | Field checked |
| --- | --- |
| The game row | `Game.updatedAt` |
| Host operations | `GameOperation.createdAt` |
| Buzzes | `BuzzClaim.createdAt`, `BuzzQueueEntry.updatedAt`, `BuzzerHistory.updatedAt` |
| Quiz answers | `TeamAnswer.updatedAt` |
| Chat | `ChatMessage.createdAt` |
| Players | `GameUser.updatedAt` (joins, renames, moves, removals) |
| Teams | `GameTeam.updatedAt` |
| Game mode | `GameMode.updatedAt` |

`GameTeam.updatedAt` is `@default(now())`, not `@updatedAt`, so it only records team creation. Team renames and captain changes are counted because `renameTeam`, `setCaptain` and `randomizeTeams` also update `Game.updatedAt`. Adding a team after the game was created, or deleting one (which renumbers the others), does not touch `Game.updatedAt`; deleting a team that had members still updates those players' `GameUser.updatedAt` when they are released. [staleGames.test.ts](../../tests/integration/staleGames.test.ts) pins each signal.

The other scripts in `scripts/ops/` (`backup-rehearsal.ts`, `verify-restore.ts`, `restoreCheck.ts`) are backup and restore tooling covered in the [operations runbook](../operations.md); they don't touch game lifecycle.

## Limits

All in [gameRules.ts](../../src/utils/gameRules.ts) unless noted. The module has no server-only imports so Help pages render it directly.

| Constant | Value | Used for |
| --- | --- | --- |
| `GAME_LIMITS.minTeams` | 1 | Smallest `teamCount` at creation. |
| `GAME_LIMITS.maxTeams` | 8 | Largest `teamCount` at creation, and the most teams `addTeam` allows (`teamLimit`). |
| `GAME_LIMITS.defaultTeams` | 2 | The create form's starting value. |
| `GAME_LIMITS.reopenWindowMs` | 24 hours | How long after `finishedAt` `reopenGame` works. `REOPEN_WINDOW_HOURS` is the same value in hours, for Help. |
| `GAME_LIMITS.joinCodeLength` | 6 | Documented length; `generateShortCode(6)`, the `VarChar(6)` column, the `public` router's `.max(6)` and the client's `CODE_LENGTH` each hard-code 6. |
| `NAME_LIMITS.maxGameName` | 60 | Game name, counted in code points after NFC. Defined in [displayName.ts](../../src/utils/displayName.ts) and re-exported. |
| `NAME_LIMITS.maxDisplayName` | 40 | Player and team names. Covered in [roster-and-teams](./roster-and-teams.md). |
| `SCORE_LIMITS` | | Re-exported from `scoreMath`; see [scores-and-scoreboard](./scores-and-scoreboard.md). |
| `STATUS_LABEL`, `ASSIGNMENT_LABEL`, `ASSIGNMENT_DESCRIPTION` | | Display strings for status pills and team-assignment choices. |
| `STALE_GAME_DAYS` | 7 | In `scripts/ops/staleGames.ts`: the idle period before an unfinished game is reported. |
| `CHAT_LIMITS.retentionDays` | 7 | In [chatLimits.ts](../../src/utils/chatLimits.ts): chat text retention. |
| `requestIdSchema` | 8 to 64 characters of `[A-Za-z0-9_-]` | The idempotency key for create, duplicate and host commands. |

## Rules and invariants

- **One owner.** `Game.createdById` is the owner. Deleting is owner-only, regardless of any staff role (`notOwner`). Duplicating makes the duplicator the owner of the copy.
- **Create is idempotent per owner and request ID**; the unique index backs it, not just the pre-check.
- **Status is stored, not derived.** `finished` implies `finishedAt` is set, and `finishedAt` is null otherwise. The buzzer is always closed on `finished` and after `reopenGame`.
- **Finishing is a gate for play, not for staff corrections.** Services refuse play-affecting actions; names and moves may still be corrected by staff.
- **`finishGame` and `reopenGame` are the only writers of `finishedAt`.**
- **Join code stays private once it is useless.** The public state returns no code when joining is closed or the game is finished.
- **Deletion removes everything and tells viewers.** No soft delete exists.
- **No timer changes a game.** Only the cleanup job runs on a schedule, and it never changes status or deletes a game.

## Errors and edge cases

| Situation | What the caller sees |
| --- | --- |
| Name empty, too long or has forbidden characters | `invalidName`, BAD_REQUEST |
| Team count out of range | `invalidTeamCount` ("Choose between 1 and 8 teams."), BAD_REQUEST |
| Create retried with the same request ID | The same game; no new rows |
| Create with a request ID the same owner already used for a different game | Returns the first game, before any validation (the key is `(owner, requestId)`; the payload is not compared) |
| Join code collision on create | Silently retried, six attempts in all; a sixth collision surfaces as a server error |
| Reopen a game that is not finished | `notFinished`, PRECONDITION_FAILED |
| Reopen after 24 hours | `reopenExpired`, PRECONDITION_FAILED, "Duplicate it to play again." |
| Finish a finished game | Success with `changed: false`; no notification |
| Delete as a co-host or moderator | The procedure is refused by the capability check; the service also returns `notOwner` |
| Delete with the wrong confirmation name | `confirmationMismatch`, BAD_REQUEST |
| Delete an active or used game without `finishFirst` | `cannotDeleteActiveGame`, PRECONDITION_FAILED |
| Delete a game that is already gone (dashboard) | NOT_FOUND, "That game no longer exists." |
| Two host actions at once | The loser gets `busy` (CONFLICT, "The game is busy with another change") after the 5 second lock timeout |
| A viewer's game is deleted | Their stream ends with NOT_FOUND "This game was deleted by its host." A basic-game-info read racing with deletion returns the same error. |
| Duplicate a game that was deleted meanwhile | `gameNotFound` |

## Changing this subsystem

- Changing player grouping: preserve `individual`/`team` behavior across creation, duplication, joining, roster, chat, buzzer and mode answers. Check the SQL mappings and raw-SQL aliases, [API compatibility](./api-layer.md#player-grouping-compatibility), UI labels, Help and populated-upgrade tests.
- Adding a status or a lifecycle field: update `prisma/schema.prisma` and add a migration, then [database.md](../database.md), the `GameStatusValue` types and `STATUS_LABEL` in `gameRules.ts`, `getPublicGameState` and `getPrivateGameState` in [common.ts](../../src/server/db/common.ts), the dashboard list, and this page.
- Adding a new place that writes `Game` or its children: take `withGameLock`, check `finished` if the action affects play, and notify viewers after the commit.
- Changing what a finished game refuses: change each service that enforces it (join, buzzer, scores, modes, roster, chat), the UI that disables the control, and the **What `finished` changes elsewhere** table above.
- Changing what `duplicateGame` copies: update the copied/not copied table, the Host quickstart Help article, and the tests in `lifecycle.test.ts`.
- Changing the reopen window: change `GAME_LIMITS.reopenWindowMs` only; the Help fact panels and `REOPEN_WINDOW_HOURS` follow.
- Changing deletion rules: update `deleteGame`, `DeleteGameDialog`, the dashboard column, and the cascade table. A new child model must declare `onDelete: Cascade` from `Game`.
- Changing retention: update `cleanupChat` or `staleGames.ts`, the [operations runbook](../operations.md), the README's cleanup paragraph and the [retention table](#retention-at-a-glance).
- Changing join codes: keep the alphabet free of look-alikes, and update every place that hard-codes 6 (see Limits).
- A new stale-activity signal: add it to `findStaleUnfinishedGames` and a case in `staleGames.test.ts`.
