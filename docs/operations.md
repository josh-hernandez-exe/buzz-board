# Operations runbook

How to run Buzz Board's scheduled jobs and the load runner, and what to do when something is wrong. For deployment itself see the [README](../README.md#deployment).

## Scheduled cleanup

Run `bun run ops:cleanup` on a schedule, hourly is plenty, with the production environment (`DATABASE_URL`, `KV_URL`). It is safe to repeat and safe while games are running.

| It does                                                                             | Why                                                            |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Erases chat text (and its hash) older than 7 days                                   | Retention promise in [Help](../src/help/articles/chat.md)      |
| Deletes expired mutes                                                               | Housekeeping                                                   |
| Strips moderation reasons older than 30 days; keeps the action, target and time     | Retention of staff explanations                                |
| Lists unfinished games idle for 7 days as `staleUnfinishedGames`, **never deletes** | The operator decides whether to contact the host or close them |

Team creation, renames and captain changes count as game activity.

It prints one JSON line and exits non-zero on failure. **Alert on**:

- a non-zero exit, or no successful run for 3 hours;
- `overdueBodies` above 0: chat text that should have gone more than 2 hours ago was still stored when the run started, so earlier runs failed or didn't happen.

If cleanup is late, players still never see expired text: reads hide it after 7 days. Cleanup can't erase backups or screenshots; set backup expiry in your database host's settings, and the Help article says so.

## Rate limits

Join, resume, unknown-code, and link-redemption limits are per client address. They use Redis counters; if Redis is unavailable, those requests are allowed so an outage cannot stop a game.

| Action | Limit |
| --- | --- |
| Join or resume | 300 per minute |
| Unknown game code | 30 per 5 minutes |
| Invitation or recovery link redemption | 30 per 10 minutes |
| Team answer saves | 60 per minute per player |

Chat has separate limits: 5 messages per 10 seconds and 30 per minute per person, plus 50 messages per second per game. Unlike join limits, chat sends fail closed while Redis is unavailable. These limits never apply to buzzing or scoring. In development, KeyDB does not support `EXPIRE ... NX`; the limiter starts expiry on the first increment and repairs any counter that has lost its expiry.

## SQL usage lab

Use this instead of testing against a hosted development or preview URL. Treat hosted development and production as **one shared Prisma Postgres budget**. This is an opt-in local process, not a Next.js setting, an admin endpoint or a scheduled task.

### Measure a change

From the repository root with dependencies installed, Bun, Node, a local Docker socket at `/var/run/docker.sock` and Compose v2:

```bash
# Terminal 1: creates an isolated snapshot of the current source, including uncommitted edits.
bun --no-env-file scripts/sql-usage/run.ts dev

# Terminal 2: after loading the game and opening the desired screens.
bun --no-env-file scripts/sql-usage/run.ts reset
# Perform one action, then allow the streams to settle.
bun --no-env-file scripts/sql-usage/run.ts report
# Example: reset, repeat on the changed code, compare with a previous topLevel of 24.
bun --no-env-file scripts/sql-usage/run.ts reset
# Perform the same action again.
bun --no-env-file scripts/sql-usage/run.ts report --before 24

# Stop the app with Ctrl-C in terminal 1, then remove the lab and its data.
bun --no-env-file scripts/sql-usage/run.ts down
```

1. Go to `http://127.0.0.1:3390/dev-login` in a separate browser profile. Use the seeded host and sample games, not real identities. Do not expose the port through a tunnel. The terminal can show local development logs; share only the aggregate report.
2. **Restart `dev` after edits.** There is no hot reload from the original checkout. Ctrl-C removes the temporary app, but preserves the Docker data for `report`. Run `down` between comparisons if the starting state matters. Restarting applies migrations, adds missing sample games and resets counters, not game progress.
3. Keep the number of viewers, open screens, chat activity and timing identical. Use a fresh equivalent game for a write. Take three samples and compare medians. Also measure an idle interval of equal length to identify background reads. A feature that adds an idle timer can cost more than its button click.
4. `report` prints JSON on stdout. Redirect to a file in the ignored `load-results/` directory to keep a local baseline. Record the commit, workload and elapsed time with it. `sql.topLevel` is client SQL including transaction boundaries; `delta` is current minus `--before`. `nested` includes internal work such as foreign-key checks. Don't add it to the client count. `topQueries` shows opaque local fingerprints, verbs and counts, never SQL parameters or chat. If `evictions` is nonzero, shorten the sample and retry. Redis counts omit `PING`, `INFO` and `CONFIG RESETSTAT`.

`redis` is Redis's **server commandstats**, not a count of client requests. Each chat allowance uses one `EVAL`. Its internal `INCR`, `EXPIRE` and occasional `TTL` calls also appear in commandstats. Don't count both as network requests. Other limits still issue direct commands. Provider billing can include script work or subscriber deliveries, so check the provider's meter separately. The script requires a Redis-compatible endpoint that can evaluate all three existing keys together. Verify that support before rollout; blocked scripting refuses chat, not buzzes.

**Isolation.** The [launcher](../scripts/sql-usage/run.ts) rejects Vercel, CI, production mode and inherited database or Redis targets. Use a clean shell; do not source an environment file. It creates a temporary Next project without the checkout's environment files or build cache and uses an allowlist of child settings. Both Prisma URL variables are pinned to loopback. The lab uses local font substitutes and Webpack. It has no remote switch and is excluded from Vercel uploads.

The [Compose overlay](../scripts/sql-usage/compose.yml) adds `pg_stat_statements` only to a separate `buzz-board-sql-usage` project using the [disposable test services](../docker-compose.test.yml). The lab requires exclusive use of `127.0.0.1:55432` and `127.0.0.1:56379`. **Do not run integration, browser or load tests alongside it**: they can reset or contaminate the database. If ports are occupied, stop your own conflicting services first. `reset` affects only this project's counters. PostgreSQL is observed from a different database so repeated reports do not increase the measured count.

### Plan games per month

`plan` is offline. Supply total messages, not messages per player. A nonzero message count, `--readers` or `--projection` implies chat; `--chat` alone models open chat with no sends. `--teams` is the number of player team channels (0 for Everyone only, at most 8). `--readers` is the number opening chat, from 1 to the player count; omitting it assumes everyone. Use `--used` for operations already consumed across the workspace, including other environments. Prefer `--measured` with a representative **whole-game** top-level count, not a single action or a compressed minute with no idle allowance.

```bash
bun --no-env-file scripts/sql-usage/run.ts plan --players 50 --minutes 60 --messages 50 --used 25000
bun --no-env-file scripts/sql-usage/run.ts plan --players 50 --instances 2 --messages 50 --projection
bun --no-env-file scripts/sql-usage/run.ts plan --players 50 --teams 0 --readers 10 --messages 10
bun --no-env-file scripts/sql-usage/run.ts plan --measured 30000 --used 25000
```

The [Vercel integration](https://vercel.com/marketplace/prisma) links to [Prisma Postgres pricing](https://www.prisma.io/pricing): Free includes 200,000 operations per month and Starter ($10/month) includes 1 million, then $8 per extra million. [Exhausting Free blocks reads and writes](https://www.prisma.io/docs/postgres/faq#what-happens-if-i-exceed-the-included-queries-on-the-free-tier). Check the actual plan, shared consumption and any spend limit before a game. A hard cap can also stop a game in progress.

The calculator reserves 20% of the original allowance: `floor(max(0, 0.8 * allowance - used) / statementsPerGame)`. The following estimates assume no prior usage, one server process, one host, an open display, eight teams, 13 boards, 208 changes, 273 losing buzzes and 60 minutes. These are **planning examples, not guaranteed capacity**. Local `pg` does not reproduce hosted pooling or Accelerate; failed statements may be missing, and development rendering, retries, other traffic and serverless instance counts can differ.

| Players | Chat | Estimated top-level SQL | Free example (200k) | Starter example (1M) |
| ---: | --- | ---: | ---: | ---: |
| 10 | Off | 6,800 | 23 | 117 |
| 10 | 10 messages | 8,038 | 19 | 99 |
| 50 | Off | 7,600 | 21 | 105 |
| 50 | 10 Everyone messages, 10 readers, team chat off | 8,858 | 18 | 90 |
| 50 | 50 messages | 10,678 | 14 | 74 |
| 50 | 50 messages, projected | 12,396 | 12 | 64 |
| 100 | Off | 8,600 | 18 | 93 |
| 100 | 100 messages | 15,228 | 10 | 52 |

The [model](../src/utils/gameUsage.ts) uses the [refactor measurements](./live-usage-spec.md#fixed-games), not the [earlier static assumptions](./archive/database-usage.md). It estimates the same amount of play over a longer period, not 60 copies of the compressed game.

- R4 measured 7,534 before the final buzzer batching change and 7,301 afterwards. Budget 7,600, plus or minus 20 per player relative to 50 for joining and opening the game stream. This is an approximation, not a separate measurement at each roster size. A second process adds four reads per change and join plus another chat summary feed if open.
- Budget 8 statements per reader opening team chat or 6 for Everyone only. Each process with readers adds a summary per change and send plus 12 per minute. Add 16 per send and 5 per group of up to five readers in its audience, rounding groups up. Assume 20% Everyone and 80% evenly split across teams, or 100% Everyone with no team channels. The final runs saw 851 and 3,202 channel requests but only 177 and 553 message-window queries. Grouping depends on timing, identical cursors and routing. Staggered readers can each require their own query group.
- One projected display adds one privacy read per change and join, two reads per Everyone send and 24 per minute. The 12 and 24 idle rates were checked separately over one minute each. They assume first-buzz mode, not queue mode.
- At one minute the model returns 9,970 and 14,520 for R5 and R8, versus 9,021 and 12,737 measured. These are calibration checks, not independent validation. Estimates for fewer readers, smaller games and longer durations are extrapolations. Reconnects, browser refocus, staff panels, uneven teams, other modes and more than two server processes need separate measurement. Use the lab to recalibrate after changing read paths.

### Choosing a usage profile

On the desk, open **Chat → Estimate usage**. The [calculator](../src/utils/gameUsage.ts) is the only code shared with the lab. It uses the selected settings, one process and zero prior usage. The host sees neither billing credentials nor other games' consumption.

- **Buzzer only:** Apply Economy, then leave the host Chat tab. A host who keeps the panel open still has a chat subscription.
- **Announcements:** re-enable chat after Economy. Leave projection off and set Everyone to staff-only. Leave `--teams 0` in the model and estimate actual readers. Slow mode and staff-only reduce sends, not open-stream costs.
- **Active chat:** re-enable team channels when appropriate. Replacing team messages with the same number of Everyone messages can increase reads. Re-enable automatic desktop chat only when the side panel is useful.

The preset does not erase history or change the buzzer, and never runs automatically. See the [specification and measurements](./live-usage-spec.md) before making further changes.

## Load runner

[scripts/load/run.ts](../scripts/load/run.ts) drives real bots against the app's real HTTP/tRPC/SSE endpoints. Each bot joins with its own token and holds the same two streams as a player page (game state and chat). It chats through the real invalidation-plus-fetch path and buzzes when the buzzer opens. Four more clients act as owner (coordinator), co-host, moderator and audience display.

It is the only load suite; it replaced the old k6 HTTP script. Players' own edits (changing their name, team or team name) aren't part of its workload. Integration tests cover them.

### Profiles

| Profile               | Clients                     | Shape                                    | Use                                  |
| --------------------- | --------------------------- | ---------------------------------------- | ------------------------------------ |
| `smoke-10`            | 10 bots + 4                 | 15 s ramp, 90 s hold, 15 s ramp-down     | After small changes                  |
| `mixed-100`           | 100 bots + 4                | 2 min ramp, 10 min hold, 2 min ramp-down | After material shared-core changes   |
| `soak-100`            | 100 bots + 4                | 5 min ramp, 60 min hold, 5 min ramp-down | Before a release or a long game      |
| `capacity-1000-local` | 100 → 250 → 500 → 1,000 + 4 | Stepped, 29 minutes                      | Optional research, **not** a promise |
| `scale-10` / `scale-100` / `scale-1000` | 10 / 100 / 1,000 + 4 | Same workload and short shape at each size | Scaling comparison ([load scaling](./load-scaling.md)) |

Options:
- `--instances N`: start N server processes.
- `--server-cpus 0`: pin the server to given CPUs.
- `--chat-every S`: seconds between a bot's messages; 0 turns chat off.
- `--server-profile DIR`: write a V8 CPU profile of the server.

Each report records:
- resource use per part (server, its main thread, PostgreSQL, Redis, the runner) and machine-wide;
- an independent latency probe;
- steady-state latencies;
- costs per request and per update;
- traffic per API path.

Compare reports with `bun scripts/load/compare.ts <reports>`.

Default workload: 6 teams. Each bot sends one 128-byte message about every 30 seconds (seeded jitter), 80% to its team and 20% to everyone. Every 10 seconds the coordinator resets and opens the buzzer for 3 seconds; every bot tries to buzz, and the winner's team gets 1 point. During the hold, probes run once each:

| Probe              | Checks                                                                          |
| ------------------ | ------------------------------------------------------------------------------- |
| Mute               | A muted bot's message is refused, but its buzz is still processed. Then unmute. |
| Rename + lock      | Rename a bot and lock its name, then unlock.                                    |
| Remove message     | The moderator removes a recent message.                                         |
| Move               | A bot moves team; time until its chat pulse lists the new team channel.         |
| Reconnect          | A bot drops both streams and reopens them; time until current state arrives.    |
| Role change        | The co-host becomes a moderator and back, with desks connected.                 |
| Privacy (each bot) | Fetching another team's channel must be refused.                                |

### Running it

Everything is local: a production build of the app, and the disposable PostgreSQL and Redis from `bun run test:services:up`.

```bash
bun run test:services:up
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/buzz_board_test
export KV_URL=redis://127.0.0.1:56379/0 SKIP_ENV_VALIDATION=1
bunx prisma migrate deploy
bun run build

bun run load -- --profile smoke-10 --dry-run        # plan, estimates and ceilings only
bun run load -- --profile mixed-100 --start-server  # starts `next start` on :3300
```

`--buzzer-mode queue` runs the same workload with queued buzzing. Every round, the coordinator marks the first team in line wrong and the next one right, and the `oneWinnerPerWindow` invariant becomes "the line kept its rules": one team answering, unique places, and one place per team.

Options: `--target` (default `http://localhost:3300`; use it without `--start-server` for a server you started), `--seed`, `--hold-scale 0.1` for a shorter trial (recorded in the report), `--keep` to leave the run's game in the database, and `--out` (default `load-results/`, which git ignores).

### Interlocks

- **Local by default.** The target must be a bare origin. Only `localhost`, `127.x.x.x` and `[::1]` run without flags; look-alike hosts, credentials in the URL and paths are refused.
- **Remote targets are refused unless all of these are given:** `--allow-remote`, `--acknowledge-costs`, the exact origin in `LOAD_TARGET_ALLOWLIST`, and `--operator-approval "<who approved, where recorded>"`. The deployment operator must approve, because the bill is theirs; a game owner can't. Even then, this repository doesn't execute remote runs: they would also need pre-created synthetic credentials, provider cost alerts and an operator-run cleanup. Never point it at a live event.
- **Dry run first.** Every run prints the plan, the estimated requests, messages, deliveries and bytes, and the **ceilings** before any traffic.
- **Ceilings stop the run** and are never raised automatically: time, requests, accepted messages, bytes, clients, and unexpected errors (count and rate over 5%). Ctrl-C stops it too.
- **Cleanup touches only this run:** the runner refuses a database that isn't a local test database, and deletes only the game and the three staff users it created.

### Reading the report

The runner prints a summary and writes `load-results/<profile>-<runId>.json` with the SHA, runtime, hardware, plan, counts, latency, targets, invariants, the first 20 unexpected errors, and 5-second samples. Samples include bots, open streams, requests, PostgreSQL connections and lock waits, server CPU and memory (with `--start-server`) and runner memory. It contains no tokens or real names.

**Invariants** must all be true; the runner exits 1 otherwise. A failure means a correctness bug: stop and investigate.

| Invariant                | Meaning                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `acceptedMessagesStored` | Every acknowledged message is in the database, exactly once.               |
| `noUnexpectedMessages`   | Nothing else was stored.                                                   |
| `oneWinnerPerWindow`     | At most one bot won each buzzer window.                                    |
| `winsMatchClaims`        | Bots that were told they won equal the durable claims.                     |
| `scoresReconcile`        | Final scores from the public API equal the points the coordinator applied. |
| `noPrivateLeaks`         | No bot could read another team's channel.                                  |
| `mutedCanStillBuzz`      | The muted bot was refused in chat and processed by the buzzer.             |

**Targets** are calibration thresholds rather than pass/fail gates: buzz and send acknowledgment p95 under 500 ms, chat visible delivery p95 under 1 s and p99 under 2 s, unexpected failures under 0.1%, and a reconnect getting current state within 5 s. Visible delivery is timed from the sender's send to the moment another bot's fetch returns the message, on the runner's monotonic clock. Only recipients who were in the channel when it was sent count. If targets aren't met on adequate hardware, report the shortfall; never relax permissions or correctness to meet them.

**Expected, not errors:** `notListening` buzzes (someone else won first), `teammateHeld` (a teammate already holds it), one refused send from the muted bot, and `TOO_MANY_REQUESTS` if a bot exceeds the chat limits.

**Generator limits:** one Bun process drives every bot on the same machine as the server, so at high counts the runner itself may be the bottleneck. Check `runnerRssMb` and the host's CPU before blaming the app.

## Backups and restore

Redis holds only rate-limit counters and change notifications, so it needs no backup: after a Redis restart, streams resync from PostgreSQL. PostgreSQL holds everything else.

**Backups:** turn on your PostgreSQL host's automated backups (most offer daily snapshots and point-in-time restore). Note how long they're kept: deleted chat stays in backups until they expire, and the privacy notice says so.

### What a backup-restore rehearsal is

A backup you've never restored is a hope, not a backup. A **rehearsal** is a practice run of the real thing, done ahead of time while nothing is wrong:

1. Restore your latest backup into a **new, separate** database. Never restore over the live one.
2. Check the restored copy matches: every table, and a game you know (its scores, players and chat).
3. Write down how long it took, who did it, and anything confusing, so a real restore at a stressful moment is a routine.
4. Delete the restored copy.

"Recorded" means step 3 is written somewhere you can find it, for example a dated line in your release notes.

### Rehearsing with a hosted database

1. Pause anything writing to the database, or note the time, because later writes show up as differences.
2. Use your host's restore feature to create a **new** database from the latest backup.
3. Compare: `SOURCE_DATABASE_URL="$DATABASE_URL" RESTORED_DATABASE_URL="$RESTORED_DATABASE_URL" bun run ops:verify-restore`. The URLs are read from the environment so they never appear in the echoed command or process listings, and the report names each database by host and name only. It reads both databases (never writes), compares every table's row count and a fingerprint of all its contents, and exits 1 with the tables that differ. The fingerprint pins collation, time zone and output settings, so a restore onto a server with a different locale or defaults still matches.
4. Optionally point a local copy of the app at the restored database and open a known game.
5. Delete the restored database, and record the result and the time taken.

### Rehearsing locally

`bun run ops:backup-rehearsal` runs the whole drill against the disposable test database, refusing any other:

1. It plays a marker game through the app's own services (3 players, scores 30/25/8, a chat message).
2. It backs up with `pg_dump` and restores into a new database with `pg_restore`.
3. It runs the same table comparison, re-reads the marker game from the restored copy, and prints timings.
4. It deletes the copy and the dump (`--keep` leaves them for inspection).

Without local PostgreSQL tools, add `--docker-container buzz-board-test-buzz-board-test-db-1` to use the ones in the test container. The report goes to the git-ignored `backups/` folder.

**Recorded local rehearsal (21 Oct 2026):** passed. The whole database (18 tables) matched after restore, and the marker game's scores, players and chat came back. Backup took 0.26 s and restore 0.26 s for a 56 KB test database. A deliberately altered score in the restored copy was reported as `ScoreEffect: same row count, different contents`. A rehearsal with the production host's own backups has not been recorded here; the [migration plan](./vercel-migration-plan.md) makes one a release gate.
