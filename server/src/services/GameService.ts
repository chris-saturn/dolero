/**
 * GameService
 * Handles all game logic, phases, and state management for DOLERO
 */

import { v4 as uuidv4 } from 'uuid';
import { Player, TableType } from '../types';
import {
  GameState,
  RoundState,
  PlayerGameState,
  GamePhase,
  RelicType,
  Card,
  CardRank,
  BettingAction,
  GameEvent,
  GameEventType,
  BettingMove,
  TABLE_CONFIGS,
  RELICS
} from '../types/game';
import { CardDeck } from '../utils/CardDeck';
import { PaymentService } from './PaymentService';
import { Web3OperationsService, EscrowAccount } from './Web3OperationsService';
import { DatabaseManager } from './DatabaseManager';
import { MatchmakingService } from './MatchmakingService';
import { Keypair } from '@solana/web3.js';

// Grace period added to server timers to compensate for network delays
// Clients receive the original timeLimit, but server waits longer before timing out
const GRACE_PERIOD_SECONDS = 3;

export class GameService {
  // 🎲 21-on-Draw Protection: Prevents players from getting instant 21 on initial deal or swap
  private DEALING_21_PROTECTION = true;
  
  // ❤️ Enforce Live Limit: Caps hearts at 3, preventing healing above maximum
  private ENFORCE_LIVE_LIMIT = true;
  
  private games: Map<string, GameState>; // gameId -> GameState
  private matchToGame: Map<string, string>; // matchId -> gameId
  private decks: Map<string, CardDeck>; // gameId -> CardDeck
  private timers: Map<string, NodeJS.Timeout>; // gameId -> Timer
  private escrows: Map<string, Keypair>; // gameId -> Escrow Keypair (in-memory only)
  private paymentService: PaymentService;
  private web3OperationsService?: Web3OperationsService;
  private dbManager?: DatabaseManager;
  private matchmakingService?: MatchmakingService;

  constructor(
    paymentService?: PaymentService, 
    web3OperationsService?: Web3OperationsService, 
    dbManager?: DatabaseManager,
    matchmakingService?: MatchmakingService
  ) {
    this.games = new Map();
    this.matchToGame = new Map();
    this.decks = new Map();
    this.timers = new Map();
    this.escrows = new Map();
    this.paymentService = paymentService || new PaymentService();
    this.web3OperationsService = web3OperationsService;
    this.dbManager = dbManager;
    this.matchmakingService = matchmakingService;
  }

  /**
   * Creates a new game from a match
   * @param matchId - Match ID from matchmaking
   * @param player1 - First player
   * @param player2 - Second player
   * @param tableType - Table type
   * @returns Game ID and initial game state
   */
  createGame(matchId: string, player1: Player, player2: Player, tableType: TableType): { gameId: string; gameState: GameState } {
    const gameId = uuidv4();
    const tableConfig = TABLE_CONFIGS[tableType];
    const initialPot = tableConfig.seatFee * 2;

    const gameState: GameState = {
      gameId,
      matchId,
      tableType,
      player1,
      player2,
      currentRound: null,
      gamePhase: GamePhase.WAITING_FOR_PLAYERS,
      createdAt: new Date(),
      startedAt: null,
      endedAt: null,
      winner: null,
      initialPot,
      escrowPublicKey: null // Will be set when game starts
    };

    this.games.set(gameId, gameState);
    this.matchToGame.set(matchId, gameId);
    this.decks.set(gameId, new CardDeck());

    console.log(`[GameService] Game created: ${gameId} for match ${matchId}`);
    console.log(`[GameService] Players: ${player1.publicKey} vs ${player2.publicKey}`);
    console.log(`[GameService] Table: ${tableType}, Initial pot: ${initialPot}`);

    return { gameId, gameState };
  }

  /**
   * Starts the game (both players ready)
   * @param gameId - Game ID
   * @returns Game events to broadcast
   */
  async startGame(gameId: string): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game) {
      throw new Error('Game not found');
    }

    if (game.gamePhase !== GamePhase.WAITING_FOR_PLAYERS) {
      throw new Error('Game already started');
    }

    game.startedAt = new Date();
    console.log(`[GameService] Starting game ${gameId}`);

    // Create escrow account if Web3 operations enabled
    if (this.web3OperationsService?.isEnabled()) {
      console.log(`[GameService] Creating escrow account for game ${gameId}...`);
      const escrowAccount = await this.web3OperationsService.createEscrowAccount();
      
      if (escrowAccount) {
        game.escrowPublicKey = escrowAccount.publicKey;
        this.escrows.set(gameId, escrowAccount.keypair);
        console.log(`[GameService] Escrow created: ${escrowAccount.publicKey}`);
      } else {
        console.error(`[GameService] Failed to create escrow account for game ${gameId}`);
        throw new Error('Failed to create escrow account');
      }
    } else {
      console.log(`[GameService] Web3 operations disabled - no escrow created`);
    }

    // Emit GAME_STARTED event first
    const events: GameEvent[] = [
      {
        type: GameEventType.GAME_STARTED,
        gameId,
        data: {
          player1: game.player1.publicKey,
          player2: game.player2.publicKey,
          tableType: game.tableType,
          startedAt: game.startedAt.toISOString(),
          escrowPublicKey: game.escrowPublicKey
        },
        timestamp: new Date()
      }
    ];

    // Then start first round (which emits PHASE_CHANGED)
    events.push(...this.startNewRound(gameId));

    return events;
  }

  /**
   * Starts a new round
   * @param gameId - Game ID
   * @returns Game events to broadcast
   */
  private startNewRound(gameId: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game) {
      throw new Error('Game not found');
    }

    const deck = this.decks.get(gameId)!;
    const roundNumber = game.currentRound ? game.currentRound.roundNumber + 1 : 1;
    
    // Prepare deck for this round (generates seed: baseSeed+roundNumber)
    deck.prepareForRound(roundNumber);
    
    // Initialize player states (preserve hearts and alreadyBettedInPot from previous round)
    const prevP1State = game.currentRound ? this.getPlayerState(gameId, game.player1.publicKey) : null;
    const prevP2State = game.currentRound ? this.getPlayerState(gameId, game.player2.publicKey) : null;
    
    const player1State: PlayerGameState = {
      player: game.player1,
      hearts: prevP1State ? prevP1State.hearts : 3,
      hand: [],
      tableCards: [null, null, null],
      selectedRelic: null,
      relicsOffered: [], // Will be set below
      swapsRemaining: 2,
      hasLockedCards: false,
      alreadyBettedInPot: prevP1State ? prevP1State.alreadyBettedInPot : TABLE_CONFIGS[game.tableType].seatFee,
      currentRoundBettingAction: null,
      isReady: false
    };

    const player2State: PlayerGameState = {
      player: game.player2,
      hearts: prevP2State ? prevP2State.hearts : 3,
      hand: [],
      tableCards: [null, null, null],
      selectedRelic: null,
      relicsOffered: [], // Will be set below
      swapsRemaining: 2,
      hasLockedCards: false,
      alreadyBettedInPot: prevP2State ? prevP2State.alreadyBettedInPot : TABLE_CONFIGS[game.tableType].seatFee,
      currentRoundBettingAction: null,
      isReady: false
    };

    // Shuffle all 6 relics randomly, then split: first 3 to P1, last 3 to P2
    const allRelics = [
      RelicType.HIGH_STAKES,
      RelicType.VAMPIRISM,
      RelicType.THE_CLOSER,
      RelicType.FAIR_GAME,
      RelicType.FAST_HAND,
      RelicType.THIRD_EYE
    ];
    
    // Fisher-Yates shuffle
    const shuffled = [...allRelics];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    
    // First 3 go to Player 1, last 3 go to Player 2
    const p1Relics: RelicType[] = shuffled.slice(0, 3);
    const p2Relics: RelicType[] = shuffled.slice(3, 6);
    
    player1State.relicsOffered = p1Relics;
    player2State.relicsOffered = p2Relics;

    // For backward compatibility, store P1's relics in round (though now each player has their own)
    const relicsOffered = p1Relics;

    const round: RoundState = {
      roundNumber,
      phase: GamePhase.RELIC_SELECTION,
      player1State,
      player2State,
      pot: prevP1State && prevP2State 
        ? game.currentRound!.pot // Preserve pot from previous round
        : game.initialPot, // First round: seat fees
      currentRaiseAmount: 0,
      lastRaiser: null,
      relicsOffered,
      phaseStartTime: new Date(),
      phaseTimeLimit: 60, // 60 seconds for relic selection
      winner: null,
      player1ReadyForNext: false,
      player2ReadyForNext: false,
      firstJokerResult: null // 🎭 JokerLogic: Track first joker to give opposite to second
    };

    game.currentRound = round;
    this.setPhase(gameId, GamePhase.RELIC_SELECTION);

    console.log(`[GameService] Round ${roundNumber} started - Phase: RELIC_SELECTION`);
    console.log(`[GameService] Player 1 relics: ${p1Relics.join(', ')}`);
    console.log(`[GameService] Player 2 relics: ${p2Relics.join(', ')}`);
    console.log(`[GameService] Initial pot for round ${roundNumber}: ${round.pot} SOL`);

    // Start phase timer
    this.startPhaseTimer(gameId);

    const events: GameEvent[] = [
      {
        type: GameEventType.PHASE_CHANGED,
        gameId,
        data: {
          phase: GamePhase.RELIC_SELECTION,
          roundNumber,
          relicsOffered
        },
        timestamp: new Date()
      },
      {
        type: GameEventType.POT_CHANGED,
        gameId,
        data: {
          pot: round.pot,  // ✅ Use 'pot' field name for consistency
          amountAdded: 0, // No increase, just setting initial value
          playerRole: null,
          action: 'ROUND_START'
        },
        timestamp: new Date()
      }
    ];

    return events;
  }

  /**
   * Handles relic selection by a player
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param relicType - Selected relic
   * @returns Game events to broadcast
   */
  selectRelic(gameId: string, playerPublicKey: string, relicType: RelicType): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.currentRound.phase !== GamePhase.RELIC_SELECTION) {
      throw new Error('Not in relic selection phase');
    }

    const playerState = this.getPlayerState(gameId, playerPublicKey);
    
    if (playerState.selectedRelic !== null) {
      throw new Error('Relic already selected');
    }

    // Validate relic selection - use player's own offered relics
    const validRelics = [...playerState.relicsOffered, RelicType.JOKER, RelicType.SKIP];
    if (!validRelics.includes(relicType)) {
      throw new Error('Invalid relic selection');
    }

    // 🎭 Handle JOKER - JokerLogic: If one player gets good, the other gets bad
    let actualRelic = relicType;
    let jokerResult: 'good' | 'bad' | null = null;
    
    if (relicType === RelicType.JOKER) {
      const round = game.currentRound;
      
      // Check if this is the first joker or second joker in this round
      if (round.firstJokerResult === null) {
        // First joker - random 50/50
        const isGood = Math.random() < 0.5;
        jokerResult = isGood ? 'good' : 'bad';
        round.firstJokerResult = isGood ? 'GOOD' : 'BAD'; // Store for second joker
        
        console.log(`[GameService] 🎭 JokerLogic: FIRST JOKER selected by ${playerPublicKey} - Result: ${jokerResult}`);
      } else {
        // Second joker - get opposite of first joker
        jokerResult = round.firstJokerResult === 'GOOD' ? 'bad' : 'good';
        
        console.log(`[GameService] 🎭 JokerLogic: SECOND JOKER selected by ${playerPublicKey} - Result: ${jokerResult} (opposite of first: ${round.firstJokerResult})`);
      }
      
      // Apply joker effects
      if (jokerResult === 'good') {
        playerState.swapsRemaining += 1;
        console.log(`[GameService]   ✅ Good Joker: +1 swap (total: ${playerState.swapsRemaining})`);
      } else {
        playerState.swapsRemaining = Math.max(0, playerState.swapsRemaining - 1);
        console.log(`[GameService]   ❌ Bad Joker: -1 swap (total: ${playerState.swapsRemaining})`);
      }
    }

    playerState.selectedRelic = actualRelic;
    playerState.isReady = true;

    // Determine player role
    const playerRole = game.player1.publicKey === playerPublicKey ? 'PLAYER_1' : 'PLAYER_2';

    const events: GameEvent[] = [
      {
        type: GameEventType.RELIC_SELECTED,
        gameId,
        data: {
          playerRole,
          relicType: actualRelic,
          jokerResult
        },
        timestamp: new Date()
      }
    ];

    // Check if both players have selected relics
    if (game.currentRound.player1State.isReady && game.currentRound.player2State.isReady) {
      console.log(`[GameService] ✅ Both players selected relics! Waiting for clients to be ready...`);
      
      // Clear the phase timer - no need to wait for timeout
      this.clearPhaseTimer(gameId);
      
      // Ready flags will be auto-reset when transitioning to CARD_PLAYING phase
      
      // Don't transition yet - wait for both clients to send CLIENT_READY
      console.log(`[GameService] Waiting for both clients to send CLIENT_READY before dealing cards...`);
    }

    return events;
  }

  /**
   * Transitions to card playing phase
   * @param gameId - Game ID
   * @returns Game events
   */
  private transitionToCardPlaying(gameId: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    
    // Apply relic effects
    this.applyRelicEffects(gameId);

    // Deal 3 cards to each player
    const deck = this.decks.get(gameId)!;
    round.player1State.hand = this.protect21OnDraw(deck.deal(3), deck, 'Player 1');
    round.player2State.hand = this.protect21OnDraw(deck.deal(3), deck, 'Player 2');

    // Reset ready states
    round.player1State.isReady = false;
    round.player2State.isReady = false;

    // Determine time limit based on relics
    let timeLimit = 30; // Base time
    if (round.player1State.selectedRelic === RelicType.FAST_HAND) {
      // Fast Hand only affects the player who selected it - set to 10 seconds
      // For now, if either player has it, use the reduced time
      // TODO: Implement per-player timers
      timeLimit = 10;
    }
    if (round.player2State.selectedRelic === RelicType.FAST_HAND) {
      timeLimit = 10;
    }

    this.setPhase(gameId, GamePhase.CARD_PLAYING);
    round.phaseStartTime = new Date();
    round.phaseTimeLimit = timeLimit;

    // Start phase timer
    this.startPhaseTimer(gameId);

    console.log(`[GameService] Transitioned to CARD_PLAYING - Time limit: ${timeLimit}s`);
    console.log(`[GameService] Player 1 hand: ${round.player1State.hand.map(c => c.id).join(', ')}, Swaps: ${round.player1State.swapsRemaining}`);
    console.log(`[GameService] Player 2 hand: ${round.player2State.hand.map(c => c.id).join(', ')}, Swaps: ${round.player2State.swapsRemaining}`);

    return [
      {
        type: GameEventType.PHASE_CHANGED,
        gameId,
        data: {
          phase: GamePhase.CARD_PLAYING,
          timeLimit
        },
        timestamp: new Date()
      },
      // Player-specific CARDS_DEALT events (will be split by WebSocketServer)
      {
        type: GameEventType.CARDS_DEALT,
        gameId,
        data: {
          player1Hand: round.player1State.hand,
          player2Hand: round.player2State.hand,
          player1SwapsRemaining: round.player1State.swapsRemaining,
          player2SwapsRemaining: round.player2State.swapsRemaining,
          player1SelectedRelic: round.player1State.selectedRelic,
          player2SelectedRelic: round.player2State.selectedRelic
        },
        timestamp: new Date()
      }
    ];
  }

  /**
   * Applies relic effects at the start of card playing phase
   * @param gameId - Game ID
   */
  private applyRelicEffects(gameId: string): void {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return;

    const round = game.currentRound;
    const p1Relic = round.player1State.selectedRelic;
    const p2Relic = round.player2State.selectedRelic;

    // Fair Game negates all relics
    if (p1Relic === RelicType.FAIR_GAME || p2Relic === RelicType.FAIR_GAME) {
      console.log(`[GameService] FAIR_GAME active - negating all relics`);
      round.player1State.selectedRelic = null;
      round.player2State.selectedRelic = null;
      round.player1State.swapsRemaining = 2;
      round.player2State.swapsRemaining = 2;
      return;
    }

    // Apply Fast Hand (+1 swap, total of 3)
    if (p1Relic === RelicType.FAST_HAND) {
      round.player1State.swapsRemaining += 1;
      console.log(`[GameService] Player 1 has FAST_HAND - +1 swap (total: 3)`);
    }
    if (p2Relic === RelicType.FAST_HAND) {
      round.player2State.swapsRemaining += 1;
      console.log(`[GameService] Player 2 has FAST_HAND - +1 swap (total: 3)`);
    }

    // Apply Third Eye (-1 swap, total of 1)
    if (p1Relic === RelicType.THIRD_EYE) {
      round.player1State.swapsRemaining -= 1;
      console.log(`[GameService] Player 1 has THIRD_EYE - -1 swap (total: 1)`);
    }
    if (p2Relic === RelicType.THIRD_EYE) {
      round.player2State.swapsRemaining -= 1;
      console.log(`[GameService] Player 2 has THIRD_EYE - -1 swap (total: 1)`);
    }
  }

  /**
   * Protects against instant 21 on draw/swap
   * Checks ALL possible combinations (2-card and 3-card) to prevent easy 21
   * If any combination equals exactly 21, returns the lowest card and draws a new one
   * Repeats up to MAX_RETRIES times, then gives up
   * @param hand - Current 3-card hand
   * @param deck - Card deck to swap with
   * @param playerRole - For logging purposes
   * @returns Protected hand (no combination will be 21, unless MAX_RETRIES exhausted)
   */
  private protect21OnDraw(hand: Card[], deck: CardDeck, playerRole: string): Card[] {
    if (!this.DEALING_21_PROTECTION) {
      return hand;
    }

    const MAX_RETRIES = 10;
    let currentHand = [...hand];
    let attempts = 0;

    while (attempts < MAX_RETRIES) {
      // Check if ANY combination of cards equals 21
      const has21Combo = this.hasAny21Combination(currentHand);
      
      if (!has21Combo) {
        // Hand is safe - no combination equals 21
        if (attempts > 0) {
          console.log(`[GameService] ✅ ${playerRole} hand protected after ${attempts} attempt(s). No 21 combinations.`);
        }
        return currentHand;
      }

      // Found a 21 combination - need to swap lowest card
      attempts++;
      console.log(`[GameService] ⚠️ ${playerRole} has a 21 combination! Attempt ${attempts}/${MAX_RETRIES} to fix...`);

      // Find the lowest value card
      let lowestCard = currentHand[0];
      let lowestValue = this.getCardBaseValue(lowestCard);

      for (const card of currentHand) {
        const cardValue = this.getCardBaseValue(card);
        if (cardValue < lowestValue) {
          lowestValue = cardValue;
          lowestCard = card;
        }
      }

      console.log(`[GameService]   Returning lowest card: ${lowestCard.rank} of ${lowestCard.suit} (value: ${lowestValue})`);

      // Return the lowest card to deck
      const cardIndex = currentHand.findIndex(c => c.id === lowestCard.id);
      const [removedCard] = currentHand.splice(cardIndex, 1);
      deck.returnCards([removedCard]);

      // Draw a new card
      const newCard = deck.deal(1)[0];
      if (!newCard) {
        console.error(`[GameService] ❌ Failed to draw replacement card! Deck exhausted.`);
        return currentHand;
      }

      currentHand.push(newCard);
      console.log(`[GameService]   Drew replacement: ${newCard.rank} of ${newCard.suit}`);
    }

    // Exhausted retries - give up
    console.log(`[GameService] ⚠️ ${playerRole} still has 21 combination after ${MAX_RETRIES} attempts. Giving up.`);
    return currentHand;
  }

  /**
   * Checks if any combination of cards in the hand equals exactly 21
   * Checks all 2-card and 3-card combinations
   * @param hand - Card hand to check
   * @returns True if any combination equals 21
   */
  private hasAny21Combination(hand: Card[]): boolean {
    if (hand.length < 2) return false;

    // Check all 2-card combinations
    for (let i = 0; i < hand.length; i++) {
      for (let j = i + 1; j < hand.length; j++) {
        const combo = [hand[i], hand[j]];
        const score = CardDeck.calculateHandScore(combo);
        if (score === 21) {
          console.log(`[GameService]   Found 21 combo: ${hand[i].rank} + ${hand[j].rank} = 21`);
          return true;
        }
      }
    }

    // Check 3-card combination (full hand)
    const fullScore = CardDeck.calculateHandScore(hand);
    if (fullScore === 21) {
      console.log(`[GameService]   Found 21 combo: Full hand = 21`);
      return true;
    }

    return false;
  }

  /**
   * Gets the base value of a card (for finding lowest card)
   * Aces = 1, Face cards = 10, others = numeric value
   * @param card - Card to evaluate
   * @returns Base numeric value
   */
  private getCardBaseValue(card: Card): number {
    switch (card.rank) {
      case CardRank.ACE:
        return 1;
      case CardRank.JACK:
      case CardRank.QUEEN:
      case CardRank.KING:
        return 10;
      default:
        return parseInt(card.rank);
    }
  }

  /**
   * Plays a card to the table (position will be set on lock)
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param cardId - Card ID from hand
   * @returns Game events
   */
  playCard(gameId: string, playerPublicKey: string, cardId: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.currentRound.phase !== GamePhase.CARD_PLAYING) {
      throw new Error('Not in card playing phase');
    }

    const playerState = this.getPlayerState(gameId, playerPublicKey);

    // Find card in hand
    const cardIndex = playerState.hand.findIndex(c => c.id === cardId);
    if (cardIndex === -1) {
      throw new Error('Card not in hand');
    }

    const card = playerState.hand[cardIndex];
    
    // Add card to played cards pool (not setting position yet)
    // Position will be determined when cards are locked
    if (!playerState.playedCardsPool) {
      playerState.playedCardsPool = [];
    }
    
    playerState.playedCardsPool.push(card);
    playerState.hand.splice(cardIndex, 1);

    console.log(`[GameService] ${playerPublicKey} played ${card.rank} of ${card.suit} (${playerState.playedCardsPool.length} cards in pool)`);

    return [
      {
        type: GameEventType.CARD_PLAYED,
        gameId,
        data: {
          playerPublicKey,
          cardId,
          cardsInHand: playerState.hand.length
        },
        timestamp: new Date()
      }
    ];
  }

  /**
   * Swaps cards from hand
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param cardIds - IDs of cards to swap
   * @returns Game events
   */
  swapCards(gameId: string, playerPublicKey: string, cardIds: string[]): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.currentRound.phase !== GamePhase.CARD_PLAYING) {
      throw new Error('Not in card playing phase');
    }

    const playerState = this.getPlayerState(gameId, playerPublicKey);
    const opponentState = this.getOpponentState(gameId, playerPublicKey);

    if (playerState.swapsRemaining <= 0) {
      throw new Error('No swaps remaining');
    }

    // Swap ALL cards in hand (ignore cardIds parameter)
    const cardsToSwap: Card[] = [...playerState.hand];
    const handSize = cardsToSwap.length;
    
    // Clear the hand
    playerState.hand = [];

    // Return all cards to deck and draw new ones
    const deck = this.decks.get(gameId)!;
    deck.returnCards(cardsToSwap);
    const newCards = deck.deal(handSize);
    
    // Apply 21-protection to swapped cards
    const playerRole = game.player1.publicKey === playerPublicKey ? 'Player 1' : 'Player 2';
    const protectedCards = this.protect21OnDraw(newCards, deck, playerRole);
    playerState.hand.push(...protectedCards);

    playerState.swapsRemaining -= 1;

    // Handle Third Eye relic (first swap only)
    const isFirstSwap = !playerState.lastSwapRevealed;
    const hasThirdEye = playerState.selectedRelic === RelicType.THIRD_EYE ||
                        opponentState.selectedRelic === RelicType.THIRD_EYE;

    if (isFirstSwap && hasThirdEye) {
      playerState.lastSwapRevealed = newCards;
      console.log(`[GameService] Third Eye active - first swap revealed for ${playerPublicKey}`);
    }

    console.log(`[GameService] ${playerPublicKey} swapped ALL ${handSize} cards. Swaps remaining: ${playerState.swapsRemaining}`);

    // Prepare player-specific data (similar to CARDS_DEALT)
    const events: GameEvent[] = [
      {
        type: GameEventType.CARDS_SWAPPED,
        gameId,
        data: {
          playerPublicKey,
          swappedCount: handSize,
          // Include both players' data for WebSocketServer to split
          player1Hand: game.currentRound.player1State.hand,
          player1SwapsRemaining: game.currentRound.player1State.swapsRemaining,
          player2Hand: game.currentRound.player2State.hand,
          player2SwapsRemaining: game.currentRound.player2State.swapsRemaining,
          revealedCards: isFirstSwap && hasThirdEye ? newCards : undefined
        },
        timestamp: new Date()
      }
    ];

    return events;
  }

  /**
   * Locks cards (player is done playing) with final reveal order
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param cardOrder - Final reveal order of card IDs
   * @returns Game events
   */
  lockCards(gameId: string, playerPublicKey: string, cardOrder: string[]): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.currentRound.phase !== GamePhase.CARD_PLAYING) {
      throw new Error('Not in card playing phase');
    }

    const playerState = this.getPlayerState(gameId, playerPublicKey);
    const round = game.currentRound;

    // Validate cardOrder - must always be exactly 3 positions
    if (!cardOrder || cardOrder.length !== 3) {
      throw new Error('Must provide exactly 3 positions (use "BLANK" for empty slots)');
    }

    // Get played cards pool
    const playedPool = playerState.playedCardsPool || [];
    
    // Validate that all non-blank cards in cardOrder are in the played pool
    for (const cardId of cardOrder) {
      if (cardId !== 'BLANK') {
        const card = playedPool.find(c => c.id === cardId);
        if (!card) {
          throw new Error(`Card ${cardId} was not played`);
        }
      }
    }

    // Place cards in table positions according to cardOrder
    playerState.tableCards = [null, null, null];
    for (let i = 0; i < cardOrder.length; i++) {
      if (cardOrder[i] === 'BLANK') {
        playerState.tableCards[i] = null; // Empty slot
      } else {
        const card = playedPool.find(c => c.id === cardOrder[i])!;
        playerState.tableCards[i] = card;
      }
    }

    playerState.hasLockedCards = true;
    playerState.isReady = true;

    // Permanently remove played cards from the deck (they won't be dealt again)
    const deck = this.decks.get(gameId)!;
    const playedCards = playerState.tableCards.filter((c): c is Card => c !== null);
    for (const card of playedCards) {
      deck.permanentlyRemoveCard(card);
    }

    // Also permanently remove remaining cards in hand (they were not played but can't be used)
    for (const card of playerState.hand) {
      deck.permanentlyRemoveCard(card);
    }

    console.log(`[GameService] ${playerPublicKey} locked cards in order: [${cardOrder.join(', ')}]`);
    console.log(`[GameService] ${playedCards.length} played, ${playerState.hand.length} discarded`);

    // Determine player role
    const playerRole = game.player1.publicKey === playerPublicKey ? 'PLAYER_1' : 'PLAYER_2';

    const events: GameEvent[] = [
      {
        type: GameEventType.CARDS_LOCKED,
        gameId,
        data: {
          playerRole
        },
        timestamp: new Date()
      }
    ];

    // Check if both players have locked
    if (round.player1State.hasLockedCards && round.player2State.hasLockedCards) {
      console.log(`[GameService] ✅ Both players locked cards! Waiting for clients to be ready...`);
      
      // Clear the phase timer - no need to wait for timeout
      this.clearPhaseTimer(gameId);
      
      // Ready flags already reset above
      
      // Don't transition yet - wait for both clients to send CLIENT_READY
      console.log(`[GameService] Waiting for both clients to send CLIENT_READY before starting BETTING phase...`);
    }

    return events;
  }

  /**
   * Transitions to betting phase
   * @param gameId - Game ID
   * @returns Game events
   */
  private transitionToBetting(gameId: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    this.setPhase(gameId, GamePhase.BETTING);
    round.phaseStartTime = new Date();
    round.phaseTimeLimit = 60; // 60 seconds for betting

    // Reveal cards 1 and 2 for both players (positions 0 and 1, 0-indexed)
    // Card 3 (position 2) stays hidden until resolution
    // Replace null cards with BLANK placeholder
    const createBlankCard = (): Card => ({
      suit: 'BLANK' as any,
      rank: 'BLANK' as any,
      id: 'BLANK'
    });
    
    const p1Revealed = [
      round.player1State.tableCards[0] || createBlankCard(), // Card 1
      round.player1State.tableCards[1] || createBlankCard()  // Card 2
    ];
    const p2Revealed = [
      round.player2State.tableCards[0] || createBlankCard(), // Card 1
      round.player2State.tableCards[1] || createBlankCard()  // Card 2
    ];

    // Reset betting actions for this round
    round.player1State.currentRoundBettingAction = null;
    round.player2State.currentRoundBettingAction = null;
    round.player1State.isReady = false;
    round.player2State.isReady = false;
    round.currentRaiseAmount = 0;
    round.lastRaiser = null;

    // Start phase timer
    this.startPhaseTimer(gameId);

    console.log(`[GameService] Transitioned to BETTING - Both players can act simultaneously`);
    console.log(`[GameService] P1 alreadyBettedInPot: ${round.player1State.alreadyBettedInPot}, P2: ${round.player2State.alreadyBettedInPot}`);

    const tableConfig = TABLE_CONFIGS[game.tableType];
    
    return [
      {
        type: GameEventType.PHASE_CHANGED,
        gameId,
        data: {
          phase: GamePhase.BETTING,
          timeLimit: 60,
          pot: round.pot,
          player1AlreadyBetted: round.player1State.alreadyBettedInPot,
          player2AlreadyBetted: round.player2State.alreadyBettedInPot,
          maxBet: tableConfig.maxBet,
          seatFee: tableConfig.seatFee
        },
        timestamp: new Date()
      },
      {
        type: GameEventType.CARDS_REVEALED_PARTIAL,
        gameId,
        data: {
          player1Cards: p1Revealed,
          player2Cards: p2Revealed
        },
        timestamp: new Date()
      }
    ];
  }

  /**
   * Handles betting action (async - no turns, first to act sets the pace)
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @param action - Betting action
   * @param amount - Raise amount (for RAISE action)
   * @returns Game events
   */
  async bettingAction(gameId: string, playerPublicKey: string, action: BettingAction, amount?: number): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.currentRound.phase !== GamePhase.BETTING) {
      throw new Error('Not in betting phase');
    }

    const round = game.currentRound;
    const playerState = this.getPlayerState(gameId, playerPublicKey);
    const opponentState = this.getOpponentState(gameId, playerPublicKey);
    const tableConfig = TABLE_CONFIGS[game.tableType];
    const playerRole = game.player1.publicKey === playerPublicKey ? 'PLAYER_1' : 'PLAYER_2';

    // Check if player already made a choice this round (prevent double actions)
    if (playerState.currentRoundBettingAction !== null) {
      throw new Error('You have already made a betting decision this round');
    }

    const events: GameEvent[] = [];

    switch (action) {
      case BettingAction.REVEAL:
        playerState.currentRoundBettingAction = BettingAction.REVEAL;
        console.log(`[GameService] ${playerRole} chose REVEAL`);

        // Check opponent's action
        if (opponentState.currentRoundBettingAction === null) {
          // Opponent hasn't decided yet - just notify and wait
          console.log(`[GameService] ${playerRole} waiting for opponent...`);
        } else if (opponentState.currentRoundBettingAction === BettingAction.REVEAL) {
          // Both chose REVEAL - go to resolution
          console.log(`[GameService] Both chose REVEAL - proceeding to resolution`);
          playerState.isReady = true;
          opponentState.isReady = true;
          events.push(...await this.transitionToResolution(gameId));
        } else if (opponentState.currentRoundBettingAction === BettingAction.RAISE) {
          // Opponent raised - this REVEAL is now invalidated, they must respond
          console.log(`[GameService] ${playerRole} chose REVEAL but opponent raised - must respond to raise`);
          playerState.currentRoundBettingAction = null; // Reset so they can choose again
        }
        break;

      case BettingAction.RAISE:
        // Validate raise amount
        if (!amount || amount <= playerState.alreadyBettedInPot) {
          throw new Error(`Raise must be greater than your current bet (${playerState.alreadyBettedInPot} SOL)`);
        }
        // ✅ Allow raising TO max bet (all-in), just not OVER it
        if (amount > tableConfig.maxBet + 0.0001) { // Small epsilon for floating point precision
          throw new Error(`Raise cannot exceed max bet of ${tableConfig.maxBet} SOL`);
        }
        if (playerState.alreadyBettedInPot >= tableConfig.maxBet) {
          throw new Error('You have already reached max bet - can only REVEAL');
        }

        const raiseAmount = amount - playerState.alreadyBettedInPot;
        
        // 💰 WEB3 OPERATION: Transfer raise amount from player to escrow
        if (this.web3OperationsService?.isEnabled()) {
          if (!game.escrowPublicKey) {
            throw new Error('Escrow account not found for this game');
          }

          // Get player's dolero wallet from their main wallet
          const doleroWallet = await this.getDoleroWalletForPlayer(playerPublicKey);
          
          const transferResult = await this.web3OperationsService.transferToEscrow(
            doleroWallet,
            game.escrowPublicKey,
            raiseAmount
          );

          if (!transferResult.success) {
            console.error(`[GameService] Transfer failed for ${playerRole}: ${transferResult.reason}`);
            throw new Error(`Transfer failed: ${transferResult.reason}`);
          }

          console.log(`[GameService] ✅ Transferred ${raiseAmount} SOL to escrow. Signature: ${transferResult.signature}`);
        }
        
        playerState.currentRoundBettingAction = BettingAction.RAISE;
        playerState.alreadyBettedInPot = amount;
        round.currentRaiseAmount = amount;
        round.lastRaiser = playerPublicKey;
        // ❌ DON'T add to pot yet - only when opponent calls

        // ✅ Invalidate opponent's REVEAL or RAISE choice if they made one
        // (they now need to respond to YOUR raise)
        if (opponentState.currentRoundBettingAction === BettingAction.REVEAL || 
            opponentState.currentRoundBettingAction === BettingAction.RAISE) {
          console.log(`[GameService] ${playerRole} raised - opponent's ${opponentState.currentRoundBettingAction} invalidated`);
          opponentState.currentRoundBettingAction = null;
        }

        // Create payment request
        this.paymentService.createBetRequest(
          gameId,
          playerPublicKey,
          raiseAmount,
          game.tableType,
          {
            roundNumber: round.roundNumber,
            action: 'RAISE'
          }
        );

        console.log(`[GameService] ${playerRole} raised to ${amount} SOL (+${raiseAmount} escrowed). Current pot: ${round.pot}`);
        
        break;

      case BettingAction.CALL:
        // Validate there's a raise to call
        if (!round.lastRaiser || round.currentRaiseAmount === 0) {
          throw new Error('No raise to call');
        }
        if (round.lastRaiser === playerPublicKey) {
          throw new Error('Cannot call your own raise');
        }

        const callAmount = round.currentRaiseAmount - playerState.alreadyBettedInPot;
        if (callAmount <= 0) {
          throw new Error('You have already matched or exceeded the current raise');
        }

        // 💰 WEB3 OPERATION: Transfer call amount from player to escrow
        if (this.web3OperationsService?.isEnabled()) {
          if (!game.escrowPublicKey) {
            throw new Error('Escrow account not found for this game');
          }

          // Get player's dolero wallet from their main wallet
          const doleroWallet = await this.getDoleroWalletForPlayer(playerPublicKey);
          
          const transferResult = await this.web3OperationsService.transferToEscrow(
            doleroWallet,
            game.escrowPublicKey,
            callAmount
          );

          if (!transferResult.success) {
            console.error(`[GameService] Transfer failed for ${playerRole}: ${transferResult.reason}`);
            throw new Error(`Transfer failed: ${transferResult.reason}`);
          }

          console.log(`[GameService] ✅ Transferred ${callAmount} SOL to escrow. Signature: ${transferResult.signature}`);
        }

        playerState.currentRoundBettingAction = BettingAction.CALL;
        playerState.alreadyBettedInPot = round.currentRaiseAmount;
        
        // ✅ FIXED: Add all bets that were made this round to the pot
        // Both players have now matched at round.currentRaiseAmount
        // The pot should contain: initialPot + (P1's total bet) + (P2's total bet)
        const player1TotalBet = playerState === round.player1State 
          ? playerState.alreadyBettedInPot 
          : opponentState.alreadyBettedInPot;
        const player2TotalBet = playerState === round.player2State
          ? playerState.alreadyBettedInPot
          : opponentState.alreadyBettedInPot;
        
        const initialPot = tableConfig.seatFee * 2; // Seat fees
        const totalPotIncrease = player1TotalBet + player2TotalBet;
        
        round.pot = initialPot + totalPotIncrease;
        
        playerState.isReady = true;
        opponentState.isReady = true;

        // Create payment request
        this.paymentService.createBetRequest(
          gameId,
          playerPublicKey,
          callAmount,
          game.tableType,
          {
            roundNumber: round.roundNumber,
            action: 'CALL'
          }
        );

        console.log(`[GameService] ${playerRole} called ${callAmount} SOL. Both players matched at ${round.currentRaiseAmount}. Pot: ${round.pot} (+${totalPotIncrease} total)`);
        
        // Emit POT_CHANGED event
        events.push({
          type: GameEventType.POT_CHANGED,
          gameId,
          data: {
            pot: round.pot,  // ✅ Use 'pot' field name for consistency
            amountAdded: totalPotIncrease,
            playerRole,
            action: 'CALL'
          },
          timestamp: new Date()
        });
        
        // CALL ends betting - proceed to resolution
        events.push(...await this.transitionToResolution(gameId));
        break;

      case BettingAction.FOLD:
        playerState.currentRoundBettingAction = BettingAction.FOLD;
        console.log(`[GameService] ${playerRole} folded - will lose 1 heart at resolution`);

        // ✅ No need to adjust pot - raises were never added (they're in escrow)
        // ✅ Heart loss will be applied during resolution phase
        
        // Proceed to resolution (to reveal cards and apply heart loss)
        playerState.isReady = true;
        opponentState.isReady = true;
        events.push(...await this.transitionToResolution(gameId));
        break;
    }

    // Broadcast the action to both players
    events.unshift({
      type: GameEventType.BETTING_ACTION,
      gameId,
      data: {
        playerRole,
        action,
        amount,
        pot: round.pot,
        player1AlreadyBetted: round.player1State.alreadyBettedInPot,
        player2AlreadyBetted: round.player2State.alreadyBettedInPot,
        currentRaiseAmount: round.currentRaiseAmount
      },
      timestamp: new Date()
    });

    return events;
  }

  /**
   * Helper method to get player's dolero wallet public key
   * This fetches the player's dolero wallet from the database
   * @param mainWalletPublicKey - Player's main wallet public key
   * @returns Dolero wallet public key
   */
  private async getDoleroWalletForPlayer(mainWalletPublicKey: string): Promise<string> {
    if (!this.dbManager) {
      console.warn('[GameService] DatabaseManager not available, using main wallet as dolero wallet');
      return mainWalletPublicKey;
    }

    try {
      const doleroWallet = this.dbManager.getDoleroWalletByMainWallet(mainWalletPublicKey);
      
      if (!doleroWallet) {
        console.warn(`[GameService] Dolero wallet not found for ${mainWalletPublicKey}, using main wallet`);
        return mainWalletPublicKey;
      }

      return doleroWallet.doleroPublicKey;
    } catch (error) {
      console.error('[GameService] Error fetching dolero wallet:', error);
      return mainWalletPublicKey;
    }
  }

  /**
   * Transitions to resolution phase
   * @param gameId - Game ID
   * @returns Game events
   */
  private async transitionToResolution(gameId: string): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    this.setPhase(gameId, GamePhase.RESOLUTION);

    // Reveal all cards
    const p1AllCards = round.player1State.tableCards;
    const p2AllCards = round.player2State.tableCards;

    // Calculate scores
    const p1Score = CardDeck.calculateHandScore(p1AllCards);
    const p2Score = CardDeck.calculateHandScore(p2AllCards);

    console.log(`[GameService] RESOLUTION - P1: ${p1Score}, P2: ${p2Score}`);

    // Determine winner
    let winner: string | null = null;
    const p1Bust = p1Score > 21;
    const p2Bust = p2Score > 21;

    if (p1Bust && p2Bust) {
      // Both bust - tie
      winner = null;
    } else if (p1Bust) {
      winner = game.player2.publicKey;
    } else if (p2Bust) {
      winner = game.player1.publicKey;
    } else if (p1Score > p2Score) {
      winner = game.player1.publicKey;
    } else if (p2Score > p1Score) {
      winner = game.player2.publicKey;
    } else {
      // Tie
      winner = null;
    }

    round.winner = winner;

    // Capture current hearts BEFORE applying damage
    const p1CurrentHearts = round.player1State.hearts;
    const p2CurrentHearts = round.player2State.hearts;

    // Apply heart changes based on result and relics
    const { p1HeartChange, p2HeartChange } = this.applyRoundResult(gameId, winner, p1Score, p2Score);

    // Determine winner by role
    let winnerRole: string = 'TIE';
    if (winner === game.player1.publicKey) {
      winnerRole = 'PLAYER_1';
    } else if (winner === game.player2.publicKey) {
      winnerRole = 'PLAYER_2';
    }
    // 'TIE' means tie

    // Helper to create BLANK cards for empty slots
    const createBlankCard = (): Card => ({
      suit: 'BLANK' as any,
      rank: 'BLANK' as any,
      id: 'BLANK'
    });

    const events: GameEvent[] = [
      {
        type: GameEventType.PHASE_CHANGED,
        gameId,
        data: {
          phase: GamePhase.RESOLUTION
        },
        timestamp: new Date()
      },
      {
        type: GameEventType.RESOLUTION_REVEAL,
        gameId,
        data: {
          // Will be customized per player in WebSocketServer
          // Use BLANK cards instead of null for empty slots
          player1FinalCard: p1AllCards[2] || createBlankCard(), // Position 2 (card 3 - the hidden card)
          player2FinalCard: p2AllCards[2] || createBlankCard(), // Position 2 (card 3 - the hidden card)
          player1Score: p1Score,
          player2Score: p2Score,
          winnerRole, // 'PLAYER_1', 'PLAYER_2', or 'TIE'
          player1ReceivedDamage: p1HeartChange, // Positive = heal, negative = damage
          player2ReceivedDamage: p2HeartChange,  // Positive = heal, negative = damage
          player1CurrentHearts: p1CurrentHearts, // Hearts BEFORE damage
          player2CurrentHearts: p2CurrentHearts  // Hearts BEFORE damage
        },
        timestamp: new Date()
      }
    ];

    // End round after a delay (handled by caller)
    events.push(...await this.endRound(gameId));

    return events;
  }

  /**
   * Applies round result (heart changes based on winner and relics)
   * @param gameId - Game ID
   * @param winner - Winner's public key (null for tie)
   * @param p1Score - Player 1 score
   * @param p2Score - Player 2 score
   * @returns Heart changes for both players (positive = heal, negative = damage)
   */
  private applyRoundResult(gameId: string, winner: string | null, p1Score: number, p2Score: number): { p1HeartChange: number; p2HeartChange: number } {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return { p1HeartChange: 0, p2HeartChange: 0 };

    const round = game.currentRound;
    const p1State = round.player1State;
    const p2State = round.player2State;

    let p1HeartChange = 0;
    let p2HeartChange = 0;

    // ✅ Check if someone folded - they lose 1 heart regardless of score
    const p1Folded = p1State.currentRoundBettingAction === BettingAction.FOLD;
    const p2Folded = p2State.currentRoundBettingAction === BettingAction.FOLD;

    if (p1Folded || p2Folded) {
      // Someone folded - apply fold penalty only
      p1HeartChange = p1Folded ? -1 : 0;
      p2HeartChange = p2Folded ? -1 : 0;
      console.log(`[GameService] FOLD resolution - P1: ${p1HeartChange}, P2: ${p2HeartChange}`);
    } else if (winner === null) {
      // Tie - both lose 1 heart (base)
      p1HeartChange = -1;
      p2HeartChange = -1;

      // ⭐ High Stakes: If either player has High Stakes on a tie, BOTH lose 2 hearts instead
      if (p1State.selectedRelic === RelicType.HIGH_STAKES || p2State.selectedRelic === RelicType.HIGH_STAKES) {
        p1HeartChange = -2;
        p2HeartChange = -2;
        console.log(`[GameService] HIGH STAKES TIE! Both players lose 2 hearts`);
      }
    } else {
      // Someone won
      const p1Won = winner === game.player1.publicKey;
      
      // Base: Winner 0, Loser -1
      p1HeartChange = p1Won ? 0 : -1;
      p2HeartChange = p1Won ? -1 : 0;

      // High Stakes: Winner deals 2 damage (loser loses 2), Loser receives 2 damage
      if (p1State.selectedRelic === RelicType.HIGH_STAKES) {
        if (p1Won) {
          p2HeartChange = -2; // Opponent loses 2 instead of 1
        } else {
          p1HeartChange = -2; // You lose 2 instead of 1
        }
      }
      if (p2State.selectedRelic === RelicType.HIGH_STAKES) {
        if (p1Won) {
          p2HeartChange = -2; // You lose 2 instead of 1
        } else {
          p1HeartChange = -2; // Opponent loses 2 instead of 1
        }
      }

      // The Closer: Win with exactly 21 = heal 1 heart
      if (p1Won && p1Score === 21 && p1State.selectedRelic === RelicType.THE_CLOSER) {
        p1HeartChange = 1; // Heal 1 heart
      }
      if (!p1Won && p2Score === 21 && p2State.selectedRelic === RelicType.THE_CLOSER) {
        p2HeartChange = 1; // Heal 1 heart
      }

      // Vampirism: Winner heals 1 heart
      if (p1State.selectedRelic === RelicType.VAMPIRISM) {
        if (p1Won) {
          p1HeartChange += 1; // Win: heal 1 heart
        } else {
          p2HeartChange += 1; // Lose: enemy heals 1 heart
        }
      }
      if (p2State.selectedRelic === RelicType.VAMPIRISM) {
        if (!p1Won) {
          p2HeartChange += 1; // Win: heal 1 heart
        } else {
          p1HeartChange += 1; // Lose: enemy heals 1 heart
        }
      }
    }

    // Apply heart changes
    p1State.hearts += p1HeartChange;
    p2State.hearts += p2HeartChange;

    // Clamp hearts to 0 minimum and max of 3 (if enforced)
    if (this.ENFORCE_LIVE_LIMIT) {
      p1State.hearts = Math.min(3, Math.max(0, p1State.hearts));
      p2State.hearts = Math.min(3, Math.max(0, p2State.hearts));
    } else {
      // Only enforce minimum of 0
      p1State.hearts = Math.max(0, p1State.hearts);
      p2State.hearts = Math.max(0, p2State.hearts);
    }

    console.log(`[GameService] Heart changes - P1: ${p1HeartChange} (total: ${p1State.hearts}), P2: ${p2HeartChange} (total: ${p2State.hearts})`);
    
    return { p1HeartChange, p2HeartChange };
  }

  /**
   * Ends the current round
   * @param gameId - Game ID
   * @returns Game events
   */
  private async endRound(gameId: string): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    const p1Hearts = round.player1State.hearts;
    const p2Hearts = round.player2State.hearts;

    console.log(`[GameService] Round ${round.roundNumber} ended`);

    const events: GameEvent[] = [
      {
        type: GameEventType.ROUND_ENDED,
        gameId,
        data: {
          roundNumber: round.roundNumber,
          winner: round.winner,
          player1Hearts: p1Hearts,
          player2Hearts: p2Hearts
        },
        timestamp: new Date()
      }
    ];

    // Check game end conditions
    if (p1Hearts === 0 && p2Hearts === 0) {
      // Sudden death - transition to waiting phase
      console.log(`[GameService] Sudden Death! Both players at 0 hearts`);
      events.push(...this.transitionToWaitingForNextRound(gameId));
    } else if (p1Hearts === 0) {
      // Player 2 wins
      game.winner = game.player2.publicKey;
      events.push(...await this.endGame(gameId, game.player2.publicKey));
    } else if (p2Hearts === 0) {
      // Player 1 wins
      game.winner = game.player1.publicKey;
      events.push(...await this.endGame(gameId, game.player1.publicKey));
    } else {
      // Continue to next round - transition to waiting phase
      events.push(...this.transitionToWaitingForNextRound(gameId));
    }

    return events;
  }

  /**
   * Transitions to waiting for next round phase
   * @param gameId - Game ID
   * @returns Game events
   */
  private transitionToWaitingForNextRound(gameId: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    this.setPhase(gameId, GamePhase.WAITING_FOR_NEXT_ROUND);
    round.phaseStartTime = new Date();
    round.phaseTimeLimit = 60; // 60 seconds waiting time
    // Ready flags auto-reset by setPhase

    console.log(`[GameService] Waiting for next round - 60s timer started`);

    // Start 60s timer
    this.startPhaseTimer(gameId);

    return [
      {
        type: GameEventType.PHASE_CHANGED,
        gameId,
        data: {
          phase: GamePhase.WAITING_FOR_NEXT_ROUND,
          timeLimit: 60
        },
        timestamp: new Date()
      }
    ];
  }

  /**
   * Handles client ready signal for phase transitions
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @returns Game events
   */
  clientReady(gameId: string, playerPublicKey: string): GameEvent[] {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    const round = game.currentRound;
    const isPlayer1 = playerPublicKey === game.player1.publicKey;
    const playerRole = isPlayer1 ? 'PLAYER_1' : 'PLAYER_2';

    console.log(`[GameService] 📨 CLIENT_READY received from ${playerRole} (phase: ${round.phase})`);

    // Mark player as ready
    if (isPlayer1) {
      if (round.player1ReadyForNext) {
        console.log(`[GameService] ❌ CLIENT_READY REJECTED - ${playerRole} already marked as ready`);
        throw new Error('Player already marked as ready');
      }
      round.player1ReadyForNext = true;
    } else {
      if (round.player2ReadyForNext) {
        console.log(`[GameService] ❌ CLIENT_READY REJECTED - ${playerRole} already marked as ready`);
        throw new Error('Player already marked as ready');
      }
      round.player2ReadyForNext = true;
    }

    // Check if phase accepts CLIENT_READY
    const validPhases = [GamePhase.RELIC_SELECTION, GamePhase.CARD_PLAYING, GamePhase.WAITING_FOR_NEXT_ROUND];
    if (!validPhases.includes(round.phase)) {
      console.log(`[GameService] ⚠️ CLIENT_READY IGNORED - Invalid phase: ${round.phase} (valid: RELIC_SELECTION, CARD_PLAYING, WAITING_FOR_NEXT_ROUND)`);
      console.log(`[GameService] 📊 Ready status: P1=${round.player1ReadyForNext}, P2=${round.player2ReadyForNext}`);
      
      const events: GameEvent[] = [
        {
          type: GameEventType.PLAYER_READY,
          gameId,
          data: {
            playerRole
          },
          timestamp: new Date()
        }
      ];
      return events;
    }

    console.log(`[GameService] ✅ CLIENT_READY ACCEPTED from ${playerRole}`);
    console.log(`[GameService] 📊 Ready status: P1=${round.player1ReadyForNext}, P2=${round.player2ReadyForNext}`);

    const events: GameEvent[] = [
      {
        type: GameEventType.PLAYER_READY,
        gameId,
        data: {
          playerRole
        },
        timestamp: new Date()
      }
    ];

    // Check if both players are ready
    if (round.player1ReadyForNext && round.player2ReadyForNext) {
      console.log(`[GameService] 🎯 Both players ready!`);
      
      // Determine what to do based on current phase
      if (round.phase === GamePhase.RELIC_SELECTION) {
        // Both selected relics and are ready - transition to card playing
        console.log(`[GameService] ➡️ Both ready after relic selection - dealing cards`);
        this.clearPhaseTimer(gameId);
        events.push(...this.transitionToCardPlaying(gameId));
      } else if (round.phase === GamePhase.CARD_PLAYING) {
        // Both locked cards and are ready - transition to betting
        console.log(`[GameService] ➡️ Both ready after card playing - starting betting phase`);
        this.clearPhaseTimer(gameId);
        events.push(...this.transitionToBetting(gameId));
      } else if (round.phase === GamePhase.WAITING_FOR_NEXT_ROUND) {
        // Both ready for next round - start new round
        console.log(`[GameService] ➡️ Both ready for next round - starting new round`);
        this.clearPhaseTimer(gameId);
        events.push(...this.startNewRound(gameId));
      }
    } else {
      console.log(`[GameService] ⏳ Waiting for other player to be ready...`);
    }

    return events;
  }

  /**
   * Player forfeits the game (public method for WebSocketServer)
   * @param gameId - Game ID
   * @param forfeitingPlayerPublicKey - Player who is forfeiting
   * @returns Game events
   */
  public async forfeitGame(gameId: string, forfeitingPlayerPublicKey: string): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game) {
      throw new Error('Game not found');
    }

    // Determine winner (the opponent)
    const winnerPublicKey = game.player1.publicKey === forfeitingPlayerPublicKey
      ? game.player2.publicKey
      : game.player1.publicKey;

    console.log(`[GameService] Player ${forfeitingPlayerPublicKey} forfeited. Winner: ${winnerPublicKey}`);

    // End the game with the opponent as winner
    return await this.endGame(gameId, winnerPublicKey);
  }

  /**
   * Ends the game
   * @param gameId - Game ID
   * @param winnerPublicKey - Winner's public key
   * @returns Game events
   */
  private async endGame(gameId: string, winnerPublicKey: string): Promise<GameEvent[]> {
    const game = this.games.get(gameId);
    if (!game) {
      throw new Error('Game not found');
    }

    game.gamePhase = GamePhase.GAME_ENDED;
    game.endedAt = new Date();
    game.winner = winnerPublicKey;

    // Calculate rake
    const tableConfig = TABLE_CONFIGS[game.tableType];
    const finalPot = game.currentRound?.pot || game.initialPot;
    const rakeAmount = Math.min(
      (finalPot * tableConfig.rakePercentage) / 100,
      tableConfig.rakeCap
    );
    const winnerPayout = finalPot - rakeAmount;

    console.log(`[GameService] Game ${gameId} ended - Winner: ${winnerPublicKey}`);
    console.log(`[GameService] Final pot: ${finalPot}, Rake: ${rakeAmount}, Payout: ${winnerPayout}`);

    // 💰 WEB3 OPERATION: Settle escrow (rake + winner payout + close escrow)
    if (this.web3OperationsService?.isEnabled()) {
      const escrowKeypair = this.escrows.get(gameId);
      
      if (escrowKeypair && game.escrowPublicKey) {
        console.log(`[GameService] Settling escrow ${game.escrowPublicKey}...`);
        
        // Get winner's dolero wallet
        const winnerDoleroWallet = await this.getDoleroWalletForPlayer(winnerPublicKey);
        
        const settlementResult = await this.web3OperationsService.settleGameEscrow(
          escrowKeypair,
          winnerDoleroWallet,
          tableConfig.rakePercentage
        );

        if (settlementResult.success) {
          console.log(`[GameService] ✅ Escrow settled successfully!`);
          console.log(`[GameService]    Rake sent: ${settlementResult.rakeSent}`);
          console.log(`[GameService]    Winnings sent: ${settlementResult.winningsSent}`);
          console.log(`[GameService]    Escrow closed: ${settlementResult.escrowClosed}`);
          
          // Clean up escrow keypair from memory
          this.escrows.delete(gameId);
        } else {
          console.error(`[GameService] ❌ Escrow settlement failed: ${settlementResult.reason}`);
          // Don't throw error, allow game to end gracefully
        }
      } else {
        console.warn(`[GameService] No escrow found for game ${gameId}`);
      }
    }

    // Create payment requests for rake and winner payout
    // Only used when Web3 operations are disabled (mock mode)
    if (!this.web3OperationsService?.isEnabled()) {
      // TODO: Configure house account per token type
      const houseAccount = 'HOUSE_ACCOUNT_PLACEHOLDER'; // Replace with actual house account
      
      console.log('[GameService] Web3 disabled - creating mock payment requests');
      
      this.paymentService.createRakeRequest(
        gameId,
        rakeAmount,
        game.tableType,
        houseAccount
      );

      this.paymentService.createPayoutRequest(
        gameId,
        winnerPublicKey,
        winnerPayout,
        game.tableType
      );

      // For development: Auto-verify all payments with mock signatures
      this.paymentService.autoVerifyAll(gameId);
    } else {
      console.log('[GameService] Web3 enabled - payments already processed on blockchain');
    }

    // Clear timer
    this.clearPhaseTimer(gameId);

    // ✅ Clean up match - clear player's currentMatchId so they can queue again
    if (this.matchmakingService) {
      this.matchmakingService.removeMatch(game.matchId);
      console.log(`[GameService] ✅ Match ${game.matchId} cleaned up - players can queue again`);
    } else {
      console.warn(`[GameService] ⚠️ MatchmakingService not available, match not cleaned up`);
    }

    // ✅ Determine winner role for client-side comparison
    const winnerRole = winnerPublicKey === game.player1.publicKey ? 'PLAYER_1' : 'PLAYER_2';

    return [
      {
        type: GameEventType.GAME_ENDED,
        gameId,
        data: {
          winner: winnerPublicKey,
          winnerRole, // ⭐ Added for easy role comparison
          finalPot,
          rakeAmount,
          winnerPayout
        },
        timestamp: new Date()
      }
    ];
  }

  /**
   * Starts a phase timer
   * @param gameId - Game ID
   */
  private startPhaseTimer(gameId: string): void {
    // Clear existing timer
    this.clearPhaseTimer(gameId);

    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return;

    // Add grace period to compensate for network delays
    // Client sees original timeLimit, server waits extra time before timeout
    const clientTimeLimit = game.currentRound.phaseTimeLimit;
    const serverTimeLimit = (clientTimeLimit + GRACE_PERIOD_SECONDS) * 1000; // Convert to ms

    console.log(`[GameService] ⏱️ Phase timer: ${clientTimeLimit}s (client) + ${GRACE_PERIOD_SECONDS}s (grace) = ${clientTimeLimit + GRACE_PERIOD_SECONDS}s (server)`);

    const timer = setTimeout(() => {
      console.log(`[GameService] Phase timeout for game ${gameId}`);
      this.handlePhaseTimeout(gameId);
    }, serverTimeLimit);

    this.timers.set(gameId, timer);
  }

  /**
   * Clears a phase timer
   * @param gameId - Game ID
   */
  private clearPhaseTimer(gameId: string): void {
    const timer = this.timers.get(gameId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(gameId);
    }
  }

  /**
   * Handles phase timeout
   * @param gameId - Game ID
   */
  private handlePhaseTimeout(gameId: string): void {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return;

    const round = game.currentRound;

    switch (round.phase) {
      case GamePhase.RELIC_SELECTION:
        // Auto-select SKIP for players who haven't selected
        if (!round.player1State.isReady) {
          round.player1State.selectedRelic = RelicType.SKIP;
          round.player1State.isReady = true;
        }
        if (!round.player2State.isReady) {
          round.player2State.selectedRelic = RelicType.SKIP;
          round.player2State.isReady = true;
        }
        this.transitionToCardPlaying(gameId);
        break;

      case GamePhase.CARD_PLAYING:
        // Auto-play cards for players who haven't locked
        if (!round.player1State.hasLockedCards) {
          this.autoPlayCards(gameId, game.player1.publicKey);
        }
        if (!round.player2State.hasLockedCards) {
          this.autoPlayCards(gameId, game.player2.publicKey);
        }
        this.transitionToBetting(gameId);
        break;

      case GamePhase.BETTING:
        // Auto-REVEAL for players who haven't acted
        // This will transition to resolution when both are ready
        if (!round.player1State.isReady) {
          round.player1State.isReady = true;
        }
        if (!round.player2State.isReady) {
          round.player2State.isReady = true;
        }
        this.transitionToResolution(gameId);
        break;

      case GamePhase.WAITING_FOR_NEXT_ROUND:
        // 60 seconds elapsed - start next round regardless of ready status
        console.log(`[GameService] 60s timeout - starting next round`);
        this.startNewRound(gameId);
        break;
    }
  }

  /**
   * Auto-plays cards for a player (timeout)
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   */
  private autoPlayCards(gameId: string, playerPublicKey: string): void {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return;

    const playerState = this.getPlayerState(gameId, playerPublicKey);
    
    // Play first 2 cards from hand to positions 0 and 1
    let position = 0;
    for (let i = 0; i < Math.min(2, playerState.hand.length); i++) {
      // Find first empty position
      while (position < 3 && playerState.tableCards[position] !== null) {
        position++;
      }
      if (position < 3) {
        playerState.tableCards[position] = playerState.hand[i];
        position++;
      }
    }
    
    playerState.hand = [];
    playerState.hasLockedCards = true;
    playerState.isReady = true;

    console.log(`[GameService] Auto-played cards for ${playerPublicKey}`);
  }

  /**
   * Gets player state
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @returns Player game state
   */
  private getPlayerState(gameId: string, playerPublicKey: string): PlayerGameState {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.player1.publicKey === playerPublicKey) {
      return game.currentRound.player1State;
    } else if (game.player2.publicKey === playerPublicKey) {
      return game.currentRound.player2State;
    } else {
      throw new Error('Player not in game');
    }
  }

  /**
   * Gets opponent state
   * @param gameId - Game ID
   * @param playerPublicKey - Player's public key
   * @returns Opponent game state
   */
  private getOpponentState(gameId: string, playerPublicKey: string): PlayerGameState {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) {
      throw new Error('Game or round not found');
    }

    if (game.player1.publicKey === playerPublicKey) {
      return game.currentRound.player2State;
    } else if (game.player2.publicKey === playerPublicKey) {
      return game.currentRound.player1State;
    } else {
      throw new Error('Player not in game');
    }
  }

  /**
   * Gets game by ID
   * @param gameId - Game ID
   * @returns Game state or undefined
   */
  getGame(gameId: string): GameState | undefined {
    return this.games.get(gameId);
  }

  /**
   * Gets all active games (for monitoring)
   * @returns Array of all game states
   */
  getAllGames(): GameState[] {
    return Array.from(this.games.values());
  }

  /**
   * Helper: Changes phase and auto-resets CLIENT_READY flags
   * @param gameId - Game ID
   * @param newPhase - New phase to transition to
   */
  private setPhase(gameId: string, newPhase: GamePhase): void {
    const game = this.games.get(gameId);
    if (!game || !game.currentRound) return;
    
    const round = game.currentRound;
    round.phase = newPhase;
    game.gamePhase = newPhase;
    
    // Auto-reset CLIENT_READY flags when changing phase
    round.player1ReadyForNext = false;
    round.player2ReadyForNext = false;
    
    console.log(`[GameService] 🔄 Phase changed to ${newPhase} (ready flags auto-reset)`);
  }

  /**
   * Gets game by match ID
   * @param matchId - Match ID
   * @returns Game state or undefined
   */
  getGameByMatchId(matchId: string): GameState | undefined {
    const gameId = this.matchToGame.get(matchId);
    if (!gameId) return undefined;
    return this.games.get(gameId);
  }

  /**
   * Handles player disconnect
   * @param playerPublicKey - Player's public key
   * @returns Game events for affected games
   */
  async handlePlayerDisconnect(playerPublicKey: string): Promise<GameEvent[]> {
    const events: GameEvent[] = [];

    // Find games where this player is participating
    for (const [gameId, game] of this.games.entries()) {
      if (game.gamePhase === GamePhase.GAME_ENDED) continue;

      if (game.player1.publicKey === playerPublicKey || game.player2.publicKey === playerPublicKey) {
        // Player disconnected, opponent wins
        const winner = game.player1.publicKey === playerPublicKey ? game.player2.publicKey : game.player1.publicKey;
        
        console.log(`[GameService] Player ${playerPublicKey} disconnected from game ${gameId}. ${winner} wins by forfeit.`);
        
        // ✅ Determine winner and disconnected player roles
        const winnerRole = winner === game.player1.publicKey ? 'PLAYER_1' : 'PLAYER_2';
        const disconnectedRole = playerPublicKey === game.player1.publicKey ? 'PLAYER_1' : 'PLAYER_2';
        
        events.push({
          type: GameEventType.PLAYER_DISCONNECTED,
          gameId,
          data: {
            disconnectedPlayer: playerPublicKey,
            disconnectedRole, // ⭐ Added for easy role comparison
            winner,
            winnerRole // ⭐ Added for easy role comparison
          },
          timestamp: new Date()
        });

        events.push(...await this.endGame(gameId, winner));
      }
    }

    return events;
  }
}

