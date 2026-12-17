"use client";

import { useState } from "react";

import {
  BuzzerState,
  PlayerGrouping,
  GameStatus,
} from "@/generated/prisma/enums";

import { GamePublicScoreboardTeamCard } from "@/app/_components/client/GamePublicScoreboardTeamCard";
import { PublicGameSoundEffects } from "@/app/_components/client/GameSoundEffects";
import { JoinQrCode } from "@/app/_components/client/JoinQrCode";
import {
  PublicLiveGameStateProvider,
  usePublicLiveGameState,
} from "@/app/_components/client/LiveGameState";
import { RankedAnswersBoard } from "@/app/_components/client/RankedAnswersBoard";
import { CategoryGridBoard } from "@/app/_components/client/CategoryGridBoard";
import { SequentialQuizBoard } from "@/app/_components/client/SequentialQuizBoard";
import { FinalStandings } from "@/app/_components/client/FinalStandings";
import { ModeEndedNotice } from "@/app/_components/client/ModeEndedNotice";
import { Button } from "@/app/_components/ui/button";
import { cn } from "@/app/_lib/utils";
import { env } from "@/env";
import { unlockAudio } from "@/utils/synthSounds";

import type { PublicGameState } from "@/types";

type Display = "combined" | "scores" | "questions";

export function PublicScoreboard({
  gameState: initialGameState,
  display,
}: {
  gameState: PublicGameState;
  display: Display;
}) {
  return (
    <PublicLiveGameStateProvider
      gameId={initialGameState.game.id}
      initialState={initialGameState}
    >
      <AudienceDisplay initialGameState={initialGameState} display={display} />
    </PublicLiveGameStateProvider>
  );
}

function buzzerLine(state: PublicGameState): string {
  const { game, gameTeams, buzzQueue } = state;
  if (game.status === GameStatus.finished) return "Final scores";
  if (game.buzzerMode === "queue") {
    const name = (id: string) =>
      gameTeams.find((t) => t.id === id)?.name ?? "A removed team";
    const correct = buzzQueue.find((e) => e.status === "correct");
    if (correct) return `${name(correct.gameTeamId)} got it!`;
    const answering = buzzQueue.find((e) => e.status === "answering");
    if (answering) return `${name(answering.gameTeamId)} is answering`;
  }
  const winner = gameTeams.find((t) => t.buzzerState === BuzzerState.selected);
  if (winner) return `${winner.name} buzzed in first!`;
  if (game.isBuzzerListening) return "Buzzers are open!";
  if (game.status === GameStatus.lobby) return "Starting soon";
  return "Get ready for the next question";
}

/**
 * The screen-shareable view. It shows only public game information: never
 * host controls, player credentials or private state.
 */
function AudienceDisplay({
  initialGameState,
  display,
}: {
  initialGameState: PublicGameState;
  display: Display;
}) {
  const live = usePublicLiveGameState();
  const state = live.data ?? initialGameState;
  const combined = display === "combined";
  const scoresOnly = display === "scores";
  // Don't leave stale text on a screen whose connection has stopped.
  const projectedChat =
    display !== "questions" && live.hasLiveData && live.status === "pending"
      ? state.projectedMessages
      : null;
  const [soundOn, setSoundOn] = useState(false);
  const { game, gameTeams } = state;
  const teamNames = Object.fromEntries(gameTeams.map((t) => [t.id, t.name]));
  const best = Math.max(0, ...gameTeams.map((t) => t.score));
  const waiting = state.buzzQueue.filter((e) => e.status === "waiting");
  const queueSpot = (teamId: string) => {
    const at = waiting.findIndex((e) => e.gameTeamId === teamId);
    return at === -1 ? undefined : at + 1;
  };
  const joinHost = env.NEXT_PUBLIC_QRCODE_BASE_URL.replace(/^https?:\/\//, "");

  return (
    <div
      className={cn(
        "flex w-full flex-col",
        combined ? "gap-6 py-2" : "gap-2 [overflow-wrap:anywhere]",
      )}
    >
      <PublicGameSoundEffects enabled={soundOn} />

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div
          className={cn(!combined && "flex min-w-0 flex-1 items-center gap-2")}
        >
          <span className="bg-muted rounded-full px-3 py-1 text-xs font-semibold tracking-wide uppercase">
            {combined
              ? "Audience display"
              : scoresOnly
                ? "Scores"
                : "Questions"}
          </span>
          <h1
            className={
              combined
                ? "mt-2 text-3xl font-extrabold"
                : "truncate text-xl font-bold"
            }
          >
            {game.name}
          </h1>
        </div>
        <Button
          variant="secondary"
          aria-pressed={soundOn}
          onClick={() => {
            // The click lets the browser play the chimes made in-page.
            if (!soundOn) unlockAudio();
            setSoundOn((on) => !on);
          }}
        >
          {soundOn ? "Turn off sound" : "Turn on sound"}
        </Button>
      </header>

      <div
        className={cn(
          "grid min-w-0 items-start",
          combined ? "gap-5" : "gap-2",
          projectedChat &&
            (scoresOnly
              ? "sm:grid-cols-[minmax(0,1fr)_minmax(13rem,32%)]"
              : "lg:grid-cols-[minmax(0,1fr)_minmax(16rem,26%)]"),
        )}
      >
        <div
          className={cn("flex min-w-0 flex-col", combined ? "gap-6" : "gap-2")}
        >
          {!scoresOnly && (
            <>
              <ModeEndedNotice
                mode={state.mode}
                gameFinished={game.status === GameStatus.finished}
                large
              />
              {state.mode?.kind === "categoryGrid" &&
              state.mode.status === "running" ? (
                <CategoryGridBoard
                  view={state.mode}
                  names={teamNames}
                  size="large"
                />
              ) : state.mode?.kind === "sequentialQuiz" &&
                state.mode.status === "running" ? (
                <SequentialQuizBoard
                  view={state.mode}
                  teams={gameTeams.map((t) => ({ id: t.id, name: t.name }))}
                  size="large"
                />
              ) : state.mode?.kind === "rankedAnswers" &&
                state.mode.status === "running" ? (
                <RankedAnswersBoard
                  view={state.mode}
                  names={teamNames}
                  buzzer={state}
                  size="large"
                  scores={Object.fromEntries(
                    gameTeams.map((t) => [t.id, t.score]),
                  )}
                />
              ) : (
                <p
                  role="status"
                  data-testid="display-status"
                  className="text-center text-4xl font-bold"
                >
                  {buzzerLine(state)}
                </p>
              )}
            </>
          )}

          {display !== "questions" && (
            <>
              {scoresOnly && state.mode?.status !== "running" && (
                <p
                  role="status"
                  data-testid="display-status"
                  className="text-center text-xl font-bold"
                >
                  {buzzerLine(state)}
                </p>
              )}
              {game.status === GameStatus.finished && (
                <FinalStandings teams={gameTeams} size="large" />
              )}

              {game.buzzerMode === "queue" && state.buzzQueue.length > 0 && (
                <ol
                  aria-label="Buzz queue"
                  className="flex flex-wrap justify-center gap-2"
                >
                  {state.buzzQueue.map((entry) => (
                    <li
                      key={entry.position}
                      className={cn(
                        "flex items-center gap-2 rounded-full border-2 px-4 py-1.5 text-xl font-bold",
                        entry.status === "answering" ||
                          entry.status === "correct"
                          ? "bg-stage-highlight border-stage-highlight text-accent-foreground"
                          : entry.status === "wrong"
                            ? "border-stage-strike text-stage-muted line-through"
                            : entry.status === "skipped"
                              ? "border-stage-tile-border text-stage-muted"
                              : "bg-stage-tile border-stage-tile-border",
                      )}
                    >
                      <span className="tabular-nums">{entry.position}</span>
                      {teamNames[entry.gameTeamId] ?? "A removed team"}
                      {entry.status === "wrong" && (
                        <span aria-label="wrong">✕</span>
                      )}
                      {entry.status === "correct" && (
                        <span aria-label="correct">✓</span>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {combined && game.joinCode && (
                <section
                  aria-label="How to join"
                  className="bg-surface-sunken flex flex-wrap items-center justify-center gap-6 rounded-xl p-4"
                >
                  <div className="text-center">
                    <p className="text-lg">
                      Join at <strong>{joinHost}/join</strong> with code
                    </p>
                    <p
                      data-testid="display-join-code"
                      className="font-mono text-5xl font-bold tracking-[0.3em]"
                    >
                      {game.joinCode}
                    </p>
                  </div>
                  <div className="bg-qr rounded-lg p-2">
                    <JoinQrCode code={game.joinCode} className="h-28 w-28" />
                  </div>
                </section>
              )}

              <section
                aria-label={
                  game.playerGrouping === PlayerGrouping.team
                    ? "Teams"
                    : "Players"
                }
                className={
                  scoresOnly
                    ? "grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-2"
                    : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
                }
              >
                {gameTeams.map((gameTeam) => (
                  <GamePublicScoreboardTeamCard
                    key={gameTeam.id}
                    gameId={game.id}
                    gameTeam={gameTeam}
                    compact={scoresOnly}
                    queueSpot={queueSpot(gameTeam.id)}
                    leading={best > 0 && gameTeam.score === best}
                  />
                ))}
              </section>
              {gameTeams.length === 0 && (
                <p className="text-muted-foreground text-center">
                  Players will appear here as they join.
                </p>
              )}
            </>
          )}
        </div>
        {projectedChat && (
          <aside
            aria-label="Projected Everyone chat"
            className="bg-surface-sunken border-border min-w-0 rounded-xl border p-4 lg:sticky lg:top-4"
          >
            <h2 className="text-2xl font-bold">Everyone chat</h2>
            {projectedChat.length === 0 ? (
              <p className="text-muted-foreground mt-2">
                New Everyone messages will appear here.
              </p>
            ) : (
              <ol
                aria-label="Newest messages first"
                className="mt-3 flex max-h-[60vh] flex-col gap-3 overflow-y-auto"
              >
                {projectedChat.map(({ body, sender }, index) => (
                  <li
                    key={index}
                    className="bg-stage-tile rounded-lg p-3 [overflow-wrap:anywhere]"
                  >
                    <p
                      data-testid="projected-sender"
                      className="text-muted-foreground text-base font-semibold"
                    >
                      {sender}
                    </p>
                    <p
                      data-testid="projected-body"
                      className="text-xl leading-snug whitespace-pre-wrap"
                    >
                      {body}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
