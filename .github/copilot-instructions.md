# Copilot Instructions for Buzz-Board Project

## General Guidelines
1. **Follow the T3 Stack Philosophy**:
   - Keep the project simple and modular.
   - Use TypeScript for type safety and better developer experience.
   - Leverage the power of tRPC, Prisma, and Next.js for full-stack development.

2. **Environment Variables**:
   - Use `.env` files for sensitive data and configuration.
   - Update `/src/env.js` to validate new environment variables.
   - Never commit `.env` files to version control; use `.env.example` as a template.

3. **Code Style**:
   - Use Prettier for consistent formatting (`prettier.config.js`).
   - Follow ESLint rules defined in `eslint.config.js` for linting.
   - Use Tailwind CSS for styling and maintain utility-first CSS practices.

4. **Folder Structure**:
   - Organize components into `client`, `server`, and `ui` folders under `/src/app/_components`.
   - Components (that are not pages) will be split into client components in `/src/app/_components/client` and server components in `/src/app/_components/server`.
   - Place reusable utilities in `/src/utils`
      - note that `/src/app/_lib` is reserved for shadcn UI code.
   - Keep API routes and logic in `/src/server/api`.
   - Keep documentation in `/docs`: `database.md`, `data-and-auth-flows.md`, one document per subsystem in `/docs/systems`, and gameplay-focused documents in `/docs/game-flow`. See [Documentation stays in sync with the code](#documentation-stays-in-sync-with-the-code).

5. **Return Styles with neverthrow**:
   - Use `neverthrow`'s `ok` and `err` return styles for functions that can succeed or fail.
   - Avoid using `neverthrow` for React components, tRPC API endpoints, middleware, or middleware context creation.
   - Example of using `neverthrow`:
     ```typescript
     import { ok, err } from "neverthrow";

     function divide(a: number, b: number) {
       if (b === 0) {
         return err(new Error("Division by zero"));
       }
       return ok(a / b);
     }

     const result = divide(10, 2);
     result.match({
       ok: (value) => console.log("Result:", value),
       err: (error) => console.error("Error:", error.message),
     });
     ```

   - Handle `neverthrow` results using `.match()` or `.unwrapOr()` to ensure proper error handling.

## Documentation stays in sync with the code
The docs in `/docs` are the map of how the system works. **A change is not finished until the docs that describe it are updated in the same change.** This applies to every code change, including fixes and refactors that alter behaviour, not only features. When a doc and the code disagree, the code is right: fix the doc.

Where things are documented:
- `docs/database.md`: every table, column and enum, Mermaid ER diagrams, how the tables work together, and the migration history.
- `docs/data-and-auth-flows.md`: user journeys from a data and auth point of view (credentials, roles, who can read or change what).
- `docs/systems/`: one document per subsystem. `docs/systems/README.md` holds the subsystem map, the document template and the **change map** that says which doc a code change touches.
- `docs/game-flow/`: gameplay-focused documents (modes, buzzer rules, team captains). Index in `docs/game-flow/README.md`.
- Other `docs/*.md`: testing, operations, design system, load scaling, licensing and the Vercel plan. `docs/README.md` indexes everything.

What to update, and when:
1. **Schema or migration** (`prisma/schema.prisma`, `prisma/migrations/`): update `docs/database.md` by following its "Adding a migration" checklist. That means the ER diagrams, the model or enum section with **every** new column in a backticked table row, the conventions tables, a row in the migration history using the migration's folder name, and the flows if they change. Also update the subsystem docs that use the changed tables.
2. **Subsystem behaviour** (anything under `src/server/**`, routers, services, the live feed, game modes, the client data layer): find the row in the change map in `docs/systems/README.md` and update that subsystem's doc: its description, diagrams, rules, limits, error cases and its "Changing this subsystem" checklist.
3. **Authorization or identity** (a new procedure or capability, a role rule, a credential, cookie, header, session, invite or link): update `docs/data-and-auth-flows.md`, the capability table, and `docs/systems/auth-and-identity.md` or `docs/systems/staff-and-invites.md`.
4. **Gameplay** (rules, modes, buzzer, chat, captains as players and hosts experience them): update the matching document in `docs/game-flow/` and the Help article (see CONTRIBUTING.md, "Help and documentation").
5. **New subsystem** (a new folder under `src/server/`, or a new major feature): add `docs/systems/<name>.md` from the template in `docs/systems/README.md`, a row in its subsystem map and a row in its change map. The docs test fails when a `src/server` folder is not mapped.
6. **Moved, renamed or deleted docs or code that docs link to**: fix every link. Docs link to code with relative Markdown links and do not quote line numbers.

How to write docs:
- Prefer Mermaid diagrams to prose when the point is order (`sequenceDiagram`), state (`stateDiagram-v2`), decisions or architecture (`flowchart`) or tables (`erDiagram`). Keep each diagram small enough to read, quote labels that contain punctuation, and make sure it renders (GitHub and the VS Code Markdown preview both render Mermaid).
- Describe what is shipped. Future ideas go in a clearly labelled "Proposals" section. Do not use pull-request, step or phase identifiers.
- Do not edit the generated block in `AGENTS.md`.

Checks: `bun run test` runs `tests/unit/docs.test.ts`, which fails when `docs/database.md` is missing a model, column, enum value or migration, when a relative link or anchor in the docs is broken, or when a system or game-flow doc is not in its index. It cannot judge whether prose is still true, so reread the docs that your change touches. In the summary of a change, name the docs you updated, or say why none needed it.

## Backend Development
1. **Database**:
   - Use Prisma for database management (`prisma/schema.prisma`).
   - Run migrations with `bun db:migrate` and generate Prisma client with `bun db:generate`.
   - Every schema change or migration also updates `docs/database.md` in the same change (see "Documentation stays in sync with the code").

2. **tRPC**:
   - Define API routers in `/src/server/api/routers`.
   - Use `createTRPCRouter` for modular API design.
   - Leverage `protectedUserProcedure` for authentication and authorization that require user interactions outside of a game context
   - Leverage `protectedGameAdminProcedure` for authentication and authorization that require interactions in a game context that requires a game admin

3. **Authentication**:
   - Use NextAuth.js for user authentication (`/src/server/auth`).
   - Extend session types in `config.ts` for custom properties.
   - A change to who can do what (procedures, capabilities, credentials, roles) also updates `docs/data-and-auth-flows.md` and the auth docs in `docs/systems/`.


## Frontend Development
1. **React Components**:
   - Use `use client` directive for client-side components.
   - Follow the component structure in `/src/app/_components`.

2. **State Management**:
   - Use React Query (`@tanstack/react-query`) for data fetching and caching. Though most of the time a trpc query should be used.
   - Use `api` from `/src/trpc/react.tsx` for tRPC integration.

3. **Styling**:
   - Use Tailwind CSS for styling (`/src/styles/globals.css`).
   - Follow the design system defined in `components.json`.

## Testing and Debugging
1. **Testing**:
   - Use Vitest for unit tests and React Testing Library with jsdom for component tests.
   - Write unit tests for critical utilities and components.
   - Keep unit and component tests in `/tests/unit`, mirroring paths below `/src`; do not colocate tests in `/src`.
   - Keep service-backed tests in `/tests/integration`, browser journeys in `/tests/e2e`, shared helpers in `/tests/support`, and synthetic data in `/tests/fixtures`.
   - See [docs/testing.md](../docs/testing.md) for naming, repository-wide test exceptions, commands, and safety requirements.

2. **Debugging**:
   - Use `tslog` for logging (`/src/utils/logger.ts`).
   - Enable Prisma query logging in development mode (`/src/server/db.ts`).

## Deployment
1. **Docker**:
   - Use the provided `Dockerfile` and `docker-compose` files for containerized deployment.
   - Ensure environment variables are correctly set in production.

2. **Build and Start**:
   - Use `bun build` to build the project.
   - Start the server with `bun start`.

3. **Hosting**:
   - Follow T3 stack deployment guides for Vercel, Netlify, or Docker.

## Additional Notes
- Keep dependencies up-to-date and remove unused packages.
- Document new features and changes in the `README.md`, and in the matching documents under `/docs` (see "Documentation stays in sync with the code").

By following these best practices, you can maintain a clean, scalable, and efficient codebase for your Buzz-Board project.
