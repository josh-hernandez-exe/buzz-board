# Frontend

Every page a player, host or audience member sees: the routes in `src/app`, the server and client component split, the browser-side data layer, and the state the browser keeps. Styling lives in the [design system](../design-system.md); Help pages are covered in [help-system.md](./help-system.md).

## At a glance

| | |
| --- | --- |
| **Code** | [src/app](../../src/app) (routes), [_components](../../src/app/_components) (`client/`, `server/`, `ui/`, [GenericCard](../../src/app/_components/GenericCard/index.tsx)), [gameTokenData.ts](../../src/app/_hooks/gameTokenData.ts), [gameCredentialRoute.ts](../../src/app/_hooks/gameCredentialRoute.ts), [game-credential route](../../src/app/api/game-credential/route.ts), [react.tsx](../../src/trpc/react.tsx), [securityHeaders.js](../../src/securityHeaders.js), [server.ts](../../src/trpc/server.ts), [query-client.ts](../../src/trpc/query-client.ts), [useHotkeys.ts](../../src/utils/useHotkeys.ts), [theme.ts](../../src/utils/theme.ts), [modeSounds.ts](../../src/utils/modeSounds.ts), [synthSounds.ts](../../src/utils/synthSounds.ts) |
| **Data** | Nothing of its own. Reads game state through tRPC; keeps three `localStorage` keys, one script-set cookie and one DOM attribute in the browser, and holds the player credential in an `HttpOnly` cookie it cannot read |
| **Tests** | `tests/unit/app/**` (components and pages), `tests/unit/designTokens.test.ts`, `tests/unit/utils/modeSounds.test.ts`, e2e `hostJourney`, `chat`, `helpAndDisplay`, `multiTab`, `liveStreams`, `dashboard` in `tests/e2e/` |
| **Related docs** | [live-updates.md](./live-updates.md), [api-layer.md](./api-layer.md), [auth-and-identity.md](./auth-and-identity.md), [staff-and-invites.md](./staff-and-invites.md), [chat.md](./chat.md), [buzzer.md](./buzzer.md), [scores-and-scoreboard.md](./scores-and-scoreboard.md), [roster-and-teams.md](./roster-and-teams.md), [game-lifecycle.md](./game-lifecycle.md), [game-kit.md](./game-kit.md), [design-system.md](../design-system.md), [testing.md](../testing.md) |

## Overview

Buzz Board is a Next.js App Router app. Pages are **server components** that check who is asking, load the first copy of the data, and hand it as props to a **client component** that stays live. Components outside `src/app/_components/ui` are split by where they run:

- `_components/server/` has `AppHeader`, `HelpMarkdown`, `FactPanels` and `LogoMark` (the inline logo). They need no browser APIs.
- `_components/client/` (`"use client"`) holds everything interactive: panels, boards, forms, the live-state providers.
- `_components/ui/` is shadcn primitives plus the page building blocks in `page.tsx` (`PageShell`, `PageHeading`, `Panel`, `StatusPill`, `Notice`, `MessagePage`, `LinkButton`, `SiteHeader`, `Wordmark`). See the [design system](../design-system.md) for how to use them and for the [logo and brand assets](../design-system.md#logo-and-brand-assets). `GenericCard` is a legacy wrapper over `Panel`.
- `_hooks/` has `useGameTokenData` (with the helpers in `gameCredentialRoute.ts` that call `/api/game-credential`). `_lib/` is reserved for shadcn (`cn()`).

There is no `middleware.ts` or `proxy.ts`. Each page does its own access check and redirect.

The create form and game information card label the team/individual choice **Player grouping**, with **As teams** and **Individually** as the options. Client state and API calls use `playerGrouping`; this is independent of the optional game mode. Older open tabs receive the legacy `format` alias through [API compatibility](./api-layer.md#player-grouping-compatibility).

## Routes

| Path | Page | Who may view it, redirects | Data loaded | Main components |
| --- | --- | --- | --- | --- |
| `/` | [page.tsx](../../src/app/page.tsx) | Anyone. Dynamic because it calls `auth()` | None | The panels offer **Join a game** and **Sign in** (or **Go to my games**). The home `AppHeader` omits those destinations; it keeps Help and, when signed in, Sign out. |
| `/dashboard` | [dashboard/page.tsx](../../src/app/dashboard/page.tsx) | Signed in; otherwise redirects to `signInPath("/dashboard")` | Server: `api.user.game.getAll()` passed as `initialData` | `CreateGame`, `UserGameView` |
| `/join?code=` | [join/page.tsx](../../src/app/join/page.tsx) | Anyone. Passes `signedIn` to the form | Client queries only | `JoinGame` |
| `/invite/[token]` | [invite/[token]/page.tsx](../../src/app/invite/[token]/page.tsx) | Anyone may see the preview (`noindex`); a sign-in link replaces the button when signed out | Server: `previewStaffInvite` (token length 16 to 200) | `AcceptInvite` |
| `/recover/[token]` | [recover/[token]/page.tsx](../../src/app/recover/[token]/page.tsx) | Anyone holding the link (`noindex`) | Server: `previewRecovery` | `RecoverPlayer` |
| `/game/[gameId]/admin` | [admin/page.tsx](../../src/app/game/[gameId]/admin/page.tsx) | Staff only. No session goes to sign-in; no staff role redirects to `/dashboard` | Server: `gameApi(gameId).gameGeneral.currentGameState()` plus a `gameMode` lookup (`modeKind`, `modeFirst`) | `GameScope`, `GameAdminInfo` |
| `/game/[gameId]/user` | [user/page.tsx](../../src/app/game/[gameId]/user/page.tsx) | A player of this game. A credential for another game redirects to `/join`; no player shows a message page | Server: `gameUser.getSelfInfo()` and `currentGameState()` | `GameScope`, `PlayerStatus`, `PlayerTabs` |
| `/game/[gameId]/scoreboard` | [scoreboard/page.tsx](../../src/app/game/[gameId]/scoreboard/page.tsx) | Staff or a player; anyone else redirects to `/scoreboard/public` | Server: `currentGameState` | `Scoreboard` |
| `/game/[gameId]/scoreboard/public` | [public/page.tsx](../../src/app/game/[gameId]/scoreboard/public/page.tsx) | Anyone. Unknown game shows "Game not found"; other errors rethrow | Server: `api.public.currentGameState({ gameId })` | `PublicScoreboard` |
| `/help`, `/help/[articleId]`, `/help/for/[audience]` | [help](../../src/app/help) | Anyone, statically prerendered, never reads a session | Markdown files at build time | See [help-system.md](./help-system.md) |
| `/dev-login` | [page.dev.tsx](../../src/app/dev-login/page.dev.tsx), [route.dev.ts](../../src/app/api/dev-login/route.dev.ts) | Local development only (see below) | None | Sign-in form for the dev accounts; points to `bun run db:seed` for sample games |
| `/api/auth/[...nextauth]` | [route.ts](../../src/app/api/auth/[...nextauth]/route.ts) | NextAuth handlers | n/a | n/a |
| `/api/trpc/[trpc]` | [route.ts](../../src/app/api/trpc/[trpc]/route.ts) | `fetchRequestHandler` for GET and POST; the context reads the request headers and the fetch adapter's response headers (for `Set-Cookie`) | n/a | n/a |
| `/api/game-credential` | [route.ts](../../src/app/api/game-credential/route.ts) | The player credential cookie: GET checks and renews it, POST adopts a credential saved by an older version, DELETE expires it. POST and DELETE are same-site only. See [auth-and-identity.md](./auth-and-identity.md#player-credential) | n/a | n/a |

Notes:
- [layout.tsx](../../src/app/layout.tsx) sets the fonts (Atkinson Hyperlegible for body, Bricolage Grotesque for headings), puts `THEME_INIT_SCRIPT` in `<head>` so the theme is right before first paint, wraps children in `TRPCReactProvider`, and loads Vercel `SpeedInsights` only when `process.env.VERCEL` is set. [loading.tsx](../../src/app/loading.tsx) is a `role="status"` spinner.
- Only the Help routes are static. Every other page is dynamic because it reads cookies or the session.
- `page.dev.tsx` and `route.dev.ts` exist only because `next.config.js` adds `dev.tsx` and `dev.ts` to `pageExtensions` under `next dev`; a production build does not contain them. They are also gated by `devLoginEnabled()`, loopback-host and origin checks. See [auth-and-identity.md](./auth-and-identity.md).
- The staff check on the admin page is `gameAuth` followed by `staffRoleFor`: the owner is the game's `createdById`; anyone else needs a `GameAdmin` row for this game.

```mermaid
flowchart TD
  home["/ home"] --> join["/join"]
  home --> signin["Sign-in (auth or dev-login)"]
  home --> help["/help"]
  signin --> dash["/dashboard"]
  dash -->|create or open| admin["/game/:id/admin host desk"]
  join -->|join or resume| user["/game/:id/user player view"]
  recover["/recover/:token"] --> user
  invite["/invite/:token"] -->|accept| admin
  admin -->|Open audience display| pub["/game/:id/scoreboard/public"]
  admin -->|header link| board["/game/:id/scoreboard"]
  board -->|not a member| pub
  help --> article["/help/:articleId and /help/for/:audience"]
  admin -.->|Help links| article
  user -.->|Help links| article
```

## Server and client components

A page that needs live data follows one pattern:

1. The page (server) authenticates and calls a procedure directly through the server caller in [server.ts](../../src/trpc/server.ts): `api` for user-level calls, `gameApi(gameId)` for game-scoped calls (it sets the `x-buzz-board-game-id` header and is cached per request).
2. It passes the result as a prop: `GameScope initialState`, `UserGameView initialData`, `PublicScoreboard gameState`.
3. A client provider renders from that prop and replaces it as soon as the live stream delivers data.

`HydrateClient` wraps the pages, but nothing calls `.prefetch()` anywhere in `src`, so the dehydrated cache is effectively empty. The first paint's data arrives as props, not as a hydrated query cache. A client component's own `useQuery` calls (for example `gameAdmin.roster.list`) start fetching after hydration.

`gameApi()` returns its caller wrapped in `inertCaller`, a Proxy that answers `undefined` for `toJSON` and `then`, so React's dev-mode serialization does not trigger phantom procedure calls.

### Client data layer

[react.tsx](../../src/trpc/react.tsx) builds the browser tRPC client:

| Piece | Behaviour |
| --- | --- |
| `QueryClient` | Created per request on the server and as a singleton in the browser ([query-client.ts](../../src/trpc/query-client.ts)). `staleTime` is 30 s. SuperJSON is used for dehydrate and hydrate |
| `splitLink` | Subscriptions go through `httpSubscriptionLink` using `EventSourcePolyfill`, because the native `EventSource` cannot send custom headers. Everything else uses `httpBatchLink` |
| Headers | `x-trpc-source: nextjs-react`, plus `x-buzz-board-game-id` and, only in the fallback described under [Browser state](#browser-state), `x-buzz-board-game-user-token`, from module-level `extraHeaders`, updated by `updateExtraHeaders` (called by `useGameTokenData`). The player credential normally travels in its `HttpOnly` cookie, which the browser attaches itself |
| Logging | `loggerLink` in development, or when an operation fails; its `logOperation` redacts token fields (see [api-layer.md](./api-layer.md#logging)) |
| Server heartbeat | Stream pings every 2 s and clients reconnect after 3 s of silence (set in [trpc.ts](../../src/server/api/trpc.ts)) |

There is **no client polling**: no `refetchInterval` anywhere. Freshness comes from server-sent streams and from invalidating queries after mutations. The only timer is a 60 s `setInterval` in `HostRoomPanel` that refreshes "now" for the reopen window.

### How pages react to live changes

[live-updates.md](./live-updates.md) explains the bus and the streams. On the client:

- `LiveGameStateProvider` and `PublicLiveGameStateProvider` in [LiveGameState](../../src/app/_components/client/LiveGameState/index.tsx) open **one** stream per page (`gameGeneral.gameState` for members, `public.gameState` for the audience display). Children read it through `useLiveGameState()` or `usePublicLiveGameState()`, which return `data` (live state, or `initialState` until the first message), `status` and `hasLiveData`.
- Roster payloads arrive as full, delta or "same". `applyRosterUpdate` ([liveRoster.ts](../../src/utils/liveRoster.ts)) merges them and calls `subscription.reset()` when a delta does not fit.
- `LiveConnectionNotice` shows "Reconnecting… scores and buzzers may be out of date." only after a previously live game stream has been reconnecting for 3 continuous seconds. Recovery clears it immediately. Terminal errors still appear immediately: game not found (with a link home), forbidden (the server's message), or "Live updates stopped. Reload…".
- [ChatLive](../../src/app/_components/client/ChatLive/index.tsx) opens a separate `chat.live` stream that carries only pulses, with no message text. `useChatLive` extends active channels only. Hidden channels indicate changes and fetch on open. Losing permission removes the query; late responses cannot refill it. Channel policy and personal posting state come from the pulse, not a status request per message.
- Host panels that own a query refresh it when the live state changes: the mode panels invalidate `<mode>.hostView` when the mode part of the live state changes, `RosterPanel` invalidates `roster.list` when the set of players changes, `BuzzerPanel` invalidates `buzzer.history` when the buzzer state changes. After a mutation, panels call `api.useUtils()` invalidation.
- `gameGeneral.whoBuzzedIn` is still served but the client no longer subscribes to it.

```mermaid
sequenceDiagram
  participant B as Browser
  participant P as Next server page
  participant T as tRPC caller
  participant S as Stream endpoint
  B->>P: GET /game/:id/user
  P->>P: gameAuth reads cookies and headers
  P->>T: gameUser.getSelfInfo and currentGameState
  T-->>P: initial state
  P-->>B: HTML plus initialState prop
  B->>B: hydrate GameScope and run useGameTokenData
  B->>S: subscribe gameGeneral.gameState (the credential cookie goes along)
  S-->>B: live state (full roster)
  B->>B: LiveGameStateProvider replaces initialState
  S-->>B: later: roster delta or same
  B->>B: applyRosterUpdate, panels re-render
```

## Browser state

[gameTokenData.ts](../../src/app/_hooks/gameTokenData.ts), `ThemeToggle`, `useHotkeys`, [theme.ts](../../src/utils/theme.ts) and [MemberSoundControl](../../src/app/_components/client/GameSoundEffects/index.tsx) use browser storage.

| Store | Key | Purpose |
| --- | --- | --- |
| `localStorage` | `buzz-board-game-token-storage` | **Fallback only.** JSON `{ token, gameId, tokenStorage, tokensByGame }`, written only when the browser refuses the `HttpOnly` cookie, and read once to move a credential saved by an older version into the cookie. `tokenStorage` maps join code to credential and `tokensByGame` maps game id to credential. `token` and `gameId` are legacy fields kept for tabs opened before the maps existed |
| `localStorage` | `buzz-board-theme` | `light` or `dark`. Absent means follow the device |
| `localStorage` | `buzz-board-single-key-shortcuts` | Boolean, default off. Turns single-key host shortcuts on or off for this browser |
| `sessionStorage` | `buzz-board:player-muted`, `buzz-board:scoreboard-muted` | Separate per-tab mute choices for the phone and member scoreboard. Both default to sound on. If storage is blocked the choice lasts until reload. |
| Cookie | `buzz-board-game-id` | Most recently opened game. Not secret, not HttpOnly; set by the browser through `cookies-next`; 24 h |
| Cookie (`HttpOnly`) | `buzz-board-game-user-token.<gameId>` | The per-game player credential. **Set by the server** (join, account resume, recovery), 400 days, renewed by `GET /api/game-credential`. Page scripts cannot see it. Only in the fallback does the script also write a 24 h copy under this name and the legacy name `buzz-board-game-user-token` |
| DOM attribute | `data-theme-choice` on `<html>` | Current theme choice, so the theme works even when storage is blocked |

The credential cookie exists so server-rendered pages can authenticate a player before any client code runs, and so script (and anything injected into the page) cannot read it. On the server, `gameAuth` resolves the game id from the route `gameId`, then the `x-buzz-board-game-id` header, then the `buzz-board-game-id` cookie, and the credential from the `x-buzz-board-game-user-token` header, then `buzz-board-game-user-token.<gameId>`, then `buzz-board-game-user-token`. Staff authentication uses the NextAuth session cookie instead; see [auth-and-identity.md](./auth-and-identity.md#player-credential) for the cookie, the `/api/game-credential` route and the fallback.

How the hook is used:
- `useGameTokenData({ scopeGameId })` runs during first render. With a scope it sends only that game's id (and, in the fallback, its credential), so a credential for game A is never sent to game B.
- `GameScope` calls it before opening the live stream so the headers are set when the subscription starts. On the first load of a game page it also moves a credential from an older version's page storage into the cookie (`POST /api/game-credential`), or renews the cookie (`GET`).
- `JoinGame` and `RecoverPlayer` await `setGameTokenData({ ..., gameUserId })` and then navigate to `/game/{id}/user`. `setGameTokenData` asks the server whether the cookie holds that player and keeps the credential in page storage only when it does not.
- `UserGameView` records the game id when a host opens a game from the dashboard.
- "Leave this room on this device" (`leaveGame`) removes the credential from storage and script-set cookies, clears the headers and then asks the server to expire the cookie (`DELETE /api/game-credential`). `PlayerStatus` waits for it before going to `/join`.

## The host desk

[admin/page.tsx](../../src/app/game/[gameId]/admin/page.tsx) wraps [GameAdminInfo](../../src/app/game/[gameId]/admin/GameAdminInfo.tsx) in `GameScope`. The desk always shows `GameSoundEffects`, `HostGameBar` (name, status pill, role note, join code, "Copy join link", and "Open audience display" in a new tab) and a tab strip. Which tabs appear depends on the staff role (see [staff-and-invites.md](./staff-and-invites.md)) and the game's mode.

| Tab | Shown when | Panels |
| --- | --- | --- |
| Play | Role has `runGame` | While Ranked Answers runs: board, live turn and a miniature scoreboard (`MiniScoreboard`), with manual scores under a disclosure. Otherwise `BuzzerPanel` and `ScoresPanel`. |
| Ranked Answers, Category Grid, or Quiz | Role has `runGame` and the game has no mode or that mode kind; hidden during live Ranked play | `RankedAnswersPanel`, `CategoryGridPanel`, `SequentialQuizPanel` |
| Players | Always | `RosterPanel`: name/number search plus local team sort and filter in team games |
| Chat | Always | `ChatPanel as="staff"` |
| Room | Always | `HostRoomPanel`, `HelpersPanel`, `GameBasicInfoCard` (QR and code hidden) |

The opening tab is Play for live Ranked Answers and basic games, otherwise the unfinished mode's tab. A moderator (no `runGame`) starts on Players. A host in Ranked setup moves to Play when it starts; someone using Chat or Players stays there. Only staff get actionable hidden rows; players and the audience share the read-only board.

Procedures called by each panel (`gameAdmin.*` unless stated; all through the browser client in [react.tsx](../../src/trpc/react.tsx)):

| Panel | Queries | Mutations |
| --- | --- | --- |
| `BuzzerPanel` | `buzzer.history` | `startBuzzer`, `pauseBuzzer`, `resetBuzzer`, `addScore` (award to a team), `buzzer.judge`, `buzzer.undo`, `buzzer.redo`, `buzzer.setMode` |
| `ScoresPanel` | `scoreSteps` (refetched on mount) | `addScore`, `undoScore`, `redoScore`; "More score tools" adds `setScore` |
| `RosterPanel` | `roster.list` | `roster.renamePlayer`, `roster.renameTeam`, `roster.removePlayer`, `roster.setCaptain`, `roster.createRecoveryLink`, `movePlayerToTeam`; the embedded `GameAdminTeamControl` calls `addTeam`, `removeTeam`, `randomizeTeams`, `toggleFreezeTeams` |
| `HostRoomPanel` | `scoreSteps` (its `ScoreStepsSetting`) | `setScoreSteps`, `setJoiningOpen`, `setTeamAssignment`, `setCaptainsOnly`, `finishGame`, `reopenGame` (within `GAME_LIMITS.reopenWindowMs`), `duplicateGame` (then opens the copy), `deleteGame` (then goes to `/dashboard`) |
| `HelpersPanel` | `staff.list` | `staff.createInvite`, `staff.revokeInvite`, `staff.setRole`, `staff.remove` |
| `ChatPanel` | `chat.status`, `chat.channel`, `chat.moderation.recent`, `chat.moderation.mutes` | `chat.send`, `chat.setEnabled`, `chat.setUsage`, `chat.setProjection`, `chat.setProjectionNames`, `chat.moderation.mute`, `unmute`, `remove`, `pin`, `clear`, `setPolicy`; live pulses via `chat.live` |
| `RankedAnswersPanel`, `CategoryGridPanel`, `SequentialQuizPanel` | `<mode>.hostView`; quiz also `sequentialQuiz.responses` | `<mode>.saveDraft`, `discardDraft`, `start`, `act`, `undo`, `end`; Ranked Answers and Category Grid also use `startBuzzer`, `pauseBuzzer`, `resetBuzzer` and `buzzer.judge` |

Details worth knowing:
- Mode panels show "Loading…" until `hostView` returns **this** game's view (`query.data.gameId === gameId`), because the query cache is not keyed by game. See [game-kit.md](./game-kit.md).
- Ranked Play refreshes the host view on both board and window changes. In plain Buzz race a second desk must pick up the new step even when a pass changed no visible rows. Pausing an open queue preserves the current answering team.
- Ranked Play's sticky bar is `MiniScoreboard` plus **Undo last action**. `teamTiles` labels each team from the public board projection (`control`, `currentTeam`, `eligibleBuzzTeams`, `lockedOut`, `cycleUsed`, `stealers`, `faceOffTeams`, `teams`) and the live `buzzWinner` or `buzzQueue`, not from team `buzzerState`: the ranked window marks played and struck-out teams both `rejected`, and every team `available` during a streak. Each tile keeps its label line when blank so the bar never changes height. Tiles sit in one row from the `sm` breakpoint and in two columns below it, so every team's name and state stay visible on a phone instead of scrolling out of view. A team picked locally under **Team answering** in plain Buzz race isn't in shared state, so only the turn card names it.
- The turn card (`TeamGuess`) shows `BuzzedInNotice` from `GameWhoBuzzedIn` under its heading, the same avatar and "Bo from Team 3 buzzed in." line players see, or "Called by host" on buzzer boards when nobody buzzed. Played and struck-out teams are on the mini scoreboard, not on the card. The board's status line (`boardStatus` in `RankedAnswersBoard`) no longer lists who can buzz or sits out; the team cards show that.
- In fair rotation, **Team answering** assigns the floor on the server, not just in the host tab. The board on all three surfaces distinguishes waiting for the host, listening for a buzz, and a team on the floor. **Manual score tools** offers preset increments; exact edits stay under **More score tools**.
- Outside buzz-driven phases, Play shows the separate phone buzzer controls only while it is listening or has a holder. This lets a host close an inherited queue and clear its claim without judging a fixed turn or switching tabs.
- `QuestionLibrary`, `BankJson`, `QuestionEditor` (with `MediaEditor`) and `DraftConflict` are shared by the Category Grid and Quiz editors.
- Keyboard shortcuts are registered with `useHotkeys`: the buzzer panel uses O (open or close), N (next question), C, W and S (judge in queue mode); Ranked Answers uses digits for answer ranks and X for a strike; Quiz uses N, L and R; Category Grid uses C, W, R and B. `useHotkeys` ignores a key while someone is typing, when a modifier is held, while a dialog is open and on key repeat, and when the preference is off. The preference is off until a host ticks **Single-key shortcuts** in `HotkeyHint`, so a stray key or a spoken word with speech input can't judge or score by accident (WCAG 2.1.4). `HotkeyHint` lists the keys only while shortcuts are on, and buttons set `aria-keyshortcuts` only while shortcuts are on.
- Chat opens its stream only while `ChatPanel` is mounted.

## The player view

[user/page.tsx](../../src/app/game/[gameId]/user/page.tsx) renders `PlayerStatus` (header) and `PlayerTabs` inside `GameScope`. It uses `SiteHeader` with only a Help link, so a phone has room for the buzzer.

- **Header** (`PlayerStatus`): game name and code, "You are X on Y", the captain note, a finished banner, a Help link in a new tab, "Save this player to my account" (`linkAccount`) and a "Leave this room on this device" disclosure (`leaveGame`).
- **Scores** shows the current player's or team's points. Expanding it mounts the read-only `MiniScoreboard` with live game and buzzer status. It uses the existing member snapshot, never a host view or a second stream. Individual games sort by descending score and show ten tiles; team games keep team order. Closing it removes the tiles.
- **Tabs** (`PlayerTabs`): Buzzer, Team (team games only), Chat, Info. The default is Team for a team game where the player has no team yet, otherwise Buzzer. The Chat tab is always present; when chat is off it explains that.
  - Buzzer: `LiveFinalStandings`, the three mode boards (`LiveRankedAnswersBoard`, `LiveCategoryGrid`, `LiveSequentialQuiz`, each rendering only for a running mode of its kind), `GameBuzzerTab` (`gameUser.buzzIn` with a `requestId`) and `GameWhoBuzzedIn`. The buzz button is disabled while a buzz is in flight, or when the live stream is healthy and the state says the player cannot buzz (with a reason line). While the stream is reconnecting it stays enabled, so the server decides.
  - Team: `TeamCaptainCard` and `TeamSwitcherTab` (`gameUser.changeTeams`, `getSelfInfo`, `handCaptaincy`).
  - Info: `GameBasicInfoCard`, `GameUserInfoCard` (with `GameUserEditSheet`: `changeName`, `changeTeamName`) and `GameUserTeamInfoCard` (`getSelfTeamInfo`).
- **Wide screens:** when chat is on, from 1024 px (`useMediaQuery("(min-width: 64rem)")`) chat normally sits beside the tabs and the Chat tab is hidden. With `chatOnDemand`, the tab stays and chat mounts only when selected. When off, the player tab uses member state rather than mounting `ChatPanel`.
- **Economy:** owners and co-hosts can apply the preset or change individual settings on the desk. [UsageEstimate](../../src/app/_components/client/ChatPanel/UsageEstimate.tsx) runs the same [pure model](../../src/utils/gameUsage.ts) as the local planner without loading any profiling, billing or Docker code. Editing numbers neither saves nor sends them.
- **Joining** (`JoinGame`): a 6-character `InputOTP` code, a nickname and `public.joinGame`. Each complete code runs a `resumePreview` query (answered from the credential cookie, never cached), and a signed-in account with no resumable player adds `linkedPlayers` with `resumeLinked`. Nothing joins automatically; "Resume" (`joinGame` with `resume: true`) and "Join as someone new" are explicit buttons. Success awaits `setGameTokenData` and navigates to `/game/{id}/user`. `RecoverPlayer` redeems a one-time recovery link with `public.redeemRecovery`. See [roster-and-teams.md](./roster-and-teams.md) and [auth-and-identity.md](./auth-and-identity.md).

## Audience display and scoreboards

- **Audience display** (`/scoreboard/public`): `PublicScoreboard` under `PageShell stage width="full"`. It shows "How to join" with the code and a QR code (`JoinQrCode`, built from `NEXT_PUBLIC_QRCODE_BASE_URL`), a buzzer status line, the three mode boards at `size="large"`, final standings, the queue, team cards and, when a host projects Everyone chat, a "Projected Everyone chat" panel of `projectedMessages` (sender line above each body). It uses `PublicLiveGameStateProvider` and receives public state only. It shows no host controls and no internal ids. Sound is **off** until someone presses "Turn on sound", which unlocks audio.
- **Member scoreboard** (`/scoreboard`, `Scoreboard.tsx`): team and player cards sorted by index in team games or by score in individual games, a leading star, and a join hint unless the game has finished.
- **Split displays:** `HostGameBar` also links to `?view=scores` (compact scores, queue, final standings and optional projected chat) and `?view=questions` (active mode or buzzer status). Each tab starts silent, opens one public stream and uses the same public snapshot as the combined view. These are presentation choices, not separate permissions. Only the combined display shows the join QR code.

Both are described from the scoring side in [scores-and-scoreboard.md](./scores-and-scoreboard.md).

## Theme, sounds and styling

- **Theme.** `THEME_INIT_SCRIPT` sets the `dark` class before paint. With no saved choice the palette follows `prefers-color-scheme`, including device changes while the page is open. `ThemeToggle` shows **Light mode** or **Dark mode** from that same class. Activating it switches directly to the opposite palette and remembers the choice; if storage is blocked, the override lasts until the page is reloaded.
- **Mute.** The player header follows the live team assignment (silent without a team); the member scoreboard covers all teams. Muting unmounts cue listeners, pauses clips and closes any public tone context, including scheduled tones. Re-enabling starts at the current snapshot. User-started question media keep their own controls.
- **Sounds.** `GameSoundEffects` (host desk, player page) and `PublicGameSoundEffects` (audience display, muted until enabled) play `/sounds/buzz-in.mp3` (volume 0.5) when a team's buzz goes from available to selected and `/sounds/wrong-answer.mp3` (volume 0.4) when a selected team is rejected. On the player page this is filtered to the player's own team. Only the audience display also plays mode cues: the pure `modeSoundCues(prev, next)` returns `reveal`, `correct` or `strike`, `ModeSounds` staggers them by 250 ms, and `synthSounds.ts` plays them as Web Audio tones, so no extra audio files or licences are needed.
- **Styling.** Tokens live in `src/styles/globals.css` and `components.json` is shadcn "new-york". A unit test rejects raw palette colours in `src/app`. Use the building blocks and tokens described in [design-system.md](../design-system.md) rather than restating them here.

## Security headers

[next.config.js](../../next.config.js) sends the headers built by [securityHeaders.js](../../src/securityHeaders.js) on every response (a plain `.js` file because the config loads it before TypeScript is compiled). Production and `next dev` differ only in the two development allowances.

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'`; `script-src 'self' 'unsafe-inline'` (plus `'unsafe-eval'` in dev); `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob: https:`; `media-src 'self' blob: data: https:`; `font-src 'self' data:`; `connect-src 'self'` (plus `ws: wss:` in dev for hot reload); `frame-src https://www.youtube-nocookie.com`; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin`, so media hosts and YouTube never see a game or recovery link path |
| `Permissions-Policy` | camera, microphone, geolocation and payment off |

Why it is shaped this way:

- There are **no nonces**: they would make every page render dynamically (and break static pages and caching). So inline scripts are allowed, which the theme bootstrap script needs. The policy does not stop an injected inline script from running. It stops that script sending data off the site: `connect-src 'self'` means a player token can only be sent to this app's API (an image request to another host can still carry a little data).
- `img-src` and `media-src` allow any `https:` host because hosts choose their own question media ([question-bank-and-media.md](./question-bank-and-media.md)). `frame-src` allows only the privacy-enhanced YouTube embed, which is the one frame the app opens.
- `form-action` is deliberately unset: Auth.js posts a form to `/api/auth/signin/<provider>` and redirects to the provider, and `form-action 'self'` would block that redirect.
- Sounds are same-origin files in `public/sounds`, the live stream is same-origin, and the Vercel Speed Insights script is served from the same origin, so none of them needs an extra source. A new third-party script, font, frame or API needs an entry here, or the browser blocks it silently.

## Rules and invariants

- Pages and controls work at 360 px wide and with a keyboard ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
- Player pages run from a 360 px phone to a desktop. Host desks are for tablets and desktops and must not break on a phone. Below 1024 px the header collapses into a **Menu** (`HeaderMenu` closes on a choice, an outside tap or Escape). The Play tab goes to two columns, and chat sits beside the buzzer, at 1024 px.
- Colour contrast is meant to hold in light and dark ([design-system.md](../design-system.md)); focus rings are visible; single-key shortcuts are off until a host turns them on; notices use `role="status"` or `aria-live`.
- Limits and labels come from `src/utils/gameRules.ts`, `capabilities.ts` and `chatLimits.ts`, never typed into component copy.
- A game-scoped client never sends another game's credential (`scopeGameId`), and a host panel never edits another game's cached view.
- The audience display loads only `public.*` data, and Help never reads a session, a game or the database.
- Colours come from design tokens, not raw palette classes (enforced by `designTokens.test.ts`).

## Errors and edge cases

- Mutation errors render through `ErrorNotice`, which shows the server's message and, when the error carries `data.help`, a "What can I do?" link that opens in a new tab so the page and typed input survive. See [help-system.md](./help-system.md).
- Blocked `localStorage` or cookies: the theme still works through the DOM attribute. If the browser refuses the `HttpOnly` cookie, the player credential falls back to `localStorage` and the request header, so it keeps working until the storage is cleared; with both blocked a player must rejoin after a reload.
- Stream failures show the banners listed above; see [live-updates.md](./live-updates.md) for reconnection.
- A removed or demoted helper loses access on the next request because the role is re-derived each time; open panels then show their error notices.
- The audience display shows "Game not found" for an unknown game id; other errors surface as an error page.

## Changing this subsystem

- [ ] New page: add the access check and redirect inside the page, load data on the server where it speeds up the first paint, and pass it as a prop to a client provider. Add a row to the route table above.
- [ ] New live data on a page: add it to the existing single stream rather than opening a second subscription; see [live-updates.md](./live-updates.md).
- [ ] New host panel: take `gameId`, wait for this game's data, add it to `GameAdminInfo` behind the right `can(role, ...)` check, update the procedure table, and add a unit test under `tests/unit/app/_components/client/<Panel>/`.
- [ ] New third-party script, image host, font, frame or API call from the browser: add it to [securityHeaders.js](../../src/securityHeaders.js) and [securityHeaders.test.ts](../../tests/unit/securityHeaders.test.ts), and check the browser console for a Content-Security-Policy message.
- [ ] New browser storage key: add it to the table above and prefix it `buzz-board-`.
- [ ] New shortcut: use `useHotkeys`, set `aria-keyshortcuts` only when shortcuts are on, and mention it in the Help article.
- [ ] New user-visible behaviour: update the matching Help article and `helpHref` links ([help-system.md](./help-system.md)).
- [ ] Check it at 360 px and with the keyboard, in light and dark, then run `bun run test` and the relevant e2e spec ([testing.md](../testing.md)).
