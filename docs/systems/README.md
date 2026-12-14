# Systems

One document per subsystem, explaining how it works today: what it owns, the data it touches, its main flows, its rules and how to change it safely. Start here when you need to know *where* something lives or *why* it behaves as it does. Gameplay rules and how a game feels to play are in [game-flow](../game-flow/README.md); the tables themselves are in [the database reference](../database.md); who can do what, as a journey, is in [data and auth flows](../data-and-auth-flows.md).

## Subsystem map

| Subsystem | Document | Code it describes |
| --- | --- | --- |
| API layer | [api-layer.md](./api-layer.md) | `src/server/api/`, `src/trpc/`, `src/server/utils/` |
| Game transactions | [game-transactions.md](./game-transactions.md) | `src/server/db/` |
| Auth and identity | [auth-and-identity.md](./auth-and-identity.md) | `src/server/auth/`, `src/server/identity/`, `src/app/api/dev-login/`, `src/app/api/game-credential/`, `src/app/dev-login/`, `src/app/join/`, `src/app/recover/`, `src/app/_hooks/`, `scripts/dev/` (dev seed) |
| Staff and invites | [staff-and-invites.md](./staff-and-invites.md) | `src/server/staff/`, `src/utils/capabilities.ts`, `src/app/invite/` |
| Game lifecycle | [game-lifecycle.md](./game-lifecycle.md) | `src/server/games/`, `src/utils/gameRules.ts`, `scripts/ops/` |
| Roster and teams | [roster-and-teams.md](./roster-and-teams.md) | `src/server/roster/`, `src/utils/liveRoster.ts`, `src/utils/displayName.ts` |
| Scores and scoreboard | [scores-and-scoreboard.md](./scores-and-scoreboard.md) | `src/server/scores/`, `src/utils/standings.ts` |
| Buzzer | [buzzer.md](./buzzer.md) | `src/server/buzzer/` |
| Chat | [chat.md](./chat.md) | `src/server/chat/`, `src/utils/chat*.ts` |
| Live updates | [live-updates.md](./live-updates.md) | `src/server/live/`, `src/server/utils/events.ts` |
| Game Kit and modes | [game-kit.md](./game-kit.md) | `src/server/modes/`, `src/utils/rankedAnswers/`, `src/utils/categoryGrid/`, `src/utils/sequentialQuiz/`, `src/utils/modes.ts` |
| Question bank and media | [question-bank-and-media.md](./question-bank-and-media.md) | `src/utils/questionBank/`, `src/utils/media.ts` |
| Frontend | [frontend.md](./frontend.md) | `src/app/` (pages and components), `src/trpc/react.tsx`, `src/utils/` hooks |
| Help system | [help-system.md](./help-system.md) | `src/help/` |

Documents elsewhere that describe a subsystem from another angle: [design system](../design-system.md) (styling), [testing](../testing.md), [operations](../operations.md) (scheduled jobs, load runner, backups), [load scaling](../load-scaling.md) (measured limits) and the [Vercel plan](../vercel-migration-plan.md).

## How these documents are written

Every system document uses the same shape, so a reader always knows where to look:

1. **Title and one-line purpose.**
2. **At a glance** table: *Code*, *Data* (Prisma models, linking to [the database reference](../database.md)), *Tests* and *Related docs*.
3. **Overview**: what the subsystem does, and what it deliberately does not do.
4. **Architecture**: a Mermaid `flowchart` of the parts and what calls what.
5. **Data**: which models and fields it reads and writes, and the invariants it keeps.
6. **Flows**: a Mermaid `sequenceDiagram` (or `stateDiagram-v2`) for each important operation, showing the authorization check, the lock, the transaction and the live-update emit where they apply.
7. **Rules and invariants**: short bullets, each pointing at the code that enforces it.
8. **Errors and edge cases**: what a caller sees when it goes wrong.
9. **Changing this subsystem**: a checklist of what else must change with it.

Conventions:

- Describe the code as it is. When this page and the code disagree, the code is right; fix the page in the same change.
- Link to code with relative Markdown links (`[buzzerService.ts](../../src/server/buzzer/buzzerService.ts)`). Name functions in backticks. Don't quote line numbers; they drift.
- Prefer a diagram to a paragraph when the point is *order* (sequence), *state* (state diagram) or *shape* (flowchart, ER). Keep each diagram small enough to read; split a big one. Quote labels that contain punctuation (`A["label (x)"]`). Diagrams render on GitHub and in VS Code's Markdown preview.
- Describe only what is shipped. Future ideas go in a clearly labelled **Proposals** section or in a separate proposal document.

## Keeping the documents in sync

These documents are part of the code. A change that alters how a subsystem works updates its document in the same pull request, the same way it updates Help (see [CONTRIBUTING.md](../../CONTRIBUTING.md#help-and-documentation) and [`.github/copilot-instructions.md`](../../.github/copilot-instructions.md#documentation-stays-in-sync-with-the-code)).

| If you change… | Update |
| --- | --- |
| `prisma/schema.prisma` or add a migration in `prisma/migrations/` | [database.md](../database.md): the ER diagram, the table reference, the migration history, and the subsystem document(s) that use the changed models. A unit test fails when a model, enum or migration is missing from it |
| An authorization rule, a credential (how it is stored, issued, hashed or expires), a cookie, a session, an invite or a role | [auth-and-identity.md](./auth-and-identity.md) or [staff-and-invites.md](./staff-and-invites.md), and [data-and-auth-flows.md](../data-and-auth-flows.md). Also [frontend.md](./frontend.md) for the browser side and [api-layer.md](./api-layer.md) for the context |
| A tRPC router, procedure, error mapping or rate limit | [api-layer.md](./api-layer.md) |
| Locking, idempotency or the transaction helpers | [game-transactions.md](./game-transactions.md) |
| The Prisma version, the generator or `prisma.config.ts`, the driver adapter or connection pool (`src/server/db/adapter.ts`), or a `DATABASE_URL` parameter | [game-transactions.md](./game-transactions.md#the-connection-pool) and [database.md](../database.md#how-the-code-reaches-the-database), plus [load-scaling.md](../load-scaling.md) when a load run's numbers move |
| A game status, create/duplicate/delete/finish/reopen, or cleanup | [game-lifecycle.md](./game-lifecycle.md) |
| Joining, teams, captains, renaming, removal | [roster-and-teams.md](./roster-and-teams.md), plus [team-captains.md](../game-flow/team-captains.md) for captain behaviour |
| Scores, undo/redo of scores, the audience scoreboard | [scores-and-scoreboard.md](./scores-and-scoreboard.md) |
| Buzzing, the queue, buzzer history | [buzzer.md](./buzzer.md), plus [buzzer-queue-and-history.md](../game-flow/buzzer-queue-and-history.md) for what hosts and players see |
| Chat, mutes, retention | [chat.md](./chat.md) |
| Redis channels, the change bus, polling or the live feed | [live-updates.md](./live-updates.md) |
| A game mode, or the shared mode runner | [game-kit.md](./game-kit.md), plus the mode's page in [game-flow](../game-flow/README.md) |
| The question bank format, import/export or media | [question-bank-and-media.md](./question-bank-and-media.md) |
| Routes, pages or the client data layer | [frontend.md](./frontend.md) |
| Help articles, the manifest or fact panels | [help-system.md](./help-system.md) |

A new subsystem gets its own document in this folder, a row in the map above and a row in this table.

Each document ends with a short **Changing this subsystem** checklist. Use it as the review list for a change.
