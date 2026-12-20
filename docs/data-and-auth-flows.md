# Data and auth flows

How people get into a game and what each action reads and writes, from a data and auth point of view. Read it with [the database reference](./database.md) (tables and columns), the [system docs](./systems/README.md) (how each part works) and the [game flow docs](./game-flow/README.md) (what the host and players see).

Keep this page in step with the code: [Documentation stays in sync with the code](../.github/copilot-instructions.md#documentation-stays-in-sync-with-the-code).

## Contents

- [Who is who](#who-is-who)
- [How a request is authenticated](#how-a-request-is-authenticated)
- [What each procedure requires](#what-each-procedure-requires)
- [Flows](#flows)
- [Who can do what](#who-can-do-what)
- [Credentials: lifetime, rotation and revocation](#credentials-lifetime-rotation-and-revocation)
- [What leaves the server](#what-leaves-the-server)
- [Things worth knowing](#things-worth-knowing)

## Who is who

There are two kinds of identity and they are independent. One person can have both (a host who also plays from another device), either, or neither.

| Who | Proves who they are with | Verified against | Notes |
| --- | --- | --- | --- |
| **Staff** (owner, co-host, moderator) | A NextAuth session cookie from signing in with Discord or Google | [`Session`](./database.md#session) → [`User`](./database.md#user) | Which role they hold in a game is derived from [`Game.createdById`](./database.md#game) and [`GameAdmin`](./database.md#gameadmin) |
| **Player** (guest) | A random bearer credential for that one player, kept in an `HttpOnly` cookie | [`GameUser.tokenHash`](./database.md#gameuser) (a SHA-256 hash) | No account needed. The credential is the player's identity in that game, and stops working once the game has been finished for more than 24 hours |
| **Audience** | Nothing | Nothing | Sees only the public scoreboard |

A player can optionally be **saved to an account** (`GameUser.userId`), which lets them sign in on another device and get the same player back. Saving never changes the credential and never makes anyone staff. Resuming through the account later does replace it (flow 5).

```mermaid
flowchart LR
  subgraph Account["Signed-in account"]
    U[User] --> S[Session cookie]
  end
  subgraph Guest["Guest player"]
    T["Player credential"]
  end
  S -->|"createdById or GameAdmin row"| Staff["Staff role in one game"]
  T -->|"hash matches GameUser.tokenHash"| Player["Player in one game"]
  U -.->|"optional: GameUser.userId"| Player
  None["Neither"] --> Aud[Audience]
```

## How a request is authenticated

Every tRPC request builds its context in [createTRPCContext](../src/server/api/trpc.ts). It reads the session, then asks [gameAuth](../src/server/auth/game.ts) which game the request is about and who the caller is in it.

```mermaid
sequenceDiagram
  participant B as Browser
  participant T as tRPC route
  participant A as NextAuth auth()
  participant G as gameAuth()
  participant D as Database
  B->>T: Request with session cookie, game id header or cookie, player credential cookie (or header)
  T->>A: Read the session cookie
  A->>D: Session by the hash of the cookie value, with its User
  A-->>T: session.user.id, or no session
  T->>G: Headers and the session user
  G->>D: Game by id
  par Player and staff lookups run together
    G->>D: GameUser by hash of the credential (this game, not removed, not expired)
    G->>D: GameAdmin by userId and gameId
  end
  G-->>T: gameSession = game plus gameUser plus gameAdmin
  T->>T: Procedure middleware decides (see the table below)
```

How `gameAuth` picks the game and the player token:

| Input | Order of precedence |
| --- | --- |
| Game | The route's own `gameId` (server-rendered pages) → header `x-buzz-board-game-id` → cookie `buzz-board-game-id` |
| Player credential | First non-empty of header `x-buzz-board-game-user-token` → `HttpOnly` cookie `buzz-board-game-user-token.<gameId>` → legacy cookie `buzz-board-game-user-token` |

The browser sends the game id **header** on every tRPC call, per tab, so two tabs can be in two different games. The credential normally travels as the per-game `HttpOnly` **cookie**, which the server sets at join time and page scripts cannot read. That cookie also lets a server-rendered page, which cannot read headers, find the right player after the browser joined another game in another tab. The credential header exists only as a fallback for a browser that refuses the cookie. The `buzz-board-game-id` cookie is shared by every tab, so it describes only the most recently opened game. See [auth and identity](./systems/auth-and-identity.md) and the client side in [frontend](./systems/frontend.md).

The staff role is **not stored on the request**. It is recomputed from current rows on every request (`staffRoleFor`):

```mermaid
flowchart TD
  S["session.user.id"] --> O{"equals Game.createdById?"}
  O -- yes --> Owner[owner]
  O -- no --> R{"GameAdmin row for this user and game?"}
  R -- "role admin" --> Co[co-host]
  R -- "role moderator" --> Mo[moderator]
  R -- no --> N[not staff]
```

That is why removing a helper, or setting `GameUser.removedAt`, takes effect on the next request.

## What each procedure requires

Defined in [trpc.ts](../src/server/api/trpc.ts). Routers are assembled in [root.ts](../src/server/api/root.ts). More in [api layer](./systems/api-layer.md).

| Procedure | Requires | Rejects with | Used by |
| --- | --- | --- | --- |
| `publicProcedure` | Nothing | | `public.*` (join, recovery, public scoreboard), chat (resolves its own identity) |
| `protectedUserProcedure` | A valid session | `UNAUTHORIZED` | `user.*` (create, list, delete a game, staff invites), `public.resumeLinked` |
| `protectedGameUserProcedure` | A player token that belongs to the game in scope and is not removed | `UNAUTHORIZED` | `gameUser.*` (self info, rename, change team, buzz, link account), quiz answers |
| `protectedGameStaffProcedure` | Any staff role in the game in scope | `UNAUTHORIZED` | The base for the two below |
| `staffProcedure(capability)` | A staff role whose [capability](#who-can-do-what) includes it | `FORBIDDEN` with the role name | Most of `gameAdmin.*`, chat moderation, mode host actions |
| `protectedGameAdminProcedure` | `staffProcedure("runGame")`: owner or co-host | `FORBIDDEN` | Buzzer, scores, teams, settings, lifecycle |
| `protectedGameGeneralProcedure` | A player **or** a `GameAdmin` row for the game in scope | `UNAUTHORIZED` | `gameGeneral.*`: game state, live stream |

## Flows

Each flow lists the check that guards it and the rows it touches. Steps that change a game run inside [withGameLock](./systems/game-transactions.md), which row-locks the `Game` so concurrent actions are applied one at a time.

### 1. Host signs in

```mermaid
sequenceDiagram
  actor H as Host
  participant P as Next.js page
  participant N as NextAuth
  participant D as Database
  H->>P: Open /dashboard
  P->>N: auth()
  N-->>P: no session
  P-->>H: Redirect to sign in
  H->>N: Sign in with Discord or Google
  N->>D: Find or create User and Account (PrismaAdapter)
  N->>D: Create Session (sessionToken, expires)
  N-->>H: Session cookie
  H->>P: Open /dashboard again
  P->>D: user.game.getAll, games the user created or helps run
```

- **Auth:** database sessions through the Prisma adapter, so a session can be ended server-side by deleting its `Session` row. A provider is enabled only when both its client id and secret are set ([config.ts](../src/server/auth/config.ts)).
- **Data:** `User`, `Account`, `Session`. `VerificationToken` is never used because there is no email sign-in.
- **Local development:** `DEV_LOGIN=1` swaps the provider page for ready-made accounts at `/dev-login`. It creates the same kind of `Session` row (12 hours). `bun run db:seed` gives Dev Host and Dev Host 2 a lobby game of every format, named "Sample · …"; signing in makes none, and the seed refuses production and non-local databases ([sample games](./systems/auth-and-identity.md#sample-games)). It cannot run in production: its files are only routed by `next dev`, `devLoginEnabled()` is false in production and on Vercel, and it answers only to localhost ([devLoginGate.ts](../src/server/auth/devLoginGate.ts)).
- **Redirect safety:** the return path after sign-in must be a same-site path (`safeCallbackPath`).

### 2. Host creates a game

```mermaid
sequenceDiagram
  actor H as Host
  participant R as user.game.create
  participant S as createGame
  participant D as Database
  H->>R: name, playerGrouping, options, requestId
  R->>R: protectedUserProcedure needs a session
  R->>S: ownerId = session user
  S->>D: Retried requestId for this owner? Return that game
  S->>D: One transaction
  Note over S,D: Game (random 6 character code, createdById = owner)<br/>GameAdmin for the owner<br/>Scoreboard and an empty ScoreboardState<br/>GameTeams (team grouping)<br/>GameMode draft (optional)
  S-->>H: The game
```

- **Auth:** any signed-in user can create a game and becomes its owner. Ownership is `Game.createdById`, set once and never moved.
- **Idempotency:** `(createdById, creationRequestId)` is unique, so a retried request returns the existing game instead of a second room. A code collision retries with a new code.
- **Data:** [`Game`](./database.md#game), [`GameAdmin`](./database.md#gameadmin), [`Scoreboard`](./database.md#scoreboard), [`ScoreboardState`](./database.md#scoreboardstate), [`GameTeam`](./database.md#gameteam), optionally [`GameMode`](./database.md#gamemode). With individual player grouping no teams exist yet: each player gets one when they join.
- **Authority:** the owner's `GameAdmin` row is a convenience (the dashboard and the scoreboard page look for it). Authority itself comes from `createdById`.

### 3. A guest joins

```mermaid
sequenceDiagram
  actor P as Player
  participant B as Browser
  participant J as public.joinGame
  participant R as Redis
  participant D as Database
  P->>B: Code and nickname
  B->>J: gameCode, nickname (and resume true when resuming, the cookie goes along)
  J->>R: Rate limit "join" per client address (fails open)
  J->>D: Game by code
  alt No such game
    J->>R: Rate limit "unknownCode"
    J-->>B: Not found
  else Resuming, and the credential matches a player of this game (not removed, not expired)
    J-->>B: Same player, resumed, cookie renewed
  else New player
    J->>D: Lock the game, then check not finished and joining open
    J->>D: Next player number, backing team or auto team, then GameUser with the hash of a new credential
    J->>D: Repair captains
    J-->>B: Set-Cookie httpOnly, gameId and the credential once
    J->>R: Publish game state change
  end
  B->>B: Confirm the cookie holds this player, keep nothing in page storage
  B->>B: Go to /game/gameId/user
```

- **Auth:** none to start. The credential is created here with 32 random bytes (base64url). The server stores only its SHA-256 hash and sets the credential as an `HttpOnly` cookie.
- **Joining signed in does not link the player to the account.** Linking is explicit (flow 5).
- **Placement:** individual player grouping creates a backing `GameTeam` named after the player. Team grouping places the player on the least populated team when `teamAssignment` is `auto`, otherwise leaves them without a team (they choose, or the host moves them).
- **Rate limits** ([rateLimit.ts](../src/server/utils/rateLimit.ts)): 300 joins per minute per address (a venue can share one address), 30 unknown-code attempts per 5 minutes. Signed-in procedures are limited per account instead: `resumeLinked` shares the join budget and `invite.accept` the link-redemption budget (30 per 10 minutes). If Redis is down the limit is skipped rather than blocking a game.
- **Where the credential lives in the browser** ([gameTokenData.ts](../src/app/_hooks/gameTokenData.ts), [game-credential route](../src/app/api/game-credential/route.ts)): in the `HttpOnly` cookie `buzz-board-game-user-token.<gameId>` (`Path=/`, 400 days, `SameSite=Lax`, `Secure` over https), which page scripts cannot read. After a join the page asks `/api/game-credential` whether the cookie holds the new player. If it does, nothing is kept in `localStorage`. If it does not (cookies blocked), the credential falls back to `localStorage` key `buzz-board-game-token-storage` and the request header, as it did before cookies. `buzz-board-game-id` is a plain script-set cookie (24 hours) that only says which game was opened last.
- **Data:** [`GameUser`](./database.md#gameuser), and for individual player grouping a [`GameTeam`](./database.md#gameteam).

### 4. A player comes back on the same device

The join screen asks `public.resumePreview` for every complete code. The server looks for a credential in the cookie and answers only for its holder (a matching game, a player not removed, not expired), then the screen offers **Resume as …**. Accepting calls `joinGame` with `resume: true`, which returns the same player with `resumed: true` before any joining-open or finished check, so a player can always get back into a game that has closed its doors, until the game has been finished for more than 24 hours. Choosing **Join as someone new** never resumes. **Leave this room on this device** clears the browser's copy and expires the cookie through the server; the player stays on the server.

A player whose browser still holds a credential saved by an older version of the app in `localStorage` is moved into the cookie the first time they open a game page: the page hands it to the server (`POST /api/game-credential`), and drops its own copy only once the server has accepted it.

If the cookie is gone (site cookies cleared) the device cannot resume by itself. The player signs in and resumes through an account they saved the spot to (flow 5), or the host sends a recovery link (flow 6).

### 5. A player saves their spot to an account and resumes elsewhere

```mermaid
sequenceDiagram
  actor P as Player
  participant D1 as Device 1 (guest)
  participant D2 as Device 2
  participant S as Server
  participant DB as Database
  P->>D1: Sign in, then Save my spot
  D1->>S: gameUser.linkAccount (player credential and session)
  S->>DB: Lock game, GameUser.userId = this account
  Note over S,DB: Refused if already linked to another account<br/>or this account already has another player here
  P->>D2: Sign in, open the join screen with the code
  D2->>S: public.linkedPlayers (session)
  S->>DB: GameUsers with this userId in the game with this code
  D2->>S: public.resumeLinked (session)
  S->>DB: Store the hash of a new credential
  S-->>D2: Set-Cookie httpOnly, gameId and the new credential once
  Note over D1,D2: Device 1's old credential no longer matches, it resumes the same way
```

- **Auth:** `linkAccount` needs both a player credential and a session. `resumeLinked` needs a session and a player saved to that exact account.
- **Data:** only `GameUser.userId` at link time. A player is never moved between accounts. `resumeLinked` also replaces `GameUser.tokenHash`, because only a hash is stored and the existing credential cannot be handed out again.
- **Side effect:** a linked player's account image appears next to their name in the live state other members receive. The device that held the previous credential is signed out of that player and streams it had open end.
- **Limits:** `resumeLinked` is refused (`gameFinished`) after the game has been finished for more than 24 hours.

### 6. A guest lost their device: recovery link

```mermaid
sequenceDiagram
  actor St as Staff
  actor G as Guest
  participant S as Server
  participant DB as Database
  St->>S: gameAdmin.roster.createRecoveryLink (recoverGuests)
  S->>DB: Lock game, revoke the player's older unused recovery links
  S->>DB: GameInvite(purpose guestRecovery, tokenHash, expires in 15 minutes)
  S-->>St: /recover/token, shown once
  St->>G: Sends the link after checking who they are
  G->>S: Open /recover/token (preview only, nothing is used)
  G->>S: public.redeemRecovery
  S->>DB: Lock game, link must be unused, not revoked, not expired, player not linked
  S->>DB: New GameUser.tokenHash, GameInvite.usedAt
  S-->>G: Set-Cookie httpOnly, new credential once
  S->>S: Publish change, ends streams still open with the old credential
```

- **Auth:** staff need `recoverGuests` (owner and co-host). The guest needs only the link. Only the SHA-256 hash of the link is stored.
- **Effect:** the old device stops working the moment the link is used. Name, team, points and locks are unchanged. A player saved to an account is refused, they sign in instead.
- **Limits:** one use, 15 minutes, and 30 redemptions per 10 minutes per address.

### 7. Staff invite a helper

```mermaid
sequenceDiagram
  actor O as Owner or co-host
  actor H as Helper
  participant S as Server
  participant DB as Database
  O->>S: gameAdmin.staff.createInvite, role cohost or moderator (manageHelpers)
  S->>DB: GameInvite(purpose staff, role, tokenHash, expires in 24 hours)
  S-->>O: /invite/token, shown once
  O->>H: Sends the link
  H->>S: Open /invite/token (preview only)
  H->>S: Sign in, then user.invite.accept (session)
  S->>DB: Lock game, check unused, not revoked, not expired
  alt The helper is the owner
    S-->>H: Nothing changes, the invite is not consumed
  else Already holds an equal or higher role
    S->>DB: GameInvite.usedAt and usedById, role kept
  else
    S->>DB: GameAdmin upsert with the role, GameInvite.usedAt and usedById
  end
```

- **Auth:** inviting needs `manageHelpers`. Accepting needs a session, nothing else.
- **Rules:** ownership can never be granted. An invite never lowers a role (rank: moderator < co-host < owner). A used invite shown again to the same account is a no-op, to anyone else it is "already used".
- **Data:** [`GameInvite`](./database.md#gameinvite), [`GameAdmin`](./database.md#gameadmin). See [staff and invites](./systems/staff-and-invites.md).

### 8. A player buzzes

```mermaid
sequenceDiagram
  actor P as Player
  participant S as gameUser.buzzIn
  participant D as Database
  participant L as Live feeds
  P->>S: requestId (player credential, normally the cookie)
  S->>S: protectedGameUserProcedure, credential valid for this game
  S->>D: Team and captain rules (captains-only games)
  S->>D: Lock game, close the window, check the team is not rejected
  S->>D: BuzzClaim (first buzz wins) or BuzzQueueEntry (queue mode)
  S->>L: Publish game state change
  S-->>P: Outcome
```

- **Auth:** the player credential only. A staff session alone cannot buzz.
- **Authority from data:** the player's team and whether they are the captain are read fresh, under the lock. A captain changed after the first check is respected.
- **Idempotency:** a retried `requestId` returns the stored outcome.
- **Data:** [`Game.isBuzzerListening`](./database.md#game), [`BuzzClaim`](./database.md#buzzclaim) or [`BuzzQueueEntry`](./database.md#buzzqueueentry), [`GameTeam.buzzerState`](./database.md#gameteam). See [buzzer](./systems/buzzer.md).

### 9. Staff change a score

```mermaid
sequenceDiagram
  actor St as Owner or co-host
  participant S as gameAdmin.addScore
  participant D as Database
  St->>S: team, amount, requestId (session and game scope)
  S->>S: staffProcedure("runGame")
  S->>D: Lock game, refuse if finished
  S->>D: Same requestId and payload? Return the stored result
  S->>D: New ScoreboardState, Scoreboard.currentStateId and history ids
  S->>D: ScoreEffect per team, GameOperation receipt
  S->>S: Publish game state change
```

- **Auth:** owner or co-host. A moderator gets `FORBIDDEN` (their role name is in the message).
- **Idempotency:** `(gameId, requestId)` is unique. The same id with a different payload is refused.
- **Data:** [`ScoreboardState`](./database.md#scoreboardstate) holds the scores, [`GameOperation`](./database.md#gameoperation) is the receipt, [`ScoreEffect`](./database.md#scoreeffect) is the evidence. See [scores and scoreboard](./systems/scores-and-scoreboard.md).

### 10. Someone sends a chat message

```mermaid
sequenceDiagram
  actor X as Player or staff
  participant C as chat.send
  participant D as Database
  X->>C: channel, text, requestId, as (optional)
  C->>C: Build the actor from current rows
  Note over C: as = staff uses the staff role,<br/>as = player uses the player,<br/>omitted: player first, then staff
  C->>D: Chat enabled and open? Policy, mute and channel access
  C->>D: Find or create the ChatChannel, insert ChatMessage
  C->>C: Publish chat change
```

- **Auth:** `chatProcedure` accepts either identity and resolves it fresh. A host who is also a player picks which voice with `as`, so they never post as the wrong one.
- **Team channels** require a team in a game with team player grouping. The channel row is created on first use.
- **Moderation** (`chat.moderation.*`) needs the `moderateChat` capability: owner, co-host and moderator.
- **Usage controls** (`chat.setUsage`) need `runGame`. Turning off player team chat removes team keys from player status and pulses and denies channel queries, sends and replays. Organizers retain moderation access. The estimate is computed in the browser; no billing information or other games' usage crosses this boundary.
- **Audience projection** (`chat.setProjection`, and `chat.setProjectionNames` for how senders are labelled) needs `runGame`: owner and co-host, not moderators or players. When names are on, a player's Everyone send must confirm the composer showed the names notice (`projectionNamesNoticeShown`), or it is refused unsaved.
- **Data:** [`ChatChannel`](./database.md#chatchannel), [`ChatMessage`](./database.md#chatmessage), [`ChatMute`](./database.md#chatmute). See [chat](./systems/chat.md).

### 11. The host runs a game mode

Mode actions (`rankedAnswers.*`, `categoryGrid.*`, `sequentialQuiz.*`) all use `staffProcedure("runGame")`. Starting a mode turns its draft into running content and state. Each action runs under the game lock, appends to the mode's history, writes a `GameOperation` and, when points are awarded, adds a `ScoreboardState`. Players and the audience see only a **projection** of the mode (what is on screen now), never the host's draft or full question bank. The one player-side mode action is Sequential Quiz `submitAnswer`, which needs a player token, is rate limited to 60 saves per minute per player and is checked against the player's team. See [game kit](./systems/game-kit.md) and [question bank and media](./systems/question-bank-and-media.md).

### 12. A viewer opens the scoreboard

```mermaid
flowchart TD
  V[Opens /game/id/scoreboard] --> Q{"Staff GameAdmin row<br/>or valid player credential?"}
  Q -- yes --> Full["Private view: roster, captains, buzz winner and queue"]
  Q -- no --> Pub["Redirect to /game/id/scoreboard/public"]
  Pub --> PS["public.currentGameState<br/>teams, scores, buzzer, mode projection"]
```

The public page needs no credential. Its join code is included only while joining is open and the game is not finished.

### 13. Live updates and access that ends mid-stream

Players and staff subscribe to `gameGeneral.gameState`. Before **every** update the server re-checks the viewer ([streamAccess](../src/server/api/routers/gameGeneral.ts)):

```mermaid
flowchart TD
  U["Update to send"] --> P{"Player stream?"}
  P -- yes --> R{"GameUser removed, or credential replaced?"}
  R -- removed --> E1["Error: you were removed"]
  R -- "credential replaced" --> E2["Error: recovered on another device"]
  R -- no --> Send
  P -- "no, staff" --> S{"Still staff?"}
  S -- no --> E3["Error: role removed"]
  S -- yes --> Send["Send the update"]
```

If the game itself is gone the stream ends with a "game deleted" error instead. Audience streams (`public.gameState`) have nothing to re-check. Details in [live updates](./systems/live-updates.md).

### 14. Removing access

| Action | Who | What changes | Effect |
| --- | --- | --- | --- |
| Remove a player | `removePlayers` | `GameUser.removedAt` set and `tokenHash` replaced with the hash of a new random value | The player is out at once, cannot be recovered and their streams end. Points and a buzz already won stay |
| Remove a helper | `manageHelpers` | `GameAdmin` row deleted, and the staff invites they issued that nobody used are revoked | Takes effect on the next request, the helper's open streams end, and links they handed out stop working |
| Change a helper's role | `manageHelpers` | `GameAdmin.role` changed. Demoting to moderator also revokes the unused invites they issued | The new capabilities apply on the next request |
| Revoke an invite | `manageHelpers` | `GameInvite.revokedAt` | The link stops working |
| Delete the game | Owner only | `Game` deleted | Cascades to everything in it, open pages are told |

### 15. Deleting a game

Only the owner can delete, from the dashboard (`user.deleteGame`) or the game's admin page (`gameAdmin.deleteGame`, `deleteGame` capability). The service (`deleteGame`) checks again that the caller is `createdById`, that the **typed name matches** and that the game is finished, a lobby with no active players (removed players don't count), or `finishFirst` was given. Deleting cascades through teams, players, staff rows, invites, scoreboard, operations, buzz data, chat and mode rows (see [deletion behaviour](./database.md#deletion-behaviour)).

## Who can do what

The fixed table is in [capabilities.ts](../src/utils/capabilities.ts). It is the only source of staff authority. There is no custom permission builder.

| Capability | Owner | Co-host | Moderator |
| --- | :-: | :-: | :-: |
| `runGame`: buzzer, scores, teams, settings, status, modes, chat, Economy, player team chat, on-demand layout, projection and the projected sender label | ✅ | ✅ | |
| `moveRoster`: move players between teams, set captains | ✅ | ✅ | ✅ |
| `moderateNames`: rename players and teams, lock renaming | ✅ | ✅ | ✅ |
| `moderateChat`: remove, mute, pin, clear, set chat policy | ✅ | ✅ | ✅ |
| `removePlayers` | ✅ | ✅ | ✅ |
| `recoverGuests`: one-time link back in | ✅ | ✅ | |
| `manageHelpers`: invite, re-role and remove helpers (never the owner) | ✅ | ✅ | |
| `duplicateGame` | ✅ | ✅ | |
| `deleteGame` | ✅ | | |

Players can: buzz for their team (subject to the captains-only rule), change their own name and team name when the host allows it, change team while teams are not frozen, hand the captaincy on, chat, answer the Sequential Quiz, and save themselves to an account.

## Credentials: lifetime, rotation and revocation

| Credential | Stored as | Lifetime | Rotated or ended by |
| --- | --- | --- | --- |
| Session cookie | `Session.sessionToken`, the SHA-256 hash of the cookie value | Set by NextAuth (12 hours for dev login) | Deleting the `Session` row |
| Player credential | `GameUser.tokenHash`, SHA-256, unique. The raw value is only in the `HttpOnly` cookie (400 days, renewed on game page loads) | Works until the game has been finished for 24 hours (`GAME_LIMITS.reopenWindowMs`) | Guest recovery, resuming through a saved account, player removal, game deletion |
| Staff invite link | `GameInvite.tokenHash`, SHA-256 | 24 hours, single use | Used, revoked, expired |
| Recovery link | `GameInvite.tokenHash`, SHA-256 | 15 minutes, single use | Used, revoked (a newer link for the same player revokes it), expired |
| Join code | `Game.code`, 6 characters, unique | While the game exists. Shown publicly only while joining is open | Host closes joining or finishes the game |

## What leaves the server

| View | Includes | Never includes |
| --- | --- | --- |
| Public (audience) | Game name, player grouping (`playerGrouping`, also returned as legacy `format`), status, buzzer state, teams with names, counts and scores, the buzz queue (positions and teams) and the current mode projection. The join code only while joining is open. `projectedMessages`: null by default, otherwise up to four new Everyone messages, newest first, each a body and a sender label: `Player 3 · Team 2` by default, the display name (`Nova · Team 2`) only for messages sent after a host chose names, `Organizer` for staff (teams only in team games). The deprecated `projectedChat` repeats the bodies alone | Actor keys, player, account or message IDs, chat metadata, team chat, old/removed/cleared text, a sender's name unless the host chose names before the message was sent, credentials, accounts, the host's draft |
| Private (players and staff) | Member game state and the roster (ids, names, numbers, team, rename locks, a linked player's account image), captains, settings and the buzz winner. Members read chat separately via access-checked channel queries | Chat text in the game-state stream, `GameUser.tokenHash`, `GameUser.userId`, other people's emails, the host's **Points per tap** list (`settings.scoreSteps`; owners and co-hosts read it with `gameAdmin.scoreSteps`, because the game's own values can include points of hidden Ranked Answers rows) |
| Dashboard list | Counts only (teams and active players) and the caller's role | Player rows and their credentials |
| Invite and recovery pages | What the link restores or grants, without using it. Marked `noindex` | The stored hash |

## Things worth knowing

- **Only hashes are stored.** Player credentials, session cookies, invite links and recovery links are all kept as SHA-256 hashes, so a database leak does not hand out anything that can be presented to the server. The raw player credential exists in the `HttpOnly` cookie (and, only when cookies are refused, in `localStorage`).
- **Credentials die with the finished game.** A credential stops working once the game has been finished for more than 24 hours, the same window in which the host may reopen the game.
- **The scoreboard page and the owner's `GameAdmin` row.** The signed-in scoreboard page checks for a `GameAdmin` row, while API procedures use `staffRoleFor`, which gives the owner authority from `createdById` alone. `createGame` always inserts the owner's row, so both agree today.
- **Resume ignores the lobby rules.** A player with a valid credential gets back in even when joining is closed or the game has just finished. Only new players are checked against those.
- **Rate limits fail open.** If Redis is down, joins, resumes and link redemptions are allowed rather than blocked.
- **Preview before use.** Opening an invite or recovery link never consumes it, so link-preview bots do not burn it.
