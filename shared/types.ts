export type UserRole = 'host' | 'participant';

export type GameStatus = 'waiting' | 'active' | 'paused' | 'ended';

export type VoteOption = 'A' | 'B';

export type HostActionType =
  | 'start_game'
  | 'pause_game'
  | 'resume_game'
  | 'open_voting'
  | 'close_voting'
  | 'reveal_results'
  | 'hide_results'
  | 'reveal_names'
  | 'hide_names'
  | 'next_round'
  | 'end_game'
  | 'reset_game'
  | 'delete_room';

export interface UserProfile {
  id: string;
  displayName: string;
  role: UserRole;
  roomCode: string;
  joinedAt: string;
  /** True when another participant already used the exact same display name */
  nameAdjusted?: boolean;
}

export interface RoomMeta {
  exists: boolean;
  roomCode: string;
  status?: GameStatus;
  participantCount?: number;
  connectedCount?: number;
  expiresAt?: string;
}

export interface GameSession {
  id: string;
  roomCode: string;
  title: string;
  status: GameStatus;
  currentRound: number;
  votingOpen: boolean;
  resultsVisible: boolean;
  namesVisible: boolean;
  totalRounds: number;
  participantCount: number;
  connectedCount: number;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Question {
  id: string;
  sessionId: string;
  roundNumber: number;
  title: string;
  questionText: string;
  optionA: string;
  optionB: string;
}

export interface RoundAggregate {
  questionId: string;
  roundNumber: number;
  optionACount: number;
  optionBCount: number;
  totalVotes: number;
  optionAPercent: number;
  optionBPercent: number;
}

export interface MyVote {
  id: string;
  questionId: string;
  selectedOption: VoteOption;
  createdAt: string;
}

/**
 * Strictly sanitized payload sent to participants over WebSocket.
 * NEVER includes other participants' names, tokens, or individual vote choices.
 */
export interface ParticipantGameState {
  profile: {
    id: string;
    displayName: string;
    role: UserRole;
  };
  session: Omit<GameSession, 'namesVisible'>;
  currentQuestion: Question | null;
  myCurrentVote: MyVote | null;
  /** Present ONLY when session.resultsVisible === true or session.status === 'ended'. */
  currentResults: RoundAggregate | null;
  /** Present ONLY when session.status === 'ended'. */
  finalSummary: {
    totalParticipants: number;
    totalVotesSubmitted: number;
    myVotesCount: number;
    rounds: Array<{
      question: Question;
      results: RoundAggregate;
      mySelectedOption: VoteOption | null;
    }>;
  } | null;
}

/**
 * Host-only participant entry returned ONLY when namesVisible === true.
 * Intentionally omits individual A/B vote selections per privacy rules.
 */
export interface RevealedParticipant {
  id: string;
  displayName: string;
  joinedAt: string;
  online: boolean;
  hasVotedCurrentRound: boolean;
  totalRoundsVoted: number;
}

export interface HostDashboardState {
  session: GameSession;
  questions: Question[];
  currentQuestion: Question | null;
  stats: {
    totalParticipants: number;
    connectedParticipants: number;
    votedCurrentRound: number;
    remainingCurrentRound: number;
    participationPercent: number;
    totalVotesAllRounds: number;
  };
  roundResults: RoundAggregate[];
  currentResults: RoundAggregate | null;
  /**
   * Explicitly `null` whenever session.namesVisible === false so participant names
   * are never transmitted over WebSockets before the host clicks "Reveal Names".
   */
  revealedParticipants: RevealedParticipant[] | null;
}

export interface ApiErrorPayload {
  error: string;
  code?: string;
}
