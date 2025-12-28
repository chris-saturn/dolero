/**
 * WebSocketServer
 * Handles WebSocket connections and message routing
 */

import { WebSocket, WebSocketServer as WSServer } from 'ws';
import { EventEmitter } from 'events';
import http from 'http';
import express from 'express';
import path from 'path';
import { 
  WebSocketMessage, 
  MessageType, 
  LoginRequestData, 
  MatchRequestData, 
  SeedRequestData,
  GameStartData,
  RelicSelectData,
  CardPlayData,
  CardSwapData,
  CardLockData,
  BettingActionData,
  ForfeitData
} from '../types';
import { PlayerLoginService } from '../services/PlayerLoginService';
import { MatchmakingService } from '../services/MatchmakingService';
import { GameService } from '../services/GameService';
import { DoleroWalletCreationService } from '../services/DoleroWalletCreationService';
import { DatabaseManager } from '../services/DatabaseManager';
import { Web3OperationsService } from '../services/Web3OperationsService';
import { SeedShuffler } from '../utils/SeedShuffler';
import { RelicType, BettingAction } from '../types/game';
import { ServerConfig } from './ServerConfig';
import { SecurityManager } from './SecurityManager';
import { RBACManager } from './RBACManager';
import { Permission } from '../types/rbac';

// Server events for monitoring
export enum ServerEvent {
  CONNECTION_OPENED = 'connection:opened',
  CONNECTION_CLOSED = 'connection:closed',
  PLAYER_LOGGED_IN = 'player:logged_in',
  PLAYER_LOGGED_OUT = 'player:logged_out',
  MATCHMAKING_JOINED = 'matchmaking:joined',
  MATCHMAKING_LEFT = 'matchmaking:left',
  MATCH_FOUND = 'match:found',
  GAME_STARTED = 'game:started',
  GAME_ENDED = 'game:ended',
  PHASE_CHANGED = 'phase:changed',
  CLIENT_READY = 'game:client_ready',
  RELIC_SELECTED = 'game:relic_selected',
  CARDS_LOCKED = 'game:cards_locked',
  BETTING_ACTION = 'game:betting_action'
}

export class WebSocketServer extends EventEmitter {
  private wss: WSServer;
  private httpServer: http.Server; // HTTP server for WebSocket upgrade
  private app: express.Express; // Express app for HTTP routes
  private playerLoginService: PlayerLoginService;
  private matchmakingService: MatchmakingService;
  private gameService: GameService;
  private seedShuffler: SeedShuffler;
  private connections: Map<string, WebSocket>; // socketId -> WebSocket
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private serverConfig: ServerConfig; // Centralized configuration
  private dashboardConnections: Set<string> = new Set(); // Track dashboard connections
  private securityManager: SecurityManager; // Brute force protection
  private rbacManager: RBACManager; // Role-based access control
  private dbManager: DatabaseManager; // Database manager
  private web3OperationsService: Web3OperationsService; // Web3 operations

  // 📊 Server metrics (read-only, for monitoring)
  private metrics = {
    totalConnectionsEver: 0,
    peakConcurrentConnections: 0,
    messagesReceived: 0,
    startTime: new Date()
  };

  // ⚙️ Configuration (safe defaults, override with .env)
  private readonly MAX_CONNECTIONS = parseInt(process.env.MAX_CONNECTIONS || '1000');
  private readonly HEARTBEAT_INTERVAL = parseInt(process.env.HEARTBEAT_INTERVAL || '30000'); // 30 seconds
  private readonly MAX_MESSAGE_SIZE = parseInt(process.env.MAX_MESSAGE_SIZE || '102400'); // 100 KB

  constructor(port: number) {
    super();
    
    // Create Express app for HTTP routes (dashboard)
    this.app = express();
    this.setupHttpRoutes();
    
    // Create HTTP server
    this.httpServer = http.createServer(this.app);
    
    // Attach WebSocket server to HTTP server
    this.wss = new WSServer({ 
      server: this.httpServer,
      maxPayload: this.MAX_MESSAGE_SIZE, // Max message size (prevents abuse)
      clientTracking: true
    });
    
    // Initialize server config, security, and RBAC
    this.serverConfig = new ServerConfig();
    this.securityManager = new SecurityManager();
    this.rbacManager = new RBACManager();
    
    // Initialize database and services
    this.dbManager = new DatabaseManager();
    this.web3OperationsService = new Web3OperationsService(this.dbManager, this.serverConfig);
    const doleroWalletService = new DoleroWalletCreationService(this.dbManager, this.serverConfig);
    
    this.playerLoginService = new PlayerLoginService(doleroWalletService);
    this.matchmakingService = new MatchmakingService(this.playerLoginService);
    this.gameService = new GameService(undefined, this.web3OperationsService, this.dbManager, this.matchmakingService);
    this.seedShuffler = new SeedShuffler(24); // 24-character seeds
    this.connections = new Map();

    this.setupEventHandlers();
    this.setupHeartbeat();
    this.setupConfigListener();
    this.setupSecurityListeners();
    this.setupRBACListeners();
    this.setupDashboardEventBroadcasting(); // Forward game/matchmaking events to dashboard
    
    // Start HTTP server
    this.httpServer.listen(port, () => {
      console.log(`WebSocket server started on port ${port}`);
      console.log(`📊 Dashboard: http://localhost:${port}/dashboard`);
      console.log(`📊 Max connections: ${this.MAX_CONNECTIONS}`);
      console.log(`💓 Heartbeat interval: ${this.HEARTBEAT_INTERVAL}ms`);
      console.log(`📦 Max message size: ${(this.MAX_MESSAGE_SIZE / 1024).toFixed(0)} KB`);
    });
  }

  private setupHttpRoutes(): void {
    // Enable CORS
    this.app.use((req, res, next) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
      next();
    });

    // Parse JSON bodies
    this.app.use(express.json());

    // Serve static files from public directory
    this.app.use(express.static(path.join(__dirname, '../../public')));

    // Dashboard HTML page
    this.app.get('/dashboard', (req, res) => {
      res.sendFile(path.join(__dirname, '../../public/dashboard.html'));
    });

    // API: Get server metrics
    this.app.get('/api/metrics', (req, res) => {
      try {
        const metrics = this.getMetrics();
        res.json(metrics);
      } catch (error) {
        res.status(500).json({ error: 'Failed to get metrics' });
      }
    });

    // Health check endpoint
    this.app.get('/health', (req, res) => {
      res.json({
        status: 'healthy',
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
      });
    });

    // Root redirect
    this.app.get('/', (req, res) => {
      res.redirect('/dashboard');
    });
  }

  private setupEventHandlers(): void {
    this.wss.on('connection', (ws: WebSocket) => {
      // 🛡️ Connection limit check (safety)
      if (this.connections.size >= this.MAX_CONNECTIONS) {
        console.warn(`⚠️ Connection limit reached (${this.MAX_CONNECTIONS}). Rejecting new connection.`);
        ws.close(1008, 'Server at capacity');
        return;
      }

      const socketId = this.generateSocketId();
      this.connections.set(socketId, ws);

      // 📊 Update metrics
      this.metrics.totalConnectionsEver++;
      if (this.connections.size > this.metrics.peakConcurrentConnections) {
        this.metrics.peakConcurrentConnections = this.connections.size;
      }

      // 💓 Mark connection as alive (for heartbeat)
      (ws as any).isAlive = true;

      console.log(`New connection: ${socketId} (${this.connections.size}/${this.MAX_CONNECTIONS})`);
      this.emit(ServerEvent.CONNECTION_OPENED, { socketId });

      // Set up message handler
      ws.on('message', (data: Buffer) => {
        try {
          this.metrics.messagesReceived++;
          const message: WebSocketMessage = JSON.parse(data.toString());
          this.handleMessage(socketId, message);
        } catch (error) {
          console.error('Error parsing message:', error);
          this.sendMessage(ws, {
            type: MessageType.ERROR,
            error: 'Invalid message format'
          });
        }
      });

      // 💓 Protocol-level pong handler (for heartbeat)
      ws.on('pong', () => {
        (ws as any).isAlive = true;
      });

      // Set up close handler
      ws.on('close', () => {
        console.log(`Connection closed: ${socketId} (${this.connections.size - 1}/${this.MAX_CONNECTIONS})`);
        this.emit(ServerEvent.CONNECTION_CLOSED, { socketId });
        this.handleDisconnect(socketId);
      });

      // Set up error handler
      ws.on('error', (error) => {
        console.error(`WebSocket error for ${socketId}:`, error);
        this.handleDisconnect(socketId);
      });

      // Send welcome message
      this.sendMessage(ws, {
        type: MessageType.PONG,
        data: { message: 'Connected to DOLERO server' }
      });
    });
  }

  private handleMessage(socketId: string, message: WebSocketMessage): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    switch (message.type) {
      case MessageType.PING:
        this.sendMessage(ws, { type: MessageType.PONG });
        break;

      case MessageType.LOGIN_REQUEST:
        this.handleLoginRequest(socketId, message.data as LoginRequestData);
        break;

      case MessageType.LOGOUT:
        this.handleLogout(socketId);
        break;

      case MessageType.GET_DOLERO_WALLET_PUBLIC:
        this.handleGetDoleroWalletPublic(socketId);
        break;

      case MessageType.GET_DOLERO_WALLET_PRIVATE:
        this.handleGetDoleroWalletPrivate(socketId);
        break;

      case MessageType.GET_DOLERO_WALLET_BALANCE:
        this.handleGetDoleroWalletBalance(socketId);
        break;

      case MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL:
        this.handleDoleroWalletWithdrawal(socketId, message.data);
        break;

      case MessageType.MATCH_REQUEST:
        this.handleMatchRequest(socketId, message.data as MatchRequestData);
        break;

      case MessageType.MATCH_CANCELLED:
        this.handleCancelMatchRequest(socketId);
        break;

      case MessageType.SEED_REQUEST:
        this.handleSeedRequest(socketId, message.data as SeedRequestData);
        break;

      case MessageType.GAME_START:
        this.handleGameStart(socketId, message.data as GameStartData);
        break;

      case MessageType.RELIC_SELECT:
        this.handleRelicSelect(socketId, message.data as RelicSelectData);
        break;

      case MessageType.CARD_PLAY:
        this.handleCardPlay(socketId, message.data as CardPlayData);
        break;

      case MessageType.CARD_SWAP:
        this.handleCardSwap(socketId, message.data as CardSwapData);
        break;

      case MessageType.CARD_LOCK:
        this.handleCardLock(socketId, message.data as CardLockData);
        break;

      case MessageType.BETTING_ACTION:
        this.handleBettingAction(socketId, message.data as BettingActionData);
        break;

      case MessageType.CLIENT_READY:
        this.handleClientReady(socketId, message.data);
        break;

      case MessageType.FORFEIT:
        this.handleForfeit(socketId, message.data as ForfeitData);
        break;

      // Dashboard-specific messages
      case 'DASHBOARD_AUTH' as any:
        this.handleDashboardAuth(socketId, message.data);
        break;

      case 'REQUEST_METRICS' as any:
        this.sendMetricsToDashboards([socketId]);
        break;

      case 'REQUEST_SECURITY_STATS' as any:
        this.handleRequestSecurityStats(socketId);
        break;

      case 'REQUEST_WEB3_WALLETS' as any:
        this.handleRequestWeb3Wallets(socketId);
        break;

      case 'UPDATE_TREASURY_WALLET' as any:
        this.handleUpdateTreasuryWallet(socketId, message.data);
        break;

      case 'ADMIN_UNBAN_IP' as any:
        this.handleAdminUnbanIP(socketId, message.data);
        break;

      case 'ADMIN_SET_CONFIG' as any:
        this.handleAdminSetConfig(socketId, message.data);
        break;

      // RBAC-specific messages
      case 'REQUEST_USERS' as any:
        this.handleRequestUsers(socketId);
        break;

      case 'REQUEST_ROLES' as any:
        this.handleRequestRoles(socketId);
        break;

      case 'CREATE_USER' as any:
        this.handleCreateUser(socketId, message.data);
        break;

      case 'UPDATE_USER' as any:
        this.handleUpdateUser(socketId, message.data);
        break;

      case 'DELETE_USER' as any:
        this.handleDeleteUser(socketId, message.data);
        break;

      case 'CREATE_ROLE' as any:
        this.handleCreateRole(socketId, message.data);
        break;

      case 'UPDATE_ROLE' as any:
        this.handleUpdateRole(socketId, message.data);
        break;

      case 'DELETE_ROLE' as any:
        this.handleDeleteRole(socketId, message.data);
        break;

      case 'REQUEST_ACTIVITY_LOGS' as any:
        this.handleRequestActivityLogs(socketId);
        break;

      case 'ADMIN_END_ALL_GAMES' as any:
        this.handleAdminEndAllGames(socketId, message.data);
        break;

      case 'ADMIN_CLEAR_MATCHMAKING' as any:
        this.handleAdminClearMatchmaking(socketId, message.data);
        break;

      case 'ADMIN_TERMINATE_ALL' as any:
        this.handleAdminTerminateAll(socketId, message.data);
        break;

      case 'ADMIN_GRACEFUL_RESTART' as any:
        this.handleAdminGracefulRestart(socketId, message.data);
        break;

      case 'ADMIN_FORCE_RESTART' as any:
        this.handleAdminForceRestart(socketId, message.data);
        break;

      default:
        this.sendMessage(ws, {
          type: MessageType.ERROR,
          error: `Unknown message type: ${message.type}`
        });
    }
  }

  private async handleLoginRequest(socketId: string, data: LoginRequestData): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    if (!data || !data.publicKey) {
      this.sendMessage(ws, {
        type: MessageType.LOGIN_ERROR,
        error: 'Missing public key'
      });
      return;
    }

    const result = await this.playerLoginService.login(data.publicKey, socketId);
    this.sendMessage(ws, result);

    if (result.type === MessageType.LOGIN_SUCCESS) {
      console.log(`Player logged in: ${data.publicKey} (socket: ${socketId})`);
      this.emit(ServerEvent.PLAYER_LOGGED_IN, { publicKey: data.publicKey, socketId });
    } else {
      console.log(`Login failed for ${data.publicKey}: ${result.error}`);
    }
  }

  private async handleLogout(socketId: string): Promise<void> {
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (player) {
      console.log(`[WebSocketServer] Player ${player.publicKey} (socket: ${socketId}) logging out`);
      
      // Handle matchmaking disconnect (removes from queue and returns cancelled match if any)
      const cancelledMatch = this.matchmakingService.handlePlayerDisconnect(player.publicKey);
      
      // If player was in a match (but game hadn't started), notify the other player
      if (cancelledMatch) {
        const opponentPublicKey = cancelledMatch.player1.publicKey === player.publicKey 
          ? cancelledMatch.player2.publicKey 
          : cancelledMatch.player1.publicKey;
        
        const opponentPlayer = this.playerLoginService.getPlayer(opponentPublicKey);
        if (opponentPlayer) {
          const opponentWs = this.connections.get(opponentPlayer.socketId);
          if (opponentWs) {
            console.log(`[WebSocketServer] 🚫 OPPONENT DISCONNECTED BEFORE GAME START`);
            console.log(`  Match ID: ${cancelledMatch.matchId}`);
            console.log(`  Disconnected Player: ${player.publicKey}`);
            console.log(`  Notifying opponent: ${opponentPublicKey}`);
            
            this.sendMessage(opponentWs, {
              type: MessageType.OPPONENT_DISCONNECTED,
              data: {
                matchId: cancelledMatch.matchId,
                message: 'Opponent disconnected before game started. Please search for a new match.'
              }
            });
            
            console.log(`[WebSocketServer] ✅ Opponent notified of disconnect`);
          }
        }
      }
      
      // Handle game disconnect (forfeit if in active game)
      const gameEvents = await this.gameService.handlePlayerDisconnect(player.publicKey);
      
      // Broadcast forfeit to the remaining player
      if (gameEvents.length > 0) {
        for (const event of gameEvents) {
          if (event.type === 'PLAYER_DISCONNECTED') {
            console.log(`[WebSocketServer] 🚫 PLAYER LOGGED OUT FROM ACTIVE GAME`);
            console.log(`  Game ID: ${event.gameId}`);
            console.log(`  Disconnected Player: ${event.data.disconnectedPlayer}`);
            console.log(`  Winner (by forfeit): ${event.data.winner}`);
            
            // Broadcast events to the remaining player
            this.broadcastGameEvents(event.gameId, gameEvents);
            console.log(`[WebSocketServer] ✅ Forfeit events sent to remaining player (${event.data.winner})`);
            break; // Only broadcast once per game
          }
        }
      } else if (!cancelledMatch) {
        console.log(`[WebSocketServer] Player was not in an active game or match`);
      }
    }
    this.playerLoginService.logout(socketId);
    console.log(`Player logged out: ${socketId}`);
  }

  /**
   * Handles doleroWallet PUBLIC KEY request
   * Returns doleroWallet public key only (safe to send)
   * 
   * 🔒 SECURITY: Only returns the wallet for the logged-in player making the request
   */
  private handleGetDoleroWalletPublic(socketId: string): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    // 🔒 SECURITY CHECK 1: Get player from socket (ensures authenticated)
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      console.warn(`[WebSocketServer] ⚠️ Unauthorized doleroWallet request from socket ${socketId}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in to request doleroWallet info'
      });
      return;
    }

    // 🔒 SECURITY CHECK 2: Get wallet for THIS PLAYER ONLY (not anyone else)
    const doleroWallet = this.playerLoginService.getDoleroWallet(player.publicKey);
    if (!doleroWallet) {
      console.error(`[WebSocketServer] ❌ DoleroWallet not found for player ${player.publicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'DoleroWallet not found. Please try logging in again.'
      });
      return;
    }

    // 🔒 SECURITY CHECK 3: Verify the wallet belongs to this player
    if (doleroWallet.mainWalletPublicKey !== player.publicKey) {
      console.error(`[WebSocketServer] 🚨 SECURITY VIOLATION: Wallet mismatch!`);
      console.error(`  Player: ${player.publicKey}`);
      console.error(`  Wallet: ${doleroWallet.mainWalletPublicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Security error: Wallet mismatch'
      });
      return;
    }

    // ✅ Send public key (safe)
    this.sendMessage(ws, {
      type: MessageType.GET_DOLERO_WALLET_PUBLIC_RESPONSE,
      data: {
        mainWalletPublicKey: doleroWallet.mainWalletPublicKey,
        doleroPublicKey: doleroWallet.doleroPublicKey,
        createdAt: doleroWallet.createdAt.toISOString()
      }
    });

    console.log(`[WebSocketServer] ✅ Sent doleroWallet PUBLIC key to ${player.publicKey}`);
    console.log(`  DoleroWallet: ${doleroWallet.doleroPublicKey}`);
  }

  /**
   * Handles doleroWallet PRIVATE KEY request
   * Regulatory compliance: Users must have access to their private keys
   * 
   * 🔒 SECURITY: Triple-verification to ensure only the owner gets their own private key
   */
  private handleGetDoleroWalletPrivate(socketId: string): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    // 🔒 SECURITY CHECK 1: Get player from socket (ensures authenticated)
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      console.warn(`[WebSocketServer] ⚠️ Unauthorized PRIVATE KEY request from socket ${socketId}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in to request private key'
      });
      return;
    }

    // 🔒 SECURITY CHECK 2: Get wallet for THIS PLAYER ONLY
    const doleroWallet = this.playerLoginService.getDoleroWallet(player.publicKey);
    if (!doleroWallet) {
      console.error(`[WebSocketServer] ❌ DoleroWallet not found for player ${player.publicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'DoleroWallet not found. Please try logging in again.'
      });
      return;
    }

    // 🔒 SECURITY CHECK 3: Verify the wallet belongs to this player
    if (doleroWallet.mainWalletPublicKey !== player.publicKey) {
      console.error(`[WebSocketServer] 🚨 SECURITY VIOLATION: Wallet mismatch on PRIVATE KEY request!`);
      console.error(`  Player: ${player.publicKey}`);
      console.error(`  Wallet: ${doleroWallet.mainWalletPublicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Security error: Wallet mismatch'
      });
      return;
    }

    // Send private key to client (regulatory compliance: user must have access to their keys)
    this.sendMessage(ws, {
      type: MessageType.GET_DOLERO_WALLET_PRIVATE_RESPONSE,
      data: {
        mainWalletPublicKey: doleroWallet.mainWalletPublicKey,
        doleroPublicKey: doleroWallet.doleroPublicKey,
        doleroPrivateKey: doleroWallet.doleroPrivateKey,
        createdAt: doleroWallet.createdAt.toISOString()
      }
    });

    console.log(`[WebSocketServer] ✅ Sent doleroWallet private key to ${player.publicKey}`);
  }

  /**
   * Handles doleroWallet BALANCE request
   * Queries on-chain Solana balance
   * 
   * 🔒 SECURITY: Only returns balance for the logged-in player's wallet
   */
  private async handleGetDoleroWalletBalance(socketId: string): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    // 🔒 SECURITY CHECK 1: Get player from socket (ensures authenticated)
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      console.warn(`[WebSocketServer] ⚠️ Unauthorized BALANCE request from socket ${socketId}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in to request balance'
      });
      return;
    }

    // 🔒 SECURITY CHECK 2: Get wallet for THIS PLAYER ONLY
    const doleroWallet = this.playerLoginService.getDoleroWallet(player.publicKey);
    if (!doleroWallet) {
      console.error(`[WebSocketServer] ❌ DoleroWallet not found for player ${player.publicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'DoleroWallet not found. Please try logging in again.'
      });
      return;
    }

    // 🔒 SECURITY CHECK 3: Verify the wallet belongs to this player
    if (doleroWallet.mainWalletPublicKey !== player.publicKey) {
      console.error(`[WebSocketServer] 🚨 SECURITY VIOLATION: Wallet mismatch on BALANCE request!`);
      console.error(`  Player: ${player.publicKey}`);
      console.error(`  Wallet: ${doleroWallet.mainWalletPublicKey}`);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Security error: Wallet mismatch'
      });
      return;
    }

    // Query on-chain balance
    try {
      const doleroWalletService = this.playerLoginService.getDoleroWalletService();
      const balance = await doleroWalletService.getBalance(doleroWallet.doleroPublicKey);

      this.sendMessage(ws, {
        type: MessageType.GET_DOLERO_WALLET_BALANCE_RESPONSE,
        data: {
          doleroPublicKey: doleroWallet.doleroPublicKey,
          balance: balance.balanceSol,
          balanceLamports: balance.balanceLamports
        }
      });

      console.log(`[WebSocketServer] ✅ Sent balance to ${player.publicKey}: ${balance.balanceSol} SOL`);
    } catch (error) {
      console.error(`[WebSocketServer] ❌ Error fetching balance:`, error);
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Failed to fetch balance from Solana network'
      });
    }
  }

  /**
   * Handles doleroWallet WITHDRAWAL request
   * Transfers SOL from player's doleroWallet to a target address
   * 
   * 🔒 SECURITY: Multiple checks to ensure only the owner can withdraw from their wallet
   */
  private async handleDoleroWalletWithdrawal(socketId: string, data: any): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    // 🔒 SECURITY CHECK 1: Get player from socket (ensures authenticated)
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      console.warn(`[WebSocketServer] ⚠️ Unauthorized WITHDRAWAL request from socket ${socketId}`);
      this.sendMessage(ws, {
        type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
        data: {
          success: false,
          reason: 'MUST_BE_LOGGED_IN'
        }
      });
      return;
    }

    // Validate request data
    if (!data || !data.targetAddress || data.amount === undefined) {
      console.warn(`[WebSocketServer] ⚠️ Invalid withdrawal request data from ${player.publicKey}`);
      this.sendMessage(ws, {
        type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
        data: {
          success: false,
          reason: 'INVALID_REQUEST_DATA'
        }
      });
      return;
    }

    const { targetAddress, amount } = data;

    // 🔒 SECURITY CHECK 2: Get wallet for THIS PLAYER ONLY
    const doleroWallet = this.playerLoginService.getDoleroWallet(player.publicKey);
    if (!doleroWallet) {
      console.error(`[WebSocketServer] ❌ DoleroWallet not found for player ${player.publicKey}`);
      this.sendMessage(ws, {
        type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
        data: {
          success: false,
          reason: 'WALLET_NOT_FOUND'
        }
      });
      return;
    }

    // 🔒 SECURITY CHECK 3: Verify the wallet belongs to this player
    if (doleroWallet.mainWalletPublicKey !== player.publicKey) {
      console.error(`[WebSocketServer] 🚨 SECURITY VIOLATION: Wallet mismatch on WITHDRAWAL request!`);
      console.error(`  Player: ${player.publicKey}`);
      console.error(`  Wallet: ${doleroWallet.mainWalletPublicKey}`);
      this.sendMessage(ws, {
        type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
        data: {
          success: false,
          reason: 'SECURITY_ERROR'
        }
      });
      return;
    }

    console.log(`[WebSocketServer] 💸 Processing withdrawal request:`);
    console.log(`  Player: ${player.publicKey}`);
    console.log(`  From: ${doleroWallet.doleroPublicKey}`);
    console.log(`  To: ${targetAddress}`);
    console.log(`  Amount: ${amount} SOL`);

    // Execute withdrawal through Web3OperationsService
    try {
      const result = await this.web3OperationsService.withdrawFromDoleroWallet(
        doleroWallet.doleroPublicKey,
        targetAddress,
        amount
      );

      if (result.success) {
        console.log(`[WebSocketServer] ✅ Withdrawal successful for ${player.publicKey}`);
        console.log(`  Signature: ${result.signature}`);
        
        this.sendMessage(ws, {
          type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
          data: {
            success: true,
            signature: result.signature,
            amount: amount,
            targetAddress: targetAddress
          }
        });
      } else {
        console.error(`[WebSocketServer] ❌ Withdrawal failed for ${player.publicKey}: ${result.reason}`);
        
        this.sendMessage(ws, {
          type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
          data: {
            success: false,
            reason: result.reason
          }
        });
      }
    } catch (error: any) {
      console.error(`[WebSocketServer] ❌ Withdrawal error:`, error);
      this.sendMessage(ws, {
        type: MessageType.REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE,
        data: {
          success: false,
          reason: 'TRANSACTION_FAILED'
        }
      });
    }
  }

  private handleMatchRequest(socketId: string, data: MatchRequestData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.MATCH_ERROR,
        error: 'Must be logged in to request a match'
      });
      return;
    }

    if (!data || !data.tableType) {
      this.sendMessage(ws, {
        type: MessageType.MATCH_ERROR,
        error: 'Missing table type'
      });
      return;
    }

    const result = this.matchmakingService.requestMatch(player.publicKey, data.tableType);
    
    // Log the match request
    if (result.type === MessageType.MATCH_REQUEST) {
      console.log(`Match request from ${player.publicKey} for ${data.tableType} table - Status: Queued`);
      this.emit(ServerEvent.MATCHMAKING_JOINED, { publicKey: player.publicKey, tableType: data.tableType });
    } else if (result.type === MessageType.MATCH_ERROR) {
      console.log(`Match request error for ${player.publicKey}: ${result.error}`);
    }
    
    // If match found, notify both players
    if (result.type === MessageType.MATCH_FOUND && result.data) {
      const matchId = result.data.matchId;
      const match = this.matchmakingService.getMatch(matchId);
      
      if (match) {
        console.log(`Match found! Match ID: ${matchId}`);
        console.log(`  Player 1: ${match.player1.publicKey}`);
        console.log(`  Player 2: ${match.player2.publicKey}`);
        console.log(`  Table Type: ${match.tableType}`);
        this.emit(ServerEvent.MATCH_FOUND, { matchId, tableType: match.tableType });
        
        // Send match notification to the requesting player
        console.log(`Sending MATCH_FOUND to requesting player (${player.publicKey})`);
        this.sendMessage(ws, result);
        
        // Determine who is the opponent (the other player in the match)
        const isPlayer1 = match.player1.publicKey === player.publicKey;
        const opponent = isPlayer1 ? match.player2 : match.player1;
        const opponentSocket = this.connections.get(opponent.socketId);
        
        if (opponentSocket) {
          console.log(`Sending MATCH_FOUND to opponent (${opponent.publicKey})`);
          this.sendMessage(opponentSocket, {
            type: MessageType.MATCH_FOUND,
            data: {
              matchId: matchId,
              opponentPublicKey: player.publicKey, // The requesting player is the opponent from their perspective
              tableType: match.tableType,
              playerRole: isPlayer1 ? 'PLAYER_2' : 'PLAYER_1' // Opponent gets the opposite role
            }
          });
        } else {
          console.error(`Could not find socket for opponent (${opponent.publicKey})`);
        }
      }
    } else {
      // Send result to requesting player (queued or error)
      this.sendMessage(ws, result);
    }
  }

  private handleCancelMatchRequest(socketId: string): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.MATCH_ERROR,
        error: 'Must be logged in to cancel match request'
      });
      return;
    }

    const result = this.matchmakingService.cancelMatchRequest(player.publicKey);
    this.sendMessage(ws, result);
    
    // Emit event for dashboard monitoring
    if (result.type === MessageType.MATCH_CANCELLED) {
      console.log(`Match request cancelled for ${player.publicKey}`);
      this.emit(ServerEvent.MATCHMAKING_LEFT, { publicKey: player.publicKey });
    }
  }

  private handleSeedRequest(socketId: string, data: SeedRequestData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    // Optional: Verify player is logged in (uncomment if needed)
    // const player = this.playerLoginService.getPlayerBySocket(socketId);
    // if (!player || !player.isLoggedIn) {
    //   this.sendMessage(ws, {
    //     type: MessageType.ERROR,
    //     error: 'Must be logged in to request a seed'
    //   });
    //   return;
    // }

    // Generate a 24-character seed
    const seed = this.seedShuffler.generateSeed();
    const purpose = data?.purpose || 'general';

    console.log(`[WebSocketServer] Seed requested for purpose: ${purpose} - Generated: ${seed}`);

    this.sendMessage(ws, {
      type: MessageType.SEED_RESPONSE,
      data: {
        seed,
        timestamp: new Date().toISOString()
      }
    });
  }

  private async handleGameStart(socketId: string, data: GameStartData): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in to start a game'
      });
      return;
    }

    try {
      // Get match from matchmaking service
      const match = this.matchmakingService.getMatch(data.matchId);
      if (!match) {
        this.sendMessage(ws, {
          type: MessageType.ERROR,
          error: 'Match not found'
        });
        return;
      }

      // Create game from match
      const { gameId, gameState } = this.gameService.createGame(
        data.matchId,
        match.player1,
        match.player2,
        match.tableType
      );

      // Start the game
      const events = await this.gameService.startGame(gameId);
      
      // Emit game started event for monitor
      this.emit(ServerEvent.GAME_STARTED, { gameId, matchId: data.matchId, tableType: match.tableType });

      // Broadcast events to both players
      this.broadcastGameEvents(gameId, events);

      console.log(`[WebSocketServer] Game started: ${gameId}`);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private handleRelicSelect(socketId: string, data: RelicSelectData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    try {
      const game = this.gameService.getGame(data.gameId);
      const playerRole = game?.player1.publicKey === player.publicKey ? 'P1' : 'P2';
      
      this.emit(ServerEvent.RELIC_SELECTED, { 
        gameId: data.gameId, 
        playerRole,
        relic: data.relicType
      });
      
      const events = this.gameService.selectRelic(
        data.gameId,
        player.publicKey,
        data.relicType as RelicType
      );

      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private handleCardPlay(socketId: string, data: CardPlayData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    try {
      const events = this.gameService.playCard(
        data.gameId,
        player.publicKey,
        data.cardId
        // No position - cards are added to pool and positioned on lock
      );

      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private handleCardSwap(socketId: string, data: CardSwapData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    try {
      // cardIds is optional now - entire hand is swapped
      const events = this.gameService.swapCards(
        data.gameId,
        player.publicKey,
        data.cardIds || []
      );

      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private handleCardLock(socketId: string, data: CardLockData): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    try {
      const game = this.gameService.getGame(data.gameId);
      const playerRole = game?.player1.publicKey === player.publicKey ? 'P1' : 'P2';
      
      this.emit(ServerEvent.CARDS_LOCKED, { 
        gameId: data.gameId, 
        playerRole
      });
      
      const events = this.gameService.lockCards(
        data.gameId,
        player.publicKey,
        data.cardOrder
      );

      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private async handleBettingAction(socketId: string, data: BettingActionData): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    try {
      const game = this.gameService.getGame(data.gameId);
      const playerRole = game?.player1.publicKey === player.publicKey ? 'P1' : 'P2';
      
      this.emit(ServerEvent.BETTING_ACTION, { 
        gameId: data.gameId, 
        playerRole,
        action: data.action,
        amount: data.amount
      });
      
      const events = await this.gameService.bettingAction(
        data.gameId,
        player.publicKey,
        data.action as BettingAction,
        data.amount
      );

      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  private handleClientReady(socketId: string, data: { gameId: string }): void {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    if (!data || !data.gameId) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Missing game ID'
      });
      return;
    }

    try {
      const game = this.gameService.getGame(data.gameId);
      const playerRole = game?.player1.publicKey === player.publicKey ? 'P1' : 'P2';
      const phase = game?.currentRound?.phase || 'Unknown';
      
      this.emit(ServerEvent.CLIENT_READY, { 
        gameId: data.gameId, 
        playerRole,
        phase
      });
      
      const events = this.gameService.clientReady(data.gameId, player.publicKey);
      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  // ⭐ NEW: Handle forfeit (player surrenders)
  private async handleForfeit(socketId: string, data: ForfeitData): Promise<void> {
    const ws = this.connections.get(socketId);
    if (!ws) return;

    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (!player || !player.isLoggedIn) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Must be logged in'
      });
      return;
    }

    if (!data || !data.gameId) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Missing game ID'
      });
      return;
    }

    try {
      console.log(`[WebSocketServer] ${player.publicKey} forfeited game ${data.gameId}`);
      
      // Forfeit the game (opponent wins)
      const events = await this.gameService.forfeitGame(data.gameId, player.publicKey);
      this.broadcastGameEvents(data.gameId, events);
    } catch (error: any) {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: error.message
      });
    }
  }

  /**
   * Broadcasts game events to both players in a game
   * For certain events (like PHASE_CHANGED with relic selection), sends player-specific data
   */
  private broadcastGameEvents(gameId: string, events: any[]): void {
    const game = this.gameService.getGame(gameId);
    if (!game) return;

    // Get sockets for both players
    const player1Socket = this.connections.get(game.player1.socketId);
    const player2Socket = this.connections.get(game.player2.socketId);

    // Send events to both players
    for (const event of events) {
      // Emit monitor events for important changes
      if (event.type === 'PHASE_CHANGED') {
        this.emit(ServerEvent.PHASE_CHANGED, { gameId, phase: event.data?.phase });
      } else if (event.type === 'GAME_ENDED') {
        this.emit(ServerEvent.GAME_ENDED, { 
          gameId, 
          winner: event.data?.winner,
          reason: event.data?.reason || 'Game completed'
        });
      }
      
      // Log important game events
      if (event.type === 'PLAYER_DISCONNECTED') {
        console.log(`[WebSocketServer] 📤 Sending PLAYER_DISCONNECTED event to game ${gameId}`);
      } else if (event.type === 'GAME_ENDED') {
        console.log(`[WebSocketServer] 📤 Sending GAME_ENDED event to game ${gameId}`);
        console.log(`  Winner: ${event.data?.winner || 'unknown'}`);
        console.log(`  Reason: ${event.data?.reason || 'unknown'}`);
        console.log(`  Player 1 connected: ${player1Socket ? 'YES' : 'NO'}`);
        console.log(`  Player 2 connected: ${player2Socket ? 'YES' : 'NO'}`);
      }
      
      // Check if this is a PHASE_CHANGED event with relic selection
      if (event.type === 'PHASE_CHANGED' && event.data?.phase === 'RELIC_SELECTION') {
        // Send player-specific relics to each player
        const p1Event = {
          ...event,
          data: {
            ...event.data,
            relicsOffered: game.currentRound?.player1State.relicsOffered || []
          }
        };
        const p2Event = {
          ...event,
          data: {
            ...event.data,
            relicsOffered: game.currentRound?.player2State.relicsOffered || []
          }
        };

        const message1 = { type: MessageType.GAME_EVENT, data: p1Event };
        const message2 = { type: MessageType.GAME_EVENT, data: p2Event };

        if (player1Socket) {
          this.sendMessage(player1Socket, message1);
        }
        if (player2Socket) {
          this.sendMessage(player2Socket, message2);
        }
      } else if (event.type === 'CARDS_DEALT') {
        // Send player-specific cards and game state to each player
        const p1Event = {
          ...event,
          data: {
            hand: event.data.player1Hand,
            swapsRemaining: event.data.player1SwapsRemaining,
            selectedRelic: event.data.player1SelectedRelic
          }
        };
        const p2Event = {
          ...event,
          data: {
            hand: event.data.player2Hand,
            swapsRemaining: event.data.player2SwapsRemaining,
            selectedRelic: event.data.player2SelectedRelic
          }
        };

        const message1 = { type: MessageType.GAME_EVENT, data: p1Event };
        const message2 = { type: MessageType.GAME_EVENT, data: p2Event };

        if (player1Socket) {
          this.sendMessage(player1Socket, message1);
          console.log(`[WebSocketServer] 🃏 Dealt ${event.data.player1Hand.length} cards to Player 1 (${event.data.player1SwapsRemaining} swaps)`);
        }
        if (player2Socket) {
          this.sendMessage(player2Socket, message2);
          console.log(`[WebSocketServer] 🃏 Dealt ${event.data.player2Hand.length} cards to Player 2 (${event.data.player2SwapsRemaining} swaps)`);
        }
      } else if (event.type === 'CARDS_SWAPPED') {
        // ✅ ONLY send to the player who actually swapped (identified by playerPublicKey)
        const swappingPlayerKey = event.data.playerPublicKey;
        const isPlayer1Swapping = swappingPlayerKey === game.player1.publicKey;
        
        const swappedEvent = {
          ...event,
          data: {
            hand: isPlayer1Swapping ? event.data.player1Hand : event.data.player2Hand,
            swapsRemaining: isPlayer1Swapping ? event.data.player1SwapsRemaining : event.data.player2SwapsRemaining,
            revealedCards: event.data.revealedCards // For Third Eye relic
          }
        };

        const message = { type: MessageType.GAME_EVENT, data: swappedEvent };
        const targetSocket = isPlayer1Swapping ? player1Socket : player2Socket;
        const playerRole = isPlayer1Swapping ? 'Player 1' : 'Player 2';

        if (targetSocket) {
          this.sendMessage(targetSocket, message);
          console.log(`[WebSocketServer] 🔄 Swapped ${swappedEvent.data.hand.length} cards for ${playerRole} (${swappedEvent.data.swapsRemaining} swaps remaining)`);
        }
      } else if (event.type === 'CARDS_REVEALED_PARTIAL') {
        // Send only rival's cards to each player
        // Player 1 sees Player 2's cards (positions 1 & 2), Player 2 sees Player 1's cards
        const p1Event = {
          ...event,
          data: {
            rivalCards: event.data.player2Cards // Player 1 sees Player 2's cards
          }
        };
        const p2Event = {
          ...event,
          data: {
            rivalCards: event.data.player1Cards // Player 2 sees Player 1's cards
          }
        };

        const message1 = { type: MessageType.GAME_EVENT, data: p1Event };
        const message2 = { type: MessageType.GAME_EVENT, data: p2Event };

        if (player1Socket) {
          this.sendMessage(player1Socket, message1);
          console.log(`[WebSocketServer] 🃏 Player 1 sees rival's ${event.data.player2Cards?.length || 0} revealed cards`);
        }
        if (player2Socket) {
          this.sendMessage(player2Socket, message2);
          console.log(`[WebSocketServer] 🃏 Player 2 sees rival's ${event.data.player1Cards?.length || 0} revealed cards`);
        }
      } else if (event.type === 'RESOLUTION_REVEAL') {
        // Send personalized scores, damage, and hearts to each player
        const p1Event = {
          ...event,
          data: {
            rivalFinalCard: event.data.player2FinalCard, // Player 1 sees Player 2's final card
            playerScore: event.data.player1Score,        // Player 1's own score
            rivalScore: event.data.player2Score,         // Player 1's rival (P2) score
            playerReceivedDamage: event.data.player1ReceivedDamage, // Player 1's damage
            rivalReceivedDamage: event.data.player2ReceivedDamage,  // Player 2's damage
            playerCurrentHearts: event.data.player1CurrentHearts,   // Player 1's hearts BEFORE damage
            rivalCurrentHearts: event.data.player2CurrentHearts,    // Player 2's hearts BEFORE damage
            winnerRole: event.data.winnerRole
          }
        };
        const p2Event = {
          ...event,
          data: {
            rivalFinalCard: event.data.player1FinalCard, // Player 2 sees Player 1's final card
            playerScore: event.data.player2Score,        // Player 2's own score
            rivalScore: event.data.player1Score,         // Player 2's rival (P1) score
            playerReceivedDamage: event.data.player2ReceivedDamage, // Player 2's damage
            rivalReceivedDamage: event.data.player1ReceivedDamage,  // Player 1's damage
            playerCurrentHearts: event.data.player2CurrentHearts,   // Player 2's hearts BEFORE damage
            rivalCurrentHearts: event.data.player1CurrentHearts,    // Player 1's hearts BEFORE damage
            winnerRole: event.data.winnerRole
          }
        };

        const message1 = { type: MessageType.GAME_EVENT, data: p1Event };
        const message2 = { type: MessageType.GAME_EVENT, data: p2Event };

        if (player1Socket) {
          this.sendMessage(player1Socket, message1);
          console.log(`[WebSocketServer] 🎯 RESOLUTION - P1: score=${event.data.player1Score} hearts=${event.data.player1CurrentHearts} damage=${event.data.player1ReceivedDamage}, Rival: score=${event.data.player2Score} hearts=${event.data.player2CurrentHearts} damage=${event.data.player2ReceivedDamage}, Winner: ${event.data.winnerRole || 'TIE'}`);
        }
        if (player2Socket) {
          this.sendMessage(player2Socket, message2);
          console.log(`[WebSocketServer] 🎯 RESOLUTION - P2: score=${event.data.player2Score} hearts=${event.data.player2CurrentHearts} damage=${event.data.player2ReceivedDamage}, Rival: score=${event.data.player1Score} hearts=${event.data.player1CurrentHearts} damage=${event.data.player1ReceivedDamage}, Winner: ${event.data.winnerRole || 'TIE'}`);
        }
      } else {
        // Broadcast same event to both players
        const message = {
          type: MessageType.GAME_EVENT,
          data: event
        };

        if (player1Socket) {
          this.sendMessage(player1Socket, message);
          if (event.type === 'GAME_ENDED' || event.type === 'PLAYER_DISCONNECTED') {
            console.log(`[WebSocketServer] ✅ ${event.type} event sent to Player 1 (${game.player1.publicKey})`);
          }
        }
        if (player2Socket) {
          this.sendMessage(player2Socket, message);
          if (event.type === 'GAME_ENDED' || event.type === 'PLAYER_DISCONNECTED') {
            console.log(`[WebSocketServer] ✅ ${event.type} event sent to Player 2 (${game.player2.publicKey})`);
          }
        }
      }
    }
  }

  private async handleDisconnect(socketId: string): Promise<void> {
    const player = this.playerLoginService.getPlayerBySocket(socketId);
    if (player) {
      console.log(`[WebSocketServer] Player ${player.publicKey} (socket: ${socketId}) disconnected`);
      
      // Handle matchmaking disconnect (removes from queue and returns cancelled match if any)
      const cancelledMatch = this.matchmakingService.handlePlayerDisconnect(player.publicKey);
      
      // Emit event if player was removed from matchmaking queue
      if (!cancelledMatch) {
        // Player was in queue but not matched yet - emit MATCHMAKING_LEFT
        this.emit(ServerEvent.MATCHMAKING_LEFT, { publicKey: player.publicKey });
      }
      
      // If player was in a match (but game hadn't started), notify the other player
      if (cancelledMatch) {
        const opponentPublicKey = cancelledMatch.player1.publicKey === player.publicKey 
          ? cancelledMatch.player2.publicKey 
          : cancelledMatch.player1.publicKey;
        
        const opponentPlayer = this.playerLoginService.getPlayer(opponentPublicKey);
        if (opponentPlayer) {
          const opponentWs = this.connections.get(opponentPlayer.socketId);
          if (opponentWs) {
            console.log(`[WebSocketServer] 🚫 OPPONENT DISCONNECTED BEFORE GAME START`);
            console.log(`  Match ID: ${cancelledMatch.matchId}`);
            console.log(`  Disconnected Player: ${player.publicKey}`);
            console.log(`  Notifying opponent: ${opponentPublicKey}`);
            
            this.sendMessage(opponentWs, {
              type: MessageType.OPPONENT_DISCONNECTED,
              data: {
                matchId: cancelledMatch.matchId,
                message: 'Opponent disconnected before game started. Please search for a new match.'
              }
            });
            
            console.log(`[WebSocketServer] ✅ Opponent notified of disconnect`);
          }
        }
      }
      
      // Handle game disconnect (forfeit if in active game)
      const gameEvents = await this.gameService.handlePlayerDisconnect(player.publicKey);
      
      // Broadcast forfeit to the remaining player
      if (gameEvents.length > 0) {
        for (const event of gameEvents) {
          if (event.type === 'PLAYER_DISCONNECTED') {
            console.log(`[WebSocketServer] 🚫 PLAYER DISCONNECTED FROM ACTIVE GAME`);
            console.log(`  Game ID: ${event.gameId}`);
            console.log(`  Disconnected Player: ${event.data.disconnectedPlayer}`);
            console.log(`  Winner (by forfeit): ${event.data.winner}`);
            
            // Broadcast events to the remaining player
            this.broadcastGameEvents(event.gameId, gameEvents);
            console.log(`[WebSocketServer] ✅ Forfeit events sent to remaining player (${event.data.winner})`);
            break; // Only broadcast once per game
          }
        }
      } else if (!cancelledMatch) {
        console.log(`[WebSocketServer] Player was not in an active game or match`);
      }
    }
    this.playerLoginService.handleDisconnect(socketId);
    this.connections.delete(socketId);
  }

  private sendMessage(ws: WebSocket, message: WebSocketMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      // Serialize message, converting data object to JSON string for Unity client compatibility
      const serializedMessage: any = {
        type: message.type,
        error: message.error
      };
      
      // If data exists, serialize it as a JSON string (Unity expects string, not object)
      if (message.data !== undefined) {
        serializedMessage.data = JSON.stringify(message.data);
      }
      
      const finalMessage = JSON.stringify(serializedMessage);
      // Only log important messages, not pings/pongs
      if (message.type !== MessageType.PING && message.type !== MessageType.PONG) {
        console.log(`Sending message: ${finalMessage}`);
      }
      ws.send(finalMessage);
    } else {
      console.error(`Cannot send message - WebSocket is not open (state: ${ws.readyState})`);
    }
  }

  private generateSocketId(): string {
    return `socket_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Gets the WebSocket server instance (for advanced usage)
   */
  getServer(): WSServer {
    return this.wss;
  }

  /**
   * Gets player login service (for external access if needed)
   */
  getPlayerLoginService(): PlayerLoginService {
    return this.playerLoginService;
  }

  /**
   * Gets matchmaking service (for external access if needed)
   */
  getMatchmakingService(): MatchmakingService {
    return this.matchmakingService;
  }

  /**
   * Gets game service (for monitoring/external access)
   */
  getGameService(): GameService {
    return this.gameService;
  }

  /**
   * Gets active connection count (for monitoring)
   */
  getActiveConnectionCount(): number {
    return this.connections.size;
  }

  /**
   * Gets all connection IDs (for monitoring)
   */
  getActiveConnectionIds(): string[] {
    return Array.from(this.connections.keys());
  }

  /**
   * 📊 Dashboard Methods
   */

  // Listen to config changes and broadcast to dashboards
  private setupConfigListener(): void {
    this.serverConfig.on('config:changed', (data: any) => {
      this.broadcastToDashboards({
        type: 'CONFIG_UPDATE',
        data: {
          key: data.key,
          value: data.value,
          config: this.serverConfig.getAll()
        }
      });
    });
  }

  // Handle dashboard authentication (RBAC-based)
  private async handleDashboardAuth(socketId: string, data: any): Promise<void> {
    const username = data.username;
    const password = data.password;
    const ip = data.ip || 'unknown';
    
    // Check if login attempt is allowed (brute force protection)
    const securityCheck = this.securityManager.canAttemptLogin(ip);
    if (!securityCheck.allowed) {
      console.warn(`🚫 Login blocked for IP ${ip}: ${securityCheck.reason}`);
      return this.sendToDashboard(socketId, {
        type: 'DASHBOARD_AUTH_FAILED',
        data: { 
          reason: securityCheck.reason,
          retryAfter: securityCheck.retryAfter
        }
      });
    }

    // Authenticate with RBAC
    const authResult = await this.rbacManager.authenticateUser(username, password, socketId, ip);

    if (!authResult.success) {
      // Record failed attempt
      this.securityManager.recordAttempt(ip, false);
      
      console.warn(`⚠️ Failed login: ${username} from IP ${ip}`);
      return this.sendToDashboard(socketId, {
        type: 'DASHBOARD_AUTH_FAILED',
        data: { reason: authResult.error || 'Authentication failed' }
      });
    }

    // Record successful attempt
    this.securityManager.recordAttempt(ip, true);
    
    this.dashboardConnections.add(socketId);
    console.log(`📊 User authenticated: ${authResult.session!.username} (${authResult.session!.roleName}) from IP: ${ip}`);

    this.sendToDashboard(socketId, {
      type: 'DASHBOARD_AUTH_SUCCESS',
      data: { 
        socketId,
        user: {
          username: authResult.session!.username,
          roleName: authResult.session!.roleName,
          permissions: authResult.session!.permissions
        }
      }
    });

    // Send initial metrics
    this.sendMetricsToDashboards([socketId]);
  }

  // Verify admin password
  private verifyAdminPassword(password: string): boolean {
    const correctPassword = process.env.ADMIN_PASSWORD;

    if (!correctPassword) {
      console.error('⚠️ ADMIN_PASSWORD not set in .env!');
      return false;
    }

    if (password === correctPassword) {
      console.log('✅ Admin password verified');
      return true;
    }

    console.warn('⚠️ Invalid admin password attempt!');
    return false;
  }

  // Handle admin config change
  private handleAdminSetConfig(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    const result = this.serverConfig.setValidated(data.param, data.value);

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    console.log(`⚙️ ADMIN: ${data.param} = ${data.value}`);
  }

  // Handle end all games
  private async handleAdminEndAllGames(socketId: string, data: any): Promise<void> {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    const games = this.gameService.getAllGames();
    let endedCount = 0;

    for (const game of games) {
      if (!game.endedAt && game.gamePhase !== 'GAME_ENDED') {
        try {
          const events = await this.gameService.forfeitGame(game.gameId, game.player1.publicKey);
          this.broadcastGameEvents(game.gameId, events);
          endedCount++;
        } catch (error) {
          console.error(`Error ending game ${game.gameId}:`, error);
        }
      }
    }

    console.log(`🚨 ADMIN: Ended ${endedCount} active games`);

    this.broadcastToDashboards({
      type: 'ADMIN_ACTION_COMPLETE',
      data: {
        action: 'END_ALL_GAMES',
        affected: endedCount
      }
    });
  }

  // Handle clear matchmaking
  private handleAdminClearMatchmaking(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    // Clear matchmaking queue (would need to add method to MatchmakingService)
    const queueSize = 0; // Placeholder

    console.log(`🚨 ADMIN: Cleared matchmaking queue`);

    this.broadcastToDashboards({
      type: 'ADMIN_ACTION_COMPLETE',
      data: {
        action: 'CLEAR_MATCHMAKING',
        affected: queueSize
      }
    });
  }

  // Handle terminate all connections
  private handleAdminTerminateAll(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    const totalConnections = this.connections.size;

    // Send warning to all clients
    this.connections.forEach((clientWs, clientSocketId) => {
      if (clientSocketId !== data.adminSocketId && !this.dashboardConnections.has(clientSocketId)) {
        this.sendMessage(clientWs, {
          type: MessageType.ERROR,
          error: 'Server maintenance. You will be disconnected.'
        });

        setTimeout(() => {
          clientWs.close(1001, 'Server maintenance');
        }, 2000);
      }
    });

    console.log(`🚨 ADMIN: Terminating ${totalConnections} connections`);

    this.broadcastToDashboards({
      type: 'ADMIN_ACTION_COMPLETE',
      data: {
        action: 'TERMINATE_ALL',
        affected: totalConnections
      }
    });
  }

  // Handle graceful restart
  private handleAdminGracefulRestart(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    console.log('🚨 ADMIN: Graceful restart initiated');

    // Notify all players
    this.connections.forEach((ws) => {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Server is restarting. Please finish your game.'
      });
    });

    // TODO: Implement actual graceful restart logic
    this.broadcastToDashboards({
      type: 'ADMIN_ACTION_COMPLETE',
      data: {
        action: 'GRACEFUL_RESTART',
        affected: 0
      }
    });
  }

  // Handle force restart
  private handleAdminForceRestart(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    console.log('🚨 ADMIN: Force restart NOW!');

    // Notify all
    this.connections.forEach((ws) => {
      this.sendMessage(ws, {
        type: MessageType.ERROR,
        error: 'Server is restarting NOW. Reconnect in 30 seconds.'
      });
    });

    // Restart after 2 seconds
    setTimeout(() => {
      process.exit(0); // PM2 will restart
    }, 2000);
  }

  // Send message to specific dashboard
  private sendToDashboard(socketId: string, message: any): void {
    const ws = this.connections.get(socketId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Dashboard expects raw JSON (not stringified data field like Unity)
      ws.send(JSON.stringify(message));
    }
  }

  // Broadcast to all connected dashboards
  private broadcastToDashboards(message: any): void {
    this.dashboardConnections.forEach(socketId => {
      this.sendToDashboard(socketId, message);
    });
  }

  // Send metrics to dashboards
  private sendMetricsToDashboards(socketIds?: string[]): void {
    const metrics = this.getMetrics();
    const message = {
      type: 'METRICS_UPDATE',
      data: {
        ...metrics,
        config: this.serverConfig.getAll()
      }
    };

    if (socketIds) {
      socketIds.forEach(socketId => {
        this.sendToDashboard(socketId, message);
      });
    } else {
      this.broadcastToDashboards(message);
    }
  }

  // Handle request for security stats
  private handleRequestSecurityStats(socketId: string): void {
    const stats = this.securityManager.getStats();
    const bannedIPs = this.securityManager.getBannedIPs();
    const lockedIPs = this.securityManager.getLockedIPs();
    const failedAttemptsByIP = this.securityManager.getFailedAttemptsByIP();

    this.sendToDashboard(socketId, {
      type: 'SECURITY_STATS',
      data: {
        stats,
        bannedIPs,
        lockedIPs,
        failedAttemptsByIP
      }
    });
  }

  // Handle request for Web3 wallet info
  private async handleRequestWeb3Wallets(socketId: string): Promise<void> {
    try {
      const operationsWallet = await this.web3OperationsService.getOperationsWalletInfo();
      const treasuryWallet = await this.web3OperationsService.getTreasuryWalletInfo();

      this.sendToDashboard(socketId, {
        type: 'WEB3_WALLETS_DATA',
        data: {
          operationsWallet,
          treasuryWallet,
          web3Enabled: this.serverConfig.get('WEB3_OPERATIONS_ENABLED')
        }
      });
    } catch (error: any) {
      console.error('[WebSocketServer] Error fetching Web3 wallets:', error);
      this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Failed to fetch Web3 wallet data'
      });
    }
  }

  // Handle update treasury wallet
  private handleUpdateTreasuryWallet(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    if (!data.publicKey || !data.privateKey) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Missing publicKey or privateKey'
      });
    }

    try {
      this.dbManager.updateTreasuryWallet(data.publicKey, data.privateKey);

      console.log(`✅ ADMIN: Updated treasury wallet: ${data.publicKey}`);
      
      this.broadcastToDashboards({
        type: 'ADMIN_ACTION_COMPLETE',
        data: {
          action: 'UPDATE_TREASURY_WALLET',
          publicKey: data.publicKey
        }
      });
    } catch (error: any) {
      console.error('[WebSocketServer] Error updating treasury wallet:', error);
      this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Failed to update treasury wallet'
      });
    }
  }

  // Handle admin unban IP
  private handleAdminUnbanIP(socketId: string, data: any): void {
    if (!this.verifyAdminPassword(data.password)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Invalid admin password'
      });
    }

    const success = this.securityManager.unbanIP(data.ip);

    if (success) {
      console.log(`✅ ADMIN: Unbanned IP ${data.ip}`);
      this.broadcastToDashboards({
        type: 'ADMIN_ACTION_COMPLETE',
        data: {
          action: 'UNBAN_IP',
          affected: data.ip
        }
      });
    } else {
      this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'IP not found in ban list'
      });
    }
  }

  // Get server config
  getServerConfig(): ServerConfig {
    return this.serverConfig;
  }

  // Get security manager
  getSecurityManager(): SecurityManager {
    return this.securityManager;
  }

  // Get RBAC manager
  getRBACManager(): RBACManager {
    return this.rbacManager;
  }

  // Check permission
  private checkPermission(socketId: string, permission: Permission): boolean {
    return this.rbacManager.hasPermission(socketId, permission);
  }

  // Setup RBAC event listeners
  private setupRBACListeners(): void {
    this.rbacManager.on('user:created', (user: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'USER_CREATED', user }
      });
    });

    this.rbacManager.on('user:updated', (user: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'USER_UPDATED', user }
      });
    });

    this.rbacManager.on('user:deleted', (data: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'USER_DELETED', ...data }
      });
    });

    this.rbacManager.on('role:created', (role: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'ROLE_CREATED', role }
      });
    });

    this.rbacManager.on('role:updated', (role: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'ROLE_UPDATED', role }
      });
    });

    this.rbacManager.on('role:deleted', (data: any) => {
      this.broadcastToDashboards({
        type: 'RBAC_EVENT',
        data: { event: 'ROLE_DELETED', ...data }
      });
    });
  }

  // RBAC Handlers
  private handleRequestUsers(socketId: string): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_USERS)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot view users'
      });
    }

    const users = this.rbacManager.getAllUsers();
    const roles = this.rbacManager.getAllRoles();
    
    // Add role names and user counts
    const usersWithRoles = users.map(user => ({
      ...user,
      roleName: roles.find(r => r.id === user.roleId)?.name || 'Unknown'
    }));

    this.sendToDashboard(socketId, {
      type: 'USERS_DATA',
      data: { users: usersWithRoles }
    });
  }

  private handleRequestRoles(socketId: string): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_ROLES)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot view roles'
      });
    }

    const roles = this.rbacManager.getAllRoles();
    
    // Add user counts for each role
    const rolesWithCounts = roles.map(role => ({
      ...role,
      userCount: this.rbacManager.getUserCountByRole(role.id)
    }));

    this.sendToDashboard(socketId, {
      type: 'ROLES_DATA',
      data: { roles: rolesWithCounts }
    });
  }

  private async handleCreateUser(socketId: string, data: any): Promise<void> {
    if (!this.checkPermission(socketId, Permission.MANAGE_USERS)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot create users'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = await this.rbacManager.createUser(
      data.username,
      data.password,
      data.roleId,
      session.username
    );

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'USER_CREATED',
      data: { user: result.user }
    });
  }

  private async handleUpdateUser(socketId: string, data: any): Promise<void> {
    if (!this.checkPermission(socketId, Permission.MANAGE_USERS)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot update users'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = await this.rbacManager.updateUser(
      data.userId,
      {
        password: data.password,
        roleId: data.roleId,
        enabled: data.enabled
      },
      session.username
    );

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'USER_UPDATED',
      data: { userId: data.userId }
    });
  }

  private handleDeleteUser(socketId: string, data: any): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_USERS)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot delete users'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = this.rbacManager.deleteUser(data.userId, session.username);

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'USER_DELETED',
      data: { userId: data.userId }
    });
  }

  private handleCreateRole(socketId: string, data: any): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_ROLES)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot create roles'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = this.rbacManager.createRole(
      data.name,
      data.permissions,
      session.username
    );

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'ROLE_CREATED',
      data: { role: result.role }
    });
  }

  private handleUpdateRole(socketId: string, data: any): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_ROLES)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot update roles'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = this.rbacManager.updateRole(
      data.roleId,
      {
        name: data.name,
        permissions: data.permissions
      },
      session.username
    );

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'ROLE_UPDATED',
      data: { roleId: data.roleId }
    });
  }

  private handleDeleteRole(socketId: string, data: any): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_ROLES)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot delete roles'
      });
    }

    const session = this.rbacManager.getSession(socketId);
    if (!session) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Session not found'
      });
    }

    const result = this.rbacManager.deleteRole(data.roleId, session.username);

    if (!result.success) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: result.error
      });
    }

    this.sendToDashboard(socketId, {
      type: 'ROLE_DELETED',
      data: { roleId: data.roleId }
    });
  }

  private handleRequestActivityLogs(socketId: string): void {
    if (!this.checkPermission(socketId, Permission.MANAGE_USERS) && 
        !this.checkPermission(socketId, Permission.MANAGE_ROLES)) {
      return this.sendToDashboard(socketId, {
        type: 'ERROR',
        error: 'Permission denied: Cannot view activity logs'
      });
    }

    const logs = this.rbacManager.getActivityLogs(100);

    this.sendToDashboard(socketId, {
      type: 'ACTIVITY_LOGS',
      data: { logs }
    });
  }

  // Setup security event listeners
  private setupSecurityListeners(): void {
    // Log security events
    this.securityManager.on('ip:banned', (ban: any) => {
      console.error(`🚫 [SECURITY] IP Banned: ${ban.ip} - ${ban.reason}`);
      
      // Broadcast to dashboards
      this.broadcastToDashboards({
        type: 'SECURITY_ALERT',
        data: {
          type: 'IP_BANNED',
          ip: ban.ip,
          reason: ban.reason,
          timestamp: Date.now()
        }
      });
    });

    this.securityManager.on('lockout:applied', (lockout: any) => {
      console.warn(`🔒 [SECURITY] IP Locked: ${lockout.ip} - ${lockout.failedAttempts} failed attempts`);
    });

    this.securityManager.on('login:attempt', (attempt: any) => {
      if (!attempt.success) {
        // Broadcast failed attempts to dashboards for monitoring
        this.broadcastToDashboards({
          type: 'SECURITY_EVENT',
          data: {
            type: 'FAILED_LOGIN',
            ip: attempt.ip,
            timestamp: attempt.timestamp
          }
        });
      }
    });
  }

  // Setup dashboard event broadcasting for real-time updates
  private setupDashboardEventBroadcasting(): void {
    // Forward matchmaking events
    this.on(ServerEvent.MATCHMAKING_JOINED, (data: any) => {
      this.broadcastToDashboards({
        type: 'MATCHMAKING_EVENT',
        data: {
          event: 'PLAYER_JOINED_QUEUE',
          publicKey: data.publicKey,
          tableType: data.tableType,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.MATCHMAKING_LEFT, (data: any) => {
      this.broadcastToDashboards({
        type: 'MATCHMAKING_EVENT',
        data: {
          event: 'PLAYER_LEFT_QUEUE',
          publicKey: data.publicKey,
          tableType: data.tableType,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.MATCH_FOUND, (data: any) => {
      this.broadcastToDashboards({
        type: 'MATCHMAKING_EVENT',
        data: {
          event: 'MATCH_FOUND',
          matchId: data.matchId,
          tableType: data.tableType,
          timestamp: Date.now()
        }
      });
    });

    // Forward game events
    this.on(ServerEvent.GAME_STARTED, (data: any) => {
      this.broadcastToDashboards({
        type: 'GAME_EVENT',
        data: {
          event: 'GAME_STARTED',
          gameId: data.gameId,
          matchId: data.matchId,
          tableType: data.tableType,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.GAME_ENDED, (data: any) => {
      this.broadcastToDashboards({
        type: 'GAME_EVENT',
        data: {
          event: 'GAME_ENDED',
          gameId: data.gameId,
          winner: data.winner,
          reason: data.reason,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.PHASE_CHANGED, (data: any) => {
      this.broadcastToDashboards({
        type: 'GAME_EVENT',
        data: {
          event: 'PHASE_CHANGED',
          gameId: data.gameId,
          phase: data.phase,
          timestamp: Date.now()
        }
      });
    });

    // Forward player events
    this.on(ServerEvent.PLAYER_LOGGED_IN, (data: any) => {
      this.broadcastToDashboards({
        type: 'PLAYER_EVENT',
        data: {
          event: 'PLAYER_LOGGED_IN',
          publicKey: data.publicKey,
          socketId: data.socketId,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.PLAYER_LOGGED_OUT, (data: any) => {
      this.broadcastToDashboards({
        type: 'PLAYER_EVENT',
        data: {
          event: 'PLAYER_LOGGED_OUT',
          publicKey: data.publicKey,
          socketId: data.socketId,
          timestamp: Date.now()
        }
      });
    });

    // Forward connection events
    this.on(ServerEvent.CONNECTION_OPENED, (data: any) => {
      this.broadcastToDashboards({
        type: 'CONNECTION_EVENT',
        data: {
          event: 'CONNECTION_OPENED',
          socketId: data.socketId,
          timestamp: Date.now()
        }
      });
    });

    this.on(ServerEvent.CONNECTION_CLOSED, (data: any) => {
      this.broadcastToDashboards({
        type: 'CONNECTION_EVENT',
        data: {
          event: 'CONNECTION_CLOSED',
          socketId: data.socketId,
          timestamp: Date.now()
        }
      });
    });
  }

  /**
   * 💓 Protocol-level heartbeat to detect and clean up zombie connections
   * Runs every HEARTBEAT_INTERVAL (default: 30 seconds)
   * This is separate from application-level PING/PONG messages
   */
  private setupHeartbeat(): void {
    this.heartbeatInterval = setInterval(() => {
      let deadConnections = 0;

      this.wss.clients.forEach((ws: any) => {
        // If connection didn't respond to last ping, terminate it
        if (ws.isAlive === false) {
          console.log('💀 Terminating zombie connection');
          deadConnections++;
          return ws.terminate();
        }

        // Mark as unresponsive, will be terminated next cycle if no pong received
        ws.isAlive = false;
        
        // Send WebSocket protocol-level ping (not application PING message)
        ws.ping();
      });

      if (deadConnections > 0) {
        console.log(`🧹 Cleaned up ${deadConnections} dead connection(s)`);
      }
    }, this.HEARTBEAT_INTERVAL);

    // Clean up interval on server close
    this.wss.on('close', () => {
      if (this.heartbeatInterval) {
        clearInterval(this.heartbeatInterval);
        console.log('💓 Heartbeat stopped');
      }
    });

    console.log(`💓 Heartbeat started (${this.HEARTBEAT_INTERVAL}ms interval)`);
  }

  /**
   * 📊 Get server metrics (for monitoring/debugging)
   */
  getMetrics() {
    const matchmakingQueuesMap = this.matchmakingService.getAllQueues();
    const players = this.playerLoginService.getAllLoggedInPlayers();
    
    // Convert Map to plain object for JSON serialization
    const matchmakingQueues: Record<string, any[]> = {};
    matchmakingQueuesMap.forEach((queue, tableType) => {
      matchmakingQueues[tableType] = queue;
    });
    
    return {
      ...this.metrics,
      activeConnections: this.connections.size,
      activeGames: this.gameService.getAllGames().length,
      uptime: Math.floor((Date.now() - this.metrics.startTime.getTime()) / 1000), // seconds
      memoryUsage: process.memoryUsage(),
      maxConnections: this.MAX_CONNECTIONS,
      matchmakingQueues: matchmakingQueues, // Add queue details
      loggedInPlayers: players.length // Add logged in player count
    };
  }
}

