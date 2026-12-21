<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/brand/logo-dark.svg">
    <img alt="Buzz Board logo: a hexagon around a red buzzer" src="./public/brand/logo-light.svg" width="128" height="128">
  </picture>
</p>

# Buzz Board

## Summary

Buzz Board is a game management platform built on the T3 Stack, designed to facilitate interactive team-based games. The platform allows authenticated users to create and manage games, while game participants can join games and use buzzers to interact. The project leverages modern web technologies to provide a seamless and scalable experience.

### About the T3 Stack
The [T3 Stack](https://create.t3.gg/) is a modular and type-safe full-stack development framework. It emphasizes simplicity, scalability, and developer experience. Buzz Board utilizes the following technologies from the T3 Stack:

### Tech Stack
- **[Next.js](https://nextjs.org)**: A React framework for building server-rendered applications.
- **[NextAuth.js](https://next-auth.js.org)**: For user authentication and session management.
- **[Prisma](https://prisma.io)**: A modern ORM for database management.
- **[Tailwind CSS](https://tailwindcss.com)**: A utility-first CSS framework for styling.
- **[tRPC](https://trpc.io)**: For type-safe API development.
- **shadcn**: For reusable UI components.
- **neverthrow**: For handling function results with `ok` and `err` return styles. (When appropriate)

### Backend Infrastructure
- **PostgreSQL**: Used as the primary database.
- **KeyDB**: A high-performance in-memory database for caching and real-time updates.

## Usage

### Releases

| Version                                                                            | Commit date | Release                                                                                                                                                                 | Compatibility                                                                                                                               |
| ---------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [v5.1.0](https://github.com/josh-hernandez-exe/buzz-board/releases/tag/v5.1.0)     | 2026-12-21  | Live-usage optimization: fewer live SQL statements and Redis requests, active-channel chat loading, and host economy controls                                            | Backward-compatible application update; no new database migration                                                                           |
| [v5.0.0](https://github.com/josh-hernandez-exe/buzz-board/releases/tag/v5.0.0)     | 2026-12-17  | Event release, recorded at `db77e2a`: game modes and desks, split audience displays, scored/queued play, player roster controls, staff roles, chat, and the Prisma/PostgreSQL credential migration | Major release for operators: deploy only after the reviewed additive migrations and the irreversible credential migration have been applied |
| [v0.4.0.0](https://github.com/josh-hernandez-exe/buzz-board/releases/tag/v0.4.0.0) | 2025-12-18  | Final 2025 production snapshot                                                                                                                                          | Historical source only; not a rollback for the current database                                                                             |

Dates above and in the changelog are the corresponding commit dates. GitHub release publication dates may be later, especially for historical releases that were documented after the commits were made.

The 5.x line is the maintained release line. `5.0.0` is the major boundary because the deployed data platform changed, including a migration that cannot be rolled back to the old application. `5.1.0` is a minor release because the schema and operator contract remain compatible while adding features and reducing resource use.

Players join with a code or link and a nickname; no account is needed. Hosts sign in to create games, share them, run the buzzer and scores, and finish, reopen, duplicate or delete them.

**Player grouping** chooses whether players compete **As teams** or **Individually**. It is independent of the **game mode** (such as Ranked Answers, Category Grid or Sequential Quiz), which controls how the game plays.

Current features include [first-buzz and queued buzzing with undo/redo](./docs/game-flow/buzzer-queue-and-history.md), [Ranked Answers](./docs/game-flow/ranked-answers-mode.md), [Category Grid](./docs/game-flow/category-grid-mode.md), [Sequential Quiz with typed answers](./docs/game-flow/sequential-quiz-mode.md), and optional [team captains](./docs/game-flow/team-captains.md). Hosts have quick per-team scoring (its **Points per tap** amounts come from the game's own point values, or a list the host saves) and advanced score tools, helper roles, roster controls, chat and an audience display.

For a split projection, use **Open scores + chat** and **Open questions** on the host desk and tile the two windows side by side. **Open audience display** keeps the combined view with the join QR code. Players can expand live scores and mute game sounds, and hosts can sort or filter the Players tab by team.

Instructions for players and hosts live in the app's public **Help** at `/help`. Its source is in [`src/help`](./src/help), so it is versioned with the features it describes. Contributors: see [CONTRIBUTING.md](./CONTRIBUTING.md).

For a multi-answer question with buzzer-selected turns, choose **Ranked Answers → Buzz in and keep answering**. Show the board, open the buzzer when ready, tap each row the team finds, and hand off on a miss. The [host guide](./src/help/articles/ranked-answers.md#running-a-board) covers strike limits, passes and correcting the answering team.

Owners and co-hosts can opt in to [projecting new Everyone chat on the audience display](./docs/systems/chat.md#audience-projection). Team chat stays private, and the public display is read-only. Each projected message shows its sender as a player number and team ("Player 3 · Team 2"), or as a display name and team once the host chooses **Sender on display → Display name and team**; staff show as "Organizer".

On the host desk, **Chat → Estimate usage** models a game without reading billing data. **Apply Economy** switches off chat and projection, including sender names. Re-enable just Everyone on demand, or allow team chat and automatic wide-screen chat separately. See [game flow](./docs/game-flow/README.md#chat-and-economy) and the [performance specification and results](./docs/live-usage-spec.md).

Owners and co-hosts can [randomly assign all current participants to balanced teams](./src/help/articles/teams-and-names.md#can-hosts-randomly-assign-teams), with confirmation and an optional player-switching lock applied atomically.

[Ranked Answers](./src/help/articles/ranked-answers.md) hosts prepare boards in Ranked Answers, then run them on **Play**. For fixed turns and buzz races, the current team, speaker, live buzzer, answer rows and undo are on one screen.

### How it works

Developer documentation is indexed in [docs/README.md](./docs/README.md):

- [Database reference](./docs/database.md): every table, column and enum, Mermaid diagrams of how they fit together, and the migration history.
- [Data and auth flows](./docs/data-and-auth-flows.md): who can see or change what, as user journeys.
- [Systems](./docs/systems/README.md): one document per subsystem (API layer, auth, buzzer, scores, chat, live updates, game modes and more).
- [Game flow](./docs/game-flow/README.md): gameplay-focused documents on modes, the buzzer and teams.

These documents are kept in sync with the code; see [CONTRIBUTING.md](./CONTRIBUTING.md#help-and-documentation).

## Development Setup

### Prerequisites
1. Install Docker and Docker Compose.
2. Install `bun` for package management.

### Setup Auth

#### Discord

Redirects:

- `http://localhost:3000/api/auth/callback/discord`
- `http://{CODESPACE-SUBDOMAIN}.app.github.dev/api/auth/callback/discord`
- `https://{CODESPACE-SUBDOMAIN}.app.github.dev/api/auth/callback/discord`

#### Google

Redirects:

- `http://localhost:3000/api/auth/callback/google`
- `http://{CODESPACE-SUBDOMAIN}.app.github.dev/api/auth/callback/google`
- `https://{CODESPACE-SUBDOMAIN}.app.github.dev/api/auth/callback/google`
  - NOTE: you need http and https
  - Avoid wildcard since you can have a persistant code space.

Running on another port (for example `bun dev --port 5555` with `NEXTAUTH_URL=http://localhost:5555`)? Register that port's callback URL too, or Google answers "Access blocked: This app's request is invalid". Discord only checks the callback after you log in.


#### Test logins during development

You don't need Discord or Google to try hosting locally. Put this in **`.env.development.local`** (git-ignored, and read only by `bun dev`):

```bash
DEV_LOGIN=1
```

and start the server so it listens only on this machine (the test sign-in refuses to run while other machines can connect):

```bash
bun dev --hostname 127.0.0.1
```

Then **Sign in** on the home page opens `/dev-login`, where you sign in as a ready-made account with one click:

| Account | Use it for |
| --- | --- |
| Dev Host | Creating and running games. The dev seed gives it a sample game of every format |
| Dev Co-host | Invite it as a co-host from a game's Room tab |
| Dev Moderator | Invite it as a moderator |
| Dev Host 2 | A second host with games of its own. The dev seed gives it sample games too |

Accounts are created on first use, with emails at `dev-login.buzz-board.invalid`. Use a separate browser profile or private window per account to be several people at once. Players never need accounts. The page also links to the real Discord/Google sign-in.

**Sample games.** Run the dev seed to give Dev Host and Dev Host 2 a lobby game of every format, named "Sample · …", so you can open one and play instead of filling in the create form:

```bash
bun run db:seed           # adds what's missing (also creates the dev accounts)
bun run db:seed --fresh   # replaces the sample games with fresh, unplayed copies
```

It makes:
- the plain buzzer: first buzz wins, queue, captains only, and individuals;
- Ranked Answers: every preset, with sample boards;
- Category Grid and Sequential Quiz: teams and individuals, with the sample questions.

Team games have four teams. Running it again only adds missing ones; your other games are never changed. Signing in never makes games. The seed refuses to run in production, on Vercel, or against a database that isn't on this machine (or a Docker Compose service), and deploys never run it: Prisma only seeds on `prisma db seed`. To join as a player too, open the join page on another origin such as `http://player.localhost:3000`: player cookies are per site, so it gets a separate identity. Details: [sample games](./docs/systems/auth-and-identity.md#sample-games).

**It can't reach production.** Each of these is enough on its own:
- **Not in builds.** The page and route are `page.dev.tsx` / `route.dev.ts`, which only `next dev` serves (`next.config.js`). Production builds don't contain them.
- **The build checks itself.** `bun run build` (also used by CI and Vercel) runs `scripts/build/assert-no-dev-login.mjs`, which fails the build if a dev-login route or any of its code, sample games included, is in the output.
- **Refuses to run.** `next build` and `next start` stop with an error if `DEV_LOGIN` is set. That's why it belongs in `.env.development.local`, not `.env` or `.env.local`.
- **Switched off in code.** It's off whenever `NODE_ENV` is `production` or on Vercel, even with `DEV_LOGIN=1`.
- **Local and same-site only.** It only answers `localhost` and only accepts this site's own sign-in form. A client can claim both, so it also stays off while the dev server accepts connections from other machines (`next dev` listens on every network address unless started with `--hostname 127.0.0.1`). Don't forward the port through a public tunnel while it's on.

Details: [devLoginGate.ts](./src/server/auth/devLoginGate.ts). Automated tests sign hosts in by writing a session straight to the test database (`tests/e2e/support.ts`), so they need neither.

### Getting Started
1. Clone the repository.
2. Install dependencies with `bun install`. This also generates the Prisma client into `src/generated/prisma` (git-ignored). `bun db:migrate` and `bun db:push` regenerate it; after editing `prisma/schema.prisma` without them, run `bun db:generate`.
3. Create an `.env` file based on `.env.example` and configure your environment variables.
   - Set up authentication credentials for providers like Google and Discord. Refer to the [NextAuth.js documentation](https://next-auth.js.org/getting-started/introduction) for details.
   - Add the required URLs to the whitelist in your authentication provider settings. Refer to the [Auth Docs](https://next-auth.js.org/getting-started/introduction) for more information.
4. Start the development environment:
   ```bash
   docker compose --file ./docker-compose.db.yml up --detach
   bun db:migrate:deploy
   bun dev
   ```
   - A development database created earlier with `bun db:push` must be baselined once before migrations will apply: `bun db:baseline`.

### Common Commands
- Start the database and backend services:
  ```bash
  docker compose --file ./docker-compose.db.yml up --detach
  ```
- Apply database migrations:
  ```bash
  bun db:migrate:deploy
  ```
- Change the schema: edit `prisma/schema.prisma`, then create a reviewed migration (this applies it to the development database):
  ```bash
  bun db:migrate --name describe_the_change
  ```
  Migrations must be additive (apart from the one-off credential hashing in `20261213010000_hashed_credentials`) and keep existing games, scores and history working. `tests/integration/migrations.test.ts` fails if the schema and migrations drift apart and rehearses an upgrade of a populated legacy database.
- Seed the development database with the dev sign-in accounts and a sample game of every format (local databases only; see [sample games](./docs/systems/auth-and-identity.md#sample-games)):
  ```bash
  bun run db:seed
  ```
- Start the development server:
  ```bash
  bun dev
  ```
- Open a REPL for debugging:
  ```bash
  bun repl
  ```
  Example REPL preamble:
  ```typescript
  import { db } from "@/server/db";
  ```
- View database with prisma studio. Note by default the this is on port 5555.
  ```bash
  bun db:studio
  ```
- Lint and typecheck:
  ```bash
  bun run check
  ```

### Testing

Vitest runs unit, component and integration tests; Playwright runs browser tests. Integration and browser tests use disposable PostgreSQL and Redis containers that are separate from the development database:

```bash
bun run test                 # unit + component, no services needed
bun run test:services:up     # disposable PostgreSQL :55432 and Redis :56379
bun run test:integration     # real tRPC routers against those services
bun run test:e2e             # Playwright smoke tests (first run: bunx playwright install chromium)
bun run test:services:down
```

Unit and component tests live in `tests/unit/`, mirroring the `src/` folder structure. See [docs/testing.md](./docs/testing.md) for the full layout, commands, and conventions, including how known defects are tracked with `it.fails`.

Load testing uses real bots over the app's HTTP and live streams, locally only: `bun run load -- --profile smoke-10 --dry-run` shows the plan first. See [docs/operations.md](./docs/operations.md#load-runner) for profiles, safety interlocks and how to read the report.

To measure a feature without touching the hosted database, run `bun --no-env-file scripts/sql-usage/run.ts dev`. The [local SQL usage lab](./docs/operations.md#sql-usage-lab) includes disposable Docker services, a seeded local app, before/after counters and an offline game-capacity calculator. It never runs as part of the normal app.


## Deployment

Buzz Board is designed to be deployed on Vercel for a seamless and scalable hosting experience. Follow the [Vercel Deployment Guide](https://create.t3.gg/en/deployment/vercel) for detailed instructions on deploying T3 Stack applications.

For an existing deployment, follow the [Vercel migration and fallback plan](./docs/vercel-migration-plan.md): verify the release branch, rehearse restoring a database backup, apply reviewed migrations, and promote a staged production build. Make sure the intended feature changes have reached `development` before promoting them to `production`; merging an unchanged branch does not release them.

**Merging into `development` does not apply database migrations.** CI migrates only disposable test databases; neither installation nor the build migrates the hosted database. Follow the [development migration gate](./docs/vercel-migration-plan.md#development-deployment-gate) before enabling the new deployment.

### Scheduled cleanup

Run `bun run ops:cleanup` on a schedule (for example hourly) with the production environment. It is safe to repeat. It removes chat text older than 7 days and expired mutes, strips moderation reasons older than 30 days, and lists (never deletes) unfinished games idle for 7 days. It prints a JSON summary and exits non-zero on failure so the scheduler can alert. Reads already hide expired chat text if a run is missed. What to alert on is in the [operations runbook](./docs/operations.md#scheduled-cleanup).

### Steps to Deploy on Vercel
1. **Connect Your Repository**:
   - Log in to your Vercel account and connect your GitHub repository.
2. **Set Environment Variables**:
   - Add all required environment variables from your `.env` file to the Vercel dashboard under the "Environment Variables" section.
3. **Build and Deploy**:
   - Vercel will automatically detect the Next.js framework and configure the build settings.
   - Click "Deploy" to start the deployment process.
4. **Post-Deployment Configuration**:
   - Ensure that your authentication provider redirect URLs are updated to include the Vercel domain.
   - Refer to the [NextAuth.js documentation](https://next-auth.js.org/getting-started/introduction) for configuring authentication in production.

#### Notes
- Vercel provides automatic HTTPS, serverless functions, and CDN for optimal performance.
- For advanced configurations, refer to the [Vercel Documentation](https://vercel.com/docs).


### Database Deployment on Vercel

Buzz Board leverages Vercel's managed services for PostgreSQL and Redis to simplify database deployment and management. These services provide high availability, scalability, and seamless integration with your Vercel-hosted application.

#### Steps to Deploy Database Services on Vercel
1. **Set Up PostgreSQL**:
   - Use the [Vercel PostgreSQL Integration](https://vercel.com/docs/postgres) to provision a managed PostgreSQL database.
   - After provisioning, update your `.env` file with the connection string provided by Vercel:
     ```env
     DATABASE_URL=your-vercel-postgres-connection-string
     ```

2. **Set Up Redis**:
   - Use the [Vercel Redis Integration](https://vercel.com/docs/storage) to provision a managed Redis instance.
   - Update your `.env` file with the Redis connection string:
     ```env
     KV_URL=your-vercel-redis-connection-string
     ```

3. **Apply Database Migrations**:
   - Never run `prisma migrate reset`, `prisma migrate dev` or `db push --force-reset` against a deployed database: they can delete every game, score and account.
   - Back up the database first (for example with your provider's snapshot or `pg_dump`), outside of a live event.
   - **One time only**, for a populated database created with `db push` before migrations existed, first verify that its schema matches `0_init`, then mark the baseline as already applied. This changes no application tables and does not verify the schema for you. Skip this for empty or already-baselined databases:
     ```bash
     bun --env-file=.env.production run db:baseline
     ```
   - Apply pending migrations:
     ```bash
     bun prod:db:migrate
     ```
   - Vercel rollback restores the application, not the database. Additive migrations alone do not guarantee that old code can safely handle new data. Rehearse application compatibility and the separate backup-restore fallback in the [migration plan](./docs/vercel-migration-plan.md#5-fallback-procedures). `20261213010000_hashed_credentials` is the one migration that rewrites stored values: the application from before it cannot read the database after it, so deploy them together, and expect a rollback to the older application to sign every player and host out.

4. **Verify Connections**:
   - Ensure that your application can connect to the managed PostgreSQL and Redis instances by testing locally or deploying to Vercel.

#### Notes
- Vercel's managed PostgreSQL and Redis services are optimized for production use and include features like automatic backups and monitoring.
- For advanced configurations, refer to the [Vercel PostgreSQL Documentation](https://vercel.com/docs/postgres) and [Vercel Storage (redis-like) Documentation](https://vercel.com/docs/storage).

## Future development

These are ideas, not implemented features or release commitments:

- Extend typed submissions beyond Sequential Quiz, starting with [Ranked Answers all-play or secret answers](./docs/game-flow/typed-answers-exploration.md).
- Offer games without a visible scoreboard, or optional automatic scoring for buzzer judgments. Basic buzzer outcomes and manual score changes are currently separate.
- Add Apple sign-in alongside the existing Google and Discord providers.
- Evaluate the [tRPC TanStack React Query integration](https://trpc.io/docs/client/tanstack-react-query/setup), including how to preserve live subscriptions.
- Reassess database hosting against measured usage and current provider pricing. Do not combine a provider move with an untested application release.

### Historical diagnostic to recheck

`Invariant: Cannot call waitUntil() on an AwaiterOnce that was already awaited` was previously observed from Next.js. Its reproduction status on the current version is not recorded.

## External Sources

### Sound Effects

- buzz-in
  - https://pixabay.com/sound-effects/ding-101492/
- wrong-answer
  - https://pixabay.com/sound-effects/buzzer-or-wrong-answer-20582/


## Change Log

### Version 5.1.0 — 2026-12-21 (Live usage optimization)

- Added an isolated SQL/Redis usage lab and an offline game-capacity planner.
- Reduced live database reads with joined Prisma relations, shared game snapshots, and short-lived grouping of identical read bursts.
- Consolidated chat rate limiting into one Redis request while preserving fixed windows and fail-closed chat.
- Refreshes only the visible chat channel and leaves inactive channels with an update indicator.
- Added host economy controls to turn off chat, projection and sender names without deleting history.
- Local 50-player chat SQL fell 60.4%; final 100-player runs met the buzz and chat delivery targets.
- No schema migration; generated Prisma Client must be refreshed for `relationJoins`.

### Version 5.0.0 — 2026-12-17 (Event platform)

- Released the 2026 event-platform build at commit `db77e2a`, dated 2026-12-17.
- Added Ranked Answers, Category Grid, Sequential Quiz, queued and first-buzz play, team captains, chat, moderation and audience displays.
- Added separate questions and scores/chat projection windows, live player score tiles, local sound controls and sortable/filterable roster controls.
- Added staff roles, invitations, recovery flows, guarded local sign-in and seeded sample games.
- Added score history, game lifecycle controls, typed submissions, live reconnection and multi-process-aware load tooling.
- Migrated to Prisma 7 and the PostgreSQL adapter, and introduced the hashed-credential migration. Operators must apply the reviewed migration chain before serving this version.

### Version 4.0.0 — 2025-12-18 (Rewrite)

- Migrated the project to the T3 Stack.
- Introduced modern technologies: Next.js, Prisma, tRPC, Tailwind CSS, and shadcn.
- Added support for multiple authentication providers via NextAuth.js.
- Refactored the backend to use PostgreSQL and KeyDB.
- Improved UI/UX with Tailwind CSS and reusable components.
- Enhanced error handling using `neverthrow`.
- Updated the README with detailed setup and usage instructions.

### Version 3.1 — 2023-12-16

- Dockerized the build.

### Version 3.0 — 2019-06-29

- Python 3 compatiblity
  - Tested with Python 3.6
- Basic security features
- Project setup now downloads the web client dependencies into the host server.
  - The server now serves up these files instead rather than using the CDN.
    - This allows the project to run without internet.
      - Although inital project setup still requires internet.

### Version 2.1.0 — 2017-12-29

- The scoreboard page is configurable inside of the `config.json`. The `example_config.json` should be updated showing how.
  - The poll period (how often the scoreboard makes a `GET` request to the server for new info) is configurable.
  - The refresh threshold can be configurable. The scoreboard tracks the number of times it has made requests to the server, when the count exceeds the threshold, the page is refreshed. This is normally an issue when the page is viewed on a mobile browser.
- Added admin feature to select team who has buzzed in (team buzzer state `1`), and select all the teams who have buzzed in but got the wrong answer (team buzzer state `2`).

### Version 2.0.0 — 2017-03-17

- Several Admin Features have been added.
  - As a result, the configuation data sent from server to client is very different
  - Multiple teams can be sent in an operation
    - A set operation for multiple teams is broken down into several additions and subtractions
  - The set operation now changes the scaleFactor to `1.0`

### Version 1.0.2 — 2016-12-30

- The scoreboard meta data is no logger written to file and read from file, but now just kept in memory. This has increased the response time of the scoreboard page.

### Version 1.0.1 — 2016-07-21

- Made the http server be threaded, note that the class `BaseHTTPServer.HTTPServer` is single threaded

### Version 1.0.0 — 2015-12-24

- Initial Release
