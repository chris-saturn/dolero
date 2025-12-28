# Betting Phase - Current Bet Information

## Overview
When the betting phase starts, the `OnBettingPhaseStart` event now provides detailed betting information including each player's current bet.

## Event Signature

```csharp
public event Action<float, float, float, float, float> OnBettingPhaseStart;
```

### Parameters (in order):
1. **`pot`** - Current pot amount (SOL)
2. **`myCurrentBet`** - How much YOU have already bet this game (SOL)
3. **`opponentCurrentBet`** - How much your OPPONENT has already bet this game (SOL)
4. **`maxBet`** - Maximum allowed bet for this table (SOL)
5. **`seatFee`** - Seat fee for this table (SOL)

## Usage Example

```csharp
void Start()
{
    DOLERO_ServerComunicator SC = DOLERO_ServerComunicator.Instance;
    
    // Subscribe to the betting phase event
    SC.OnBettingPhaseStart += OnBettingPhaseStarted;
}

void OnDestroy()
{
    DOLERO_ServerComunicator SC = DOLERO_ServerComunicator.Instance;
    
    // Unsubscribe
    SC.OnBettingPhaseStart -= OnBettingPhaseStarted;
}

void OnBettingPhaseStarted(float pot, float myCurrentBet, float opponentCurrentBet, float maxBet, float seatFee)
{
    Debug.Log($"Betting Phase Started!");
    Debug.Log($"Current Pot: {pot} SOL");
    Debug.Log($"I have bet: {myCurrentBet} SOL");
    Debug.Log($"Opponent has bet: {opponentCurrentBet} SOL");
    Debug.Log($"Max bet allowed: {maxBet} SOL");
    Debug.Log($"Seat fee: {seatFee} SOL");
    
    // Update UI
    txtPot.text = $"{pot:F2} SOL";
    txtMyBet.text = $"My Bet: {myCurrentBet:F2} SOL";
    txtOpponentBet.text = $"Opponent: {opponentCurrentBet:F2} SOL";
    
    // Calculate how much more you can bet
    float remainingBet = maxBet - myCurrentBet;
    txtMaxRaise.text = $"Can raise up to: {maxBet:F2} SOL (remaining: {remainingBet:F2} SOL)";
}
```

## Important Notes

### Current Bet vs. Round Bet
- **`myCurrentBet`/`opponentCurrentBet`**: Total amount bet **across the entire game** (all rounds combined)
- This is the `alreadyBettedInPot` value tracked by the server
- This determines your maximum raise limit

### Raise Limits
When raising, you can bet up to `maxBet` total:
```csharp
float maxRaiseAmount = maxBet; // e.g., 0.15 SOL for LOW tables
float myCurrentBet = 0.13f;    // Already bet 0.13 SOL
float canRaiseUpTo = maxRaiseAmount; // Can raise TO 0.15 SOL
float additionalAmount = canRaiseUpTo - myCurrentBet; // Need to add 0.02 SOL
```

### Example Scenario

**Round 1:**
- Seat fee: 0.01 SOL each
- You raise to 0.05 SOL → Transfer 0.04 SOL (0.05 - 0.01)
- Opponent calls 0.05 SOL → Transfer 0.04 SOL
- **After Round 1**: `myCurrentBet = 0.05`, `opponentCurrentBet = 0.05`

**Round 2 - Betting Phase Starts:**
```csharp
OnBettingPhaseStart(
    pot: 0.12,              // 0.02 seat fees + 0.05 + 0.05
    myCurrentBet: 0.05,     // Carried over from round 1
    opponentCurrentBet: 0.05,
    maxBet: 0.15,
    seatFee: 0.01
)
```

Now you can raise up to 0.15 SOL total (0.10 SOL more than your current 0.05).

## Server Implementation

The server already sends this data in the `PHASE_CHANGED` event:

```typescript
{
  type: "PHASE_CHANGED",
  data: {
    phase: "BETTING",
    timeLimit: 60,
    pot: 0.12,
    player1AlreadyBetted: 0.05,
    player2AlreadyBetted: 0.05,
    maxBet: 0.15,
    seatFee: 0.01
  }
}
```

The Unity client automatically determines which player is "you" vs "opponent" based on your role.

