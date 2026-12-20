# Live game efficiency: specification and development plan

Reduce database operations and Redis round trips without exchanging them for slow buzzes or stale private data. The reference workload is a generic game, not a hosted billing test. See the [SQL traces](./archive/database-runtime.md), [fingerprints](./archive/database-fingerprints.txt) and [previous latency study](./load-scaling.md).

## Acceptance criteria and order of work

| Contract | Given / when / then | Verification |
| --- | --- | --- |
| Baseline | Given an environment-free checkout and disposable local services, run a production build with 100 players, six teams, chat, simultaneous buzzes, three staff and a display. Record SQL, Redis, errors and steady-state latency before editing. | Repeat `scale-100` with seed 1, `--hold-scale 0.34` (61 s steady, 60 s ramp, 30 s drain). Use identical commands, builds and driver settings, not simultaneous runs. |
| Read cost | When state or chat changes, load related records together, reuse the snapshot's buzzer window, and avoid per-team label reads. Preserve projections, ordered rosters, queue/legacy winners and score history. No delay on game notifications. | Live-state, scoring, chat and buzzer integration tests. Target at least 25% fewer top-level statements in the fixed 50-player chat game vs 22,776, no increase in the 100-player load. |
| Redis | A non-replayed chat attempt counts once against each existing fixed window in one Redis request. Game pressure wins over sender limits. Expiry cannot be extended by retries. Outage refuses chat, not play. No message, identity snapshot or authorization cache in Redis. | Fake outage and real Redis burst, TTL and game tests. Compare client commands separately from script-internal work. |
| Client cache | A message changes only active channel views and any open moderation timeline. Inactive channels indicate changes and fetch on open. A membership loss drops text; a late response cannot restore it. A policy, roster or mute change still reaches viewers without a message. | Pulse tests, live integration and Chromium journeys for switching, moderation, projection and stream count. Preserve the five-second recovery check. |
| Host controls | Owners and co-hosts can apply Economy in one save: chat, projection and named senders off, team chat for players off and wide players click to open. Allow separate overrides. Existing games retain defaults. No history deleted. Staff can moderate past team chat. Players cannot use a hidden team channel via direct requests. | Role, settings preservation, projection cutoff and direct read/write tests; browser toggles. No automatic mid-game downgrade. |
| Planning | Before play, show the effect of player count, duration, message volume and settings without a usage API. Share one cost model with the local CLI. Clearly distinguish scenarios from metered usage. | Calculator boundary, monotonicity and CLI tests. Check offline predictions against new 50/100-player measurements. |
| Release | At 100 concurrent players, aim for hold p95 buzz acknowledgement <= 1,200 ms and chat delivery <= 1,500 ms, no unexpected errors, no private leaks, duplicate winners, missing stored messages or score mismatches. Compare p50/p95, delivery coverage and resource cost, not SQL alone. | Run the same load after correctness checks; investigate any p95 regression above 20%. Publish measured results and limitations. Do not infer 1,000-player readiness. |

## Review and revisions before implementation

- **A blanket cache is unsafe.** Player removals, team moves, staff revocation, projection cutoffs and moderation must not wait for TTLs. Keep per-request identity checks and shared per-process snapshots; optimize the queries and browser subscriptions instead. Leave the first subscribe acknowledgement and reconnect reload in place.
- **A revision is not necessarily a send.** Slow mode, clearing and pins also increment revisions. Include policy in the pulse and compare it explicitly. Do not suppress the moderation timeline or let a stale incremental response overwrite a full refresh.
- **Cheap idle polling can still be essential.** Retain the recovery interval for missed notifications, projection and timed mutes. Reduce statements per tick rather than increasing the stale-data window. Do not open player chat when disabled.
- **Fewer round trips are not fewer CPU instructions.** Prisma relation joins are preview and may change other queries by default. Exercise the full integration suite, check real latency, and reject a change that breaks correctness. Redis scripts still perform internal work; do not equate commandstats totals with invoices.
- **A preset is not a permission model.** Reuse `runGame`, serialize settings with the existing game and chat locks and preserve unrelated JSON. The estimate must not receive credentials or other games' data. Model full participation conservatively; opening on demand is not a guaranteed discount.
- **The load runner is deliberately pessimistic.** It watches both player channels, unlike the single visible browser tab. Keep that traffic for comparison and verify browser behavior separately. Use fixed-change game runs to calibrate costs; a timed run alone can look cheaper by dropping work.

## Rollout and rollback

Run only against loopback test services. Never profile a deployed environment. Before any separate release, check the actual provider plan, Redis scripting support and driver compatibility. Regenerate Prisma with the schema at the deployed revision. Prefer an idle period and one application version across instances. For rollback, disable chat before reverting to older code that does not honor team restrictions, regenerate the previous client and rebuild. No data rewrite or migration should be needed. Keep historical measurements intact; rerun after changing workload or provider.

## Repeatable verification

1. Use two separate source snapshots, without environment files. Generate each snapshot's own client. Use the same machine, Node/Bun versions and pool size. Start only the disposable [test services](../docker-compose.test.yml) with the [instrumentation overlay](../scripts/sql-usage/compose.yml). Apply migrations locally and enable `pg_stat_statements`. Never pass a hosted URL, cookie or sign-in.
2. Run the [integration suite](./testing.md) serially and [chat browser journey](../tests/e2e/chat.spec.ts) outside measurement windows. They reset the disposable database, so reinstall the extension afterwards if needed. Check the role, replay, disabled team, moderation, expiry, hidden-read and projection assertions. Run the [grouping test](../tests/unit/server/db/groupReads.test.ts) for isolation of requests arriving after dispatch.
3. Use a production build, not the interactive lab's development server, for latency. Follow the [local load safeguards](./operations.md#load-runner) with `--profile scale-100 --seed 1 --hold-scale 0.34 --target http://127.0.0.1:3380 --start-server`. Reset SQL and Redis counters immediately before each run, then collect the report before any other workload. Record `holdLatency`, `counts.holdDeliveries`, `resources`, `invariants`, total top-level SQL and script calls. Never run a second benchmark alongside the first.
4. Separately compare the [fixed board workload](./archive/database-runtime.md) with 208 changes, 273 losing attempts and identical message destinations. Record streams, channel requests and actual sends. If the topology, accepted work, error rate or machine pressure differs, qualify the comparison rather than attributing everything to code.

## Results and acceptance

**Local gates passed; hosted capacity is not certified.** Measured 20 December 2026 on a shared four-CPU machine, with Next production builds, Node 22, Prisma 7, the local `pg` adapter, PostgreSQL 16 and Redis 7. The comparison is against `db77e2a`. No hosted measurements or migration. See [load scaling](./load-scaling.md#live-usage-comparison) for the timed tests and [operations](./operations.md#plan-games-per-month) for the capacity model.

### Fixed games

The [original workload](./archive/database-runtime.md) and final build used eight teams, one host, a display and 13 boards. Every run completed 208 changes and 273 losing buzzes. Chat runs sent one message per player, 80% team / 20% Everyone. The bots watched both channels. All five final runs completed in one series; an earlier two-process calibration attempt was discarded after a socket reset and repeated with fresh processes.

| Workload | Peak streams | Channel requests | Top-level before | Top-level final | Reduction | Final including nested | One-minute estimate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| R4: 50, no chat | 52 | 0 | 13,145 | 7,301 | 44.5% | 8,884 | 7,600 |
| R5: 50, chat | 102 | 851 | 22,776 | 9,021 | 60.4% | 10,721 | 9,970 |
| R6: 50, chat, two processes | 102 | 851 | 27,770 | 10,432 | 62.4% | 12,132 | 11,272 |
| R7: 50, projected chat | 102 | 851 | 23,230 | 9,297 | 60.0% | 10,997 | 10,272 |
| R8: 100, chat | 202 | 3,202 | 45,367 | 12,737 | 71.9% | 14,637 | 14,520 |

The one minute describes play, not setup: each final game took 64–73 seconds including setup and settling. Without gameplay, a separate 60-second sample with five players measured **0** top-level statements for game streams alone, **12** with member chat, or **24** with a projected display and no member chat. Historical ten-minute samples averaged 0, 72 and 84 per minute respectively. No recovery timer was lengthened.

In R5 the original 200 `INCR` and 200 `EXPIRE` included 50 of each for joins. The remaining **300** chat limiter commands became **50** client `EVAL` requests. Redis still counted 200 increments and 200 expirations, including script internals. Both runs published 309 notifications. This measures client command reduction, not provider charges or fewer Redis instructions.

### Verdict by contract

| Contract | Evidence |
| --- | --- |
| Baseline and read cost | R5 passed the 17,082 ceiling with 9,021. Both final 100-player timed runs used fewer statements than either baseline. |
| Redis | Real fixed-window, lost-expiry, priority and burst checks passed; simulated failure refused chat. Chat limits never decide a buzz. |
| Client cache and controls | Both Chromium journeys passed twice on the production build. The inactive Everyone tab showed Updated without a background Everyone or status read. Switching back showed moderated history. Economy closed the player chat stream, on-demand reopened it, and both independent overrides worked. |
| Permissions and game correctness | Integration tests covered mixed staff/player reads, denied team requests and retries, retained history, role limits, projection, credentials, queue order and scoring. Both final timed runs passed all seven invariants with no unexpected errors. Delivery observations were not exhaustive; see the load report. |
| Planning | The CLI and host form share an offline model. All five one-minute estimates exceeded measured cost by 4–14%; the reserve is not a guarantee. |
| Latency | Final hold p95 buzz 333 and 236 ms; chat delivery 439 and 395 ms. Both met the targets. An intermediate build missed the buzz target under heavy machine contention. Repeat on representative hardware before raising player limits. |

The complete unit/component suite passed 595 tests and the integration suite passed 408. The production bundle passed the development-login exclusion check. Future runs should record their own counts and compare the same workload, not treat these totals as fixed test requirements.
