import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PrivateGameState } from "@/types";

const calls: Record<string, ReturnType<typeof vi.fn>> = {};
const mutation = (name: string) => {
  calls[name] ??= vi.fn();
  return { mutate: calls[name], isPending: false, error: null };
};
let state: PrivateGameState;
let steps: {
  steps: number[];
  source: "custom" | "game" | "default";
  gameSteps: number[];
};

vi.mock("@/env", () => ({
  env: { NEXT_PUBLIC_QRCODE_BASE_URL: "https://buzz.example" },
}));
vi.mock("qrcode", () => ({ toCanvas: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/_components/client/LiveGameState", () => ({
  useLiveGameState: () => ({
    data: state,
    status: "pending",
    hasLiveData: true,
  }),
}));
vi.mock("@/trpc/react", () => ({
  api: {
    useUtils: () => ({ gameAdmin: { scoreSteps: { setData: vi.fn() } } }),
    gameAdmin: new Proxy(
      {},
      {
        get: (_t, name: string) => ({
          useMutation: () => mutation(name),
          useQuery: () => ({ data: steps, error: null }),
        }),
      },
    ),
  },
}));

const { HostRoomPanel } =
  await import("@/app/_components/client/HostRoomPanel");
const { HostGameBar } = await import("@/app/_components/client/HostGameBar");

function gameState(game: Partial<PrivateGameState["game"]> = {}, players = 0) {
  state = {
    game: {
      id: "g1",
      name: "Quiz night",
      code: "ABC123",
      playerGrouping: "team",
      isBuzzerListening: false,
      settings: {},
      status: "lobby",
      finishedAt: null,
      joiningOpen: true,
      teamAssignment: "auto",
      chatEnabled: false,
      captainsOnly: false,
      buzzerMode: "first",
      ...game,
    },
    gameTeams: [],
    gameUsers: Object.fromEntries(
      Array.from({ length: players }, (_, i) => [
        `u${i}`,
        {
          id: `u${i}`,
          name: `P${i}`,
          index: i,
          gameTeamId: null,
          image: null,
          allowSelfRename: true,
          nameVersion: 0,
        },
      ]),
    ),
    buzzWinner: null,
    buzzQueue: [],
    mode: null,
  };
}

describe("HostRoomPanel", () => {
  beforeEach(() => {
    for (const fn of Object.values(calls)) fn.mockReset();
    gameState();
    steps = { steps: [10, 20], source: "game", gameSteps: [10, 20] };
  });

  it("game bar shows the join code, status and audience display link", () => {
    render(<HostGameBar staffRole="owner" />);

    expect(screen.getByTestId("join-code")).toHaveTextContent("ABC123");
    expect(screen.getByTestId("game-status")).toHaveTextContent("Lobby");
    expect(
      screen.getByRole("link", { name: "Open audience display" }),
    ).toHaveAttribute("href", "/game/g1/scoreboard/public");
  });

  it("only offers delete to the owner", () => {
    const { rerender } = render(<HostRoomPanel staffRole="cohost" />);
    expect(screen.queryByRole("button", { name: "Delete…" })).toBeNull();

    rerender(<HostRoomPanel staffRole="owner" />);
    expect(screen.getByRole("button", { name: "Delete…" })).toBeVisible();
  });

  it("requires the exact game name before deleting", async () => {
    gameState({ status: "finished", finishedAt: new Date() }, 3);
    render(<HostRoomPanel staffRole="owner" />);

    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    const confirm = screen.getByRole("button", { name: "Delete forever" });
    expect(confirm).toBeDisabled();
    await userEvent.type(
      screen.getByLabelText("Game name to confirm deletion"),
      "Quiz night",
    );
    await userEvent.click(confirm);

    expect(calls.deleteGame).toHaveBeenCalledWith({
      confirmName: "Quiz night",
    });
  });

  it("deletes a game in play only after an explicit end-for-everyone tick", async () => {
    gameState({ status: "running" }, 2);
    render(<HostRoomPanel staffRole="owner" />);

    await userEvent.click(screen.getByRole("button", { name: "Delete…" }));
    await userEvent.type(
      screen.getByLabelText("Game name to confirm deletion"),
      "Quiz night",
    );
    const confirm = screen.getByRole("button", { name: "Delete forever" });
    expect(confirm).toBeDisabled();
    await userEvent.click(
      screen.getByRole("checkbox", { name: /End it for everyone/ }),
    );
    expect(screen.getByText(/still in play with 2 players/)).toBeVisible();
    await userEvent.click(confirm);

    expect(calls.deleteGame).toHaveBeenCalledWith({
      confirmName: "Quiz night",
      finishFirst: true,
    });
  });

  it("offers reopen only within 24 hours of finishing", () => {
    gameState({
      status: "finished",
      finishedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    render(<HostRoomPanel staffRole="owner" />);

    expect(
      screen.getByRole("button", { name: "Reopen to correct results" }),
    ).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Finish game…" })).toBeNull();
  });

  it("changes the team policy", async () => {
    render(<HostRoomPanel staffRole="owner" />);

    await userEvent.selectOptions(
      screen.getByLabelText("Team assignment for new players"),
      "staff",
    );

    expect(calls.setTeamAssignment).toHaveBeenCalledWith({
      teamAssignment: "staff",
    });
  });

  it("saves a typed Points per tap list, refusing one that isn't whole numbers", async () => {
    render(<HostRoomPanel staffRole="owner" />);
    expect(screen.getByText(/this game's own point values/)).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Use the game's values" }),
    ).toBeNull();
    const field = screen.getByLabelText("Amounts, separated by commas");
    expect(field).toHaveValue("10, 20");

    await userEvent.clear(field);
    await userEvent.type(field, "5, 2.5");
    await userEvent.click(screen.getByRole("button", { name: "Save list" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      '"2.5" isn\'t a whole number.',
    );
    expect(calls.setScoreSteps).not.toHaveBeenCalled();

    await userEvent.clear(field);
    await userEvent.type(field, "25 5, 10");
    await userEvent.click(screen.getByRole("button", { name: "Save list" }));
    expect(calls.setScoreSteps).toHaveBeenCalledWith({ steps: [5, 10, 25] });
  });

  it("goes back from the host's own list to the game's values", async () => {
    steps = { steps: [5, 50], source: "custom", gameSteps: [10, 20] };
    render(<HostRoomPanel staffRole="owner" />);
    expect(screen.getByText(/Using your list/)).toBeVisible();

    await userEvent.click(
      screen.getByRole("button", { name: "Use the game's values" }),
    );
    expect(calls.setScoreSteps).toHaveBeenCalledWith({ steps: null });
  });

  it("shows moderators how to share, but no game or player controls", () => {
    render(
      <>
        <HostGameBar staffRole="moderator" />
        <HostRoomPanel staffRole="moderator" />
      </>,
    );

    expect(screen.getByTestId("join-code")).toHaveTextContent("ABC123");
    expect(screen.getByTestId("my-role")).toHaveTextContent("Moderator");
    for (const name of ["Finish game…", "Duplicate", "Delete…"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByLabelText("Allow new players to join")).toBeNull();
    expect(screen.queryByLabelText("Amounts, separated by commas")).toBeNull();
  });
});
