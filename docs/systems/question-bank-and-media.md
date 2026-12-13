# Question bank and media

The question bank is the shared content format (version 1) that feeds Category Grid and Sequential Quiz. Media (pictures, GIFs, audio, YouTube) hangs off its prompts and answers. This page covers the format, the library editor, where a bank is stored and copied, and how media links are validated and shown.

## At a glance

| | |
| --- | --- |
| Code | [categoryGrid/content.ts](../../src/utils/categoryGrid/content.ts) (`bankSchema`, `GRID_LIMITS`, `questionProblems`, `gridPreflight`, `emptyBank`), [questionBank/library.ts](../../src/utils/questionBank/library.ts) (library operations), [media.ts](../../src/utils/media.ts) (`mediaSchema`, `MEDIA_LIMITS`, link checks), [sequentialQuiz/content.ts](../../src/utils/sequentialQuiz/content.ts) (`emptyQuizBank`, `quizPreflight`). Components in `src/app/_components/client/`: [QuestionLibrary](../../src/app/_components/client/QuestionLibrary/index.tsx), [QuestionEditor](../../src/app/_components/client/QuestionEditor/index.tsx), [MediaEditor](../../src/app/_components/client/MediaEditor/index.tsx), [MediaBlock](../../src/app/_components/client/MediaBlock/index.tsx), [BankJson](../../src/app/_components/client/BankJson/index.tsx). Copying between games: `createGame` and `duplicateGame` in [gameService.ts](../../src/server/games/gameService.ts) |
| Data | [GameMode](../database.md#gamemode): the bank is stored in its `draft` and, once started, `content` JSON columns. There is no table of questions |
| Tests | [media.test.ts](../../tests/unit/utils/media.test.ts), [library.test.ts](../../tests/unit/utils/questionBank/library.test.ts), [categoryGrid engine.test.ts](../../tests/unit/utils/categoryGrid/engine.test.ts), [sequentialQuiz engine.test.ts](../../tests/unit/utils/sequentialQuiz/engine.test.ts), [categoryGrid.test.ts](../../tests/integration/categoryGrid.test.ts), [sequentialQuiz.test.ts](../../tests/integration/sequentialQuiz.test.ts), the library flow in [captainsAndLibrary.spec.ts](../../tests/e2e/captainsAndLibrary.spec.ts) |
| Related docs | [game-kit.md](./game-kit.md) (draft, freeze and projection), [Category Grid](../game-flow/category-grid-mode.md) and [Sequential Quiz](../game-flow/sequential-quiz-mode.md) (how the content plays), Help: `src/help/articles/category-grid.md` (the media section) and `sequential-quiz.md` |

## Overview

A **bank** is one JSON document: a list of **questions** (a prompt, an answer, optional wordings to accept, private host notes, and up to four media per prompt and per answer) plus **layouts** that place those questions in a mode: a grid of categories and tiles for Category Grid, an ordered list for Sequential Quiz.

Where the "question library" lives:
- It is **not** in the browser (no `localStorage`, `sessionStorage` or IndexedDB; the app stores only the theme there), and it is **not** a server-wide or per-account library. There is no question table.
- It is the `questions` array of the bank inside **one game's** `GameMode.draft` (copied to `content` at start). The Question library panel is a view over that array.
- A bank moves between games only by **Duplicate game** (the whole setup is copied) or by **Import or export** (the host copies the JSON text out of one game and pastes it into another).

What it deliberately does not do: share questions across a host's games, store or proxy media files, check that a media link actually works, or convert older formats (only `schemaVersion` 1 exists). Ranked Answers does not use the bank; it has its own `{ rules, boards }` content (see [game-kit.md](./game-kit.md#the-three-shipped-modes)).

## Architecture

Where a bank comes from, how it becomes the frozen content a game plays, and where the public view gets its media:

```mermaid
flowchart TD
  Create["createGame: emptyBank, sampleBank, emptyQuizBank, sampleQuizBank"]
  Dup["duplicateGame: copiedModeDraft (content, else draft)"]
  Import["BankJson import (bankSchema)"]
  Edit["QuestionLibrary, QuestionEditor, MediaEditor (library.ts)"]
  Local["Panel draft in the browser (dirty until saved)"]
  Save["saveDraft: parseDraft, 1 MiB limit, draftRevision check"]
  Draft[("GameMode.draft")]
  Start["start: preflight (questionProblems, mediaProblems)"]
  Content[("GameMode.content (frozen)")]
  Proj["projectGrid or projectQuiz (safeMediaList)"]
  Board["Boards and MediaBlock"]

  Create --> Draft
  Dup --> Draft
  Draft -->|"hostView"| Local
  Import --> Local
  Edit --> Local
  Local -->|"Save button"| Save
  Save --> Draft
  Draft --> Start
  Start --> Content
  Content --> Proj
  Proj --> Board
```

Editing and saving go through the host procedures (`staffProcedure("runGame")`: owners and co-hosts). After `start`, the bank is read-only and only the projection reaches players. The pure files (`content.ts`, `library.ts`, `media.ts`) are browser-safe: the same functions run in the editor and on the server.

## Data

### Bank format, version 1

Defined by `bankSchema` in [content.ts](../../src/utils/categoryGrid/content.ts). Every object is `.strict()`: an unknown field (for example `html`, or `type: "video"` in media) fails the parse.

| Field | Rules |
| --- | --- |
| `$schema` | Optional string, not interpreted (no schema file ships with the app). |
| `schemaVersion` | Literal `1`. The only accepted version; there is no migration code. |
| `kind` | Literal `"questionBank"`. |
| `title` | Text, at most 80 characters. Shown in the public view and edited in the panels. |
| `questions[]` | At most 200. |
| `questions[].id` | 1 to 64 characters matching `/^[A-Za-z0-9][A-Za-z0-9._-]*$/`. Must be unique (checked by preflight, not by the schema). |
| `questions[].prompt` | `{ text, media? }`: text up to 4,000 characters, up to 4 media. |
| `questions[].answer` | `{ text, media?, acceptedAnswers? }`: text up to 4,000, up to 4 media, up to 20 accepted wordings of up to 200 characters. |
| `questions[].hostNotes` | Optional private text, up to 4,000. Never projected. |
| `modes.categoryGrid` | Optional `{ columns, rules? }`: 1 to 8 columns, `rules` is `{ wrongAnswerLockout?, wrongAnswerPenalty? }` (`none` or `clueValue`). Defaults come from `resolveGridRules`: lockout on, no penalty. |
| `modes.categoryGrid.columns[]` | `{ id, title (up to 80), cells }` with 1 to 10 cells. |
| `cells[]` | `{ label (up to 80), points (integer, 1 to 1,000,000), questionId }`. |
| `modes.pubQuiz` | Optional `{ questionOrder, pointsPerQuestion }`: up to 200 question IDs in play order (an ID may repeat), integer points 1 to 1,000,000. |

All text fields are trimmed by the schema. Drafts may be **unfinished**: empty text, an empty title or an unsafe link all parse. What makes a question playable is checked by preflight, not by the schema.

A minimal valid bank holding one question used by both modes:

```json
{
  "schemaVersion": 1,
  "kind": "questionBank",
  "title": "Winter night",
  "questions": [
    {
      "id": "snow-sides",
      "prompt": {
        "text": "How many sides does a typical snowflake have?",
        "media": [
          { "type": "image", "url": "https://example.org/flake.png", "alt": "A snowflake" }
        ]
      },
      "answer": { "text": "Six", "acceptedAnswers": ["6"] },
      "hostNotes": "Hexagonal symmetry."
    }
  ],
  "modes": {
    "categoryGrid": {
      "columns": [
        {
          "id": "science",
          "title": "Winter Science",
          "cells": [{ "label": "100", "points": 100, "questionId": "snow-sides" }]
        }
      ],
      "rules": { "wrongAnswerLockout": true, "wrongAnswerPenalty": "none" }
    },
    "pubQuiz": { "questionOrder": ["snow-sides"], "pointsPerQuestion": 1 }
  }
}
```

### Shared bank and per-mode layouts

| | Category Grid | Sequential Quiz |
| --- | --- | --- |
| Layout key | `modes.categoryGrid` | `modes.pubQuiz` |
| Layout holds | Columns, tiles (label, points, question ID), grid rules | Question IDs in play order, points per question |
| Starts from | `emptyBank()` (5 columns by 5 rows, values 100 to 500, title "Category Grid") or `sampleBank()` | `emptyQuizBank()` (no grid, empty order, 1 point, title "Quiz") or `sampleQuizBank()` |
| Preflight (blocking) | `gridPreflight`: no teams, no category, ragged rows, duplicate question or category IDs, untitled category, unlabeled tile, missing question, a question on the grid twice, an unplayable question | `quizPreflight`: no teams, empty order, missing question, duplicate question IDs, an unplayable question |
| Preflight (warning) | Questions not on the grid | Repeated questions, questions not in the order, more than 40 teams |
| Ignores | `modes.pubQuiz` | `modes.categoryGrid` |

- The two layouts share `questions`. One question can be on a grid tile **and** in the quiz order, and the library shows both uses ("Grid: Winter Science 100", "Quiz #3"). Editing the question changes every use.
- A game runs one mode, so the unused layout is only carried along. Import and export keep both, which lets one file hold a grid and a quiz built from the same questions.
- Only questions that are on the grid or in the order are checked for problems. A question outside both can hold an unsafe link without blocking start, and it is never projected.
- A question is "unplayable" (`questionProblems`) when its prompt has neither text nor media, its answer text is empty, or any of its media has a problem (see the media table).
- The grid panel's **Load sample grid** replaces the **whole** bank, including the quiz order, and its confirmation says so when a quiz layout exists.

### Limits

| Limit | Value | Where |
| --- | --- | --- |
| Questions per bank | 200 | `GRID_LIMITS.maxQuestions` ([content.ts](../../src/utils/categoryGrid/content.ts)) |
| Quiz order length | 200 | `GRID_LIMITS.maxQuestions` (the schema), `QUIZ_LIMITS.maxQuestions` (the quiz panel) |
| Columns, rows per column | 8, 10 | `GRID_LIMITS.maxColumns`, `maxRows` |
| Prompt, answer and host notes text | 4,000 characters | `GRID_LIMITS.maxText` |
| Bank title, column title, tile label | 80 characters | `GRID_LIMITS.maxTitle` |
| Accepted wordings | 20 per answer, 200 characters each | `maxAccepted`, `maxAcceptedLength` |
| Points | 1 to 1,000,000 | `GRID_LIMITS.maxPoints` |
| Question ID | 1 to 64 characters | `idSchema` |
| Media per prompt or answer | 4 | `MEDIA_LIMITS.perBlock` ([media.ts](../../src/utils/media.ts)) |
| Media URL (and poster URL) | 2,048 characters | `MEDIA_LIMITS.url` |
| Image description (`alt`) | 1,000 characters | `MEDIA_LIMITS.alt` |
| Audio or video label | 200 characters | `MEDIA_LIMITS.label` |
| Transcript | 4,000 characters | `MEDIA_LIMITS.transcript` |
| Credit | 500 characters | `MEDIA_LIMITS.credit` |
| Start time | 0 to 86,400 seconds | `start` in [media.ts](../../src/utils/media.ts) |
| Whole draft | 1 MiB of compact UTF-8 JSON | `MAX_DRAFT_BYTES` ([modes.ts](../../src/utils/modes.ts)) |
| Library page size | 50 (the list grows by 50 on request) | `PAGE` in `QuestionLibrary` |

The text limits mean 200 maximal questions can exceed the 1 MiB draft limit; the save is then refused with the size and the limit.

### Media kinds

`mediaSchema` is a discriminated union on `type`. There are three types; GIFs are images flagged `animated`, and there is no direct video-file type (`type: "video"` fails the parse).

| Kind | Fields | Validation to start (`mediaProblems`) | How it is shown (`MediaBlock`) |
| --- | --- | --- | --- |
| Picture (`image`) | `url`, `alt`, `animated?`, `posterUrl?`, `credit?` | Safe https link; `alt` not empty; `posterUrl`, if present, a safe https link | `<img>` with `referrerPolicy="no-referrer"`, scaled to at most 18 rem tall (55% of the screen height on the large display). A failed load shows "Couldn't load" with Retry and Open original |
| GIF (`image` with `animated: true`) | Same | Same | Shows the poster (or a text placeholder with the `alt`) until **Play animation**; the button toggles to **Stop animation**. The editor sets `animated` for you when the link matches `.gif` (case-insensitive, at the end or before `?`) |
| Audio (`audio`) | `url`, `label`, `transcript?`, `startSeconds?`, `credit?` | Safe https link; `label` not empty | Native `<audio controls preload="none">`; seeks to `startSeconds` when metadata loads; muted in the editor preview; error shows Retry and Open original; "Plays from" the link's host |
| YouTube (`youtube`) | `url`, `label`, `transcript?`, `startSeconds?`, `credit?` | A link `youtubeId` recognises; `label` not empty | Nothing loads until **Load video**; then an iframe on `https://www.youtube-nocookie.com/embed/<id>?rel=0&playsinline=1[&start=N]`, sandboxed (`allow-scripts allow-same-origin allow-presentation allow-popups`) with `referrerPolicy="strict-origin-when-cross-origin"`; an "Open on YouTube" link goes to `youtube.com/watch?v=<id>` |

Every kind shows its `credit` under the item, and a `transcript` in a collapsed "Transcript" block (audio and YouTube). When a block has more than one item, `MediaBlock` shows numbered tabs, and only the selected item is mounted, so switching stops the previous one.

Link rules in [media.ts](../../src/utils/media.ts):

| Function | Rule |
| --- | --- |
| `safeMediaUrl(raw)` | Absolute, at most 2,048 characters, scheme `https:` only, no username or password, a hostname that contains a dot, and a **public host**: IP addresses (the URL parser also turns `2130706433` and `0x7f.1` into `127.0.0.1`), IPv6 literals, and names ending in `localhost`, `local`, `localdomain`, `internal`, `intranet`, `lan`, `home`, `arpa`, `corp` or `private` (a trailing dot is ignored) are refused. Returns the normalised URL, else `null`. `http:`, `data:`, `file:`, `javascript:`, relative links, `localhost` and bare hostnames are refused |
| `youtubeId(raw)` | Must pass `safeMediaUrl`. Accepts `youtu.be/<id>`, `youtube.com`, `www.youtube.com` and `m.youtube.com` with `/watch?v=<id>`, `/shorts/<id>`, `/embed/<id>` or `/live/<id>`, and `www.youtube-nocookie.com/embed/<id>`. The ID must match `^[A-Za-z0-9_-]{11}$`. Lookalike hosts (`youtube.com.evil.example`, `evil-youtube.com`) and playlist-only links are refused |
| `youtubeEmbedUrl(id, start?)` and `youtubeWatchUrl(id)` | Build the privacy-enhanced embed and the plain watch link from the ID, so only the ID from the pasted link is used and tracking parameters are dropped |
| `safeMediaList(list)` | Keeps only items with no `mediaProblems`; used by the projections |

## Flows

### Defence in depth for a media link

```mermaid
flowchart LR
  E["MediaEditor: shows mediaProblems once a link is typed"]
  S["saveDraft: mediaSchema checks shape and lengths only"]
  P["start: preflight blocks any problem on a used question"]
  J["Projection: safeMediaList drops bad items; prompt media only while open, answer media only once shown"]
  R["MediaBlock: re-checks with safeMediaUrl and youtubeId, then loads in the viewer's browser"]
  E --> S --> P --> J --> R
```

The server never fetches, proxies or stores media: each viewer's browser loads the link directly from its host (or YouTube), so there is no server-side request to forge, and the media host can see the viewers' addresses. The app's [Content-Security-Policy](./frontend.md#security-headers) allows images and audio from any `https:` host and frames only `youtube-nocookie.com`, and sends `Referrer-Policy: strict-origin-when-cross-origin` (images also set `referrerPolicy="no-referrer"`). Nothing checks that a link's file type matches its kind (an audio link may point at any HTTPS resource).

### Import and export

```mermaid
sequenceDiagram
  participant H as Host
  participant B as BankJson
  participant P as Panel (grid or quiz)
  participant R as saveDraft

  H->>B: Open Import or export
  B-->>H: Bank as pretty-printed JSON in a text box
  H->>B: Paste or edit JSON, press Import
  B->>B: JSON.parse, then bankSchema.safeParse
  alt invalid
    B-->>H: "That isn't valid JSON" or up to 5 "path: message" issues
  else valid
    B->>P: onImport(parsed bank)
    P->>P: Replace the local draft, mark it dirty
    H->>P: Save
    P->>R: saveDraft { draft, expectedRevision }
    R-->>P: ok, or invalidContent, size error or draftConflict
  end
```

- **Export** has no download or copy button: the text box is the export, and the host copies it. The box keeps what was typed, so **Show current bank** refreshes it with the bank as edited since.
- **Import replaces the whole bank**, not just the questions; nothing is merged. It changes only the browser's local draft until **Save**, where the server parses it again (`parseDraft`) and applies the 1 MiB limit and the revision check.
- The quiz panel adds an empty `pubQuiz` layout (no questions, 1 point) when the imported bank has none. The grid panel does not add a grid: importing a quiz-only bank leaves an empty grid, and preflight then blocks start ("Add at least one category").
- Ranked Answers has its own import box for its content shape; it does not accept a question bank.

### Library operations

The library editor calls the pure functions in [library.ts](../../src/utils/questionBank/library.ts), then passes the new bank to the panel's `update` (which marks the draft dirty).

| Operation | Function | Rule |
| --- | --- | --- |
| List uses | `questionUses` | Every grid tile (column, row, label) and every quiz position that names the question. `describeUse` renders "Grid: Winter Science 100" or "Quiz #3" |
| New question | `addQuestion` | Fresh ID from `nextQuestionId` (`q1`, `q2`, ... skipping question and category IDs). Refused at 200 (`libraryFull`) |
| Duplicate | `duplicateQuestion` | Copies with a fresh ID. Refused at 200 |
| Delete | `deleteQuestion` | Refused while the question is used (`questionInUse`); the editor confirms first |
| Rename ID | `renameQuestion` | Updates every tile and quiz position that names it. Errors: `invalidId` (pattern or 64 characters), `idTaken`, `questionNotFound` |
| Remove a tile, row, category or quiz position | `pruneBlankUnused` | Questions that were written are kept as unused; only blank unused ones (`isBlankQuestion`: no text, media, wordings or notes) are dropped |
| Search | `matchesSearch` | Case- and accent-insensitive over ID, prompt, answer, host notes and accepted wordings |
| Pick | `pick` prop of `QuestionLibrary` | "Use for this tile" in the grid panel (refused if already on the grid or on that tile), "Add to quiz" in the quiz panel (refused if already in the order or the quiz is full) |

`QuestionLibrary` filters by All, Unused and Used. `QuestionEditor` is shared by both panels and the library; its "Also accept" field is comma-separated, so a wording cannot contain a comma when typed there (JSON import can).

### Copying a bank into a game

| Path | What is copied | Result |
| --- | --- | --- |
| New game with a mode | `createGame` builds the draft: grid rules on `emptyBank()` or `sampleBank()` (`withGridRules`), or `pointsPerQuestion` on `emptyQuizBank()` or `sampleQuizBank()` (`withQuizPoints`); parsed with `bankSchema` | A `GameMode` row with `status` `draft` and `draftRevision` 1, created in the game's creation transaction |
| Duplicate game | `copiedModeDraft` takes `content` if the source mode started, else `draft`, and re-parses it (`bankSchema` for the grid and quiz, `contentSchema` for Ranked Answers). An unknown kind or unreadable content is left behind | A new lobby game with a `draft` row, `draftRevision` 1; state, history and team answers are not copied |
| Import | `BankJson`, as above | Replaces the panel's draft until saved |
| Start | `startModeSession` | `content = draft`, frozen |

## Rules and invariants

- **One bank per game, in `GameMode`.** Nothing about questions lives outside the `GameMode` row; deleting the game deletes its bank.
- **The frozen `content` is what is played and projected.** Editing the draft afterwards is refused (`modeAlreadyStarted`); the library panel is only shown while the mode is `none` or `draft`.
- **Hidden fields stay on the server.** `projectGrid` and `projectQuiz` ([projection.ts](../../src/utils/categoryGrid/projection.ts), [projection.ts](../../src/utils/sequentialQuiz/projection.ts)) build explicit fields: `hostNotes` and `acceptedAnswers` are never copied, prompt media is sent only while the clue or question is open, and answer media only once the answer is shown. The grid engine tests pin this ("only sends a clue's media while it's open").
- **Unsafe media never reaches a player.** It is blocked at start, dropped by `safeMediaList`, and refused again by `MediaBlock`.
- **Library edits are pure.** They return a new bank and never touch the server; the server sees them only through `saveDraft`.
- **IDs are references.** Tiles and the quiz order name questions by ID, so the schema alone does not prove a layout is consistent; preflight does (missing question, duplicate IDs).

## Errors and edge cases

- **Invalid import:** nothing changes; the text box shows `That isn't valid JSON.` or the first 5 schema issues as `path: message`.
- **Invalid or oversized save:** `invalidContent` (`BAD_REQUEST`) with up to 10 issues, or the size message ("it's N KB and the most is 1,024 KB"). See [game-kit.md](./game-kit.md#errors-and-edge-cases).
- **Another host saved first:** `CONFLICT` and the `DraftConflict` choices, see [game-kit.md](./game-kit.md#saving-a-draft).
- **Start refused:** `preflightBlocked` lists the problems; the panel shows the first 8.
- **Start time above 86,400** in the editor's number box (it has a minimum but no maximum) fails the save with a schema issue.
- **Library full or question in use:** the library shows the `LibraryError` message instead of changing the bank.
- **Transcript and poster:** `transcript` and `posterUrl` have no fields in `MediaEditor`; they can be set only by importing JSON. They are validated and shown like the other fields.
- **Private or numeric hosts:** `safeMediaUrl` refuses IP addresses and private-network names (table above), so a question cannot make viewers' browsers probe their own network by address. It is not an allow-list: any other public https host passes, a public name can still be pointed at a private address in DNS, and a link saved before this rule that is now refused fails preflight until it is replaced.

## Changing this subsystem

- [ ] **Bank format:** changing a field, limit or the version in [content.ts](../../src/utils/categoryGrid/content.ts) changes the format that hosts export and keep as backups. Stored `content` of games already started must still parse, because `publicGameModeView` hides a mode whose content no longer parses. If you add a version, write the migration (none exists) and update `copiedModeDraft` and `BankJson`'s message.
- [ ] **Media types or link rules:** update [media.ts](../../src/utils/media.ts), `MediaEditor`, `MediaBlock` (which re-validates), and [media.test.ts](../../tests/unit/utils/media.test.ts). Keep the three layers in step (editor, preflight, projection). A new media kind or host also needs a source in the Content-Security-Policy ([frontend.md](./frontend.md#security-headers)).
- [ ] **Limits:** update `GRID_LIMITS` or `MEDIA_LIMITS`, the `QUIZ_LIMITS` copy for the quiz panel, the input `maxLength` attributes in the editors, and the table above; check the 1 MiB draft limit ([game-kit.md](./game-kit.md)).
- [ ] **Library behaviour:** [library.ts](../../src/utils/questionBank/library.ts) with [library.test.ts](../../tests/unit/utils/questionBank/library.test.ts); the browser flow is in [captainsAndLibrary.spec.ts](../../tests/e2e/captainsAndLibrary.spec.ts).
- [ ] **What players see:** the two projections and their privacy tests in the grid and quiz engine tests, then the mode pages in [game-flow](../game-flow/category-grid-mode.md).
- [ ] **Help:** the media section of `src/help/articles/category-grid.md` and the library notes in `sequential-quiz.md` (see [help-system.md](./help-system.md)).
- [ ] **Copy paths:** `createGame`, `duplicateGame` and `copiedModeDraft` in [gameService.ts](../../src/server/games/gameService.ts) ([game-lifecycle.md](./game-lifecycle.md)).
- [ ] **Database:** the bank is JSON inside `GameMode`, so a format change needs no migration, but a change to those columns does ([database.md](../database.md#gamemode)).
