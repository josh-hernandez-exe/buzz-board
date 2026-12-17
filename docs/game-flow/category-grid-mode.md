# Category Grid mode

A jeopardy style grid: categories across the top, clues worth more as you go down. It runs on [Game Kit](../systems/game-kit.md), with a pure engine, a game-locked service, a public projection and a host desk tab. How hosts use it is in the [Help article](../../src/help/articles/category-grid.md).

System docs: [Game Kit](../systems/game-kit.md) (runner, undo, handoff), [Question bank and media](../systems/question-bank-and-media.md) (content, library, media), [Buzzer](../systems/buzzer.md) (the buzzer it mirrors), [Scores and scoreboard](../systems/scores-and-scoreboard.md), [Database](../database.md#gamemode).

## How a game plays

The host runs everything from the **Category Grid** tab; players watch the board on their Buzzer tab (and the audience display) and use the ordinary buzzer. Staff need `runGame`, so owners and co-hosts only.

**Open questions** shows the grid and open clue without score cards or chat. Audience grid tiles use a minimum height of 10% of the viewport, bounded between 3.5 and 5 rem, to leave room on shorter screens.

1. **Set up.** The host builds the grid (or presses **Load sample grid**, a 5 × 5 "Holiday trivia" board), fixes anything under preflight and starts it. Preflight also needs at least one team or player.
2. **Pick.** The team that holds the pick chooses a tile (the host taps it). The clue appears on every screen; its answer stays hidden.
3. **Buzz and judge.** The host opens the buzzer. Whoever buzzes is pre-filled in **Who answered?**; the host presses **✓ Correct: Team +N** or **✕ Wrong**.
4. **Show and move on.** A correct answer shows the answer at once. After a wrong one the clue stays open (the team is locked out if that rule is on, and loses the clue's value if the penalty rule is on) until someone gets it or the host presses **Nobody got it: show the answer**. **Back to the grid** returns to the board.
5. **Finish.** **Finish grid** (only from the board, with no clue open) ends the mode.

```mermaid
stateDiagram-v2
    [*] --> Board
    Board --> Open: pick a tile
    Open --> Open: Wrong
    Open --> Answered: Correct, or Nobody got it
    Answered --> Board: Back to the grid
    Open --> Board: Void this clue
    Answered --> Board: Void this clue
    Board --> Finished: Finish grid
    Finished --> [*]
```

Engine phases are `board`, `open` and `answered`, plus `finished`. A tile ends up **correct** (with the team that got it), **unanswered** or **void**; while it is on screen it is the **active** tile.

The grid action and the buzzer are separate calls, both made from the host's browser:

```mermaid
sequenceDiagram
    actor Host
    participant Desk as Host desk
    participant App as Buzz Board
    actor Players
    Host->>Desk: pick a tile
    Desk->>App: open the clue
    App-->>Players: clue appears
    Desk->>App: buzzer: Next question
    Host->>Desk: Open buzzer
    Players->>App: Buzz
    Host->>Desk: Correct for the team that buzzed
    Desk->>App: judge the clue (score and pick)
    App-->>Players: answer, score and tile result
    Desk->>App: buzzer: mark the entry correct
    Host->>Desk: Back to the grid
```

Keyboard (once the host ticks **Single-key shortcuts**; off by default): **C** Correct, **W** Wrong, **R** reveal the answer, **B** back to the grid.

## Choosing a game mode

- When creating a game, **Game** offers **Buzzer and scoreboard**, **Ranked Answers (family-feud style)**, **Category Grid (jeopardy style)** or **Sequential Quiz (pub-quiz rounds)**. A mode can also be set up later from its host-desk tab.
- A game runs one mode at a time (one `GameMode` row per game, with a `kind`). The desk shows the tab for the selected mode, or the available mode tabs before one is chosen.
- To switch before starting, use **Discard setup** on the other mode. **Duplicate** copies the mode's rules and content as a fresh draft.

## Implementation

| Part | Where | Notes |
| --- | --- | --- |
| Content | [content.ts](../../src/utils/categoryGrid/content.ts) | Shared Question Bank v1 shape (`schemaVersion`, `kind`, `title`, `questions`, `modes.categoryGrid.columns/rules`), with image/GIF, audio and YouTube media ([media.ts](../../src/utils/media.ts): HTTPS only, no credentials, exact YouTube hosts, privacy-enhanced embeds). Other layouts (`modes.pubQuiz`) are kept. Up to 8 categories × 10 rows (200 questions in a bank, tile values up to 1,000,000); rectangular. Preflight blocks empty titles, clues or answers, missing or repeated questions and ragged grids. |
| Rules | content.ts | `wrongAnswerLockout` (default on) and `wrongAnswerPenalty` (`none` default, or `clueValue`) |
| Engine | [engine.ts](../../src/utils/categoryGrid/engine.ts) | Pure reducer. Open a clue (the selecting team's pick) → judge right or wrong → reveal → back to the grid. A right answer scores and takes the next pick; an unanswered or voided clue leaves the pick where it was. Host can pass the pick (**Picks next**, including "Nobody (host picks)") in any phase except finished. A void takes back only that clue's points. |
| Projection | [projection.ts](../../src/utils/categoryGrid/projection.ts) | Closed tiles carry only label and points. A clue's text appears while it's open, and its answer only once shown. Accepted answers and host notes never reach players. |
| Service and API | [categoryGridService.ts](../../src/server/modes/categoryGridService.ts), [categoryGrid.ts](../../src/server/api/routers/categoryGrid.ts) | Owners and co-hosts only (`runGame`). Each action runs under the game lock with scores in the same transaction. Retries are applied once; a stale screen gets "another host changed it first". Teams deleted since are skipped, so they never block play or undo. |
| Host desk | [CategoryGridPanel](../../src/app/_components/client/CategoryGridPanel/index.tsx) | Grid editor (titles, values, clue, answer, accepted answers, notes, sample, JSON import/export, the shared question library, preflight), then the grid to pick from, the clue with its answer, **✓ Correct** / **✕ Wrong** pre-filled from whoever holds the buzz, **Nobody got it: show the answer**, **Back to the grid**, **Void this clue**, **Picks next**, **Undo last action**, and **Use basic controls** |
| Board | [CategoryGridBoard](../../src/app/_components/client/CategoryGridBoard/index.tsx) | On the player's Buzzer tab, large on the audience display, and on the desk |
| Sample | [sample.ts](../../src/utils/categoryGrid/sample.ts) | An invented 5 × 5 holiday trivia grid |

The grid and [Sequential Quiz](./sequential-quiz-mode.md) editors share a question library. One exported bank can contain both layouts; changing a library question changes every placement that uses it. Removing a placement keeps the written question available for reuse.

## Buzzer

The grid uses the game's buzzer; there's no separate one. With **Also update the buzzer** (on by default), each step is mirrored on the buzzer after the grid action succeeds. The mirroring is done by the host's browser as separate buzzer calls, not inside the grid's transaction, and only when the judged team is the one holding the buzz (marked "holds the buzz" in **Who answered?**); in queue mode that team also needs an answering entry. If a call fails or the host judges a different team, the buzzer isn't touched, and the host can fix it with the buzzer's own (undoable) controls.

| Grid step | Buzzer (queue mode) | Buzzer (first-buzz mode) |
| --- | --- | --- |
| Open a clue | **Next question**: nobody is locked out | Same |
| Right answer | The answering entry is marked **Correct** | **Next question** |
| Wrong answer, lockout on | The entry is marked **Wrong**; the next in line answers | Reopens for the other teams |
| Wrong answer, lockout off | The entry is **skipped**; the team may buzz again | Fresh question, reopened |
| Show answer, or void | **Close buzzer** | Same |

The host opens the buzzer after reading the clue; opening a clue does not open buzzing automatically. **Open buzzer** stays disabled while the clue's grid action and the **Next question** call it triggers are still pending, so that reset can't close a buzzer the host has just opened.

## Honesty rules

- **A clue that was shown can't be played again.** Undoing *opening* a clue marks the tile void.
- **A shown answer stays shown** across undo, so the host can re-judge (for example after crediting the wrong team).
- **Void** reverses exactly the points that clue gave or took, and gives the pick back.

## Evidence

- [engine.test.ts](../../tests/unit/utils/categoryGrid/engine.test.ts):
  - Sample validity and preflight, media accepted and unsafe media blocked, and media sent only while a clue is open.
  - Scoring and the pick, lockout and penalty, void, wrong-phase refusals.
  - Undo honesty and privacy of the projection.
  - 300 randomised games checking that seen clues stay used, seen answers stay seen, players never get an unshown answer, and totals equal replaying history.
- [categoryGrid.test.ts](../../tests/integration/categoryGrid.test.ts):
  - Creation with rules and sample, duplicate, and mutual exclusion with Ranked Answers.
  - Preflight refusal, and moderators and players refused.
  - Privacy of clue and answer in player and public state, scores, and the pick.
  - Retry applied once, stale screen refused, undo.
  - Void, and a deleted team never jamming undo.
- [categoryGrid.spec.ts](../../tests/e2e/categoryGrid.spec.ts) (browser): create from the dashboard, the desk opens on the grid, a clue is shown on screens, a buzzed team is wrong and locked out, the next buzz is right, the answer and score reach the display, and the tile shows who got it.

## Not supported

- **Uploads:** media is added by link only. File uploads would require a storage provider and a separate implementation.
- **Wagers / "daily doubles"**, a final round, and timers.
