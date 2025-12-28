/**
 * DashboardServer
 * HTTP server for serving the admin dashboard
 */

import express, { Express } from 'express';
import http from 'http';
import path from 'path';
import { WebSocketServer } from './WebSocketServer';

export class DashboardServer {
  private app: Express;
  private server: http.Server;

  constructor(private wsServer: WebSocketServer) {
    this.app = express();
    this.setupMiddleware();
    this.setupRoutes();
    this.server = http.createServer(this.app);
  }

  private setupMiddleware(): void {
    // Enable CORS for development
    this.app.use((req, res, next) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
      next();
    });

    // Parse JSON bodies
    this.app.use(express.json());

    // Serve static files from public directory
    this.app.use(express.static(path.join(__dirname, '../../public')));
  }

  private setupRoutes(): void {
    // Dashboard HTML page
    this.app.get('/dashboard', (req, res) => {
      res.sendFile(path.join(__dirname, '../../public/dashboard.html'));
    });

    // API: Get server metrics
    this.app.get('/api/metrics', (req, res) => {
      try {
        const metrics = this.wsServer.getMetrics();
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

  start(port: number): void {
    this.server.listen(port, () => {
      console.log(`📊 Dashboard server started on port ${port}`);
      console.log(`🌐 Dashboard URL: http://localhost:${port}/dashboard`);
    });
  }

  getServer(): http.Server {
    return this.server;
  }
}

