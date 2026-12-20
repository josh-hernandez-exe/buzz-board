# Database usage for a generic game: static model

**The original code review estimated 57,455 SQL statements for an hour with 50 players.** It did not run the app. The three scenarios range from 4,805 to 220,834 statements. These are hypotheses about different games, not a confidence interval, usage history or an invoice.

This is a public summary of the December 2026 analysis at `db77e2a75`. See the [local measurements](./database-runtime.md) before using it for planning. In particular, checking access for every viewer does **not** necessarily mean sending one SQL statement per viewer. The local tests also distinguish reconnecting to an active feed from recreating it.

## What the local runs changed

The closest single-server comparison used 50 players, eight teams, a display and 13 boards in about **one minute of play**. It counted **13,145 top-level statements without chat** and **22,776 with chat** (50 messages and all players subscribed). These are not one-hour totals. The [runtime report](./database-runtime.md) also gives the larger PostgreSQL totals that include internal work, with [query fingerprints](./database-fingerprints.txt) for comparison.

- **Chat reads deserve attention first.** Increasing the audience for one Everyone message from 10 to 40 added 240 statements. Even without messages, open chat streams cost 72 statements per minute on one instance.
- **More players did not mean more SQL for the same 20 game actions.** The count stayed flat from 5 to 100 players with chat closed. The access queries were batched. A second server process added 12.65 statements per action.
- **Relation joins are worth testing further.** The same chat workload fell from 22,776 to 15,420 top-level statements in the temporary experiment. Measure query latency and database load before adopting it. No application changes were retained.

## What the model counts

The review used [Prisma's operations-based billing model](https://www.prisma.io/blog/operations-based-billing): count SQL sent to the database, not ORM calls, rows, connections or transactions. Include transaction boundaries, `set_config` and failed statements. For example, an interactive transaction with four statements between `BEGIN` and `COMMIT` costs six under this assumption. A local server counter that includes nested foreign-key work or misses failures is not the same meter.

These were the review's pricing assumptions, not a current quote. Verify [plan limits](https://www.prisma.io/pricing), usage across the **whole workspace** and any spend cap before a game. A second database in the same workspace may share the allowance. Keep development, rehearsals and load tests on disposable local services.

| Example monthly plan | Included operations | Price assumed | Beyond allowance |
| --- | ---: | ---: | --- |
| Free | 200,000 | $0 | Queries can be blocked |
| Starter | 1,000,000 | $10 | $8 per extra million |
| Pro | 10,000,000 | $49 | $2 per extra million |

Redis was modeled separately at roughly **1,000-2,500 commands** in the middle scenario. The review used 500,000 monthly commands or $0.20 per 100,000 as illustrative [Redis pricing](https://upstash.com/docs/redis/overall/billing), not an identified provider. Verify how the provider meters [publish and subscriber delivery](https://upstash.com/docs/redis/commands/pub-sub/publish).

## Three one-hour games

All use teams, guest players, signed-in staff and an open audience display. The middle case has eight teams. A change means a save that notifies viewers, including a race opening or a winning buzz. The model counts joins separately. The retained fraction is the assumed share of update work left after combining bursts.

| Input | Low | Middle | High |
| --- | ---: | ---: | ---: |
| Players / staff / server instances | 20 / 2 / 1 | 50 / 3 / 2 | 80 / 3 / 3 |
| Boards / changes per board | 8 / 10 | 13 / 16 | 13 / 24 |
| Races per board / losing attempts per race | 2 / 3 | 3 / 7 | 5 / 14 |
| Messages / players with chat open | 0 / off | 100 / 50% | 300 / 70% |
| Project chat | No | No | Yes |
| Reconnects per player per hour | 3 | 8 | 20 |
| Retained fraction | 0.5 | 0.8 | 1 |
| Private / public / chat read (SQL) | 8 / 5 / 6 | 11 / 7 / 6 | 12 / 7 / 6 |
| Join / change / host refetch allowance (SQL) | 18 / 18 / 5 | 24 / 24 / 9 | 30 / 30 / 14 |
| Reconnect including refocus (SQL) | 6 | 9 | 11 |

| Modeled statements | Low | Middle | High |
| --- | ---: | ---: | ---: |
| Joins, initial streams and notifications | 665 | 4,520 | 12,280 |
| Changes during play | 1,440 | 4,992 | 9,360 |
| Access checks and shared state reads during play | 1,400 | 16,806 | 49,296 |
| Host panel refetches | 400 | 1,872 | 4,368 |
| Losing buzzes | 240 | 1,365 | 4,550 |
| Reconnects and tab refocus | 360 | 3,600 | 17,600 |
| Chat timer | 0 | 8,640 | 12,960 |
| Projection timer | 0 | 0 | 15,120 |
| Chat sends and reads | 0 | 15,160 | 94,500 |
| Setup and teardown | 300 | 500 | 800 |
| **Total** | **4,805** | **57,455** | **220,834** |
| Per board / minute | 601 / 80 | 4,420 / 958 | 16,987 / 3,681 |
| Game equivalents per 200,000 / 1,000,000 | 41.6 / 208.1 | 3.5 / 17.4 | 0.9 / 4.5 |

Fractional equivalents are not completed games. For example, the middle game uses about 29% of 200,000, leaving room for three full games in total if there is no other traffic. Two smaller sessions at 12,800 each and three simulations at 3,200 each bring one such cycle to about 92,655, or 46%. The high scenario alone exceeds 200,000.

## Per-action hypotheses

The table separates shared reads and delivery from the action that triggers them. A Redis publish is per notification, not per browser. The first listener subscribes per topic per process.

| Action | Estimated SQL | Estimated Redis work |
| --- | --- | --- |
| Request context only | 2 guest, 4 staff | None |
| Player opens or reopens a stream | 3 plus any snapshot load | Subscribe if first |
| Private update | 1 access check per recipient plus 10-12 per shared read | None |
| Public state / chat summary | 6-7 / 6 | None |
| Join including page reads | 24 plus delivery | Increment, expire, publish |
| First buzz wins / loses | 18-20 / 4-6 | Publish on win |
| Queue buzz | 20 | Publish |
| Host action without / with points | 14 / 25 | Publish |
| Open race / score command | 24-36 / 17 | Publish |
| Host view / player refocus | 7 / 6-8 | None |
| Chat send | 17 plus summary and channel reads | 3 increments, up to 3 expiries, publish |
| Channel refetch | 5 per reader | None |
| Chat / projection timer | 6 / 7 per active instance every 5 seconds | None |

## Reproducing the arithmetic

Let `P`, `S`, `I`, `B`, `C` and `f` denote players, staff, instances, boards, changes per board and retained fraction. Use the input table above and zero out disabled features. Sum these terms before rounding:

```text
reads = I * (private + (public if displayed else 0) + (summary if chat on else 0))
delivery(n) = f * (reads + n + S)
joins = P * (join + delivery((P - 1) / 2) + 3 + (3 if chat on else 0))
play = B * C * (change + delivery(P) + host refetch)
losses = B * races per board * losers per race * 5
returns = P * reconnects per hour * reconnect cost
timers = 720 * I * ((summary if chat on else 0) + (public if projecting else 0))
chat = messages * (17 + f * I * summary + open share * P * 5)
total = joins + play + losses + returns + timers + chat + setup and teardown
```

For example, middle-case delivery during play is `0.8 * (2 * (11 + 7 + 6) + 50 + 3) = 80.8` per change. Including 24 for the save and 9 for host reads gives **113.8**. The message formula assumes every open client refetches; team-only messages have a smaller audience. Holding everything else fixed:

| Players | 10 | 20 | 30 | 50 | 80 | 100 | 150 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Statements | 34,143 | 39,851 | 45,639 | 57,455 | 75,779 | 88,395 | 121,335 |

## Proposals from the review

These are **modeled savings**, not shipped changes or measured improvements. Each row changes the middle case independently; the rows overlap. For instance, turning off chat eliminates its timer as well as message handling. Turning off both chat and the display leaves 28,139 modeled statements.

| Change | Fewer statements | What to verify |
| --- | ---: | --- |
| Disable chat and close its streams | 26,427 | Distinguish no messages from no subscriptions |
| Combine more updates (retained fraction 0.4) | 10,393 | Delivery latency and correctness during bursts |
| Reduce open chat share to 10% | 10,000 | Unread state and channel visibility |
| Join relations (assume 5 / 4 / 3 reads) | 9,754 | Query plans, latency and integration tests |
| Use one instance instead of two | 9,754 | Available headroom and actual active feeds |
| Reduce access-check SQL to 5% | 9,423 | Measure batching first; preserve immediate revocation |
| Remove the chat timer | 8,640 | Recovery from missed notifications and expired mutes |
| Close the audience display | 2,890 | Whether viewers need the display |
| Halve reconnect churn | 1,800 | Resume correctly after a hidden tab returns |

The review combined joins, cheaper checks and no chat timer for **33,959** statements, or **17,890** with chat disabled too. Neither is a forecast. Other proposals included sending deltas, separating frozen question content from live state, merging buzzer reads and reducing panel refetches. A feature cost register could record SQL and Redis per action, per-viewer work, idle timers, controls and defaults, and the measured revision and date. Benchmark before changing a default.

## Code behind the estimates

- [Request context](../../src/server/api/trpc.ts), [stream access](../../src/server/api/routers/gameGeneral.ts), [shared feeds](../../src/server/live/gameFeed.ts), [Redis notifications](../../src/server/live/gameChangeBus.ts) and [timers](../../src/server/utils/events.ts).
- [Schema](../../prisma/schema.prisma), [state reads](../../src/server/db/common.ts), [transaction locks](../../src/server/db/gameTransaction.ts), [buzzes](../../src/server/buzzer/buzzerService.ts), [mode actions](../../src/server/modes/gameKit.ts) and [scoring](../../src/server/scores/scoreService.ts).
- [Chat sends](../../src/server/chat/chatService.ts), [chat summaries](../../src/server/chat/chatLive.ts) and [rate limits](../../src/server/utils/rateLimit.ts).
