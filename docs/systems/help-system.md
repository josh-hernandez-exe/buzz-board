# Help system

The public Help center: Markdown articles, a manifest that lists them, static pages with search and FAQ, fact panels fed by the game's real limits, and the links that lead from app errors to the article that explains them. Help is part of the product, so a feature change ships with its Help change.

## At a glance

| | |
| --- | --- |
| **Code** | [manifest.ts](../../src/help/manifest.ts), [content.ts](../../src/help/content.ts), [articles/](../../src/help/articles), [src/app/help](../../src/app/help), [HelpSearch](../../src/app/_components/client/HelpSearch/index.tsx), [HelpMarkdown](../../src/app/_components/server/HelpMarkdown/index.tsx), [FactPanels](../../src/app/_components/server/FactPanels/index.tsx), [ErrorNotice](../../src/app/_components/client/ErrorNotice/index.tsx), `ERROR_HELP` in [errors.ts](../../src/server/api/errors.ts) |
| **Data** | Nothing stored. Articles are files in the repository, read when the site is built |
| **Tests** | [help.test.ts](../../tests/unit/help/help.test.ts), [HelpMarkdown.test.tsx](../../tests/unit/app/_components/server/HelpMarkdown/HelpMarkdown.test.tsx), e2e [helpAndDisplay.spec.ts](../../tests/e2e/helpAndDisplay.spec.ts) |
| **Related docs** | [frontend.md](./frontend.md), [api-layer.md](./api-layer.md), [game-kit.md](./game-kit.md), [design-system.md](../design-system.md), [testing.md](../testing.md), [CONTRIBUTING.md](../../CONTRIBUTING.md) |

## Overview

- **One list, many views.** `HELP_ARTICLES` in `manifest.ts` is the single source of truth. The index page, role pages, FAQ, search, "On this page" navigation, related guides and in-app links are all generated from that list and from the article bodies.
- **Public and static.** Help pages must work before anyone signs in or joins a game. The Help layout never reads a session, a game or the database, and the pages are generated at build time.
- **Facts, not prose.** Limits and rules appear in "Rules at a glance" panels built from the same constants the server enforces, so a limit changes in one place.
- **Errors lead here.** Expected errors can carry a Help link, shown as "What can I do?".

## Architecture

```mermaid
flowchart LR
  md["articles/id.md"] --> content["content.ts: readArticleBody, extractHeadings, toPlainText, loadHelpIndex"]
  manifest["manifest.ts: HELP_ARTICLES, slugify, helpHref"] --> content
  manifest --> pages
  content --> pages["Static pages: /help, /help/:articleId, /help/for/:audience"]
  rules["gameRules.ts, capabilities.ts, chatLimits.ts"] --> facts["FactPanels"]
  facts --> pages
  pages --> render["HelpMarkdown (anchors from slugify)"]
  pages --> search["HelpSearch (client, local)"]
  manifest --> app["App code: helpHref(), ERROR_HELP"]
  app -->|links| pages
  test["help.test.ts"] -.->|checks| md
  test -.->|checks| app
```

| Piece | What it does |
| --- | --- |
| `manifest.ts` | Article list, audiences, fact panel names, `getHelpArticle`, `slugify`, `helpHref` |
| `content.ts` | Reads bodies from `src/help/articles/<id>.md` with `readFileSync`, extracts `##` and `###` headings, and builds a plain-text copy for search |
| `src/app/help/layout.tsx` | Public `PageShell` with `SiteHeader` (Help, Join a game, My games) and the `help-content` class |
| `HelpMarkdown` (server) | Renders the body with `react-markdown` and `remark-gfm`, with `skipHtml` on |
| `FactPanels` (server) | Renders the "Rules at a glance" aside for an article's `facts` |
| `HelpSearch` (client) | Local search over the index passed from the `/help` page |

## Data

### Manifest fields

Each entry in `HELP_ARTICLES` (checked with `satisfies readonly HelpArticle[]`):

| Field | Meaning |
| --- | --- |
| `id` | URL-safe, matches `src/help/articles/<id>.md` exactly. Becomes `/help/<id>` and the `HelpArticleId` type |
| `title` | The page's `<h1>` and the link text. Don't repeat it as a `#` heading in the body |
| `summary` | More than 20 and at most 200 characters. Shown in lists and used as the page description |
| `audiences` | One or more of `HELP_AUDIENCES`: `player` ("Players") and `host` ("Hosts and co-hosts"). Drives the `/help/for/<audience>` pages and "Related guides" |
| `facts` | Fact panels to show beside the article: `gameLimits`, `nameLimits`, `teamAssignment`, `gameStatus`, `scoreLimits`, `staffRoles`, `recoveryLinks`, `chatLimits`. May be empty |

### Current articles

| id | Title | Audiences | Fact panels |
| --- | --- | --- | --- |
| `join-and-resume` | Join a game and get back in | player | `nameLimits` |
| `host-quickstart` | Host a game | host | `gameLimits`, `gameStatus` |
| `buzzing` | Buzzing modes and undo | host, player | none |
| `helpers-and-roles` | Helpers: co-hosts and moderators | host | `staffRoles` |
| `moderation` | Managing players | host | `nameLimits`, `recoveryLinks` |
| `teams-and-names` | Teams and names | player, host | `teamAssignment`, `nameLimits` |
| `scoreboards-and-display` | Scores and the audience display | host, player | `scoreLimits` |
| `chat` | Chat | player, host | `chatLimits` |
| `ranked-answers` | Ranked Answers (family-feud style) | host, player | none |
| `category-grid` | Category Grid (jeopardy style) | host, player | none |
| `sequential-quiz` | Sequential Quiz (pub-quiz rounds) | host, player | none |
| `troubleshooting` | Troubleshooting | player, host | none |

### Article format

Articles are plain Markdown with GitHub-flavoured tables. The conventions below come from [CONTRIBUTING.md](../../CONTRIBUTING.md) and are enforced by `help.test.ts` where noted.

- No `#` heading: the title comes from the manifest (enforced).
- `##` headings are the questions people ask, such as "Why can't I send a message?". They become FAQ entries and link anchors. `###` is allowed but is not listed in the FAQ or "On this page". Many articles open with a short paragraph before the first `##`.
- Headings are unique within an article and contain no links (enforced).
- No raw HTML, `{{`, `{%` or `${` outside code (enforced). `HelpMarkdown` would drop raw HTML anyway.
- Internal links are written `/help/<id>` or `/help/<id>#anchor`, and every one must resolve (enforced). A link starting with `/` that is not a Help page fails the test; link to anything else with a full URL.
- Limits come from fact panels, not prose. Add an article only for a feature that has shipped.

### FAQ and anchors

`extractHeadings` finds `##` and `###` lines outside code fences, strips inline Markdown (links, `*`, `_`, backticks), and sets `anchor = slugify(text)`. `slugify` lowercases, applies NFKD and drops diacritics and apostrophes, turns every run of other characters into `-` and trims dashes: "Why can't I buzz?" becomes `why-cant-i-buzz`.

`HelpMarkdown` gives each `h2` and `h3` an `id` from the same `slugify`, so the anchors the manifest-side code computes are the ones in the page. A unit test pins this.

The `/help` page's FAQ lists every level-2 heading that ends in `?`, linked as `/help/<id>#<anchor>`. A `##` heading that is not a question is still an anchor and appears in "On this page" and on the role pages, but not in the FAQ.

## Flows

### Build and request

1. `loadHelpIndex()` reads every article once per page render: manifest entry, `headings` and plain `text`.
2. `/help` (`force-static`) shows role buttons, `HelpSearch`, the guide list and the FAQ.
3. `/help/[articleId]` uses `generateStaticParams` and `dynamicParams = false`, so an unknown id is a 404. It shows the title, audiences, "On this page" (only when there is more than one `##`), `FactPanels`, the body, and "Related guides" (articles that share an audience).
4. `/help/for/[audience]` lists that audience's articles with their `##` headings.
5. Because bodies are read with `process.cwd()` when pages are generated, an article change takes effect on the next build (or on the next request in `next dev`).

### Search

`HelpSearch` receives each article's `id`, `title`, `summary`, `headings` and plain `text` as props from `/help`, so search needs no server or database. The index (the full text of all twelve articles, about 8,700 words) travels in the `/help` page payload.

- The query is split on whitespace and lowercased. An article matches only if **every** term is a substring of its title, summary, headings and text.
- Score is 3 for each term found in the title plus the number of headings that contain any term. Results are sorted by score.
- Each result links to the article and lists the matching headings as anchored links.
- Results sit in an `aria-live="polite"` region, with a "No articles match" message.

### An error links to Help

```mermaid
sequenceDiagram
  participant U as Browser
  participant R as tRPC router
  participant S as Service
  participant E as errors.ts
  participant H as Help page
  U->>R: mutation
  R->>S: call service
  S-->>R: err with kind
  R->>E: toTRPCError(error)
  E->>E: ERROR_HELP[kind] found
  E-->>R: HelpfulTRPCError with help path
  R-->>U: error with data.help (errorFormatter)
  U->>U: ErrorNotice shows message and What can I do?
  U->>H: open in a new tab
```

- `ERROR_HELP` is a private `Partial<Record<ServiceError["kind"], string>>` in `errors.ts`. It has an entry for 49 error kinds, each a literal `helpHref("article", "anchor")` call, for example `joiningClosed` to `troubleshooting#joining-is-closed` and `muted` to `chat#why-cant-i-send-a-message`.
- `toTRPCError` builds the normal `TRPCError`, then wraps it in `HelpfulTRPCError` (which adds a `help` string) when the kind has an entry. The error formatter in [trpc.ts](../../src/server/api/trpc.ts) puts it in `data.help`, or `null`.
- `ErrorNotice` renders the message (`role="alert"`) and, when `data.help` is set, a "What can I do?" link with `target="_blank"`, so the game page and anything typed are kept.
- Errors that don't pass through `toTRPCError` (for example plain `TRPCError`s or zod errors) have no Help link.
- Help is also linked from fixed places in the UI through `helpHref`: the join page, the invite page, `PlayerStatus`, `UserGameView`, `HostRoomPanel`, `HelpersPanel`, `RosterPanel`, `ChatPanel` and the three mode panels. Most in-game links open in a new tab; the join page, invite page and the empty dashboard (`UserGameView`) use ordinary same-tab links.

### How limits reach the fact panels

```
gameRules.ts  GAME_LIMITS, REOPEN_WINDOW_HOURS, STATUS_LABEL, ASSIGNMENT_LABEL/DESCRIPTION,
              NAME_LIMITS (from displayName.ts), SCORE_LIMITS (from scoreMath.ts)
capabilities.ts  STAFF_ROLES, ROLE_LABEL, CAPABILITIES, capabilitiesOf, INVITE_LIFETIME_HOURS,
                 RECOVERY_LINK_LIFETIME_MINUTES
chatLimits.ts    CHAT_LIMITS
        └──> FACTS in FactPanels ──> <aside> "Rules at a glance" on the article page
```

| Panel | Built from | Notes |
| --- | --- | --- |
| `gameLimits` | `GAME_LIMITS` (teams, join code length), `REOPEN_WINDOW_HOURS`, `NAME_LIMITS.maxGameName` | |
| `nameLimits` | `NAME_LIMITS.maxDisplayName` | |
| `teamAssignment` | `ASSIGNMENT_LABEL`, `ASSIGNMENT_DESCRIPTION` | One row per assignment mode |
| `gameStatus` | `STATUS_LABEL` | The descriptions are written in `FactPanels` |
| `scoreLimits` | `SCORE_LIMITS.maxAbsDelta`, `maxAbsScore` | |
| `staffRoles` | `STAFF_ROLES`, `ROLE_LABEL`, `capabilitiesOf`, `CAPABILITIES`, `INVITE_LIFETIME_HOURS` | A role's row is its capabilities joined, so granting a capability updates Help |
| `recoveryLinks` | `RECOVERY_LINK_LIFETIME_MINUTES` | "Who can create one" is written in `FactPanels` |
| `chatLimits` | `CHAT_LIMITS` | "Chat is off until the host turns it on" is written in `FactPanels` |

`gameRules.ts` is deliberately free of database, auth and server-only imports so public Help can import it. It re-exports `NAME_LIMITS` and `SCORE_LIMITS`, and its import of `@/server/scores/scoreMath` is allowed only because that file is pure. The services and routers import the same constants (for example `GAME_LIMITS` in `gameService.ts` and the `user.game.create` input).

## Rules and invariants

- Help code under `src/help`, `src/app/help`, `HelpMarkdown`, `FactPanels`, `HelpSearch`, `gameRules.ts`, `displayName.ts` and `scoreMath.ts` must not import `@/server/db`, `@/server/auth`, `@/trpc/server`, `@/trpc/react`, `next/headers`, `@prisma/client` or anything under `@/generated/prisma` (a test reads each file's source for those strings).
- `helpHref(id, anchor)` types `id` as `HelpArticleId`, so a missing article fails the type check; a missing anchor fails `help.test.ts`.
- A limit is written once, in code. Don't type it into an article or a component.
- Help renders trusted repository Markdown. It is not an input for user-written text.

### What `help.test.ts` checks

| Check | Rule |
| --- | --- |
| Manifest | Ids are unique and URL-safe; each id has exactly one `.md` file; every article has a title, a 21 to 200 character summary, known audiences, and non-empty fact panels |
| Each article | No `#` heading; no raw HTML or template syntax outside code; unique `##`/`###` anchors; no links in headings; every link beginning with `/` resolves to an existing article and anchor |
| `helpHref` calls | Every literal `helpHref("id", "anchor")` in `src/**/*.ts(x)` resolves, and there are more than 10 of them |
| Coverage | Every audience has at least one article |
| Independence | The files listed in the previous section don't import server, auth or database modules |

Limits of the checks: `helpHref` calls with a non-literal argument are not checked, and the independence test looks at each file's own import strings, not transitive imports. `chatLimits.ts` and `capabilities.ts` are imported by `FactPanels` but are not on the independence list.

## Errors and edge cases

- Unknown article or audience: both dynamic segments set `dynamicParams = false`, so the response is a 404 (covered by the e2e test).
- A heading edited in an article changes its anchor. Search for the old anchor in `src` and in other articles, because the unit test will fail for literal links but not for links held in variables.
- An article with a single `##` has no "On this page" block.
- Some article prose still repeats numbers that code owns. `chat.md` states the message size, mute length and retention, which also appear in the `chatLimits` panel, and the mode articles state grid, answer and team ranges. These aren't linked to code, so check them when a limit changes. The `invalidTeamCount` message in `errors.ts` also spells out "1 and 8" instead of reading `GAME_LIMITS`.

## Changing this subsystem

### Adding an article

1. Confirm the feature has shipped; describe current behaviour only.
2. Create `src/help/articles/<id>.md`. Start with a short intro or go straight to `##` questions; no `#` heading; no raw HTML.
3. Add the entry to `HELP_ARTICLES` in `manifest.ts`: `id`, `title`, `summary` (21 to 200 characters), `audiences`, `facts`.
4. If a limit needs showing, add or reuse a fact panel (below) rather than typing the number.
5. Link the new article from the app with `helpHref("<id>", "<anchor>")`, and add an `ERROR_HELP` entry when it explains an error.
6. Link related articles with `/help/<id>#anchor`.
7. Run `bun run test` (the `help.test.ts` file) and read the new page in the browser, in light and dark.

### Adding a fact panel

1. Add the name to `HelpFactPanel` in `manifest.ts`.
2. Add an entry to `FACTS` in `FactPanels` that reads constants, not literals. Keep descriptive text that is not a limit short.
3. If the constant lives in a new module, make sure it has no server-only imports and add it to the independence list in `help.test.ts`.
4. Add the panel name to the article's `facts`.

### Adding an error link

1. Add the error's `kind` to `ERROR_HELP` with a literal `helpHref("article", "anchor")`.
2. The anchor must exist in the article. The test checks it.
3. Show the error through `ErrorNotice` so the link appears. See [api-layer.md](./api-layer.md).

### Other changes

- [ ] New game mode: add its article as the [game-kit.md](./game-kit.md) recipe says, and link the host panel to it.
- [ ] Renamed or removed heading: update every `helpHref` and `/help/...` link that pointed at it.
- [ ] New audience: add it to `HELP_AUDIENCES`; the `/help/for/<audience>` page, the buttons on `/help` and the coverage test pick it up.
- [ ] Changed Markdown renderer behaviour: update `HelpMarkdown.test.tsx` (anchors, no raw HTML, external links).
- [ ] Styling: follow [design-system.md](../design-system.md); the `help-content` class scopes article typography.
