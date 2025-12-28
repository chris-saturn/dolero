/**
 * MatchmakingService
 * Handles matchmaking logic for players
 * - Queue players by table type
 * - Match players when 2 are available
 * - Notify players when match is found
 */

import { MatchRequest, Match, TableType, WebSocketMessage, MessageType, MatchRequestData, MatchFoundData, Player } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { PlayerLoginService } from './PlayerLoginService';

export class MatchmakingService {
  private matchQueues: Map<TableType, MatchRequest[]>; // Table type -> queue of waiting players
  private activeMatches: Map<string, Match>; // matchId -> Match
  private playerToMatchRequest: Map<string, MatchRequest>; // publicKey -> MatchRequest

  constructor(private playerLoginService: PlayerLoginService) {
    this.matchQueues = new Map();
    this.activeMatches = new Map();
    this.playerToMatchRequest = new Map();

    // Initialize queues for all table types
    Object.values(TableType).forEach(tableType => {
      this.matchQueues.set(tableType, []);
    });
  }

  /**
   * Requests a match for a player
   * @param publicKey - Player's public key
   * @param tableType - Table type to match on
   * @returns Success message or error message
   */
  requestMatch(publicKey: string, tableType: TableType): WebSocketMessage {
    // Verify player is logged in
    const player = this.playerLoginService.getPlayer(publicKey);
    if (!player || !player.isLoggedIn) {
      return {
        type: MessageType.MATCH_ERROR,
        error: 'Player must be logged in to request a match'
      };
    }

    // Check if player already has an active match
    if (player.currentMatchId) {
      return {
        type: MessageType.MATCH_ERROR,
        error: 'Player already has an active match'
      };
    }

    // Check if player already has a pending match request
    if (this.playerToMatchRequest.has(publicKey)) {
      return {
        type: MessageType.MATCH_ERROR,
        error: 'Player already has a pending match request'
      };
    }

    // Validate table type
    if (!Object.values(TableType).includes(tableType)) {
      return {
        type: MessageType.MATCH_ERROR,
        error: 'Invalid table type'
      };
    }

    // Create match request
    const matchRequest: MatchRequest = {
      playerPublicKey: publicKey,
      tableType,
      requestTime: new Date()
    };

    // Add to queue
    const queue = this.matchQueues.get(tableType)!;
    queue.push(matchRequest);
    this.playerToMatchRequest.set(publicKey, matchRequest);
    
    console.log(`[MatchmakingService] Player ${publicKey} added to ${tableType} queue`);
    console.log(`[MatchmakingService] ${tableType} queue size: ${queue.length}`);

    // Try to find a match
    const matchResult = this.tryMatchPlayers(tableType);

    if (matchResult) {
      // Get the actual match to determine which player is which
      const match = this.getMatch(matchResult.matchId);
      
      // Return match data from the perspective of the requesting player
      if (match) {
        if (match.player1.publicKey === publicKey) {
          // Requesting player is player 1, opponent is player 2
          return {
            type: MessageType.MATCH_FOUND,
            data: {
              matchId: matchResult.matchId,
              opponentPublicKey: match.player2.publicKey,
              tableType: matchResult.tableType,
              playerRole: 'PLAYER_1' as const
            }
          };
        } else {
          // Requesting player is player 2, opponent is player 1
          return {
            type: MessageType.MATCH_FOUND,
            data: {
              matchId: matchResult.matchId,
              opponentPublicKey: match.player1.publicKey,
              tableType: matchResult.tableType,
              playerRole: 'PLAYER_2' as const
            }
          };
        }
      }
    }

    // No match found yet, player is queued
    return {
      type: MessageType.MATCH_REQUEST,
      data: {
        tableType,
        status: 'queued',
        message: 'Waiting for opponent...'
      }
    };
  }

  /**
   * Cancels a match request for a player
   * @param publicKey - Player's public key
   * @returns Success message or error message
   */
  cancelMatchRequest(publicKey: string): WebSocketMessage {
    const matchRequest = this.playerToMatchRequest.get(publicKey);
    if (!matchRequest) {
      return {
        type: MessageType.MATCH_ERROR,
        error: 'No active match request found'
      };
    }

    // Remove from queue
    const queue = this.matchQueues.get(matchRequest.tableType)!;
    const index = queue.findIndex(req => req.playerPublicKey === publicKey);
    if (index !== -1) {
      queue.splice(index, 1);
    }

    this.playerToMatchRequest.delete(publicKey);

    return {
      type: MessageType.MATCH_CANCELLED,
      data: {
        message: 'Match request cancelled'
      }
    };
  }

  /**
   * Tries to match two players from the queue
   * @param tableType - Table type to match
   * @returns MatchFoundData if match found, null otherwise
   */
  private tryMatchPlayers(tableType: TableType): MatchFoundData | null {
    const queue = this.matchQueues.get(tableType)!;

    // Need at least 2 players to match
    if (queue.length < 2) {
      console.log(`[MatchmakingService] Not enough players in ${tableType} queue: ${queue.length}`);
      return null;
    }
    
    console.log(`[MatchmakingService] Attempting to match players in ${tableType} queue...`);

    // Get first two players from queue
    const player1Request = queue.shift()!;
    const player2Request = queue.shift()!;

    // Get player objects
    const player1 = this.playerLoginService.getPlayer(player1Request.playerPublicKey);
    const player2 = this.playerLoginService.getPlayer(player2Request.playerPublicKey);

    // Verify both players are still logged in
    if (!player1 || !player1.isLoggedIn || !player2 || !player2.isLoggedIn) {
      // If one player disconnected, put the other back in queue
      if (player1 && player1.isLoggedIn) {
        queue.unshift(player1Request);
      }
      if (player2 && player2.isLoggedIn) {
        queue.unshift(player2Request);
      }
      return null;
    }

    // Create match
    const matchId = uuidv4();
    const match: Match = {
      matchId,
      player1,
      player2,
      tableType,
      createdAt: new Date()
    };

    // Update player states
    player1.currentMatchId = matchId;
    player2.currentMatchId = matchId;

    // Store match
    this.activeMatches.set(matchId, match);

    // Remove from pending requests
    this.playerToMatchRequest.delete(player1Request.playerPublicKey);
    this.playerToMatchRequest.delete(player2Request.playerPublicKey);

    // Return match data for both players
    return {
      matchId,
      opponentPublicKey: player2.publicKey,
      tableType,
      playerRole: 'PLAYER_1' as const
    };
  }

  /**
   * Gets match by ID
   * @param matchId - Match ID
   * @returns Match object or undefined
   */
  getMatch(matchId: string): Match | undefined {
    return this.activeMatches.get(matchId);
  }

  /**
   * Gets match by player public key
   * @param publicKey - Player's public key
   * @returns Match object or undefined
   */
  getMatchByPlayer(publicKey: string): Match | undefined {
    const player = this.playerLoginService.getPlayer(publicKey);
    if (!player || !player.currentMatchId) {
      return undefined;
    }
    return this.activeMatches.get(player.currentMatchId);
  }

  /**
   * Removes a match (when game ends)
   * @param matchId - Match ID
   */
  removeMatch(matchId: string): void {
    const match = this.activeMatches.get(matchId);
    if (match) {
      // Clear player match references
      const player1 = this.playerLoginService.getPlayer(match.player1.publicKey);
      const player2 = this.playerLoginService.getPlayer(match.player2.publicKey);
      
      if (player1) {
        player1.currentMatchId = undefined;
      }
      if (player2) {
        player2.currentMatchId = undefined;
      }

      this.activeMatches.delete(matchId);
    }
  }

  /**
   * Handles player disconnect - cancels match request and cleans up
   * @param publicKey - Player's public key
   * @returns Match that was cancelled (if any) so server can notify the other player
   */
  handlePlayerDisconnect(publicKey: string): Match | undefined {
    // Cancel any pending match request
    this.cancelMatchRequest(publicKey);

    // If player is in an active match (but game hasn't started), handle match cleanup
    const match = this.getMatchByPlayer(publicKey);
    if (match) {
      console.log(`[MatchmakingService] Player ${publicKey} disconnected from match ${match.matchId} (before game start)`);
      // Match cleanup logic can be handled here or by game service
      // Remove the match and return it so server can notify the other player
      this.removeMatch(match.matchId);
      return match;
    }
    
    return undefined;
  }

  /**
   * Gets queue status for a table type (for debugging/admin)
   * @param tableType - Table type
   * @returns Number of players in queue
   */
  getQueueSize(tableType: TableType): number {
    return this.matchQueues.get(tableType)?.length || 0;
  }

  /**
   * Gets all active matches (for debugging/admin)
   * @returns Array of active matches
   */
  getAllActiveMatches(): Match[] {
    return Array.from(this.activeMatches.values());
  }

  /**
   * Gets all matchmaking queues with player details (for monitoring)
   * @returns Map of table type to array of match requests
   */
  getAllQueues(): Map<TableType, MatchRequest[]> {
    return new Map(this.matchQueues);
  }
}

