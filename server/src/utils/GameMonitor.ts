/**
 * GameMonitor - TUI display for game server status
 * Provides a colored console interface to monitor active games
 */

import chalk from 'chalk';
import boxen from 'boxen';
import Table from 'cli-table3';
import { GameService } from '../services/GameService';
import { MatchmakingService } from '../services/MatchmakingService';
import { PlayerLoginService } from '../services/PlayerLoginService';
import { GameState, RoundState, GamePhase, Card } from '../types/game';
import { TableType } from '../types';

export enum MonitorView {
  ALL = 'ALL',
  CONNECTIONS = 'CONNECTIONS',
  MATCHMAKING = 'MATCHMAKING',
  GAMES = 'GAMES'
}

interface GameLogEntry {
  timestamp: Date;
  event: string;
  details?: string;
}

interface EndedGameInfo {
  gameId: string;
  endedAt: Date;
  winner: string | null;
  reason: string;
  player1: string;
  player2: string;
  finalScore: { p1Hearts: number; p2Hearts: number };
}

export class GameMonitor {
  private gameService: GameService;
  private matchmakingService: MatchmakingService;
  private playerLoginService: PlayerLoginService;
  private activeConnectionCount: number;
  private activeConnectionIds: string[];
  private startTime: number;
  private currentView: MonitorView;
  private gameLogs: Map<string, GameLogEntry[]>; // gameId -> log entries
  private maxLogEntries: number = 5; // Show last 5 events per game
  private endedGames: EndedGameInfo[] = []; // Recently ended games
  private maxEndedGames: number = 3; // Show last 3 ended games
  private endedGameTTL: number = 60000; // Remove ended games after 60 seconds

  constructor(
    gameService: GameService, 
    matchmakingService: MatchmakingService,
    playerLoginService: PlayerLoginService,
    getConnectionCount: () => number,
    getConnectionIds: () => string[]
  ) {
    this.gameService = gameService;
    this.matchmakingService = matchmakingService;
    this.playerLoginService = playerLoginService;
    this.activeConnectionCount = 0;
    this.activeConnectionIds = [];
    this.startTime = Date.now();
    this.currentView = MonitorView.ALL;
    this.gameLogs = new Map();
    
    // Store the getters as bound methods
    this.updateConnectionInfo = () => {
      this.activeConnectionCount = getConnectionCount();
      this.activeConnectionIds = getConnectionIds();
    };
  }

  private updateConnectionInfo: () => void;

  /**
   * Add an event to a game's log
   */
  addGameLog(gameId: string, event: string, details?: string): void {
    if (!this.gameLogs.has(gameId)) {
      this.gameLogs.set(gameId, []);
    }
    
    const logs = this.gameLogs.get(gameId)!;
    logs.unshift({ // Add to beginning (newest first)
      timestamp: new Date(),
      event,
      details
    });
    
    // Keep only the last N entries
    if (logs.length > this.maxLogEntries) {
      logs.pop();
    }
  }

  /**
   * Archive a game when it ends
   */
  archiveEndedGame(gameId: string, winner: string | null, reason: string): void {
    const game = this.gameService.getGame(gameId);
    if (!game || !game.currentRound) return;

    const endedGame: EndedGameInfo = {
      gameId,
      endedAt: new Date(),
      winner,
      reason,
      player1: game.player1.publicKey,
      player2: game.player2.publicKey,
      finalScore: {
        p1Hearts: game.currentRound.player1State.hearts,
        p2Hearts: game.currentRound.player2State.hearts
      }
    };

    this.endedGames.unshift(endedGame); // Add to beginning (newest first)

    // Keep only the last N ended games
    if (this.endedGames.length > this.maxEndedGames) {
      this.endedGames.pop();
    }

    // Clean up old ended games (older than TTL)
    this.cleanupOldEndedGames();
  }

  /**
   * Clean up ended games older than TTL
   */
  private cleanupOldEndedGames(): void {
    const now = Date.now();
    this.endedGames = this.endedGames.filter(game => {
      const age = now - game.endedAt.getTime();
      return age < this.endedGameTTL;
    });
  }

  /**
   * Get logs for a game
   */
  getGameLogs(gameId: string): GameLogEntry[] {
    return this.gameLogs.get(gameId) || [];
  }

  /**
   * Clear logs for ended games
   */
  clearGameLogs(gameId: string): void {
    this.gameLogs.delete(gameId);
  }

  /**
   * Set current view
   */
  setView(view: MonitorView): void {
    this.currentView = view;
  }

  /**
   * Display the current status based on view
   */
  displayStatus(): void {
    this.updateConnectionInfo();
    console.clear();
    
    // Header
    this.displayHeader();
    
    // Display based on current view
    switch (this.currentView) {
      case MonitorView.ALL:
        this.displayConnections();
        this.displayMatchmakingQueues();
        this.displayGames();
        break;
      case MonitorView.CONNECTIONS:
        this.displayConnections();
        break;
      case MonitorView.MATCHMAKING:
        this.displayMatchmakingQueues();
        break;
      case MonitorView.GAMES:
        this.displayGames();
        break;
    }
    
    // Footer with controls
    this.displayFooter();
  }

  /**
   * Display header with server info
   */
  private displayHeader(): void {
    const header = boxen(chalk.bold.cyan('DOLERO SERVER - GAME MONITOR'), {
      padding: { top: 0, bottom: 0, left: 2, right: 2 },
      margin: { top: 1, bottom: 0, left: 1, right: 1 },
      borderStyle: 'double',
      borderColor: 'cyan'
    });
    
    console.log(header);
    
    const games = this.gameService.getAllGames();
    const uptime = this.getUptime();
    const viewName = chalk.yellow(`[${this.currentView}]`);
    
    console.log(
      chalk.gray(`  Active Games: ${games.length}`) +
      chalk.gray(`     Connections: ${this.activeConnectionCount}`) +
      chalk.gray(`     Uptime: ${uptime}`) +
      `     ${viewName}`
    );
    console.log();
  }

  /**
   * Display active connections and logged-in players
   */
  private displayConnections(): void {
    const loggedInPlayers = this.playerLoginService.getAllLoggedInPlayers();
    
    console.log(chalk.bold('  🔌 Active Connections & Players:'));
    console.log(chalk.gray(`     Total Connections: ${this.activeConnectionCount}  |  Logged In: ${loggedInPlayers.length}`));
    console.log();
    
    if (loggedInPlayers.length === 0) {
      console.log(chalk.dim('     No logged-in players'));
      console.log();
      return;
    }
    
    // Display logged-in players with their socket IDs
    for (const player of loggedInPlayers) {
      const playerShort = player.publicKey.substring(0, 16) + '...';
      const socketShort = player.socketId?.substring(0, 8) || 'N/A';
      const statusIcon = player.isLoggedIn ? chalk.green('●') : chalk.red('○');
      
      console.log(chalk.dim(`     ${statusIcon} ${chalk.cyan(playerShort)}  ${chalk.gray(`[${socketShort}]`)}`));
    }
    
    console.log();
  }

  /**
   * Display matchmaking queues
   */
  private displayMatchmakingQueues(): void {
    const queues = this.matchmakingService.getAllQueues();
    let totalInQueue = 0;
    const queueDetails: string[] = [];

    // Count total and build display strings
    for (const [tableType, requests] of queues.entries()) {
      if (requests.length > 0) {
        totalInQueue += requests.length;
        const color = this.getTableTypeColor(tableType);
        queueDetails.push(chalk[color](`${tableType}: ${requests.length}`));
      }
    }

    console.log(chalk.bold('  📋 Matchmaking Queues:'));
    
    if (totalInQueue === 0) {
      console.log(chalk.dim('     No players in queue'));
      console.log();
      return;
    }

    console.log(`     ${queueDetails.join('  |  ')}  ${chalk.gray(`(Total: ${totalInQueue})`)}`);
    console.log();
    
    // Show player details if any
    for (const [tableType, requests] of queues.entries()) {
      if (requests.length > 0) {
        const color = this.getTableTypeColor(tableType);
        console.log(chalk.dim(`     ${chalk[color](tableType)}:`));
        
        for (const request of requests) {
          const playerShort = request.playerPublicKey.substring(0, 16) + '...';
          const waitTime = this.getWaitTime(request.requestTime);
          console.log(chalk.dim(`       • ${playerShort}  ${chalk.yellow(`⏱️  ${waitTime}`)}`));
        }
      }
    }
    
    console.log();
  }

  /**
   * Display active games
   */
  private displayGames(): void {
    const allGames = this.gameService.getAllGames();
    
    // Filter to only show active games (not ended)
    const activeGames = allGames.filter(game => 
      !game.endedAt && game.gamePhase !== GamePhase.GAME_ENDED
    );
    
    // Show active games
    console.log(chalk.bold('  🎮 Active Games:'));
    
    if (activeGames.length === 0) {
      console.log(chalk.dim('     No active games'));
    } else {
      console.log();
      for (const game of activeGames) {
        this.displayGame(game);
      }
    }
    
    // Show recently ended games
    if (this.endedGames.length > 0) {
      console.log(chalk.bold('  🏁 Recently Ended Games:'));
      console.log();
      for (const endedGame of this.endedGames) {
        this.displayEndedGame(endedGame);
      }
    }
    
    console.log();
  }

  /**
   * Display an ended game (compact format)
   */
  private displayEndedGame(endedGame: EndedGameInfo): void {
    const gameIdShort = endedGame.gameId.substring(0, 8) + '...' + endedGame.gameId.substring(endedGame.gameId.length - 4);
    const timeAgo = this.formatLogTime(endedGame.endedAt);
    
    // Determine reason color and icon
    const isDisconnect = endedGame.reason.toLowerCase().includes('disconnect') || 
                         endedGame.reason.toLowerCase().includes('timeout');
    const reasonColor = isDisconnect ? chalk.yellow : chalk.green;
    const reasonIcon = isDisconnect ? '⚠️' : '✓';
    
    // Format winner
    let winnerDisplay = '';
    if (endedGame.winner) {
      const winnerShort = endedGame.winner.substring(0, 12) + '...';
      const isP1Winner = endedGame.winner === endedGame.player1;
      winnerDisplay = isP1Winner ? 
        chalk.blue(`P1: ${winnerShort}`) : 
        chalk.red(`P2: ${winnerShort}`);
    } else {
      winnerDisplay = chalk.gray('Draw');
    }
    
    // Hearts display
    const p1Hearts = '❤️ '.repeat(endedGame.finalScore.p1Hearts) + '🖤'.repeat(3 - endedGame.finalScore.p1Hearts);
    const p2Hearts = '❤️ '.repeat(endedGame.finalScore.p2Hearts) + '🖤'.repeat(3 - endedGame.finalScore.p2Hearts);
    
    console.log(chalk.dim(`  ┌─ ${chalk.white(gameIdShort)} ${chalk.gray('─ Ended')} ${timeAgo} ${'─'.repeat(30)}`));
    console.log(chalk.dim(`  │ ${reasonIcon} Reason: ${reasonColor(endedGame.reason)}`));
    console.log(chalk.dim(`  │ 🏆 Winner: ${winnerDisplay}`));
    console.log(chalk.dim(`  │ 📊 Final: ${chalk.blue('P1')} ${p1Hearts} vs ${chalk.red('P2')} ${p2Hearts}`));
    console.log(chalk.dim(`  └${'─'.repeat(75)}`));
    console.log();
  }

  /**
   * Display a single game's status
   */
  private displayGame(game: GameState): void {
    const round = game.currentRound;
    if (!round) return;

    const gameIdShort = game.gameId.substring(0, 8) + '...' + game.gameId.substring(game.gameId.length - 4);
    
    // Phase with color and timer
    const phaseDisplay = this.getPhaseDisplay(round);
    const timeLeft = this.getTimeRemaining(round);
    
    console.log(chalk.bold(`┌─ Game: ${gameIdShort} ${'─'.repeat(50)}`));
    console.log(`│ ${phaseDisplay}  ${timeLeft}`);
    console.log(`│`);
    
    // Player 1
    const p1Display = this.getPlayerDisplay(
      game.player1.publicKey,
      round.player1State.hearts,
      round.player1ReadyForNext,
      'Player 1',
      'blue'
    );
    console.log(`│ ${p1Display}`);
    
    if (round.phase === GamePhase.BETTING || round.phase === GamePhase.RESOLUTION) {
      console.log(`│   ${chalk.dim(`Bet: ${round.player1State.alreadyBettedInPot} SOL`)}  ${chalk.dim(`Score: ${this.getPlayerScore(round, true)}`)}`);
    }
    
    console.log(`│`);
    
    // Player 2
    const p2Display = this.getPlayerDisplay(
      game.player2.publicKey,
      round.player2State.hearts,
      round.player2ReadyForNext,
      'Player 2',
      'red'
    );
    console.log(`│ ${p2Display}`);
    
    if (round.phase === GamePhase.BETTING || round.phase === GamePhase.RESOLUTION) {
      console.log(`│   ${chalk.dim(`Bet: ${round.player2State.alreadyBettedInPot} SOL`)}  ${chalk.dim(`Score: ${this.getPlayerScore(round, false)}`)}`);
    }
    
    console.log(`│`);
    
    // Round info
    const potDisplay = chalk.yellow(`Pot: ${round.pot.toFixed(2)} SOL`);
    const roundDisplay = chalk.gray(`Round: ${round.roundNumber}`);
    let winnerDisplay = '';
    
    if (round.winner) {
      const winnerShort = round.winner.substring(0, 8) + '...';
      winnerDisplay = chalk.green(`Last Winner: ${winnerShort}`);
    }
    
    console.log(`│ ${roundDisplay}          ${potDisplay}          ${winnerDisplay}`);
    console.log(`│`);
    
    // Game Event Log
    this.displayGameLog(game.gameId);
    
    console.log(chalk.bold(`└${'─'.repeat(75)}`));
    console.log();
  }

  /**
   * Display game event log
   */
  private displayGameLog(gameId: string): void {
    const logs = this.gameLogs.get(gameId);
    
    console.log(`│ ${chalk.bold.cyan('📜 Event Log:')}`);
    
    if (!logs || logs.length === 0) {
      console.log(`│   ${chalk.dim('No recent events')}`);
      return;
    }
    
    // Display logs (newest first, limited to maxLogEntries)
    for (const log of logs.slice(0, this.maxLogEntries)) {
      const time = this.formatLogTime(log.timestamp);
      const eventColor = this.getEventColor(log.event);
      const eventName = this.formatEventName(log.event);
      
      let logLine = `│   ${chalk.gray(time)} ${eventColor(eventName)}`;
      if (log.details) {
        logLine += ` ${chalk.dim('─')} ${chalk.white(log.details)}`;
      }
      
      console.log(logLine);
    }
  }

  /**
   * Format log timestamp
   */
  private formatLogTime(timestamp: Date): string {
    const now = Date.now();
    const diff = (now - timestamp.getTime()) / 1000;
    
    if (diff < 60) {
      return `${Math.floor(diff)}s ago`;
    } else {
      const minutes = Math.floor(diff / 60);
      return `${minutes}m ago`;
    }
  }

  /**
   * Get color for event type
   */
  private getEventColor(event: string): any {
    const colors: Record<string, any> = {
      'GAME_STARTED': chalk.green,
      'PHASE_CHANGED': chalk.cyan,
      'CLIENT_READY': chalk.yellow,
      'PLAYER_READY': chalk.yellow,
      'RELIC_SELECTED': chalk.magenta,
      'CARDS_DEALT': chalk.blue,
      'CARDS_SWAPPED': chalk.blue,
      'CARDS_LOCKED': chalk.blue,
      'BETTING_ACTION': chalk.red,
      'RESOLUTION': chalk.green,
      'ROUND_ENDED': chalk.green,
      'GAME_ENDED': chalk.red
    };
    
    return colors[event] || chalk.white;
  }

  /**
   * Format event name for display
   */
  private formatEventName(event: string): string {
    // Convert UPPER_CASE to Title Case
    return event
      .split('_')
      .map(word => word.charAt(0) + word.slice(1).toLowerCase())
      .join(' ');
  }

  /**
   * Get player display line
   */
  private getPlayerDisplay(
    publicKey: string, 
    hearts: number, 
    isReady: boolean, 
    label: string,
    color: 'blue' | 'red'
  ): string {
    const shortKey = publicKey.substring(0, 12) + '...';
    const heartDisplay = '❤️ '.repeat(hearts) + '🖤'.repeat(3 - hearts);
    const readyStatus = isReady ? chalk.green('✓ READY') : chalk.gray('⏳ NOT READY');
    
    return chalk[color].bold(label) + `: ${shortKey}     ${heartDisplay}  ${readyStatus}`;
  }

  /**
   * Get phase display with colors
   */
  private getPhaseDisplay(round: RoundState): string {
    const phase = round.phase;
    
    const phaseColors: Record<string, any> = {
      [GamePhase.WAITING_FOR_PLAYERS]: chalk.gray,
      [GamePhase.RELIC_SELECTION]: chalk.yellow,
      [GamePhase.CARD_PLAYING]: chalk.cyan,
      [GamePhase.BETTING]: chalk.magenta,
      [GamePhase.RESOLUTION]: chalk.green,
      [GamePhase.WAITING_FOR_NEXT_ROUND]: chalk.blue,
      [GamePhase.GAME_ENDED]: chalk.red
    };
    
    const colorFn = phaseColors[phase] || chalk.white;
    return colorFn.bold(`Phase: [${phase}]`);
  }

  /**
   * Get time remaining for current phase
   */
  private getTimeRemaining(round: RoundState): string {
    if (!round.phaseStartTime || !round.phaseTimeLimit) {
      return chalk.gray('⏱️  --');
    }
    
    const elapsed = (Date.now() - round.phaseStartTime.getTime()) / 1000;
    const remaining = Math.max(0, round.phaseTimeLimit - elapsed);
    
    const minutes = Math.floor(remaining / 60);
    const seconds = Math.floor(remaining % 60);
    
    let timeStr = '';
    if (minutes > 0) {
      timeStr = `${minutes}m ${seconds}s`;
    } else {
      timeStr = `${seconds}s`;
    }
    
    // Color based on urgency
    let color = chalk.green;
    if (remaining < 10) color = chalk.red;
    else if (remaining < 30) color = chalk.yellow;
    
    return color(`⏱️  ${timeStr} remaining`);
  }

  /**
   * Get player score (sum of locked cards)
   */
  private getPlayerScore(round: RoundState, isPlayer1: boolean): string {
    const playerState = isPlayer1 ? round.player1State : round.player2State;
    const cards = playerState.tableCards.filter((card): card is Card => card !== null);
    
    if (!cards || cards.length === 0) return 'N/A';
    
    // Simple sum
    const score = cards.reduce((sum: number, card: Card) => {
      const value = this.getCardValue(card.rank);
      return sum + value;
    }, 0);
    
    return score.toString();
  }

  /**
   * Get card numeric value
   */
  private getCardValue(rank: string): number {
    const values: Record<string, number> = {
      'ACE': 1,
      '2': 2, '3': 3, '4': 4, '5': 5,
      '6': 6, '7': 7, '8': 8, '9': 9, '10': 10,
      'JACK': 10, 'QUEEN': 10, 'KING': 10
    };
    return values[rank] || 0;
  }

  /**
   * Get table type color
   */
  private getTableTypeColor(tableType: TableType): 'green' | 'yellow' | 'red' {
    switch (tableType) {
      case TableType.MICRO:
        return 'green';
      case TableType.MEDIUM:
        return 'yellow';
      case TableType.LARGE:
        return 'red';
      default:
        return 'green';
    }
  }

  /**
   * Get wait time for a match request
   */
  private getWaitTime(requestTime: Date): string {
    const elapsed = (Date.now() - requestTime.getTime()) / 1000;
    
    if (elapsed < 60) {
      return `${Math.floor(elapsed)}s`;
    } else {
      const minutes = Math.floor(elapsed / 60);
      const seconds = Math.floor(elapsed % 60);
      return `${minutes}m ${seconds}s`;
    }
  }

  /**
   * Get server uptime
   */
  private getUptime(): string {
    const uptime = (Date.now() - this.startTime) / 1000;
    const hours = Math.floor(uptime / 3600);
    const minutes = Math.floor((uptime % 3600) / 60);
    const seconds = Math.floor(uptime % 60);
    
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  /**
   * Display footer with controls
   */
  private displayFooter(): void {
    console.log(chalk.dim('─'.repeat(80)));
    console.log(chalk.dim('  [Q] Quit  [R] Refresh  [C] Clear'));
    console.log(chalk.dim('  [1] All  [2] Connections  [3] Matchmaking  [4] Games'));
    console.log(chalk.dim('  Updates: ⚡ Real-time events + 🕐 1s uptime refresh'));
  }
}
