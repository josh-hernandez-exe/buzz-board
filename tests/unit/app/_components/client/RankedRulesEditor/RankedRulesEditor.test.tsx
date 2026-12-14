import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";

import { RankedRulesEditor } from "@/app/_components/client/RankedRulesEditor";
import { presetRules } from "@/utils/rankedAnswers/content";

it("can reapply the buzzer rotation preset after changing its board strike limit", async () => {
  function Editor() {
    const [rules, setRules] = useState(() => presetRules("buzzRotation", 4));
    return (
      <RankedRulesEditor rules={rules} teamCount={4} onChange={setRules} />
    );
  }
  render(<Editor />);
  const user = userEvent.setup();
  const preset = screen.getByRole("radio", { name: /^Buzzer round robin/ });
  expect(preset).toBeChecked();
  await user.click(screen.getByText("Fine-tune the rules"));
  const strikes = screen.getByLabelText(/Misses before sitting out the board/);
  await user.selectOptions(strikes, "");
  expect(preset).not.toBeChecked();
  expect(screen.getByText(/Custom rules:/)).toBeVisible();
  await user.click(preset);
  expect(strikes).toHaveValue("1");
  expect(preset).toBeChecked();
});
