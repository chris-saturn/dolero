# 🚀 To Be Implemented for Production (TBI-Production)

**Last Updated:** November 30, 2025

---

## 📊 **Current Production Readiness: 🟡 60%**

Your server is **development-ready** and **safe for private beta**, but needs critical security features before public launch.

---

## 🔴 **CRITICAL (Must Implement Before Public Launch)**

### **1. 🔐 Wallet Signature Verification**

**Status:** ❌ Not Implemented

**Risk:** Anyone can login with any public key (impersonation attacks)

**Implementation Time:** 1-2 days

**What it does:**
- Verifies that the user actually owns the wallet they claim
- Prevents impersonation attacks
- Standard Solana authentication

**How to implement:**

```bash
# Install dependencies
npm install @solana/web3.js tweetnacl bs58
```

**Code example:**

```typescript
// src/utils/WalletAuth.ts
import { PublicKey } from '@solana/web3.js';
import nacl from 'tweetnacl';
import bs58 from 'bs58';

export class WalletAuth {
  /**
   * Verifies a Solana wallet signature
   * @param publicKey - Base58 encoded public key
   * @param signature - Base58 encoded signature
   * @param message - Message that was signed (e.g., "Login to DOLERO: {timestamp}")
   * @returns true if signature is valid
   */
  static verifySignature(publicKey: string, signature: string, message: string): boolean {
    try {
      const publicKeyBytes = new PublicKey(publicKey).toBytes();
      const signatureBytes = bs58.decode(signature);
      const messageBytes = new TextEncoder().encode(message);
      
      return nacl.sign.detached.verify(messageBytes, signatureBytes, publicKeyBytes);
    } catch (error) {
      console.error('Signature verification error:', error);
      return false;
    }
  }

  /**
   * Generates a challenge message for signing
   * @param publicKey - User's public key
   * @returns Message to be signed by wallet
   */
  static generateChallenge(publicKey: string): string {
    const timestamp = Date.now();
    return `Login to DOLERO\nPublic Key: ${publicKey}\nTimestamp: ${timestamp}`;
  }
}
```

**Update login flow:**

```typescript
// src/services/PlayerLoginService.ts

interface LoginRequest {
  publicKey: string;
  signature: string;
  message: string;
}

login(data: LoginRequest, socketId: string): WebSocketMessage {
  // 1. Verify signature
  if (!WalletAuth.verifySignature(data.publicKey, data.signature, data.message)) {
    return {
      type: MessageType.LOGIN_ERROR,
      error: 'Invalid wallet signature'
    };
  }

  // 2. Check message timestamp (prevent replay attacks)
  const timestampMatch = data.message.match(/Timestamp: (\d+)/);
  if (timestampMatch) {
    const timestamp = parseInt(timestampMatch[1]);
    const age = Date.now() - timestamp;
    if (age > 60000) { // Message older than 1 minute
      return {
        type: MessageType.LOGIN_ERROR,
        error: 'Login challenge expired'
      };
    }
  }

  // 3. Continue with normal login...
  // ... rest of login logic
}
```

**Client-side (Unity):**

```csharp
// Unity client needs to sign the challenge message
public async Task<string> SignMessage(string message)
{
    // Use Solana.Unity.SDK or similar
    var signature = await wallet.SignMessage(message);
    return signature;
}

// Login flow
string challenge = WalletAuth.GenerateChallenge(playerPublicKey);
string signature = await SignMessage(challenge);

SendLogin(playerPublicKey, signature, challenge);
```

**Priority:** 🔴 **CRITICAL** - Required for public launch

---

### **2. 🌐 HTTPS/WSS (Secure WebSocket)**

**Status:** ❌ Not Implemented (currently using ws://)

**Risk:** 
- No encryption (man-in-the-middle attacks)
- Browsers block insecure WebSockets on HTTPS sites
- Required for production domains

**Implementation Time:** 1 day (with Let's Encrypt)

**How to implement:**

```bash
# Install certbot (on server)
sudo apt-get install certbot

# Get SSL certificate (free with Let's Encrypt)
sudo certbot certonly --standalone -d yourdomain.com
```

**Update server code:**

```typescript
// src/server/WebSocketServer.ts
import https from 'https';
import fs from 'fs';
import { WebSocketServer as WSServer } from 'ws';

constructor(port: number) {
  super();

  // Create HTTPS server
  const server = https.createServer({
    cert: fs.readFileSync(process.env.SSL_CERT_PATH || '/etc/letsencrypt/live/yourdomain.com/fullchain.pem'),
    key: fs.readFileSync(process.env.SSL_KEY_PATH || '/etc/letsencrypt/live/yourdomain.com/privkey.pem')
  });

  // Attach WebSocket server to HTTPS server
  this.wss = new WSServer({
    server,
    maxPayload: this.MAX_MESSAGE_SIZE,
    clientTracking: true
  });

  // Start listening
  server.listen(port, () => {
    console.log(`Secure WebSocket server started on port ${port}`);
  });

  // ... rest of setup
}
```

**Update .env:**

```bash
# .env
SSL_CERT_PATH=/etc/letsencrypt/live/yourdomain.com/fullchain.pem
SSL_KEY_PATH=/etc/letsencrypt/live/yourdomain.com/privkey.pem
```

**Client update:**

```csharp
// Unity client - change from ws:// to wss://
string serverUrl = "wss://yourdomain.com:8080";
```

**Priority:** 🔴 **CRITICAL** - Required for public internet

---

## 🟠 **HIGH PRIORITY (Highly Recommended)**

### **3. 🛡️ Rate Limiting**

**Status:** ❌ Not Implemented

**Risk:** Spam attacks, server overload, abuse

**Implementation Time:** 1 day

**What it does:**
- Limits messages per second per client
- Prevents spam/DDoS attacks
- Protects server resources

**How to implement:**

```typescript
// src/utils/RateLimiter.ts
export class RateLimiter {
  private limits = new Map<string, { count: number; resetTime: number }>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests = 10, windowMs = 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  /**
   * Check if request should be allowed
   * @param clientId - Unique client identifier (socketId)
   * @returns true if request is allowed, false if rate limited
   */
  checkLimit(clientId: string): boolean {
    const now = Date.now();
    const limit = this.limits.get(clientId);

    if (!limit || now > limit.resetTime) {
      this.limits.set(clientId, { count: 1, resetTime: now + this.windowMs });
      return true;
    }

    if (limit.count >= this.maxRequests) {
      console.warn(`⚠️ Rate limit exceeded for ${clientId}`);
      return false;
    }

    limit.count++;
    return true;
  }

  /**
   * Clean up old entries periodically
   */
  cleanup(): void {
    const now = Date.now();
    for (const [clientId, limit] of this.limits.entries()) {
      if (now > limit.resetTime) {
        this.limits.delete(clientId);
      }
    }
  }
}
```

**Integrate into WebSocketServer:**

```typescript
// src/server/WebSocketServer.ts
private rateLimiter = new RateLimiter(20, 1000); // 20 messages per second

ws.on('message', (data: Buffer) => {
  // Check rate limit BEFORE processing
  if (!this.rateLimiter.checkLimit(socketId)) {
    this.sendMessage(ws, {
      type: MessageType.ERROR,
      error: 'Rate limit exceeded. Please slow down.'
    });
    return;
  }

  // Process message...
  try {
    this.metrics.messagesReceived++;
    const message: WebSocketMessage = JSON.parse(data.toString());
    this.handleMessage(socketId, message);
  } catch (error) {
    // ...
  }
});

// Cleanup rate limiter every 5 minutes
setInterval(() => {
  this.rateLimiter.cleanup();
}, 5 * 60 * 1000);
```

**Configuration:**

```bash
# .env
RATE_LIMIT_MAX_REQUESTS=20
RATE_LIMIT_WINDOW_MS=1000
```

**Priority:** 🟠 **HIGH** - Prevents abuse and server overload

---

### **4. 🔄 Process Management (PM2)**

**Status:** ❌ Not Implemented

**Risk:** Server crashes = downtime (no auto-restart)

**Implementation Time:** 1 hour

**What it does:**
- Auto-restart on crash
- Process monitoring
- Log management
- Zero-downtime restarts

**How to implement:**

```bash
# Install PM2 globally
npm install -g pm2

# Create ecosystem file
```

**ecosystem.config.js:**

```javascript
module.exports = {
  apps: [{
    name: 'dolero-server',
    script: 'dist/index.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '500M',
    env: {
      NODE_ENV: 'production',
      PORT: 8080
    },
    error_file: 'logs/error.log',
    out_file: 'logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true
  }]
};
```

**Usage:**

```bash
# Build
npm run build

# Start with PM2
pm2 start ecosystem.config.js

# Monitor
pm2 monit

# View logs
pm2 logs dolero-server

# Restart (zero downtime)
pm2 reload dolero-server

# Setup auto-start on server reboot
pm2 startup
pm2 save
```

**Priority:** 🟠 **HIGH** - Critical for uptime

---

## 🟡 **MEDIUM PRIORITY (Recommended)**

### **5. 📊 Logging Service**

**Status:** ✅ Console logging only

**What you need:** Persistent logs, error tracking

**Options:**

**A) Winston (File-based logging):**

```bash
npm install winston
```

```typescript
// src/utils/Logger.ts
import winston from 'winston';

export const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
    new winston.transports.Console({
      format: winston.format.simple()
    })
  ]
});
```

**B) Sentry (Error tracking service):**

```bash
npm install @sentry/node
```

```typescript
// src/index.ts
import * as Sentry from '@sentry/node';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV || 'development'
});
```

**Priority:** 🟡 **MEDIUM** - Helps debug production issues

---

### **6. 🧪 Automated Testing**

**Status:** ❌ No tests

**What you need:** Unit tests, integration tests, load tests

**How to implement:**

```bash
npm install --save-dev jest @types/jest ts-jest
```

**jest.config.js:**

```javascript
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/__tests__/**/*.test.ts']
};
```

**Example test:**

```typescript
// src/__tests__/GameService.test.ts
import { GameService } from '../services/GameService';

describe('GameService', () => {
  let gameService: GameService;

  beforeEach(() => {
    gameService = new GameService();
  });

  test('should create game with valid players', () => {
    const gameId = gameService.createGame('player1', 'player2', 'LOW_STAKES', 0.1);
    expect(gameId).toBeDefined();
  });

  test('should start new round correctly', () => {
    const gameId = gameService.createGame('player1', 'player2', 'LOW_STAKES', 0.1);
    const events = gameService['startNewRound'](gameId);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('ROUND_STARTED');
  });
});
```

**Priority:** 🟡 **MEDIUM** - Prevents bugs, enables confident refactoring

---

### **7. 🔍 Health Check Endpoint**

**Status:** ❌ Not Implemented

**What it does:** Allows monitoring services to check server health

**How to implement:**

```typescript
// Add HTTP endpoint for health checks
import http from 'http';

const healthServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    const metrics = server.getMetrics();
    
    const health = {
      status: 'healthy',
      uptime: metrics.uptime,
      connections: metrics.activeConnections,
      games: metrics.activeGames,
      memory: metrics.memoryUsage.heapUsed,
      timestamp: new Date().toISOString()
    };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(health));
  } else {
    res.writeHead(404);
    res.end();
  }
});

healthServer.listen(8081);
```

**Usage:**

```bash
curl http://localhost:8081/health
```

**Priority:** 🟡 **MEDIUM** - Useful for monitoring/load balancers

---

## 🟢 **LOW PRIORITY (Optional)**

### **8. 💾 Database for Persistence**

**Status:** ✅ In-memory only (acceptable for game sessions)

**What you might want:**
- Game history
- Player statistics
- Leaderboards
- Match replays

**Options:**
- MongoDB (NoSQL, flexible)
- PostgreSQL (SQL, relational)
- Redis (cache + sessions)

**Priority:** 🟢 **LOW** - Only if you need persistent data

---

### **9. 🎨 Admin Dashboard**

**Status:** ✅ TUI monitor exists (good enough!)

**What you might want:**
- Web-based admin panel
- View active games
- Ban users
- Manage server

**Priority:** 🟢 **LOW** - TUI works fine for now

---

## 📋 **Implementation Roadmap**

### **Phase 1: Security (3-4 days) - CRITICAL**

1. ✅ Day 1: Wallet signature verification
2. ✅ Day 2: Rate limiting
3. ✅ Day 3: HTTPS/WSS setup
4. ✅ Day 4: Testing & deployment

**After Phase 1:** ✅ Safe for public launch (100-500 players)

---

### **Phase 2: Stability (1-2 days) - HIGH PRIORITY**

1. ✅ PM2 setup (1 hour)
2. ✅ Winston logging (2 hours)
3. ✅ Health check endpoint (1 hour)
4. ✅ Monitoring setup (4 hours)

**After Phase 2:** ✅ Production-ready (500-1000+ players)

---

### **Phase 3: Quality (Optional, 1 week)**

1. Unit tests
2. Integration tests
3. Load testing
4. Database integration
5. Admin dashboard

**After Phase 3:** ✅ Enterprise-grade

---

## 🎯 **Quick Reference**

| Feature | Status | Priority | Time | Required For |
|---------|--------|----------|------|--------------|
| Wallet Signature | ❌ | 🔴 Critical | 1-2 days | Public launch |
| HTTPS/WSS | ❌ | 🔴 Critical | 1 day | Public launch |
| Rate Limiting | ❌ | 🟠 High | 1 day | Security |
| PM2 | ❌ | 🟠 High | 1 hour | Uptime |
| Logging | 🟡 Partial | 🟡 Medium | 2 hours | Debugging |
| Testing | ❌ | 🟡 Medium | 1 week | Quality |
| Health Check | ❌ | 🟡 Medium | 1 hour | Monitoring |
| Database | ❌ | 🟢 Low | 1 week | Persistence |
| Connection Limits | ✅ | ✅ Done | - | ✅ |
| Heartbeat | ✅ | ✅ Done | - | ✅ |
| Metrics | ✅ | ✅ Done | - | ✅ |
| Environment Config | ✅ | ✅ Done | - | ✅ |

---

## 💰 **Cost Estimate**

### **Self-Hosted (VPS):**
- $5-20/month (DigitalOcean, Linode)
- SSL certificate: Free (Let's Encrypt)
- **Total: $5-20/month**

### **Managed Services:**
- Heroku/Railway: $5-25/month
- AWS/GCP: $10-50/month
- Sentry (error tracking): Free tier available
- **Total: $5-75/month**

---

## 🚀 **Deployment Checklist**

Before going live:

- [ ] Implement wallet signature verification
- [ ] Setup HTTPS/WSS
- [ ] Add rate limiting
- [ ] Setup PM2 or process manager
- [ ] Configure environment variables
- [ ] Setup logging
- [ ] Add health check endpoint
- [ ] Test with load testing tool
- [ ] Setup monitoring/alerts
- [ ] Prepare rollback plan
- [ ] Document deployment process

---

## 📞 **Support & Resources**

- **Solana Web3.js:** https://solana-labs.github.io/solana-web3.js/
- **PM2 Docs:** https://pm2.keymetrics.io/
- **Let's Encrypt:** https://letsencrypt.org/
- **Winston Logging:** https://github.com/winstonjs/winston
- **Sentry:** https://sentry.io/

---

**Next Steps:** Choose Phase 1 or Phase 2 implementations to start with!

