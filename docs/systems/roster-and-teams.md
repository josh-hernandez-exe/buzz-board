# Roster and teams

Who is in a game and on which team: joining, names and name locks, moving, removing, team add and delete, random assignment, captains, and the live player list.

## At a glance

| | |
| --- | --- |
| **Code** | [gameService.ts](../../src/server/games/gameService.ts) (`joinGame`, `resumePreview`), [rosterService.ts](../../src/server/roster/rosterService.ts) (`renamePlayer`, `renameTeam`, `movePlayer`, `removePlayer`, `randomizeTeams`, `addTeam`, `setTeamSwitching`), [captains.ts](../../src/server/roster/captains.ts), [liveRoster.ts](../../src/utils/liveRoster.ts), [displayName.ts](../../src/utils/displayName.ts), [rosterTracker.ts](../../src/server/live/rosterTracker.ts), [gameUser.ts](../../src/server/api/routers/gameUser.ts), the team and roster procedures in [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts), `joinGame` in [public.ts](../../src/server/api/routers/public.ts), [identityService.ts](../../src/server/identity/identityService.ts) (recovery links) |
| **Data** | [GameUser](../database.md#gameuser), [GameTeam](../database.md#gameteam), [GameOperation](../database.md#gameoperation) (the random-assignment receipt) |
| **UI** | [JoinGame](../../src/app/_components/client/JoinGame/index.tsx), [RecoverPlayer](../../src/app/_components/client/RecoverPlayer/index.tsx), [TeamSwitcherTab](../../src/app/_components/client/TeamSwitcherTab/index.tsx), [GameTeamSelection](../../src/app/_components/client/GameTeamSelection/index.tsx), [GameUserEditSheet](../../src/app/_components/client/GameUserEditSheet/index.tsx), [RosterPanel](../../src/app/_components/client/RosterPanel/index.tsx), [GameAdminTeamControl](../../src/app/_components/client/GameAdminTeamControl/index.tsx), [LiveGameState](../../src/app/_components/client/LiveGameState/index.tsx) |
| **Tests** | [roster.test.ts](../../tests/integration/roster.test.ts), [rosterIdentity.test.ts](../../tests/integration/rosterIdentity.test.ts), [captains.test.ts](../../tests/integration/captains.test.ts), [teamRandomization.test.ts](../../tests/integration/teamRandomization.test.ts), [liveState.test.ts](../../tests/integration/liveState.test.ts), [displayName.test.ts](../../tests/unit/utils/displayName.test.ts), [liveRoster.test.ts](../../tests/unit/utils/liveRoster.test.ts), [JoinGame.test.tsx](../../tests/unit/app/_components/client/JoinGame/JoinGame.test.tsx), [roster.spec.ts](../../tests/e2e/roster.spec.ts) |
| **Related docs** | [team-captains](../game-flow/team-captains.md) (captain behaviour), [game-lifecycle](./game-lifecycle.md), [auth-and-identity](./auth-and-identity.md) (credentials, account links), [staff-and-invites](./staff-and-invites.md) (capabilities), [game-transactions](./game-transactions.md), [live-updates](./live-updates.md), [load-scaling](../load-scaling.md), [database](../database.md) |

## Overview

A **player** is a `GameUser` row in one game. Players are guests: joining never needs an account, the server issues a random credential, and that credential (kept in an `HttpOnly` cookie, stored only as a hash) is the player's identity. A player may be saved to an account later (`gameUser.linkAccount`) or recovered by a host after losing the device; both are described in [auth-and-identity](./auth-and-identity.md) and summarised here only where they touch the roster.

A **team** is a `GameTeam` row. In a team game, teams are the unit players belong to and scores accrue to. In an individual game there are no host-managed teams; each player gets a hidden **backing team** named after them, because the score and buzzer code is team-based throughout.

This subsystem owns:

- joining, resuming and placing new players;
- team add, delete and renumber, moving players, random assignment and the team-switching lock;
- player and team names, the rename locks and `nameVersion`;
- removing players;
- captains (the data and the repair rule; the gameplay is in [team-captains](../game-flow/team-captains.md));
- the player list on the live game-state stream.

It does not own scoring, the buzzer, chat channels or who may do what (the capability table is in [staff-and-invites](./staff-and-invites.md)).

## Architecture

```mermaid
flowchart LR
  subgraph Players
    JG["JoinGame"]
    TAB["TeamSwitcherTab"]
    EDIT["GameUserEditSheet"]
  end
  subgraph Hosts
    RP["RosterPanel"]
    TC["GameAdminTeamControl"]
  end
  PUB["public.joinGame"]
  GU["gameUser router"]
  GA["gameAdmin router: team and roster.*"]
  JS["gameService.joinGame"]
  RS["rosterService.ts"]
  CAP["captains.ts"]
  LOCK["withGameLock"]
  LIVE["rosterTracker and liveRoster"]
  JG --> PUB --> JS
  TAB --> GU
  EDIT --> GU
  GU --> RS
  RP --> GA
  TC --> GA
  GA --> RS
  JS --> LOCK
  RS --> LOCK
  RS --> CAP
  JS --> CAP
  LOCK --> LIVE
```

Every membership change runs under `withGameLock` ([game-transactions](./game-transactions.md)) and ends with `repairCaptains` where it can change who is on a team. After the commit, the router notifies the live feed (`emitUpdatedGameState` for player routes, `publishAfterCommit` through `gameControl` for host routes). The two exceptions that do not take the lock are `addTeam` and `toggleFreezeTeams` (see [Errors and edge cases](#errors-and-edge-cases)).

## Data

### `GameUser`

| Field | Meaning |
| --- | --- |
| `index` | The player number, `max + 1` at join, counting removed players, so a number is never reused. Used for the default name and for ordering. |
| `name`, `nameVersion` | Display name and a counter that goes up on every name change, so a stale editor can be refused (`nameChanged`). |
| `allowSelfRename` | When `false`, the player cannot rename themselves; staff still can. Default `true`. |
| `gameTeamId` | The team, or `null` (not placed yet, team deleted, or unassigned by staff). In an individual game it is the backing team. |
| `tokenHash` | SHA-256 of the credential, unique. The raw value is never stored. Replaced with the hash of a fresh unknown value on removal, and with the hash of a new real value on recovery and on `resumeLinked`. |
| `userId` | Set when the player is saved to an account. Joining while signed in never sets it. |
| `removedAt` | Set when staff remove the player. Everything that lists or authenticates players filters on `removedAt: null`. |
| `data` | JSON, never written. |

### `GameTeam`

| Field | Meaning |
| --- | --- |
| `index` | Position among the game's teams, unique with `gameId`, kept gapless by `removeTeam`. Teams are named `Team <index>` when added. |
| `name`, `nameVersion` | As for players. |
| `allowMemberRename` | When `false`, members cannot rename the team; staff still can. Default `true`. |
| `captainId` | The captain, unique, `SetNull` if the player row is deleted. |
| `buzzerState` | Owned by [buzzer](./buzzer.md). |
| `data` | JSON, never written. |

### Individual games

`joinGame` creates the backing team in the same transaction as the player: `name` is the player's name, `index` is the highest team index plus one. Rules that follow:

- A rename keeps the two names equal and increments the backing team's `nameVersion` too.
- There are no team procedures for these games: `addTeam`, `removeTeam` and `toggleFreezeTeams` return BAD_REQUEST ("Individual player grouping does not support team controls."), and `movePlayer`, `renameTeam`, `randomizeTeams` and `setCaptain` return `teamsNotSupported`.
- Removing a player skips their place in the buzz queue (`releaseTeamsFromQueue`), because they are their own team. No code deletes the backing team, so its score stays.

### Names

`normalizeName(raw, max)` in `displayName.ts` is the only validator, used for nicknames, player names, team names and (with `maxGameName`) game names:

1. Normalise to NFC and trim.
2. Empty is `empty`.
3. A C0 or C1 control character, a Unicode line or paragraph separator (U+2028, U+2029), or a bidi embedding, override or isolate control is `forbiddenCharacter`.
4. More than `NAME_LIMITS.maxDisplayName` (40) **code points** is `tooLong`.

Names are not NFKC-folded and are not made unique: two players can share a name. Emoji, combining marks and joiners are kept. `nameErrorMessage` produces the text for the error mapping. The router inputs accept up to 400 characters (`z.string().max(400)`) and the join form's `maxLength` is 80, so the real limit is applied by `normalizeName`, not by the schema.

## Flows

The staff Players tab filters the live roster locally. Name or player-number search combines with a team ID, **No team**, or **All teams**. A rename keeps the selection; deleting the selected team falls back to all. Player number is the default order. Team order uses the current numeric team index, then player number, with unassigned players last. Individual games omit both team controls. These choices never change assignments or permissions.

### Joining

`public.joinGame` is a public procedure with a rate limit. The client sends the code and a nickname. To resume it sends `resume: true`, and the server finds the credential in the player's `HttpOnly` cookie (an older client may still send a `token`).

```mermaid
sequenceDiagram
  participant C as JoinGame
  participant R as public.joinGame
  participant S as joinGame
  participant D as Database
  participant F as Live feed
  C->>R: gameCode, nickname (resume true to resume), cookie
  R->>R: rate limit "join"
  R->>S: joinGame(code, token?, resume?, cookieToken, nickname)
  S->>D: find Game by upper-cased code
  Note over R,S: unknown code returns gameNotFound and counts against "unknownCode"
  opt credential (token, or the cookie when resume) belongs to an active player of this game
    S-->>R: resumed, same player, name and team unchanged
  end
  S->>S: validate nickname if given (invalidName)
  S->>D: withGameLock
  S->>D: refuse if finished or joining closed
  S->>D: index = max GameUser.index + 1
  S->>D: team: backing team, fewest players, or none
  S->>D: create GameUser with the hash of a new credential
  S->>D: repairCaptains
  S-->>R: gameUser (no hash), token, resumed false
  R->>F: emitUpdatedGameState (new players only)
  R-->>C: Set-Cookie httpOnly, gameId, token (once)
  C->>C: confirm the cookie, open /game/id/user
```

Details:

- **Resume first.** A credential that matches an active (not removed) player of this game, in a game not finished longer than the reopen window, returns that player with `resumed: true` and ignores the new nickname. It runs before the finished and joining-closed checks and without the lock, so a returning player can still open a game that has just finished or one that has closed joining. The cookie is only consulted when `resume` is `true`, so "Join as someone new" on a shared device always creates a new player. A resume from the cookie leaves the credential out of the response and renews the cookie; the body has `token: undefined`.
- **Name.** A non-blank nickname is validated; a blank or missing one becomes `Player <index>`. The nickname field is `nickname` in errors.
- **Team placement** depends on `Game.playerGrouping` and `Game.teamAssignment`:

| Player grouping and assignment | New player lands |
| --- | --- |
| Individual | On a new backing team named after them. |
| Team, `auto` | On `leastPopulatedTeam`: the team with the fewest active (non-removed) players, lowest `index` on a tie. No teams at all gives no team. |
| Team, `choose` | With no team. The player picks on the Team tab (`changeTeams`). |
| Team, `staff` | With no team. A host moves them (`movePlayerToTeam`). |

- **Guests only.** The server sets the credential as an `HttpOnly` cookie and returns it once; the browser keeps it out of page storage when the cookie took (see [auth-and-identity](./auth-and-identity.md#player-credential)). A signed-in joiner is still a guest; no account data is stored in the player's name or row. Saving the player to an account is a separate action.
- **Signed-in players** see `linkedPlayers` (players already saved to their account for this code) and can `resumeLinked`, which rotates the credential (a new one is issued and set as the cookie) and does not create a player.
- **Preview.** `resumePreview` returns the game name, nickname and team name (team games only) so the join screen can offer "Resume as". It answers only for the holder of a working credential (the cookie, or a `token` from an older client) and is null for an unknown code, so it does not authenticate anything or reveal which codes exist.

### Guest recovery

A guest who lost the device asks a host (`recoverGuests`: owner and co-host) for a link. `roster.createRecoveryLink` stores only a hash, makes the link valid for `RECOVERY_LINK_LIFETIME_MINUTES` (15), revokes earlier unused links for the same player, and refuses a player who is already saved to an account (`playerLinked`) or removed (`playerNotFound`). `public.redeemRecovery` (rate limited) swaps in a **new credential** (a new `tokenHash`, set as the cookie on the new device) under the game lock and marks the link used, so the old device stops working. Name, team, points and name locks are untouched. The recover page only redeems when the person selects "Continue as <nickname>"; loading the page just previews the link. See [auth-and-identity](./auth-and-identity.md).

### Team assignment, switching and the lock

`Game.teamAssignment` decides who places players (see above). `Game.settings.freezeTeams` is a separate lock on player-driven moves. A player's `changeTeams` is accepted only if all of these hold, checked in this order inside `movePlayer`:

1. It is their own record and a real target team (the target cannot be `null`).
2. They are not already on that team (a no-op, `changed: false`).
3. The game is not finished (`gameFinished`).
4. The assignment is not `staff` (`hostAssignsTeams`, FORBIDDEN).
5. Teams are not frozen (`teamSwitchingOff`, FORBIDDEN).
6. The buzzer is not open (`buzzerOpen`, CONFLICT).
7. The target team exists in this game (`teamNotFound`).

Staff moves (`movePlayerToTeam`, capability `moveRoster`, which moderators have) skip steps 3 to 5 and may target `null` to unassign. They still wait for the buzzer to close, and a non-null target must exist in this game. Points stay with the team that earned them; a moved player takes none with them.

`toggleFreezeTeams` (owner and co-host, team games only; service `setTeamSwitching`) sets `settings.freezeTeams` under the game lock. It reads the settings inside the lock and writes nothing when the value already matches, so it neither acts on stale settings nor overwrites the `lockTeams` write of a shuffle that ran at the same time. It has no finished check in the service (the UI disables the switch on a finished game). It is not changed by `setTeamAssignment`; a host who wants players to choose again may have to change both, as the Help article says.

### Moving a player and repairing the captain

```mermaid
sequenceDiagram
  participant P as Player or staff
  participant R as changeTeams or movePlayerToTeam
  participant M as movePlayer
  participant D as Database
  participant K as repairCaptains
  participant F as Live feed
  P->>R: target team (null allowed for staff)
  R->>R: credential valid, or moveRoster capability
  R->>M: movePlayer(actor, player, target)
  M->>D: withGameLock: load game and active player
  M->>M: actor checks, buzzer closed, target exists
  M->>D: update GameUser.gameTeamId
  M->>K: repairCaptains(tx, gameId)
  K->>D: read each team's captain
  K->>D: clear stale captainId values first
  K->>D: earliest active member becomes captain
  M-->>R: changed
  R->>F: notify (only when changed)
```

`repairCaptains` is the single place that keeps `GameTeam.captainId` valid. A captain is valid when they are on that team and not removed. For every team without a valid captain it clears the old `captainId` (a player can lead only one team, so a captain who moved must be released before the unique index lets them lead elsewhere), then sets the earliest active member by `(index, createdAt)`, or leaves the team without a captain if it is empty. It runs inside the caller's lock after join, move, removal, random assignment, `setCaptain` and `setCaptainsOnly`, and does nothing for individual games. It is not called by `removeTeam`, which has no remaining members to repair.

I checked [team-captains.md](../game-flow/team-captains.md) against the code: its description of automatic selection, who can choose a captain, the always-on maintenance, and `mayActForTeam` is accurate. It lists join, move and removal as the repair triggers; random assignment and `setCaptain` also run it.

Captain choice and enforcement:

- `setCaptain` is called by staff (`roster.setCaptain`, `moveRoster`) or by the current captain (`gameUser.handCaptaincy`). The target must be an active player on a team (`playerNotFound`, `notTeamMember`). A player actor must already be the captain of that team (`notCaptain`). It touches `Game.updatedAt`.
- `Game.captainsOnly` is changed by `gameAdmin.setCaptainsOnly` (and at creation); the rule is evaluated by `mayActForTeam(game, team, gameUserId)`, which is true for everyone unless the game is a captains-only team game and the team has a different captain.

### Team add, delete and renumbering

Both are owner and co-host actions (`runGame`) on team games.

**`addTeam`** (service `addTeam` in `rosterService`) runs under the lock, so two hosts cannot take the same `index`:

1. `teamsNotSupported` for an individual game, `gameFinished` for a finished one.
2. `teamLimit` (`PRECONDITION_FAILED`, "A game can have at most 8 teams.") when the game already has `GAME_LIMITS.maxTeams` teams.
3. Create `Team <highest index + 1>`, return it, and let the router notify viewers.

**`removeTeam`** runs under the lock:

1. Find the team in this game (`NOT_FOUND`, "Game team not found").
2. `releaseTeamsFromQueue`: in queue mode, skip the team's waiting or answering place in the current question.
3. Set `gameTeamId = null` on every `GameUser` of the team, removed ones included. This is deliberate: the schema's `GameUser` to `GameTeam` relation is `onDelete: Cascade`, and without this step the players would be deleted with the team.
4. Delete the team. Its team chat channel and messages go with it through the schema cascade ([chat](./chat.md)).
5. Renumber the later teams one at a time, lowest first. `(gameId, index)` is unique and Postgres checks it row by row, so one `index - 1` update can collide depending on row order. [roster.test.ts](../../tests/integration/roster.test.ts) stores the rows in the worst order on purpose.

What survives: players keep their name, credential and name locks; their points do not follow them (the team's score drops out of the standings); `ScoreEffect`, `BuzzClaim`, `BuzzQueueEntry` and `TeamAnswer` rows keep their team ids because those columns are not foreign keys. Captains need no repair: the deleted team's `captainId` goes with the row.

**Teamless players.** A team game player with `gameTeamId = null` is still in the game and still gets live state. They cannot buzz: the player's buzzer reads "Pick a team to play." (or "Waiting for your host to put you on a team." when the assignment is `staff`). The player page opens on the Team tab for them. The tab shows a notice instead of choices when the assignment is `staff` ("Your host assigns teams") or when teams are locked ("Teams are locked for now"); otherwise [GameTeamSelection](../../src/app/_components/client/GameTeamSelection/index.tsx) lists the teams with a one-tap Join, or "There are no teams yet. Your host will add some." Choosing goes through the ordinary `changeTeams` checks, so a frozen lock, a `staff` assignment or an open buzzer still apply after a deletion, and the host's way out is `movePlayerToTeam` or lifting the lock. `auto` assignment only places new players; it does not re-place teamless ones. [roster.test.ts](../../tests/integration/roster.test.ts) pins each restriction.

### Renaming

Two procedures per target, with a different caller:

| | Player route | Staff route |
| --- | --- | --- |
| Player name | `gameUser.changeName` | `gameAdmin.roster.renamePlayer` (`moderateNames`) |
| Team name | `gameUser.changeTeamName` | `gameAdmin.roster.renameTeam` (`moderateNames`) |

`renamePlayer` and `renameTeam` run under the lock and apply the same checks in this order for a player actor:

1. The player must exist and be active; a player may only rename themselves (`playerNotFound`). For a team, they must be a member (`notTeamMember`).
2. The game must not be finished (`gameFinished`). **Staff are exempt**, so a final name can be fixed after finish.
3. The lock must be open: `allowSelfRename` for a player, `allowMemberRename` for a team (`renameLocked`, FORBIDDEN, with a message naming who is locked).
4. If the caller sent `expectedNameVersion` and it differs from the stored `nameVersion`, the save is refused (`nameChanged`, CONFLICT). The edit sheet keeps the typed text so the person can review and save again.
5. The name goes through `normalizeName` (`invalidName`).

Staff can also set the lock in the same save (`allowSelfRename`, `allowMemberRename`). Nothing changing returns `changed: false` and no notification. A name change increments `nameVersion`; a lock-only change does not. `renameTeam` also updates `Game.updatedAt`; `renamePlayer` does not, but `GameUser.updatedAt` moves on its own. Both count as activity for [stale detection](./game-lifecycle.md#stale-game-detection).

`GameUserEditSheet` remembers the versions it loaded when it opened and sends them back, shows lock messages from the live state, and is disabled when the game is finished. The staff rename dialog in `RosterPanel` has the lock checkbox.

### Removing a player

`roster.removePlayer` (`removePlayers`, which moderators have) calls `removePlayer` under the lock. It is idempotent (`changed: false` for a player already removed).

- Sets `removedAt` and replaces `tokenHash` with the hash of a fresh value nobody holds, so the credential stops working immediately, even while the buzzer is open.
- Keeps the row, their `gameTeamId` and their history. A buzz they already won, and the points their team earned, stay.
- In individual games, skips the player's queue place; in all team games, runs `repairCaptains`.
- Drops them from every roster query, the live state, `numPlayers`, auto-balancing and the team member lists.
- Ends their live stream: `streamAccess` re-checks the player before every update and throws FORBIDDEN "You were removed from this game." A staff member's stream is not affected.
- Cannot be undone, and cannot be recovered with a link (`createRecoveryLink` requires `removedAt: null`). `roster.list` reports only `removedCount`. The old browser can join again, but only as a new player, and only if joining is open.

### Player states

```mermaid
stateDiagram-v2
  [*] --> Teamless: join (choose or staff assignment)
  [*] --> Teamed: join (auto, or an individual game)
  Teamless --> Teamed: player picks a team or staff moves them
  Teamed --> Teamed: move to another team
  Teamed --> Teamless: team deleted or staff unassign
  Teamed --> Removed: removePlayer
  Teamless --> Removed: removePlayer
  Removed --> [*]: game deleted
```

Resuming with the same browser, redeeming a recovery link and saving the player to an account change the credential or the account link, not the state: the player stays Teamed or Teamless and keeps their name, team and points. There is no durable "recovered" or "un-removed" state. Individual-game players are always Teamed (their backing team is never deleted).

### Random assignment

`gameAdmin.randomizeTeams` (owner and co-host) takes `{ requestId, lockTeams }`, and the UI is `RandomizeTeamsControl` in `GameAdminTeamControl` (a confirmation, and the lock ticked by default).

- **Idempotent** through a `GameOperation` with action `roster.randomizeTeams` and a SHA-256 of `{ lockTeams }`. Replaying the same request returns `changed: false` without reshuffling. The same `requestId` with another action, actor or payload is `requestIdReused`.
- **Refused** for individual games (`teamsNotSupported`), finished games (`gameFinished`), and with `shuffleUnavailable` when there are no teams (`noTeams`), no active players (`noPlayers`) or play is active (`activePlay`): the buzzer is open, any team's `buzzerState` is not `available`, or a game mode is `running`.
- **Algorithm.** Fisher-Yates shuffle (`randomInt`) of every active player, teamless ones included, and of the teams; player `i` goes to team `i mod teams`, so team sizes differ by at most one. It does not consult `teamAssignment`.
- **After the shuffle:** `repairCaptains`, a bump of `Game.updatedAt`, `settings.freezeTeams = true` if `lockTeams` (unchecking never removes an existing lock), and the receipt row.

### The live roster

The roster is the biggest part of the private game state and changes rarely, so the stream sends it in full once and then as deltas ([load-scaling](../load-scaling.md) has the numbers).

```mermaid
sequenceDiagram
  participant Q as getPrivateGameState
  participant G as gameGeneral.gameState
  participant T as rosterTracker
  participant B as LiveGameStateProvider
  Q-->>G: snapshot (shared feed)
  G->>G: streamAccess (removed, replaced credential, deleted)
  G->>T: updateFor(gameId, snapshot, sentVersion)
  T-->>G: full, delta or same, with a version
  G-->>B: withoutRoster(snapshot, roster)
  B->>B: applyRosterUpdate(previous, update)
  Note over B: version mismatch: reset the subscription and start from full
```

- `getPrivateGameState` ([common.ts](../../src/server/db/common.ts)) returns the active players as a record (`id`, `name`, `index`, `gameTeamId`, `allowSelfRename`, `nameVersion`, `image` from the linked account) and each team with `allowMemberRename`, `nameVersion`, `captainId` and its member ids. Removed players are never included. The public state exposes only a per-team `numPlayers`.
- `rosterTracker` (a per-process singleton) compares each snapshot once for all viewers, giving it a version from a global counter and keeping up to `MAX_HISTORY` (256) change lists per game for up to `MAX_GAMES` (500) games (least recently used out). A stream that fell behind gets one chained delta, or the full roster when the history is too short.
- `updateFor` returns `same` when the roster is unchanged; `withoutRoster` removes `gameUsers` and every team's member list from the payload.
- The client rebuilds each team's member list in `applyRosterUpdate` with `teamMembers`, which sorts by player number, then id. A delta that does not start from the client's version returns `null`, and the provider resets the subscription.
- The stream skips a snapshot that does not yet list the subscribing player (a shared read that started just before they joined).
- `rosterDiff` compares exactly `id`, `name`, `index`, `gameTeamId`, `allowSelfRename`, `nameVersion` and `image`. A new field on the player must be added to `samePlayer` or its changes are never sent.

## Rules and invariants

- **Placement and numbering are serialised.** Join, move, remove, rename and randomize take the game lock, so concurrent joins get distinct `index` values and auto-balancing stays even.
- **`index` is never reused** within a game, for players (removed rows count) or teams (renumbered gapless).
- **A captain is always a current, active member of the team they captain**, or the team has none, after every operation that changes membership.
- **Nobody is deleted by deleting a team.** `removeTeam` releases members first.
- **Removal kills the credential at once.** Removed players cannot authenticate, recover or appear in any projection.
- **Points belong to teams.** Moving or removing a player never changes a score.
- **Staff corrections outlast the game.** Staff can rename, and may move players, after finish; players cannot.
- **The buzzer must be closed to move**, for both players and staff.
- **Names are validated once, in `normalizeName`**, and never deduplicated.

## Errors and edge cases

| Situation | What the caller sees |
| --- | --- |
| Unknown join code | `gameNotFound`, NOT_FOUND, and counts against the "unknownCode" limit |
| Join a finished game or one with joining closed | `gameFinished` (PRECONDITION_FAILED) or `joiningClosed` (FORBIDDEN); a returning player with a working credential still resumes |
| Blank nickname | Accepted: the player is called `Player N` |
| Name empty, too long or with control characters | `invalidName`, BAD_REQUEST |
| Switch teams while the buzzer is open | `buzzerOpen`, CONFLICT: "Pause it first" |
| Switch teams with teams locked or host assigning | `teamSwitchingOff` or `hostAssignsTeams`, FORBIDDEN |
| Rename while locked | `renameLocked`, FORBIDDEN, naming the player or the team |
| Rename after someone else changed the name | `nameChanged`, CONFLICT; the typed text is kept |
| Team or player no longer exists | `teamNotFound` or `playerNotFound`, NOT_FOUND |
| Captain hand-off by a non-captain | `notCaptain`, FORBIDDEN |
| Team action in an individual game | BAD_REQUEST or `teamsNotSupported` |
| Add a team past the limit | `teamLimit`, PRECONDITION_FAILED, "A game can have at most 8 teams." |
| Random assignment during play or with nobody to place | `shuffleUnavailable` or `noPlayers`, PRECONDITION_FAILED, with a specific message |
| Random assignment retried with changed input | `requestIdReused`, CONFLICT |
| Concurrent host changes | `busy`, CONFLICT, after the lock timeout |
| A removed player's open page | Their stream ends with FORBIDDEN "You were removed from this game."; their credential is rejected |
| A recovered player's old device | The stream ends with FORBIDDEN "This player was recovered on another device." |

Behaviours that look surprising and are true of the code today:

- `removeTeam` and `toggleFreezeTeams` have no finished check in the service; the UI disables the controls when the game is finished. `addTeam` does refuse a finished game.
- `randomizeTeams` ignores `teamAssignment`: a `staff` game is reshuffled like any other.
- The two team member orders differ. `getPrivateGameState` sorts each team's `gameUsers` by name (`localeCompare`) after the query orders by player number, so `currentGameState` returns name order (player number only breaks ties), while the stream's `applyRosterUpdate` returns player-number order.
- A removed player's `GameUser` keeps its `gameTeamId`. It does not count towards `deleteGame`'s "no active players" rule ([game-lifecycle](./game-lifecycle.md#deletion)).
- `Game.settings.freezeTeams` is copied when a game is duplicated.

## Changing this subsystem

- **A new action that changes who is on a team:** run it under `withGameLock`, call `repairCaptains` before the transaction ends, apply the same finished and buzzer-open rules as `movePlayer`, notify after commit, and add it to the capability table in [staff-and-invites](./staff-and-invites.md).
- **A new field on a player or team:** add it to `getPrivateGameState`, to `samePlayer` in `liveRoster.ts` (or its changes will not be sent), to the types in [types.ts](../../src/types.ts), and to [database.md](../database.md).
- **Changing name rules or limits:** change `normalizeName` and `NAME_LIMITS` only; then the `maxLength` of the join form, the router `.max(400)` guards, the Help article and [game-lifecycle](./game-lifecycle.md)'s limits table.
- **Changing how new players are placed:** `leastPopulatedTeam` and the branch in `joinGame`, the `ASSIGNMENT_LABEL` and `ASSIGNMENT_DESCRIPTION` strings in [gameRules.ts](../../src/utils/gameRules.ts), `buzzerStatus.ts`, `TeamSwitcherTab` and the `teams-and-names` Help article.
- **Deleting or reindexing teams:** keep the members released before the delete, renumber row by row, and keep the evidence tables free of team foreign keys.
- **Captains:** update [team-captains](../game-flow/team-captains.md) as well, and `captains.test.ts`.
- **The live roster:** `liveRoster.ts` is shared by the server, the page and the load runner; change the types, `rosterTracker` and `liveRoster.test.ts` together.
- **Credentials:** recovery, account resume, account links and removal change `GameUser.tokenHash` or `userId`, and the join/resume cookie is set in `public.ts`; keep [auth-and-identity](./auth-and-identity.md) in step.
