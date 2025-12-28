/**
 * PaymentService (Placeholder)
 * Tracks payment requirements without handling actual blockchain transactions
 * 
 * This will be replaced/extended by SolanaVerificatorService later
 */

import { v4 as uuidv4 } from 'uuid';
import { TableType } from '../types';
import { PaymentRequest, PaymentType, PaymentStatus, PaymentVerification } from '../types/payment';

export class PaymentService {
  private payments: Map<string, PaymentRequest>; // paymentId -> PaymentRequest
  private gamePayments: Map<string, string[]>; // gameId -> paymentIds[]

  constructor() {
    this.payments = new Map();
    this.gamePayments = new Map();
  }

  /**
   * Creates a seat fee payment request
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param amount - Seat fee amount
   * @param tableType - Table type (determines token type)
   * @returns Payment request
   */
  createSeatFeeRequest(
    gameId: string,
    playerPublicKey: string,
    amount: number,
    tableType: TableType
  ): PaymentRequest {
    const tokenType = 'SOL';

    const payment: PaymentRequest = {
      id: uuidv4(),
      gameId,
      type: PaymentType.SEAT_FEE,
      fromPublicKey: playerPublicKey,
      amount,
      tokenType,
      status: PaymentStatus.PENDING,
      createdAt: new Date(),
      metadata: { tableType }
    };

    this.payments.set(payment.id, payment);
    this.addGamePayment(gameId, payment.id);

    console.log(`[PaymentService] Seat fee request created: ${payment.id} - ${playerPublicKey} pays ${amount} ${tokenType}`);

    return payment;
  }

  /**
   * Creates a bet payment request
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param amount - Bet amount
   * @param tableType - Table type (determines token type)
   * @param metadata - Additional metadata (round number, action, etc.)
   * @returns Payment request
   */
  createBetRequest(
    gameId: string,
    playerPublicKey: string,
    amount: number,
    tableType: TableType,
    metadata?: any
  ): PaymentRequest {
    const tokenType = 'SOL';

    const payment: PaymentRequest = {
      id: uuidv4(),
      gameId,
      type: PaymentType.BET,
      fromPublicKey: playerPublicKey,
      amount,
      tokenType,
      status: PaymentStatus.PENDING,
      createdAt: new Date(),
      metadata
    };

    this.payments.set(payment.id, payment);
    this.addGamePayment(gameId, payment.id);

    console.log(`[PaymentService] Bet request created: ${payment.id} - ${playerPublicKey} bets ${amount} ${tokenType}`);

    return payment;
  }

  /**
   * Creates a payout request (winner receives pot)
   * @param gameId - Game ID
   * @param winnerPublicKey - Winner's public key
   * @param amount - Payout amount
   * @param tableType - Table type (determines token type)
   * @returns Payment request
   */
  createPayoutRequest(
    gameId: string,
    winnerPublicKey: string,
    amount: number,
    tableType: TableType
  ): PaymentRequest {
    const tokenType = 'SOL';

    const payment: PaymentRequest = {
      id: uuidv4(),
      gameId,
      type: PaymentType.PAYOUT,
      fromPublicKey: 'HOUSE', // Payout comes from house/escrow
      toPublicKey: winnerPublicKey,
      amount,
      tokenType,
      status: PaymentStatus.PENDING,
      createdAt: new Date()
    };

    this.payments.set(payment.id, payment);
    this.addGamePayment(gameId, payment.id);

    console.log(`[PaymentService] Payout request created: ${payment.id} - ${winnerPublicKey} receives ${amount} ${tokenType}`);

    return payment;
  }

  /**
   * Creates a rake collection request
   * @param gameId - Game ID
   * @param amount - Rake amount
   * @param tableType - Table type (determines token type)
   * @param houseAccount - House account public key
   * @returns Payment request
   */
  createRakeRequest(
    gameId: string,
    amount: number,
    tableType: TableType,
    houseAccount: string
  ): PaymentRequest {
    const tokenType = 'SOL';

    const payment: PaymentRequest = {
      id: uuidv4(),
      gameId,
      type: PaymentType.RAKE,
      fromPublicKey: 'HOUSE', // Rake comes from house/escrow
      toPublicKey: houseAccount,
      amount,
      tokenType,
      status: PaymentStatus.PENDING,
      createdAt: new Date()
    };

    this.payments.set(payment.id, payment);
    this.addGamePayment(gameId, payment.id);

    console.log(`[PaymentService] Rake request created: ${payment.id} - ${amount} ${tokenType} to ${houseAccount}`);

    return payment;
  }

  /**
   * Marks a payment as verified (placeholder for SolanaVerificatorService)
   * @param paymentId - Payment ID
   * @param signature - Transaction signature
   * @returns Updated payment request
   */
  verifyPayment(paymentId: string, signature: string): PaymentRequest | null {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      console.error(`[PaymentService] Payment not found: ${paymentId}`);
      return null;
    }

    payment.status = PaymentStatus.VERIFIED;
    payment.transactionSignature = signature;
    payment.verifiedAt = new Date();

    console.log(`[PaymentService] Payment verified: ${paymentId} - Signature: ${signature}`);

    return payment;
  }

  /**
   * Marks a payment as failed
   * @param paymentId - Payment ID
   * @param error - Error message
   * @returns Updated payment request
   */
  failPayment(paymentId: string, error: string): PaymentRequest | null {
    const payment = this.payments.get(paymentId);
    if (!payment) {
      console.error(`[PaymentService] Payment not found: ${paymentId}`);
      return null;
    }

    payment.status = PaymentStatus.FAILED;
    payment.metadata = { ...payment.metadata, error };

    console.error(`[PaymentService] Payment failed: ${paymentId} - Error: ${error}`);

    return payment;
  }

  /**
   * Gets a payment by ID
   * @param paymentId - Payment ID
   * @returns Payment request or undefined
   */
  getPayment(paymentId: string): PaymentRequest | undefined {
    return this.payments.get(paymentId);
  }

  /**
   * Gets all payments for a game
   * @param gameId - Game ID
   * @returns Array of payment requests
   */
  getGamePayments(gameId: string): PaymentRequest[] {
    const paymentIds = this.gamePayments.get(gameId) || [];
    return paymentIds.map(id => this.payments.get(id)).filter(p => p !== undefined) as PaymentRequest[];
  }

  /**
   * Gets pending payments for a game
   * @param gameId - Game ID
   * @returns Array of pending payment requests
   */
  getPendingPayments(gameId: string): PaymentRequest[] {
    return this.getGamePayments(gameId).filter(p => p.status === PaymentStatus.PENDING);
  }

  /**
   * Gets total amount paid by a player in a game
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @returns Total amount paid
   */
  getPlayerTotalPaid(gameId: string, playerPublicKey: string): number {
    const payments = this.getGamePayments(gameId);
    return payments
      .filter(p => p.fromPublicKey === playerPublicKey && p.status === PaymentStatus.VERIFIED)
      .reduce((sum, p) => sum + p.amount, 0);
  }

  /**
   * Checks if all required payments for a game are verified
   * @param gameId - Game ID
   * @returns True if all payments verified
   */
  areAllPaymentsVerified(gameId: string): boolean {
    const payments = this.getGamePayments(gameId);
    return payments.every(p => p.status === PaymentStatus.VERIFIED);
  }

  /**
   * Auto-verifies a payment (for testing/development)
   * This simulates instant payment verification
   * @param paymentId - Payment ID
   * @returns Updated payment request
   */
  autoVerify(paymentId: string): PaymentRequest | null {
    const mockSignature = `mock_sig_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    return this.verifyPayment(paymentId, mockSignature);
  }

  /**
   * Auto-verifies all pending payments for a game (for testing/development)
   * @param gameId - Game ID
   */
  autoVerifyAll(gameId: string): void {
    const pendingPayments = this.getPendingPayments(gameId);
    for (const payment of pendingPayments) {
      this.autoVerify(payment.id);
    }
    console.log(`[PaymentService] Auto-verified ${pendingPayments.length} payments for game ${gameId}`);
  }

  /**
   * Adds a payment to a game's payment list
   * @param gameId - Game ID
   * @param paymentId - Payment ID
   */
  private addGamePayment(gameId: string, paymentId: string): void {
    const payments = this.gamePayments.get(gameId) || [];
    payments.push(paymentId);
    this.gamePayments.set(gameId, payments);
  }

  /**
   * Gets payment summary for a game
   * @param gameId - Game ID
   * @returns Payment summary
   */
  getGamePaymentSummary(gameId: string): {
    total: number;
    verified: number;
    pending: number;
    failed: number;
    payments: PaymentRequest[];
  } {
    const payments = this.getGamePayments(gameId);
    
    return {
      total: payments.length,
      verified: payments.filter(p => p.status === PaymentStatus.VERIFIED).length,
      pending: payments.filter(p => p.status === PaymentStatus.PENDING).length,
      failed: payments.filter(p => p.status === PaymentStatus.FAILED).length,
      payments
    };
  }
}


