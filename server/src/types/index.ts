/**
 * Core type definitions for DOLERO server
 */

export interface Player {
  publicKey: string;
  socketId: string;
  isLoggedIn: boolean;
  currentMatchId?: string;
  loginTime: Date;
}

export interface MatchRequest {
  playerPublicKey: string;
  tableType: TableType;
  requestTime: Date;
}

export enum TableType {
  MICRO = 'MICRO',
  MEDIUM = 'MEDIUM',
  LARGE = 'LARGE'
}

export interface Match {
  matchId: string;
  player1: Player;
  player2: Player;
  tableType: TableType;
  createdAt: Date;
}

export interface WebSocketMessage {
  type: MessageType;
  data?: any;
  error?: string;
}

export enum MessageType {
  // Login messages
  LOGIN_REQUEST = 'LOGIN_REQUEST',
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  LOGIN_ERROR = 'LOGIN_ERROR',
  LOGOUT = 'LOGOUT',
  
  // Matchmaking messages
  MATCH_REQUEST = 'MATCH_REQUEST',
  MATCH_FOUND = 'MATCH_FOUND',
  MATCH_CANCELLED = 'MATCH_CANCELLED',
  OPPONENT_DISCONNECTED = 'OPPONENT_DISCONNECTED',
  MATCH_ERROR = 'MATCH_ERROR',
  
  // Game messages
  GAME_START = 'GAME_START',
  GAME_EVENT = 'GAME_EVENT',
  RELIC_SELECT = 'RELIC_SELECT',
  CARD_PLAY = 'CARD_PLAY',
  CARD_SWAP = 'CARD_SWAP',
  CARD_LOCK = 'CARD_LOCK',
  BETTING_ACTION = 'BETTING_ACTION',
  CLIENT_READY = 'CLIENT_READY', // General ready signal for phase transitions
  FORFEIT = 'FORFEIT', // ⭐ Player surrenders the game
  
  // Seed generation
  SEED_REQUEST = 'SEED_REQUEST',
  SEED_RESPONSE = 'SEED_RESPONSE',
  
  // DoleroWallet requests
  GET_DOLERO_WALLET_PUBLIC = 'GET_DOLERO_WALLET_PUBLIC',
  GET_DOLERO_WALLET_PUBLIC_RESPONSE = 'GET_DOLERO_WALLET_PUBLIC_RESPONSE',
  GET_DOLERO_WALLET_PRIVATE = 'GET_DOLERO_WALLET_PRIVATE',
  GET_DOLERO_WALLET_PRIVATE_RESPONSE = 'GET_DOLERO_WALLET_PRIVATE_RESPONSE',
  GET_DOLERO_WALLET_BALANCE = 'GET_DOLERO_WALLET_BALANCE',
  GET_DOLERO_WALLET_BALANCE_RESPONSE = 'GET_DOLERO_WALLET_BALANCE_RESPONSE',
  REQUEST_DOLEROWALLET_WITHDRAWAL = 'REQUEST_DOLEROWALLET_WITHDRAWAL',
  REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE = 'REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE',
  
  // General
  PING = 'PING',
  PONG = 'PONG',
  ERROR = 'ERROR'
}

export interface LoginRequestData {
  publicKey: string;
}

export interface MatchRequestData {
  tableType: TableType;
}

export interface MatchFoundData {
  matchId: string;
  opponentPublicKey: string;
  tableType: TableType;
  playerRole: 'PLAYER_1' | 'PLAYER_2'; // Indicates if you're player 1 or 2
}

export interface SeedRequestData {
  purpose?: string; // Optional: 'deck', 'relic', etc.
}

export interface SeedResponseData {
  seed: string; // 24-character random seed
  timestamp: string;
}

// Game action data types
export interface GameStartData {
  gameId: string;
  matchId: string;
}

export interface RelicSelectData {
  gameId: string;
  relicType: string; // RelicType enum as string
}

export interface CardPlayData {
  gameId: string;
  cardId: string;
  // No position - cards are just marked as "played" and ordered on lock
}

export interface CardSwapData {
  gameId: string;
  cardIds?: string[]; // Optional - entire hand is swapped regardless
}

export interface CardLockData {
  gameId: string;
  cardOrder: string[]; // Final reveal order of card IDs [slot0, slot1, slot2]
}

export interface BettingActionData {
  gameId: string;
  action: string; // 'REVEAL', 'RAISE', 'CALL', 'FOLD'
  amount?: number; // For RAISE action
}

export interface ClientReadyData {
  gameId: string;
  // No phase field needed - server tracks which phase it's waiting for
}

// ⭐ NEW: Forfeit game
export interface ForfeitData {
  gameId: string;
}

// DoleroWallet request/response
export interface GetDoleroWalletPublicData {
  // No data needed - uses logged-in player's public key
}

export interface GetDoleroWalletPublicResponseData {
  mainWalletPublicKey: string;
  doleroPublicKey: string;
  createdAt: string;
}

export interface GetDoleroWalletPrivateData {
  // No data needed - uses logged-in player's public key
}

export interface GetDoleroWalletPrivateResponseData {
  mainWalletPublicKey: string;
  doleroPublicKey: string;
  doleroPrivateKey: string; // ⚠️ WARNING: Sending private key to client is dangerous!
  createdAt: string;
}

export interface GetDoleroWalletBalanceData {
  // No data needed - uses logged-in player's public key
}

export interface GetDoleroWalletBalanceResponseData {
  doleroPublicKey: string;
  balance: number; // Balance in SOL
  balanceLamports: number; // Balance in lamports (1 SOL = 1,000,000,000 lamports)
}

// DoleroWallet withdrawal request/response
export interface RequestDoleroWalletWithdrawalData {
  targetAddress: string; // Destination wallet address
  amount: number; // Amount in SOL to withdraw
}

export interface RequestDoleroWalletWithdrawalResponseData {
  success: boolean;
  signature?: string; // Transaction signature if successful
  reason?: string; // Error reason if failed
  amount?: number; // Amount that was transferred (for confirmation)
  targetAddress?: string; // Target address (for confirmation)
}

// Re-export doleroWallet types
export * from './doleroWallet';

