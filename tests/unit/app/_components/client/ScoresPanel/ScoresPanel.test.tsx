import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrivateGameState } from "@/types";

const addScore = vi.fn();
let steps:
  { steps: number[]; source: "custom" | "game" | "default" } | undefined;

vi.mock("@/app/_components/client/LiveGameState", () => ({
  useLiveGameState: () => ({
    data: {
      game: { status: "running" },
      gameTeams: [{ id: "t1", name: "Elves", index: 1, score: 0 }],
    } as unknown as PrivateGameState,
  }),
}));
vi.mock("@/app/_components/client/GameAdminScoreboardAdvancedControl", () => ({
  GameAdminScoreboardAdvancedControl: () => null,
}));
vi.mock("@/trpc/react", () => ({
  api: {
    gameAdmin: {
      scoreSteps: { useQuery: () => ({ data: steps }) },
      addScore: {
        useMutation: () => ({ mutate: addScore, isPending: false }),
      },
      undoScore: { useMutation: () => ({ mutate: vi.fn() }) },
      redoScore: { useMutation: () => ({ mutate: vi.fn() }) },
    },
  },
}));

const { ScoresPanel } = await import("@/app/_components/client/ScoresPanel");

const options = () =>
  screen
    .getAllByRole("option")
    .map((option) => Number((option as HTMLOptionElement).value));

describe("ScoresPanel Points per tap", () => {
  beforeEach(() => {
    addScore.mockReset();
    steps = { steps: [4, 7, 35], source: "game" };
  });

  it("offers the game's values and taps the chosen one", async () => {
    render(<ScoresPanel />);
    expect(options()).toEqual([4, 7, 35]);
    expect(screen.getByText("this game's values")).toBeVisible();

    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Points per tap" }),
      "35",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Add 35 to Elves" }),
    );
    expect(addScore).toHaveBeenCalledWith({
      requestId: expect.any(String) as unknown,
      changes: { t1: 35 },
    });
  });

  it("keeps the choice while the new list has it, else uses the smallest", async () => {
    const { rerender } = render(<ScoresPanel />);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Points per tap" }),
      "7",
    );
    steps = { steps: [1, 7], source: "custom" };
    rerender(<ScoresPanel />);
    expect(
      screen.getByRole("combobox", { name: "Points per tap" }),
    ).toHaveValue("7");
    steps = { steps: [10, 20], source: "custom" };
    rerender(<ScoresPanel />);
    expect(
      screen.getByRole("combobox", { name: "Points per tap" }),
    ).toHaveValue("10");
  });

  it("uses the standard list until the host's choices load", () => {
    steps = undefined;
    render(<ScoresPanel />);
    expect(options()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 25, 50, 100]);
  });
});
