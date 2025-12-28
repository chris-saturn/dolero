/**
 * Payment types and interfaces
 */

import { TableType } from './index';

export enum PaymentType {
  SEAT_FEE = 'SEAT_FEE',
  BET = 'BET',
  PAYOUT = 'PAYOUT',
  RAKE = 'RAKE'
}

export enum PaymentStatus {
  PENDING = 'PENDING',
  VERIFIED = 'VERIFIED',
  FAILED = 'FAILED'
}

export interface PaymentRequest {
  id: string;
  gameId: string;
  type: PaymentType;
  fromPublicKey: string;
  toPublicKey?: string; // For PAYOUT and RAKE (house account)
  amount: number;
  tokenType: 'SOL';
  status: PaymentStatus;
  transactionSignature?: string; // Solana transaction signature (when verified)
  createdAt: Date;
  verifiedAt?: Date;
  metadata?: any; // Additional info (round number, bet action, etc.)
}

export interface PaymentVerification {
  paymentId: string;
  signature: string;
  verified: boolean;
  blockTime?: number;
  error?: string;
}


