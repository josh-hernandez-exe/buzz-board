# Ranked Answers: the rule space

Ranked Answers ("family-feud style") has been played many ways: on TV, in classrooms, at parties, over video calls and with dozens of teams. This page lists **every dimension the rules can vary along**, what Buzz Board implements for each, and the variants left out (with why). The engine is in [engine.ts](../../src/utils/rankedAnswers/engine.ts), the options in [content.ts](../../src/utils/rankedAnswers/content.ts), and players and hosts read about them in the [Help article](../../src/help/articles/ranked-answers.md).

The host chooses the rules **when creating the game** (or later, on the host desk, until Ranked Answers starts). They pick a **preset** and can then change any option. Presets are only starting points: a preset is a set of option values, and the editor shows "Custom rules" once an option differs from every preset.

Changing a rotation's board-strike limit also makes it custom. Selecting its preset again restores that preset's limit; it does not preserve a custom no-elimination setting.

System docs: [Game Kit](../systems/game-kit.md), [Scores and scoreboard](../systems/scores-and-scoreboard.md), [Buzzer](../systems/buzzer.md) (the buzz race). How a game plays, step by step, is in [Ranked Answers mode](./ranked-answers-mode.md#how-a-game-plays).

Only the options that matter for the chosen style are shown in the editor (`optionsFor`), so sections 2–6 below apply to one style family each:

```mermaid
flowchart TD
    S{"Play style (section 1)"} --> F["Classic feud: face-off, pass, scoring, strikes, steals (sections 2 and 3)"]
    S --> T["Round robin, pass-along: turns per team; empty round for round robin (section 4)"]
    S --> R["Buzz race: lockout, and strikes with after-strikes (section 5)"]
    S --> A["All-play: rounds per board, shared answers (section 6)"]
    S --> O["Open answering: shared answers (section 6)"]
    F --> C["Every style: points, multiplier, target score, practice and spare boards (section 7)"]
    T --> C
    R --> C
    A --> C
    O --> C
```

The miss penalty (section 7) is offered for every style except all-play.

## 1. Who answers when (the play style)

This decides the shape of a board. Every other option hangs off it.

| Style | Teams | Flow | Built |
| --- | --- | --- | --- |
| **Open answering** | 2–50 | No turns: any team answers any time; the host reveals a row and credits every team that got it | Yes; default suggestion |
| **Classic feud** (`faceOffLadder`) | 2–8 | The TV format: with two teams, the show exactly; with more, a rotating pair faces off each board → play or pass → the playing team answers until it clears the board or strikes out → steal | Yes |
| Classic, two teams only | 2 | The TV show exactly | **Merged into Classic feud** (two-team games are supported, though most have more teams). Classic feud plays it identically with two teams; drafts or games saved with the old style load as Classic feud |
| **Round robin** | 2–12 | One answer per team per turn, rotating; starting team rotates per board | Yes |
| **Pass-along** | 2–12 | A team keeps answering until it misses, then the next team takes over | Yes |
| **Buzz race** | 2–50 | Every answer is a buzzer race: first to buzz answers; a hit scores, a miss locks the team out | Yes |
| **Buzzer round robin** (`buzzRotation`) | 2–50 | Each fresh race is among teams that haven't played or passed this cycle. A strikeout lasts for the whole board. | Yes |
| **All-play** | 2–50 | Every team answers privately at once each round; reveal together | Yes |
| Bracket tournament | 4–16 | Pairs play classic matches, winners advance | No: needs a bracket screen and seeding; head-to-head pairs plus the scoreboard covers a casual version |
| Fast money / bonus round | 1–2 players | One player answers five boards against a clock; a second player can't repeat answers; reach a target | No: it needs per-player timed input, which is a typed-answers feature. See [typed answers exploration](./typed-answers-exploration.md) |

### Presets, and what tests each one

Hosts start from one of eleven presets (`PRESETS` in [content.ts](../../src/utils/rankedAnswers/content.ts)). The [Help article's method guide](../../src/help/articles/ranked-answers.md#which-rules-should-i-choose) compares them for hosts: who answers, whether phones buzz, what a right and a wrong answer do, and when to pick each. Keep that table, the preset summaries and this table in step.

Every preset is played by the randomised [fuzz.test.ts](../../tests/unit/utils/rankedAnswers/fuzz.test.ts) and checked valid at its smallest team count in [variants.test.ts](../../tests/unit/utils/rankedAnswers/variants.test.ts). [rankedPresets.test.ts](../../tests/integration/rankedPresets.test.ts) plays each one through the real routers and phones exactly as the Help table describes it; a new preset doesn't compile until it has a scenario there.

| Preset | Rules it sets | Engine (unit) | API and phones (integration) | Browser (e2e) |
| --- | --- | --- | --- | --- |
| **Open answering** (`open`) | `open`, shared rows score in `full` | fuzz, variants | rankedPresets | [categoryGrid.spec.ts](../../tests/e2e/categoryGrid.spec.ts) (three teams, several on one row) |
| **Classic feud** (`classic`) | `faceOffLadder`, buzzer face-off, everyone steals | fuzz, [engine.test.ts](../../tests/unit/utils/rankedAnswers/engine.test.ts) | rankedPresets (phone face-off), [rankedAnswers.test.ts](../../tests/integration/rankedAnswers.test.ts) | — |
| **Classic feud, head-to-head** (`headToHead`) | `faceOffLadder`, the opponent steals | fuzz, variants | rankedPresets, rankedAnswers | [rankedAnswers.spec.ts](../../tests/e2e/rankedAnswers.spec.ts) |
| **Take turns, no face-off** (`noFaceOff`) | `faceOffLadder`, no face-off, everyone steals | fuzz, variants | rankedPresets | — |
| **Round robin** (`roundRobin`) | `roundRobin`, one guess | fuzz, variants | rankedPresets, [rankedEventScript.test.ts](../../tests/integration/rankedEventScript.test.ts), [rankedBuzzer.test.ts](../../tests/integration/rankedBuzzer.test.ts) (speaker check) | [rankedEventScript.spec.ts](../../tests/e2e/rankedEventScript.spec.ts) |
| **Pass-along** (`passAlong`) | `passAlong`, streak | fuzz, variants | rankedPresets | — |
| **Buzz race** (`buzzRace`) | `buzzRace`, sit out until the next find | fuzz, variants | rankedPresets, rankedAnswers, rankedBuzzer (first-buzz and queue) | [rankedRules.spec.ts](../../tests/e2e/rankedRules.spec.ts) (queued phones) |
| **Buzzer round robin** (`buzzRotation`) | `buzzRotation`, one guess, out after 1 miss | fuzz, variants | rankedPresets, rankedBuzzer (first-buzz and queue, simultaneous taps) | — |
| **Buzz in and keep answering** (`buzzStreak`) | `buzzRotation`, streak, out after 1 miss | fuzz, variants | rankedPresets, rankedBuzzer (first-buzz and queue) | rankedRules.spec (four teams, phones) |
| **All-play** (`allPlay`) | `allPlay`, `full` | fuzz, engine, variants | rankedPresets | — |
| **All-play, unique answers only** (`uniqueAnswers`) | `allPlay`, `uniqueOnly` | fuzz, variants | rankedPresets | — |

[rankedPresets.test.ts](../../tests/integration/rankedPresets.test.ts) also checks that captains-only still applies in a buzzer method: a teammate's tap is refused without claiming or closing the floor.

## 2. How the playing team is chosen (face-off styles)

| Option | Values | Notes |
| --- | --- | --- |
| **Face-off** | `buzzer` (first to buzz answers; the top remaining row wins at once, otherwise both answer and the higher row wins, a tie going to the first to buzz), `secret` (both answer, higher row wins), `none` (the playing team rotates board by board) | With the buzzer, the host desk pre-selects whoever holds the buzz. If nobody finds a row, or (secret) both give the same row, nobody wins: record it and run the face-off again. Rows found in a failed face-off stay shown and are already scored, so repeating one is a miss |
| **Face-off winner** (`allowPass`) | play or pass, always play | Passing is the TV rule; some hosts drop it to keep things moving |
| Pairing (3 or more teams) | rotating pairs | Fixed by the engine: pairs rotate so every team faces off equally (preflight warns when boards don't divide evenly) |

## 3. Where points go while a team plays (face-off styles)

| Option | Values | Notes |
| --- | --- | --- |
| **Points while playing** (`scoring`) | `bank` (rows build a bank paid to the board's winner), `direct` (each row scores for whoever found it, face-off rows included) | Direct is gentler: a team that strikes out keeps what it found |
| **Strikes** | 1–5 | 3 is the TV rule |
| **Steal by** (`stealBy`) | `opponent`, `everyone`, `none` | Default: everyone, so the whole room plays every board (the "head-to-head" preset uses opponent). `none` ends the board at the last strike; the playing team keeps the bank |
| **Steal reward** (`stealReward`) | `bankPlusRow` (TV), `rowOnly` (the playing team keeps the bank) | Hidden with direct scoring, where there's no bank to win |
| **Several correct steals** (`stealWinner`) | `bestRow` (highest row takes the bank; other correct steals score their own row), `allCorrect` (every correct stealer takes the bank) | Only shown when everyone steals |

## 4. Turn styles

| Option | Values | Notes |
| --- | --- | --- |
| **Answers or turns per team** (`turnCycles`) | 1–4 | Fixed rotation cycle limit. If strikes leave a sole survivor, it may continue beyond that limit. The optional empty-cycle stop still applies. |
| **Possession** (`possession`) | `oneGuess`, `streak` | Independent of whether teams take turns in fixed order or race for the floor. Pass-along defaults to a streak; one streak consumes one turn. |
| **Team strike limit** (`teamStrikeLimit`) | `null`, or 1–5 | Below the limit a miss yields the turn. At the limit the whole team sits out until a new board. Passing gives up the turn without a strike or penalty. |
| **Rotate speakers** (`rotateSpeakers`) | off by default | The host selects who spoke; a buzz is not a speaking turn. The board keeps a private judged-speaker history restored by undo. The host can skip, repeat or omit a speaker without changing captains. |
| **A full round with no new answer** (`endOnEmptyCycle`) | keep going (default), closes the board | A completed cycle with no new row closes the board when enabled. |

## 5. Buzz race

| Option | Values | Notes |
| --- | --- | --- |
| **After a wrong answer** (`raceLockout`) | `untilNextFind`, `afterStrikes` (uses **Strikes** as misses per team per board), `none` | If every team is locked out "until the next find", everyone gets another go; if everyone has struck out, the board closes |

The host judges once: the score, board and physical buzzer change in the same game transaction. Phone eligibility is checked on the server for first-buzz and queue, not merely in the host's picker. A fresh race never promotes a stale buzz from the previous window. A right answer in plain Buzz race leaves the buzzer closed until the host chooses **Open buzzer**. A board strikeout still applies after reopening, another team's find, reconnecting or starting a new cycle. The board closes when everybody strikes out.

For a four-team streak event, choose **Buzz in and keep answering** (`buzzRotation`, `possession: streak`, one board strike). Set your desired rank points and miss penalty. Showing the question doesn't open the phones: the host opens the first race. C can find two rows in one turn, miss, and keep both scores; A can buzz, B can pass by host call, then D can buzz. A team that didn't buzz hasn't used its turn. **Team answering** can correct possession without consuming a turn or moving any points, but cannot select a struck-out or already-played team. Choose the **Buzzer round robin** preset instead for one guess per turn and an automatic first opening. Speaker rotation is independent.

## 6. All-play and open answering

| Option | Values | Notes |
| --- | --- | --- |
| **Rounds per board** | 1–8 | |
| **Same row found by several teams** (`sharedAnswers`, all-play and open answering) | `full` (each scores it), `split` (points divided, rounded down), `uniqueOnly` (nobody scores a shared row, "Scattergories" style) | The row is revealed either way, so it can't be scored later |

## 7. Points and the end of the game

| Option | Values | Notes |
| --- | --- | --- |
| **Points by rank** | positive, strictly decreasing, up to 10 | Default 30/25/20/15/10/8/5/2 |
| Per-board / per-answer points | survey counts or custom values | On each board. Give every answer points or none; a row can't be worth more than the one above it |
| **Multiplier** | game-wide, and per board | "Double points" final boards |
| **Points lost for a miss** (`missPenalty`) | 0–1000 | Applies when one team alone was answering: a strike, a round robin or pass-along miss, a race miss, or an open-answering **Wrong** with one team chosen. Not in face-offs, all-play or steals. Practice boards never change scores |
| **Target score** | none, or a number | Shown on every board ("First to 300 points wins") and announced when reached. Informational: the host still finishes |
| Practice and spare boards | per board | Practice never scores; spare boards run tie-breaks between chosen teams |
| Clear-the-board bonus | — | No: the bank already rewards clearing; a host can add points by hand |
| Timers | — | No: pacing stays with the host, as in the rest of the app |

## Turn-order review

The engine was reviewed line by line and tested with randomised games ([fuzz.test.ts](../../tests/unit/utils/rankedAnswers/fuzz.test.ts)): every preset at several team counts, random legal and illegal host actions and random undos. After every step it checks:
- No row is revealed twice, and a shown row stays shown.
- Points awarded match the scores reported.
- The bank only holds banked rows.
- Nobody loses points without a penalty, and boards don't pay more than they're worth where the rules allow one payout.
- The turn and control teams are the ones the rotation says.
- From any state the host can close the board and finish.

A heavier run of about 27,000 games of up to 500 steps also passes. The review fixed:
- A repeated face-off answer that was already on the board could win the face-off.
- A deleted team could jam scoring and undo, and a team added after the start could never play.
- Undo could let a board whose answers had been seen be played again.

Fixed rotations are pinned by explicit tests:
- **Round robin:** order within a board; the first team moves on each main board, and practice or spare boards don't move it.
- **Classic feud:** every team faces off equally often, for 2 to 8 teams (with two, they face off every board).
- **No face-off:** every team plays the same number of boards.

## Compatibility

All new options are optional fields. Drafts and running games saved before them load unchanged, because `resolveRules` fills in each style's previous behaviour (for example the ladder's "everyone steals"). The original engine tests pass unmodified; [variants.test.ts](../../tests/unit/utils/rankedAnswers/variants.test.ts) covers every new option, [rankedAnswers.test.ts](../../tests/integration/rankedAnswers.test.ts) creates a game with rules chosen up front, duplicates it, and plays a buzz race through the API, and [rankedPresets.test.ts](../../tests/integration/rankedPresets.test.ts) plays every preset through the API.
