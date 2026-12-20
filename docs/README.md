# Documentation

Everything about how Buzz Board is built and how a game plays. These documents describe the code as it is today and are updated in the same change as the code (see [Keeping the documents in sync](./systems/README.md#keeping-the-documents-in-sync)).

```mermaid
flowchart LR
  P["Players and hosts<br/>(in the app)"] --> Help["Help at /help<br/>src/help/articles"]
  Dev["Developers"] --> Idx["docs/README.md"]
  Idx --> DB["database.md<br/>tables and migrations"]
  Idx --> Flows["data-and-auth-flows.md<br/>who can do what"]
  Idx --> Sys["systems/<br/>one doc per subsystem"]
  Idx --> GF["game-flow/<br/>gameplay"]
  Idx --> Ops["operations, testing,<br/>load scaling, design system"]
  Sys --> DB
  Flows --> Sys
  GF --> Sys
  GF --> Help
```

## Where to start

| I want to… | Read |
| --- | --- |
| See every table and how they relate | [Database reference](./database.md) |
| Follow a user journey (join, buzz, score, invite, recover) through data and auth | [Data and auth flows](./data-and-auth-flows.md) |
| Find which code owns a behaviour | [Systems](./systems/README.md) |
| Understand how a game or mode plays | [Game flow](./game-flow/README.md) |
| Run, schedule or monitor the app | [Operations runbook](./operations.md) |
| Write or run tests | [Testing](./testing.md) |
| Change how things look | [Design system](./design-system.md) (including the [logo](./design-system.md#logo-and-brand-assets)) |
| Know how many players one server handles | [Load scaling](./load-scaling.md) |
| Measure SQL changes or estimate games per month | [Local SQL usage lab](./operations.md#sql-usage-lab), [original estimates](./archive/database-usage.md) and [local measurements](./archive/database-runtime.md) |
| Plan a hosted release or rollback | [Vercel update and fallback plan](./vercel-migration-plan.md) |
| Choose a licence | [Licensing](./licensing.md) |

## All documents

| Document | What it covers |
| --- | --- |
| [database.md](./database.md) | Every model, column and enum, ER diagrams, how tables work together, migration history and the checklist for adding a migration. |
| [data-and-auth-flows.md](./data-and-auth-flows.md) | Identities, request authentication, roles and capabilities, and the data and auth path of each user flow. |
| [systems/](./systems/README.md) | One document per subsystem, a map from code folders to documents, and the change map that keeps them in sync. |
| [game-flow/](./game-flow/README.md) | Gameplay-focused documents: the buzzer, team captains and each game mode. |
| [design-system.md](./design-system.md) | Design tokens, page building blocks, the logo and its brand assets, and the rules for styling. |
| [operations.md](./operations.md) | Scheduled cleanup, the load runner and what to do when something is wrong. |
| [testing.md](./testing.md) | Test folders, naming, commands and the safety check for test databases. |
| [load-scaling.md](./load-scaling.md) | Measured behaviour at 10, 100 and 1,000 players. |
| [live-usage-spec.md](./live-usage-spec.md) | SQL, Redis and latency acceptance criteria, design review, comparative measurements and rollback. |
| [vercel-migration-plan.md](./vercel-migration-plan.md) | Plan for moving to and rolling back a Vercel deployment. A plan, not a completed rehearsal. |
| [licensing.md](./licensing.md) | Licence options for the code and content. |
| [archive/](./archive/README.md) | Historical reports and design decisions, not kept in step with the code. |

## Keeping these up to date

- A schema or migration change updates [database.md](./database.md). `tests/unit/docs.test.ts` fails when a model, column, enum value or migration is missing from it.
- A change to a subsystem updates its document in [systems/](./systems/README.md). Use the change map there to find which one.
- A change to who can see or do what updates [data-and-auth-flows.md](./data-and-auth-flows.md).
- A change to how a game plays updates [game-flow/](./game-flow/README.md) and the Help article.
- Use Mermaid diagrams for order, state, structure and tables. They render on GitHub and in the VS Code Markdown preview.

The rules for contributors are in [CONTRIBUTING.md](../CONTRIBUTING.md#help-and-documentation) and, for coding agents, [`.github/copilot-instructions.md`](../.github/copilot-instructions.md#documentation-stays-in-sync-with-the-code).
