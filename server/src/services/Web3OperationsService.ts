/**
 * Web3OperationsService
 * Handles all Solana blockchain operations for the game:
 * - Escrow account creation/management
 * - Player bet transfers
 * - Game settlement (rake + winner payout)
 * - Account closing and rent recovery
 */

import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction
} from '@solana/web3.js';
import bs58 from 'bs58';
import { DatabaseManager } from './DatabaseManager';
import { ServerConfig } from '../server/ServerConfig';

export interface TransferResult {
  success: boolean;
  reason?: string;
  signature?: string;
}

export interface EscrowAccount {
  publicKey: string;
  keypair: Keypair; // Stored in memory only during game
}

export interface SettlementResult {
  success: boolean;
  rakeSent: boolean;
  winningsSent: boolean;
  escrowClosed: boolean;
  reason?: string;
}

export class Web3OperationsService {
  private connection: Connection;
  private dbManager: DatabaseManager;
  private serverConfig: ServerConfig;

  // Minimum balance to keep accounts rent-exempt (~0.00089 SOL = 890880 lamports)
  private readonly RENT_EXEMPT_MINIMUM = 890880;
  
  // Typical transaction fee on Solana (~5,000 lamports per signature)
  private readonly TRANSACTION_FEE = 5000;

  constructor(dbManager: DatabaseManager, serverConfig: ServerConfig) {
    this.dbManager = dbManager;
    this.serverConfig = serverConfig;
    this.connection = new Connection(serverConfig.getSolanaRpcUrl(), 'confirmed');

    // Listen for network changes
    this.serverConfig.on('config:changed', (data: any) => {
      if (data.key === 'SOLANA_NETWORK') {
        this.connection = new Connection(this.serverConfig.getSolanaRpcUrl(), 'confirmed');
        console.log(`[Web3OperationsService] Switched to ${data.value} network`);
      }
    });

    this.initializeSystemWallets();
  }

  /**
   * Initialize operations and treasury wallets if they don't exist
   */
  private async initializeSystemWallets(): Promise<void> {
    try {
      // Check/create operations wallet
      let operationsWallet = this.dbManager.getOperationsWallet();
      if (!operationsWallet) {
        const keypair = Keypair.generate();
        operationsWallet = this.dbManager.createOrGetOperationsWallet(
          keypair.publicKey.toString(),
          JSON.stringify(Array.from(keypair.secretKey))
        );
        console.log('⚙️ [Web3Operations] Created new operations wallet:', operationsWallet.publicKey);
        console.log('⚠️  [Web3Operations] FUND THIS WALLET WITH SOL FOR OPERATIONS!');
      } else {
        console.log('✅ [Web3Operations] Operations wallet loaded:', operationsWallet.publicKey);
      }

      // Check/create treasury wallet
      let treasuryWallet = this.dbManager.getTreasuryWallet();
      if (!treasuryWallet) {
        const keypair = Keypair.generate();
        treasuryWallet = this.dbManager.createOrGetTreasuryWallet(
          keypair.publicKey.toString(),
          JSON.stringify(Array.from(keypair.secretKey))
        );
        console.log('🏦 [Web3Operations] Created new treasury wallet:', treasuryWallet.publicKey);
      } else {
        console.log('✅ [Web3Operations] Treasury wallet loaded:', treasuryWallet.publicKey);
      }
    } catch (error) {
      console.error('[Web3Operations] Failed to initialize system wallets:', error);
    }
  }

  /**
   * Check if Web3 operations are enabled
   */
  isEnabled(): boolean {
    return this.serverConfig.get('WEB3_OPERATIONS_ENABLED');
  }

  /**
   * Create a new escrow account for a game
   * Funded by operations wallet
   */
  async createEscrowAccount(): Promise<EscrowAccount | null> {
    try {
      const operationsWallet = this.dbManager.getOperationsWallet();
      if (!operationsWallet) {
        console.error('[Web3Operations] Operations wallet not found');
        return null;
      }

      // Generate new escrow keypair
      const escrowKeypair = Keypair.generate();

      // Reconstruct operations keypair from stored private key
      const operationsSecretKey = new Uint8Array(JSON.parse(operationsWallet.privateKey));
      const operationsKeypair = Keypair.fromSecretKey(operationsSecretKey);

      // Create transaction to create and fund escrow account
      const transaction = new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: operationsKeypair.publicKey,
          newAccountPubkey: escrowKeypair.publicKey,
          lamports: this.RENT_EXEMPT_MINIMUM,
          space: 0,
          programId: SystemProgram.programId
        })
      );

      // Send transaction
      const signature = await sendAndConfirmTransaction(
        this.connection,
        transaction,
        [operationsKeypair, escrowKeypair],
        { commitment: 'confirmed' }
      );

      console.log(`💰 [Web3Operations] Created escrow account: ${escrowKeypair.publicKey.toString()}`);
      console.log(`   Signature: ${signature}`);

      return {
        publicKey: escrowKeypair.publicKey.toString(),
        keypair: escrowKeypair
      };
    } catch (error: any) {
      console.error('[Web3Operations] Failed to create escrow account:', error);
      return null;
    }
  }

  /**
   * Transfer SOL from player's doleroWallet to escrow account
   * @param playerDoleroPublicKey - Player's dolero wallet public key
   * @param escrowPublicKey - Escrow account public key
   * @param amount - Amount in SOL
   */
  async transferToEscrow(
    playerDoleroPublicKey: string,
    escrowPublicKey: string,
    amount: number
  ): Promise<TransferResult> {
    try {
      // Get player's dolero wallet from database
      const doleroWallet = this.dbManager.getDoleroWalletByDoleroPublicKey(playerDoleroPublicKey);
      if (!doleroWallet) {
        return { success: false, reason: 'WALLET_NOT_FOUND' };
      }

      // Validate amount
      if (amount <= 0) {
        return { success: false, reason: 'INVALID_AMOUNT' };
      }

      // Reconstruct keypair from stored private key (Base58 encoded)
      const secretKey = bs58.decode(doleroWallet.doleroPrivateKey);
      const playerKeypair = Keypair.fromSecretKey(secretKey);

      // Check balance
      const balance = await this.connection.getBalance(playerKeypair.publicKey);
      const amountLamports = Math.floor(amount * LAMPORTS_PER_SOL);

      if (balance < amountLamports) {
        return {
          success: false,
          reason: 'INSUFFICIENT_FUNDS',
        };
      }

      // Create transfer transaction
      const transaction = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: playerKeypair.publicKey,
          toPubkey: new PublicKey(escrowPublicKey),
          lamports: amountLamports
        })
      );

      // Send transaction
      const signature = await sendAndConfirmTransaction(
        this.connection,
        transaction,
        [playerKeypair],
        { commitment: 'confirmed' }
      );

      console.log(`💸 [Web3Operations] Transfer ${amount} SOL from ${playerDoleroPublicKey.substring(0, 8)}... to escrow`);
      console.log(`   Signature: ${signature}`);

      return { success: true, signature };
    } catch (error: any) {
      console.error('[Web3Operations] Transfer failed:', error);

      // Parse error
      if (error.message?.includes('insufficient funds')) {
        return { success: false, reason: 'INSUFFICIENT_FUNDS' };
      }
      if (error.message?.includes('blockhash not found')) {
        return { success: false, reason: 'NETWORK_ERROR' };
      }

      return { success: false, reason: 'TRANSACTION_FAILED' };
    }
  }

  /**
   * Settle game escrow:
   * 1. Transfer rake to treasury
   * 2. Transfer remaining winnings to winner
   * 3. Close escrow and return rent to operations wallet
   * 
   * @param escrowKeypair - Escrow account keypair
   * @param winnerDoleroPublicKey - Winner's dolero wallet public key
   * @param rakePercentage - Rake percentage (e.g., 5 for 5%)
   */
  async settleGameEscrow(
    escrowKeypair: Keypair,
    winnerDoleroPublicKey: string,
    rakePercentage: number
  ): Promise<SettlementResult> {
    const result: SettlementResult = {
      success: false,
      rakeSent: false,
      winningsSent: false,
      escrowClosed: false
    };

    try {
      // Get escrow balance
      const escrowBalance = await this.connection.getBalance(escrowKeypair.publicKey);
      
      console.log(`🏆 [Web3Operations] Settling escrow: ${escrowKeypair.publicKey.toString()}`);
      console.log(`   Escrow balance: ${escrowBalance / LAMPORTS_PER_SOL} SOL (${escrowBalance} lamports)`);
      console.log(`   Rent-exempt minimum: ${this.RENT_EXEMPT_MINIMUM / LAMPORTS_PER_SOL} SOL (${this.RENT_EXEMPT_MINIMUM} lamports)`);
      console.log(`   Transaction fee: ${this.TRANSACTION_FEE / LAMPORTS_PER_SOL} SOL (${this.TRANSACTION_FEE} lamports)`);

      if (escrowBalance === 0) {
        return { ...result, reason: 'ESCROW_EMPTY' };
      }

      // Get treasury and operations wallets
      const treasuryWallet = this.dbManager.getTreasuryWallet();
      if (!treasuryWallet) {
        return { ...result, reason: 'TREASURY_NOT_FOUND' };
      }

      const operationsWallet = this.dbManager.getOperationsWallet();
      if (!operationsWallet) {
        return { ...result, reason: 'OPERATIONS_WALLET_NOT_FOUND' };
      }

      const treasuryPublicKey = new PublicKey(treasuryWallet.publicKey);
      const winnerPublicKey = new PublicKey(winnerDoleroPublicKey);
      const operationsPublicKey = new PublicKey(operationsWallet.publicKey);

      // Build settlement transaction
      const transaction = new Transaction();

      // ✅ Account for transaction fee that will be deducted from escrow
      // The pot should be: escrow balance - rent - transaction fee
      const minimumRequired = this.RENT_EXEMPT_MINIMUM + this.TRANSACTION_FEE;
      
      if (escrowBalance < minimumRequired) {
        console.log(`⚠️ [Web3Operations] Escrow balance (${escrowBalance}) below minimum required (${minimumRequired})`);
        console.log(`   Rent: ${this.RENT_EXEMPT_MINIMUM}, Transaction fee: ${this.TRANSACTION_FEE}`);
        console.log(`   Shortage: ${minimumRequired - escrowBalance} lamports`);
        console.log(`   Sending (balance - fee) to winner, returning remaining to operations`);
        
        // Calculate what's left after the transaction fee
        const availableAfterFee = escrowBalance - this.TRANSACTION_FEE;
        
        if (availableAfterFee <= 0) {
          console.error(`❌ Escrow balance too low to even cover transaction fee!`);
          return { ...result, reason: 'INSUFFICIENT_BALANCE' };
        }
        
        // Send everything available (after fee) to winner
        transaction.add(
          SystemProgram.transfer({
            fromPubkey: escrowKeypair.publicKey,
            toPubkey: winnerPublicKey,
            lamports: availableAfterFee
          })
        );

        const signature = await sendAndConfirmTransaction(
          this.connection,
          transaction,
          [escrowKeypair],
          { commitment: 'confirmed' }
        );

        console.log(`✅ [Web3Operations] Low-balance settlement complete! Signature: ${signature}`);
        console.log(`   Sent ${availableAfterFee / LAMPORTS_PER_SOL} SOL to winner`);

        result.success = true;
        result.rakeSent = false;  // No rake for tiny pots
        result.winningsSent = true;
        result.escrowClosed = true;

        return result;
      }

      // Normal settlement: Pot = escrow balance - rent - transaction fee
      // The rent will be returned to operations, and fee is deducted automatically by Solana
      const totalPot = escrowBalance - this.RENT_EXEMPT_MINIMUM - this.TRANSACTION_FEE;
      const rakeLamports = Math.floor(totalPot * (rakePercentage / 100));
      const winningsLamports = totalPot - rakeLamports;

      console.log(`   Pot (balance - rent - fee): ${totalPot / LAMPORTS_PER_SOL} SOL (${totalPot} lamports)`);
      console.log(`   Rake (${rakePercentage}%): ${rakeLamports / LAMPORTS_PER_SOL} SOL`);
      console.log(`   Winnings: ${winningsLamports / LAMPORTS_PER_SOL} SOL`);
      console.log(`   Rent to return: ${this.RENT_EXEMPT_MINIMUM / LAMPORTS_PER_SOL} SOL`);

      // 1. Transfer rake to treasury (if any)
      if (rakeLamports > 0) {
        transaction.add(
          SystemProgram.transfer({
            fromPubkey: escrowKeypair.publicKey,
            toPubkey: treasuryPublicKey,
            lamports: rakeLamports
          })
        );
      }

      // 2. Transfer winnings to winner
      if (winningsLamports > 0) {
        transaction.add(
          SystemProgram.transfer({
            fromPubkey: escrowKeypair.publicKey,
            toPubkey: winnerPublicKey,
            lamports: winningsLamports
          })
        );
      }

      // 3. Return rent-exempt amount to operations wallet (closes the escrow)
      // After this transfer, only the transaction fee will remain (which is automatically consumed)
      transaction.add(
        SystemProgram.transfer({
          fromPubkey: escrowKeypair.publicKey,
          toPubkey: operationsPublicKey,
          lamports: this.RENT_EXEMPT_MINIMUM
        })
      );

      // Verify transaction math
      const totalTransferred = rakeLamports + winningsLamports + this.RENT_EXEMPT_MINIMUM;
      const expectedRemaining = escrowBalance - totalTransferred; // Should be ~5000 (transaction fee)
      console.log(`   Total to transfer: ${totalTransferred} lamports`);
      console.log(`   Expected remaining for fee: ${expectedRemaining} lamports`);
      
      if (expectedRemaining < this.TRANSACTION_FEE - 1000 || expectedRemaining > this.TRANSACTION_FEE + 1000) {
        console.warn(`⚠️ [Web3Operations] Math may be off! Expected ~${this.TRANSACTION_FEE} lamports for fee, calculated ${expectedRemaining}`);
      }

      // Send transaction
      const signature = await sendAndConfirmTransaction(
        this.connection,
        transaction,
        [escrowKeypair],
        { commitment: 'confirmed' }
      );

      console.log(`✅ [Web3Operations] Settlement complete! Signature: ${signature}`);

      result.success = true;
      result.rakeSent = rakeLamports > 0;
      result.winningsSent = winningsLamports > 0;
      result.escrowClosed = true;

      return result;
    } catch (error: any) {
      console.error('[Web3Operations] Settlement failed:', error);
      result.reason = 'SETTLEMENT_FAILED';
      return result;
    }
  }

  /**
   * Get balance of an account
   */
  async getBalance(publicKey: string): Promise<number> {
    try {
      const balance = await this.connection.getBalance(new PublicKey(publicKey));
      return balance / LAMPORTS_PER_SOL;
    } catch (error) {
      console.error('[Web3Operations] Failed to get balance:', error);
      return 0;
    }
  }

  /**
   * Get operations wallet info with balance
   */
  async getOperationsWalletInfo(): Promise<{ publicKey: string; privateKey: string; balance: number } | null> {
    const wallet = this.dbManager.getOperationsWallet();
    if (!wallet) return null;

    const balance = await this.getBalance(wallet.publicKey);

    return {
      publicKey: wallet.publicKey,
      privateKey: wallet.privateKey,
      balance
    };
  }

  /**
   * Get treasury wallet info with balance
   */
  async getTreasuryWalletInfo(): Promise<{ publicKey: string; privateKey: string; balance: number } | null> {
    const wallet = this.dbManager.getTreasuryWallet();
    if (!wallet) return null;

    const balance = await this.getBalance(wallet.publicKey);

    return {
      publicKey: wallet.publicKey,
      privateKey: wallet.privateKey,
      balance
    };
  }

  /**
   * Withdraw SOL from a player's doleroWallet to any target address
   * This allows players to withdraw their funds from the game wallet
   * 
   * @param playerDoleroPublicKey - Player's dolero wallet public key (source)
   * @param targetAddress - Destination wallet address
   * @param amount - Amount in SOL to withdraw
   * @returns TransferResult with success status, signature, or error reason
   */
  async withdrawFromDoleroWallet(
    playerDoleroPublicKey: string,
    targetAddress: string,
    amount: number
  ): Promise<TransferResult> {
    try {
      // Validate inputs
      if (!playerDoleroPublicKey || !targetAddress) {
        return { success: false, reason: 'INVALID_PARAMETERS' };
      }

      if (amount <= 0) {
        return { success: false, reason: 'INVALID_AMOUNT' };
      }

      // Get player's dolero wallet from database
      const doleroWallet = this.dbManager.getDoleroWalletByDoleroPublicKey(playerDoleroPublicKey);
      if (!doleroWallet) {
        console.error(`[Web3Operations] Dolero wallet not found: ${playerDoleroPublicKey}`);
        return { success: false, reason: 'WALLET_NOT_FOUND' };
      }

      // Validate target address format
      let targetPublicKey: PublicKey;
      try {
        targetPublicKey = new PublicKey(targetAddress);
      } catch (error) {
        console.error(`[Web3Operations] Invalid target address: ${targetAddress}`);
        return { success: false, reason: 'INVALID_TARGET_ADDRESS' };
      }

      // Reconstruct keypair from stored private key (Base58 encoded)
      const secretKey = bs58.decode(doleroWallet.doleroPrivateKey);
      const playerKeypair = Keypair.fromSecretKey(secretKey);

      // Check current balance
      const balance = await this.connection.getBalance(playerKeypair.publicKey);
      const balanceSol = balance / LAMPORTS_PER_SOL;
      const amountLamports = Math.floor(amount * LAMPORTS_PER_SOL);

      console.log(`[Web3Operations] 💸 Withdrawal request:`);
      console.log(`   From: ${playerDoleroPublicKey}`);
      console.log(`   To: ${targetAddress}`);
      console.log(`   Amount: ${amount} SOL`);
      console.log(`   Current balance: ${balanceSol} SOL`);

      // Check if sufficient balance (need to keep some for transaction fee)
      const estimatedFee = 5000; // ~0.000005 SOL typical transaction fee
      const totalNeeded = amountLamports + estimatedFee;

      if (balance < totalNeeded) {
        console.error(`[Web3Operations] Insufficient funds. Need ${totalNeeded / LAMPORTS_PER_SOL} SOL, have ${balanceSol} SOL`);
        return {
          success: false,
          reason: 'INSUFFICIENT_FUNDS',
        };
      }

      // Create transfer transaction
      const transaction = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: playerKeypair.publicKey,
          toPubkey: targetPublicKey,
          lamports: amountLamports
        })
      );

      // Send transaction
      const signature = await sendAndConfirmTransaction(
        this.connection,
        transaction,
        [playerKeypair],
        { 
          commitment: 'confirmed',
          preflightCommitment: 'confirmed'
        }
      );

      console.log(`✅ [Web3Operations] Withdrawal successful!`);
      console.log(`   Amount: ${amount} SOL`);
      console.log(`   From: ${playerDoleroPublicKey.substring(0, 8)}...`);
      console.log(`   To: ${targetAddress.substring(0, 8)}...`);
      console.log(`   Signature: ${signature}`);

      return { 
        success: true, 
        signature 
      };

    } catch (error: any) {
      console.error('[Web3Operations] Withdrawal failed:', error);

      // Parse specific error types
      if (error.message?.includes('insufficient funds')) {
        return { success: false, reason: 'INSUFFICIENT_FUNDS' };
      }
      if (error.message?.includes('invalid public key')) {
        return { success: false, reason: 'INVALID_TARGET_ADDRESS' };
      }
      if (error.message?.includes('blockhash not found')) {
        return { success: false, reason: 'NETWORK_ERROR' };
      }
      if (error.message?.includes('timeout')) {
        return { success: false, reason: 'TRANSACTION_TIMEOUT' };
      }

      return { 
        success: false, 
        reason: 'TRANSACTION_FAILED' 
      };
    }
  }
}

