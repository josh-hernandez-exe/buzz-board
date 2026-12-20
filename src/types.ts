import type {
  BuzzQueueStatus,
  Prisma,
  Game,
  GameTeam,
  GameUser,
  User,
} from "@/generated/prisma/browser";
import type { PublicGameModeView } from "@/utils/modes";

export type GameSettings = {
  freezeTeams?: boolean;
  chatOnDemand?: boolean;
  teamChatOff?: boolean;
  /**
   * The host's own "Points per tap" choices (src/utils/scoreSteps.ts).
   * Never sent to players: it can repeat hidden row values.
   */
  scoreSteps?: number[];
};

export type BasicGameInfo = Prisma.GameGetPayload<{
  select: {
    id: true;
    name: true;
    playerGrouping: true;
    code: true;
    isBuzzerListening: true;
    settings: true;
  };
}>;

/** A row on the host dashboard: counts only, never player credentials. */
export type DashboardGame = {
  id: Game["id"];
  name: Game["name"];
  code: Game["code"];
  playerGrouping: Game["playerGrouping"];
  /** @deprecated Response alias for older open tabs. Use playerGrouping. */
  format?: Game["playerGrouping"];
  status: Game["status"];
  createdAt: Game["createdAt"];
  finishedAt: Game["finishedAt"];
  numTeams: number;
  numPlayers: number;
  /** The caller's role: only the owner can delete. */
  myRole: "owner" | "cohost" | "moderator";
};

export type GameUserWithRelations = Prisma.GameUserGetPayload<{
  select: {
    id: true;
    name: true;
    index: true;
    data: true;
    gameId: true;
    gameTeamId: true;
    gameTeam: {
      select: {
        id: true;
        name: true;
        index: true;
      };
    };
    user: {
      select: {
        id: true;
        name: true;
        image: true;
      };
    };
  };
}>;

export type GameTeamWithRelations = Prisma.GameTeamGetPayload<{
  select: {
    id: true;
    name: true;
    index: true;
    gameId: true;
    gameUsers: {
      select: {
        id: true;
        name: true;
        index: true;
        user: { select: { image: true } };
      };
    };
  };
}>;

export type GameUserFromTeamWithRelations =
  GameTeamWithRelations["gameUsers"][number];

/** One projected Everyone message: its text and a sender label, no IDs. */
export type ProjectedMessage = {
  body: string;
  /** "Player 3 · Team 2", "Nova · Team 2" (names on), "Organizer"… */
  sender: string;
};

export type PublicGameState = {
  /** Newest Everyone messages first, without IDs. Null when off. */
  projectedMessages: ProjectedMessage[] | null;
  /**
   * @deprecated Bodies only, for older open display tabs. Use
   * projectedMessages.
   */
  projectedChat: string[] | null;
  game: {
    id: Game["id"];
    name: Game["name"];
    playerGrouping: Game["playerGrouping"];
    /** @deprecated Response alias for older open tabs. Use playerGrouping. */
    format?: Game["playerGrouping"];
    isBuzzerListening: Game["isBuzzerListening"];
    buzzerMode: Game["buzzerMode"];
    status: Game["status"];
    /** Only while new players may join; null otherwise. */
    joinCode: Game["code"] | null;
  };
  gameTeams: Array<{
    id: GameTeam["id"];
    name: GameTeam["name"];
    index: GameTeam["index"];
    buzzerState: GameTeam["buzzerState"];
    numPlayers: number;
    score: number;
  }>;
  /** Queue mode: the current question's queue, in order (teams only). */
  buzzQueue: {
    position: number;
    gameTeamId: string;
    status: BuzzQueueStatus;
  }[];
  /** The running game mode's board, never including hidden answers. */
  mode: PublicGameModeView | null;
};

export type GameTeamFromPublicState = PublicGameState["gameTeams"][number];
export type GameUserFromPrivateState = PrivateGameState["gameUsers"][string];

export type PrivateGameState = {
  game: {
    id: Game["id"];
    /** Binds a phone tap to the race visible when it was pressed. */
    buzzerWindow?: number;
    name: Game["name"];
    code: Game["code"];
    playerGrouping: Game["playerGrouping"];
    /** @deprecated Response alias for older open tabs. Use playerGrouping. */
    format?: Game["playerGrouping"];
    isBuzzerListening: Game["isBuzzerListening"];
    buzzerMode: Game["buzzerMode"];
    settings: Game["settings"] & GameSettings;
    status: Game["status"];
    finishedAt: Game["finishedAt"];
    joiningOpen: Game["joiningOpen"];
    teamAssignment: Game["teamAssignment"];
    chatEnabled: Game["chatEnabled"];
    /** Team games: only each team's captain buzzes and saves answers. */
    captainsOnly: Game["captainsOnly"];
  };
  gameTeams: Array<{
    id: GameTeam["id"];
    name: GameTeam["name"];
    index: GameTeam["index"];
    buzzerState: GameTeam["buzzerState"];
    allowMemberRename: GameTeam["allowMemberRename"];
    nameVersion: GameTeam["nameVersion"];
    /** Kept filled whenever the team has members (see captains.ts). */
    captainId: GameTeam["captainId"];
    gameUsers: Array<GameUser["id"]>;
    score: number;
  }>;
  gameUsers: Record<
    GameUser["id"],
    {
      id: GameUser["id"];
      name: GameUser["name"];
      index: GameUser["index"];
      gameTeamId: GameUser["gameTeamId"];
      allowSelfRename: GameUser["allowSelfRename"];
      nameVersion: GameUser["nameVersion"];
      image: User["image"] | undefined;
    }
  >;
  /**
   * The current buzzer window's winner, from the durable claim. The team is
   * the one the claim was made for. `gameUserId` is null only for a team
   * selected before claims were recorded.
   */
  buzzWinner: {
    gameUserId: GameUser["id"] | null;
    gameTeamId: GameTeam["id"];
  } | null;
  /** Queue mode: the current question's queue, in order. */
  buzzQueue: {
    id: string;
    position: number;
    gameTeamId: string;
    gameUserId: string;
    status: BuzzQueueStatus;
  }[];
  /** The running game mode's board, never including hidden answers. */
  mode: PublicGameModeView | null;
};

export type GameTeamFromPrivateState = PrivateGameState["gameTeams"][number];

export type WhoBuzzedIn = {
  game: {
    id: Game["id"];
    playerGrouping: Game["playerGrouping"];
    /** @deprecated Response alias for older open tabs. Use playerGrouping. */
    format?: Game["playerGrouping"];
    isBuzzerListening: Game["isBuzzerListening"];
  };
  gameUser:
    | {
        id: GameUser["id"];
        name: GameUser["name"];
        index: GameUser["index"];
        gameTeam: {
          id: GameTeam["id"];
          name: GameTeam["name"];
        };
        image: User["image"] | undefined;
      }
    | undefined;
};
