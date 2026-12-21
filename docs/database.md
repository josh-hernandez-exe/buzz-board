# Database reference

How Buzz Board stores its data: every table, how the tables relate, which code reads and writes them, and the history of the migrations that built the schema. The schema is [prisma/schema.prisma](../prisma/schema.prisma); the SQL that creates it is in [prisma/migrations/](../prisma/migrations). This page explains them.

**This page is kept in sync with the schema.** Adding a migration means updating it in the same change (see [Adding a migration](#adding-a-migration)). A unit test, [docs.test.ts](../tests/unit/docs.test.ts), fails when a model, a column, an enum value or a migration is missing here.

Related: [subsystem documents](./systems/README.md) (how each part of the code uses these tables), [data and auth flows](./data-and-auth-flows.md) (the same tables seen as user journeys), [game flow](./game-flow/README.md) (what the data means during play).

## Contents

- [Where data lives](#where-data-lives)
- [How the code reaches the database](#how-the-code-reaches-the-database)
- [Live query efficiency](#live-query-efficiency)
- [Relationships](#relationships)
- [Conventions](#conventions)
- [Tables](#tables)
- [Enums](#enums)
- [How the tables work together](#how-the-tables-work-together)
- [Migrations](#migrations)

## Where data lives

| Store | Holds | Source of truth? |
| --- | --- | --- |
| **PostgreSQL** (via Prisma, `DATABASE_URL`) | Everything on this page: accounts, games, players, scores, buzzes, chat, mode state | **Yes.** Every durable fact is here |
| **Redis** (`KV_URL`) | Change notifications ("this game changed") and rate-limit counters | **No.** It carries no game data and is never the only record of anything. Rate limits let requests through while Redis is down; live views fall back to polling the database. See [live updates](./systems/live-updates.md) |
| **Browser** (cookies, local storage) | The player's credential (an `HttpOnly` cookie; `localStorage` only as a fallback) and the current game scope, the question library | Not authoritative; see [auth and identity](./systems/auth-and-identity.md) and [question bank](./systems/question-bank-and-media.md) |

The 21 tables fall into six groups, all hanging off `Game`:

```mermaid
flowchart LR
  subgraph Identity["Accounts (NextAuth)"]
    User
    Account
    Session
    VerificationToken
  end
  subgraph Core["Game and people"]
    Game
    GameTeam
    GameUser
    GameAdmin
    GameInvite
  end
  subgraph Scoring["Scores and receipts"]
    Scoreboard
    ScoreboardState
    GameOperation
    ScoreEffect
  end
  subgraph Buzzing["Buzzer"]
    BuzzClaim
    BuzzQueueEntry
    BuzzerHistory
  end
  subgraph Talk["Chat"]
    ChatChannel
    ChatMessage
    ChatMute
  end
  subgraph Modes["Game modes"]
    GameMode
    TeamAnswer
  end
  User --> Game
  Game --> Core
  Game --> Scoring
  Game --> Buzzing
  Game --> Talk
  Game --> Modes
```

## How the code reaches the database

```mermaid
flowchart LR
  Schema["prisma/schema.prisma"] -->|"bun db:generate (also on install)"| Gen["src/generated/prisma (git-ignored)"]
  Gen --> Db["db in src/server/db/index.ts"]
  Db -->|"pgAdapter(DATABASE_URL)"| Pool["pg pool, in the server process"]
  Pool --> PG[("PostgreSQL")]
  Config["prisma.config.ts"] -->|"DATABASE_URL"| CLI["prisma CLI: migrate, studio"]
  CLI --> PG
```

- **Prisma 7, pinned.** `prisma`, `@prisma/client` and `@prisma/adapter-pg` are pinned to the same exact version in [package.json](../package.json). Upgrade them together, then rerun the unit and integration tests and a [load run](./operations.md#load-runner): the [game transactions](./systems/game-transactions.md#the-connection-pool) checklist lists what depends on them. [prisma.config.ts](../prisma.config.ts) hides the CLI's "update available" notice.
- **Generated client.** The `prisma-client` generator writes TypeScript to `src/generated/prisma`. The folder is git-ignored and rewritten by `bun db:generate`. `bun install`, `bun db:migrate` and `bun db:push` run it too, through `postinstall` and `post*` scripts in [package.json](../package.json), because Prisma 7's `migrate dev` and `db push` no longer generate the client. ESLint and Prettier skip the folder.
- **Relation reads.** `relationJoins` is enabled on the generator, not the database. PostgreSQL can use a single joined statement for nested selections; this can also affect queries that omit the strategy. State, chat summary, status, channel and author reads explicitly request `join`. Regenerate the client on upgrade or rollback. There is no DDL or migration for the generator or the optional settings below. See the [measurement contract](./live-usage-spec.md).
  - Server code imports `@/generated/prisma/client` (`PrismaClient`, `Prisma`, model types).
  - Code that can reach the browser imports `@/generated/prisma/enums` for enum values and `@/generated/prisma/browser` for model types: the full client pulls in Node-only code.
- **Connection mode.** A `prisma+postgres:` URL from Prisma Postgres uses Prisma 7's `accelerateUrl` option. Ordinary `postgres://` and `postgresql://` URLs use the `pg` driver adapter, with no query engine binary or process. `DEV_DATABASE_URL`, when set, overrides `DATABASE_URL` for both the app and Prisma CLI; production leaves it unset. The adapter's pool settings and URL parameters (`connection_limit`, `pool_timeout`, `schema`, `pgbouncer`, `sslmode`) are in [game transactions](./systems/game-transactions.md#the-connection-pool). [Load scaling](./load-scaling.md#prisma-7) has the measured CPU and latency impact.
- **The CLI's settings** are in [prisma.config.ts](../prisma.config.ts): the schema and migrations paths, the development seed (`bun run db:seed`, which Prisma runs only for `prisma db seed`, never for `migrate deploy`, `dev` or `reset`; see [sample games](./systems/auth-and-identity.md#sample-games)), `DATABASE_URL`, and an optional `SHADOW_DATABASE_URL` for `migrate dev`. It reads `.env` itself as Prisma 6 did, expanding `${VAR}` references; variables already set in the environment (CI, `bun --env-file=...`) win. It reads only `.env`, never `.env.local` or `.env.production`, so production migrations still need `bun --env-file=.env.production`. The schema's `datasource` names only the provider.
- **Raw SQL.** A `$queryRaw` result can't contain a `void` column (Prisma 7 refuses to decode it), so statements run only for their effect, such as `SELECT pg_advisory_xact_lock(...)` or `set_config`, use `$executeRaw`.

## Live query efficiency

The 5.1 optimization release changes **query strategy and request fan-out**, not the relational model. It adds no table, column, enum, index or migration. `Game.settings` continues to store the opt-in chat economy flags, and PostgreSQL remains authoritative. See [the live-usage specification](./live-usage-spec.md) for measurements and [load scaling](./load-scaling.md#live-usage-comparison) for the latency results.

### Before and after

```mermaid
flowchart LR
  subgraph Before["5.0 live-read shape"]
    B1["game state request"] --> B2["nested Prisma reads"]
    B2 --> B3["extra game, queue and winner reads"]
    B1 --> B4["chat/status reads"]
    B4 --> B5["all open channels refresh"]
    B5 --> B6["INCR / EXPIRE per chat limiter key"]
  end
  subgraph After["5.1 live-read shape"]
    A1["game state request"] --> A2["joined snapshot"]
    A2 --> A3["reuse window and queue data"]
    A1 --> A4["shared four-millisecond read groups"]
    A4 --> A5["only active chat channel"]
    A5 --> A6["one Redis EVAL for all limiter keys"]
  end
```

| Area             | 5.0 shape                                                                                                                  | 5.1 shape                                                                                                                                                                                              | Invariant                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nested state     | Prisma could issue additional statements for nested relations, and queue/winner helpers could read the game again          | `relationJoins` plus `relationLoadStrategy: "join"` fetches selected game, roster, score, channel and mode relations in one statement. Helpers reuse the snapshot's `id`, mode, buzzer mode and window | Preserve response shape, relation order, queue/legacy winner rules and score history                                                                                                  |
| Burst fan-out    | A stream change could cause the same game or channel window to be read once per nearly simultaneous viewer                 | [groupReads.ts](../src/server/db/groupReads.ts) coalesces only identical work for a four-millisecond dispatch window                                                                                   | Remove a pending entry before its query starts. Never share personalized authorization or credential results. A request arriving after dispatch must start its own current read       |
| Live chat state  | Viewers requested channel and policy information repeatedly and background UI could refresh channels that were not visible | One joined chat summary carries revisions, policies, active mutes and chat-usage flags, with no message bodies. The UI refreshes only the visible channel; inactive channels get an update indicator   | Membership, role and mute permissions are projected from current rows for every viewer. A closed panel or late response cannot restore removed text                                   |
| Message windows  | A full recent window was fetched after notification                                                                        | Identical channel cursors can share one raw window read, then each viewer is redacted independently. Unchanged revisions and a safe cursor return append-only messages                                 | A changed revision, policy, moderation event, invalid cursor, removal or reconnect gets a complete authorized view                                                                    |
| Chat limiting    | Sender burst, sender minute and game ceilings required multiple Redis commands                                             | One `EVAL` atomically increments all three fixed windows and returns the retry decision                                                                                                                | Expiry still starts only once and is not extended by retries. Redis script internals still execute the increments and expirations; command-count reduction is not a billing guarantee |
| Economy controls | Chat-capable views subscribed by default                                                                                   | Hosts can disable chat, projection and sender names, or keep chat available but on demand                                                                                                              | Settings never delete history and never bypass role or team-channel checks. A preset is not a permission model                                                                        |

### Optimization rules

1. **Optimize statements, not correctness.** Keep the per-request membership and staff checks in place. Never cache credentials, viewer permissions, private messages or another viewer's redacted response in Redis or process memory.
2. **Group interchangeable data, not actors.** A shared game row or channel window is safe only when all viewer-specific filtering, redaction, ownership and moderation decisions happen after the shared read. Do not include the credential lookup in a group.
3. **Reuse a committed snapshot inside one read path.** Pass the game window and mode to buzzer helpers instead of loading `Game` again. Do not reuse the snapshot across notifications or transactions where a commit could have changed it.
4. **Make cursor and revision resets explicit.** Incremental chat reads require both an unchanged modification revision and a valid newest sequence. Falls through to a full refresh when a clear, pin, policy, mute, name, removal or reconnect could make the old view unsafe.
5. **Reduce round trips only on the active privacy path.** Opening a team channel on demand is a deliberate read. Do not add hidden background subscriptions, poll all channels, or treat a hidden tab as a guaranteed savings if the interface still needs that data.
6. **Count client commands and server work separately.** One Lua `EVAL` lowers network round trips but Redis still executes the script's `INCR`, `EXPIRE` and `TTL` commands. Record provider meters independently.
7. **Measure before changing SQL shape.** The isolated [SQL usage lab](./operations.md#sql-usage-lab) must run against disposable loopback services. Record top-level statements, nested statements, latency, correctness and error counts; never profile a hosted shared database.
8. **Treat Prisma upgrades as query-plan changes.** `relationJoins` is a generated-client preview feature, not DDL. Regenerate the client and rerun the integration, browser, build and load gates after Prisma or adapter changes. Roll back the application feature and regenerate the previous client if a provider cannot support the query strategy.

## Relationships

### All tables

Solid lines are real foreign keys. Soft references (an ID stored without a foreign key, on purpose) are listed under [Soft references](#soft-references) and drawn in the group diagrams below.

```mermaid
erDiagram
  User ||--o{ Account : "has"
  User ||--o{ Session : "has"
  User ||--o{ Game : "creates (restrict)"
  User ||--o{ GameAdmin : "staff of"
  User |o--o{ GameUser : "linked player"
  User |o--o{ GameInvite : "issues / uses"
  User |o--o{ GameOperation : "acts"
  Game ||--o{ GameTeam : "has"
  Game ||--o{ GameUser : "has"
  Game ||--o{ GameAdmin : "has"
  Game ||--o{ GameInvite : "has"
  Game ||--o| Scoreboard : "has"
  Game ||--o{ ScoreboardState : "has"
  Game ||--o{ GameOperation : "has"
  Game ||--o{ ScoreEffect : "has"
  Game ||--o{ BuzzClaim : "has"
  Game ||--o{ BuzzQueueEntry : "has"
  Game ||--o| BuzzerHistory : "has"
  Game ||--o{ ChatChannel : "has"
  Game ||--o{ ChatMessage : "has"
  Game ||--o{ ChatMute : "has"
  Game ||--o| GameMode : "has"
  Game ||--o{ TeamAnswer : "has"
  GameTeam |o--o{ GameUser : "members"
  GameTeam |o--o| GameUser : "captain"
  GameTeam |o--o{ ChatChannel : "team channel"
  Scoreboard ||--o{ ScoreboardState : "all states"
  Scoreboard |o--o| ScoreboardState : "current state"
  GameOperation ||--o{ ScoreEffect : "records"
  ChatChannel ||--o{ ChatMessage : "contains"
```

### Identity and access

Who a person is, and what they may do in a game. Players are `GameUser` rows; signed-in people are `User` rows; staff are `GameAdmin` rows (plus the game's creator).

```mermaid
erDiagram
  User {
    string id PK
    string email UK
  }
  Game {
    string id PK
    string createdById FK
  }
  GameAdmin {
    string id PK
    string userId FK
    string gameId FK
    StaffRole role
  }
  GameUser {
    string id PK
    string gameId FK
    string gameTeamId FK
    string userId FK "optional: account link"
    string tokenHash UK "SHA-256 of the player credential"
    datetime removedAt
  }
  GameInvite {
    string id PK
    string gameId FK
    string tokenHash UK
    InvitePurpose purpose
    string targetGameUserId "soft ref"
  }
  User ||--o{ Game : creates
  User ||--o{ GameAdmin : "staff of"
  User |o--o{ GameUser : "linked player"
  Game ||--o{ GameAdmin : has
  Game ||--o{ GameUser : has
  Game ||--o{ GameInvite : has
  GameInvite }o..o| GameUser : "recovery target"
```

### Game, teams and roster

```mermaid
erDiagram
  Game {
    string id PK
    string code UK
    GameStatus status
    PlayerGrouping playerGrouping
    TeamAssignment teamAssignment
    boolean captainsOnly
  }
  GameTeam {
    string id PK
    string gameId FK
    int index "unique per game"
    string captainId FK "unique, optional"
    BuzzerState buzzerState
  }
  GameUser {
    string id PK
    string gameTeamId FK "optional"
    int index
  }
  Game ||--o{ GameTeam : has
  Game ||--o{ GameUser : has
  GameTeam |o--o{ GameUser : members
  GameTeam |o--o| GameUser : captain
```

### Scores and operation receipts

`Scoreboard.currentStateId` is the current score; the other states are the undo and redo history. `ScoreEffect` rows are evidence of what each operation changed and are never summed.

```mermaid
erDiagram
  Scoreboard {
    string id PK
    string gameId UK
    string currentStateId UK "optional"
    json pastStateIds
    json futureStateIds
  }
  ScoreboardState {
    string id PK
    string scoreboardId FK
    json state "team id to score"
  }
  GameOperation {
    string id PK
    string requestId "unique per game"
    string action
    string payloadHash
  }
  ScoreEffect {
    string id PK
    string operationId FK
    string gameTeamId "soft ref"
    float delta
    string scoreboardStateId "soft ref"
  }
  Scoreboard ||--o{ ScoreboardState : "all states"
  Scoreboard |o--o| ScoreboardState : "current"
  GameOperation ||--o{ ScoreEffect : records
  ScoreEffect }o..o| ScoreboardState : "state after"
```

### Buzzer

```mermaid
erDiagram
  Game {
    int buzzerWindow
    int buzzerWindowHigh
    BuzzerMode buzzerMode
    boolean isBuzzerListening
  }
  BuzzClaim {
    string id PK
    int window "unique per game"
    string gameUserId "soft ref"
    string gameTeamId "soft ref"
  }
  BuzzQueueEntry {
    string id PK
    int window
    int position "unique per window"
    BuzzQueueStatus status
  }
  BuzzerHistory {
    string gameId PK
    json past
    json future
  }
  Game ||--o{ BuzzClaim : has
  Game ||--o{ BuzzQueueEntry : has
  Game ||--o| BuzzerHistory : has
```

### Chat

```mermaid
erDiagram
  Game {
    boolean chatEnabled
    int chatProjectionAfterSequence "nullable Everyone cutoff"
    int chatProjectionNamesAfterSequence "nullable names cutoff"
  }
  ChatChannel {
    string id PK
    string key "game or team:id"
    string gameTeamId FK "optional"
    int lastSequence
    int revision
  }
  ChatMessage {
    string id PK
    int sequence "unique per channel"
    string actorKey "player: or staff:"
    string requestId
  }
  ChatMute {
    string id PK
    string actorKey "unique per game"
    datetime until
  }
  Game ||--o{ ChatChannel : has
  GameTeam |o--o{ ChatChannel : "team channel"
  ChatChannel ||--o{ ChatMessage : contains
  Game ||--o{ ChatMute : has
```

### Game modes

```mermaid
erDiagram
  GameMode {
    string id PK
    string gameId UK
    string kind
    string status
    json draft
    json content
    json state
    int step
  }
  TeamAnswer {
    string id PK
    string questionKey
    string gameTeamId "soft ref"
    string text
    int revision
  }
  Game ||--o| GameMode : has
  Game ||--o{ TeamAnswer : has
```

## Conventions

- **IDs** are `cuid()` strings (the exception: `ChatChannel` rows are created by raw SQL with a UUID). Join codes (`Game.code`) are 6-character codes, unique across games.
- **`createdAt` / `updatedAt`** exist on most mutable tables. `updatedAt` is maintained by Prisma (`@updatedAt`) where declared, otherwise by the code that writes the row.
- **Everything cascades from `Game`.** Deleting a game removes all of its rows in every table below. Rows that point to a user, not a game, use `SET NULL` or `CASCADE` as listed in [Deletion behaviour](#deletion-behaviour).
- **Two kinds of writes need the game lock.** Anything that changes game state runs inside `withGameLock` (a transaction holding a row lock on the `Game` row) so writers for one game run one at a time. See [game transactions](./systems/game-transactions.md).
- **Prisma models, SQL names.** Tables and columns generally keep their Prisma names (`"GameUser"`, `"gameTeamId"`), quoted in SQL. The exceptions are `Game.playerGrouping`, mapped to the existing SQL column `format`, and `PlayerGrouping`, mapped to the existing PostgreSQL enum `"GameFormat"`. These mappings rename the application concept without changing stored data or requiring a SQL migration. Raw SQL must use the physical names and alias returned `format` values as `"playerGrouping"`.

### JSON columns

| Column | Shape | Written by |
| --- | --- | --- |
| `Game.settings` | `{ freezeTeams?: boolean, scoreSteps?: number[], chatOnDemand?: boolean, teamChatOff?: boolean }` ([types.ts](../src/types.ts)). `freezeTeams` locks team switching. `scoreSteps` is the host's **Points per tap** list, 1 to 20 whole numbers from 1 to 1,000,000, sorted and unique, absent to use the game's values. `chatOnDemand` keeps chat in a tab on wide screens. `teamChatOff` denies players team channel access. Both flags default to false when missing. | [rosterService.ts](../src/server/roster/rosterService.ts) (`randomizeTeams`, `setTeamSwitching`), [scoreSteps.ts](../src/server/scores/scoreSteps.ts) (`setScoreSteps`), [chatService.ts](../src/server/chat/chatService.ts) (`setChatUsage`), copied on duplicate |
| `Game.data`, `GameUser.data`, `GameTeam.data`, `GameAdmin.settings` | `{}` | Reserved. No current code writes them; they default to `{}` |
| `ScoreboardState.state` | `{ "<gameTeamId>": number }`: one score per scoring unit | [scoreService.ts](../src/server/scores/scoreService.ts) (also for mode points, which go through the same writer) |
| `Scoreboard.pastStateIds`, `futureStateIds` | `string[]` of `ScoreboardState.id`, oldest first | [scoreService.ts](../src/server/scores/scoreService.ts); emptied by the score-history barrier in [gameKit.ts](../src/server/modes/gameKit.ts) when a mode awards points |
| `GameOperation.result` | Small committed-result summary (for retries and audit); never message bodies or tokens | Each service that writes a receipt |
| `BuzzerHistory.past`, `future` | Stacks of host buzzer actions (capped at `BUZZER_HISTORY_LIMIT`) | [buzzerService.ts](../src/server/buzzer/buzzerService.ts) |
| `GameMode.draft`, `content`, `state`, `history` | Mode-specific; validated by each mode's Zod schema in `src/utils/<mode>/content.ts` | [gameKit.ts](../src/server/modes/gameKit.ts) |

### Soft references

A few columns hold another table's ID **without a foreign key**. That is deliberate: the row is evidence of something that happened, and must survive the thing it points to being moved or deleted.

| Column | Points at | Why it has no foreign key |
| --- | --- | --- |
| `BuzzClaim.gameUserId`, `gameTeamId` | `GameUser`, `GameTeam` | The record of who won a buzz stays true after a player moves or is removed |
| `BuzzQueueEntry.gameUserId`, `gameTeamId` | `GameUser`, `GameTeam` | Same; queue rows are never deleted so buzzer history can restore any status |
| `ScoreEffect.gameTeamId`, `scoreboardStateId` | `GameTeam`, `ScoreboardState` | Score evidence survives the team being removed |
| `TeamAnswer.gameTeamId`, `savedById` | `GameTeam`, `GameUser` | A quiz answer stays as evidence if the team is deleted |
| `GameInvite.targetGameUserId` | `GameUser` | A recovery link names the player it restores |
| `ChatMessage.actorKey`, `ChatMute.actorKey`, `ChatMessage.removedById`, `ChatMute.createdById` | `player:<GameUser.id>`, `staff:<User.id>` | Derived by the server; a removed player's messages keep their author key |
| `ScoreboardState.state` keys, `Scoreboard.pastStateIds` / `futureStateIds` values | `GameTeam.id`, `ScoreboardState.id` | Stored inside JSON |

### Uniqueness and idempotency keys

Unique constraints are how the database itself enforces the rules. Each is the "only one" guarantee behind a feature.

| Constraint | Guarantees |
| --- | --- |
| `Game.code` | A join code identifies one game |
| `Game(createdById, creationRequestId)` | A retried "create game" returns the same game |
| `GameTeam(gameId, index)` | Team numbers are unique within a game |
| `GameTeam.captainId` | A player captains at most one team |
| `GameUser.tokenHash` | A player credential identifies one player; only its hash is stored |
| `GameAdmin(userId, gameId)` | One staff role per person per game |
| `GameInvite.tokenHash` | An invite link maps to one invite |
| `GameOperation(gameId, requestId)` | A retried command is applied once |
| `ScoreEffect(operationId, gameTeamId)` | One effect per scoring unit per operation |
| `BuzzClaim(gameId, window)` | One winner per buzzer window |
| `BuzzClaim(gameId, requestId)`, `BuzzQueueEntry(gameId, requestId)` | A retried buzz is applied once |
| `BuzzQueueEntry(gameId, window, position)` | Queue positions are unique per question |
| `ChatChannel(gameId, key)` | One game channel, and one channel per team |
| `ChatMessage(channelId, sequence)` | Messages in a channel are strictly ordered; the Everyone projection and clear-history cutoffs use this order, not wall-clock time |
| `ChatMessage(gameId, actorKey, requestId)` | A retried chat send returns the same message |
| `ChatMute(gameId, actorKey)` | One mute row per person per game |
| `GameMode.gameId` | One game mode per game |
| `TeamAnswer(gameId, questionKey, gameTeamId)` | One answer per team per question |
| `Scoreboard.gameId`, `Scoreboard.currentStateId` | One scoreboard per game; a state is current for one scoreboard |
| `Account(provider, providerAccountId)`, `User.email`, `Session.sessionToken` (a hash), `VerificationToken.token` | NextAuth identities |

### Deletion behaviour

| Relationship | On delete | Notes |
| --- | --- | --- |
| `Game` → every game-owned table | **Cascade** | Deleting a game removes everything. Only the owner can ([staff and invites](./systems/staff-and-invites.md)) |
| `Game.createdBy` → `User` | **Restrict** | A user who owns games cannot be deleted |
| `GameTeam` → `GameUser` (member) | **Cascade** | The app moves players off a team (`gameTeamId = null`) before deleting it, so players are recovered, not deleted. The cascade is the backstop |
| `GameTeam` → `ChatChannel` | **Cascade** | A team's chat goes with the team |
| `GameTeam.captainId` → `GameUser` | **Set null** | Captains are repaired after every membership change |
| `GameUser.userId` → `User` | **Set null** | A player outlives the account they were linked to |
| `GameAdmin.userId`, `Account.userId`, `Session.userId` → `User` | **Cascade** | |
| `GameOperation.actorUserId`, `GameInvite.issuedById` / `usedById` → `User` | **Set null** | Audit rows survive the person |
| `ScoreEffect.operationId` → `GameOperation` | **Cascade** | |
| `Scoreboard.currentStateId` → `ScoreboardState` | **Set null** | |
| `ChatMessage.channelId` → `ChatChannel`, `ScoreboardState.scoreboardId` → `Scoreboard` | **Cascade** | |

## Tables

Each section lists every column. "Written by" names the code that changes the table; reads are everywhere and not listed. Column names are in backticks so the sync test can find them.

### Accounts (NextAuth)

NextAuth's Prisma adapter owns `Account`, `Session` and `VerificationToken` ([config.ts](../src/server/auth/config.ts)). Sign-in providers are Discord and Google, each enabled only when its client ID and secret are set. Sessions are database sessions: a `Session` row per signed-in browser.

### User

A signed-in person (host, co-host, moderator, or a player who signed in). Guests who never sign in have no `User` row; they exist only as `GameUser`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | `cuid()` |
| `name` | `String?` | From the provider |
| `email` | `String?` unique | Dev accounts use `*@dev-login.buzz-board.invalid` |
| `emailVerified` | `DateTime?` | Adapter field |
| `image` | `String?` | Avatar URL |
| `createdAt`, `updatedAt` | `DateTime` | |

Relations: `Account[]`, `Session[]`, `Game[]` (as creator), `GameUser[]`, `GameAdmin[]`, `GameOperation[]`, issued and used `GameInvite[]`. Written by the adapter on first sign-in and by [devLogin.ts](../src/server/auth/devLogin.ts) (development only).

### Account

An OAuth identity linked to a `User`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `userId` | `String` FK → `User` | Cascade |
| `type`, `provider`, `providerAccountId` | `String` | Unique together: `(provider, providerAccountId)` |
| `refresh_token`, `access_token`, `id_token` | `String?` | Provider tokens |
| `expires_at`, `refresh_token_expires_in` | `Int?` | |
| `token_type`, `scope`, `session_state` | `String?` | |

Index: `userId`.

### Session

A signed-in browser session.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `sessionToken` | `String` unique | SHA-256 (hex) of the value in the session cookie. [The Auth.js adapter wrapper](../src/server/auth/sessionAdapter.ts) hashes on every read and write, so the cookie is never stored |
| `userId` | `String` FK → `User` | Cascade; indexed |
| `expires` | `DateTime` | Dev sessions last 12 hours |

### VerificationToken

| Column | Type | Notes |
| --- | --- | --- |
| `identifier` | `String` | |
| `token` | `String` unique | Also unique with `identifier` |
| `expires` | `DateTime` | |

Required by the adapter for email sign-in. No email provider is configured, so nothing writes it today.

### Game

One game (a quiz night, a classroom round). The row the game lock is taken on; almost every other table points to it.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `name` | `String` | |
| `code` | `String(6)` unique | Join code, upper case |
| `playerGrouping` | `PlayerGrouping` | `individual` or `team` (default `team`), stored in the SQL column `format`. In an individual game every player gets a backing `GameTeam` |
| `status` | `GameStatus` | `lobby` (default) → `running` → `finished`; see [game lifecycle](./systems/game-lifecycle.md) |
| `finishedAt` | `DateTime?` | Set on finish; reopening is allowed for 24 hours |
| `joiningOpen` | `Boolean` | Default `true`. Joining also requires status ≠ `finished` |
| `teamAssignment` | `TeamAssignment` | `auto` (default), `choose` or `staff`: how a new player gets a team |
| `isBuzzerListening` | `Boolean` | Is the buzzer open right now |
| `buzzerWindow` | `Int` | The current buzzer window (question). A new one starts on Next question, on a buzzing-mode change, when the buzzer opens in first-buzz mode, and when it opens in queue mode after a correct answer. Undo restores an earlier number |
| `buzzerWindowHigh` | `Int` | Highest window ever used; new windows are numbered above it so undo never reuses a number |
| `buzzerMode` | `BuzzerMode` | `first` (default) or `queue` |
| `chatEnabled` | `Boolean` | Chat is off until a host turns it on |
| `chatProjectionAfterSequence` | `Int?` | Null (default): no public chat. Otherwise the last Everyone sequence excluded when projection was enabled, or when chat was last disabled. Independent of `chatEnabled`; both gates must be open |
| `chatProjectionNamesAfterSequence` | `Int?` | Null (default): projected Everyone messages show the sender as "Player N" (plus the team in a team game). Otherwise the last Everyone sequence at the moment a host chose display names; only later messages show the sender's display name. Turning names off sets it back to null at once |
| `captainsOnly` | `Boolean` | Team games only: only each team's captain may buzz and save answers |
| `creationRequestId` | `String(64)?` | Client-supplied ID that makes a retried create return the same game; unique per creator. The dev seed's sample games use `__dev_sample__<key>` ([sample games](./systems/auth-and-identity.md#sample-games)) |
| `settings` | `Json` | See [JSON columns](#json-columns) |
| `data` | `Json` | Reserved |
| `createdById` | `String` FK → `User` | The **owner**. Restrict on delete |
| `createdAt`, `updatedAt` | `DateTime` | |

Unique: `code`; `(createdById, creationRequestId)`. Written by [gameService.ts](../src/server/games/gameService.ts) (create, finish, reopen, joining, assignment, duplicate, delete), [buzzerService.ts](../src/server/buzzer/buzzerService.ts) (buzzer fields), [captains.ts](../src/server/roster/captains.ts) (`captainsOnly`), [chatService.ts](../src/server/chat/chatService.ts) (`chatEnabled`, `chatProjectionAfterSequence`, `chatProjectionNamesAfterSequence`), [gameKit.ts](../src/server/modes/gameKit.ts) (a mode start sets a lobby game to running).

### GameUser

A participant in one game: a player. Guests and signed-in players are both `GameUser` rows; a signed-in player's row has `userId` set.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade; indexed |
| `gameTeamId` | `String?` FK → `GameTeam` | Cascade; indexed. Null while waiting for a team |
| `userId` | `String?` FK → `User` | Set null; indexed. Set only when a player links their account |
| `name` | `String` | Display name (nickname) |
| `index` | `Int` | Player number within the game, assigned at join (`max + 1`) |
| `tokenHash` | `String` unique | SHA-256 (hex) of the player's bearer credential. The credential itself is shown once, when it is issued, and never stored; see [`hashToken`](../src/server/utils/tokenHash.ts). Replaced on removal, recovery and when a saved account resumes the player. Stops working once the game has been finished for longer than the reopen window |
| `allowSelfRename` | `Boolean` | Staff can lock the player's own renaming |
| `nameVersion` | `Int` | Incremented on every rename so an older edit is refused |
| `removedAt` | `DateTime?` | Set when staff remove the player; their credential stops working |
| `data` | `Json` | Reserved |
| `createdAt`, `updatedAt` | `DateTime` | |

Relation `captainOf`: the `GameTeam` this player captains. Written by [gameService.ts](../src/server/games/gameService.ts) (`joinGame`), [rosterService.ts](../src/server/roster/rosterService.ts) (rename, move, remove), [identityService.ts](../src/server/identity/identityService.ts) (account link, recovery), [captains.ts](../src/server/roster/captains.ts).

### GameTeam

A team in a game, and also the **scoring unit**: scores are kept per `GameTeam`, including a player's backing team in an individual game.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `index` | `Int` | Team number; unique with `gameId` |
| `name` | `String` | |
| `buzzerState` | `BuzzerState` | `available`, `selected` (the buzzing team) or `rejected` |
| `allowMemberRename` | `Boolean` | Staff can lock renaming by members |
| `nameVersion` | `Int` | Rename compare-and-set |
| `captainId` | `String?` unique FK → `GameUser` | Set null. Kept filled whenever the team has members (earliest joined, until staff or the captain choose another) |
| `data` | `Json` | Reserved |
| `createdAt`, `updatedAt` | `DateTime` | |

Written by [gameService.ts](../src/server/games/gameService.ts), [gameAdmin.ts](../src/server/api/routers/gameAdmin.ts) (add, rename, delete team), [rosterService.ts](../src/server/roster/rosterService.ts), [buzzerService.ts](../src/server/buzzer/buzzerService.ts) (`buzzerState`), [captains.ts](../src/server/roster/captains.ts).

### GameAdmin

A helper's role in one game. **The owner is not a stored role**: ownership is `Game.createdById`. (Creating a game also inserts the owner's `GameAdmin` row with the default role, but authority is derived from `createdById`; see [staff and invites](./systems/staff-and-invites.md).)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `userId` | `String` FK → `User` | Cascade; unique with `gameId` |
| `gameId` | `String` FK → `Game` | Cascade; indexed |
| `role` | `StaffRole` | `admin` (shown as "Co-host", default) or `moderator` |
| `settings` | `Json` | Reserved |
| `createdAt`, `updatedAt` | `DateTime` | |

Written by [staffService.ts](../src/server/staff/staffService.ts) and by `createGame`.

### GameInvite

A single-use bearer link. Only a SHA-256 hash of the token is stored, so a leaked database cannot be used to join.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade; indexed with `purpose` |
| `tokenHash` | `String(64)` unique | SHA-256 of the link's token |
| `purpose` | `InvitePurpose` | `staff` or `guestRecovery` |
| `role` | `StaffRole?` | The role a staff invitation grants |
| `targetGameUserId` | `String?` | The player a recovery link restores (soft reference) |
| `issuedById` | `String?` FK → `User` | Set null |
| `createdAt` | `DateTime` | |
| `expiresAt` | `DateTime` | Staff invites: 24 hours. Recovery links: 15 minutes ([capabilities.ts](../src/utils/capabilities.ts)) |
| `revokedAt` | `DateTime?` | |
| `usedAt` | `DateTime?` | Set once, when accepted |
| `usedById` | `String?` FK → `User` | Set null |

Written by [staffService.ts](../src/server/staff/staffService.ts) (staff invites) and [identityService.ts](../src/server/identity/identityService.ts) (recovery links).

### Scoreboard

One per game. It does not hold scores itself; it points at the current `ScoreboardState` and keeps the undo and redo lists.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` unique FK → `Game` | Cascade |
| `currentStateId` | `String?` unique FK → `ScoreboardState` | Set null. **The current scores are this state's `state`** |
| `pastStateIds` | `Json` | Undo list: state IDs, oldest first |
| `futureStateIds` | `Json` | Redo list |
| `createdAt`, `updatedAt` | `DateTime` | |

### ScoreboardState

One snapshot of every team's score.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade; indexed (only for the cascade) |
| `scoreboardId` | `String` FK → `Scoreboard` | Cascade; indexed |
| `state` | `Json` | `{ "<gameTeamId>": score }` |
| `createdAt`, `updatedAt` | `DateTime` | |

A score change appends a new state rather than editing one. Written by [scoreService.ts](../src/server/scores/scoreService.ts) and created empty by `createGame`.

### GameOperation

The **receipt** for one committed game command. A retry with the same `requestId` by the same actor and payload returns the stored `result` instead of applying the command again. It is audit and idempotency storage, not an event log and not a second score total.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `requestId` | `String(64)` | Client-chosen; unique with `gameId` |
| `action` | `String(64)` | e.g. `score.add`, `score.set`, `score.undo`, `score.redo`, `roster.randomizeTeams`, `chat.remove`, `chat.mute`, `chat.unmute`, `chat.clear`, `<mode>.<action>`, `mode.handoff` |
| `actorUserId` | `String?` FK → `User` | Set null |
| `payloadHash` | `String(64)` | SHA-256 of the canonical command payload |
| `result` | `Json` | Small summary returned to retries |
| `createdAt` | `DateTime` | Index with `gameId` |

Written by [scoreService.ts](../src/server/scores/scoreService.ts), [rosterService.ts](../src/server/roster/rosterService.ts), [chatService.ts](../src/server/chat/chatService.ts) (moderation audit; reasons are stripped after 30 days by the cleanup job) and [gameKit.ts](../src/server/modes/gameKit.ts).

### ScoreEffect

Immutable evidence of the score change an operation applied to one scoring unit. Current scores come only from the scoreboard's current state; these rows are never summed.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `operationId` | `String` FK → `GameOperation` | Cascade; unique with `gameTeamId` |
| `gameTeamId` | `String` | The scoring unit. **Soft reference** |
| `delta`, `scoreBefore`, `scoreAfter` | `Float` | Double precision, so legacy fractional balances are recorded exactly |
| `scoreboardStateId` | `String` | The state that was current after the operation. Soft reference |
| `createdAt` | `DateTime` | Index with `(gameId, gameTeamId)` |

### BuzzClaim

The durable record of who won a buzzer window, written in the same transaction that closes listening. Redis is never the only winner record. IDs are the ones at claim time and are soft references.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `window` | `Int` | Unique with `gameId`: **one winner per window** |
| `gameUserId`, `gameTeamId` | `String` | Who buzzed, and for which team |
| `requestId` | `String(64)?` | Unique with `gameId`; retries are no-ops |
| `createdAt` | `DateTime` | |

### BuzzQueueEntry

One team's place in the buzz queue for one question (queue mode). Rows are never deleted, so buzzer history can restore any status.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `window` | `Int` | The question (`Game.buzzerWindow`); indexed with `gameId` |
| `position` | `Int` | Unique with `(gameId, window)` |
| `gameTeamId`, `gameUserId` | `String` | Soft references |
| `status` | `BuzzQueueStatus` | `waiting`, `answering`, `correct`, `wrong`, `skipped` |
| `requestId` | `String(64)?` | Unique with `gameId` |
| `createdAt`, `updatedAt` | `DateTime` | |

### BuzzerHistory

Undo and redo stacks of host buzzer actions, kept off the `Game` row. One row per game.

| Column | Type | Notes |
| --- | --- | --- |
| `gameId` | `String` PK, FK → `Game` | Cascade |
| `past`, `future` | `Json` | Stacks, capped at 50 entries |
| `updatedAt` | `DateTime` | |

### ChatChannel

One game-wide channel, plus one per team in team games. Created on demand.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `key` | `String(64)` | `"game"` or `"team:<gameTeamId>"`; unique with `gameId` |
| `gameTeamId` | `String?` FK → `GameTeam` | Cascade; indexed |
| `staffOnly` | `Boolean` | Only staff can post |
| `slowModeSeconds` | `Int` | Minimum seconds between one person's messages; 0 is off |
| `pinnedMessageId` | `String?` | |
| `lastSequence` | `Int` | Sequence of the newest message |
| `clearedThroughSequence` | `Int` | Messages up to this sequence are hidden by "clear history" |
| `revision` | `Int` | Changes whenever anything visible in the channel changes |
| `modifiedRevision` | `Int` | The revision of the last change other than a new message; lets a viewer fetch only newer messages |
| `createdAt` | `DateTime` | |

### ChatMessage

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade; indexed with `createdAt` |
| `channelId` | `String` FK → `ChatChannel` | Cascade |
| `sequence` | `Int` | Unique with `channelId` |
| `actorKey` | `String(64)` | `player:<gameUserId>` or `staff:<userId>`, derived by the server |
| `requestId` | `String(64)` | Client-chosen; unique with `(gameId, actorKey)` |
| `bodyHash` | `String(64)` | SHA-256 of the body, so a reused request ID cannot change the text |
| `body` | `String?` | Cleared on removal and on expiry; there is no restore |
| `createdAt` | `DateTime` | |
| `removedAt`, `removedById` | `DateTime?`, `String?` | Moderation removal |
| `expiredAt` | `DateTime?` | Set when cleanup removed the body after the retention period |

### ChatMute

A game-wide chat mute. No row means not muted. Muting never affects buzzing or scores.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `actorKey` | `String(64)` | Unique with `gameId` |
| `until` | `DateTime?` | Null lasts until unmuted |
| `createdById` | `String` | Staff who muted |
| `createdAt` | `DateTime` | |

### GameMode

An optional integrated game mode (Ranked Answers, Category Grid or Sequential Quiz) for one game. The draft is edited freely; starting freezes it into `content`, and play advances `state`. Ending hands the room back to basic controls for good; scores, roster and chat are unaffected.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` unique FK → `Game` | Cascade: one mode per game |
| `kind` | `String(32)` | `rankedAnswers`, `categoryGrid` or `sequentialQuiz` |
| `status` | `String(16)` | `draft` (default), `running` or `ended` |
| `draft` | `Json` | The editable setup |
| `draftRevision` | `Int` | Bumped on every draft save so two editors cannot overwrite each other |
| `content` | `Json?` | The draft as frozen at start |
| `state` | `Json?` | Play state |
| `history` | `Json` | Earlier states with the points each step awarded, for "undo last" |
| `step` | `Int` | Bumped on every change while running; actions name the step they saw |
| `startedAt`, `endedAt` | `DateTime?` | |
| `createdAt`, `updatedAt` | `DateTime` | |

See [Game Kit](./systems/game-kit.md).

### TeamAnswer

Sequential Quiz: one team's (or individual's) typed answer to one question. Replaced in place until the host locks answers; each team has its own row, so teams never wait for each other. Private to the team and to owners and co-hosts.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `String` PK | |
| `gameId` | `String` FK → `Game` | Cascade |
| `questionKey` | `String(140)` | `"<position>:<questionId>"`, so a question that appears twice gets two answers |
| `gameTeamId` | `String` | The scoring unit; soft reference. Unique with `(gameId, questionKey)` |
| `text` | `String(500)` | |
| `revision` | `Int` | Bumped on every save; a stale save from a teammate is refused |
| `savedById` | `String` | Player who saved last (soft reference) |
| `createdAt`, `updatedAt` | `DateTime` | |

## Enums

### PlayerGrouping

How players compete, independently of the optional `GameMode`: individually or as teams. Prisma maps this enum to the existing PostgreSQL type `"GameFormat"`; its values and the `team` default are unchanged.

| Value | Meaning |
| --- | --- |
| `individual` | Each player is their own scoring unit (a backing `GameTeam` is created per player) |
| `team` | Players belong to shared teams |

### GameStatus

| Value | Meaning |
| --- | --- |
| `lobby` | Created, not yet played. Opening the buzzer (or starting a mode) starts the game |
| `running` | Live |
| `finished` | Joining and play are closed; can be reopened for 24 hours |

### TeamAssignment

| Value | Meaning |
| --- | --- |
| `auto` | A new player is placed on the team with the fewest players |
| `choose` | The player picks a team |
| `staff` | Staff assign players to teams |

### BuzzerMode

| Value | Meaning |
| --- | --- |
| `first` | The first buzz wins the window (default) |
| `queue` | Every buzz queues in order and the host works through it |

### BuzzerState

The per-team state of the buzzer on `GameTeam.buzzerState`.

| Value | Meaning |
| --- | --- |
| `available` | The team may buzz |
| `selected` | The team's buzz is the one being answered |
| `rejected` | The team answered wrong or was passed over this question |

### BuzzQueueStatus

| Value | Meaning |
| --- | --- |
| `waiting` | In the queue |
| `answering` | Currently being asked |
| `correct` | Answered correctly |
| `wrong` | Answered wrongly |
| `skipped` | Passed over |

### StaffRole

| Value | Meaning |
| --- | --- |
| `admin` | Shown as "Co-host": runs the game like the owner |
| `moderator` | Moves players and moderates names and chat; no gameplay controls |

### InvitePurpose

| Value | Meaning |
| --- | --- |
| `staff` | Grants a staff role to the signed-in account that accepts it |
| `guestRecovery` | Reissues a lost guest's access (organiser-assisted recovery) |

## How the tables work together

### Creating a game

One transaction in `createGame` creates the whole starting shape. A retried request (same `creationRequestId`) returns the first game instead.

```mermaid
flowchart TD
  Req["createGame(ownerId, requestId)"] --> Tx{{One transaction}}
  Tx --> G[Game: status lobby, new join code]
  G --> A["GameAdmin: owner's row"]
  G --> SB[Scoreboard]
  G --> T["GameTeam x N (team games)"]
  SB --> S0["ScoreboardState: empty state"]
  S0 -->|currentStateId| SB
  G -.optional.-> M["GameMode: draft"]
```

### A player joins

```mermaid
flowchart TD
  Join["joinGame(code, nickname, resume?)"] --> Known{"resuming, and the hash of the credential\n(the httpOnly cookie) matches a GameUser\nin this game, and the game was not\nfinished over 24 hours ago?"}
  Known -- yes --> Resume[Return the same player: resume]
  Known -- no --> Lock[[withGameLock]]
  Lock --> Open{"status is not finished\nand joiningOpen?"}
  Open -- no --> Refuse[Refuse]
  Open -- yes --> Grouping{"Player grouping"}
  Grouping -- individual --> Backing["Create a backing GameTeam\nnamed after the player"]
  Grouping -- team --> Assign{teamAssignment}
  Assign -- auto --> Least[Pick the least populated team]
  Assign -- "choose / staff" --> None["gameTeamId stays null"]
  Backing --> Row["Create GameUser: index = max + 1,\nstore the hash of a new token"]
  Least --> Row
  None --> Row
  Row --> Cap["repairCaptains: fill\nGameTeam.captainId"]
```

The player's credential is a random token that is shown once; `GameUser.tokenHash` holds its SHA-256, so a copy of the database cannot be used to play as anyone. The server hands the credential to the browser as an `HttpOnly` cookie. There is no account. Linking to an account later sets `GameUser.userId`. Removal sets `removedAt` and replaces the hash so the old credential is dead. Full detail: [roster and teams](./systems/roster-and-teams.md), [auth and identity](./systems/auth-and-identity.md).

### Who may act: staff, owner and players

Two independent checks run on every request. A person can pass both (a host who also plays), one or neither.

```mermaid
flowchart TD
  subgraph Staff["Staff role: from the signed-in session"]
    U["Session user"] --> Own{"Game.createdById\nequals user?"}
    Own -- yes --> O[Owner: every capability]
    Own -- no --> Row{"GameAdmin row\nfor user and game?"}
    Row -- "role admin" --> C[Co-host]
    Row -- "role moderator" --> Mod[Moderator]
    Row -- no --> NoStaff[Not staff]
  end
  subgraph Player["Player: from the player credential"]
    T["Credential from the httpOnly cookie\n(or the fallback header)"] --> Find{"GameUser with the hash of this credential,\nsame game, removedAt is null,\ngame not finished over 24 hours ago?"}
    Find -- yes --> Pl[Player]
    Find -- no --> NoPlayer[Not a player]
  end
  NoStaff --> Aud
  NoPlayer --> Aud[Neither: audience, public scoreboard only]
```

Both are re-derived from these rows on **every request**, so removing a `GameAdmin` row or setting `GameUser.removedAt` takes effect immediately. The capability table is in [capabilities.ts](../src/utils/capabilities.ts); the details are in [auth and identity](./systems/auth-and-identity.md) and [staff and invites](./systems/staff-and-invites.md).

### Changing a score

```mermaid
flowchart LR
  Cmd["score.add / set / undo / redo\n(requestId)"] --> Lock[[withGameLock]]
  Lock --> Rcpt{"GameOperation exists\nfor requestId?"}
  Rcpt -- "same payload" --> Ret[Return stored result]
  Rcpt -- "different payload" --> Rej[Refuse]
  Rcpt -- none --> New["Append ScoreboardState"]
  New --> Ptr["Scoreboard: currentStateId,\npastStateIds, futureStateIds"]
  Ptr --> Op["GameOperation receipt"]
  Op --> Eff["ScoreEffect per changed team"]
```

Current scores always come from `Scoreboard.currentState.state`. Undo moves the pointer back along `pastStateIds` and pushes the old state onto `futureStateIds`; a new change clears the redo list. Game modes award points through the same writer, in the same transaction as their own state change, and then empty both lists (the *score-history barrier*): the scoreboard's undo cannot step back into points a mode gave, because that would change scores without the mode's board. Earlier states stay stored; they just are not undoable. See [scores and scoreboard](./systems/scores-and-scoreboard.md).

### Buzzing

| Step | First mode | Queue mode |
| --- | --- | --- |
| Host opens the buzzer | `isBuzzerListening` = true and a `lobby` game becomes `running`. The previous winner (`selected`) becomes `rejected`, and `Game.buzzerWindow` gets a new number (`buzzerWindowHigh` tracks the highest) | `isBuzzerListening` = true. The window stays the same while the queue is being worked through, so late buzzes join the back. After a correct answer, every team goes back to `available` and a new window starts |
| A player buzzes | One `BuzzClaim` for `(gameId, window)` and listening closes, in one transaction; the winning team becomes `selected` | A `BuzzQueueEntry` at the next `position`, `waiting`; the first becomes `answering`/`selected` |
| Host marks it | Correct: scores change; wrong: reopening the buzzer for others makes the team `rejected` | Entry becomes `correct`, `wrong` or `skipped` and the next one moves up |
| Host moves on | Next question: every team back to `available`, a new window, buzzer closed | Same |
| Host undoes | `BuzzerHistory.past` is popped and a snapshot restored; `future` allows redo | Same; queue rows are never deleted, only their `status` changes |

See [buzzer](./systems/buzzer.md).

### Chat

`ChatChannel` rows are created on demand (one `game` channel, one `team:<id>` channel per team). A send inserts a `ChatMessage` with the next `sequence` and bumps the channel's `revision` and `lastSequence`; a moderation action bumps `revision` and `modifiedRevision` and writes a `GameOperation` audit row. The hourly cleanup job erases bodies older than the retention period and deletes expired `ChatMute` rows. See [chat](./systems/chat.md).

### Game modes

A game has at most one `GameMode`. The host edits `draft`; **start** freezes it into `content`, creates the first `state` and (for a lobby game) sets `Game.status` to `running`; each host action appends to `history`, bumps `step`, writes a `GameOperation` and, when points are awarded, adds a `ScoreboardState` and empties the scoreboard's undo and redo lists in the same transaction. Sequential Quiz also reads and writes `TeamAnswer`. See [Game Kit](./systems/game-kit.md).

### Deleting a game

Only the owner can delete. Deleting the `Game` row cascades to every table in this document except the NextAuth tables and `User`. Evidence rows with soft references (`BuzzClaim`, `ScoreEffect`, `TeamAnswer`) go with the game because they belong to it; they only survive teams and players being moved or removed.

## Migrations

### History

Migrations are applied in folder-name order. `0_init` is the baseline: exactly what `prisma db push` had produced before migrations existed. Existing deployments mark it as applied with `bun db:baseline` (see the [README](../README.md#development-setup)). All later migrations are additive except `20261213010000_hashed_credentials`, which renames a column and rewrites two columns in place (see the history below).

| Migration | Adds | Existing data | Documented in |
| --- | --- | --- | --- |
| `0_init` | `User`, `Account`, `Session`, `VerificationToken`, `Game`, `GameUser`, `GameTeam`, `GameAdmin`, `Scoreboard`, `ScoreboardState`; enums `GameFormat`, `BuzzerState` | Baseline | [scores](./systems/scores-and-scoreboard.md), [auth](./systems/auth-and-identity.md) |
| `20261020120000_score_operations` | `GameOperation`, `ScoreEffect`: receipts and score evidence | None needed | [game transactions](./systems/game-transactions.md), [scores](./systems/scores-and-scoreboard.md) |
| `20261020130000_buzz_claims` | `BuzzClaim`; `Game.buzzerWindow` | None needed | [buzzer](./systems/buzzer.md) |
| `20261020140000_game_lifecycle` | Enums `GameStatus`, `TeamAssignment`; `Game.status`, `finishedAt`, `joiningOpen`, `teamAssignment`, `creationRequestId`; unique `(createdById, creationRequestId)` | Existing games become `running` with `choose` assignment; the column defaults are then switched so only new games start in `lobby` with `auto` | [game lifecycle](./systems/game-lifecycle.md) |
| `20261020150000_staff_roles_invites` | Enums `StaffRole`, `InvitePurpose`; `GameAdmin.role`; `GameInvite` | Existing `GameAdmin` rows default to `admin` (co-host) | [staff and invites](./systems/staff-and-invites.md) |
| `20261020160000_roster_identity` | `GameTeam.allowMemberRename`, `nameVersion`; `GameUser.allowSelfRename`, `nameVersion`, `removedAt` | Defaults: renaming allowed, version 0, not removed | [roster and teams](./systems/roster-and-teams.md) |
| `20261020170000_chat` | `Game.chatEnabled`; `ChatChannel`, `ChatMessage`, `ChatMute` | Chat stays off for existing games | [chat](./systems/chat.md) |
| `20261021120000_game_mode` | `GameMode` | None needed | [Game Kit](./systems/game-kit.md) |
| `20261021170000_buzzer_queue_history` | Enums `BuzzerMode`, `BuzzQueueStatus`; `Game.buzzerMode`, `buzzerWindowHigh`; `BuzzQueueEntry`, `BuzzerHistory` | `buzzerWindowHigh` is set to `buzzerWindow` so no earlier window number is reused | [buzzer](./systems/buzzer.md) |
| `20261022010000_team_answers` | `TeamAnswer` | None needed | [Game Kit](./systems/game-kit.md), [Sequential Quiz](./game-flow/sequential-quiz-mode.md) |
| `20261023010000_team_captains` | `Game.captainsOnly`; `GameTeam.captainId` (unique, `ON DELETE SET NULL`) | Every existing team game gets a captain per team: the earliest-joined current member | [roster and teams](./systems/roster-and-teams.md), [team captains](./game-flow/team-captains.md) |
| `20261027010000_chat_modified_revision` | `ChatChannel.modifiedRevision` | Set to `revision`, so the first fetch after the upgrade is always a full one | [chat](./systems/chat.md) |
| `20261028010000_foreign_key_indexes` | Indexes on `Account.userId`, `ChatChannel.gameTeamId`, `GameAdmin.gameId`, `GameUser.gameId` / `gameTeamId` / `userId`, `ScoreboardState.gameId` / `scoreboardId`, `Session.userId` | None | This page |
| `20261213010000_hashed_credentials` | Renames `GameUser.token` to `tokenHash` (and its unique index); `Session.sessionToken` now holds a hash | Every existing value is replaced by its SHA-256 in the same migration, so credentials already in browsers keep working. **Irreversible**: the original values are gone, and code from before it cannot use the upgraded database (it reads `GameUser.token`, which no longer exists). The only fallback is restoring the pre-release backup, see the [Vercel migration plan](./vercel-migration-plan.md#the-credential-migration-cannot-be-rolled-back) | [auth and identity](./systems/auth-and-identity.md), [roster and teams](./systems/roster-and-teams.md) |
| `20261214010000_chat_projection` | Adds nullable `Game.chatProjectionAfterSequence` | Null in every existing game: no old chat becomes public | [chat](./systems/chat.md) |
| `20261215010000_chat_projection_names` | Adds nullable `Game.chatProjectionNamesAfterSequence` | Null in every existing game: projected senders stay anonymous ("Player N") until a host chooses names | [chat](./systems/chat.md) |

### Adding a migration

1. Change [schema.prisma](../prisma/schema.prisma). Give every new model and non-obvious column a `///` comment; those comments are the source of the notes on this page.
2. Create the migration against your development database: `bun db:migrate --name describe_the_change`. Read the generated SQL. Keep it **additive** and add a backfill `UPDATE` where existing rows need a value other than the new column's default (see `team_captains` and `chat_modified_revision`). Never edit a migration that has shipped.
3. **Update this page in the same change:**
   - the [relationship diagrams](#relationships) if tables or foreign keys changed,
   - the model's section under [Tables](#tables), with **every** new column in a backticked table row, or the new [enum](#enums) value,
   - the [conventions](#conventions) tables (JSON columns, soft references, uniqueness keys, deletion behaviour) if they apply,
   - a row in the [migration history](#history), using the migration's folder name,
   - [How the tables work together](#how-the-tables-work-together) if a flow changes.
4. Update the [subsystem documents](./systems/README.md#keeping-the-documents-in-sync) that use the changed tables, and [data and auth flows](./data-and-auth-flows.md) if who can see or change data changes.
5. Run `bun run test` (the docs test fails when this page is out of date) and `bun run test:integration` ([migrations.test.ts](../tests/integration/migrations.test.ts) proves the migrations match the schema, deploy to an empty database and upgrade a populated one).
6. State the schema impact and how to roll back in the pull request, and follow the [deployment steps](../README.md#deployment) before a hosted database is migrated.
