/**
 * DatabaseManager
 * Handles SQLite database operations for doleroWallet storage
 */

import Database from 'better-sqlite3';
import path from 'path';
import { DoleroWallet, CreateDoleroWalletData } from '../types/doleroWallet';

export class DatabaseManager {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const defaultDbPath = path.join(process.cwd(), 'data', 'dolero.db');
    this.db = new Database(dbPath || defaultDbPath);
    
    // Enable WAL mode for better concurrency
    this.db.pragma('journal_mode = WAL');
    
    // Initialize tables
    this.initializeTables();
    
    console.log('[DatabaseManager] Database initialized at:', dbPath || defaultDbPath);
  }

  /**
   * Initialize database tables
   */
  private initializeTables(): void {
    // Create dolero_wallets table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS dolero_wallets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        main_wallet_public_key TEXT UNIQUE NOT NULL,
        dolero_public_key TEXT UNIQUE NOT NULL,
        dolero_private_key TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create index for fast lookups by main wallet
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_main_wallet 
      ON dolero_wallets(main_wallet_public_key)
    `);

    // Create index for dolero public key lookups
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_dolero_public_key 
      ON dolero_wallets(dolero_public_key)
    `);

    // Create operations_wallet table (singleton - only 1 record)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS operations_wallet (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_key TEXT UNIQUE NOT NULL,
        private_key TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Create treasury_wallet table (singleton - only 1 record)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS treasury_wallet (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_key TEXT UNIQUE NOT NULL,
        private_key TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('[DatabaseManager] Tables initialized successfully');
  }

  /**
   * Creates a new doleroWallet record
   * @param data - DoleroWallet data
   * @returns Created doleroWallet
   */
  createDoleroWallet(data: CreateDoleroWalletData): DoleroWallet {
    const stmt = this.db.prepare(`
      INSERT INTO dolero_wallets (main_wallet_public_key, dolero_public_key, dolero_private_key)
      VALUES (?, ?, ?)
    `);

    const result = stmt.run(
      data.mainWalletPublicKey,
      data.doleroPublicKey,
      data.doleroPrivateKey
    );

    console.log(`[DatabaseManager] Created doleroWallet for main wallet: ${data.mainWalletPublicKey}`);

    // Fetch and return the created wallet
    return this.getDoleroWalletByMainWallet(data.mainWalletPublicKey)!;
  }

  /**
   * Gets a doleroWallet by main wallet public key
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns DoleroWallet or null if not found
   */
  getDoleroWalletByMainWallet(mainWalletPublicKey: string): DoleroWallet | null {
    const stmt = this.db.prepare(`
      SELECT * FROM dolero_wallets 
      WHERE main_wallet_public_key = ?
    `);

    const row = stmt.get(mainWalletPublicKey) as any;

    if (!row) {
      return null;
    }

    return this.mapRowToDoleroWallet(row);
  }

  /**
   * Gets a doleroWallet by dolero public key
   * @param doleroPublicKey - DoleroWallet public key
   * @returns DoleroWallet or null if not found
   */
  getDoleroWalletByDoleroPublicKey(doleroPublicKey: string): DoleroWallet | null {
    const stmt = this.db.prepare(`
      SELECT * FROM dolero_wallets 
      WHERE dolero_public_key = ?
    `);

    const row = stmt.get(doleroPublicKey) as any;

    if (!row) {
      return null;
    }

    return this.mapRowToDoleroWallet(row);
  }

  /**
   * Gets all doleroWallets
   * @returns Array of all doleroWallets
   */
  getAllDoleroWallets(): DoleroWallet[] {
    const stmt = this.db.prepare(`
      SELECT * FROM dolero_wallets 
      ORDER BY created_at DESC
    `);

    const rows = stmt.all() as any[];

    return rows.map(row => this.mapRowToDoleroWallet(row));
  }

  /**
   * Updates the updated_at timestamp for a doleroWallet
   * @param mainWalletPublicKey - Player's main wallet public key
   */
  touchDoleroWallet(mainWalletPublicKey: string): void {
    const stmt = this.db.prepare(`
      UPDATE dolero_wallets 
      SET updated_at = CURRENT_TIMESTAMP 
      WHERE main_wallet_public_key = ?
    `);

    stmt.run(mainWalletPublicKey);
  }

  /**
   * Deletes a doleroWallet (for testing/admin purposes)
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns True if deleted, false if not found
   */
  deleteDoleroWallet(mainWalletPublicKey: string): boolean {
    const stmt = this.db.prepare(`
      DELETE FROM dolero_wallets 
      WHERE main_wallet_public_key = ?
    `);

    const result = stmt.run(mainWalletPublicKey);

    return result.changes > 0;
  }

  /**
   * Gets total count of doleroWallets
   * @returns Total count
   */
  getDoleroWalletCount(): number {
    const stmt = this.db.prepare(`
      SELECT COUNT(*) as count FROM dolero_wallets
    `);

    const result = stmt.get() as { count: number };

    return result.count;
  }

  /**
   * Maps database row to DoleroWallet object
   * @param row - Database row
   * @returns DoleroWallet object
   */
  private mapRowToDoleroWallet(row: any): DoleroWallet {
    return {
      id: row.id,
      mainWalletPublicKey: row.main_wallet_public_key,
      doleroPublicKey: row.dolero_public_key,
      doleroPrivateKey: row.dolero_private_key,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    };
  }

  // ==================== OPERATIONS WALLET METHODS ====================

  /**
   * Creates or gets the operations wallet (singleton)
   * @param publicKey - Public key
   * @param privateKey - Private key
   * @returns Operations wallet data
   */
  createOrGetOperationsWallet(publicKey: string, privateKey: string): { publicKey: string; privateKey: string; createdAt: Date } {
    // Try to get existing
    const existing = this.getOperationsWallet();
    if (existing) {
      return existing;
    }

    // Create new
    const stmt = this.db.prepare(`
      INSERT INTO operations_wallet (id, public_key, private_key)
      VALUES (1, ?, ?)
    `);

    stmt.run(publicKey, privateKey);

    console.log(`[DatabaseManager] Created operations wallet: ${publicKey}`);

    return this.getOperationsWallet()!;
  }

  /**
   * Gets the operations wallet
   * @returns Operations wallet or null if not exists
   */
  getOperationsWallet(): { publicKey: string; privateKey: string; createdAt: Date } | null {
    const stmt = this.db.prepare(`
      SELECT * FROM operations_wallet WHERE id = 1
    `);

    const row = stmt.get() as any;

    if (!row) {
      return null;
    }

    return {
      publicKey: row.public_key,
      privateKey: row.private_key,
      createdAt: new Date(row.created_at)
    };
  }

  // ==================== TREASURY WALLET METHODS ====================

  /**
   * Creates or gets the treasury wallet (singleton)
   * @param publicKey - Public key
   * @param privateKey - Private key
   * @returns Treasury wallet data
   */
  createOrGetTreasuryWallet(publicKey: string, privateKey: string): { publicKey: string; privateKey: string; createdAt: Date } {
    // Try to get existing
    const existing = this.getTreasuryWallet();
    if (existing) {
      return existing;
    }

    // Create new
    const stmt = this.db.prepare(`
      INSERT INTO treasury_wallet (id, public_key, private_key)
      VALUES (1, ?, ?)
    `);

    stmt.run(publicKey, privateKey);

    console.log(`[DatabaseManager] Created treasury wallet: ${publicKey}`);

    return this.getTreasuryWallet()!;
  }

  /**
   * Gets the treasury wallet
   * @returns Treasury wallet or null if not exists
   */
  getTreasuryWallet(): { publicKey: string; privateKey: string; createdAt: Date } | null {
    const stmt = this.db.prepare(`
      SELECT * FROM treasury_wallet WHERE id = 1
    `);

    const row = stmt.get() as any;

    if (!row) {
      return null;
    }

    return {
      publicKey: row.public_key,
      privateKey: row.private_key,
      createdAt: new Date(row.created_at)
    };
  }

  /**
   * Updates the treasury wallet public key (for dashboard configuration)
   * Note: This requires the admin to also provide the private key
   * @param publicKey - New public key
   * @param privateKey - New private key
   */
  updateTreasuryWallet(publicKey: string, privateKey: string): void {
    const stmt = this.db.prepare(`
      UPDATE treasury_wallet 
      SET public_key = ?, private_key = ?
      WHERE id = 1
    `);

    const result = stmt.run(publicKey, privateKey);

    if (result.changes === 0) {
      // No existing record, create it
      this.createOrGetTreasuryWallet(publicKey, privateKey);
    } else {
      console.log(`[DatabaseManager] Updated treasury wallet: ${publicKey}`);
    }
  }

  /**
   * Closes the database connection
   */
  close(): void {
    this.db.close();
    console.log('[DatabaseManager] Database connection closed');
  }
}



