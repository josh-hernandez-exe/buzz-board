import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { LogoMark } from "@/app/_components/server/LogoMark";
import { Wordmark } from "@/app/_components/ui/page";

describe("LogoMark", () => {
  it("is decorative by default and named when given a title", () => {
    const { container, rerender } = render(<LogoMark />);
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    rerender(<LogoMark title="Buzz Board logo" />);
    expect(container.querySelector("svg")).toHaveAttribute(
      "aria-label",
      "Buzz Board logo",
    );
  });

  it("follows the theme through currentColor and the brand tokens", () => {
    const { container } = render(<LogoMark variant="full" />);
    expect(container.querySelector("polygon")).toHaveAttribute(
      "stroke",
      "currentColor",
    );
    expect(container.querySelector("stop")).toHaveAttribute(
      "stop-color",
      "var(--brand-buzzer-light)",
    );
  });

  it("gives each instance its own gradient", () => {
    const { container } = render(
      <>
        <LogoMark />
        <LogoMark />
      </>,
    );
    const ids = [...container.querySelectorAll("radialGradient")].map(
      (gradient) => gradient.id,
    );
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("Wordmark", () => {
  it("shows the mark before the name, or the name alone", () => {
    const { container, rerender } = render(<Wordmark />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container).toHaveTextContent("Buzz Board");

    rerender(<Wordmark mark="none" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container).toHaveTextContent("Buzz Board");
  });
});
