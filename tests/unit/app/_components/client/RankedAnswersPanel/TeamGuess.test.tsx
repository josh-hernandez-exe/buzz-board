import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrivateGameState } from "@/types";
import type { BoardState } from "@/utils/rankedAnswers/engine";

let state: PrivateGameState;
vi.mock("@/app/_components/client/LiveGameState", () => ({
  useLiveGameState: () => ({ data: state, status: "success" }),
}));

const { TeamGuess } =
  await import("@/app/_components/client/RankedAnswersPanel/TeamGuess");

const player = (id: string, name: string, index: number) => ({
  id,
  name,
  index,
  gameTeamId: "t1",
  allowSelfRename: true,
  nameVersion: 0,
  image: undefined,
});

function gameState(): PrivateGameState {
  return {
    game: {
      id: "g",
      name: "Quiz",
      code: "ABC123",
      playerGrouping: "team",
      isBuzzerListening: false,
      settings: {},
      status: "running",
      finishedAt: null,
      joiningOpen: true,
      teamAssignment: "auto",
      chatEnabled: false,
      captainsOnly: false,
      buzzerMode: "first",
    },
    gameTeams: [
      {
        id: "t1",
        name: "Team 1",
        index: 1,
        buzzerState: "available",
        allowMemberRename: true,
        nameVersion: 0,
        captainId: "ana",
        gameUsers: ["ana", "ben", "cy"],
        score: 0,
      },
    ],
    // Out of order on purpose: the roster sorts by player number.
    gameUsers: {
      cy: player("cy", "Cy", 3),
      ana: player("ana", "Ana", 1),
      ben: player("ben", "Ben", 2),
    },
    buzzWinner: null,
    buzzQueue: [],
    mode: null,
  };
}

const board: BoardState = {
  boardId: "b1",
  teams: ["t1", "t2"],
  phase: "turns",
  revealed: [],
  strikes: 0,
  bank: 0,
  faceOffTeams: [],
  faceOffWinner: null,
  control: "t1",
  order: ["t1", "t2"],
  turn: 0,
  round: 1,
  awarded: {},
  bankWinners: [],
  // Ana answered last for Team 1; another team's history doesn't count.
  speakerHistory: [
    { team: "t2", speakerId: "ben" },
    { team: "t1", speakerId: "ana" },
  ],
};

const onJudge = vi.fn();
const onPass = vi.fn();

function renderGuess(props: Partial<ComponentProps<typeof TeamGuess>> = {}) {
  return render(
    <TeamGuess
      team="t1"
      board={board}
      heading={<h3>Team 1 · turn 1 of 4</h3>}
      buzzedBy="ben"
      buzzer
      rotate={false}
      disabled={false}
      shown={[]}
      onJudge={onJudge}
      onPass={onPass}
      renderBoard={(action) => (
        <button disabled={action?.disabled} onClick={() => action?.pick(1)}>
          Board answer #1
        </button>
      )}
      hidden={[{ id: "a1", rank: 1 }]}
      wrongLabel="Wrong: Team 1"
      {...props}
    >
      <p>Strikes 0/2</p>
    </TeamGuess>,
  );
}

const speaker = () => screen.getByRole("combobox", { name: "Speaker" });
const options = () =>
  within(speaker())
    .getAllByRole("option")
    .map((o) => o.textContent);
const button = (name: string) => screen.getByRole("button", { name });

describe("TeamGuess", () => {
  beforeEach(() => {
    onJudge.mockReset();
    onPass.mockReset();
    localStorage.clear();
    state = gameState();
  });

  it("names the buzzing phone and marks the captain and who has answered", () => {
    renderGuess();
    // Under the heading and above the turn facts, as players see it.
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("Ben from Team 1 buzzed in.");
    expect(within(notice).getByText("P2")).toBeInTheDocument();
    const heading = screen.getByRole("heading", { name: /Team 1 · turn/ });
    const facts = screen.getByText("Strikes 0/2");
    expect(
      heading.compareDocumentPosition(notice) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notice.compareDocumentPosition(facts) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const roster = screen.getByRole("list", { name: "Team roster" });
    expect(
      within(roster)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Ana ★, captain ✓, answered this board", "Ben", "Cy"]);
  });

  it("says the host called the turn when no phone buzzed", () => {
    renderGuess({ buzzedBy: null });
    expect(screen.getByRole("status")).toHaveTextContent("Called by host");
  });

  it("says nothing about buzzing on a fixed-turn board", () => {
    renderGuess({ buzzedBy: null, buzzer: false });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Called by host")).toBeNull();
  });

  it("names the team when the buzzing player has left the game", () => {
    renderGuess({ buzzedBy: "gone" });
    expect(screen.getByRole("status")).toHaveTextContent("Team 1 buzzed in.");
  });

  it("names just the player in an individual game", () => {
    state.game.playerGrouping = "individual";
    renderGuess();
    expect(screen.getByRole("status")).toHaveTextContent("Ben buzzed in.");
  });

  it("in rotation, holds judging until the host picks a speaker who hasn't answered", async () => {
    renderGuess({ rotate: true });
    expect(options()).toEqual(["Choose…", "Ben", "Cy"]);
    expect(screen.getByText("Pick the speaker first.")).toBeInTheDocument();
    expect(button("Wrong: Team 1")).toBeDisabled();
    expect(button("Board answer #1")).toBeDisabled();
    // Passing never needs a speaker.
    await userEvent.click(button("Pass / timeout"));
    expect(onPass).toHaveBeenCalledTimes(1);

    await userEvent.selectOptions(speaker(), "Ben");
    expect(screen.queryByText("Pick the speaker first.")).toBeNull();
    await userEvent.click(button("Board answer #1"));
    expect(onJudge).toHaveBeenLastCalledWith("a1", "ben");
    await userEvent.click(button("Wrong: Team 1"));
    expect(onJudge).toHaveBeenLastCalledWith(null, "ben");
  });

  it("Override rotation offers everyone and allows an unnamed speaker", async () => {
    renderGuess({ rotate: true });
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Override rotation" }),
    );
    expect(options()).toEqual(["Unnamed", "Ana", "Ben", "Cy"]);
    expect(screen.queryByText("Pick the speaker first.")).toBeNull();
    await userEvent.click(button("Wrong: Team 1"));
    expect(onJudge).toHaveBeenLastCalledWith(null, undefined);
  });

  it("without rotation the speaker is optional and there is no override", async () => {
    renderGuess();
    expect(options()).toEqual(["Unnamed", "Ana", "Ben", "Cy"]);
    expect(
      screen.queryByRole("checkbox", { name: "Override rotation" }),
    ).toBeNull();
    await userEvent.selectOptions(speaker(), "Ana");
    await userEvent.click(button("Wrong: Team 1"));
    expect(onJudge).toHaveBeenLastCalledWith(null, "ana");
  });

  it("tucks duplicates behind a disclosure that judges the shown answer", async () => {
    const { unmount } = renderGuess();
    expect(screen.queryByText("Duplicate…")).toBeNull();
    unmount();

    renderGuess({ shown: [{ id: "a2", text: "Ornaments" }] });
    await userEvent.click(screen.getByText("Duplicate…"));
    await userEvent.click(button("Duplicate: Ornaments"));
    expect(onJudge).toHaveBeenLastCalledWith("a2", undefined);
  });

  it("ignores single-key shortcuts until this browser ticks them on", async () => {
    renderGuess();
    const toggle = screen.getByRole("checkbox", {
      name: "Single-key shortcuts",
    });
    expect(toggle).not.toBeChecked();
    await userEvent.keyboard("1x");
    expect(onJudge).not.toHaveBeenCalled();

    await userEvent.click(toggle);
    toggle.blur();
    await userEvent.keyboard("1");
    expect(onJudge).toHaveBeenLastCalledWith("a1", undefined);
    await userEvent.keyboard("x");
    expect(onJudge).toHaveBeenLastCalledWith(null, undefined);
  });

  it("keeps shortcuts quiet while a rotation speaker is still missing", async () => {
    localStorage.setItem("buzz-board-single-key-shortcuts", "true");
    renderGuess({ rotate: true });
    await userEvent.keyboard("1x");
    expect(onJudge).not.toHaveBeenCalled();
  });
});
