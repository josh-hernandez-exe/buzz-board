# Live Updates

How a committed change in one request reaches every open screen: a server-sent-event (SSE) stream per page, a per-game shared loader, and a Redis channel that says only *which game changed*. Nothing is polled, and no game data ever passes through Redis.

## At a glance

| | |
| --- | --- |
| Code | [gameChangeBus.ts](../../src/server/live/gameChangeBus.ts) (Redis pub/sub), [gameFeed.ts](../../src/server/live/gameFeed.ts) (shared loader and fan-out), [rosterTracker.ts](../../src/server/live/rosterTracker.ts) (player-list versions), [events.ts](../../src/server/utils/events.ts) (`liveFeeds`, `emitUpdatedGameState`, `emitChatChanged`), [liveRoster.ts](../../src/utils/liveRoster.ts) (roster delta, pure), subscriptions in [gameGeneral.ts](../../src/server/api/routers/gameGeneral.ts), [public.ts](../../src/server/api/routers/public.ts) and [chat.ts](../../src/server/api/routers/chat.ts), snapshots in [common.ts](../../src/server/db/common.ts), SSE settings in [trpc.ts](../../src/server/api/trpc.ts), client in [react.tsx](../../src/trpc/react.tsx) and [LiveGameState](../../src/app/_components/client/LiveGameState/index.tsx) |
| Data | No tables of its own. Snapshots are read from PostgreSQL on every change. Redis holds only notifications (and rate-limit counters, see [Redis](#redis)) |
| Tests | [liveState.test.ts](../../tests/integration/liveState.test.ts) (feeds, roster, connections, Redis loss), [chatLive.test.ts](../../tests/integration/chatLive.test.ts), [liveRoster.test.ts](../../tests/unit/utils/liveRoster.test.ts), [liveStreams.spec.ts](../../tests/e2e/liveStreams.spec.ts) (one stream per page), spikes [twoInstance.ts](../../tests/spike/twoInstance.ts) and [connections.spec.ts](../../tests/spike/connections.spec.ts) |
| Related docs | [chat.md](./chat.md) (the chat feed and its pulse), [game-transactions.md](./game-transactions.md) (what "committed" means), [api-layer.md](./api-layer.md), [frontend.md](./frontend.md), [load-scaling.md](../load-scaling.md), [operations.md](../operations.md), [vercel-migration-plan.md](../vercel-migration-plan.md) |

## Overview

The design rests on three rules:

1. **Tell, then read.** After a transaction commits, the router announces "game X changed". Every process that has viewers of X re-reads X from PostgreSQL. The announcement carries no data, so a lost, duplicated or reordered message is harmless: the next read is always the truth.
2. **Read once, share.** Each process keeps one loader per game and feed. However many streams are open, a change costs one read, and every stream is handed the same snapshot object.
3. **Send each viewer only what changed.** The player list (the largest part) is sent in full once per stream, then as small deltas. Chat goes further: the stream carries only revision numbers and the browser fetches new messages itself.

The live feeds are not browser polls. Chat and active audience projection each have a five-second server-side recovery check. There is no separate "presence" feature (who is online, last seen); "roster" means the player list in the game state. A page opens one member stream (the game state) and, while chat is visible, one chat stream.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    LP["LiveGameStateProvider<br/>one member stream per page"]
    PP["PublicLiveGameStateProvider<br/>audience display"]
    CH["useChatLive<br/>only while chat is shown"]
  end
  subgraph Proc["Server process (one of N)"]
    MUT["Routers<br/>emitUpdatedGameState / emitChatChanged"]
    SUB["tRPC subscriptions<br/>access check per update"]
    FEED["GameFeed per game<br/>one read, shared snapshot"]
    RT["RosterTracker<br/>versions and deltas"]
    BUS["GameChangeBus<br/>1 publisher, 1 subscriber"]
  end
  PG[("PostgreSQL")]
  RD[("Redis pub/sub<br/>topic names only")]

  MUT -->|"commit, then notify"| BUS
  MUT -->|"transaction"| PG
  BUS -->|"direct call, same process"| FEED
  BUS <-->|"game-changed topic"| RD
  FEED -->|"one read per change"| PG
  FEED --> SUB
  SUB --> RT
  SUB -->|"SSE snapshots"| LP
  SUB -->|"SSE snapshots"| PP
  SUB -->|"SSE pulses"| CH
```

The bus is per process and each browser stream is held open by exactly one process. Several processes find each other only through Redis.

## Streams the browser opens

All go through `/api/trpc` ([route.ts](../../src/app/api/trpc/[trpc]/route.ts)) as tRPC subscriptions over SSE. In [react.tsx](../../src/trpc/react.tsx), `splitLink` sends subscriptions through `httpSubscriptionLink` with `EventSourcePolyfill` (the browser's own `EventSource` cannot send the `x-buzz-board-game-id` and `x-buzz-board-game-user-token` headers a player's credential travels in); everything else uses `httpBatchLink`.

| Subscription | Opened by | Who may open it | Feed | What each message is |
| --- | --- | --- | --- | --- |
| `gameGeneral.gameState` | `LiveGameStateProvider` on the host desk, scoreboard and player pages | A player with a current credential, or staff with a role (`protectedGameGeneralProcedure`) | `liveFeeds.privateGameState` | The member game state, minus the player list, plus a roster update ([Roster tracking](#roster-tracking-and-presence)) |
| `public.gameState` | `PublicLiveGameStateProvider` (audience display) | Anyone who knows the game ID (`publicProcedure`) | `liveFeeds.publicGameState` | The whole audience state |
| `chat.live` | `useChatLive` inside `ChatPanel` | Player or staff of that game | `liveFeeds.chat` | A pulse of revisions, never text (see [chat.md](./chat.md#live-delivery)) |
| `gameGeneral.whoBuzzedIn` | Nothing in `src` | Member | `liveFeeds.whoBuzzedIn` | Legacy, kept for tabs opened before the game state carried `buzzWinner` |

Transport settings in [trpc.ts](../../src/server/api/trpc.ts): the server sends an SSE ping every 2 seconds, and the client reconnects after 3 seconds without any message (`reconnectAfterInactivityMs`). No `maxDurationMs` is set and events are not `tracked()`, so there is no `lastEventId` resume. The query client's `staleTime` is 30 seconds ([query-client.ts](../../src/trpc/query-client.ts)); it affects ordinary queries, not the streams.

The page shows the server-rendered `initialState` until the first snapshot arrives, so the first paint does not wait for the stream.

## What is published

`emitUpdatedGameState({ gameId })` calls `gameChangeBus().notify(gameId)`; `emitChatChanged(gameId)` calls `notify("chat:" + gameId)`. A **topic** is a game ID or `chat:<gameId>`; the Redis channel is `buzz-board:game-changed:<topic>` and the message body is only the sending process's random instance ID, used to ignore its own echo. Nothing else is published, so private state (names, tokens, answers, chat text) never leaves PostgreSQL and the app process.

Emits are made **by the routers after the transaction has committed**, not by the services. A mutation that forgets to emit saves correctly but leaves every screen stale until something else changes. Callers today:

| Router | Emits |
| --- | --- |
| [gameAdmin.ts](../../src/server/api/routers/gameAdmin.ts) (`publishAfterCommit`) | Scores, buzzer, finish, lifecycle, teams, roster edits |
| [gameUser.ts](../../src/server/api/routers/gameUser.ts) | Rename, team rename, captaincy, team change, buzz |
| [public.ts](../../src/server/api/routers/public.ts) | Join, recovery redemption (a recovered player's old device is then cut off by the next update) |
| [user.ts](../../src/server/api/routers/user.ts) | Game delete (ends every stream), invitation accepted |
| [rankedAnswers.ts](../../src/server/api/routers/rankedAnswers.ts), [categoryGrid.ts](../../src/server/api/routers/categoryGrid.ts), [sequentialQuiz.ts](../../src/server/api/routers/sequentialQuiz.ts) | Mode actions |
| [chat.ts](../../src/server/api/routers/chat.ts) | Chat topic after a new message or moderation (`announce`); game topic when chat or usage settings change, including Economy |

`notify` never throws. A failed publish is logged and never reported as a failed save. The callers' `try`/`isErr` handling is therefore defensive only: `emitUpdatedGameState` always returns ok. The router awaits `notify`, so a response waits for the Redis publish; the publisher fails fast during an outage, and the first publish after a process starts waits at most 1 second for the initial connection.

## End to end

```mermaid
sequenceDiagram
  autonumber
  participant H as Host browser
  participant R as Router (process 1)
  participant D as PostgreSQL
  participant B1 as Bus (process 1)
  participant X as Redis
  participant B2 as Bus (process 2)
  participant F1 as GameFeed (process 1)
  participant F2 as GameFeed (process 2)
  participant V as Viewer streams
  H->>R: mutation, for example award points
  R->>D: transaction under the game lock, COMMIT
  R->>B1: emitUpdatedGameState, notify(gameId)
  B1->>F1: call listeners directly
  B1->>X: PUBLISH game-changed topic, instance id only
  R-->>H: mutation result
  X-->>B2: message
  B2->>F2: call listeners (ignored if from itself)
  F1->>D: one read, getPrivateGameState
  F2->>D: one read, getPrivateGameState
  F1-->>V: same snapshot to each stream on process 1
  F2-->>V: same snapshot to each stream on process 2
  V->>V: re-check access, roster delta, send over SSE
  V->>V: applyRosterUpdate, React re-renders
```

The host's own screen updates through the same stream as everyone else's, not from the mutation result.

## The bus

[gameChangeBus.ts](../../src/server/live/gameChangeBus.ts), one instance per process (`gameChangeBus()` keeps it on `globalThis`, so dev reloads reuse it):

| Behaviour | Detail |
| --- | --- |
| Connections | One publisher and one subscriber, however many streams. Named `buzz-board:<pid>:<role>` so `CLIENT LIST` shows the owner. A test checks that 20 streams use no extra connections |
| `notify(topic)` | Delivers to this process's listeners **first and directly**, then publishes. Single-instance deployments keep updating with Redis down |
| `listen(topic, fn)` | Subscribes to Redis lazily, once per topic per process. After the `SUBSCRIBE` is confirmed it delivers once more, to catch a change another process made in between. The unsubscribe removes exactly its own handler |
| Echo | A message carrying this process's instance ID is ignored |
| Publisher | `disableOfflineQueue`: fails fast, no backlog. Reconnects with a delay of `min(250 * 2^n, 5000)` ms and a 5 s connect timeout |
| Subscriber reconnect | When the subscriber becomes ready again, **every** listener is called, because notifications may have been missed |
| Connecting | Never awaited by requests: a down Redis cannot hang a page or a mutation |

## The feed

`GameFeed<T>` ([gameFeed.ts](../../src/server/live/gameFeed.ts)) is the shared loader. There is one entry per game per feed per process, created by the first subscriber and dropped with the last (its Redis subscription goes with it).

- **One read, shared.** A notification triggers `refresh`. Reads for a game never overlap: a change that arrives during a read sets `dirty` and causes exactly one more read afterwards, so snapshots reach every stream in commit order.
- **Newest only.** Each stream holds at most one pending snapshot, so a slow client costs bounded memory and skips intermediate states. This is safe because every message is a complete state.
- **New viewer.** A new subscriber normally receives the last snapshot (`latest`) without a reload, or joins the read in progress (see [load-scaling.md](../load-scaling.md#why-per-user-cost-stays-flat)). The exception is a public snapshot with active chat projection: `revalidateCached` requests a fresh read rather than replaying potentially removed text.
- **Options.** `topics` (what triggers a reload; chat uses the game topic and the chat topic), `coalesceMs` (wait before reading so a burst costs one read), `refreshEveryMs` (a timer that reloads while anyone is subscribed), `isTerminal` (errors that end all streams).
- **Load errors.** A stream that never received state gets the error. A terminal error (`GameNotFoundError`) ends every stream: `endWhenGameDeleted` turns it into `NOT_FOUND` "This game was deleted by its host." A failed read also ends every stream with sensitive cached state (`revalidateCached`), so the audience hides projected text rather than retaining a potentially removed message. For ordinary cached state, other errors are logged and the old state stays.

| Feed | Loader | Coalescing | Periodic re-check |
| --- | --- | --- | --- |
| `privateGameState` | `getPrivateGameState` | none | none |
| `publicGameState` | `getPublicGameState` | none | every 5 s only while projecting Everyone chat |
| `whoBuzzedIn` | `getWhoBuzzedIn` | none | none (and no terminal error handling) |
| `chat` | `loadChatSummary` | 100 ms | every 5 s |

The game-state feeds read as soon as a notification arrives, so a buzz is visible after one read. The public feed also listens to `projected-chat:<gameId>` (never the private chat topic). Outside active projection, a missed state notification is repaired on the next change, bus resubscribe or client reconnect (see [Without Redis](#without-redis)).

## What each viewer sees

There is **no per-role projection of the game state**. Each stream's snapshot comes from one loader per feed, shared by every viewer of that feed.

| Snapshot | Loader | Audience | Contains | Never contains |
| --- | --- | --- | --- | --- |
| Member state | `getPrivateGameState` | Every player and staff member of the game, the same snapshot | Game settings, join code, status, `chatEnabled`, `captainsOnly`, teams with scores, captain and buzzer state, every non-removed player (name, number, team, rename flags, `nameVersion`, avatar URL), buzz winner and queue, the mode's public view | Chat text, tokens, account names, hidden mode content (`publicGameModeView` strips it; a quiz only says which teams answered) |
| Audience state | `getPublicGameState` | Anyone with the game ID | Game name, status, join code only while joining is open and the game isn't finished, teams with player counts and scores, queue without player IDs, the mode's public view, and [opt-in projected Everyone messages](./chat.md#audience-projection) (body and a sender label such as `Player 3 · Team 2`) | Actor keys or IDs, a sender's name unless the host chose names, private channels or chat metadata |
| Chat pulse | `loadChatSummary`, then `projectChatPulse` per viewer | Player or staff | Readable keys, revisions, posting rules, projection, layout, `teamChat`, `enabled`, `readOnly`, `muted`, `rosterRevision` and a staff-only mute list revision | Message text |

Per stream, on top of the shared snapshot ([gameGeneral.ts](../../src/server/api/routers/gameGeneral.ts)):

- `streamAccess` re-checks access **before every update**. Each stream has an indexed lookup, but Prisma can batch simultaneous player lookups into one SQL statement. A player must still exist, not be removed, and hold the current credential (its `tokenHash` is compared, else "recovered on another device"); staff must still hold a role ("Your role in this game was removed."). If the game is gone, the error is the deleted-game `NOT_FOUND` instead of `FORBIDDEN`. Open streams therefore lose access on the next change, not only at connect.
- A snapshot that does not list the joining player yet is skipped: shared reads can start slightly before the join committed.
- The roster update is built for this stream ([next section](#roster-tracking-and-presence)).

The audience stream has no access check or roster tracking: it only ever needs the public state.

## Roster tracking and presence

The roster is the `gameUsers` map in the member state. It is the one large part and grows with players, so it would cost players times viewers if resent on every score change. [liveRoster.ts](../../src/utils/liveRoster.ts) (pure, shared with the browser and the load bots) and [rosterTracker.ts](../../src/server/live/rosterTracker.ts) (server) handle it:

- The first message of a stream carries `roster: { kind: "full", version, gameUsers }`.
- Later messages carry `{ kind: "same", version }` (no change) or `{ kind: "delta", from, version, upsert, remove }`. `rosterDiff` compares id, name, number, team, `allowSelfRename`, `nameVersion` and avatar.
- Team member lists are not sent at all: `applyRosterUpdate` rebuilds them from each player's team, ordered by number then ID (`teamMembers`).
- If a delta's `from` is not the version the page holds, `applyRosterUpdate` returns `null` and the provider calls `subscription.reset()`, which reconnects and starts again with a full roster.

```mermaid
flowchart TD
  A["updateFor(gameId, snapshot, sentVersion)"] --> B["describe: one comparison per snapshot,<br/>shared by all streams"]
  B --> C{"sentVersion equals current version?"}
  C -->|yes| S["same"]
  C -->|no| D{"sentVersion known and a gapless run of deltas is kept?"}
  D -->|yes| T["delta: chained deltas,<br/>computed once per snapshot and start version"]
  D -->|"no, or first message"| F["full roster"]
```

Server details:

- `describe` runs once per snapshot object (a `WeakMap`), so the comparison is O(players) per change, not per viewer. Versions come from one ever-increasing counter, so a forgotten game never reuses a number an open stream holds.
- A stream that skips snapshots (it only keeps the newest) is caught up with chained deltas. `MAX_HISTORY` (256 deltas per game) bounds the history; a stream further behind gets the full roster. `MAX_GAMES` (500) bounds the games tracked; the least recently used is forgotten.
- Effect, from [load-scaling.md](../load-scaling.md): 22.7 KB per update at 1,000 users became 1.8 KB.

Presence in the sense of "who is connected" does not exist: nothing records connections, `lastSeen` or an online flag. What viewers see of other people is the roster (who has joined, their name and team), which changes only through the mutations listed under [What is published](#what-is-published).

## Reconnect and catch-up

A reconnect never replays missed events, because a stream is a sequence of complete snapshots: the newest snapshot is the catch-up.

```mermaid
sequenceDiagram
  autonumber
  participant P as Page
  participant S as Stream (tRPC subscription)
  participant F as GameFeed
  participant D as PostgreSQL
  S-->>P: snapshots, ping every 2 s
  Note over P,S: network drops or no message for 3 s
  P->>S: new request, same headers, new generator
  S->>F: subscribe(gameId)
  alt feed already has a latest snapshot
    F-->>S: latest, no reload
  else first subscriber in this process
    F->>D: read
    D-->>F: snapshot
    F-->>S: snapshot
  end
  S->>S: streamAccess, then roster full (sentRoster starts at null)
  S-->>P: full state, banner clears
```

What the client does ([LiveConnectionNotice](../../src/app/_components/client/LiveGameState/index.tsx)):

```mermaid
stateDiagram-v2
  [*] --> connecting
  connecting --> pending: first message
  pending --> connecting: drop, retriable error, inactivity
  connecting --> error: FORBIDDEN or NOT_FOUND
  pending --> error: access lost or game deleted
  error --> [*]
```

| State | What the page shows |
| --- | --- |
| `connecting` before any live data | The server-rendered state, no banner |
| `connecting` after live data | No banner for the first 3 seconds of each reconnect. If still connecting then, show "Reconnecting… scores and buzzers may be out of date." Clear it immediately on recovery. |
| `pending` | Live |
| `error` with `NOT_FOUND` | "This game was deleted by its host." with a link home |
| `error` with `FORBIDDEN` | The server's message (removed, recovered on another device, role removed) |
| `error` otherwise | "Live updates stopped. Reload the page to reconnect." |

tRPC treats `BAD_GATEWAY`, `SERVICE_UNAVAILABLE`, `GATEWAY_TIMEOUT` and `INTERNAL_SERVER_ERROR` as retriable (the state returns to `connecting`); other errors end the stream. Chat's pulse hook keeps its last pulse across reconnects and refetches only channels whose revision moved ([chat.md](./chat.md#incremental-sync)); `ChatPanel` has its own "Reconnecting… chat may be out of date." notice.

When the server process behind a stream restarts, the client lands on another (or the new) process: it gets a full roster, and chat sees a different `rosterRevision` prefix and refetches everything.

## Redis

Redis is used in exactly two places (`grep` for `redis` in `src/`; the `redis` package, not ioredis):

| Use | File | Keys and channels | Failure behaviour |
| --- | --- | --- | --- |
| Change notifications | [gameChangeBus.ts](../../src/server/live/gameChangeBus.ts) | Channels `buzz-board:game-changed:<topic>` | Local delivery continues, remote delivery is lost until resync |
| Rate-limit counters | [rateLimit.ts](../../src/server/utils/rateLimit.ts) | `buzz-board:rate:<name>:<key>`, `buzz-board:chat:<gameId>:...` | Join, resume, link and answer limits **allow** the request; chat sends are **refused** (`chatUnavailable`) |

`KV_URL` in [env.js](../../src/env.js) is a required URL with no fallback (validation can be skipped with `SKIP_ENV_VALIDATION`). Local development runs KeyDB through `docker-compose.db.yml` (set `KV_URL` as in `.env.example`); tests use a separate Redis from `docker-compose.test.yml`. Each process holds three connections: the bus publisher, the bus subscriber and the rate limiter, each with its own reconnect backoff.

Redis holds nothing that must survive. [operations.md](../operations.md) needs no backup for it, and a test proves that a Redis that loses its data still lets streams recover the buzz winner from PostgreSQL.

### Without Redis

| Situation | Same process | Other processes | Chat | Rate limits |
| --- | --- | --- | --- | --- |
| Unreachable or restarting | Streams keep updating (direct delivery) | Missed. A process repairs itself when **its own** subscriber reconnects (all its listeners reload), at the next change, or when a client reconnects | The 5-second re-check bounds staleness; sends are refused, replays of an already stored request still answer | Joins and answers allowed, chat refused |
| Back up, data lost | Unaffected | The subscriber's reconnect refreshes every game | Resumes | Counters restart from zero |
| A single publish fails | Unaffected | That change is missed, game-state feeds have no timer | Repaired by the 5 s re-check | n/a |

The one gap left is a publish that fails while the receiving process's subscriber stays connected (for example the publishing process lost its own connection only). The receiving process then shows stale **game state** until the next change, because those feeds have no periodic re-check.

## Serverless and Vercel

The design assumes **long-lived streams and process memory**: `GameFeed`, `HeaderRevisions` (chat), `RosterTracker` and the bus are per-process state, and a stream is served by one process for its whole life. Consequences for a function-based host:

- `KV_URL` must be a TCP or TLS `redis://` or `rediss://` URL that supports Pub/Sub. An HTTP REST Redis is not a substitute ([vercel-migration-plan.md](../vercel-migration-plan.md)).
- When the platform ends a stream at its function duration limit, the client reconnects (state returns to `connecting`) and gets a full snapshot. The code sets no `maxDurationMs`; the migration plan has a release gate that keeps screens open past the configured duration limit and checks that streams reconnect and keep receiving changes.
- With many function instances, every instance holds its own bus connections and per-game feeds. That is the "several processes" case above and needs Redis for cross-instance delivery. A page's streams may hit different instances after each reconnect.
- Previews need their own Redis so notifications and counters do not leak between environments.
- Chat sends need Redis even if everything else works, so a working buzzer does not prove Redis works.

## Scale

The measures that keep per-user cost flat are in [load-scaling.md](../load-scaling.md#why-per-user-cost-stays-flat): roster deltas, new viewers receiving `latest`, the chat roster revision that ignores joins, append-only chat fetches, and one member stream per page (browsers allow about six HTTP/1.1 connections per host; [liveStreams.spec.ts](../../tests/e2e/liveStreams.spec.ts) checks each page opens exactly one).

Remaining scale factors visible in the code:

- Each change costs one `getPrivateGameState` (several queries) per feed per process, plus one `streamAccess` query per stream per update. The second grows with viewers.
- The per-process state is bounded: one pending snapshot per stream, 500 roster games, 500 chat header games.
- One process serves about 1,000 users before its main thread saturates; a second process halves latency, and Redis is what makes more processes work.

## Errors and edge cases

| Case | Behaviour |
| --- | --- |
| Game deleted | The feed's load fails with `GameNotFoundError`, every stream ends with `NOT_FOUND` |
| Player removed or recovered on another device | The next update ends that stream with `FORBIDDEN` |
| Snapshot older than the player's join | Skipped; next one is sent |
| Delta for an unknown version | The client resets the stream, getting a full roster |
| Notifications arrive while a read is in progress | One more read, in order |
| Subscribing while Redis is not yet confirmed | One extra delivery after the confirmed `SUBSCRIBE` |
| Last viewer leaves and another arrives at once | Handler is removed exactly, so the newcomer keeps its subscription (a test covers it) |
| Emit failure | Logged, never a failed save |
| Audience stream | No per-update access check; it never carries private data |

## Changing this subsystem

- Use joined reads for the snapshot, not one query per related table. Keep projection's separate allowlist read, timed revalidation and per-update access checks. [Queued reads](../../src/server/db/groupReads.ts) group player request game rows and identical chat windows, not the notification path itself. Verify [latency and SQL together](../live-usage-spec.md).

- **New mutation:** emit after the transaction commits (`emitUpdatedGameState`, or `emitChatChanged` for chat only), in the router. A change that nobody emits is invisible until the next one.
- **New state in `PrivateGameState` or `PublicGameState`:** keep it identical for every viewer of that feed. For anything viewer-specific or large, use the chat pattern (a small pulse plus an access-checked fetch). Never put private data in a snapshot that goes to everyone in the game; the member snapshot reaches every player.
- **New roster field:** add it to `samePlayer` in `liveRoster.ts` or its changes will not be sent.
- **New feed:** `GameFeed` with a loader that does one bounded read per game; add `topics`, `coalesceMs` or `refreshEveryMs` only with a reason, and `isTerminal` for a deleted game.
- **Redis behaviour:** keep notification handling idempotent and failure-tolerant (`notify` never throws, publishers fail fast), keep a periodic re-check if something is lost on a missed message, and update [operations.md](../operations.md) and the Vercel gates.
- **Transport changes** (ping, reconnect, `maxDurationMs`, tracked events): [trpc.ts](../../src/server/api/trpc.ts), the client notice, [liveStreams.spec.ts](../../tests/e2e/liveStreams.spec.ts) and the Vercel plan.
- **Reconnect banner changes:** check brief drops, sustained drops, recovery and immediate terminal errors in [LiveConnectionNotice.test.tsx](../../tests/unit/app/_components/client/LiveGameState/LiveConnectionNotice.test.tsx). The grace period is for the banner, not for retrying the stream.
- **Tests:** [liveState.test.ts](../../tests/integration/liveState.test.ts) needs a real Redis (`docker-compose.test.yml`); the load runner [run.ts](../../scripts/load/run.ts) reuses `applyRosterUpdate` and the chat merge, so a protocol change breaks the bots unless updated.
