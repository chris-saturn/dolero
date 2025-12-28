/**
 * DoleroWalletCreationService
 * 
 * Manages doleroWallet creation and retrieval.
 * A doleroWallet is a server-managed Solana wallet created for each player
 * to enable seamless in-game transactions.
 */

import { Keypair, Connection, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import bs58 from 'bs58';
import { DoleroWallet } from '../types/doleroWallet';
import { DatabaseManager } from './DatabaseManager';
import { ServerConfig } from '../server/ServerConfig';

export class DoleroWalletCreationService {
  private databaseManager: DatabaseManager;
  private solanaConnection: Connection;
  private serverConfig: ServerConfig | null;

  constructor(databaseManager?: DatabaseManager, serverConfig?: ServerConfig) {
    this.databaseManager = databaseManager || new DatabaseManager();
    this.serverConfig = serverConfig || null;
    
    // Initialize Solana connection
    this.solanaConnection = this.createSolanaConnection();
    
    // Listen for network changes
    if (this.serverConfig) {
      this.serverConfig.on('config:changed', (change: any) => {
        if (change.key === 'SOLANA_NETWORK') {
          console.log(`[DoleroWalletCreationService] ⚠️ Network changed: ${change.oldValue} → ${change.value}`);
          this.solanaConnection = this.createSolanaConnection();
        }
      });
    }
    
    console.log('[DoleroWalletCreationService] Service initialized');
    console.log(`[DoleroWalletCreationService] Solana Network: ${this.getCurrentNetwork()}`);
    console.log(`[DoleroWalletCreationService] Solana RPC: ${this.getCurrentRpcUrl()}`);
  }

  /**
   * Creates a new Solana connection based on current network configuration
   */
  private createSolanaConnection(): Connection {
    const rpcUrl = this.getCurrentRpcUrl();
    return new Connection(rpcUrl, 'confirmed');
  }

  /**
   * Gets the current network from config or env
   */
  private getCurrentNetwork(): string {
    if (this.serverConfig) {
      return this.serverConfig.get('SOLANA_NETWORK');
    }
    return process.env.SOLANA_NETWORK || 'devnet';
  }

  /**
   * Gets the current RPC URL based on network
   */
  private getCurrentRpcUrl(): string {
    if (this.serverConfig) {
      return this.serverConfig.getSolanaRpcUrl();
    }
    
    // Fallback if no serverConfig
    const network = process.env.SOLANA_NETWORK || 'devnet';
    switch (network) {
      case 'mainnet':
        return process.env.SOLANA_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com';
      case 'testnet':
        return process.env.SOLANA_TESTNET_RPC_URL || 'https://api.testnet.solana.com';
      case 'devnet':
      default:
        return process.env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
    }
  }

  /**
   * Gets or creates a doleroWallet for a player
   * This is called automatically on player login
   * 
   * @param mainWalletPublicKey - Player's main wallet public key (login wallet)
   * @returns DoleroWallet (existing or newly created)
   */
  async getOrCreateDoleroWallet(mainWalletPublicKey: string): Promise<DoleroWallet> {
    // Check if doleroWallet already exists
    const existingWallet = this.databaseManager.getDoleroWalletByMainWallet(mainWalletPublicKey);

    if (existingWallet) {
      console.log(`[DoleroWalletCreationService] Found existing doleroWallet for: ${mainWalletPublicKey}`);
      return existingWallet;
    }

    // Create new doleroWallet
    console.log(`[DoleroWalletCreationService] Creating new doleroWallet for: ${mainWalletPublicKey}`);
    return this.createDoleroWallet(mainWalletPublicKey);
  }

  /**
   * Creates a new doleroWallet for a player
   * Generates a Solana keypair and stores it in the database
   * 
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns Newly created DoleroWallet
   */
  private createDoleroWallet(mainWalletPublicKey: string): DoleroWallet {
    // Generate new Solana keypair
    const keypair = Keypair.generate();

    // Extract public and private keys
    const doleroPublicKey = keypair.publicKey.toBase58();
    const doleroPrivateKey = bs58.encode(keypair.secretKey);

    console.log(`[DoleroWalletCreationService] Generated keypair:`);
    console.log(`  - Main Wallet: ${mainWalletPublicKey}`);
    console.log(`  - DoleroWallet Public Key: ${doleroPublicKey}`);
    console.log(`  - DoleroWallet Private Key: ${doleroPrivateKey.substring(0, 20)}...`);

    // Save to database
    const doleroWallet = this.databaseManager.createDoleroWallet({
      mainWalletPublicKey,
      doleroPublicKey,
      doleroPrivateKey
    });

    console.log(`[DoleroWalletCreationService] ✅ DoleroWallet created successfully!`);

    return doleroWallet;
  }

  /**
   * Gets a doleroWallet by main wallet public key
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns DoleroWallet or null if not found
   */
  getDoleroWallet(mainWalletPublicKey: string): DoleroWallet | null {
    return this.databaseManager.getDoleroWalletByMainWallet(mainWalletPublicKey);
  }

  /**
   * Gets a doleroWallet by dolero public key
   * @param doleroPublicKey - DoleroWallet public key
   * @returns DoleroWallet or null if not found
   */
  getDoleroWalletByDoleroPublicKey(doleroPublicKey: string): DoleroWallet | null {
    return this.databaseManager.getDoleroWalletByDoleroPublicKey(doleroPublicKey);
  }

  /**
   * Gets all doleroWallets (for admin/debugging)
   * @returns Array of all doleroWallets
   */
  getAllDoleroWallets(): DoleroWallet[] {
    return this.databaseManager.getAllDoleroWallets();
  }

  /**
   * Gets total count of doleroWallets
   * @returns Total count
   */
  getDoleroWalletCount(): number {
    return this.databaseManager.getDoleroWalletCount();
  }

  /**
   * Gets the on-chain balance of a doleroWallet
   * @param doleroPublicKey - DoleroWallet public key
   * @returns Balance in SOL and lamports
   */
  async getBalance(doleroPublicKey: string): Promise<{ balanceSol: number; balanceLamports: number }> {
    try {
      const publicKey = new PublicKey(doleroPublicKey);
      const balanceLamports = await this.solanaConnection.getBalance(publicKey);
      const balanceSol = balanceLamports / LAMPORTS_PER_SOL;

      console.log(`[DoleroWalletCreationService] Balance for ${doleroPublicKey}:`);
      console.log(`  - SOL: ${balanceSol}`);
      console.log(`  - Lamports: ${balanceLamports}`);

      return {
        balanceSol,
        balanceLamports
      };
    } catch (error) {
      console.error(`[DoleroWalletCreationService] Error getting balance:`, error);
      throw new Error(`Failed to get balance: ${error}`);
    }
  }

  /**
   * Gets the on-chain balance for a player's doleroWallet
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns Balance in SOL and lamports, or null if wallet not found
   */
  async getBalanceForPlayer(mainWalletPublicKey: string): Promise<{ balanceSol: number; balanceLamports: number } | null> {
    const doleroWallet = this.getDoleroWallet(mainWalletPublicKey);
    
    if (!doleroWallet) {
      console.error(`[DoleroWalletCreationService] No doleroWallet found for ${mainWalletPublicKey}`);
      return null;
    }

    return this.getBalance(doleroWallet.doleroPublicKey);
  }

  /**
   * Validates a Solana public key format
   * @param publicKey - Public key to validate
   * @returns True if valid, false otherwise
   */
  private isValidSolanaPublicKey(publicKey: string): boolean {
    try {
      // Base58 decoded length should be 32 bytes
      const decoded = bs58.decode(publicKey);
      return decoded.length === 32;
    } catch (error) {
      return false;
    }
  }

  /**
   * Gets database manager instance (for testing/admin)
   * @returns DatabaseManager instance
   */
  getDatabaseManager(): DatabaseManager {
    return this.databaseManager;
  }
}

