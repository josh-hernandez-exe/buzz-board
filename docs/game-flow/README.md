# Game flow

How a game plays, from what hosts and players see and do. These pages are about gameplay and rules; how the code does it is in [systems](../systems/README.md), the tables are in [the database reference](../database.md), and who is allowed to do what is in [data and auth flows](../data-and-auth-flows.md). Players and hosts read the in-app [Help](../../src/help/articles/host-quickstart.md) instead; the pages here go deeper than Help and link back to it.

## The shape of a game

A host creates a game and shares its code. Players join with a nickname and no account. The host then runs questions with the buzzer, or with one of three game modes, and awards points. The audience display shows standings.

```mermaid
stateDiagram-v2
  [*] --> lobby: host creates the game
  lobby --> running: buzzer opens or a mode starts
  lobby --> finished: host finishes
  running --> finished: host finishes
  finished --> running: host reopens within 24 hours
  finished --> [*]: host deletes
  lobby --> [*]: host deletes (unused)
```

- **lobby**: players can join, pick teams and chat. Nothing has been played.
- **running**: the buzzer and the modes work, and scores change.
- **finished**: joining and play are closed. Players who already joined can still resume and read. The host can reopen for 24 hours, or duplicate the game to play again.

The rules for each transition, and what else changes with it, are in [game lifecycle](../systems/game-lifecycle.md). The status values are in [the database reference](../database.md#enums).

## Chat and Economy

Owners and co-hosts can compare **Estimate usage** on the Chat tab before play. It is a local calculation, not a reading of anyone's account. **Apply Economy** turns off chat, projection, named senders and player team channels in one save, and sets wide screens to open chat on demand. No feature switches itself off during a game.

Turning **Chat for this game** back on after Economy allows Everyone only. Players choose Chat to open it. Switching tabs closes that stream. Staff can still moderate team history; re-enabling **Team chat for players** restores a player's current team channel with its retained history. More Everyone messages can cost more than the same number sent to small teams. See [Chat Help](../../src/help/articles/chat.md).

## One question with the buzzer

This is the default way to play, with no game mode. It is the same in first-buzz and queue mode until the host marks the answer.

```mermaid
sequenceDiagram
  participant H as Host
  participant S as Server
  participant P as Players
  participant A as Audience display
  H->>S: Open buzzer
  S-->>P: Buzzer is open
  P->>S: Buzz
  S-->>H: Who buzzed first (or the queue)
  S-->>A: Standings and the buzzing team
  H->>H: Hears the answer
  alt Correct
    H->>S: Correct, then award points
    S-->>A: New score
  else Wrong
    H->>S: Wrong, let others buzz
    S-->>P: Buzzer reopens, that team sits out
  end
  H->>S: Next question
  S-->>P: Buzzer closes, nobody is locked out
```

Hosts can undo and redo any buzzer or score action, so a wrong click never loses a result. Details, key shortcuts and the first-buzz and queue rules are in [queued buzzing and buzzer history](./buzzer-queue-and-history.md); how a buzz is decided and recorded is in [buzzer](../systems/buzzer.md). Points are separate from marking an answer: see [scores and scoreboard](../systems/scores-and-scoreboard.md).

## Game modes

A mode is a structured game that runs on [Game Kit](../systems/game-kit.md). Starting one starts the game. Each mode keeps its own state, awards points in the same step as the action that earns them, and can be undone.

| Mode | Feels like | How answers arrive | Teams |
| --- | --- | --- | --- |
| [Ranked Answers](./ranked-answers-mode.md) | One question with several hidden rows | Choose open answers, fixed turns, buzzer turns, face-offs or simultaneous guesses. For buzzer streaks: show the question, open, score rows, hand off on a miss. | At least two teams |
| [Category Grid](./category-grid-mode.md) | A jeopardy board of categories and values | Teams buzz, the host judges | At least one team or player |
| [Sequential Quiz](./sequential-quiz-mode.md) | A pub quiz in rounds | Each team types one answer on a phone | At least one team; in an individual game each player answers for themselves |

## Teams, captains and names

**Player grouping** chooses whether players compete individually or as teams, independently of the game mode. Individuals each have their own score; teammates share one. Teams are assigned one of three ways: automatically to the smallest team, chosen by the player, or assigned by staff; staff can also randomly balance everyone. With [team captains](./team-captains.md) on, only each team's captain can buzz or save a quiz answer. Naming and team rules are in [roster and teams](../systems/roster-and-teams.md).

## All gameplay documents

| Document | What it covers |
| --- | --- |
| [buzzer-queue-and-history.md](./buzzer-queue-and-history.md) | First-buzz and queued buzzing, lockouts, and undo and redo of buzzer actions. |
| [team-captains.md](./team-captains.md) | The captains-only option and how captains are chosen and repaired. |
| [ranked-answers-mode.md](./ranked-answers-mode.md) | The Ranked Answers mode as it is played: styles, presets and the board. |
| [ranked-answers-rules.md](./ranked-answers-rules.md) | Every rule dimension of Ranked Answers, what is implemented and what is left out. |
| [ranked-answers-reference.md](./ranked-answers-reference.md) | The historical reference model kept for regression tests. Not the runtime rules. |
| [category-grid-mode.md](./category-grid-mode.md) | The Category Grid mode: board, clues, picking and the buzzer. |
| [sequential-quiz-mode.md](./sequential-quiz-mode.md) | The Sequential Quiz mode: typed answers, locking, marking and revealing. |
| [typed-answers-exploration.md](./typed-answers-exploration.md) | A proposal for typed answers beyond Sequential Quiz. Not implemented. |

## Help articles

The same features, written for people running or joining a game:

| Help article | For |
| --- | --- |
| [Host a game](../../src/help/articles/host-quickstart.md) | Hosts |
| [Join a game and get back in](../../src/help/articles/join-and-resume.md) | Players |
| [Buzzing modes and undo](../../src/help/articles/buzzing.md) | Hosts and players |
| [Teams and names](../../src/help/articles/teams-and-names.md) | Hosts and players |
| [Scores and the audience display](../../src/help/articles/scoreboards-and-display.md) | Hosts: scores, joining QR and optional read-only projection of new Everyone chat |
| [Helpers: co-hosts and moderators](../../src/help/articles/helpers-and-roles.md) | Hosts |
| [Chat](../../src/help/articles/chat.md) and [moderation](../../src/help/articles/moderation.md) | Hosts and players |
| [Ranked Answers](../../src/help/articles/ranked-answers.md), [Category Grid](../../src/help/articles/category-grid.md), [Sequential Quiz](../../src/help/articles/sequential-quiz.md) | Hosts |
| [Troubleshooting](../../src/help/articles/troubleshooting.md) | Everyone |

When gameplay changes, update the page here and the Help article together.
