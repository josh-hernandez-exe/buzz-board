# Ranked Answers mode

Ranked Answers is a family-feud style game mode with configurable turn selection, possession, board strikes, speaker rotation, face-offs, scoring and steals. Every style supports at least two teams; **Classic feud** supports 2–8. Hosts choose rules when creating the game or edit them before starting ([the rule space](./ranked-answers-rules.md)). How to use it is in the [Ranked Answers Help article](../../src/help/articles/ranked-answers.md).

System docs: [Game Kit](../systems/game-kit.md) (runner, undo, handoff), [Scores and scoreboard](../systems/scores-and-scoreboard.md), [Buzzer](../systems/buzzer.md) (the buzz race), [Live updates](../systems/live-updates.md), [Database](../database.md#gamemode).

It runs on [Game Kit](../systems/game-kit.md). One `GameMode` row per game stores the draft, frozen content, state, undo history and step. For deployment rollback, follow the [migration and fallback procedures](../vercel-migration-plan.md#5-fallback-procedures); an older application must be checked for compatibility with the current database.

## How a game plays

Owners and co-hosts (`runGame`) prepare boards on **Ranked Answers**. Starting the mode takes that tab's host to **Play**. A fixed turn or buzz race puts a turn card beside the board (above it on a phone). The card is kept short so one host can read it at a glance: a title line (whose turn, or the play style and cycle), the same "Bo from Team 3 buzzed in." notice with avatar that players see (or **Called by host**), one muted line of facts (strikes, miss penalty, streak), the team roster with the captain and who has answered marked, the **Speaker** select and the judging buttons. Rarely used rulings sit behind **Duplicate…**, and a **Help** link opens [Reading the turn card](../../src/help/articles/ranked-answers.md#reading-the-turn-card) instead of explaining each control on the card. Tap a hidden row to judge and score once; a revealed row is read-only. Use the separate duplicate ruling for a repeat. Above the board, a miniature scoreboard shows each team's score and one word for where it stands on this board: **Answering**, **Buzzed in**, **#1 in line**, **Played**, **Out**, the face-off parts, or **Not playing** (the [Help article](../../src/help/articles/ranked-answers.md#team-scores-on-the-desk) lists them). It reads the shared board and buzzer, so it tells a team that has played this cycle apart from one struck out, which the players' buzzer state can't. Players and the display see who may buzz on their team cards, so their status line just says **Buzz in to answer!**, **Wait for the host to open the buzzer.** or who has the floor. Open or close a race, call a team, pass and undo without switching tabs. **More board actions** holds early closure, void and handoff. Players and the anonymous display get the read-only board, never the host's hidden rows or speaker checklist.

```mermaid
flowchart LR
    A["Set up rules and boards (draft)"] --> B["Start Ranked Answers: boards locked"]
    B --> C["Show this board"]
    C --> D["Play the board: buttons follow the style"]
    D --> E["Board closed, scores updated"]
    E -->|"Reveal remaining answers, 0 points"| E
    E -->|"next board"| C
    E -->|"Finish Ranked Answers"| F["Finished"]
    D -->|"Close board, or Void this board"| E
```

Within a board the controls follow the engine's phase, which differs by play style. The host desk shows only the buttons that fit the current phase (`faceOff`, `playOrPass`, `control`, `steal`, `turns`, `race`, `open`, `allPlay`, then `closed`). Once the host ticks **Single-key shortcuts** (off by default, per browser), press **1**–**9** (and **0** for the tenth row) where answer buttons are shown to reveal that answer, and **X** for a miss.

**Classic feud** (`faceOffLadder`): face-off, play or pass, answers and strikes, then a steal. With the face-off set to **None**, teams take turns playing whole boards and the face-off is skipped.

```mermaid
flowchart TD
    S["Show this board"] --> F["Record face-off: both answers"]
    F -->|"no winner: record it and run it again"| F
    F -->|"winner, passing allowed"| P["Winner plays or passes"]
    F -->|"winner, no passing"| C
    P --> C["Playing team answers or takes a strike"]
    C -->|"every row found"| X["Board closed: bank to the playing team"]
    C -->|"strikes reached, steals allowed"| T["Record steals: other teams answer once"]
    C -->|"strikes reached, no steals"| X
    T --> Y["Board closed: bank to the best steal, other steals score their row"]
```

```mermaid
sequenceDiagram
    actor Host
    participant App as Buzz Board
    actor Room as Players and display
    Host->>App: Show this board
    App-->>Room: prompt and hidden rows
    Host->>App: Record face-off
    App-->>Room: found rows revealed, bank grows
    Host->>App: Play or pass
    loop until cleared or out of strikes
        Host->>App: tap the answer, or Strike
        App-->>Room: row revealed or strike shown
    end
    Host->>App: Record steal
    App-->>Room: bank awarded, scores updated
```

**Round robin and pass-along** (turn styles): one team answers at a time. Round robin defaults to one guess; pass-along defaults to keeping the floor until a miss. With no eliminations, either board closes when all rows are found or the configured cycles run out. Only fixed and buzzer round robin offer early closure after a cycle with no new row. Pass-along ignores that flag even if an old pack retained it. For fixed streaks with early closure, choose Round robin and **Keep the floor on a correct answer**.

```mermaid
flowchart TD
    S["Show this board"] --> T["Current team answers"]
    T -->|"row found"| F["Team scores the row"]
    T -->|"wrong, pass or repeat"| M["0 points, or the miss penalty"]
    F --> E{"All rows found, turns used up or empty round?"}
    M --> E
    E -->|"No: next team (pass-along stays after a find)"| T
    E -->|"Yes"| X["Board closed"]
```

**Buzz race:** every guess is a new race. The board judgment also settles the phone buzzer. A hit does not reopen it: the host starts the next race. **Buzzer round robin** instead reopens to teams that still owe a turn this cycle, unless a streak keeps the floor. Both support host calls, technical buzz resets and passes. The host desk keeps the original buzzer's name through a streak, even when a different teammate speaks or the desk reloads. Speaker selection and the participation checklist are not on the public display.

**Buzz in and keep answering** is the fair rotation's streak preset, not a separate mode. Unlike the one-guess rotation, every board begins with phones closed. With either rotation the host can correct **Team answering**; the new team holds the floor immediately. The displaced team keeps its points and remains eligible, since a correction is neither a pass nor a strike. No team already out or finished this cycle can be called back in.

```mermaid
flowchart LR
    S["Show question; phones closed"] -->|"Open buzzer"| R["Eligible teams race"]
    R -->|"First valid buzz"| T["Team answers"]
    T -->|"New row: score it"| T
    T -->|"Miss or pass; teams and rows remain"| R
    T -->|"Last row found or all teams out"| E["Board closed"]
```

In contrast, the **plain Buzz race** loop is:

```mermaid
flowchart TD
    S["Show this board"] --> B["Open buzzer: teams buzz"]
    B --> W["Host picks who buzzed (pre-filled) and records the answer"]
    W -->|"row found"| R["Team scores the row"]
    W -->|"wrong"| L["Team sits out if the rule says so"]
    R --> E{"All rows found?"}
    E -->|"No"| B
    E -->|"Yes"| X["Board closed"]
    L --> N{"Every team sitting out?"}
    N -->|"No"| B
    N -->|"Yes, until the next find: lockouts clear"| B
    N -->|"Yes, after strikes"| X
```

**Open answering and all-play:** no turns. In open answering any team can answer at any time and the host taps every team that got each row. In all-play the host records each team's answer for the round, then reveals them together.

```mermaid
flowchart TD
    S["Show this board"] --> O{"Style"}
    O -->|"Open answering"| A["Tap every team that got it, then the answer"]
    O -->|"All-play"| B["Record each team's answer, then Reveal round"]
    A --> C{"All rows found?"}
    B --> D{"All rows found or last round?"}
    C -->|"No"| A
    D -->|"No"| B
    C -->|"Yes"| X["Board closed"]
    D -->|"Yes"| X
    A -->|"Close board"| X
```

Mistakes: **Undo last action** takes back the last step and its points (a shown row stays shown, for 0 points); **Void this board** takes back every point the board gave or took and can't be played again; **Close board** ends a board early. **Practice** boards never change scores and **spare** boards run tie-breaks between chosen teams.

## Implementation

| Part                  | Where                                                                                                                                  | Notes                                                                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content and preflight | [content.ts](../../src/utils/rankedAnswers/content.ts)                                                                                    | Zod schema shared by server and editor. Drafts may be unfinished; preflight lists what blocks starting and what's worth knowing.                                                |
| Engine                | [engine.ts](../../src/utils/rankedAnswers/engine.ts)                                                                                      | Pure reducer: (state, host action) → (state, points). Handles team turns, buzzer or secret face-offs, practice and spare boards, tie-breaks and undo. |
| Public projection     | [projection.ts](../../src/utils/rankedAnswers/projection.ts)                                                                              | What players and the display get: hidden rows carry no text and no points.                                                                                                      |
| Service and API       | [rankedAnswersService.ts](../../src/server/modes/rankedAnswersService.ts), [rankedAnswers.ts](../../src/server/api/routers/rankedAnswers.ts) | Owner and co-host only (`runGame`). Each action runs under the game lock and awards points through the shared score writer in the same transaction.                             |
| Host desk             | [RankedAnswersPanel](../../src/app/_components/client/RankedAnswersPanel/index.tsx)                                                       | Editor (rules, boards, per-answer points, multipliers, sample boards, JSON import/export, live preflight), then step-by-step controls with the hidden answers shown in italics. |
| Board                 | [RankedAnswersBoard](../../src/app/_components/client/RankedAnswersBoard/index.tsx)                                                       | On the player's Buzzer tab, large on the audience display, and as a preview on the host desk.                                                                                   |
| Sample                | [sample.ts](../../src/utils/rankedAnswers/sample.ts)                                                                                      | Invented holiday boards: practice, three main (one 2×) and a spare.                                                                                                             |

## Safety properties

- **No early reveal:** hidden answers never leave the server except to owners and co-hosts.
- **Board and scoreboard agree:** each action changes the board and the scores in one transaction.
- **No double actions:** a retried request is applied once. Two hosts acting on the same screen state: only the first counts, and the other gets "Another host changed the board first". The host desk advances its own step immediately, so quick clicks don't trip this.
- **Undo is honest:** it takes back the points, but an answer already shown stays shown, for 0 points, so it can't be scored again.
- **Score history is bounded by mode actions:** whenever a mode changes scores, Game Kit clears the manual scoreboard's undo/redo stack. Use the mode's undo for its actions; manual score changes made afterwards remain undoable until the next mode score change.
- **One-way exit:** **Use basic controls** ends the mode for good. Players, chat and scores stay; boards can't be edited or restarted in that room.
- **Game status:** starting the mode moves the game from `lobby` to `running`, as opening the buzzer does.
- **Captains:** the optional [captains-only rule](./team-captains.md) controls who can buzz. Ranked Answers outcomes are still recorded by the host, not submitted through an answer box.

## Evidence

- [engine.test.ts](../../tests/unit/utils/rankedAnswers/engine.test.ts): replays the [reference model's worked examples](./ranked-answers-reference.md) through the real engine for the original styles. Also covers face-off rules, rotation, refusing a steal from the playing team, practice and double-points boards, tie-break teams, leftovers, closing early and undo. Additional styles and options are covered in [variants.test.ts](../../tests/unit/utils/rankedAnswers/variants.test.ts).
- [rankedAnswers.test.ts](../../tests/integration/rankedAnswers.test.ts) (real PostgreSQL and Redis):
  - draft conflicts; preflight refusal; a style that doesn't fit the team count;
  - moderators and players refused the host view;
  - a full Classic feud board with exact scores, and no hidden answer text in player or public state at any point;
  - practice and 2× boards;
  - concurrent retries and a stale screen (applied once);
  - undo returning points while keeping the row shown;
  - face-off ladder simultaneous steals;
  - ending the mode.
- [rankedPresets.test.ts](../../tests/integration/rankedPresets.test.ts) (real PostgreSQL and Redis): plays every preset with three teams and real phones, as the Help article's method table describes it: who answers, whether the phones buzz, and what a right and a wrong answer do. Also checks that captains-only applies to a buzzer method. The [rules doc](./ranked-answers-rules.md#presets-and-what-tests-each-one) lists every preset's tests.
- [rankedAnswers.spec.ts](../../tests/e2e/rankedAnswers.spec.ts) (browser):
  - the host loads sample boards, saves, starts and runs a Classic feud face-off, play, strikes and a steal;
  - the player page, combined audience display and Questions view show each answer only once revealed; players can expand **Scores** for the desk's live team labels without seeing the desk's hidden answers;
  - the bank and status line update live, and the score lands on the scoreboard.
- See [testing](../testing.md) for validation commands and optional responsiveness measurements.

## Current limitations and future work

- **Timers:** pacing (seconds to consult and answer) is up to the host; the engine doesn't run clocks.
- **Typed answers:** Ranked Answers players say answers aloud or post in team chat, and the host records them. Extending the quiz's typed-answer support to this mode is a [future proposal](./typed-answers-exploration.md), not current behavior.
- **Load:** the load runner exercises the shared buzzer, scores and chat, not a full Ranked Answers session. Mode-specific load measurements are still needed.
