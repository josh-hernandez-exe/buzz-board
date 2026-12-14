"use client";

import { PlayerGrouping } from "@/generated/prisma/enums";

import { GameUserInfoCard } from "@/app/_components/client/GameUserInfoCard";
import { GameUserTeamInfoCard } from "@/app/_components/client/GameUserTeamInfoCard";
import { GameBasicInfoCard } from "@/app/_components/client/GameBasicInfoCard";

import type { PrivateGameState, GameUserWithRelations } from "@/types";

export function InformationTab({
  gameState,
  gameUser,
}: {
  gameState: PrivateGameState;
  gameUser: GameUserWithRelations;
}) {
  const initialGameTeam = gameState.gameTeams.find(
    (team) => team.id === gameUser.gameTeamId,
  );

  const gameUsersInTeam = initialGameTeam
    ? initialGameTeam.gameUsers
        .map((userId) => gameState.gameUsers[userId])
        .filter((user): user is NonNullable<typeof user> => !!user)
    : [];

  return (
    <div className="flex flex-col gap-4">
      <GameBasicInfoCard game={gameState.game} />
      <GameUserInfoCard gameUser={gameUser} />
      {gameState.game.playerGrouping === PlayerGrouping.team && (
        <GameUserTeamInfoCard
          gameTeam={initialGameTeam}
          gameUsers={gameUsersInTeam}
        />
      )}
    </div>
  );
}
