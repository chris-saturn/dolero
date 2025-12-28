/**
 * CardDeck utility
 * Handles deck creation, shuffling, and card management
 * Uses deterministic seeded shuffling for fair gameplay
 */

import { Card, CardSuit, CardRank } from '../types/game';
import * as crypto from 'crypto';

export class CardDeck {
  private cards: Card[];
  private permanentlyRemovedCards: Set<string>; // Cards played (removed from deck for rest of game)
  private currentDrawnCards: Set<string>; // Cards currently in players' hands
  private baseSeed: string; // 12-character base seed for the game
  private currentRound: number;

  constructor(baseSeed?: string) {
    this.cards = this.createDeck();
    this.permanentlyRemovedCards = new Set();
    this.currentDrawnCards = new Set();
    this.baseSeed = baseSeed || this.generateBaseSeed();
    this.currentRound = 0;
    
    console.log(`[CardDeck] Initialized with base seed: ${this.baseSeed}`);
  }

  /**
   * Generates a 12-character base seed for the game
   */
  private generateBaseSeed(): string {
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const values = crypto.randomBytes(12);
    
    let seed = '';
    for (let i = 0; i < 12; i++) {
      seed += charset[values[i] % charset.length];
    }
    
    return seed;
  }

  /**
   * Creates a standard 52-card deck
   */
  private createDeck(): Card[] {
    const deck: Card[] = [];
    const suits = Object.values(CardSuit);
    const ranks = Object.values(CardRank);

    for (const suit of suits) {
      for (const rank of ranks) {
        deck.push({
          suit,
          rank,
          id: `${suit}_${rank}`
        });
      }
    }

    return deck;
  }

  /**
   * Seeded random number generator (Mulberry32)
   * @param seed - String seed to generate from
   * @returns Random number generator function
   */
  private seededRandom(seed: string): () => number {
    // Convert seed string to number
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = ((hash << 5) - hash) + seed.charCodeAt(i);
      hash = hash & hash; // Convert to 32-bit integer
    }
    
    // Mulberry32 algorithm
    return function() {
      hash = hash + 0x6D2B79F5 | 0;
      let t = Math.imul(hash ^ hash >>> 15, 1 | hash);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /**
   * Shuffles the deck deterministically using a seed
   * Uses Fisher-Yates algorithm with seeded RNG
   * @param seed - Seed for deterministic shuffle
   */
  private shuffleWithSeed(seed: string): void {
    const rng = this.seededRandom(seed);
    
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
    
    console.log(`[CardDeck] Shuffled with seed: ${seed}`);
  }

  /**
   * Prepares the deck for a new round
   * @param roundNumber - Current round number (1-based)
   */
  prepareForRound(roundNumber: number): void {
    this.currentRound = roundNumber;
    
    // Generate round-specific seed: baseSeed+roundNumber
    const roundSeed = `${this.baseSeed}+${roundNumber}`;
    
    // Clear currently drawn cards (they go back to deck)
    this.currentDrawnCards.clear();
    
    // Shuffle with round seed
    this.shuffleWithSeed(roundSeed);
    
    console.log(`[CardDeck] Prepared for Round ${roundNumber} - Seed: ${roundSeed}, Available cards: ${this.getRemainingCount()}`);
  }

  /**
   * Deals a specified number of cards
   * @param count - Number of cards to deal
   * @returns Array of cards
   */
  deal(count: number): Card[] {
    const dealt: Card[] = [];
    
    for (let i = 0; i < count; i++) {
      const card = this.drawCard();
      if (card) {
        dealt.push(card);
      }
    }
    
    console.log(`[CardDeck] Dealt ${dealt.length} cards. Remaining: ${this.getRemainingCount()}`);
    return dealt;
  }

  /**
   * Draws a single card from the deck
   * @returns A card or null if deck is empty
   */
  private drawCard(): Card | null {
    for (const card of this.cards) {
      // Skip if card is permanently removed OR currently drawn
      if (this.permanentlyRemovedCards.has(card.id) || this.currentDrawnCards.has(card.id)) {
        continue;
      }
      
      // Mark as currently drawn
      this.currentDrawnCards.add(card.id);
      return card;
    }
    
    // Deck is empty - reshuffle with current round seed
    console.log(`[CardDeck] ⚠️ Deck exhausted! Reshuffling with round ${this.currentRound} seed...`);
    this.reshuffleForCurrentRound();
    
    // Try again after reshuffle
    for (const card of this.cards) {
      if (this.permanentlyRemovedCards.has(card.id) || this.currentDrawnCards.has(card.id)) {
        continue;
      }
      this.currentDrawnCards.add(card.id);
      return card;
    }
    
    return null; // Should never happen unless all 52 cards are permanently removed
  }

  /**
   * Reshuffles the deck with the current round seed
   * Used when deck runs out mid-round
   */
  private reshuffleForCurrentRound(): void {
    const roundSeed = `${this.baseSeed}+${this.currentRound}`;
    this.shuffleWithSeed(roundSeed);
  }

  /**
   * Permanently removes a card from the deck (card was played)
   * @param card - Card to remove permanently
   */
  permanentlyRemoveCard(card: Card): void {
    this.permanentlyRemovedCards.add(card.id);
    this.currentDrawnCards.delete(card.id); // Also remove from current drawn
    console.log(`[CardDeck] Permanently removed: ${card.id}. Permanently removed total: ${this.permanentlyRemovedCards.size}`);
  }

  /**
   * Returns cards to the deck (for swapping)
   * Cards go back into the available pool at the END of the deck
   * This ensures swapped cards aren't immediately redrawn
   * @param cards - Cards to return
   */
  returnCards(cards: Card[]): void {
    for (const card of cards) {
      // Only return if not permanently removed
      if (!this.permanentlyRemovedCards.has(card.id)) {
        this.currentDrawnCards.delete(card.id);
        
        // Move this card to the END of the deck array
        // This ensures it won't be immediately redrawn
        const cardIndex = this.cards.findIndex(c => c.id === card.id);
        if (cardIndex !== -1) {
          const [removedCard] = this.cards.splice(cardIndex, 1);
          this.cards.push(removedCard);
        }
        
        console.log(`[CardDeck] Returned to deck (moved to end): ${card.id}`);
      }
    }
  }

  /**
   * Gets the number of cards remaining in the deck
   * (Not permanently removed and not currently drawn)
   */
  getRemainingCount(): number {
    return this.cards.length - this.permanentlyRemovedCards.size - this.currentDrawnCards.size;
  }

  /**
   * Gets the base seed (for debugging/logging)
   */
  getBaseSeed(): string {
    return this.baseSeed;
  }

  /**
   * Gets the current round seed
   */
  getCurrentRoundSeed(): string {
    return `${this.baseSeed}+${this.currentRound}`;
  }

  /**
   * Gets the value of a card for scoring
   * @param card - Card to evaluate
   * @param currentTotal - Current hand total (for Ace evaluation)
   * @returns Numeric value of the card
   */
  static getCardValue(card: Card, currentTotal: number = 0): number {
    switch (card.rank) {
      case CardRank.ACE:
        // Ace is 11 if it doesn't bust, otherwise 1
        return (currentTotal + 11 <= 21) ? 11 : 1;
      case CardRank.JACK:
      case CardRank.QUEEN:
      case CardRank.KING:
        return 10;
      default:
        return parseInt(card.rank);
    }
  }

  /**
   * Calculates the best score for a hand of cards
   * @param cards - Array of cards
   * @returns Best possible score without busting (or bust score if unavoidable)
   */
  static calculateHandScore(cards: (Card | null)[]): number {
    const actualCards = cards.filter((c): c is Card => c !== null);
    
    if (actualCards.length === 0) return 0;

    let score = 0;
    let aces = 0;

    // Count aces and calculate base score
    for (const card of actualCards) {
      if (card.rank === CardRank.ACE) {
        aces++;
        score += 11; // Start with 11
      } else if ([CardRank.JACK, CardRank.QUEEN, CardRank.KING].includes(card.rank)) {
        score += 10;
      } else {
        score += parseInt(card.rank);
      }
    }

    // Adjust aces from 11 to 1 if busting
    while (score > 21 && aces > 0) {
      score -= 10; // Convert one ace from 11 to 1
      aces--;
    }

    return score;
  }
}


