# Auth and Identity

How the server decides who a request is from: signed-in accounts (hosts and helpers), guest players holding a per-player credential, and everyone else (the audience).

## At a glance

| | |
| --- | --- |
| Code | [auth/](../../src/server/auth/) ([config.ts](../../src/server/auth/config.ts), [game.ts](../../src/server/auth/game.ts), [gameCredential.ts](../../src/server/auth/gameCredential.ts) (credential check and cookie), [sessionAdapter.ts](../../src/server/auth/sessionAdapter.ts), [devLogin.ts](../../src/server/auth/devLogin.ts), [devLoginGate.ts](../../src/server/auth/devLoginGate.ts), [devServerExposure.ts](../../src/server/auth/devServerExposure.ts)), [game-credential route](../../src/app/api/game-credential/route.ts), [tokenHash.ts](../../src/server/utils/tokenHash.ts) (`hashToken`), [gameCredential.ts](../../src/utils/gameCredential.ts) (names and expiry, shared with the browser), [identityService.ts](../../src/server/identity/identityService.ts), [staffService.ts](../../src/server/staff/staffService.ts) (`staffRoleFor`), [capabilities.ts](../../src/utils/capabilities.ts), [trpc.ts](../../src/server/api/trpc.ts) (procedure middleware), [gameTokenData.ts](../../src/app/_hooks/gameTokenData.ts) and [gameCredentialRoute.ts](../../src/app/_hooks/gameCredentialRoute.ts) (browser side), [assert-no-dev-login.mjs](../../scripts/build/assert-no-dev-login.mjs), the dev seed in [scripts/dev/](../../scripts/dev/) ([seed.ts](../../scripts/dev/seed.ts), [seedGuard.ts](../../scripts/dev/seedGuard.ts), [devSeed.ts](../../scripts/dev/devSeed.ts), [sampleGames.ts](../../scripts/dev/sampleGames.ts)) |
| Data | [Account](../database.md#account), [Session](../database.md#session), [User](../database.md#user), [VerificationToken](../database.md#verificationtoken), [GameUser](../database.md#gameuser), [GameAdmin](../database.md#gameadmin), [GameInvite](../database.md#gameinvite) |
| Tests | [staff.test.ts](../../tests/integration/staff.test.ts), [rosterIdentity.test.ts](../../tests/integration/rosterIdentity.test.ts), [roster.test.ts](../../tests/integration/roster.test.ts) (game and token scoping, hashing, expiry), [gameCredential.test.ts](../../tests/integration/gameCredential.test.ts) (cookie and route), [sessionAdapter.test.ts](../../tests/unit/server/auth/sessionAdapter.test.ts), [devLogin.test.ts](../../tests/integration/devLogin.test.ts) (gates and sessions; signing in makes no games), [devLoginGate.test.ts](../../tests/unit/server/auth/devLoginGate.test.ts), [devSeed.test.ts](../../tests/integration/devSeed.test.ts) (accounts, sample games, `--fresh`, the CLI and its refusal), [devSeedGuard.test.ts](../../tests/unit/devSeedGuard.test.ts) (which databases the seed may write to), [capabilities.test.ts](../../tests/unit/utils/capabilities.test.ts), [auth.spec.ts](../../tests/e2e/auth.spec.ts), [devLogin.spec.ts](../../tests/e2e/devLogin.spec.ts), [hostJourney.spec.ts](../../tests/e2e/hostJourney.spec.ts) (httpOnly cookie, older stored credentials, fallback), [gameCredentialRoute.test.ts](../../tests/unit/app/_hooks/gameCredentialRoute.test.ts) (the route helpers give up after their deadline) |
| Related docs | [staff-and-invites.md](./staff-and-invites.md), [api-layer.md](./api-layer.md), [roster-and-teams.md](./roster-and-teams.md), [game-transactions.md](./game-transactions.md), [live-updates.md](./live-updates.md), [data-and-auth-flows.md](../data-and-auth-flows.md), [testing.md](../testing.md) |

## Overview

There are two kinds of people, plus the audience.

- **Signed-in accounts** sign in with Discord or Google through NextAuth (Auth.js v5). They create games and, as helpers, run them. An account is a `User` row with a database-backed `Session`.
- **Guest players** never sign in. Joining a game creates a `GameUser` row and a random credential. The server stores only the credential's SHA-256 hash (`GameUser.tokenHash`) and gives the browser the credential in an httpOnly cookie, so page scripts never see it. The browser sends it with every request by itself.
- **The audience** has no credential. It can use `publicProcedure` endpoints and the public scoreboard of a game whose id it knows.

An account can also *own* a player: "Save this player to my account" links a `GameUser` to a `User`. The account is a way to get the player back on another device: resuming through it issues that device a new credential and the earlier device resumes the same way.

Identity is decided once per request, in `createTRPCContext`, from two independent inputs: the account session cookie (`auth()`) and the game scope plus player credential (`gameAuth()`). There is no `middleware.ts` or `proxy.ts`. Authorization is done by tRPC procedure middleware and by the server pages that call `gameAuth` themselves. Role semantics (owner, co-host, moderator) are in [staff-and-invites.md](./staff-and-invites.md).

## Architecture

```mermaid
flowchart LR
  B["Browser"] -->|"session cookie"| CTX["createTRPCContext"]
  B -->|"httpOnly player credential cookie, game id header"| CTX
  PG["Server pages"] --> AU
  PG --> GA
  CTX --> AU["auth(): session.user"]
  CTX --> GA["gameAuth(): game, gameUser, gameAdmin"]
  AU --> DB[("Postgres")]
  GA --> DB
  CTX --> MW["Procedure middleware: staffRoleFor and can()"]
  MW --> SV["Services under withGameLock"]
```

- `auth()` is the NextAuth helper from [index.ts](../../src/server/auth/index.ts), wrapped in React `cache`. It reads the `Session` by the cookie and runs the `session` callback.
- `gameAuth()` ([game.ts](../../src/server/auth/game.ts)) turns headers and cookies into a game scope. Its signature is `gameAuth({ headers, user })`.
- The tRPC route ([route.ts](../../src/app/api/trpc/[trpc]/route.ts)) passes `req.headers` and the response's `resHeaders` to `createTRPCContext`, which returns `{ headers, resHeaders, cookie, db, session, gameSession }`. `cookie(name)` reads a request cookie. A procedure that issues a credential appends its `Set-Cookie` to `resHeaders`. Server-side callers ([server.ts](../../src/trpc/server.ts)) get an empty `Headers`, so anything set there is dropped.

## Credentials

| Credential | Issued by | Stored on the server | Stored in the browser | Lifetime | Revoked or rotated by |
| --- | --- | --- | --- | --- | --- |
| Account session | Auth.js after a provider sign-in (`createSession`, through [sessionAdapter.ts](../../src/server/auth/sessionAdapter.ts)) | `Session.sessionToken`, the SHA-256 hash of a random UUID | httpOnly cookie `authjs.session-token` holding the raw UUID (`__Secure-` prefix on https) | 30 days, extended when used and more than 1 day old | Sign-out deletes the row. An expired row is deleted on use. Deleting the `User` cascades |
| Dev-login session | `startDevSession` | `Session.sessionToken`, the SHA-256 hash of 32 random bytes as hex | Same cookie as above, set by the dev route | 12 hours | Same as above |
| Player credential | `joinGame`, `resumeLinkedPlayer` and `redeemRecovery` via `generateToken()`: 32 random bytes, base64url | `GameUser.tokenHash`, unique, the SHA-256 hash | httpOnly cookie `buzz-board-game-user-token.<gameId>`, one per game. Page storage only as a fallback, see below | The cookie lasts 400 days, renewed on every game page load. The server stops honoring it once the game has been finished longer than `GAME_LIMITS.reopenWindowMs` (24 hours) | Guest recovery and account resume replace it. `removePlayer` sets `removedAt` and replaces it with an unknown value |
| Recovery link token | `createRecoveryLink` | `GameInvite.tokenHash`, SHA-256 hex of the token | In the URL only (`/recover/<token>`) | 15 minutes, single use | A newer link for the same player, redemption, or removal of the player |
| Staff invite token | `createStaffInvite` | `GameInvite.tokenHash`, SHA-256 hex | In the URL only (`/invite/<token>`) | 24 hours, single use | Cancel (`revokedAt`), acceptance, expiry |

Every credential above is random and is stored only as a hash, made with `hashToken` ([tokenHash.ts](../../src/server/utils/tokenHash.ts), used by [staffService.ts](../../src/server/staff/staffService.ts), [identityService.ts](../../src/server/identity/identityService.ts), [gameService.ts](../../src/server/games/gameService.ts), `gameAuth`, the session adapter and dev-login). The raw value is handed out once by the issuing call and never stored, so a database leak or a log of rows does not let anyone act as a player or an account. Unsalted SHA-256 is sufficient for random values with this much entropy. A stored hash presented as a credential does not work: it is hashed again and matches nothing.

### Account session

- Auth.js is configured with the Prisma adapter and no explicit `session.strategy`. With an adapter, Auth.js defaults to the `database` strategy (see `node_modules/@auth/core/lib/init.js`), so the cookie holds only the opaque session token and each `auth()` call is a database lookup.
- Defaults that apply: `maxAge` 30 days, `updateAge` 1 day, token from `crypto.randomUUID()`.
- Provider account tokens are saved raw in `Account` by the adapter.
- `allowDangerousEmailAccountLinking` is not set. Signing in with a second provider whose email already belongs to a `User` created through the first provider fails with Auth.js `OAuthAccountNotLinked`.
- The only callback is `session`: it copies `user.id` onto `session.user`. The module augments `Session` so `session.user.id` is typed ([config.ts](../../src/server/auth/config.ts)).
- Providers are added only when both the client id and secret exist. With neither configured, the sign-in page has no buttons.

### Player credential

The credential lives in an httpOnly cookie, so page scripts (and anything injected into the page) cannot read it. The server puts it there itself: `public.joinGame`, `public.resumeLinked` and `public.redeemRecovery` append `Set-Cookie` to `ctx.resHeaders` ([gameCredential.ts](../../src/server/auth/gameCredential.ts), `setCredentialCookie`).

| Cookie | Holds | Attributes |
| --- | --- | --- |
| `buzz-board-game-user-token.<gameId>` | The player's credential for that game, one cookie per game | `Path=/`, `Max-Age` 400 days (`CREDENTIAL_COOKIE_MAX_AGE_SECONDS`), `HttpOnly`, `SameSite=Lax`, and `Secure` when the request came over https |
| `buzz-board-game-id` | Which game the browser opened last (not secret). Set by page scripts | `Path=/`, 24 hours |

`Secure` follows the request (`x-forwarded-proto`, else an `https` `Origin`), not `NODE_ENV`, so a plain-http local run keeps working. The cookie's lifetime is only an outer bound. The server decides whether a credential still works, and the 400 days are renewed whenever a game page loads.

Because the browser cannot read the cookie, page scripts ask the server about it through [`/api/game-credential`](../../src/app/api/game-credential/route.ts):

| Call | Does | Guarded by |
| --- | --- | --- |
| `GET ?gameId=` (optional `gameUserId`) | Says `{ valid }` for the cookie's credential, and renews the cookie when it is good. With `gameUserId` the cookie must belong to that player, which is how a freshly issued credential is known to have reached the cookie | Nothing needed: it only reports on the caller's own cookie |
| `POST { gameId, token }` | Takes a credential an older version of the app kept in page storage into the cookie, if it is valid | Same site only (`Origin` host equals the host, or `Sec-Fetch-Site: same-origin`), and a JSON content type |
| `DELETE ?gameId=` | Expires the cookie (leaving the game) | Same site only |

Every answer carries `Cache-Control: no-store`. The routes never put a credential in a response.

```mermaid
flowchart TD
  I["join, resume through an account, or recovery"] --> SC["Response sets the httpOnly cookie, body carries the credential once"]
  SC --> V{"GET game-credential with the player id: cookie is that player?"}
  V -->|yes| OK["Page storage keeps no credential, no header is sent"]
  V -->|"no: cookies blocked, offline"| FB["Fallback: credential kept in localStorage and sent in a header, as before"]
  OLD["Credential saved by an older version in localStorage"] --> AD{"POST game-credential accepts it?"}
  AD -->|yes| OK
  AD -->|no| FB
```

Browser side ([gameTokenData.ts](../../src/app/_hooks/gameTokenData.ts), `useGameTokenData`, with [gameCredentialRoute.ts](../../src/app/_hooks/gameCredentialRoute.ts)):

- Every call to the route (`GET`, `POST`, `DELETE`) has a 5 second deadline that covers the request and reading its body, and it never throws. A slow, failed or unreadable answer counts as "not confirmed", so a stalled route cannot hold a player on the entry screen after the join itself succeeded.
- After a join, resume or recovery, `setGameTokenData` waits for the `GET` check. When the server confirms the cookie holds the new player, it removes any older credential for that game and join code from page storage and sends no credential header. When it cannot confirm, the credential stays in `localStorage` (key `buzz-board-game-token-storage`: `token`, `gameId`, `tokenStorage[code]`, `tokensByGame[gameId]`) and in script-set cookies, and is sent in the `x-buzz-board-game-user-token` header. This keeps a player in the game when cookies are blocked or the check fails.
- `GameScope` calls `useGameTokenData({ scopeGameId })` so each tab sends its own page's game, not the shared cookie from the most recently opened tab. On the first load of a game page it hands any credential found in page storage (from before the cookie existed) to the server with `POST`, and drops it from page storage only after the server accepts it. With nothing stored it just renews the cookie. The old credential keeps working until that succeeds, so nobody is locked out in between.
- Browser tRPC calls send `x-buzz-board-game-id` and, only in the fallback, `x-buzz-board-game-user-token` ([react.tsx](../../src/trpc/react.tsx), `updateExtraHeaders`). The live-stream (SSE) link sends only the headers that are set, and the cookie goes with it automatically.
- `JoinGame` asks `public.resumePreview` for every complete code. The server finds the credential in the cookie (or in a `token` an older client sent) and answers with the name and team to resume as, or null. "Resume" calls `joinGame` with `resume: true`.

"Leave this room on this device" clears page storage, the script-set cookies and the headers, then asks the server to expire the cookie (`DELETE`). The page waits for that before going to `/join`. The `GameUser` row is untouched.

The trade-off: the cookie is now the only copy. A player who clears the site's cookies without clearing page storage can no longer resume on that device. They get back in through their saved account player or a recovery link from the host, which is also how a changed device works.

How the server verifies it (`gameAuth`):

1. **Game id**, first match wins: explicit `gameId` argument (server pages), header `x-buzz-board-game-id`, cookie `buzz-board-game-id`. With no id, or an id with no game, the result is `{}`.
2. **Credential**, first non-empty match wins: header `x-buzz-board-game-user-token`, cookie `buzz-board-game-user-token.<gameId>`, cookie `buzz-board-game-user-token` (written by older versions of the app). A blank header counts as none.
3. `checkCredential` ([gameCredential.ts](../../src/server/auth/gameCredential.ts)) hashes the presented value and finds the `GameUser` by `tokenHash`. It discards the match (and logs) if the player belongs to another game, has `removedAt` set, or the game was finished longer than `GAME_LIMITS.reopenWindowMs` ago (`credentialExpired` in [gameCredential.ts](../../src/utils/gameCredential.ts)). A credential from game A never authenticates in a tab scoped to game B. `joinGame`, `resumePreview` and `/api/game-credential` use the same check.
4. `gameAdminAuth` looks up `GameAdmin` by `(userId, gameId)` when a session user exists. Both lookups run in parallel.
5. It returns `{ ...game, gameAdmin, gameUser }`.

## Resolving the viewer role

The code splits this decision between `gameAuth` (player token, `GameAdmin` row) and `staffRoleFor` (owner check). This flowchart is the combined result.

```mermaid
flowchart TD
  A["Request"] --> B{"Game id found and game exists?"}
  B -->|no| AUD["Audience: public procedures only"]
  B -->|yes| S{"Signed in?"}
  S -->|no| P
  S -->|yes| O{"Game.createdById equals user id?"}
  O -->|yes| OWN["Staff: owner"]
  O -->|no| G{"GameAdmin row for user and game?"}
  G -->|no| P
  G -->|"role admin"| COH["Staff: co-host"]
  G -->|"role moderator"| MOD["Staff: moderator"]
  OWN --> P
  COH --> P
  MOD --> P
  P{"Player token valid for this game and not removed?"}
  P -->|yes| PL["Also a player"]
  P -->|no| NP["Not a player: audience if not staff either"]
```

- The owner is derived from `Game.createdById`, never from the stored role. The stored `StaffRole` has only `admin` (shown as Co-host) and `moderator`.
- One person can be both staff and player (an account that joined its own game). Chat then picks the player unless the call sends `as: "staff"`, and picks staff only when the call does not send `as: "player"`.
- The audience is not a role in code. It is a caller with no game session, or one who only calls public procedures. The public scoreboard ([scoreboard/public](../../src/app/game/[gameId]/scoreboard/public/page.tsx)) needs only the game id.
- Audience access does not grant chat membership. Only an owner or co-host (`runGame`) may opt in to anonymous, read-only projection of **new Everyone messages** via `chat.setProjection`, labelled `Player N` (plus team) by default or by display name after `chat.setProjectionNames`; private channel queries, writes and moderation still require a game identity. See [the projection allowlist](./chat.md#audience-projection).
- `chat.setUsage` also requires `runGame`. Player identity gives access to a team channel only with current membership and player team chat enabled. A staff identity still sees all channels.
- [gameAuth](../../src/server/auth/game.ts) groups player-token requests by game ID for 4 ms **before** reading the game. It never shares a credential, permission result or session between requests. Each caller still validates its own credential, expiry, removal and staff membership. Never reuse a started query for a later arrival.

### What each procedure type accepts

Defined in [trpc.ts](../../src/server/api/trpc.ts):

| Procedure | Requires | Failure |
| --- | --- | --- |
| `publicProcedure` | Nothing | |
| `protectedUserProcedure` | `session.user` | UNAUTHORIZED |
| `protectedGameUserProcedure` | A valid player whose `gameId` matches the game | UNAUTHORIZED "Not a valid game user for this game." |
| `protectedGameStaffProcedure` | `staffRoleFor` is not null | UNAUTHORIZED "Not a valid game admin user for this game." |
| `staffProcedure(capability)` | Staff, and `can(role, capability)` | FORBIDDEN "Your role (X) can't do that." |
| `protectedGameAdminProcedure` | `staffProcedure("runGame")` | as above |
| `protectedGameGeneralProcedure` | Any `GameAdmin` row, or a player | UNAUTHORIZED "Not a valid game member for this game." |
| `chatProcedure` (in [chat.ts](../../src/server/api/routers/chat.ts)) | Public, then resolves the actor from the optional `input.as`: player first (unless `as` is `staff`), else staff via `staffRoleFor` | UNAUTHORIZED |

`staffRoleFor` returns null with no user id, `owner` when `createdById` equals the user id, null when there is no matching `GameAdmin` row, otherwise `cohost` for `admin` and `moderator` for `moderator`. The `GameAdmin` row is trusted only when its `gameId` equals the game id.

Server pages repeat the decision because they do not go through tRPC:

- `/game/[gameId]/admin` calls `gameAuth` with the route `gameId`, computes `staffRoleFor`, and redirects to `/dashboard` when null.
- `/game/[gameId]/user` redirects to `/join` unless the player belongs to this game.
- `/game/[gameId]/scoreboard` allows any `GameAdmin` row or a player, otherwise redirects to `/scoreboard/public`.
- `/dashboard` redirects an anonymous visitor to `signInPath("/dashboard")`, then lists the account's games with `myRole` from `staffRoleFor`. It never returns tokens.

## Flows

### Sign-in

```mermaid
sequenceDiagram
  participant B as Browser
  participant H as /api/auth handlers
  participant P as Discord or Google
  participant D as Postgres
  B->>H: GET /api/auth/signin?callbackUrl=/dashboard
  H-->>B: Provider buttons
  B->>H: POST /api/auth/signin/PROVIDER
  H-->>B: 302 to the provider
  B->>P: Authorize
  P-->>B: 302 to /api/auth/callback/PROVIDER with a code
  B->>H: GET callback
  H->>P: Exchange the code, read the profile
  H->>D: Find or create User and Account
  H->>D: Create Session with a random token, 30 days
  H-->>B: Set-Cookie authjs.session-token, 302 to callbackUrl
  B->>H: GET /dashboard with the cookie
  H->>D: auth() looks up Session and User
  Note over H,D: The session callback adds user.id
```

The route is [route.ts](../../src/app/api/auth/[...nextauth]/route.ts), which exports `GET` and `POST` from `handlers`. The header's "Host" button links to `signInPath("/dashboard")`: `/api/auth/signin?callbackUrl=...` normally, `/dev-login?callbackUrl=...` when dev login is enabled. "Sign out" links to `/api/auth/signout`.

### Guest join, credential issue, and resume

```mermaid
sequenceDiagram
  participant B as Browser
  participant T as public.joinGame
  participant S as gameService
  participant D as Postgres
  B->>T: joinGame(gameCode, nickname)
  T->>T: Rate limit join per address
  T->>S: joinGame
  S->>D: No credential presented, so no resume
  S->>D: Lock game, check not finished and joining open
  S->>D: Insert GameUser with the hash of generateToken()
  S-->>T: token, gameUser without the hash, resumed false
  T->>T: Emit updated game state
  T-->>B: Set-Cookie httpOnly, body with game id (and the token once)
  B->>T: GET /api/game-credential, is the cookie this player?
  Note over B: Yes: nothing kept in page storage
  Note over B: Later visit to /join with the same code
  B->>T: resumePreview(gameCode), the cookie goes along
  T-->>B: nickname and team name
  B->>T: joinGame(gameCode, resume true)
  T->>S: joinGame with the cookie's credential
  S->>D: Hash belongs to a non-removed player of this game, not expired
  S-->>T: resumed true, no writes
  T-->>B: Set-Cookie renews the cookie, body without the token
```

- `joinGame` only looks for a credential when one is presented: a `token` in the input, or, when the input says `resume: true`, the game's cookie. A plain join never resumes by itself, so choosing "Join as someone new" on a shared device always creates a new player. A credential for a non-removed player of this game, inside the expiry window, returns `resumed: true` and changes nothing, even if joining is closed.
- Otherwise it runs under `withGameLock`: a finished game is refused (`gameFinished`), a closed game is refused (`joiningClosed`), and the next `index` and a team are assigned (see [roster-and-teams.md](./roster-and-teams.md)). A removed player's old credential falls through to creating a new player. A credential for a game finished longer than the reopen window is ignored, so it falls through to `gameFinished`.
- Joining never links the account, even when signed in.
- The response never contains the stored hash (`withoutTokenHash`). A resume from the browser's own cookie also leaves out the credential, since the browser already holds it. A resume with a `token` from an older client, a new join, an account resume and a recovery return the credential once, as the way an older client or the fallback gets it.
- `public.joinGame` is rate limited with `RATE_LIMITS.join` (300 per 60 seconds per address). An unknown game code also counts against `unknownCode` (30 per 300 seconds). The address is the first `x-forwarded-for` entry, else `x-real-ip`, else `unknown`.
- The updated game state is emitted only when the call was not a resume.
- `resumePreview` returns the game name, nickname and team name only to the holder of a valid credential (cookie or `token`), or null when the code does not match, the credential is expired or the player was removed. It answers the same null for an unknown code, so it does not reveal which codes exist.
- If the browser has no resumable player but is signed in, `JoinGame` offers `linkedPlayers` instead (below).

### Account-linked players

- `gameUser.linkAccount` (`protectedGameUserProcedure`, and it needs a session) calls `linkPlayerToAccount` under `withGameLock`. It sets `GameUser.userId`. It is idempotent for the same account, `linkedToOtherAccount` (CONFLICT) if another account owns the player, and `accountHasOtherPlayer` (CONFLICT) if the account already has a different player in this game.
- `public.linkedPlayers` returns an empty list when signed out, otherwise the account's non-removed players for the game code.
- `public.resumeLinked` (`protectedUserProcedure`) runs `resumeLinkedPlayer`, which **rotates** the credential: it stores the hash of a new one and returns the raw value once (and sets the cookie on this device). The device that held the old credential is signed out of that player on its next request, and resumes the same way, through the account. This is because only a hash is stored, so the existing credential cannot be handed out again. It also refuses a game finished longer than the reopen window (`gameFinished`). It is rate limited like `join`.
- A linked player cannot be recovered with a link (`playerLinked`): the owner of the account resumes by signing in.
- A linked `GameUser` shows `user.id` and `image` in the private game state. Tokens are never included in game state.

### Guest recovery

```mermaid
sequenceDiagram
  participant H as Host or co-host
  participant T as tRPC
  participant I as identityService
  participant D as Postgres
  participant G as Guest on a new device
  H->>T: gameAdmin.roster.createRecoveryLink(gameUserId)
  T->>T: staffProcedure recoverGuests
  T->>I: createRecoveryLink under withGameLock
  I->>D: Revoke older unused links for this player
  I->>D: Insert GameInvite guestRecovery with SHA-256 hash, expires in 15 minutes
  T-->>H: /recover/TOKEN, shown once
  H-->>G: Sends the link privately
  G->>I: Page /recover/TOKEN calls previewRecovery, read-only
  I-->>G: status, game name, nickname
  G->>T: public.redeemRecovery(token) after clicking Recover
  T->>T: Rate limit redeemLink per address
  T->>I: redeemRecovery under withGameLock
  I->>D: Re-read invite: used, revoked, expired, player present and not linked
  I->>D: Set the hash of a new credential and invite.usedAt
  T->>T: Emit updated game state, old streams end
  T-->>G: Set-Cookie httpOnly, new token, game id and code
  Note over G: Checks the cookie, goes to /game/ID/user
```

- `createRecoveryLink` requires the `recoverGuests` capability (owner or co-host). The player must exist and not be removed (`playerNotFound`), and must not be linked (`playerLinked`, PRECONDITION_FAILED). Creating a link does not cut off a working device.
- The page [recover/[token]](../../src/app/recover/[token]/page.tsx) is `noindex` and only previews, so link-preview bots cannot consume the link. It calls `previewRecovery` directly (the `public.recoveryPreview` procedure is the same call for API clients). The `RecoverPlayer` button performs the redemption.
- `previewRecovery` reports `valid`, `used`, `revoked` (also for a removed player) or `expired`. The token must be 16 to 200 characters.
- `redeemRecovery` checks used, then revoked, then expired, then that the player exists and is still unlinked. The check order is the order the errors are reported in.
- Redemption replaces `GameUser.tokenHash`, so the old device's next request fails `gameUserAuth` and its stream ends with "This player was recovered on another device." (`streamAccess` in [gameGeneral.ts](../../src/server/api/routers/gameGeneral.ts), which compares hashes).
- A recovery token is not a staff invite token. Both services check `purpose`, and a mismatch reports not found.

### One authorized tRPC call

```mermaid
sequenceDiagram
  participant B as Browser
  participant R as /api/trpc route
  participant C as createTRPCContext
  participant M as staffProcedure runGame
  participant S as Service
  participant D as Postgres
  B->>R: POST gameAdmin.addScore with cookie and x-buzz-board headers
  R->>C: Build context from headers
  C->>D: auth() reads Session and User
  C->>D: gameAuth reads Game, GameUser, GameAdmin
  C-->>R: session and gameSession
  R->>M: Run middleware
  M->>M: staffRoleFor(createdById, gameAdmin, userId)
  M->>M: can(role, runGame)
  Note over M: No role gives UNAUTHORIZED, role without the capability gives FORBIDDEN
  M->>S: Handler passes actorUserId from the session
  S->>D: withGameLock transaction writes score and GameOperation
  S-->>R: Result
  R->>R: publishAfterCommit emits a game-changed message
  R-->>B: Result
```

Streaming procedures re-check access on every update, not just at subscription time: `streamAccess` throws FORBIDDEN "You were removed from this game." or "This player was recovered on another device." for players, and (via `isStillStaff`) "Your role in this game was removed." for staff. If a caller holds both a player credential and a staff role, the player credential is checked first. See [live-updates.md](./live-updates.md).

## Dev-login

Dev-login lets a developer or the Playwright suite sign in as a fixed account (`host`, `cohost`, `moderator`, `host2`) without a provider. It exists only in `next dev` and is kept out of production in layers:

| Layer | Mechanism |
| --- | --- |
| Not routable in a build | The files are `src/app/dev-login/page.dev.tsx` and `src/app/api/dev-login/route.dev.ts`. [next.config.js](../../next.config.js) adds `dev.tsx` and `dev.ts` to `pageExtensions` only for `PHASE_DEVELOPMENT_SERVER`, so `next build` never sees them |
| Env refusal | `next.config.js` throws when `DEV_LOGIN` is set and the phase is not the dev server. This covers `next build` and `next start` |
| Runtime gate | `devLoginEnabled()` is false when `NODE_ENV` is `production` or `VERCEL` is set, and otherwise true only when `DEV_LOGIN` is `"1"` |
| Never bundled | `devLogin.ts` (which creates users and sessions) is imported dynamically, only from the two dev files and the dev seed. The sample games are in `scripts/dev/`, which the app never imports |
| Loopback only | The page and route answer only a loopback `Host`. The route also requires a same-origin `Origin`, else 403 |
| Network exposure probe | `reachableFromNetwork()` in [devServerExposure.ts](../../src/server/auth/devServerExposure.ts) tries the dev server's own `PORT` on every non-loopback interface address, with a 1 second timeout. A timeout or unknown port counts as exposed. If exposed, the route returns 404 and the page shows a notice to restart with `--hostname 127.0.0.1` |
| Build assertion | `bun run build` is `next build && node scripts/build/assert-no-dev-login.mjs`. The script fails if `app-paths-manifest.json` or `app-path-routes-manifest.json` lists `/dev-login` or `/api/dev-login`, or if any output file (outside `cache` and `dev`) contains the marker `dev-login.buzz-board.invalid` or `__dev_sample__` (the sample games' request ID prefix, chosen so that it doesn't turn up in a checkout's directory name, which the output quotes) |

How it works:

- `startDevSession(key)` upserts a `User` with email `<key>@dev-login.buzz-board.invalid` (`upsertDevUser`, which the dev seed uses too) and creates a `Session` (32 random bytes as hex, 12 hours). It makes no games: the [dev seed](#sample-games) does. The route sets `authjs.session-token` (httpOnly, `SameSite=Lax`, path `/`, `Secure` and the `__Secure-` prefix over https) before a 303 redirect.
- `safeCallbackPath` limits the redirect to a same-origin path: leading `/`, no `//` or `/\`, at most 500 characters, no control characters.
- Unknown account is 400. Production, a non-loopback host, or disabled dev login is 404.
- The e2e suite does not use this route to sign in. [support.ts](../../tests/e2e/support.ts) writes a `Session` row and a cookie directly.
- Never put `DEV_LOGIN` in `.env`. `.env.example` says to use `.env.development.local`. CI builds with it unset.

### Sample games

The dev seed gives `host` and `host2` (the accounts with `sampleGames: true`) a lobby game of every format, named "Sample · …", ready to open without filling in the create form. It also makes every dev account, so `/dev-login` works on a new database. Signing in never makes games.

```bash
bun run db:seed           # what's missing; the same as `bunx prisma db seed`
bun run db:seed --fresh   # replace the sample games with unplayed copies
```

Run it from the checkout. With `NODE_ENV` unset, Bun loads `.env`, `.env.development`, `.env.development.local` and `.env.local`, so it uses the same database as `bun dev`, and `src/env.js` checks the same variables. The list of games is `SAMPLE_GAMES` in [sampleGames.ts](../../scripts/dev/sampleGames.ts):

| Format | Sample games |
| --- | --- |
| Buzzer and scoreboard | Teams with first buzz wins; teams with queue; captains only; individuals |
| Ranked Answers | One per entry in `PRESETS`, with that preset's `presetRules` and the sample boards. Buzz race uses queued buzzing, as its preset recommends |
| Category Grid | Teams and individuals, with the sample grid, wrong-answer lockout on and no penalty |
| Sequential Quiz | Teams and individuals, with the sample quiz and 1 point per question |

Team games have four teams. Each game comes from `createGame`, as on the dashboard, with the request ID `__dev_sample__<key>`. Real request IDs are 32 hex characters (`newRequestId`), so the prefix only ever matches a sample game. Because `(createdById, creationRequestId)` is unique, two seeds at once still make each game once.

```mermaid
flowchart TD
  cli["bun run db:seed [--fresh]"] --> guard{"checkSeedTarget: production, Vercel or a database that isn't local?"}
  guard -- yes --> refuse["Print 'db:seed refused: …', exit 1"]
  guard -- no --> accounts["upsertDevUser for each DEV_ACCOUNTS entry"]
  accounts --> has{"Account has sample games?"}
  has -- "no (cohost, moderator)" --> report["Print a line per account, exit 0"]
  has -- yes --> fresh{"--fresh?"}
  fresh -- yes --> wipe["deleteGame (finishFirst) each sample game it owns; emitUpdatedGameState"]
  fresh -- no --> make
  wipe --> make["createGame for each missing key"]
  make --> report
```

- Running it again makes only the missing games, for example after one was deleted or a preset was added. A sample game that was played stays as it is.
- `--fresh` deletes the host accounts' sample games through `deleteGame` with `finishFirst`, even running ones with players and scores, tells open pages, and makes new copies. Games without the prefix and other accounts' games are never touched.
- It exits 1 on any failure: a game service error prints `db:seed failed:` and the error; an unreachable database prints Prisma's error (`P1001`).
- A new Ranked Answers preset gets a sample game automatically. A new game mode needs entries in `SAMPLE_GAMES`: [devSeed.test.ts](../../tests/integration/devSeed.test.ts) fails until every `MODE_KINDS` entry and every preset has one.

It never writes to a deployed database. Each of these is enough on its own:

| Layer | Mechanism |
| --- | --- |
| Only on request | Prisma 7 runs `migrations.seed` in [prisma.config.ts](../../prisma.config.ts) only for `prisma db seed`. `migrate deploy` (what `prod:db:migrate` runs), `migrate dev` and `migrate reset` never seed. The build, CI workflow and deploys don't call it; only the tests do, against the test database |
| Not in a build | It lives in `scripts/dev/`, which the app doesn't import. The [build assertion](#dev-login) fails a build whose output contains `__dev_sample__` or `dev-login.buzz-board.invalid` |
| Guard first | [seed.ts](../../scripts/dev/seed.ts) runs `checkSeedTarget` ([seedGuard.ts](../../scripts/dev/seedGuard.ts)) before it loads the database client, and exits 1 with `db:seed refused: <reason>. The dev seed only writes to a local development database.` |

`checkSeedTarget` refuses when:

- `NODE_ENV` is `production`, or `VERCEL` is set.
- The database the app would use (`DEV_DATABASE_URL`, else `DATABASE_URL`; empty counts as unset, as in `src/env.js`) is missing or isn't a valid URL.
- Its protocol isn't `postgresql:` or `postgres:`. `prisma+postgres:` (Prisma Postgres) is never local.
- Its host, or a `?host=` override in the URL, isn't local. Local means loopback (`localhost`, `127.x.x.x`, `::1`), a Unix socket directory (starts with `/`), or a name without dots such as the Docker Compose service `buzz-board-db` from `.env.example`. Hosted databases always have dotted names, and so do lookalikes such as `localhost.example.com`.

The seed sets `NODE_ENV` to `test` after the check, so the database client doesn't log every query, and exits when done because the live-update publisher holds a Redis connection open.

## Environment variables

Declared and validated in [env.js](../../src/env.js) (`emptyStringAsUndefined` is on).

| Variable | Required | Purpose |
| --- | --- | --- |
| `AUTH_SECRET` | Production | Auth.js secret |
| `NEXTAUTH_URL` | Production | Canonical origin. Auth.js reads `AUTH_URL` first, then this |
| `AUTH_DISCORD_CLIENT_ID`, `AUTH_DISCORD_CLIENT_SECRET` | Production | Enable the Discord provider when both are set |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET` | Production | Enable the Google provider when both are set |
| `DEV_LOGIN` | Never in production | `"0"` or `"1"`. `"1"` enables dev-login under `next dev` only |
| `NEXT_PUBLIC_QRCODE_BASE_URL` | Always | Prefix for the invite and recovery URLs the UI shows. The server returns only the path |

Not in `env.js` but read by Auth.js: `AUTH_TRUST_HOST` (host trust is on when `AUTH_URL`, `AUTH_TRUST_HOST`, `VERCEL`, `CF_PAGES` is set, or outside production), and `AUTH_URL`. Playwright sets `AUTH_TRUST_HOST=true` and `DEV_LOGIN=1`.

## Rules and invariants

- The owner is `Game.createdById`. No stored row can make someone an owner or remove the owner ([staffService.ts](../../src/server/staff/staffService.ts), `staffRoleFor`, `findHelper`).
- Player credentials are scoped to one game. `checkCredential` rejects one whose `gameId` differs from the resolved game, and one older than the finished game's reopen window.
- A removed player never authenticates: `removedAt` is checked on every request and the stored hash is replaced with the hash of an unknown value.
- Credentials (player, session, invite, recovery) are stored hashed. The raw player credential is readable by page scripts only in the fallback described above.
- Invite and recovery tokens are stored hashed, are single use, and are consumed only by an explicit redeem or accept call. Previews never consume them.
- Role changes take effect on the next request, because `GameAdmin` is read on every request. A removed helper gets UNAUTHORIZED and a demoted one FORBIDDEN ([staff.test.ts](../../tests/integration/staff.test.ts)).
- Never put private data (tokens, account names) in live messages. Redis messages say only which game changed.
- Credentials never reach logs: the client redacts tokens in its log lines ([redact.ts](../../src/utils/redact.ts)) and the server logs only whether a token was given.
- Services return `neverthrow` results and routers map them with `toTRPCError` ([errors.ts](../../src/server/api/errors.ts)). Auth middleware and tRPC endpoints throw `TRPCError` directly.

## Errors and edge cases

- `inviteNotFound` is NOT_FOUND, `inviteUsed` CONFLICT, `inviteRevoked` and `inviteExpired` PRECONDITION_FAILED, `playerLinked` PRECONDITION_FAILED, `playerNotFound` and `staffNotFound` NOT_FOUND, `notOwner` and `cannotChangeOwner` FORBIDDEN.
- Redis rate limits (`join`, `unknownCode`, `redeemLink`) fail open if Redis is down. `public.resumeLinked` counts against `join` and `user.invite.accept` against `redeemLink`, both keyed by account (`account:<userId>`). Chat limits fail closed.
- An account that was removed as staff but still has a player credential in the same game keeps playing as a player.
- The owner's `GameAdmin` row is still created by `createGame` (role `admin`). `staffRoleFor` ignores it, but `protectedGameGeneralProcedure` and `/game/[gameId]/scoreboard` check for a `GameAdmin` row, so those two paths depend on it existing.
- Known gaps, as the code stands:
  - `env.js` accepts `DEV_LOGIN="0"`, but `next.config.js` throws on any non-empty `DEV_LOGIN` outside `next dev`.
  - `VerificationToken` exists in the schema but is unused: only OAuth providers are configured.
  - A game that was never finished keeps its player credentials working until the player is removed. Only a finished game ends them (after the reopen window).

## Changing this subsystem

- [ ] Adding a provider: add its env vars to [env.js](../../src/env.js) (both schema and `runtimeEnv`), `.env.example`, CI placeholders, then a conditional entry in `providers` in [config.ts](../../src/server/auth/config.ts). Check the adapter's required `Account` fields.
- [ ] Adding a session field: extend the `Session` module augmentation and the `session` callback together.
- [ ] Changing a header or cookie name: update [gameCredential.ts](../../src/utils/gameCredential.ts) (the shared names), `gameAuth`, [gameCredential.ts](../../src/server/auth/gameCredential.ts), the [game-credential route](../../src/app/api/game-credential/route.ts), [gameTokenData.ts](../../src/app/_hooks/gameTokenData.ts), [react.tsx](../../src/trpc/react.tsx), [server.ts](../../src/trpc/server.ts) (`gameApi`) and the test helper in [integration.ts](../../tests/support/integration.ts).
- [ ] Issuing a player credential in a new place: store `hashToken(raw)`, return `withoutTokenHash(row)`, append `setCredentialCookie` to `ctx.resHeaders`, and have the client pass the player's id to `setGameTokenData` so it can confirm the cookie.
- [ ] Adding a procedure that stores or compares a credential: use `hashToken`, never the raw value, and never select `tokenHash` into a response.
- [ ] Seeding a session or credential straight into the database (a test or script): store `hashToken(raw)` and send the raw value as the cookie or header. Today that is [support.ts](../../tests/e2e/support.ts), the load runner [run.ts](../../scripts/load/run.ts) and the spike [twoInstance.ts](../../tests/spike/twoInstance.ts). A raw value in the `Session` table is never found, so every request from that user is unauthenticated.
- [ ] Adding a procedure type or capability: see [staff-and-invites.md](./staff-and-invites.md#changing-this-subsystem) and [api-layer.md](./api-layer.md).
- [ ] Touching dev-login: keep every layer in the table above, run `bun run build` (it runs the assertion), and run [devLogin.test.ts](../../tests/integration/devLogin.test.ts), [devLoginGate.test.ts](../../tests/unit/server/auth/devLoginGate.test.ts) and [devLogin.spec.ts](../../tests/e2e/devLogin.spec.ts). Code that only dev-login uses stays behind the dynamic import of `devLogin.ts`.
- [ ] Touching the dev seed: keep every layer in the [sample games](#sample-games) table and every `checkSeedTarget` refusal, and run [devSeedGuard.test.ts](../../tests/unit/devSeedGuard.test.ts), [devSeed.test.ts](../../tests/integration/devSeed.test.ts) and `bun run build`.
- [ ] Adding a game mode or a format option worth trying by hand: add it to `SAMPLE_GAMES` in [sampleGames.ts](../../scripts/dev/sampleGames.ts) and to the [sample games](#sample-games) table.
- [ ] Changing token handling for players or invites: update the Help articles `join-and-resume.md` and `helpers-and-roles.md` in `src/help/articles/`, and [data-and-auth-flows.md](../data-and-auth-flows.md) if it describes the flow.
