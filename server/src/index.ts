/**
 * DOLERO Server - Main Entry Point
 * 
 * WebSocket server for DOLERO game matchmaking and game management
 */

// Load environment variables from .env file
import dotenv from 'dotenv';
dotenv.config();

import { WebSocketServer } from './server/WebSocketServer';

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 8080;

console.log('🎮 Starting DOLERO server...');
console.log(`🔌 Server Port: ${PORT}`);

// Start unified server (WebSocket + Dashboard on same port)
const wsServer = new WebSocketServer(PORT);

console.log('✅ DOLERO server started successfully!');

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Shutting down server...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Shutting down server...');
  process.exit(0);
});

