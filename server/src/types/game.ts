/**
 * Game-specific type definitions for DOLERO
 */

import { Player, TableType } from './index';

// Card types
export enum CardSuit {
  HEARTS = 'HEARTS',
  DIAMONDS = 'DIAMONDS',
  CLUBS = 'CLUBS',
  SPADES = 'SPADES'
}

export enum CardRank {
  ACE = 'ACE',
  TWO = '2',
  THREE = '3',
  FOUR = '4',
  FIVE = '5',
  SIX = '6',
  SEVEN = '7',
  EIGHT = '8',
  NINE = '9',
  TEN = '10',
  JACK = 'JACK',
  QUEEN = 'QUEEN',
  KING = 'KING'
}

export interface Card {
  suit: CardSuit;
  rank: CardRank;
  id: string; // Unique identifier for the card
}

// Relic types
export enum RelicType {
  HIGH_STAKES = 'HIGH_STAKES',
  VAMPIRISM = 'VAMPIRISM',
  THE_CLOSER = 'THE_CLOSER',
  FAIR_GAME = 'FAIR_GAME',
  FAST_HAND = 'FAST_HAND',
  THIRD_EYE = 'THIRD_EYE',
  JOKER = 'JOKER',
  SKIP = 'SKIP'
}

export interface Relic {
  type: RelicType;
  name: string;
  description: string;
}

// Game phases
export enum GamePhase {
  WAITING_FOR_PLAYERS = 'WAITING_FOR_PLAYERS',
  RELIC_SELECTION = 'RELIC_SELECTION',
  CARD_PLAYING = 'CARD_PLAYING',
  BETTING = 'BETTING',
  RESOLUTION = 'RESOLUTION',
  WAITING_FOR_NEXT_ROUND = 'WAITING_FOR_NEXT_ROUND',
  GAME_ENDED = 'GAME_ENDED'
}

// Player state in game
export interface PlayerGameState {
  player: Player;
  hearts: number;
  hand: Card[]; // Cards in hand (not yet played)
  tableCards: (Card | null)[]; // Cards on table [pos1, pos2, pos3]
  playedCardsPool?: Card[]; // Cards that have been played but not yet positioned
  selectedRelic: RelicType | null;
  relicsOffered: RelicType[]; // 3 relics offered to this specific player
  swapsRemaining: number;
  hasLockedCards: boolean;
  alreadyBettedInPot: number; // Total SOL committed across entire game
  currentRoundBettingAction: BettingAction | null; // What they chose this round (REVEAL/RAISE/CALL/FOLD)
  isReady: boolean; // Ready for phase transitions
  lastSwapRevealed?: Card[]; // For Third Eye relic
}

// Round state
export interface RoundState {
  roundNumber: number;
  phase: GamePhase;
  player1State: PlayerGameState;
  player2State: PlayerGameState;
  pot: number;
  currentRaiseAmount: number; // Current highest raise amount this round
  lastRaiser: string | null; // Public key of last player to raise this round
  relicsOffered: RelicType[]; // 3 relics offered this round
  phaseStartTime: Date;
  phaseTimeLimit: number; // seconds
  winner: string | null; // Public key of round winner
  player1ReadyForNext: boolean; // Player 1 ready for next round
  player2ReadyForNext: boolean; // Player 2 ready for next round
  firstJokerResult: 'GOOD' | 'BAD' | null; // 🎭 JokerLogic: First joker result determines second joker
}

// Game state
export interface GameState {
  gameId: string;
  matchId: string;
  tableType: TableType;
  player1: Player;
  player2: Player;
  currentRound: RoundState | null;
  gamePhase: GamePhase;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  winner: string | null; // Public key of game winner
  initialPot: number; // Seat fees
  escrowPublicKey: string | null; // Escrow account holding game funds
}

// Betting actions
export enum BettingAction {
  REVEAL = 'REVEAL',
  RAISE = 'RAISE',
  CALL = 'CALL',
  FOLD = 'FOLD'
}

export interface BettingMove {
  action: BettingAction;
  amount?: number; // For RAISE
}

// Game events (for notifications to clients)
export enum GameEventType {
  GAME_STARTED = 'GAME_STARTED',
  PHASE_CHANGED = 'PHASE_CHANGED',
  RELIC_SELECTION_REQUIRED = 'RELIC_SELECTION_REQUIRED',
  RELIC_SELECTED = 'RELIC_SELECTED',
  CARDS_DEALT = 'CARDS_DEALT',
  CARD_PLAYED = 'CARD_PLAYED',
  CARDS_SWAPPED = 'CARDS_SWAPPED',
  CARDS_LOCKED = 'CARDS_LOCKED',
  CARDS_REVEALED_PARTIAL = 'CARDS_REVEALED_PARTIAL',
  RESOLUTION_REVEAL = 'RESOLUTION_REVEAL',
  BETTING_ACTION = 'BETTING_ACTION',
  POT_CHANGED = 'POT_CHANGED',
  ROUND_ENDED = 'ROUND_ENDED',
  PLAYER_READY = 'PLAYER_READY',
  GAME_ENDED = 'GAME_ENDED',
  TIMER_UPDATE = 'TIMER_UPDATE',
  PLAYER_DISCONNECTED = 'PLAYER_DISCONNECTED'
}

export interface GameEvent {
  type: GameEventType;
  gameId: string;
  data: any;
  timestamp: Date;
}

// Message types for game actions
export interface RelicSelectionData {
  gameId: string;
  relicType: RelicType;
}

export interface CardPlayData {
  gameId: string;
  cardId: string;
  position: number; // 0, 1, or 2 (positions 1, 2, 3 in game)
}

export interface CardSwapData {
  gameId: string;
  cardIds: string[]; // Cards to swap from hand
}

export interface CardRearrangeData {
  gameId: string;
  newOrder: number[]; // New positions [0, 1, 2]
}

export interface LockCardsData {
  gameId: string;
}

export interface BettingActionData {
  gameId: string;
  action: BettingAction;
  amount?: number;
}

// Table configuration
export interface TableConfig {
  seatFee: number;
  maxBet: number;
  rakePercentage: number;
  rakeCap: number;
}

export const TABLE_CONFIGS: Record<TableType, TableConfig> = {
  [TableType.MICRO]: {
    seatFee: 0.01,
    maxBet: 0.15,
    rakePercentage: 3,
    rakeCap: 0.006
  },
  [TableType.MEDIUM]: {
    seatFee: 0.05,
    maxBet: 1.25,
    rakePercentage: 3,
    rakeCap: 0.05
  },
  [TableType.LARGE]: {
    seatFee: 0.5,
    maxBet: 15,
    rakePercentage: 3,
    rakeCap: 0.1
  }
};

// Relic definitions
export const RELICS: Record<RelicType, Relic> = {
  [RelicType.HIGH_STAKES]: {
    type: RelicType.HIGH_STAKES,
    name: 'High Stakes',
    description: 'Win: Opponent loses 2 hearts instead of 1. Lose: You lose 2 hearts instead of 1'
  },
  [RelicType.VAMPIRISM]: {
    type: RelicType.VAMPIRISM,
    name: 'Vampirism',
    description: 'If you lose: Enemy heals one heart. If you win: Heal one heart'
  },
  [RelicType.THE_CLOSER]: {
    type: RelicType.THE_CLOSER,
    name: 'The Closer',
    description: 'Stand on 21: Heal 1 heart. Reveal your three cards during bet phase'
  },
  [RelicType.FAIR_GAME]: {
    type: RelicType.FAIR_GAME,
    name: 'Fair Game',
    description: 'Negate all relics and jokers in the round'
  },
  [RelicType.FAST_HAND]: {
    type: RelicType.FAST_HAND,
    name: 'Fast Hand',
    description: 'Gain +1 swap (3 total), timer reduced to 10 seconds for yourself to play'
  },
  [RelicType.THIRD_EYE]: {
    type: RelicType.THIRD_EYE,
    name: 'Third Eye',
    description: '-1 swap (1 total). Gives you two options for the third card: a real card and a random decoy'
  },
  [RelicType.JOKER]: {
    type: RelicType.JOKER,
    name: 'Joker',
    description: '50/50 chance: The Magician (+1 swap) or Bad Joker (-1 swap)'
  },
  [RelicType.SKIP]: {
    type: RelicType.SKIP,
    name: 'Skip',
    description: 'Skip relic selection, play with default settings'
  }
};

