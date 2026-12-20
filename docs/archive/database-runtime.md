```text
RUNTIME RESULTS
environment: commit=db77e2a758b599de6a3029546d222307533327d1, bun=1.4.3, prisma=7.10.1, adapter=7.10.1, previewFeatures=none, cpu=4 logical, ram=15.62 GiB, os=Debian 12 Linux x86_64
client_mode: adapter-pg
Node 22.16.0; Docker 29.9.1-1; Compose 2.40.3; PostgreSQL 16.15; Redis 7.4.11.
Baseline: detached checkout of the event-displays feature branch at the commit above.
Only the disposable test services at 127.0.0.1:55432 and 127.0.0.1:56379 were used.
Production build, local font stand-ins, synthetic data, direct pg driver, not Accelerate.

A. PER-ACTION (median of 3; range)
id | action | streams_open | statements | redis_commands(by type)
A1 | self info | 0 | 5 [5-5] / 5 | ping=3 [3-3]
A2 | first game stream | 0->1 | 28 [28-28] / 28 | subscribe=1 [1-1] client.setname=1 [0-1] client.setinfo=2 [0-2] ping=3 [2-3]
A3 | second game stream | 1->2 | 3 [3-3] / 3 | ping=2 [2-3]
A4.0 | join | 0 | 22 [22-22] / 19 | publish=1 [1-1] incr=1 [1-1] expire=1 [1-1] ping=2 [2-3]
A4.10 | join | 10 | 27 [27-27] / 25 | publish=1 [1-1] incr=1 [1-1] expire=1 [1-1] ping=2 [2-3]
A4.40 | join | 40 | 27 [27-27] / 25 | publish=1 [1-1] incr=1 [1-1] expire=1 [1-1] ping=3 [2-3]
A5.0 | start board | 0 | 16 [16-16] / 14 | publish=1 [1-1] ping=3 [3-3]
A5.10 | start board | 10 | 29 [29-29] / 27 | publish=1 [1-1] ping=2 [2-2]
A5.40 | start board | 40 | 29 [29-29] / 27 | publish=1 [1-1] ping=3 [2-3]
A6.0 | correct answer | 0 | 35 [35-35] / 24 | publish=1 [1-1] ping=3 [3-3]
A6.10 | correct answer | 10 | 48 [48-48] / 37 | publish=1 [1-1] ping=3 [2-3]
A6.40 | correct answer | 40 | 48 [48-48] / 37 | publish=1 [1-1] ping=2 [2-3]
A7 | open race | 0 | 22 [22-22] / 21 | publish=1 [1-1] ping=2 [2-3]
A8W | winning buzz | 0 | 20 [20-20] / 19 | publish=1 [1-1] ping=3 [2-3]
A8L | losing buzz | 0 | 6 [6-6] / 6 | ping=2 [2-3]
A9 | queue buzz | 0 | 25 [25-25] / 23 | publish=1 [1-1] ping=2 [2-3]
A10 | add score | 0 | 24 [24-24] / 17 | publish=1 [1-1] ping=3 [2-3]
A11.0 | Everyone message | 0 | 21 [21-21] / 17 | publish=1 [1-1] incr=3 [3-3] expire=3 [3-3] ping=3 [2-3]
A11.10 | Everyone message | 10 | 109 [109-109] / 107 | publish=1 [1-1] incr=3 [3-3] expire=2 [2-2] ping=2 [2-3]
A11.40 | Everyone message | 40 | 349 [349-349] / 347 | publish=1 [1-1] incr=3 [3-3] expire=2 [2-2] ping=2 [2-3]
A12 | refocus: self + team | 0 | 10 [10-10] / 10 | ping=2 [2-3]
A13 | host view | 0 | 6 [6-6] / 6 | ping=3 [2-3]
A14 | reopen second stream | 2 | 3 [3-3] / 3 | ping=2 [2-3]
A15p | private state | 0 | 12 [12-12] / 12 | ping=2 [2-3]
A15u | public state | 0 | 6 [6-6] / 6 | ping=3 [2-3]
A15c | chat summary | 0 | 6 [6-6] / 6 | ping=3 [3-3]

Read SQL as all calls [min-max] / top-level calls. The second number was checked
in replicates 2 and 3. Each window: reset counters, wait 2 s, act once, wait 3 s.
One server, eight teams, 13 synthetic Ranked Answers boards, captain-only off.
Round robin for A5/A6; buzz race for A7-A9. A4 is join only, not page load.
At zero open streams two players were already registered. As teams fill, captain
assignment work changes; the A4 difference is not a pure cost of delivery.
A11 counts chat streams only, including channel refetches and any timer tick.
A12 uses two HTTP requests. A15 calls the read functions directly, without auth.
Absent Redis commands (including TTL) had zero calls. PING includes the Compose
health check. One CONFIG RESETSTAT per window is instrumentation, not app traffic.

B. STATEMENT LISTS (cut to 120 chars)
A2:
1. SELECT "public"."Game"."id", "public"."Game"."name", "public"."Game"."code", "public"."Game"."isBuzzerListening", "publi
2. SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."index", "public"."GameUser"."gameId",
3. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."name", "public"."Game"."format"::text, "pu
4. SELECT "public"."GameTeam"."id", "public"."GameTeam"."name", "public"."GameTeam"."index", "public"."GameTeam"."buzzerSta
5. SELECT "public"."GameMode"."id", "public"."GameMode"."kind", "public"."GameMode"."status", "public"."GameMode"."content"
6. SELECT "public"."GameUser"."id", "public"."GameUser"."gameTeamId" FROM "public"."GameUser" WHERE ("public"."GameUser"."r
7. SELECT "public"."Scoreboard"."id", "public"."Scoreboard"."currentStateId", "public"."Scoreboard"."gameId" FROM "public".
8. SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."index", "public"."GameUser"."gameTeamI
9. SELECT "public"."ScoreboardState"."id", "public"."ScoreboardState"."state" FROM "public"."ScoreboardState" WHERE "public
10. SELECT "public"."User"."id", "public"."User"."image" FROM "public"."User" WHERE "public"."User"."id" IN ($1,$2) OFFSET $
11. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."buzzerMode"::text FROM "public"."Game" WHE
12. SELECT "public"."BuzzClaim"."id", "public"."BuzzClaim"."gameId", "public"."BuzzClaim"."window", "public"."BuzzClaim"."ga
13. SELECT "public"."GameTeam"."id" FROM "public"."GameTeam" WHERE ("public"."GameTeam"."gameId" = $1 AND "public"."GameTeam
14. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."buzzerMode"::text FROM "public"."Game" WHE
15. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."name", "public"."Game"."format"::text, "pu
16. SELECT "public"."GameUser"."id", "public"."GameUser"."removedAt", "public"."GameUser"."tokenHash" FROM "public"."GameUse
17. SELECT "public"."GameTeam"."id", "public"."GameTeam"."name", "public"."GameTeam"."index", "public"."GameTeam"."buzzerSta
18. SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."index", "public"."GameUser"."gameTeamI
19. SELECT "public"."GameMode"."id", "public"."GameMode"."kind", "public"."GameMode"."status", "public"."GameMode"."content"
20. SELECT "public"."GameUser"."id", "public"."GameUser"."gameTeamId" FROM "public"."GameUser" WHERE ("public"."GameUser"."r
21. SELECT "public"."User"."id", "public"."User"."image" FROM "public"."User" WHERE "public"."User"."id" IN ($1,$2) OFFSET $
22. SELECT "public"."Scoreboard"."id", "public"."Scoreboard"."currentStateId", "public"."Scoreboard"."gameId" FROM "public".
23. SELECT "public"."ScoreboardState"."id", "public"."ScoreboardState"."state" FROM "public"."ScoreboardState" WHERE "public
24. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."buzzerMode"::text FROM "public"."Game" WHE
25. SELECT "public"."BuzzClaim"."id", "public"."BuzzClaim"."gameId", "public"."BuzzClaim"."window", "public"."BuzzClaim"."ga
26. SELECT "public"."GameTeam"."id" FROM "public"."GameTeam" WHERE ("public"."GameTeam"."gameId" = $1 AND "public"."GameTeam
27. SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."buzzerMode"::text FROM "public"."Game" WHE
28. SELECT "public"."GameUser"."id", "public"."GameUser"."removedAt", "public"."GameUser"."tokenHash" FROM "public"."GameUse
A5:
1. SELECT "public"."Session"."id", "public"."Session"."sessionToken", "public"."Session"."userId", "public"."Session"."expi
2. SELECT "public"."User"."id", "public"."User"."name", "public"."User"."email", "public"."User"."emailVerified", "public".
3. SELECT "public"."Game"."id", "public"."Game"."name", "public"."Game"."code", "public"."Game"."isBuzzerListening", "publi
4. SELECT "public"."GameAdmin"."id", "public"."GameAdmin"."userId", "public"."GameAdmin"."gameId", "public"."GameAdmin"."ro
5. BEGIN
6. SELECT set_config(?, $1, true)
7. SELECT id FROM "Game" WHERE id = $1 FOR NO KEY UPDATE
8. SELECT "public"."GameOperation"."id", "public"."GameOperation"."gameId", "public"."GameOperation"."requestId", "public".
9. SELECT "public"."GameMode"."id", "public"."GameMode"."gameId", "public"."GameMode"."kind", "public"."GameMode"."status",
10. SELECT "public"."GameTeam"."id", "public"."GameTeam"."name", COALESCE("aggr_selection_0_GameUser"."_aggr_count_gameUsers
11. SELECT "public"."GameTeam"."id" FROM "public"."GameTeam" WHERE "public"."GameTeam"."gameId" = $1 OFFSET $2
12. UPDATE "public"."GameMode" SET "state" = $1, "history" = $2, "step" = ("public"."GameMode"."step" + $3), "updatedAt" = $
13. INSERT INTO "public"."GameOperation" ("id","gameId","requestId","action","actorUserId","payloadHash","result","createdAt
14. COMMIT

One ordered server log per action, not a ranking by frequency. A5 had no open
streams. Parameters were suppressed and string literals replaced with ?.
Only SQL identifiers are shown, not column values. Logging was turned back off.

C. WHOLE-GAME RUNS
id | players | teams | instances | boards | game_changes | chat_msgs | reconnects | minutes | statements | statements_per_change | statements_per_player_minute | redis_commands
R1 | 10 | 6 | 1 | 0 | 64 | 35 | 1 | 2.160 | 8810 | 137.66 | 407.84 | 330 (publish=104 subscribe=3 unsubscribe=3 incr=118 expire=93 client.setname=3 client.setinfo=6 ping=63)
R2 | 10 | 6 | 1 | 0 | 64 | 0 | 1 | 2.143 | 6411 | 100.17 | 299.19 | 112 (publish=68 subscribe=3 unsubscribe=3 incr=13 expire=13 client.setname=3 client.setinfo=8 quit=1 ping=64)
R3 | 50 | 8 | 1 | 13 | 208 | 0 | 0 | 1.076 | 13163 | 63.28 | 244.73 | 367 (publish=259 subscribe=1 incr=50 expire=48 client.setname=3 client.setinfo=6 ping=32)
R4 | 50 | 8 | 1 | 13 | 208 | 0 | 0 | 1.054 | 14728 | 70.81 | 279.36 | 361 (publish=259 subscribe=2 incr=50 expire=50 ping=31)
R5 | 50 | 8 | 1 | 13 | 208 | 50 | 0 | 1.150 | 24476 | 117.67 | 425.67 | 721 (publish=309 subscribe=3 incr=200 expire=200 client.setname=3 client.setinfo=6 ping=34)
R6 | 50 | 8 | 2 | 13 | 208 | 50 | 0 | 1.167 | 29470 | 141.68 | 505.10 | 723 (publish=309 subscribe=5 incr=200 expire=200 client.setname=3 client.setinfo=6 ping=34)
R7 | 50 | 8 | 1 | 13 | 208 | 50 | 0 | 1.167 | 24930 | 119.86 | 427.21 | 731 (publish=319 subscribe=3 incr=200 expire=200 client.setname=3 client.setinfo=6 ping=35)
R8 | 100 | 8 | 1 | 13 | 208 | 100 | 0 | 1.335 | 47267 | 227.25 | 353.96 | 1132 (publish=409 subscribe=3 incr=400 expire=311 client.setname=3 client.setinfo=6 ping=39)

Peak open streams R1-R8: 27, 27, 51, 52, 102, 102, 102, 202.
Top-level SQL R1/R2: not measured: initial helper recorded only combined calls.
Top-level SQL R3-R8: 11580, 13145, 22776, 27770, 23230, 45367.
Redis totals exclude PING and CONFIG RESETSTAT. Raw totals including those:
394, 177, 400, 393, 756, 758, 767, 1172. Connection setup varies with reuse.
Top 30 per run: R5 in H; the other runs and the join repeat in database-fingerprints.txt.

R1/R2: stock smoke-10, no hold scaling. Both include startup, seeding, staff,
display, probes, teardown and one deliberate two-stream reconnect; no automatic
reopens. Both passed all runner invariants. R2 used --chat-every 0, which stops
scheduled sends, not chat streams or the muted-send probe. Changes count 13 each
of resets, starts, pauses and wins plus 12 scores. These are control actions,
not necessarily distinct state transitions. No Ranked Answers boards.

R3-R8: local HTTP and SSE bots, one host, time from synthetic setup through
settled play, excluding shutdown. Each board: start, open, three winning buzzes,
eight correct answers, two misses reopening the floor, close. Seven rejected
attempts after each win (273 total) are included in SQL, not in the 208 changes.
The game uses streak possession. Host judgments use the live buzzer window.
No host-panel polling or artificial reconnects. Joins and mode setup are in
total SQL, not the play denominator. Rates use wall time and nominal players,
not integrated connected time. A single run per variant, not a latency study.

R3: no chat or display. R4: add display. R5: also open every player's chat and
send 40 team and 10 Everyone messages. R6: R5 with players split across two
processes, one host and display. R7: R5 with projection and notice acknowledged.
R8: R5 with 100 players and 80 team / 20 Everyone messages. One send per bot
spread over 60 s; play took about 60 s (65 s in R8), not an hour. Channel
fetches R5-R8: 851, 851, 851, 3202. Do not extrapolate an hour by multiplying
the game total by 60: that would also repeat setup and all 13 boards 60 times.

D. SCALING
players | statements_per_action (1 instance) | statements_per_action (2 instances)
5   | 48.85 | 61.50
10  | 48.85 | 61.50
25  | 48.85 | 61.50
50  | 48.85 | 61.50
100 | 48.85 | 61.50
fit: a=48.85, b=0.00 (one); a=61.50, b=0.00 (two)   extra_per_instance_a=12.65
Least squares on five sizes per topology. After setup: seven opens, seven wins,
six scored judgments, chat closed, host and public display on the first process.
Each window: 20 publishes, 977 / 1230 calls, 891 / 1144 top-level (44.55 / 57.20
per action). Player access SQL ran 20 / 40 times, consistent with batching.
This is a statement-count result, not constant CPU, bytes or latency per player.

E. IDLE AND RECONNECT
idle_chat_on_per_minute=72  idle_chat_off_per_minute=0  idle_projection_per_minute=84
reconnect_statements_each=28  what_they_are=2 context + 2 x (12 private + 1 access)
Ten minutes each, one host and five players with game streams. Add five chat
streams for chat on, or one projected display without chat streams for projection.
720 / 0 / 840 calls, only health traffic in Redis (291 / 293 / 293 PINGs).
Twenty last-listener disconnects and reopens: 560 calls, 20 unsubscribes and
20 subscribes. The first subscription refreshes after Redis confirms it, in
addition to the initial read. A14 left a second listener connected: just 3 calls.

F. PRISMA RELATION LOADING
before: A15 private=12, public=6, chat=6   A5=16/29/29   R5=24476
after relationJoins: A15 private=5, public=2, chat=1   A5=15/21/21   R5=17120
tests_pass: yes (68 tests: liveState, chatLive, chatProjection, rankedAnswers, rankedBuzzer)   reverted_clean: yes
Baseline nested selections produced separate statements, sometimes several
against one table. On the unpushed measure/relation-joins branch, regenerated
Prisma types exposed relationLoadStrategy on the root Game.findUnique arguments.
Selected join explicitly on all three reads. The preview can also change other
relation reads. Both builds passed. A5 order: 0/10/40; all repeats agreed.
R5 top-level: 22776 -> 15420 (-32.3%); all calls down 7356 (-30.1%).
Repeat: same 208 changes, 50 sends, 102 streams, 851 channel fetches, 68.0 s.
Redis: 672 excluding 33 PINGs and the reset (309 publish, 3 subscribe, 200 incr,
160 expire). This tests statement count, not end-to-end performance or hosted
billing. The isolated checkout was restored, client regenerated and branch deleted.

G. TRANSACTION OVERHEAD
A5: begin=1, commit=1, set_config=1, lock=1, other=10
A10: begin=1, commit=1, set_config=1, lock=1, other=13
set_config_after_commit: no
Top-level only. The app sets a transaction-local lock timeout after BEGIN,
before FOR NO KEY UPDATE. No trailing reset after COMMIT or in a separate forced
rollback control (BEGIN, set_config, lock, ROLLBACK). A8L itself did not roll back.
The extra 2 / 7 calls in A5 / A10 are nested foreign-key checks, not client SQL.

H. SHARE OF R5 BY CATEGORY
access_check=3.18%, request_context=13.74%, state_read=18.11%, chat_read=30.50%, chat_write=0.45%, tx_overhead=11.66%, mutation=7.31%, timer_or_idle=0.00%, other=15.04%
top_30_fingerprints: (calls, tag, query up to 120 chars)
1535 | request_context | SELECT "public"."Game"."id", "public"."Game"."name", "public"."Game"."code", "public"."Game"."isBuzzerListening", "publi
1313 | request_context | SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."index", "public"."GameUser"."gameId",
910 | chat_read | SELECT "public"."ChatChannel"."id", "public"."ChatChannel"."gameId", "public"."ChatChannel"."key", "public"."ChatChannel
901 | chat_read | SELECT "public"."Game"."id", "public"."Game"."format"::text, "public"."Game"."createdById" FROM "public"."Game" WHERE ("
901 | chat_read | SELECT "public"."GameAdmin"."id", "public"."GameAdmin"."userId", "public"."GameAdmin"."role"::text, "public"."GameAdmin"
851 | chat_read | SELECT "public"."ChatMessage"."id", "public"."ChatMessage"."gameId", "public"."ChatMessage"."channelId", "public"."ChatM
832 | state_read | SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."buzzerMode"::text FROM "public"."Game" WHE
801 | chat_read | SELECT "public"."GameTeam"."id", "public"."GameTeam"."name" FROM "public"."GameTeam" WHERE "public"."GameTeam"."id" IN (
801 | chat_read | SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."removedAt", "public"."GameUser"."gameT
732 | tx_overhead | SELECT $2 FROM ONLY "public"."Game" x WHERE "id" OPERATOR(pg_catalog.=) $1 FOR KEY SHARE OF x
520 | state_read | SELECT "public"."GameMode"."id", "public"."GameMode"."kind", "public"."GameMode"."status", "public"."GameMode"."content"
520 | state_read | SELECT "public"."Scoreboard"."id", "public"."Scoreboard"."currentStateId", "public"."Scoreboard"."gameId" FROM "public".
520 | state_read | SELECT "public"."ScoreboardState"."id", "public"."ScoreboardState"."state" FROM "public"."ScoreboardState" WHERE "public
434 | tx_overhead | SELECT $2 FROM ONLY "public"."User" x WHERE "id" OPERATOR(pg_catalog.=) $1 FOR KEY SHARE OF x
351 | other | SELECT "public"."GameUser"."id", "public"."GameUser"."gameTeamId", "public"."GameUser"."gameId" FROM "public"."GameUser"
312 | tx_overhead | BEGIN
312 | tx_overhead | COMMIT
312 | other | SELECT "public"."BuzzClaim"."id", "public"."BuzzClaim"."gameId", "public"."BuzzClaim"."window", "public"."BuzzClaim"."ga
312 | other | SELECT "public"."BuzzClaim"."id", "public"."BuzzClaim"."gameId", "public"."BuzzClaim"."window", "public"."BuzzClaim"."ga
312 | other | SELECT "public"."Game"."id", "public"."Game"."status"::text, "public"."Game"."isBuzzerListening", "public"."Game"."buzze
312 | other | SELECT "public"."GameTeam"."id", "public"."GameTeam"."buzzerState"::text FROM "public"."GameTeam" WHERE "public"."GameTe
301 | chat_read | SELECT "public"."GameTeam"."id", "public"."GameTeam"."name" FROM "public"."GameTeam" WHERE ("public"."GameTeam"."id" = $
275 | chat_read | SELECT "public"."ChatChannel"."id", "public"."ChatChannel"."key", "public"."ChatChannel"."revision", "public"."ChatChann
275 | chat_read | SELECT "public"."ChatMute"."id", "public"."ChatMute"."actorKey", "public"."ChatMute"."until", "public"."ChatMute"."gameI
275 | chat_read | SELECT "public"."Game"."id", "public"."Game"."format"::text, "public"."Game"."status"::text, "public"."Game"."chatEnable
275 | chat_read | SELECT "public"."GameAdmin"."id", "public"."GameAdmin"."userId", "public"."GameAdmin"."role"::text, "public"."GameAdmin"
275 | chat_read | SELECT "public"."GameTeam"."id", "public"."GameTeam"."name", "public"."GameTeam"."gameId" FROM "public"."GameTeam" WHERE
275 | chat_read | SELECT "public"."GameUser"."id", "public"."GameUser"."name", "public"."GameUser"."gameTeamId", "public"."GameUser"."game
260 | mutation | INSERT INTO "public"."GameOperation" ("id","gameId","requestId","action","actorUserId","payloadHash","result","createdAt
260 | state_read | SELECT "public"."Game"."id", "public"."Game"."buzzerWindow", "public"."Game"."name", "public"."Game"."format"::text, "pu

Top 30 only, as shares of all 24476 calls (16265 covered):
access_check=0.00%, request_context=11.64%, state_read=10.84%, chat_read=29.07%, chat_write=0.00%, tx_overhead=7.31%, mutation=1.06%, timer_or_idle=0.00%, other=6.53%
Approximate split in calls: access checks=779, state reads=4433, chat ticks~83, chat handling~7492, non-chat mutations=1790, rest=9899.
Tags are inferred from SQL shapes, not application spans. Shared SQL can have
more than one caller. Staff role rechecks count as access; chat membership
reads count as chat. Lock overhead includes internal key-share checks. Reads
used for buzz decisions that cannot be separated from other lookups may be
under other. Distinct queries can have the same first 120 characters.
Timers have no unique fingerprint. The split attributes 72 calls/minute over
the full R5 window to chat ticks, not an additional 83 statements. Chat handling
is remaining chat reads and writes, including initial views and game-triggered
summaries. Exact message-only attribution: not measured: identical summary SQL
and coalescing. The R5 minus R4 difference was 9748 calls including context,
timers and transaction costs; it is not the cost of 50 inserts alone.

I. OBSERVATIONS
- The SQL counter used pg_stat_statements.track=all, utility tracking on,
  max=10000, excluding pg_stat_ queries. Ten SELECT 1 calls counted as ten.
  The transaction-counter delta was 13 including observer work, not ten clean
  transactions. Transaction counters are not statement counters. Nested
  operations inflate the all-calls metric; failed SQL can be absent. Neither
  counter verifies a hosted quota. No hosted services or real data were used.
- More than 25% above the static hypotheses: A1 was 5 vs 3, the first stream
  28 vs 13-15, and a last-listener reconnect 28 vs 3. A11 at 10 / 40 readers
  was 109 / 349 vs roughly 67 / 217. The 30 extra readers added 240 calls.
  A6 and A10 look high at 35 vs 25 and 24 vs 17, but top-level SQL was 24 and
  17. A12 was 10 vs 6-8 (25% above the upper bound). The idle estimates held.
- The clearest departure from the model was flat SQL per change in D despite
  checking each viewer. Do not assume a per-viewer authorization cache saves
  one SQL statement per viewer. Avoid weakening revocation based on that model.
- Relative to R5, the second process added 4994 calls, projection added 454,
  and doubling players AND messages added 22791. These are observed differences,
  not isolated causal estimates. The static middle case used two instances,
  three staff, fewer open chats, 100 messages, reconnects and an hour of timers.
  Its 57455 estimate cannot be validated or rejected by the shorter R5 run.
- Driver issues, not confirmed product bugs: corrected a helper scope error;
  discarded a stalled trial and a stale-floor conflict, then waited for host
  stream updates for the paired R5 runs and other chat games. The projection
  guard refused an unwarned send; the completed run supplied the notice flag.
  No application fixes. Local diagnostic scripts and raw logs are not published.
```
