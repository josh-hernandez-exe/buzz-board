"use client";

import { useState } from "react";

import { ErrorNotice } from "@/app/_components/client/ErrorNotice";
import { Button } from "@/app/_components/ui/button";
import { api } from "@/trpc/react";
import { parseScoreSteps } from "@/utils/scoreSteps";

/**
 * Room tab: which amounts the Scores panel's Points per tap dropdown offers.
 * Saved in the game's settings, so a duplicate keeps them.
 */
export function ScoreStepsSetting() {
  const utils = api.useUtils();
  const query = api.gameAdmin.scoreSteps.useQuery();
  const save = api.gameAdmin.setScoreSteps.useMutation({
    onSuccess: (view) => utils.gameAdmin.scoreSteps.setData(undefined, view),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const view = query.data;

  const describe = !view
    ? "Loading…"
    : view.source === "custom"
      ? "Using your list."
      : view.source === "game"
        ? "Using this game's own point values."
        : "Using the standard list: this game has no point values of its own yet.";

  return (
    <section
      aria-labelledby="score-steps-heading"
      className="flex flex-col gap-2"
    >
      <h3 id="score-steps-heading" className="font-semibold">
        Points per tap
      </h3>
      <p className="text-muted-foreground text-sm">
        The amounts the Scores panel offers for quick + and − fixes. {describe}
      </p>
      {view && (
        <form
          // Remounts with the saved list, dropping an unsaved edit.
          key={view.steps.join(",")}
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const text = new FormData(event.currentTarget).get("steps");
            parseScoreSteps(typeof text === "string" ? text : "").match(
              (steps) => {
                setProblem(null);
                save.mutate({ steps });
              },
              setProblem,
            );
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            Amounts, separated by commas
            <input
              name="steps"
              className="field px-2 py-1"
              inputMode="numeric"
              defaultValue={view.steps.join(", ")}
              aria-invalid={problem !== null}
              aria-describedby={problem ? "score-steps-problem" : undefined}
            />
          </label>
          {problem && (
            <p
              id="score-steps-problem"
              role="alert"
              className="text-destructive text-sm"
            >
              {problem}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="outline" disabled={save.isPending}>
              Save list
            </Button>
            {view.source === "custom" && (
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => {
                  setProblem(null);
                  save.mutate({ steps: null });
                }}
              >
                {view.gameSteps.length > 0
                  ? "Use the game's values"
                  : "Use the standard list"}
              </Button>
            )}
          </div>
        </form>
      )}
      <ErrorNotice error={query.error ?? save.error} />
    </section>
  );
}
