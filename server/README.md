# DOLERO Server

WebSocket server for DOLERO game - handles player authentication, matchmaking, and game management.

## 🎮 **NEW: Professional Admin Dashboard!**

**Access your dashboard:**
```
http://localhost:8081/dashboard
```

**Features:**
- 👥 Multi-user access with role-based permissions
- 🔒 Brute force protection & IP banning
- 📊 Real-time server monitoring
- ⚙️ Live config management
- 🎮 Game & player tracking
- 🎭 Custom roles & user management
- 📜 Activity logging

**Documentation:** See `Essential/RBAC_USER_GUIDE.md` and `Essential/DASHBOARD_COMPLETE_SUMMARY.md`

---

## Features

- **PlayerLoginService**: Handles player authentication using Solana public keys
  - Prevents duplicate logins (configurable)
  - Session management
  - Connection tracking
  - Maintenance mode support

- **MatchmakingService**: Handles matchmaking logic
  - Queue-based matching by table type
  - Automatic matching when 2 players available
  - Match notifications
  - Maintenance mode blocking

- **Admin Dashboard**: Professional web-based admin panel
  - Role-based access control (RBAC)
  - Multi-user system with custom permissions
  - Real-time WebSocket updates
  - Brute force protection
  - IP banning and security monitoring
  - Server configuration management
  - User and role management

- **TUI Monitor**: Terminal-based monitoring
  - Real-time game tracking
  - Connection monitoring
  - Matchmaking queue view
  - Event logs per game

## Architecture

The server is built with a modular architecture:

```
src/
├── index.ts                 # Main entry point
├── server/
│   └── WebSocketServer.ts   # WebSocket server and message routing
├── services/
│   ├── PlayerLoginService.ts    # Player authentication
│   ├── MatchmakingService.ts    # Matchmaking logic
│   └── index.ts                 # Service exports
└── types/
    └── index.ts             # TypeScript type definitions
```

## Installation

```bash
npm install
```

## Development

**Start WebSocket server:**
```bash
npm run dev
```

**Start TUI monitor (optional):**
```bash
npm run dev:monitor
```

**Dashboard automatically runs on port 8081**

## Build

```bash
npm run build
npm start
```

## Dashboard Access

**URL:**
```
http://localhost:8081/dashboard
```

**Default Login:**
```
Username: admin
Password: (ADMIN_PASSWORD from .env)
```

**Features:**
- 📊 Overview: Real-time metrics
- 🎮 Games: Active/ended games
- 👥 Players: Connections & matchmaking
- 🔒 Security: Brute force protection stats
- 👥 User Access: Manage users & roles
- ⚙️ Server Parameters: Config & danger zone

## WebSocket Protocol

### Message Format

All messages are JSON:

```typescript
{
  type: MessageType,
  data?: any,
  error?: string
}
```

### Message Types

#### Login
- `LOGIN_REQUEST`: Client sends public key to login
- `LOGIN_SUCCESS`: Server confirms successful login
- `LOGIN_ERROR`: Server reports login error
- `LOGOUT`: Client requests logout

#### Matchmaking
- `MATCH_REQUEST`: Client requests a match for a table type
- `MATCH_FOUND`: Server notifies both players when match is found
- `MATCH_CANCELLED`: Server confirms match request cancellation
- `MATCH_ERROR`: Server reports matchmaking error

#### General
- `PING`: Keep-alive ping
- `PONG`: Keep-alive pong
- `ERROR`: General error message

### Example Messages

**Login Request:**
```json
{
  "type": "LOGIN_REQUEST",
  "data": {
    "publicKey": "YourSolanaPublicKeyHere..."
  }
}
```

**Match Request:**
```json
{
  "type": "MATCH_REQUEST",
  "data": {
    "tableType": "MICRO"
  }
}
```

**Match Found:**
```json
{
  "type": "MATCH_FOUND",
  "data": {
    "matchId": "uuid-here",
    "opponentPublicKey": "OpponentPublicKey...",
    "tableType": "MICRO"
  }
}
```

## Table Types

- `MICRO`: Micro table (0.01 SOL seat fee)
- `MEDIUM`: Medium table (0.05 SOL seat fee)
- `LARGE`: Large table (0.5 SOL seat fee)

## Environment Variables

**Required:**
- `PORT`: WebSocket server port (default: 8080)
- `DASHBOARD_PORT`: Dashboard HTTP port (default: 8081)
- `ADMIN_PASSWORD`: Password for default admin user

**Optional:**
- `MAX_CONNECTIONS`: Max concurrent connections (default: 1000)
- `HEARTBEAT_INTERVAL`: WebSocket heartbeat in ms (default: 30000)
- `ALLOW_DUPLICATE_WALLETS`: Allow duplicate logins (default: false)
- `ANTI_21_PROTECTION`: Prevent exact 21 on first draw (default: true)
- `ENFORCE_LIVE_LIMIT`: Cap hearts at 3 (default: true)
- `SERVER_MAINTENANCE_MODE`: Block new logins/matchmaking (default: false)
- `SOLANA_RPC_URL`: Solana RPC endpoint (default: https://api.devnet.solana.com)

**Example .env:**
```env
PORT=8080
DASHBOARD_PORT=8081
ADMIN_PASSWORD=superadmin456
MAX_CONNECTIONS=1000
HEARTBEAT_INTERVAL=30000
ALLOW_DUPLICATE_WALLETS=false
ANTI_21_PROTECTION=true
ENFORCE_LIVE_LIMIT=true
SERVER_MAINTENANCE_MODE=false
SOLANA_RPC_URL=https://api.devnet.solana.com
```

## License

ISC

