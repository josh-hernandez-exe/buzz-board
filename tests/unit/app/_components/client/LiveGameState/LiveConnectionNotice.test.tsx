import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveConnectionNotice } from "@/app/_components/client/LiveGameState";

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("LiveConnectionNotice", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores brief drops and gives each reconnect its own three seconds", () => {
    const connecting = <LiveConnectionNotice status="connecting" hasLiveData />;
    const live = <LiveConnectionNotice status="pending" hasLiveData />;
    const { rerender } = render(connecting);

    advance(2_999);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    rerender(live);
    rerender(connecting);
    advance(2_999);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    advance(1);
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");

    rerender(live);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    rerender(connecting);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stays quiet on initial connection, but shows a terminal error without waiting", () => {
    const { rerender } = render(
      <LiveConnectionNotice status="connecting" hasLiveData={false} />,
    );
    advance(5_000);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<LiveConnectionNotice status="connecting" hasLiveData />);
    advance(100);
    rerender(<LiveConnectionNotice status="error" hasLiveData />);
    expect(screen.getByRole("status")).toHaveTextContent("Live updates stopped");
    advance(3_000);
    expect(screen.getByRole("status")).toHaveTextContent("Live updates stopped");
  });
});
