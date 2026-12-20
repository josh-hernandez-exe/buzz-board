# Staff and Invites

Who can help run a game (owner, co-host, moderator), what each role may do, and how helpers are invited, changed and removed.

## At a glance

| | |
| --- | --- |
| Code | [capabilities.ts](../../src/utils/capabilities.ts) (the capability table), [staffService.ts](../../src/server/staff/staffService.ts) (`staffRoleFor`, invites, role changes), [trpc.ts](../../src/server/api/trpc.ts) (`staffProcedure`), [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts) (`staff` and `roster` routers), [user.ts](../../src/server/api/routers/user.ts) (`invite` procedures), [chatRules.ts](../../src/utils/chatRules.ts) (`canMute`), [HelpersPanel](../../src/app/_components/client/HelpersPanel/index.tsx), [AcceptInvite](../../src/app/_components/client/AcceptInvite/index.tsx), [invite/[token]](../../src/app/invite/[token]/page.tsx) |
| Data | [GameAdmin](../database.md#gameadmin), [GameInvite](../database.md#gameinvite), [Game](../database.md#game) (`createdById`), [User](../database.md#user) |
| Tests | [staff.test.ts](../../tests/integration/staff.test.ts), [capabilities.test.ts](../../tests/unit/utils/capabilities.test.ts), [helpers.spec.ts](../../tests/e2e/helpers.spec.ts) |
| Related docs | [auth-and-identity.md](./auth-and-identity.md), [api-layer.md](./api-layer.md), [roster-and-teams.md](./roster-and-teams.md), [chat.md](./chat.md), [game-lifecycle.md](./game-lifecycle.md), [game-transactions.md](./game-transactions.md), [live-updates.md](./live-updates.md), [database.md](../database.md) |

## Overview

Staff authority comes from one fixed table in [capabilities.ts](../../src/utils/capabilities.ts). There is no custom permission builder. The server checks the table on every request, and the UI and Help read it from the same place.

| Role | Stored as | How someone becomes one | In short |
| --- | --- | --- | --- |
| Owner | Not stored. It is `Game.createdById` | Creating the game | Everything, including deleting the game. Exactly one per game, and never changeable |
| Co-host | `GameAdmin.role = admin` | Accepting a co-host invite, or being set by a manager | Runs the event like the owner, and manages helpers. Cannot delete the game |
| Moderator | `GameAdmin.role = moderator` | Accepting a moderator invite, or being set by a manager | Looks after players: moves them, renames, moderates chat, removes them. No gameplay controls and no helper management |

Helpers always act through a signed-in account. A game code or player token never grants staff access ([auth-and-identity.md](./auth-and-identity.md)). A person may be a player and staff in the same game. The two credentials are independent.

## Architecture

```mermaid
flowchart LR
  CAP["capabilities.ts: GRANTS table"] --> SP["staffProcedure(capability)"]
  CAP --> UI["UI: can(role, capability)"]
  SP --> RT["gameAdmin staff, roster and chat routers"]
  RT --> SS["staffService: create, revoke, setRole, remove"]
  SS --> GA[("GameAdmin")]
  SS --> GI[("GameInvite")]
  PG["/invite/TOKEN page"] --> SS
  AC["AcceptInvite button"] --> UA["user.invite.accept"]
  UA --> SS
```

- `staffProcedure(capability)` runs `staffRoleFor` and then `can(role, capability)`. The decision is described in [auth-and-identity.md](./auth-and-identity.md#resolving-the-viewer-role).
- The UI's `can()` only hides controls. The server never trusts it.
- The `staff` router lives inside [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts). Mutations there use `gameControl`, which maps service errors with `toTRPCError` and publishes a live update only when something changed. `publishAfterCommit` logs a failed publish and never fails the request.

## Data

- **`GameAdmin`**: one row per account per game (`@@unique([userId, gameId])`), with `role` (`admin` or `moderator`, default `admin`). It cascades with the game and with the user. Rows that existed before roles were added are co-hosts (tested in [staff.test.ts](../../tests/integration/staff.test.ts)).
- **The owner's row**: `createGame` still inserts a `GameAdmin` row for the creator. `staffRoleFor` ignores its role and returns `owner` from `createdById`. `listStaff` filters the owner out of the helper list, and `findHelper` refuses to touch that row (`cannotChangeOwner`).
- **`GameInvite`** (`purpose = staff`): `tokenHash` (SHA-256 hex, unique), `role` (`admin` or `moderator`), `issuedById`, `createdAt`, `expiresAt`, `revokedAt`, `usedAt`, `usedById`. The same table holds guest recovery links (`purpose = guestRecovery`), which are covered in [auth-and-identity.md](./auth-and-identity.md#guest-recovery). Invite status is not stored: `statusOf` derives it, checking `usedAt`, then `revokedAt`, then `expiresAt`.
- Constants: `INVITE_LIFETIME_HOURS = 24`, `INVITABLE_ROLES = cohost, moderator`, `ROLE_RANK` moderator 1, co-host 2, owner 3.

## Capability matrix

The server grants come from `GRANTS` in [capabilities.ts](../../src/utils/capabilities.ts). The last column lists the procedures that enforce each capability, found by searching the routers for `staffProcedure` and the procedures built from it.

| Capability | Owner | Co-host | Moderator | Enforced on |
| --- | --- | --- | --- | --- |
| `runGame` | yes | yes | no | `gameAdmin`: `randomizeTeams`, `addTeam`, `removeTeam`, `startBuzzer`, `pauseBuzzer`, `resetBuzzer`, the buzzer queue procedures (`history`, `undo`, `redo`, `judge`, `setMode`), `addScore`, `setScore`, `undoScore`, `redoScore`, `scoreSteps`, `setScoreSteps`, `toggleFreezeTeams`, `finishGame`, `reopenGame`, `setJoiningOpen`, `setCaptainsOnly`, `setTeamAssignment`. Also `chat.setEnabled`, `chat.setUsage`, `chat.setProjection`, `chat.setProjectionNames`, and every host procedure of `categoryGrid`, `rankedAnswers` and `sequentialQuiz` |
| `moveRoster` | yes | yes | yes | `gameAdmin.movePlayerToTeam`, `gameAdmin.roster.setCaptain` |
| `moderateNames` | yes | yes | yes | `gameAdmin.roster.renamePlayer`, `gameAdmin.roster.renameTeam` (these also carry the rename locks, `allowSelfRename` and `allowMemberRename`) |
| `moderateChat` | yes | yes | yes | `chat.moderation`: `recent`, `mutes`, `remove`, `mute`, `unmute`, `setPolicy`, `pin`, `clear` |
| `removePlayers` | yes | yes | yes | `gameAdmin.roster.removePlayer` |
| `recoverGuests` | yes | yes | no | `gameAdmin.roster.createRecoveryLink` |
| `manageHelpers` | yes | yes | no | `gameAdmin.staff`: `createInvite`, `revokeInvite`, `setRole`, `remove` |
| `deleteGame` | yes | no | no | `gameAdmin.deleteGame`. The service also requires `createdById` to equal the caller (`notOwner`), so this holds even if the grant table changed |
| `duplicateGame` | yes | yes | no | `gameAdmin.duplicateGame` |

Procedures that need a role but no capability:

| Rule | Procedures | Who passes |
| --- | --- | --- |
| Any staff (`protectedGameStaffProcedure`) | `gameAdmin.staff.list`, `gameAdmin.roster.list` | Owner, co-host, moderator |
| Any `GameAdmin` row or any player (`protectedGameGeneralProcedure`) | `gameGeneral`: `getBasicGameInfo`, `currentGameState`, `gameState`, `whoBuzzedIn` | Staff (a moderator included) and players |
| Staff or player actor (`chatProcedure`) | Reading and sending chat | Any staff role may post as staff. Players post as players |
| Signed-in account (`protectedUserProcedure`) | `user.deleteGame`, `user.invite.accept` | The service decides. `deleteGame` is owner-only |

Notes on the matrix:

- `staff.list` shows the owner's and every helper's account name (falling back to "Organizer") and the pending invites to every staff member, moderators included. It never returns a token or hash.
- `duplicateGame` copies the setup (name, player grouping, settings, team policy, team names, buzzer mode, mode content). It does not copy players, scores, history or helpers. The new game's owner is the caller, so a co-host who duplicates becomes the owner of the copy.
- `deleteGame` works only on a finished game or a lobby with no active players unless the caller passes `finishFirst`, and the caller must retype the game name (`confirmName`). Both `gameAdmin.deleteGame` and `user.deleteGame` call the same service ([game-lifecycle.md](./game-lifecycle.md)).
- A moderator's host desk hides gameplay controls using `can(staffRole, "runGame")`. The server would answer FORBIDDEN anyway.

### Chat mute hierarchy

`canMute` in [chatRules.ts](../../src/utils/chatRules.ts) adds a rule on top of the capability. Having `moderateChat` is necessary but not sufficient:

| Muter | Players | Moderators and co-hosts | Owner | Self |
| --- | --- | --- | --- | --- |
| Owner | yes | yes | no | no |
| Co-host | yes | yes | no | no |
| Moderator | yes | no | no | no |

## Flows

### Issuing an invite

```mermaid
sequenceDiagram
  participant M as Owner or co-host
  participant T as gameAdmin.staff.createInvite
  participant S as staffService
  participant D as Postgres
  participant H as Invitee
  M->>T: createInvite(role cohost or moderator)
  T->>T: staffProcedure manageHelpers
  T->>S: createStaffInvite(gameId, issuedById, role)
  S->>S: token = generateToken(), tokenHash = SHA-256 of token
  S->>D: Insert GameInvite staff, role, expiresAt = now + 24 hours
  T->>T: publishAfterCommit
  T-->>M: path /invite/TOKEN, inviteId, expiresAt
  Note over M: HelpersPanel prepends NEXT_PUBLIC_QRCODE_BASE_URL and offers Copy link
  M-->>H: Sends the link privately
```

- The `role` input is validated against `INVITABLE_ROLES`, so an owner invite cannot be requested.
- The raw token exists only in the response. The database holds only its hash, and nothing can reconstruct the link. Lost links are cancelled and replaced.
- `createStaffInvite` does not take the game lock: it only inserts a new row.
- Several invites for the same game can be pending at once. `listStaff` returns the unused, unrevoked, unexpired ones as `pendingInvites` (id, role, dates), and the panel offers "Cancel invitation" on each.
- Cancelling is `revokeInvite`: an `updateMany` that sets `revokedAt` on a not-yet-used, not-yet-revoked invite of this game. A second cancel returns `changed: false`. An unknown id returns `inviteNotFound`.

### Accepting an invite

```mermaid
sequenceDiagram
  participant H as Invitee
  participant P as /invite/TOKEN page
  participant T as user.invite.accept
  participant S as staffService
  participant D as Postgres
  H->>P: Open the link
  P->>S: previewStaffInvite(token, userId)
  S->>D: Find GameInvite by SHA-256 hash, purpose staff
  S-->>P: game name, role, status, usedBySelf, currentRole
  P-->>H: Offer, or Sign in to accept if signed out
  H->>T: Accept (signed in)
  T->>S: acceptStaffInvite(token, userId)
  S->>D: Under withGameLock, re-read invite and the account's GameAdmin row
  S->>S: Checks: used, revoked, expired, owner, rank
  S->>D: Upsert GameAdmin unless current role is equal or higher
  S->>D: Set usedAt and usedById
  T->>T: Emit updated game state if changed
  T-->>H: gameId, role, changed
  H->>H: Router goes to /game/ID/admin
```

- Opening the link never uses it. The page is `noindex`, treats a token outside 16 to 200 characters as not found, and only the Accept button calls `user.invite.accept`.
- `user.invite.preview` is the same preview as a public procedure. The page calls the service directly.
- `acceptStaffInvite` re-reads everything inside `withGameLock`, so two accounts racing for one link cannot both win ([game-transactions.md](./game-transactions.md)).
- Outcomes, in the order they are checked:

| Situation | Result |
| --- | --- |
| Token unknown, or it belongs to a recovery link | `inviteNotFound` (NOT_FOUND) |
| Already used by this same account, and the account is still staff | Success, current role, `changed: false` |
| Already used by another account, or by this account after it was removed | `inviteUsed` (CONFLICT). A removed helper's old link cannot restore the role |
| Cancelled | `inviteRevoked` (PRECONDITION_FAILED) |
| Past `expiresAt` | `inviteExpired` (PRECONDITION_FAILED) |
| The owner opens it | Role `owner`, `changed: false`, and the link stays unused |
| No role yet | `GameAdmin` created with the offered role, link marked used, `changed: true` |
| Moderator opens a co-host link | Raised to co-host, `changed: true` |
| Co-host opens a moderator link | Role stays co-host, `changed: false`. The link is still marked used |

- An invite grants a role only in its own game. Acceptance needs a signed-in account (`protectedUserProcedure`), and the page sends a signed-out visitor to `signInPath("/invite/TOKEN")` and back.
- The status words match the order in `statusOf`: used wins over revoked, which wins over expired.

### Invite lifecycle

```mermaid
stateDiagram-v2
  [*] --> Pending: createStaffInvite
  Pending --> Used: acceptStaffInvite
  Pending --> Revoked: revokeInvite, or its issuer is removed or demoted
  Pending --> Expired: expiresAt passes
  Used --> Used: Same account reopens while still staff
  Used --> [*]
  Revoked --> [*]
  Expired --> [*]
```

There is no cleanup job. Used, cancelled and expired rows stay until the game is deleted (`GameInvite` cascades with the game).

## Changing a role and removing a helper

- `staff.setRole(gameAdminId, role)` and `staff.remove(gameAdminId)` need `manageHelpers`, so owners and co-hosts only. Both run under `withGameLock`, look the row up by `(id, gameId)`, and refuse the owner's row (`cannotChangeOwner`, FORBIDDEN). A row from another game is `staffNotFound`.
- `setRole` is idempotent: setting the same role returns `changed: false`. It accepts only `cohost` or `moderator`. Demoting to `moderator` also cancels the staff invites that person issued and nobody has used.
- `remove` deletes the `GameAdmin` row and, in the same locked transaction, cancels the staff invites that person issued and nobody has used (`revokeIssuedInvites` sets `revokedAt`). A link they handed out stops working at once, and `listStaff` no longer shows it.
- The effect is immediate. Because `GameAdmin` is read on every request, the removed account's next staff call gets UNAUTHORIZED ("Not a valid game admin user for this game.") and a demoted account gets FORBIDDEN ("Your role (Moderator) can't do that."). A removed helper also loses `gameGeneral` access unless they hold a player credential ([staff.test.ts](../../tests/integration/staff.test.ts)).
- Live streams re-check on every update. A staff stream ends with FORBIDDEN "Your role in this game was removed." once `isStillStaff` is false ([live-updates.md](./live-updates.md)).
- There is no separate "leave this game" operation for staff:
  - A **co-host** may remove or demote their own row, because the server forbids only the owner's row and the panel shows the controls on every helper row. The caller is then no longer staff.
  - A **moderator** cannot, because they lack `manageHelpers`. The owner or a co-host removes them.
  - The **owner** can never be removed, and a game always has its creator.
  - Co-hosts can also remove or demote other co-hosts.

## What happens to a staff member's data

| Data | After the person is removed or demoted |
| --- | --- |
| `GameAdmin` row | Deleted on removal, or its `role` changed on demotion |
| The account (`User`) | Untouched. It still signs in, and its other games are unaffected |
| Staff invites they issued | Open ones are cancelled (`revokedAt` set) on removal and on demotion to moderator, so an invitation cannot outlive the authority of the person who issued it. Used invites are untouched. Guest recovery links they issued are not affected |
| The invite they accepted | Stays used, and `usedById` is kept. It cannot be reused |
| Score and moderation history | `GameOperation.actorUserId` is kept while the user exists (`onDelete: SetNull` if the user is ever deleted). Moderation actions are logged with the actor's id |
| Chat messages | Kept. Authors are stored as `staff:<userId>` and shown as "Organizer" with a role label computed from the current role. For someone no longer staff the label is empty. Account names are not published in chat |
| Chat mutes they set (`ChatMute.createdById`) | Kept |
| Player rows, scores and the game | Unaffected |

If a `User` row were deleted: `GameAdmin` rows cascade, `GameInvite.issuedById` and `usedById` become null, and `GameOperation.actorUserId` becomes null. `Game.createdBy` has no delete rule, so a user who owns a game cannot be deleted while the game exists.

## Rules and invariants

- The owner is `Game.createdById`. No procedure creates, edits or deletes an owner role. Enforcement: `staffRoleFor`, `findHelper`, the `INVITABLE_ROLES` input on `createInvite` and `setRole`, and `notOwner` in `deleteGame`.
- A staff invite never lowers a role (`ROLE_RANK` comparison in `acceptStaffInvite`).
- Invite tokens are 32 random bytes (base64url), stored only as a SHA-256 hash, and consumed once. Previewing never consumes.
- Every staff procedure goes through `staffProcedure(capability)` so the capability table stays the only source of authority. Do not add a procedure that checks a role name directly.
- Role and removal changes happen under `withGameLock` and are published after commit.
- The UI and Help read the same table: [FactPanels](../../src/app/_components/server/FactPanels/index.tsx) lists `capabilitiesOf(role)`, and the invite page shows `ROLE_SUMMARY`.

## Errors and edge cases

- `inviteNotFound` NOT_FOUND, `inviteUsed` CONFLICT, `inviteRevoked` and `inviteExpired` PRECONDITION_FAILED, `staffNotFound` NOT_FOUND, `cannotChangeOwner` and `notOwner` FORBIDDEN ([errors.ts](../../src/server/api/errors.ts)).
- A staff invite token cannot be used at `/recover/...`, and a recovery token cannot be used at `/invite/...`: both services check `purpose` and answer not found ([rosterIdentity.test.ts](../../tests/integration/rosterIdentity.test.ts)).
- An invite is a bearer link: whoever accepts first gets the role, with no check that the person is the intended invitee. Share it privately.
- `user.invite.accept` is rate limited per account with `RATE_LIMITS.redeemLink` (30 per 600 s), so one signed-in account cannot guess invite tokens; recovery redemption uses the same budget per address.
- A keep-current accept (co-host opens a moderator link) consumes the link. The owner opening a link does not.
- The Help article `helpers-and-roles.md` matches the code: one-use links, 24 hour expiry, no downgrade by invitation, no restore after removal.

## Changing this subsystem

- [ ] Adding or moving a capability: edit `CAPABILITIES` and `GRANTS` in [capabilities.ts](../../src/utils/capabilities.ts), update [capabilities.test.ts](../../tests/unit/utils/capabilities.test.ts), the matrix above and the Help article `helpers-and-roles.md`.
- [ ] New staff-only procedure: build it on `staffProcedure("<capability>")` and add an integration test for each role in [staff.test.ts](../../tests/integration/staff.test.ts) (owner passes, a role without the capability gets FORBIDDEN, a non-staff caller gets UNAUTHORIZED).
- [ ] New invitable role: extend `StaffRole` with a migration, `INVITABLE_ROLES`, `ROLE_RANK`, `ROLE_SUMMARY`, `fromStoredRole` and `toStoredRole` in [staffService.ts](../../src/server/staff/staffService.ts), and the role picker in `HelpersPanel`.
- [ ] Changing invite lifetime: `INVITE_LIFETIME_HOURS` drives both the stored expiry and the text shown in the panel. Update the Help article too.
- [ ] Changing the stored token format: update `hashToken`, which recovery links share, and keep existing hashes valid or let old links lapse deliberately.
- [ ] Anything that adds data owned by a staff member: decide what remains after `staff.remove` and add it to the table above.
