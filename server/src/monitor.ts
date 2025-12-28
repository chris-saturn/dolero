/**
 * DOLERO Server Monitor - TUI Entry Point
 * 
 * Provides a visual terminal interface to monitor active games
 * Run with: npm run dev:monitor
 * 
 * Event-driven updates for instant refresh when data changes
 */

// Load environment variables from .env file
import dotenv from 'dotenv';
dotenv.config();

import { WebSocketServer, ServerEvent } from './server/WebSocketServer';
import { GameMonitor, MonitorView } from './utils/GameMonitor';
import * as readline from 'readline';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 8080;

console.log('Starting DOLERO server with TUI monitor...');
console.log(`Port: ${PORT}`);
console.log('Initializing event-driven updates...\n');

// Start server
const server = new WebSocketServer(PORT);
const monitor = new GameMonitor(
  server.getGameService(),
  server.getMatchmakingService(),
  server.getPlayerLoginService(),
  () => server.getActiveConnectionCount(),
  () => server.getActiveConnectionIds()
);

// Initial display
setTimeout(() => {
  monitor.displayStatus();
}, 500);

// Subscribe to server events for instant updates
server.on(ServerEvent.CONNECTION_OPENED, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.CONNECTION_CLOSED, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.PLAYER_LOGGED_IN, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.PLAYER_LOGGED_OUT, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.MATCHMAKING_JOINED, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.MATCHMAKING_LEFT, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.MATCH_FOUND, () => {
  monitor.displayStatus();
});

server.on(ServerEvent.GAME_STARTED, (data: any) => {
  if (data?.gameId) {
    monitor.addGameLog(data.gameId, 'GAME_STARTED', `Table: ${data.tableType}`);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.GAME_ENDED, (data: any) => {
  if (data?.gameId) {
    const winnerShort = data.winner?.substring(0, 8) + '...' || 'None';
    monitor.addGameLog(data.gameId, 'GAME_ENDED', `Winner: ${winnerShort}`);
    
    // Archive the game for compact display
    // Determine reason from data or default
    const reason = data.reason || 'Game completed';
    monitor.archiveEndedGame(data.gameId, data.winner, reason);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.PHASE_CHANGED, (data: any) => {
  if (data?.gameId) {
    monitor.addGameLog(data.gameId, 'PHASE_CHANGED', data.phase);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.CLIENT_READY, (data: any) => {
  if (data?.gameId) {
    monitor.addGameLog(data.gameId, 'CLIENT_READY', `${data.playerRole} @ ${data.phase}`);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.RELIC_SELECTED, (data: any) => {
  if (data?.gameId) {
    monitor.addGameLog(data.gameId, 'RELIC_SELECTED', `${data.playerRole}: ${data.relic || 'SKIP'}`);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.CARDS_LOCKED, (data: any) => {
  if (data?.gameId) {
    monitor.addGameLog(data.gameId, 'CARDS_LOCKED', `${data.playerRole} locked cards`);
  }
  monitor.displayStatus();
});

server.on(ServerEvent.BETTING_ACTION, (data: any) => {
  if (data?.gameId) {
    const amountStr = data.amount ? ` ${data.amount} SOL` : '';
    monitor.addGameLog(data.gameId, 'BETTING_ACTION', `${data.playerRole}: ${data.action}${amountStr}`);
  }
  monitor.displayStatus();
});

// Update uptime every second (for smooth timer display)
const uptimeInterval = setInterval(() => {
  monitor.displayStatus();
}, 1000);

// Optional: Fallback polling every 5 seconds for any missed updates
// (disabled since uptime interval already covers this)
// const fallbackInterval = setInterval(() => {
//   monitor.displayStatus();
// }, 5000);

// Setup keyboard controls
readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
}

process.stdin.on('keypress', (str, key) => {
  if (key.ctrl && key.name === 'c') {
    cleanup();
  }
  
  switch (key.name) {
    case 'q':
      cleanup();
      break;
    case 'r':
      // Manual refresh
      monitor.displayStatus();
      break;
    case 'c':
      // Clear and refresh
      console.clear();
      monitor.displayStatus();
      break;
    case '1':
      // View: All
      monitor.setView(MonitorView.ALL);
      monitor.displayStatus();
      break;
    case '2':
      // View: Connections
      monitor.setView(MonitorView.CONNECTIONS);
      monitor.displayStatus();
      break;
    case '3':
      // View: Matchmaking
      monitor.setView(MonitorView.MATCHMAKING);
      monitor.displayStatus();
      break;
    case '4':
      // View: Games
      monitor.setView(MonitorView.GAMES);
      monitor.displayStatus();
      break;
  }
});

// Graceful shutdown
function cleanup() {
  console.clear();
  console.log('\n' + '='.repeat(60));
  console.log('  DOLERO Server Monitor - Shutting down...');
  console.log('='.repeat(60) + '\n');
  
  clearInterval(uptimeInterval);
  
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(false);
  }
  
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

// Handle uncaught errors gracefully
process.on('uncaughtException', (error) => {
  console.error('\nError in monitor:', error.message);
  cleanup();
});
