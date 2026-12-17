"use client";

import {
  useEffect,
  useRef,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import { BuzzerState } from "@/generated/prisma/enums";

import {
  useLiveGameState,
  usePublicLiveGameState,
} from "@/app/_components/client/LiveGameState";
import type { PublicGameModeView } from "@/utils/modes";
import { modeSoundCues, wrongBuzzCue } from "@/utils/modeSounds";
import { Button } from "@/app/_components/ui/button";
import { playCue, stopCues } from "@/utils/synthSounds";

type TeamBuzzerStates = Array<{ id: string; buzzerState: BuzzerState }>;

/** Sound cues for member pages (admin, player, member scoreboard). */
export function GameSoundEffects({ gameUserId }: { gameUserId?: string }) {
  const { data } = useLiveGameState();
  const gameTeamId = gameUserId
    ? data?.gameUsers[gameUserId]?.gameTeamId
    : undefined;
  if (gameUserId && !gameTeamId) return null;
  return (
    <BuzzerSounds
      gameTeams={data?.gameTeams}
      mode={data?.mode ?? null}
      gameTeamId={gameTeamId ?? undefined}
    />
  );
}

// Session storage is private to the tab. Only this button changes its choice.
const subscribe = () => () => undefined;

export function MemberSoundControl({ gameUserId }: { gameUserId?: string }) {
  const key = gameUserId
    ? "buzz-board:player-muted"
    : "buzz-board:scoreboard-muted";
  const [choice, setChoice] = useState<boolean>();
  const muted = useSyncExternalStore(
    subscribe,
    () => {
      if (choice !== undefined) return choice;
      try {
        return sessionStorage.getItem(key) === "true";
      } catch (error) {
        console.warn("Could not read sound preference:", error);
        return false;
      }
    },
    () => false,
  );
  return (
    <>
      {!muted && <GameSoundEffects gameUserId={gameUserId} />}
      <Button
        variant="secondary"
        size="sm"
        aria-pressed={!muted}
        onClick={() => {
          setChoice(!muted);
          try {
            sessionStorage.setItem(key, String(!muted));
          } catch (error) {
            console.warn("Could not save sound preference:", error);
          }
        }}
      >
        {muted ? "Turn on sound" : "Turn off sound"}
      </Button>
    </>
  );
}

/**
 * Sound cues for the anonymous audience display. Off until turned on, so only
 * the one display that shares its audio with the meeting plays sounds.
 */
export function PublicGameSoundEffects({ enabled }: { enabled: boolean }) {
  const { data } = usePublicLiveGameState();
  useEffect(() => {
    if (enabled) return stopCues;
  }, [enabled]);
  if (!enabled) return null;
  return (
    <>
      <BuzzerSounds gameTeams={data?.gameTeams} mode={data?.mode ?? null} />
      <ModeSounds mode={data?.mode ?? null} />
    </>
  );
}

/** Chimes and buzzes for Ranked Answers and Category Grid boards. */
function ModeSounds({ mode }: { mode: PublicGameModeView | null }) {
  const previous = useRef(mode);
  useEffect(() => {
    const cues = modeSoundCues(previous.current, mode);
    previous.current = mode;
    cues.forEach((cue, i) => playCue(cue, i * 0.25));
  }, [mode]);
  return null;
}

function BuzzerSounds({
  gameTeams,
  mode,
  gameTeamId,
}: {
  gameTeams: TeamBuzzerStates | undefined;
  mode: PublicGameModeView | null;
  gameTeamId?: string;
}) {
  const previousGameTeamsRef = useRef<TeamBuzzerStates | undefined>(undefined);
  const previousMode = useRef(mode);

  // Audio references
  const buzzInAudioRef = useRef<HTMLAudioElement | null>(null);
  const wrongAnswerAudioRef = useRef<HTMLAudioElement | null>(null);

  // Initialize audio elements
  useEffect(() => {
    buzzInAudioRef.current = new Audio("/sounds/buzz-in.mp3");
    wrongAnswerAudioRef.current = new Audio("/sounds/wrong-answer.mp3");

    // Set volume
    if (buzzInAudioRef.current) {
      buzzInAudioRef.current.volume = 0.5;
    }
    if (wrongAnswerAudioRef.current) {
      wrongAnswerAudioRef.current.volume = 0.4;
    }

    // Cleanup
    return () => {
      buzzInAudioRef.current?.pause();
      wrongAnswerAudioRef.current?.pause();
      buzzInAudioRef.current = null;
      wrongAnswerAudioRef.current = null;
    };
  }, []);

  const playBuzzInSound = useCallback(() => {
    if (buzzInAudioRef.current) {
      buzzInAudioRef.current.currentTime = 0; // Reset to beginning
      buzzInAudioRef.current.play().catch((error) => {
        console.warn("Failed to play buzz-in sound:", error);
      });
    }
  }, []);

  const playWrongAnswerSound = useCallback(() => {
    if (wrongAnswerAudioRef.current) {
      wrongAnswerAudioRef.current.currentTime = 0; // Reset to beginning
      wrongAnswerAudioRef.current.play().catch((error) => {
        console.warn("Failed to play wrong answer sound:", error);
      });
    }
  }, []);

  useEffect(() => {
    if (!gameTeams) return;

    const previousGameTeams = previousGameTeamsRef.current;
    const prevMode = previousMode.current;
    previousMode.current = mode;

    // Update the ref for next comparison
    previousGameTeamsRef.current = gameTeams;

    // Skip the first render when there's no previous state
    if (!previousGameTeams) return;

    // Check each team for state changes
    const previousById = new Map(
      previousGameTeams.map((team) => [team.id, team]),
    );
    gameTeams.forEach((currentTeam) => {
      const previousTeam = previousById.get(currentTeam.id);

      if (!previousTeam) return;

      // If gameTeamId is specified, only process that team
      if (gameTeamId && currentTeam.id !== gameTeamId) return;

      // Check for buzz-in (available -> selected)
      if (
        previousTeam.buzzerState === BuzzerState.available &&
        currentTeam.buzzerState === BuzzerState.selected
      ) {
        playBuzzInSound();
      }

      // Check for wrong answer (selected -> rejected)
      if (
        wrongBuzzCue(
          prevMode,
          mode,
          currentTeam.id,
          previousTeam.buzzerState === BuzzerState.selected &&
            currentTeam.buzzerState === BuzzerState.rejected,
        )
      ) {
        playWrongAnswerSound();
      }
    });
  }, [gameTeams, mode, gameTeamId, playBuzzInSound, playWrongAnswerSound]);

  // This component doesn't render anything visible
  return null;
}
