/**
 * PlayerLoginService
 * Handles player authentication and session management
 * - Login with public key
 * - Prevents duplicate logins (same public key)
 * - Manages active player sessions
 * - Creates doleroWallet for each player on login
 */

import { Player, WebSocketMessage, MessageType, LoginRequestData, DoleroWallet } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { DoleroWalletCreationService } from './DoleroWalletCreationService';

export class PlayerLoginService {
  private players: Map<string, Player>; // publicKey -> Player
  private socketToPlayer: Map<string, string>; // socketId -> publicKey
  private doleroWalletService: DoleroWalletCreationService; // DoleroWallet management
  
  // ⚙️ DEV MODE: Set to true to allow duplicate wallet connections for debugging
  public ALLOW_DUPLICATE_WALLETS = false; // 🔴 Set to true for dev mode
  //Single Source of Truth : SSOT

  constructor(doleroWalletService?: DoleroWalletCreationService) {
    this.players = new Map();
    this.socketToPlayer = new Map();
    this.doleroWalletService = doleroWalletService || new DoleroWalletCreationService();
  }

  /**
   * Attempts to log in a player with their public key
   * @param publicKey - Solana public key of the player
   * @param socketId - WebSocket connection ID
   * @returns Success message or error message
   */
  async login(publicKey: string, socketId: string): Promise<WebSocketMessage> {
    // Trim whitespace from public key
    publicKey = publicKey.trim();
    
    // Validate public key format (basic validation)
    if (!this.isValidPublicKey(publicKey)) {
      return {
        type: MessageType.LOGIN_ERROR,
        error: 'Invalid public key format'
      };
    }

    // Check if this public key is already logged in (unless dev mode allows duplicates)
    if (!this.ALLOW_DUPLICATE_WALLETS) {
      const existingPlayer = this.players.get(publicKey);
      if (existingPlayer && existingPlayer.isLoggedIn) {
        return {
          type: MessageType.LOGIN_ERROR,
          error: 'This public key is already logged in on another connection'
        };
      }
    }

    // Check if this socket is already associated with a player
    const existingPublicKey = this.socketToPlayer.get(socketId);
    if (existingPublicKey && existingPublicKey !== publicKey) {
      // Logout the previous player on this socket
      this.logout(socketId);
    }

    // 🔑 Get or create doleroWallet for this player (silently in background)
    try {
      const doleroWallet = await this.doleroWalletService.getOrCreateDoleroWallet(publicKey);
      console.log(`[PlayerLoginService] DoleroWallet ready for ${publicKey}: ${doleroWallet.doleroPublicKey}`);
    } catch (error) {
      console.error('[PlayerLoginService] Error creating doleroWallet:', error);
      // Don't fail login if wallet creation fails - they can request it later
    }

    // Create or update player
    const player: Player = {
      publicKey,
      socketId,
      isLoggedIn: true,
      loginTime: new Date()
    };

    this.players.set(publicKey, player);
    this.socketToPlayer.set(socketId, publicKey);

    return {
      type: MessageType.LOGIN_SUCCESS,
      data: {
        publicKey,
        loginTime: player.loginTime.toISOString()
        // doleroWallet info removed - use GET_DOLERO_WALLET_PUBLIC/PRIVATE to request
      }
    };
  }

  /**
   * Logs out a player by socket ID
   * @param socketId - WebSocket connection ID
   */
  logout(socketId: string): void {
    const publicKey = this.socketToPlayer.get(socketId);
    if (publicKey) {
      const player = this.players.get(publicKey);
      if (player) {
        player.isLoggedIn = false;
        // Optionally remove from map, or keep for history
        // this.players.delete(publicKey);
      }
      this.socketToPlayer.delete(socketId);
    }
  }

  /**
   * Gets player by public key
   * @param publicKey - Player's public key
   * @returns Player object or undefined
   */
  getPlayer(publicKey: string): Player | undefined {
    return this.players.get(publicKey);
  }

  /**
   * Gets player by socket ID
   * @param socketId - WebSocket connection ID
   * @returns Player object or undefined
   */
  getPlayerBySocket(socketId: string): Player | undefined {
    const publicKey = this.socketToPlayer.get(socketId);
    if (!publicKey) return undefined;
    return this.players.get(publicKey);
  }

  /**
   * Checks if a player is logged in
   * @param publicKey - Player's public key
   * @returns True if player is logged in
   */
  isPlayerLoggedIn(publicKey: string): boolean {
    const player = this.players.get(publicKey);
    return player?.isLoggedIn === true;
  }

  /**
   * Validates public key format (basic validation for Solana)
   * @param publicKey - Public key to validate
   * @returns True if valid format
   */
  private isValidPublicKey(publicKey: string): boolean {
    // Solana public keys are base58 encoded, typically 32-44 characters
    // Basic validation: non-empty string, reasonable length
    if (!publicKey || typeof publicKey !== 'string') {
      return false;
    }
    
    // Trim whitespace
    const trimmed = publicKey.trim();
    
    // Check length (Solana keys are typically 32-44 chars in base58)
    // Allow a bit more flexibility: 30-50 characters to handle edge cases
    if (trimmed.length < 30 || trimmed.length > 50) {
      return false;
    }

    // Check for valid base58 characters (no 0, O, I, l)
    // Base58 alphabet: 123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz
    const base58Regex = /^[1-9A-HJ-NP-Za-km-z]+$/;
    return base58Regex.test(trimmed);
  }

  /**
   * Gets all logged-in players (for debugging/admin)
   * @returns Array of logged-in players
   */
  getAllLoggedInPlayers(): Player[] {
    return Array.from(this.players.values()).filter(p => p.isLoggedIn);
  }

  /**
   * Cleans up disconnected players (optional cleanup method)
   * @param socketId - Socket ID that disconnected
   */
  handleDisconnect(socketId: string): void {
    this.logout(socketId);
  }

  /**
   * Gets the doleroWallet for a player
   * @param publicKey - Player's public key
   * @returns DoleroWallet or null if not found
   */
  getDoleroWallet(publicKey: string): DoleroWallet | null {
    return this.doleroWalletService.getDoleroWallet(publicKey);
  }

  /**
   * Gets the DoleroWalletCreationService instance
   * @returns DoleroWalletCreationService
   */
  getDoleroWalletService(): DoleroWalletCreationService {
    return this.doleroWalletService;
  }
}

