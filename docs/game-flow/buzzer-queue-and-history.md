# Queued buzzing and buzzer history

Two host features for the buzzer:

1. **Queued buzzing (opt-in).** Instead of only the first buzz counting, every team that buzzes joins a queue in order, and the host works through it. First-buzz mode remains the default.
2. **Buzzer history.** Every host buzzer action can be undone and redone, so an accidental press (Next question instead of Wrong, say) never loses who buzzed.

System docs: [Buzzer](../systems/buzzer.md) (claims, queue, history), [Live updates](../systems/live-updates.md), [Scores and scoreboard](../systems/scores-and-scoreboard.md) (points are separate), [Database](../database.md#buzzqueueentry). Help: [Buzzing](../../src/help/articles/buzzing.md).

Buzzer controls need `runGame`, so owners and co-hosts only; moderators can't use them.

## Words

| Word | Meaning |
| --- | --- |
| **Question** | One round of buzzing, from **Next question** to the next **Next question**. Internally a "window" number. |
| **First-buzz mode** | The default: the first buzz wins and closes the buzzer. |
| **Queue mode** | Every buzz joins the queue; the buzzer stays open until the host closes it. |
| **Answering** | The team at the front of the queue, whose answer the host is judging. |

## How a question plays

The host drives each question; players only ever press **Buzz**. The buzzer's **Open** or **Closed** pill and headline on the host desk always say where a question is.

**First-buzz mode.** The first buzz closes the buzzer, and the host decides what happens next. Points are awarded separately (see [Scores and scoreboard](../systems/scores-and-scoreboard.md)).

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: Open buzzer
    Open --> Closed: Close buzzer
    Open --> Claimed: first buzz wins, buzzer closes
    Claimed --> Open: Wrong, let others buzz
    Claimed --> Closed: Next question
    Closed --> Closed: Next question
```

- **Wrong: let others buzz** reopens the buzzer for a new window and the previous winner can't buzz again this question (the team's buzzer state becomes `rejected`). In the history list this is "Reopen for others (wrong answer)".
- **Next question** clears the winner and every rejection; the buzzer stays closed until the host opens it.

**Queue mode.** Each queue entry has one status. The host moves the front entry through the statuses; the next waiting entry then becomes answering by itself.

```mermaid
stateDiagram-v2
    [*] --> waiting: buzz while someone is answering
    [*] --> answering: buzz with nobody answering
    waiting --> answering: reaches the front
    waiting --> skipped: Remove
    answering --> correct: Correct (buzzer closes)
    answering --> wrong: Wrong (team sits out)
    answering --> skipped: Skip (team may buzz again)
```

The five `BuzzQueueStatus` values are `waiting`, `answering`, `correct`, `wrong` and `skipped`. Each team also has a buzzer state (`available`, `selected` or `rejected`) that decides whether it may buzz again this question: `wrong` makes it `rejected`; `skipped` makes it `available` again.

## Queue mode: flows

### Host

| Situation | Host does | What happens |
| --- | --- | --- |
| Ask a question | **Open buzzer** | Players can buzz. Each buzzing team joins the queue in order; the first becomes **answering**. |
| The answering team is right | **Correct** | Marked correct; the buzzer closes; the rest of the queue stays visible but doesn't play on. Points are separate: set the **Points** box (default 1) and press **Award N to Team**. |
| The answering team is wrong | **Wrong** | Marked wrong and locked out for this question; the next team in the queue becomes answering. Late buzzes still join the back. |
| The answering team doesn't answer (left, frozen, passing) | **Skip** | Moves on with no lockout: the team may buzz again for this question. |
| An accidental buzz is waiting in the queue | **Remove** on that entry | Taken out without lockout. |
| Stop more buzzes but keep the queue | **Close buzzer** | No new buzzes; the host can still work through the queue. **Reopen buzzer** (the label while the queue has entries) lets more join. |
| Move on | **Next question** | Clears the queue and every lockout; the buzzer stays closed until opened. |
| Someone got it; ask the next question | **Open buzzer for a new question** | Same as **Next question** then **Open buzzer**: a fresh queue with no lockouts. |
| Nobody is answering and the queue is empty | Nothing | The buzzer stays open; the next buzz becomes answering at once. |

Keyboard (queue mode, once the host ticks **Single-key shortcuts**; off by default): **O** opens or closes the buzzer, **N** is Next question, and **C**, **W** and **S** are Correct, Wrong and Skip for the answering team. **O** and **N** also work in first-buzz mode.

```mermaid
sequenceDiagram
    actor Host
    participant App as Buzz Board
    actor A as Team A player
    actor B as Team B player
    Host->>App: Open buzzer
    A->>App: Buzz
    App-->>A: You're answering
    B->>App: Buzz
    App-->>B: You're next in line
    Host->>App: Wrong (Team A)
    Note over App: A sits out, B is answering
    Host->>App: Correct (Team B)
    Note over App: buzzer closes
    Host->>App: Award points to Team B
    Host->>App: Undo, if a press was a mistake
    Note over App: later buzzes stay in the queue
```

Every host action is a snapshot in the history (see below), and every change reaches players and the display through [live updates](../systems/live-updates.md).

### Players

The player's buzzer is one large **Buzz** button (it reads "Sending…" while a press is in flight). The message under it says why it can or can't be pressed:

| State | Message under the button |
| --- | --- |
| Buzzer open, not queued | "Buzzer open: press to join the queue!" (first-buzz mode: "Buzzer open: press now!") |
| Queued | "You're next in line." for second place, otherwise "You're 3rd in line." Team games: "Your team is 3rd in line (Ada buzzed)." |
| Answering | "You're answering!" (team games: "Your team is answering (Ada buzzed)!") |
| Wrong this question | "Not this time: your team sits out until the next question." (individual games: "Not this time: you sit out until the next question.") |
| Correct | "Correct! Well done." |
| Another team was judged correct | "<Team> got it." |
| Buzzer closed | "Buzzer closed. Wait for the host to open it." or, while the host works through the queue, "Buzzer closed: the host is working through the queue." Buzzing is disabled |
| Captains-only game, not the captain | "Buzzer open: only your captain, Ana, can buzz." (see [team captains](./team-captains.md)) |

One entry per team per question. A teammate's second buzz is accepted but changes nothing: the team keeps its place. A team that was marked wrong can't rejoin, and the buzz is refused with "Game team has already buzzed in." Muted chat never affects buzzing, and the chat lock is separate.

### Audience display

The queue in order as pills with team names, in large type, and "Buzzers are open!" while open. The answering and correct entries are highlighted, a correct entry has a ✓, and a wrong entry is struck through with a ✕.

### Switching modes

**Buzzing** (**First buzz wins** / **Queue: everyone lines up**) is in the header of the host desk's Buzzer panel and in the create-game form. It can only change while the buzzer is closed (the selector is disabled while it's open), and switching starts a new question so the two modes never mix. It's recorded in buzzer history like any other action ("Switch to queued buzzing" or "Switch to first-buzz wins").

## Buzzer history: undo and redo

- **What's recorded:** before each host buzzer action (open, close, next question, correct, wrong, skip, remove, mode switch), a snapshot of the buzzer state: open or closed, mode, the current question, every team's buzzer state, and the status of each queue entry in that question.
- **Undo** restores the snapshot before the last action; **Redo** re-applies it. Buttons name the action ("Undo: Next question"), and **Recent buzzer actions** on the desk lists the last 10 with times.
- **Players' buzzes are never undone or lost.**
  - Undoing a host action leaves every queue entry made after it in the queue.
  - Those buzzes were judged against state the undo removed, so the queue is then tidied: only the earliest answering entry stays answering (others go back to waiting), the next in line answers if nobody is and nobody got it, and only the answering team is selected.
  - Undoing **Next question** brings the previous question back, with its winner or queue.
  - An accepted buzz clears the redo list, as typing does in an editor, because redo would otherwise overwrite it.
- **Scores are separate:** they keep their own undo and redo. **Correct** doesn't award points by itself, so undoing a buzzer action never changes scores silently.
- **Bounds:** the last 50 actions are kept.

## Data model

| Field or model | Why |
| --- | --- |
| `Game.buzzerMode` (`first` by default) | Opt-in queue mode |
| `Game.buzzerWindow` | The current question's number. It rises each time the buzzer opens for a new question or is reset, and every claim and queue entry belongs to one. |
| `Game.buzzerWindowHigh` | Questions are never reused, even after undo: a new question always gets a number above any used before. Without this, undoing then reopening could pick a number that already has a winner. |
| `BuzzClaim` (game, question, player, team, request ID) | First-buzz mode: the one winner per question. Unique per question and per request ID. |
| `BuzzQueueEntry` (game, question, position, team, player, status, request ID) | The queue. Unique per question and position, and per request ID (retries are safe). Rows are never deleted, so history can restore any status. |
| `BuzzerHistory` (one row per game: past, future) | Undo and redo stacks (JSON), kept off the `Game` row because that row is read on every request. |

**First-buzz mode is unchanged:** one durable claim per question, losers answered without the lock, and the same tests. Queue mode takes the game lock for every buzz, because positions must be assigned in order. That's milliseconds per buzz, and it doesn't touch first-buzz games.

## Tests

- First-buzz mode: all existing buzzer tests pass unchanged.
- Queue mode:
  - order under concurrent buzzes (unique, gapless positions);
  - one entry per team; retries;
  - correct, wrong (lockout, advance), skip (re-buzz allowed) and remove;
  - close keeps the queue; next question clears it;
  - late buzzes join the back;
  - mode switch only while closed.
- History:
  - undo and redo of every action;
  - undoing Next question restores the winner (first mode) or the queue;
  - players' buzzes survive undo;
  - a new action or an accepted buzz clears redo;
  - a reopen after undo never reuses a question number;
  - the 50-entry bound.
- Browser: a queue-mode question with three teams (wrong, then correct), an undo of an accidental Next question, and the player and display views.
