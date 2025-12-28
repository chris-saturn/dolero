/**
 * SeedShuffler
 * Generates cryptographically secure random seeds for deterministic deck shuffling
 */

import * as crypto from 'crypto';

export class SeedShuffler {
  private usedSeeds: Set<string>; // Track used seeds to avoid duplicates
  private seedLength: number;

  constructor(seedLength: number = 24) {
    this.usedSeeds = new Set();
    this.seedLength = seedLength;
  }

  /**
   * Generates a cryptographically secure random seed
   * @param length - Length of the seed (default: 24 characters)
   * @returns A random seed string
   */
  generateSeed(length: number = this.seedLength): string {
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = crypto.randomBytes(length);
    
    let seed = '';
    for (let i = 0; i < length; i++) {
      seed += charset[values[i] % charset.length];
    }

    // Ensure uniqueness (extremely unlikely to collide, but safety first)
    if (this.usedSeeds.has(seed)) {
      console.log(`[SeedShuffler] Seed collision detected, regenerating...`);
      return this.generateSeed(length);
    }

    this.usedSeeds.add(seed);
    console.log(`[SeedShuffler] Generated seed: ${seed}`);

    return seed;
  }

  /**
   * Generates a seed for a specific game
   * @param gameId - Game ID
   * @param roundNumber - Round number
   * @param purpose - Purpose of the seed (e.g., 'deck', 'relic')
   * @returns A seed string with metadata
   */
  generateGameSeed(gameId: string, roundNumber: number, purpose: string = 'deck'): {
    seed: string;
    gameId: string;
    roundNumber: number;
    purpose: string;
    timestamp: Date;
  } {
    const seed = this.generateSeed();
    
    return {
      seed,
      gameId,
      roundNumber,
      purpose,
      timestamp: new Date()
    };
  }

  /**
   * Verifies if a seed is valid (for security)
   * @param seed - Seed to verify
   * @returns True if seed is valid format
   */
  isValidSeed(seed: string): boolean {
    // Check length
    if (seed.length !== this.seedLength) {
      return false;
    }

    // Check only alphanumeric characters
    const validPattern = /^[A-Za-z0-9]+$/;
    return validPattern.test(seed);
  }

  /**
   * Clears old seeds from memory (optional cleanup)
   * @param maxSize - Maximum number of seeds to keep in memory
   */
  cleanupSeeds(maxSize: number = 10000): void {
    if (this.usedSeeds.size > maxSize) {
      // Keep only the most recent seeds (convert to array, slice, convert back)
      const seedsArray = Array.from(this.usedSeeds);
      const recentSeeds = seedsArray.slice(-maxSize);
      this.usedSeeds = new Set(recentSeeds);
      console.log(`[SeedShuffler] Cleaned up old seeds, kept ${recentSeeds.length} recent ones`);
    }
  }

  /**
   * Gets the number of seeds generated
   */
  getSeedCount(): number {
    return this.usedSeeds.size;
  }
}


