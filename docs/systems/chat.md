# Chat

Per-game text chat: an "Everyone" channel in every game, a private channel per team in team games, staff moderation, and a live signal that tells each viewer what to re-fetch. The host turns chat on per game (`Game.chatEnabled`, off by default). Chat is plain text only, kept for 7 days, and never affects buzzing or scoring.

## At a glance

| | |
| --- | --- |
| Code | [chatService.ts](../../src/server/chat/chatService.ts) (send, read, moderate, retention), [chatLive.ts](../../src/server/chat/chatLive.ts) (the live signal), [routers/chat.ts](../../src/server/api/routers/chat.ts), [chatRules.ts](../../src/utils/chatRules.ts) (body rules, channel keys, who may mute), [chatLimits.ts](../../src/utils/chatLimits.ts) (every number), [chatPulse.ts](../../src/utils/chatPulse.ts) and [chatChannelMerge.ts](../../src/utils/chatChannelMerge.ts) (client sync, shared with the load bots), [ChatPanel](../../src/app/_components/client/ChatPanel/index.tsx), [ChatLive](../../src/app/_components/client/ChatLive/index.tsx), `takeChatAllowance` in [rateLimit.ts](../../src/server/utils/rateLimit.ts), `lockChatGate` in [gameTransaction.ts](../../src/server/db/gameTransaction.ts), retention in [scripts/ops/cleanup.ts](../../scripts/ops/cleanup.ts) |
| Data | [ChatChannel](../database.md#chatchannel), [ChatMessage](../database.md#chatmessage), [ChatMute](../database.md#chatmute), `Game.chatEnabled` on [Game](../database.md#game), moderation receipts in [GameOperation](../database.md#gameoperation) |
| Tests | [chat.test.ts](../../tests/integration/chat.test.ts), [chatLive.test.ts](../../tests/integration/chatLive.test.ts), [chatProjection.test.ts](../../tests/integration/chatProjection.test.ts), [chat.spec.ts](../../tests/e2e/chat.spec.ts), unit tests [chatRules](../../tests/unit/utils/chatRules.test.ts), [chatPulse](../../tests/unit/utils/chatPulse.test.ts), [chatChannelMerge](../../tests/unit/utils/chatChannelMerge.test.ts), [rateLimit](../../tests/unit/server/utils/rateLimit.test.ts) |
| Related docs | [live-updates.md](./live-updates.md) (the bus the chat feed rides on), [game-transactions.md](./game-transactions.md), [staff-and-invites.md](./staff-and-invites.md) (roles), [operations.md](../operations.md) (cleanup, rate limits), [load-scaling.md](../load-scaling.md), Help article [chat.md](../../src/help/articles/chat.md) |

## Overview

What chat does:

- Stores messages in PostgreSQL **before** acknowledging them. A message is never "sent" only in memory or Redis.
- Gives every channel a gapless per-channel `sequence`, so clients order and de-duplicate by it.
- Makes a send idempotent: a retry with the same request ID returns the original message.
- Checks access from **current** membership on every call (a player moved to another team loses the old team's channel at once).
- Tells viewers *which channel changed* (a revision number) over a live stream and lets them fetch only what is new.

What it deliberately does not do:

- No search, archive, edits, replies, reactions or files. Only the newest 200 messages of a channel are reachable.
- No message text on the live stream, and no chat data in Redis except rate-limit counters.
- No effect on the buzzer, answers or scores: a muted or rate-limited person can still play.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    Panel["ChatPanel"]
    Live["useChatLive"]
  end
  subgraph Server["Next.js process"]
    Router["chat router<br/>chatProcedure / moderatorProcedure"]
    Service["chatService"]
    Feed["liveFeeds.chat<br/>GameFeed"]
    Summary["loadChatSummary<br/>projectChatPulse"]
    Bus["GameChangeBus"]
  end
  PG[("PostgreSQL")]
  Redis[("Redis")]

  Panel -->|"send, channel, status, moderation"| Router
  Router --> Service
  Service -->|"transaction, advisory lock"| PG
  Service -->|"rate-limit counters"| Redis
  Router -->|"emitChatChanged"| Bus
  Bus <-->|"pub/sub: which game changed"| Redis
  Bus -->|"game topic and chat topic"| Feed
  Feed --> Summary
  Summary -->|"one bounded read"| PG
  Feed -->|"chat.live pulse over SSE"| Live
  Live -->|"re-fetch changed channels"| Router
```

The member live stream (`chat.live`) carries a **pulse** (channel keys with revisions, posting state, the projection notice and whether names are projected, a roster revision), never text. Members fetch messages through access-checked queries. The optional [audience projection](#audience-projection) uses the existing public scoreboard stream.

## Data

| Model | Role | Key fields |
| --- | --- | --- |
| [ChatChannel](../database.md#chatchannel) | One row per channel, created lazily on first read or send | `key` (`game` or `team:<gameTeamId>`), unique `(gameId, key)`; `gameTeamId`; `staffOnly`; `slowModeSeconds`; `pinnedMessageId`; `lastSequence`; `clearedThroughSequence`; `revision`; `modifiedRevision` |
| [ChatMessage](../database.md#chatmessage) | One row per message | `sequence`; `actorKey`; `requestId`; `bodyHash`; `body` (null once removed or expired); `removedAt`, `removedById`, `expiredAt` |
| [ChatMute](../database.md#chatmute) | A game-wide mute | unique `(gameId, actorKey)`; `until` (null means until unmuted) |
| [Game](../database.md#game) | `chatEnabled` (default false), independent `chatProjectionAfterSequence` (default null) and `chatProjectionNamesAfterSequence` (default null: anonymous senders), `settings.chatOnDemand` and `settings.teamChatOff` (absent means false) | Changed by `setChatEnabled`, `setChatProjection`, `setChatProjectionNames` and `setChatUsage` |
| [GameOperation](../database.md#gameoperation) | Moderation receipts `chat.remove`, `chat.mute`, `chat.unmute`, `chat.clear` | `result` holds target, channel, optional `reason` |

### Channels and keys

- `game` ("Everyone"): exists in every game. Label `Everyone`.
- `team:<gameTeamId>`: team games only, label `Team: <name>`. `resolveChannel` refuses a key whose team is not in the game or whose game is not a team game (`channelNotFound`).
- Rows are created on demand with `INSERT … ON CONFLICT DO NOTHING`, so two simultaneous first messages (or a first read) cannot collide. Even a read of a channel the viewer may see creates its row.
- `channelKeysForActor` lists what an actor can read: in an individual game only `game`; in a team game players get `game` plus their **current** team's channel and staff get `game` plus every team.
- Deleting a team deletes its channel and messages (the foreign key is `ON DELETE CASCADE`), and deleting the game deletes all chat rows.

### Sequence numbers

`ChatChannel.lastSequence` is the newest sequence. A send increments it in the same `UPDATE` that increments `revision`, then inserts the message with `sequence = lastSequence`. That update takes the channel row lock, so sends to one channel are serialized and, because the insert is in the same transaction, a failed send rolls the increment back: sequences are gapless. `@@unique([channelId, sequence])` is the backstop. Sends to different channels do not wait for each other.

### Actor keys

`actorKey(actor)` in [chatRules.ts](../../src/utils/chatRules.ts):

| Identity | Key | Source |
| --- | --- | --- |
| Player | `player:<gameUserId>` | The player's credential (token header), via `ctx.gameSession.gameUser` |
| Staff | `staff:<userId>` | The signed-in account, via `staffRoleFor` (owner, co-host, moderator) |

The key is derived on the server in `chatProcedure`; the client only passes `as: "player" | "staff"` to choose which identity speaks when a person holds both (for example a host who also plays). Without `as`, the player identity wins. Mutes and idempotency are per key, so the same human as player and as staff counts as two actors. Staff keys are sent only to staff viewers (`ChatMessageView.actorKey`) for the mute button.

Authors are rendered from **current** data (`authorsFor`): players show their current name and team (a removed player shows "Removed player"), staff always show "Organizer" with a role badge, never an account name.

### Revision and modifiedRevision

| Field | Meaning | Bumped by |
| --- | --- | --- |
| `revision` | Changes whenever anything visible in the channel changes | Every send, and every `bumpChannel` (remove, pin, unpin, clear, policy change), and retention cleanup |
| `modifiedRevision` | The revision of the last change **other than a new message** | `bumpChannel` and cleanup (set to the new revision). A send leaves it alone |

A viewer holding a view at revision `r` knows nothing it holds was altered if `r >= modifiedRevision`: only new messages can have arrived. That is what makes incremental sync safe.

### Message states

```mermaid
stateDiagram-v2
  [*] --> visible: send
  visible --> removed: staff removes
  visible --> expired: older than 7 days
  removed --> [*]
  expired --> [*]
```

Removal and expiry both clear `body` and replace `bodyHash` with the literal `redacted`, because a short text is guessable from its hash. Neither can be undone. "Clear history" is different: it moves `clearedThroughSequence` and hides messages without erasing them (see [Moderation](#moderation)).

## Who can read and post

| Role | Reads | Posts | Moderates |
| --- | --- | --- | --- |
| Player, team game, on a team | `game` and own team's channel unless `teamChatOff` | Only readable channels, subject to the checks below | No |
| Player, team game, no team yet | `game` only | `game` | No |
| Player, individual game | `game` only | `game` | No |
| Owner, co-host, moderator | `game` and every team channel | Every channel; staff ignore `staffOnly`, slow mode and the finished state, but not mutes or rate limits | Owner, co-host and moderator all hold `moderateChat` |
| Owner, co-host | Same | Same | Plus chat, Economy, on-demand layout, player team channels, projection and sender labels (`runGame`) |
| Anonymous, removed player, another game's member | No member channel access; anyone with the display link can see the audience projection when enabled | Nothing | No |

Capabilities come from [capabilities.ts](../../src/utils/capabilities.ts). Who may mute whom (`canMute`): every staff role can mute players; owner and co-host can also mute co-hosts and moderators; nobody can mute the owner or themselves.

Post decision, in the order `sendMessage` evaluates it. Stage 1 runs before the transaction:

```mermaid
flowchart TD
  A["send"] --> B{"Body valid?<br/>non-empty, no control characters, at most 2,000 bytes"}
  B -->|no| E1["invalidMessage"]
  B -->|yes| D{"Actor can read this channel?"}
  D -->|no| E3["channelNotFound"]
  D -->|yes| C{"Same game, actor and requestId already stored?"}
  C -->|"same channel and text, or redacted"| R["Return original, replayed true"]
  C -->|"other channel or text"| E2["requestIdReused"]
  C -->|no| F{"Redis allowance"}
  F -->|"Redis unreachable"| E4["chatUnavailable"]
  F -->|"game over 50 a second"| E5["chatBusy"]
  F -->|"burst or minute exceeded"| E6["chatTooFast"]
  F -->|ok| G["Enter transaction"]
```

Stage 2 runs inside the transaction, holding the shared chat lock:

```mermaid
flowchart TD
  G["Transaction, shared chat lock"] --> H{"Chat enabled?"}
  H -->|no| X1["chatDisabled"]
  H -->|yes| T{"Player posting to a disabled team channel?"}
  T -->|yes| X3["channelNotFound"]
  T -->|no| P{"Player posting to projected Everyone without seeing the notice?"}
  P -->|yes| PX["projectionNoticeRequired"]
  P -->|no| PN{"Player posting to Everyone while names are projected, without seeing the names notice?"}
  PN -->|yes| PNX["projectionNamesNoticeRequired"]
  PN -->|no| I{"Game finished and actor is a player?"}
  I -->|yes| X2["chatClosed"]
  I -->|no| J{"Channel exists for this game?"}
  J -->|no| X3["channelNotFound"]
  J -->|yes| K{"Channel staff-only and actor is a player?"}
  K -->|yes| X4["channelStaffOnly"]
  K -->|no| L{"Active mute for this actor?"}
  L -->|yes| X5["muted with until"]
  L -->|no| M{"Slow mode on, player, last message too recent?"}
  M -->|yes| X6["slowMode with retryAfterSeconds"]
  M -->|no| N["Increment sequence and revision, insert message, commit"]
```

## Flows

### Send

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (Composer)
  participant R as chat.send (chatProcedure)
  participant S as chatService.sendMessage
  participant K as Redis (counters)
  participant D as PostgreSQL
  participant B as GameChangeBus
  C->>R: channelKey, body, requestId (one ID per draft)
  R->>R: derive actor from credential, as picks identity
  R->>S: sendMessage
  S->>S: normalize body, hash it, check channel access
  S->>D: look up (gameId, actorKey, requestId)
  S->>K: one EVAL for burst, minute and game per second
  K-->>S: allowed
  S->>D: BEGIN, shared chat lock
  S->>D: check enabled, finished, channel, staff-only, mute, slow mode
  S->>D: UPDATE channel lastSequence+1, revision+1
  S->>D: INSERT message (sequence, actorKey, requestId, bodyHash, body)
  D-->>S: COMMIT
  S-->>R: message, replayed false
  R->>B: emitChatChanged (after commit, only if not replayed)
  R-->>C: message
```

- The client creates one `requestId` per draft and keeps it until the text changes or the send succeeds, so a retry of the same text cannot post twice.
- A retry with the same ID **in a still-readable channel** returns the original *as it is now* (a message removed since stays removed); `replayed: true` suppresses a second emit. The replay lookup runs before the rate limit, so a retry is answered even while Redis is down. A concurrent retry that loses the race hits the `(gameId, actorKey, requestId)` unique constraint, rolls back its sequence increment, and answers from `replay()`.
- Same ID with a different channel or text is `requestIdReused`. For a redacted message the stored hash is gone, so any retry of that ID in the same channel gets the tombstone.
- The shared chat lock (`lockChatGate`, a PostgreSQL advisory lock named `chat:<gameId>`) lets sends run together but excludes mute, policy, chat on/off and finish, so no send slips past a mute that has committed. Sends never take the game row lock, so they don't queue behind buzzes or scores.
- A database busy condition (no pooled connection in time, lock timeout, deadlock) returns `chatBusy` with nothing saved; retry with the same ID.

### Incremental sync

```mermaid
sequenceDiagram
  autonumber
  participant V as Viewer (useChatLive)
  participant L as chat.live stream
  participant Q as chat.channel query
  participant D as PostgreSQL
  L-->>V: pulse, channels with revisions, rosterRevision
  V->>V: chatPulseChanges(previous, pulse)
  alt only a visible channel revision moved
    V->>Q: channelKey, since revision and afterSequence
    Q->>D: channel row, messages after afterSequence
    alt revision at or past modifiedRevision and afterSequence inside the window
      Q-->>V: appendOnly true, only the new messages
      V->>V: mergeChannelView appends, de-duplicates, keeps newest limit
    else something else changed
      Q-->>V: appendOnly false, complete view
      V->>V: replace the held view
    end
  else hidden channel changed
    V->>V: Mark Updated, fetch on open
  else rosterRevision moved
    V->>Q: no since, invalidate and refetch whole views
  end
```

What the client sends: the normal query input (`as`, `channelKey`, `limit`) plus `since: { revision, afterSequence }`, built by `sinceFor` from the held view (its `revision` and its newest message's `sequence`, or 0).

What `recentMessages` returns:

- The newest messages of the channel inside the **recent window**: sequences above `max(clearedThroughSequence, lastSequence - 200)`. First load returns 50 (`initialMessages`); "Show older messages" re-queries with `limit` 200. `beforeSequence` pages back inside the window only.
- `appendOnly: true` with just the messages after `afterSequence` (up to 200) only if **all** hold: `since` is given, no `beforeSequence`, `since.revision >= modifiedRevision`, `since.revision <= revision`, and `since.afterSequence >= windowStartsAfter`.
- Otherwise a complete view (`appendOnly: false`). That covers: no `since` (first open, any plain refetch), a removal, pin, unpin, clear, policy change or retention erasure since the held revision, a revision from the future (forged or stale after a restore), and a held newest message that has fallen out of the window.
- Always, in either shape: the channel `revision`, label, `staffOnly`, `slowModeSeconds`, the pinned message (if visible) and `hasOlder`.

The actor must pass `canRead` before joining a [4 ms group](../../src/server/db/groupReads.ts) keyed by game, channel, paging cursor, incremental revision and sequence, and limit. Remove the group **before** starting SQL. Only rows and author labels are shared. `isOwn`, staff-only fields and retention are computed separately for each caller. There is no stored result or Redis cache. Joined reads resolve author labels together and team names without a query per team.

`mergeChannelView` also ignores any response whose `revision` is below the held one, so a slow reply overtaken by a newer one cannot resurrect removed text. `extend` in [ChatLive](../../src/app/_components/client/ChatLive/index.tsx) runs one fetch per channel at a time and runs one more if a pulse arrived meanwhile.

When the pulse tells the client to fetch (`chatPulseChanges`):

| Condition | Client action |
| --- | --- |
| First pulse the hook sees (page load or mount) | Invalidate whole views, fetching active ones only |
| A channel's revision differs from the last pulse | Incremental fetch if active, otherwise show Updated and fetch on open |
| `rosterRevision` differs | Whole-view refetch of every open channel, so author headers refresh |
| A channel is missing from the new pulse | Drop its cached messages at once |
| Roster or channel set changed | Refresh `chat.status` for current labels |
| Staff list changes | Staff refresh the merged timeline on channel changes and the mute list on roster or mute revision changes |

The pulse also supplies `staffOnly`, `slowModeSeconds`, `onDemand` and `teamChat`. Only staff receive the digest of active mute keys and expiries, so a mute or expiry updates their list without refetching on each message. `chat.status` gets labels, channels and the viewer's mute in one joined read. The browser discards inactive channel queries and ignores a late incremental response if the underlying view changed.

The hook keeps `previous` for its whole life, so after a reconnect the first pulse is compared with the last one seen before the drop: a revision that moved while offline triggers a fetch. The `rosterRevision` carries a per-process random prefix, so reconnecting to a different server process refetches everything.

### Moderation removal

```mermaid
sequenceDiagram
  autonumber
  participant H as Staff (ChatPanel)
  participant R as chat.moderation.remove (moderateChat)
  participant S as chatService.removeMessage
  participant D as PostgreSQL
  participant B as GameChangeBus
  participant F as Chat feed
  participant V as Viewers
  H->>R: messageId
  R->>S: removeMessage
  S->>D: BEGIN, lock Game row (withGameLock)
  S->>D: message body null, bodyHash redacted, removedAt, removedById
  S->>D: bumpChannel (revision+1, modifiedRevision set, unpin if pinned)
  S->>D: INSERT GameOperation chat.remove (target, channel, reason)
  D-->>S: COMMIT
  R->>B: emitChatChanged
  B->>F: chat topic, coalesce 100 ms, loadChatSummary
  F-->>V: pulse with the channel's new revision
  V->>R: chat.channel with since (older than modifiedRevision)
  R-->>V: appendOnly false, complete view, message state removed
```

The removed message shows as "Message removed by an organizer" to everyone. Removing twice is a no-op (`changed: false`).

## Moderation

All of these are staff-only (`staffProcedure("moderateChat")`) except the chat and projection switches (`runGame`). Each write runs in `withGameLock`; those that decide whether a send is allowed also take the chat lock exclusively.

| Action | Procedure | Locks | Effect | Audit row |
| --- | --- | --- | --- | --- |
| Remove message | `moderation.remove` | Game | Erases the text, unpins if pinned, `bumpChannel` | `chat.remove` |
| Pin or unpin | `moderation.pin` | Game | One visible message per channel (not removed, above `clearedThroughSequence`); `messageId: null` unpins | None |
| Clear history | `moderation.clear` | Game | `clearedThroughSequence = lastSequence`, unpin, `bumpChannel`. Messages stay stored (hidden from every view, including "All channels") until retention erases their text or the game is deleted | `chat.clear` |
| Staff-only, slow mode | `moderation.setPolicy` | Game and chat (exclusive) | `staffOnly`; `slowModeSeconds` clamped to 0 to 600. Slow mode and staff-only bind players only. No-op if unchanged | None |
| Mute | `moderation.mute` | Game and chat (exclusive) | Upserts the one `ChatMute` row for the key. `minutes` 1 to 1,440, default 10, or `null` for until unmuted. Re-muting replaces `until` | `chat.mute` |
| Unmute | `moderation.unmute` | Game | Deletes the row | `chat.unmute` (only if a row existed) |
| Chat on or off | `setEnabled` | Game and chat (exclusive) | Flips `Game.chatEnabled`. Earlier messages are kept; sends are refused. Emits on the **game** topic because `chatEnabled` is part of the game state | None |
| Usage | `setUsage` | Game and chat (exclusive) | `onDemand` and `teamChat` update `Game.settings` without overwriting other keys. `economy` sets both `chatOnDemand` and `teamChatOff`, disables chat and clears both projection cutoffs in one save. Retained messages remain. Emits on the game topic only on change. | None |
| Project Everyone | `setProjection` | Game and chat (exclusive) | On: record current Everyone sequence (0 before first send). Off: clear projection cutoff. Repeating the same setting is a no-op | None |
| Sender on display | `setProjectionNames` | Game and chat (exclusive) | `enabled: true` ("Display name and team"): record current Everyone sequence as the names cutoff. `false` ("Player number and team", the default): clear it. Repeating the same setting is a no-op. Emits on the projection and chat topics | None |
| All channels | `moderation.recent` | None | Newest 100 (max 200) messages across channels by time, each tagged with its channel | n/a |

Mute rules: the mute applies game-wide on the actor key, expires lazily (`until <= now` is treated as no mute) and is deleted by cleanup after it expires. Muting never blocks buzzing, answers or scoring. The UI's "Mute 10 min" button is the only mute control in `ChatPanel`; the `minutes` and `reason` inputs exist only on the API.

## Audience projection

Chat for the game and **Project Everyone chat on the audience display** are independent host/co-host settings, both off by default. When either is off the anonymous snapshot carries `projectedMessages: null` (and the deprecated `projectedChat: null`). Enabling projection starts after the last committed Everyone sequence; disabling game chat advances any active cutoff without changing the preference. The shared/exclusive chat gate orders these changes with sends, even if the Everyone channel did not exist yet. Retrying an accepted send cannot give it a new sequence. A player's Everyone composer shows a public-display warning that says how they will be labelled. An in-flight send from an unwarned composer is rejected without saving if projection was turned on meanwhile (`projectionNoticeRequired`), and likewise if names were turned on meanwhile (`projectionNamesNoticeRequired`); the composer keeps the draft so the player can review it.

[readProjectedChat](../../src/server/chat/projectedChat.ts) rechecks both switches, the game and exact Everyone channel, both projection and clear-history cutoffs, removal and retention **in one database statement**. It selects the four newest eligible messages, newest first, and returns each as `{ body, sender }`. The sender label comes from [projectedSenderLabel](../../src/utils/chatRules.ts), read from the sender's **current** player number, name and team:

| Sender | Label |
| --- | --- |
| Player, default ("Player number and team") | `Player 3 · Team 2` |
| Player, message sent after a host chose "Display name and team" | `Nova · Team 2` |
| Player in an individual game | `Player 3` or `Nova` (no team: an individual game's team would repeat the name) |
| Owner, co-host or moderator | `Organizer` |
| Removed player | `Removed player` |
| Player row missing | `Player` |

Names apply only to Everyone messages with a sequence above `chatProjectionNamesAfterSequence`, because earlier messages were written under the anonymous notice. Turning names off applies to every message at once. No actor or message IDs, actor keys, aliases, pins, moderation fields or team channels leave the server; there is no public posting or history endpoint. The deprecated `projectedChat` field carries the same bodies without senders, for display tabs opened before this change. The single public game stream reloads on `projected-chat:<gameId>` after projected sends, relevant removal/clear or a projection switch, and on the game topic for chat on/off. Active projection is revalidated on subscribe and every five seconds so missed notifications and expiry do not leave old text up. Disconnected displays hide the panel.

## Live delivery

Chat uses the same bus as game state ([live-updates.md](./live-updates.md)) but a separate feed:

| | General game-state feed | Chat feed |
| --- | --- | --- |
| Bus topics that trigger a reload | `<gameId>` | `<gameId>` and `chat:<gameId>` |
| Emitted by | `emitUpdatedGameState` | `emitChatChanged` (send, remove, mute, unmute, policy, pin, clear) and any game change (rename, move, remove, finish, chat on/off) |
| Loader | `getPrivateGameState` | `loadChatSummary`: one bounded read of the game, teams, current players, staff, channel revisions and mutes. No message text, size independent of message count |
| Coalescing | One read in flight plus one pending | Same, plus a 100 ms wait before reading (`coalesceMs`) |
| Periodic re-check | None | Every 5 s while anyone is subscribed (`refreshEveryMs`) |
| Per-viewer projection | The same snapshot to every member | `projectChatPulse` per viewer |

`projectChatPulse` uses **current** membership: the channels the viewer can read (from `channelKeysForActor`), their revisions, `enabled`, `projectionEnabled`, `projectionNames`, `readOnly` (finished game and a player), `muted`, and `rosterRevision`. A removed player or removed helper gets an error instead, but `chat.live` first checks the database before ending the stream, because the shared summary can predate a viewer who just joined; if they are really gone the stream ends with `FORBIDDEN`. The subscription skips a pulse identical to the last one it sent (most changes are in channels this viewer cannot see).

`rosterRevision` comes from `HeaderRevisions` (in process memory). It changes when something shown in existing message headers changes (a player's name or team, a removal, a team name, a staff role) and **not** when a player joins, because a new player has written nothing yet; otherwise every join would make every viewer refetch every channel ([load-scaling.md](../load-scaling.md)).

The chat stream is open only while `ChatPanel` is mounted: on the host desk while the Chat tab is shown, and on the player page when chat is on and either the Chat tab is selected or automatic wide-screen chat is visible. `ops:cleanup` runs in a separate process and publishes nothing, so open viewers learn of an erasure from the feed's 5-second re-check, which sees the bumped revisions.

## Limits

All numbers are in [chatLimits.ts](../../src/utils/chatLimits.ts) (`CHAT_LIMITS`), shared by the server, the UI and the Help fact panel. `gameRules.ts` holds nothing about chat.

| Limit | Value | Enforced in |
| --- | --- | --- |
| Message size | 2,000 UTF-8 bytes after NFC normalization, CRLF to LF and trim (API accepts at most 4,000 characters first) | `normalizeChatBody`, router schema |
| Control characters | Rejected, except newline and tab; bidi controls rejected | `normalizeChatBody` |
| Request ID | 8 to 64 characters, `[A-Za-z0-9_-]` | router `requestIdSchema` |
| Messages on open | 50 | `recentMessages` default |
| Recent window | Newest 200 per channel | `recentMessages` |
| "All channels" | 100 default, 200 max | `mergedRecent` |
| Per person | 5 per 10 s and 30 per minute | `takeChatAllowance` (Redis) |
| Per game | 50 accepted per second, all senders | `takeChatAllowance` (Redis) |
| Slow mode | 0 to 600 s (UI offers Off, 10, 30, 60) | `setChannelPolicy` |
| Default mute | 10 minutes | `muteActor` |
| Retention | 7 days | `cleanupChat`, read-time hiding |

The Redis counters are `buzz-board:chat:<gameId>:burst:<actorKey>`, `…:minute:<actorKey>` and `…:game:<epochSecond>`. Unlike join limits, which let requests through when Redis is down, chat **fails closed** (`chatUnavailable`). A message refused later by mute or slow mode has already used up allowance.

One `EVAL` increments all three counters and sets expiry on first use. It checks the game ceiling first, then burst and minute, repairing a missing expiry on a blocked sender window. This reduces client requests, not the underlying increments. The configured Redis endpoint must support Lua and all three keys in one script (not a cross-slot cluster). A rejected script refuses the send and logs a warning; the buzzer does not call it.

## Retention

- **Read time:** `toView` shows `expired` for any message older than 7 days (or with `expiredAt` set) even if cleanup has not run, so late cleanup never exposes old text. A view a client already holds keeps its text until the next full fetch.
- **Cleanup:** `cleanupChat` (called by [scripts/ops/cleanup.ts](../../scripts/ops/cleanup.ts), see [operations.md](../operations.md#scheduled-cleanup) for scheduling and alerts) in one pass:
  - sets `body = null`, `bodyHash = 'redacted'`, `expiredAt` on messages older than 7 days (the rows, `actorKey`, `requestId` and timestamps remain);
  - bumps `revision` and `modifiedRevision` of channels that lost bodies, so viewers fetch whole views;
  - deletes mutes whose `until` has passed;
  - strips `reason` from `chat.*` receipts in `GameOperation` older than 30 days (action, target and time stay).
- **Not erased:** database backups, screenshots, and message rows (until the game is deleted). Removal by staff erases the text immediately.

## Errors and edge cases

| Situation | What the caller sees |
| --- | --- |
| Chat off, game finished (players), no channel access | `PRECONDITION_FAILED` "chat is turned off" / "read-only"; `NOT_FOUND` "You can't see that chat." |
| Staff-only channel, muted, slow mode | `FORBIDDEN` (staff-only, muted with remaining time); `TOO_MANY_REQUESTS` with seconds to wait for slow mode |
| Rate limit, game ceiling | `TOO_MANY_REQUESTS` (`chatTooFast`, `chatBusy`) |
| Redis down | `SERVICE_UNAVAILABLE` "Chat is temporarily unavailable. Your message wasn't sent" |
| Reused request ID | `CONFLICT` |
| Mute target gone or protected | `NOT_FOUND`, `FORBIDDEN` (`muteTargetNotFound`, `cannotMute`) |
| Unknown message to remove or pin | `NOT_FOUND` "no longer available" |
| Game lock busy on a moderation call | `CONFLICT` "The game is busy" (retry) |

Messages are mapped in [errors.ts](../../src/server/api/errors.ts) with Help links. Other behaviours worth knowing:

- Game finished: players are read-only; staff can still post.
- A host who is both player and staff must choose the identity with `as`; the desk sends `staff`, the player page `player`.
- The sender's own view refreshes through the mutation's invalidation (a whole-view fetch) as well as through the pulse.
- A player moved to another team sees the new team's whole history (including earlier messages) and loses the old channel's cache at once.
- Replays require current channel access and only return the caller's own message. They do not consume another rate-limit allowance when the original receipt is found.

## Changing this subsystem

- Keep team visibility consistent in request identity, send checks, status and live pulses. Verify active and hidden channels, Economy and moderation in the [browser journey](../../tests/e2e/chat.spec.ts). Never cache viewer permissions or share a projected message between callers.
- Keep the anonymous query and stream on the same allowlist: body and sender label only. Exercise both, role gates, disabled windows, retention, moderation, the names cutoff and sender labels in [chatProjection.test.ts](../../tests/integration/chatProjection.test.ts), the label rules in [chatRules.test.ts](../../tests/unit/utils/chatRules.test.ts), the `projectionEnabled` and `projectionNames` pulse fields (which keep an open composer's notice current) in [chatLive.test.ts](../../tests/integration/chatLive.test.ts), and the player warning, sender line and open display in [chat.spec.ts](../../tests/e2e/chat.spec.ts).
- New or changed limit: edit `CHAT_LIMITS` (the UI, the Help fact panel in [FactPanels](../../src/app/_components/server/FactPanels/index.tsx) and cleanup follow), and the rate-limit rows in [operations.md](../operations.md#rate-limits).
- Schema change: Prisma migration, [database.md](../database.md), and the load runner if it reads the fields.
- Anything that changes what makes a message visible (state, clear, window): keep `revision` and `modifiedRevision` correct (use `bumpChannel`), or viewers will extend stale views.
- New pulse field: `projectChatPulse`, `ChatPulse`, `chatPulseChanges` and the unit tests; keep it free of text.
- New error: `ChatError`, [errors.ts](../../src/server/api/errors.ts) (message and Help link), Help article [chat.md](../../src/help/articles/chat.md).
- New moderation action: a capability check, the right lock (exclusive chat gate if it decides whether a send is allowed), a `GameOperation` receipt if it should be auditable, and an `announce`.
- Roles or `moderateChat` grants: [capabilities.ts](../../src/utils/capabilities.ts), [staff-and-invites.md](./staff-and-invites.md).
- Retention: [operations.md](../operations.md), the Help promise, and the `overdueBodies` alert in [cleanup.ts](../../scripts/ops/cleanup.ts).
- Sync or feed behaviour: [live-updates.md](./live-updates.md), [load-scaling.md](../load-scaling.md), and the load bots in [scripts/load](../../scripts/load/run.ts), which share `sinceFor` and `mergeChannelView`.
- Tests: integration [chat.test.ts](../../tests/integration/chat.test.ts) and [chatLive.test.ts](../../tests/integration/chatLive.test.ts), unit tests for the pure rules, and [chat.spec.ts](../../tests/e2e/chat.spec.ts) for the browser flow.
