// DoleroWebSocketClient.cs
// Handles all WebSocket communication between Unity client and DOLERO game server
// Organized by game flow: Login → Matchmaking → Game Phases → Resolution

using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;
using NativeWebSocketEndel;
using Newtonsoft.Json;
using UnityEngine;
using UnityEngine.InputSystem;

using static DOLERO_ServerComunicator;

public class DOLERO_ServerComunicator : MonoBehaviour
{
    // ═══════════════════════════════════════════════════════════════════════════════
    // SINGLETON PATTERN
    // ═══════════════════════════════════════════════════════════════════════════════

    public static DOLERO_ServerComunicator Instance { get; private set; }

    void Awake()
    {
        if (Instance != null && Instance != this)
        {
            Debug.Log("removing duplicate DOLERO_ServerComunicator instance");
            Destroy(this.gameObject);
            return;
        }

        Instance = this;
        DontDestroyOnLoad(this.gameObject);
    }




    // ═══════════════════════════════════════════════════════════════════════════════
    // UNITY LIFECYCLE
    // ═══════════════════════════════════════════════════════════════════════════════

    void Start()
    {
        StartCoroutine(PingLoop());
    }

    void Update()
    {

        keyTester();

#if !UNITY_WEBGL || UNITY_EDITOR
        websocket?.DispatchMessageQueue();
#endif
    }

    void OnApplicationQuit()
    {
        // Attempt graceful shutdown
        Disconnect();
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // CONFIGURATION & STATE
    // ═══════════════════════════════════════════════════════════════════════════════

    [Header("Server Configuration")]
    [SerializeField] private string serverUrl = "ws://localhost:8080";

    [Header("Player Info")]
    [SerializeField] private string playerPublicKey = "";

    private WebSocket websocket;
    private bool isConnected = false;
    private bool isLoggedIn = false;

    // Getters
    public bool IsConnected => isConnected;
    public bool IsLoggedIn => isLoggedIn;

    // ═══════════════════════════════════════════════════════════════════════════════
    // EVENTS - Organized by Game Flow
    // ═══════════════════════════════════════════════════════════════════════════════

    // --- CONNECTION EVENTS ---
    public event Action OnConnected;
    public event Action OnDisconnected;

    // --- LOGIN EVENTS ---
    public event Action<string> OnLoginSuccess;
    public event Action<string> OnLoginError;

    // --- DOLERO WALLET EVENTS ---
    public event Action<string, string> OnDoleroWalletPublicReceived;  // (doleroPublicKey, createdAt)
    public event Action<string, string, string> OnDoleroWalletPrivateReceived;  // (doleroPublicKey, doleroPrivateKey, createdAt)
    public event Action<float> OnDoleroWalletBalanceReceived;  // (balance in SOL)
    public event Action<bool, string, string, float, string> OnDoleroWalletWithdrawalResponse;  // (success, signature, reason, amount, targetAddress)

    // --- MATCHMAKING EVENTS ---
    public event Action<MatchQueuedData> OnMatchQueued;
    public event Action<MatchFoundData> OnMatchFound;
    public event Action<string> OnMatchError;

    // --- GAME START EVENT ---
    public event Action OnGameStarted;
    public event Action<GameEvent> OnGameEvent;

    // --- PHASE 1: RELIC SELECTION ---
    public event Action<string[]> OnRelicPhaseStart;           // Relics offered to YOU
    public event Action<string, string> OnMyRelicSelected;     // (relicType, jokerResult)
    public event Action<string, string> OnRivalRelicSelected;  // (relicType, jokerResult)

    // --- PHASE 2: CARD PLAYING ---
    public event Action<int> OnCardPlayingPhaseStart;              // timeLimit
    public event Action<Card[], int, string> OnCardsDealt;         // hand, swapsRemaining, selectedRelic
    public event Action<int, Card[]> OnCardsSwapped;               // swapsRemaining, newHand
    public event Action OnPlayerCardsLocked;
    public event Action OnRivalCardsLocked;



    // --- PHASE 3: BETTING ---
    /// <summary>
    /// Invoked when betting phase starts. Provides current betting state for both players.
    /// Parameters:
    ///   1. float pot - Current total pot amount (SOL)
    ///   2. float myCurrentBet - Total amount YOU have bet across all rounds in this game (SOL)
    ///   3. float opponentCurrentBet - Total amount your OPPONENT has bet across all rounds (SOL)
    ///   4. float maxBet - Maximum total bet allowed for this table (e.g., 0.15 for LOW table)
    ///   5. float seatFee - Seat fee paid at start of each round (e.g., 0.01 for LOW table)
    /// </summary>
    public event Action<float, float, float, float, float> OnBettingPhaseStart;
    public event Action<Card[]> OnCardsRevealedPartial;  // rivalCards only (first 2 cards)

    // ⭐ BETTING EVENTS - Granular (NEW!)
    public event Action OnBetting_PlayerReveal;
    public event Action OnBetting_RivalReveal;

    public event Action<float, float> OnBetting_PlayerRaise;  // (totalRaisedTo, roomMaximum)
    public event Action<float, float> OnBetting_RivalRaise;   // (totalRaisedTo, roomMaximum)

    public event Action<float> OnBetting_PlayerCall;  // (amountPaid)
    public event Action<float> OnBetting_RivalCall;   // (amountPaid)

    public event Action OnBetting_PlayerFold;
    public event Action OnBetting_RivalFold;

    // ⭐ NEW: ALL-IN EVENT
    public event Action<float> OnBetting_RivalAllIn;  // (maxBetAmount)

    // Keep existing generic event for compatibility/logging
    public event Action<string, string, float, float, float, float> OnBettingAction;  // (playerRole, action, amount, pot, p1Betted, p2Betted)
    public event Action<string, float> OnPlayerBettingAction;  // action, amount
    public event Action<string, float> OnRivalBettingAction;   // action, amount
    // ⭐ NEW: POT CHANGED EVENT (just the pot value)
    public event Action<float> OnPotChanged;  // newPot

    // --- PHASE 4: RESOLUTION ---
    public event Action<Card, int, int, string, int, int, int, int> OnResolutionReveal;
    // (rivalFinalCard, playerScore, rivalScore, winnerRole, playerDamage, rivalDamage, playerHearts, rivalHearts)

    // --- PHASE 5: WAITING FOR NEXT ROUND ---
    public event Action<int> OnWaitingForNextRound;  // timeLimit (60s)
    public event Action<string> OnPlayerReady;       // playerRole

    // --- ROUND END & GAME END ---
    public event Action<int, string, int, int> OnRoundEnded;  // roundNumber, winner, player1Hearts, player2Hearts
    public event Action<string, float, float, float> OnGameEnded;  // winner, finalPot, rakeAmount, winnerPayout
    public event Action<string, string> OnPlayerDisconnected;  // disconnectedPlayer, winner


    // ⭐ NEW: PLAYER WIN/LOSS EVENTS
    public event Action<float, float, string> OnPlayerWon;   // finalPot, winnerPayout, reason ("victory" or "forfeit")
    public event Action<string> OnPlayerLost;  // reason ("defeat" or "disconnected")

    [Serializable]
    public class DepositRequiredData
    {
        public string tableType;
        public float amount;              // Total deposit in SOL
        public long amountLamports;       // In lamports (for Solana)
        public float seatFee;
        public float maxBet;
        public string escrowAddress;      // PDA where funds go
        public string programId;          // DOLERO program ID
    }

    [Serializable]
    public class DepositConfirmedData
    {
        public string tableType;
        public string signature;          // Transaction signature from wallet
    }

    [Serializable]
    public class DepositVerifiedData
    {
        public string status;             // "verified" or "failed"
        public float amount;
        public string error;
    }

    [Serializable]
    public class DepositRefundedData
    {
        public float amount;
        public string signature;
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // DEPOSIT EVENTS (NEW)
    // ═══════════════════════════════════════════════════════════════════════════════

    // 💰 Server requires deposit before matchmaking
    public event Action<DepositRequiredData> OnDepositRequired;

    // ✅ Deposit was verified, proceeding to matchmaking
    public event Action<float> OnDepositVerified; // amount

    // ❌ Deposit verification failed
    public event Action<string> OnDepositFailed; // error message

    // 💸 Deposit was refunded (matchmaking cancelled)
    public event Action<float> OnDepositRefunded; // amount

    // ═══════════════════════════════════════════════════════════════════════════════
    // CONNECTION MANAGEMENT
    // ═══════════════════════════════════════════════════════════════════════════════

    public async Task Connect()
    {
        try
        {
            websocket = new WebSocket(serverUrl);

            websocket.OnOpen += () =>
            {
                Debug.Log("Connected to DOLERO server");
                isConnected = true;
                OnConnected?.Invoke();
            };

            websocket.OnError += (e) =>
            {
                Debug.LogError($"WebSocket Error: {e}");
            };

            websocket.OnClose += (e) =>
            {
                Debug.Log("Disconnected from DOLERO server");
                isConnected = false;
                isLoggedIn = false;
                OnDisconnected?.Invoke();
            };

            websocket.OnMessage += (bytes) =>
            {
                string message = System.Text.Encoding.UTF8.GetString(bytes);
                Debug.Log($"📬 RAW MESSAGE RECEIVED: {message}");
                HandleMessage(message);
            };

            await websocket.Connect();
        }
        catch (Exception e)
        {
            Debug.LogError($"Connection error: {e.Message}");
        }
    }

    public async Task Disconnect()
    {
        if (websocket != null && websocket.State == WebSocketState.Open)
        {
            if (isLoggedIn)
            {
                await SendLogout();
            }
            await websocket.Close();
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // PING SYSTEM
    // ═══════════════════════════════════════════════════════════════════════════════

    private IEnumerator PingLoop()
    {
        var wait = new WaitForSeconds(30f);

        while (true)
        {
            yield return wait;
            SendPing();
        }
    }

    private void SendPing()
    {
        if (websocket != null && websocket.State == WebSocketState.Open)
        {
            string messageJson = CreateMessageJson("PING");
            _ = websocket.SendText(messageJson);
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // MESSAGE HANDLING
    // ═══════════════════════════════════════════════════════════════════════════════

    private void HandleMessage(string messageJson)
    {
        try
        {
            WebSocketMessageRaw messageRaw = JsonUtility.FromJson<WebSocketMessageRaw>(messageJson);

            switch (messageRaw.type)
            {
                // ───────────────────────────────────────────────────────────────────
                // CONNECTION & LOGIN
                // ───────────────────────────────────────────────────────────────────

                case "LOGIN_SUCCESS":
                    isLoggedIn = true;
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        LoginSuccessData loginData = JsonUtility.FromJson<LoginSuccessData>(messageRaw.data);
                        Debug.Log($"Login successful: {loginData.publicKey}");
                        OnLoginSuccess?.Invoke(loginData.publicKey);
                    }
                    break;

                case "LOGIN_ERROR":
                    isLoggedIn = false;
                    string loginError = !string.IsNullOrEmpty(messageRaw.error) ? messageRaw.error : messageRaw.data;
                    Debug.LogError($"Login error: {loginError}");
                    OnLoginError?.Invoke(loginError);
                    break;

                // ───────────────────────────────────────────────────────────────────
                // DOLERO WALLET
                // ───────────────────────────────────────────────────────────────────

                case "GET_DOLERO_WALLET_PUBLIC_RESPONSE":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DoleroWalletPublicData publicData = JsonUtility.FromJson<DoleroWalletPublicData>(messageRaw.data);
                        Debug.Log($"✅ Received doleroWallet public key: {publicData.doleroPublicKey}");
                        OnDoleroWalletPublicReceived?.Invoke(publicData.doleroPublicKey, publicData.createdAt);
                    }
                    break;

                case "GET_DOLERO_WALLET_PRIVATE_RESPONSE":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DoleroWalletPrivateData privateData = JsonUtility.FromJson<DoleroWalletPrivateData>(messageRaw.data);
                        Debug.Log($"⚠️ Received doleroWallet PRIVATE key for: {privateData.doleroPublicKey}");
                        OnDoleroWalletPrivateReceived?.Invoke(privateData.doleroPublicKey, privateData.doleroPrivateKey, privateData.createdAt);
                    }
                    break;

                case "GET_DOLERO_WALLET_BALANCE_RESPONSE":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DoleroWalletBalanceData balanceData = JsonUtility.FromJson<DoleroWalletBalanceData>(messageRaw.data);
                        Debug.Log($"💰 Received doleroWallet balance: {balanceData.balance} SOL");
                        OnDoleroWalletBalanceReceived?.Invoke(balanceData.balance);
                    }
                    break;

                case "REQUEST_DOLEROWALLET_WITHDRAWAL_RESPONSE":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DoleroWalletWithdrawalResponseData withdrawalData = JsonUtility.FromJson<DoleroWalletWithdrawalResponseData>(messageRaw.data);

                        if (withdrawalData.success)
                        {
                            Debug.Log($"✅ Withdrawal successful! Signature: {withdrawalData.signature}");
                        }
                        else
                        {
                            Debug.LogError($"❌ Withdrawal failed: {withdrawalData.reason}");
                        }

                        OnDoleroWalletWithdrawalResponse?.Invoke(
                            withdrawalData.success,
                            withdrawalData.signature ?? "",
                            withdrawalData.reason ?? "",
                            withdrawalData.amount,
                            withdrawalData.targetAddress ?? ""
                        );
                    }
                    break;

                // ───────────────────────────────────────────────────────────────────
                // MATCHMAKING
                // ───────────────────────────────────────────────────────────────────

                case "MATCH_REQUEST":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        MatchQueuedData queuedData = JsonUtility.FromJson<MatchQueuedData>(messageRaw.data);
                        Debug.Log($"Match request queued: {queuedData.message} (Table: {queuedData.tableType})");
                        OnMatchQueued?.Invoke(queuedData);
                    }
                    break;

                case "MATCH_FOUND":
                    Debug.Log($"📦 Raw MATCH_FOUND data: {messageRaw.data}");

                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        MatchFoundData matchData = JsonUtility.FromJson<MatchFoundData>(messageRaw.data);
                        Debug.Log($"Match found! Match ID: {matchData.matchId}, Opponent: {matchData.opponentPublicKey}");
                        Debug.Log($"Player Role: {matchData.playerRole ?? "NULL"}");
                        Debug.Log($"Table Type: {matchData.tableType}");
                        OnMatchFound?.Invoke(matchData);
                    }
                    break;

                case "MATCH_ERROR":
                    string matchError = !string.IsNullOrEmpty(messageRaw.error) ? messageRaw.error : messageRaw.data;
                    Debug.LogError($"Match error: {matchError}");
                    OnMatchError?.Invoke(matchError);
                    break;

                case "MATCH_CANCELLED":
                    Debug.Log("Match request cancelled");
                    break;

                // ───────────────────────────────────────────────────────────────────
                // GAME EVENTS (All game phases handled here)
                // ───────────────────────────────────────────────────────────────────

                case "GAME_EVENT":
                    HandleGameEvent(messageRaw.data);
                    break;

                // ───────────────────────────────────────────────────────────────────
                // SYSTEM
                // ───────────────────────────────────────────────────────────────────

                case "PONG":
                    break;

                case "ERROR":
                    Debug.LogError($"Server error: {messageRaw.error ?? messageRaw.data}");
                    break;

                default:
                    Debug.LogWarning($"Unknown message type: {messageRaw.type}");
                    break;


                case "DEPOSIT_REQUIRED":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DepositRequiredData depositData = JsonUtility.FromJson<DepositRequiredData>(messageRaw.data);
                        Debug.Log($"💰 Deposit required: {depositData.amount} SOL for {depositData.tableType}");
                        Debug.Log($"   Escrow: {depositData.escrowAddress}");
                        Debug.Log($"   Program: {depositData.programId}");
                        OnDepositRequired?.Invoke(depositData);
                    }
                    break;

                case "DEPOSIT_VERIFIED":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DepositVerifiedData verifiedData = JsonUtility.FromJson<DepositVerifiedData>(messageRaw.data);
                        if (verifiedData.status == "verified")
                        {
                            Debug.Log($"✅ Deposit verified: {verifiedData.amount} SOL");
                            OnDepositVerified?.Invoke(verifiedData.amount);
                        }
                    }
                    break;

                case "DEPOSIT_FAILED":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DepositVerifiedData failedData = JsonUtility.FromJson<DepositVerifiedData>(messageRaw.data);
                        Debug.LogError($"❌ Deposit failed: {failedData.error}");
                        OnDepositFailed?.Invoke(failedData.error);
                    }
                    break;

                case "DEPOSIT_REFUNDED":
                    if (!string.IsNullOrEmpty(messageRaw.data))
                    {
                        DepositRefundedData refundData = JsonUtility.FromJson<DepositRefundedData>(messageRaw.data);
                        Debug.Log($"💸 Deposit refunded: {refundData.amount} SOL");
                        OnDepositRefunded?.Invoke(refundData.amount);
                    }
                    break;

            }
        }
        catch (Exception e)
        {
            Debug.LogError($"Error parsing message: {e.Message}\nMessage: {messageJson}");
        }
    }

    // ───────────────────────────────────────────────────────────────────────────────
    // GAME EVENT HANDLER (Organized by Game Flow)
    // ───────────────────────────────────────────────────────────────────────────────

    private void HandleGameEvent(string gameEventData)
    {
        Debug.Log("📨 GAME_EVENT case triggered!");
        Debug.Log($"📦 Raw data type: {gameEventData?.GetType()}");
        Debug.Log($"📦 Raw data length: {gameEventData?.Length}");
        Debug.Log($"📦 First 100 chars: {(gameEventData?.Length > 100 ? gameEventData.Substring(0, 100) : gameEventData)}");

        if (string.IsNullOrEmpty(gameEventData))
        {
            Debug.LogError("❌ Data is null or empty");
            return;
        }

        try
        {
            GameEvent gameEvent = JsonConvert.DeserializeObject<GameEvent>(gameEventData);

            Debug.Log($"✅ Parsed! Type: {gameEvent?.type}, GameId: {gameEvent?.gameId}");
            Debug.Log($"Data object null? {gameEvent?.data == null}");

            if (gameEvent != null && gameEvent.data != null)
            {
                Debug.Log($"Data.phase: {gameEvent.data.phase}");
                Debug.Log($"Data.relicsOffered null? {gameEvent.data.relicsOffered == null}");
                if (gameEvent.data.relicsOffered != null)
                {
                    Debug.Log($"Relics count: {gameEvent.data.relicsOffered.Length}");
                }
            }

            if (gameEvent == null)
            {
                Debug.LogError("GameEvent is null after parsing!");
                return;
            }

            // Route to specific game event handlers
            switch (gameEvent.type)
            {
                case "GAME_STARTED":
                    HandleGameStarted(gameEvent);
                    break;

                case "PHASE_CHANGED":
                    HandlePhaseChanged(gameEvent);
                    break;

                case "RELIC_SELECTED":
                    HandleRelicSelected(gameEvent);
                    break;

                case "CARDS_DEALT":
                    HandleCardsDealt(gameEvent);
                    break;

                case "CARDS_SWAPPED":
                    HandleCardsSwapped(gameEvent);
                    break;

                case "CARDS_LOCKED":
                    HandleCardsLocked(gameEvent);
                    break;

                case "CARDS_REVEALED_PARTIAL":
                    HandleCardsRevealedPartial(gameEvent);
                    break;

                case "BETTING_ACTION":
                    HandleBettingAction(gameEvent);
                    break;


                case "POT_CHANGED":  // ⭐ NEW
                    HandlePotChanged(gameEvent);
                    break;

                case "RESOLUTION_REVEAL":
                    HandleResolutionReveal(gameEvent);
                    break;

                case "ROUND_ENDED":
                    HandleRoundEnded(gameEvent);
                    break;

                case "GAME_ENDED":
                    HandleGameEnded(gameEvent);
                    break;

                case "PLAYER_DISCONNECTED":
                    HandlePlayerDisconnected(gameEvent);
                    break;

                default:
                    Debug.LogWarning($"Unknown game event type: {gameEvent.type}");
                    break;
            }

            OnGameEvent?.Invoke(gameEvent);
        }
        catch (Exception ex)
        {
            Debug.LogError($"❌ EXCEPTION in GAME_EVENT:");
            Debug.LogError($"   Message: {ex.Message}");
            Debug.LogError($"   Type: {ex.GetType().Name}");
            Debug.LogError($"   Stack: {ex.StackTrace}");
            Debug.LogError($"   Source: {ex.Source}");
            Debug.LogError($"   Target Site: {ex.TargetSite}");

            if (ex is NullReferenceException)
            {
                Debug.LogError($"   ⚠️ NULL REFERENCE! Check the stack trace below for the exact line:");
            }

            if (ex.InnerException != null)
            {
                Debug.LogError($"   Inner Exception: {ex.InnerException.Message}");
                Debug.LogError($"   Inner Stack: {ex.InnerException.StackTrace}");
            }
        }
    }

    // ───────────────────────────────────────────────────────────────────────────────
    // SPECIFIC GAME EVENT HANDLERS
    // ───────────────────────────────────────────────────────────────────────────────

    // --- GAME START ---
    private void HandleGameStarted(GameEvent gameEvent)
    {
        Debug.Log("✅ GAME_STARTED");
        if (!string.IsNullOrEmpty(gameEvent.gameId))
        {
            DOLERO_MatchDataStatic.matchId = gameEvent.gameId;
            OnGameStarted?.Invoke();
        }
    }

    private void HandlePotChanged(GameEvent gameEvent)
    {
        Debug.Log("✅ POT_CHANGED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        float newPot = gameEvent.data.pot;

        Debug.Log($"💰 Pot updated to: {newPot} SOL");

        OnPotChanged?.Invoke(newPot);
    }

    // --- PHASE CHANGES ---
    private void HandlePhaseChanged(GameEvent gameEvent)
    {
        Debug.Log("✅ PHASE_CHANGED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        Debug.Log($"Phase value: '{gameEvent.data.phase}'");

        switch (gameEvent.data.phase)
        {
            case "RELIC_SELECTION":
                HandleRelicSelectionPhase(gameEvent.data);
                break;

            case "CARD_PLAYING":
                HandleCardPlayingPhase(gameEvent.data);
                break;

            case "BETTING":
                HandleBettingPhase(gameEvent.data);
                break;

            case "RESOLUTION":
                Debug.Log("🎯 RESOLUTION phase started");
                // Actual reveal comes in RESOLUTION_REVEAL event
                break;

            case "WAITING_FOR_NEXT_ROUND":
                Debug.Log($"⏳ WAITING_FOR_NEXT_ROUND - timeLimit: {gameEvent.data.timeLimit}");
                OnWaitingForNextRound?.Invoke(gameEvent.data.timeLimit);
                break;

            default:
                Debug.LogWarning($"Unknown phase: {gameEvent.data.phase}");
                break;
        }
    }

    // --- PHASE 1: RELIC SELECTION ---
    private void HandleRelicSelectionPhase(GameEventData data)
    {
        Debug.Log("📌 RELIC_SELECTION detected!");

        if (data.relicsOffered == null)
        {
            Debug.LogError("❌ relicsOffered is NULL!");
        }
        else if (data.relicsOffered.Length == 0)
        {
            Debug.LogError("❌ relicsOffered is EMPTY!");
        }
        else
        {
            Debug.Log($"✅ Invoking OnRelicPhaseStart with {data.relicsOffered.Length} relics");
            OnRelicPhaseStart?.Invoke(data.relicsOffered);
        }
    }

    private void HandleRelicSelected(GameEvent gameEvent)
    {
        try
        {
            Debug.Log("✅ RELIC_SELECTED");

            Debug.Log($"📊 gameEvent.data is null? {gameEvent.data == null}");
            if (gameEvent.data != null)
            {
                Debug.Log($"📊 playerRole: '{gameEvent.data.playerRole}'");
                Debug.Log($"📊 relicType: '{gameEvent.data.relicType}'");
                Debug.Log($"📊 jokerResult: '{gameEvent.data.jokerResult}'");
            }

            Debug.Log($"📊 My role: '{DOLERO_MatchDataStatic.playerRole}'");

            if (gameEvent.data != null &&
                !string.IsNullOrEmpty(gameEvent.data.playerRole) &&
                !string.IsNullOrEmpty(gameEvent.data.relicType))
            {
                string myRole = DOLERO_MatchDataStatic.playerRole;
                string jokerResult = gameEvent.data.jokerResult ?? "NOJOKER";

                Debug.Log($"🔍 Comparing: '{gameEvent.data.playerRole}' == '{myRole}'");

                if (gameEvent.data.playerRole == myRole)
                {
                    Debug.Log($"🎯 MY RELIC! Invoking OnMyRelicSelected with: {gameEvent.data.relicType}, {jokerResult}");
                    OnMyRelicSelected?.Invoke(gameEvent.data.relicType, jokerResult);
                    Debug.Log($"✅ OnMyRelicSelected invoked!");
                }
                else
                {
                    Debug.Log($"👤 RIVAL'S RELIC! Invoking OnRivalRelicSelected");
                    OnRivalRelicSelected?.Invoke(gameEvent.data.relicType, jokerResult);
                }
            }
            else
            {
                Debug.LogError("❌ Missing data in RELIC_SELECTED event!");
            }
        }
        catch (Exception ex)
        {
            Debug.LogError($"❌ EXCEPTION in RELIC_SELECTED case:");
            Debug.LogError($"   Message: {ex.Message}");
            Debug.LogError($"   Stack: {ex.StackTrace}");
        }
    }

    // --- PHASE 2: CARD PLAYING ---
    private void HandleCardPlayingPhase(GameEventData data)
    {
        Debug.Log($"⏱️ CARD_PLAYING - timeLimit: {data.timeLimit}");
        OnCardPlayingPhaseStart?.Invoke(data.timeLimit);
    }

    private void HandleCardsDealt(GameEvent gameEvent)
    {
        Debug.Log("✅ CARDS_DEALT");
        if (gameEvent.data != null && gameEvent.data.hand != null)
        {
            OnCardsDealt?.Invoke(gameEvent.data.hand, gameEvent.data.swapsRemaining, gameEvent.data.selectedRelic);
        }
    }

    private void HandleCardsSwapped(GameEvent gameEvent)
    {
        Debug.Log("✅ CARDS_SWAPPED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ CARDS_SWAPPED: gameEvent.data is NULL!");
            return;
        }

        Debug.Log($"📊 swapsRemaining: {gameEvent.data.swapsRemaining}");
        Debug.Log($"📊 hand is null? {gameEvent.data.hand == null}");

        if (gameEvent.data.hand != null)
        {
            Debug.Log($"📊 hand length: {gameEvent.data.hand.Length}");
            foreach (var card in gameEvent.data.hand)
            {
                Debug.Log($"   - Card: {card.suit} {card.rank} (ID: {card.id})");
            }

            OnCardsSwapped?.Invoke(gameEvent.data.swapsRemaining, gameEvent.data.hand);
            Debug.Log($"✅ OnCardsSwapped event invoked with {gameEvent.data.hand.Length} cards");
        }
        else
        {
            Debug.LogError("❌ CARDS_SWAPPED: hand is NULL!");
        }
    }

    private void HandleCardsLocked(GameEvent gameEvent)
    {
        Debug.Log("✅ CARDS_LOCKED");
        if (gameEvent.data != null && !string.IsNullOrEmpty(gameEvent.data.playerRole))
        {
            string myRole = DOLERO_MatchDataStatic.playerRole;
            if (gameEvent.data.playerRole == myRole)
            {
                OnPlayerCardsLocked?.Invoke();
            }
            else
            {
                OnRivalCardsLocked?.Invoke();
            }
        }
    }

    // --- PHASE 3: BETTING ---
    private void HandleBettingPhase(GameEventData data)
    {
        Debug.Log($"💰 BETTING phase started");

        if (data != null)
        {
            float pot = data.pot;
            float maxBet = data.maxBet;
            float seatFee = data.seatFee;

            // Get your betting info based on role
            string myRole = DOLERO_MatchDataStatic.playerRole;
            float myBetted = myRole == "PLAYER_1"
                ? data.player1AlreadyBetted
                : data.player2AlreadyBetted;
            float opponentBetted = myRole == "PLAYER_1"
                ? data.player2AlreadyBetted
                : data.player1AlreadyBetted;

            Debug.Log($"Pot: {pot}, My betted: {myBetted}, Opponent betted: {opponentBetted}");
            Debug.Log($"Max bet: {maxBet}, Seat fee: {seatFee}");

            // Invoke event with betting info: pot, myCurrentBet, opponentCurrentBet, maxBet, seatFee
            OnBettingPhaseStart?.Invoke(pot, myBetted, opponentBetted, maxBet, seatFee);
        }
    }

    // ⭐ NEW: FORFEIT
    /// <summary>
    /// Forfeit the current game (surrender)
    /// </summary>
    public async Task SendForfeit(string gameId)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to forfeit");
            return;
        }

        ForfeitData forfeitData = new ForfeitData
        {
            gameId = gameId
        };

        string messageJson = CreateMessageJson("FORFEIT", forfeitData);
        await websocket.SendText(messageJson);
        Debug.Log($"Sent FORFEIT for game {gameId}");
    }

    /// <summary>
    /// Sends deposit confirmation with transaction signature
    /// </summary>
    public async Task SendDepositConfirmed(string tableType, string signature)
    {
        if (!isConnected)
        {
            Debug.LogError("Not connected to server");
            return;
        }

        DepositConfirmedData confirmData = new DepositConfirmedData
        {
            tableType = tableType,
            signature = signature
        };

        string messageJson = CreateMessageJson("DEPOSIT_CONFIRMED", confirmData);
        await websocket.SendText(messageJson);
        Debug.Log($"📤 Sent DEPOSIT_CONFIRMED with signature: {signature.Substring(0, 20)}...");
    }

    private void HandleCardsRevealedPartial(GameEvent gameEvent)
    {
        Debug.Log("✅ CARDS_REVEALED_PARTIAL");

        if (gameEvent.data != null && gameEvent.data.rivalCards != null)
        {
            Card[] rivalCards = gameEvent.data.rivalCards;
            Debug.Log($"Rival revealed: {rivalCards.Length} cards");

            // Log the revealed cards with null checks
            for (int i = 0; i < rivalCards.Length; i++)
            {
                if (rivalCards[i] == null)
                {
                    Debug.LogError($"  ❌ Card at index {i} is NULL!");
                }
                else if (string.IsNullOrEmpty(rivalCards[i].suit))
                {
                    Debug.LogError($"  ❌ Card at index {i} has NULL suit! Rank: {rivalCards[i].rank}");
                }
                else if (string.IsNullOrEmpty(rivalCards[i].rank))
                {
                    Debug.LogError($"  ❌ Card at index {i} has NULL rank! Suit: {rivalCards[i].suit}");
                }
                else
                {
                    Debug.Log($"  Rival card {i}: {rivalCards[i].suit} {rivalCards[i].rank}");
                }
            }

            OnCardsRevealedPartial?.Invoke(rivalCards);
        }
        else
        {
            Debug.LogError("❌ rivalCards is NULL!");
        }
    }

    private void HandleBettingAction(GameEvent gameEvent)
    {
        Debug.Log("✅ BETTING_ACTION");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        string playerRole = gameEvent.data.playerRole;
        string action = gameEvent.data.action;
        float amount = gameEvent.data.amount;
        float pot = gameEvent.data.pot;
        float p1Betted = gameEvent.data.player1AlreadyBetted;
        float p2Betted = gameEvent.data.player2AlreadyBetted;
        float maxBet = gameEvent.data.maxBet;

        Debug.Log($"{playerRole} chose {action} - Amount: {amount}, Pot: {pot}");
        Debug.Log($"P1 total betted: {p1Betted}, P2 total betted: {p2Betted}");

        // Invoke general event (for logging/compatibility)
        OnBettingAction?.Invoke(playerRole, action, amount, pot, p1Betted, p2Betted);

        // Determine if it's player or rival
        string myRole = DOLERO_MatchDataStatic.playerRole;
        bool isPlayer = (playerRole == myRole);

        // ⭐ Invoke specific granular events based on action
        switch (action)
        {
            case "REVEAL":
                if (isPlayer)
                {
                    Debug.Log("🎯 YOU chose REVEAL");
                    OnBetting_PlayerReveal?.Invoke();
                    OnPlayerBettingAction?.Invoke(action, amount);
                }
                else
                {
                    Debug.Log("👤 RIVAL chose REVEAL");
                    OnBetting_RivalReveal?.Invoke();
                    OnRivalBettingAction?.Invoke(action, amount);
                }
                break;

            case "RAISE":
                if (isPlayer)
                {
                    Debug.Log($"🎯 YOU raised to {amount} SOL (max: {maxBet})");
                    OnBetting_PlayerRaise?.Invoke(amount, maxBet);
                    OnPlayerBettingAction?.Invoke(action, amount);
                }
                else
                {
                    // ⭐ Check if rival went ALL-IN (raised to exactly max bet)
                    // Use small epsilon for floating point comparison
                    float epsilon = 0.0001f;
                    bool isAllIn = Mathf.Abs(amount - maxBet) < epsilon;

                    if (isAllIn)
                    {
                        Debug.Log($"🔥 RIVAL WENT ALL-IN! ({amount} SOL ≈ max bet {maxBet})");
                        OnBetting_RivalAllIn?.Invoke(amount);
                        OnRivalBettingAction?.Invoke(action, amount);
                    }
                    else
                    {
                        // Normal raise (not all-in)
                        Debug.Log($"👤 RIVAL raised to {amount} SOL (max: {maxBet})");
                        OnBetting_RivalRaise?.Invoke(amount, maxBet);
                        OnRivalBettingAction?.Invoke(action, amount);
                    }
                }
                break;

            case "CALL":
                // Calculate call amount (what they actually paid)
                float callAmountPaid = isPlayer
                    ? (amount - (myRole == "PLAYER_1" ? p1Betted : p2Betted))
                    : (amount - (myRole == "PLAYER_1" ? p2Betted : p1Betted));

                if (isPlayer)
                {
                    Debug.Log($"🎯 YOU called - paid {callAmountPaid} SOL");
                    OnBetting_PlayerCall?.Invoke(callAmountPaid);
                    OnPlayerBettingAction?.Invoke(action, amount);
                }
                else
                {
                    Debug.Log($"👤 RIVAL called - paid {callAmountPaid} SOL");
                    OnBetting_RivalCall?.Invoke(callAmountPaid);
                    OnRivalBettingAction?.Invoke(action, amount);
                }
                break;

            case "FOLD":
                if (isPlayer)
                {
                    Debug.Log("🎯 YOU folded");
                    OnBetting_PlayerFold?.Invoke();
                    OnPlayerBettingAction?.Invoke(action, amount);
                }
                else
                {
                    Debug.Log("👤 RIVAL folded");
                    OnBetting_RivalFold?.Invoke();
                    OnRivalBettingAction?.Invoke(action, amount);
                }
                break;

            default:
                Debug.LogWarning($"Unknown betting action: {action}");
                break;
        }
    }

    // --- PHASE 4: RESOLUTION ---
    private void HandleResolutionReveal(GameEvent gameEvent)
    {
        Debug.Log("✅ RESOLUTION_REVEAL");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        Card rivalFinalCard = gameEvent.data.rivalFinalCard;
        int playerScore = gameEvent.data.playerScore;
        int rivalScore = gameEvent.data.rivalScore;
        string winnerRole = gameEvent.data.winnerRole;
        int playerReceivedDamage = gameEvent.data.playerReceivedDamage;
        int rivalReceivedDamage = gameEvent.data.rivalReceivedDamage;
        int playerCurrentHearts = gameEvent.data.playerCurrentHearts;     // ✅ NEW!
        int rivalCurrentHearts = gameEvent.data.rivalCurrentHearts;       // ✅ NEW!

        // Better logging
        if (rivalFinalCard != null && rivalFinalCard.rank == "BLANK")
        {
            Debug.Log($"Rival's final card: BLANK (empty slot)");
        }
        else if (rivalFinalCard != null)
        {
            Debug.Log($"Rival's final card: {rivalFinalCard.suit} {rivalFinalCard.rank}");
        }

        Debug.Log($"Scores - You: {playerScore}, Rival: {rivalScore}");
        Debug.Log($"Hearts - You: {playerCurrentHearts} ({playerReceivedDamage:+0;-#}), Rival: {rivalCurrentHearts} ({rivalReceivedDamage:+0;-#})");
        Debug.Log($"Winner: {winnerRole ?? "TIE"}");

        OnResolutionReveal?.Invoke(
            rivalFinalCard,
            playerScore,
            rivalScore,
            winnerRole,
            playerReceivedDamage,
            rivalReceivedDamage,
            playerCurrentHearts,    // ✅ NEW!
            rivalCurrentHearts      // ✅ NEW!
        );
    }
    // --- ROUND END ---
    private void HandleRoundEnded(GameEvent gameEvent)
    {
        Debug.Log("✅ ROUND_ENDED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        int roundNumber = gameEvent.data.roundNumber;
        string winner = gameEvent.data.winner;
        int player1Hearts = gameEvent.data.player1Hearts;
        int player2Hearts = gameEvent.data.player2Hearts;

        Debug.Log($"Round {roundNumber} ended. Winner: {winner ?? "TIE"}");
        Debug.Log($"Hearts - P1: {player1Hearts}, P2: {player2Hearts}");

        OnRoundEnded?.Invoke(roundNumber, winner, player1Hearts, player2Hearts);
    }

    // --- GAME END ---
    // --- GAME END ---
    // --- GAME END ---
    // --- GAME END ---
    // --- GAME END ---
    private void HandleGameEnded(GameEvent gameEvent)
    {
        Debug.Log("✅ GAME_ENDED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        string winner = gameEvent.data.winner;
        string winnerRole = gameEvent.data.winnerRole; // ⭐ NEW from server
        float finalPot = gameEvent.data.finalPot;
        float rakeAmount = gameEvent.data.rakeAmount;
        float winnerPayout = gameEvent.data.winnerPayout;

        Debug.Log($"Game ended! Winner: {winner}, Role: {winnerRole}");
        Debug.Log($"Final Pot: {finalPot}, Rake: {rakeAmount}, Payout: {winnerPayout}");

        // Invoke general game ended event
        OnGameEnded?.Invoke(winner, finalPot, rakeAmount, winnerPayout);

        // ⭐ Compare by role (PLAYER_1 or PLAYER_2)
        string myRole = DOLERO_MatchDataStatic.playerRole;

        Debug.Log($"🔍 Comparing winnerRole: '{winnerRole}' vs my role: '{myRole}'");

        if (winnerRole == myRole)
        {
            Debug.Log("🎉 YOU WON!");
            OnPlayerWon?.Invoke(finalPot, winnerPayout, "victory");
        }
        else
        {
            Debug.Log("💀 YOU LOST!");
            OnPlayerLost?.Invoke("defeat");
        }
    }
    // --- PLAYER DISCONNECTED ---
    // --- PLAYER DISCONNECTED ---
    // --- PLAYER DISCONNECTED ---
    private void HandlePlayerDisconnected(GameEvent gameEvent)
    {
        Debug.Log("✅ PLAYER_DISCONNECTED");

        if (gameEvent.data == null)
        {
            Debug.LogError("❌ gameEvent.data is NULL!");
            return;
        }

        string disconnectedPlayer = gameEvent.data.disconnectedPlayer;
        string disconnectedRole = gameEvent.data.disconnectedRole; // ⭐ NEW from server
        string winner = gameEvent.data.winner;
        string winnerRole = gameEvent.data.winnerRole; // ⭐ NEW from server

        Debug.Log($"Player {disconnectedPlayer} ({disconnectedRole}) disconnected. {winner} ({winnerRole}) wins by forfeit.");

        // Invoke general disconnected event
        OnPlayerDisconnected?.Invoke(disconnectedPlayer, winner);

        // ⭐ Compare by role
        string myRole = DOLERO_MatchDataStatic.playerRole;

        Debug.Log($"🔍 Disconnect - WinnerRole: '{winnerRole}', DisconnectedRole: '{disconnectedRole}', MyRole: '{myRole}'");

        if (winnerRole == myRole)
        {
            Debug.Log("🎉 YOU WON BY FORFEIT!");

            // Get pot/payout info from gameEvent.data
            float finalPot = gameEvent.data.finalPot;
            float winnerPayout = gameEvent.data.winnerPayout;

            OnPlayerWon?.Invoke(finalPot, winnerPayout, "forfeit");
        }
        else if (disconnectedRole == myRole)
        {
            Debug.Log("❌ YOU DISCONNECTED!");
            OnPlayerLost?.Invoke("disconnected");
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // OUTGOING MESSAGES - Organized by Game Flow
    // ═══════════════════════════════════════════════════════════════════════════════

    // --- LOGIN ---
    public async Task SendLogin(string publicKey)
    {
        if (!isConnected)
        {
            Debug.LogError("Not connected to server");
            return;
        }

        LoginRequestData loginData = new LoginRequestData { publicKey = publicKey };
        string messageJson = CreateMessageJson("LOGIN_REQUEST", loginData);

        await websocket.SendText(messageJson);
        Debug.Log($"Sent login request for: {publicKey}");
    }

    public async Task SendLogout()
    {
        string messageJson = CreateMessageJson("LOGOUT");
        await websocket.SendText(messageJson);
        isLoggedIn = false;
        Debug.Log("Sent logout request");
    }

    // --- DOLERO WALLET ---

    // Internal completion sources for awaitable methods
    private TaskCompletionSource<string> _publicKeyTcs;
    private TaskCompletionSource<string> _privateKeyTcs;
    private TaskCompletionSource<float> _balanceTcs;

    /// <summary>
    /// Gets your doleroWallet PUBLIC key as a string (awaitable)
    /// </summary>
    /// <returns>The doleroWallet public key, or null if request fails</returns>
    public async Task<string> GetDoleroWalletPublicKey()
    {
        if (!isLoggedIn)
        {
            Debug.LogError("❌ Must be logged in to request doleroWallet public key");
            return null;
        }

        if (websocket == null || websocket.State != WebSocketState.Open)
        {
            Debug.LogError("❌ WebSocket is not connected");
            return null;
        }

        // Create a new TaskCompletionSource for this request
        _publicKeyTcs = new TaskCompletionSource<string>();

        // Subscribe to the event temporarily
        Action<string, string> handler = null;
        handler = (publicKey, createdAt) =>
        {
            _publicKeyTcs.SetResult(publicKey);
            OnDoleroWalletPublicReceived -= handler; // Unsubscribe after receiving
        };

        OnDoleroWalletPublicReceived += handler;

        // Send the request
        string messageJson = CreateMessageJson("GET_DOLERO_WALLET_PUBLIC");
        await websocket.SendText(messageJson);
        Debug.Log("📤 Sent GET_DOLERO_WALLET_PUBLIC request");

        // Wait for the response (with 10 second timeout)
        var timeoutTask = Task.Delay(10000);
        var completedTask = await Task.WhenAny(_publicKeyTcs.Task, timeoutTask);

        if (completedTask == timeoutTask)
        {
            Debug.LogError("⏱️ Timeout waiting for doleroWallet public key");
            OnDoleroWalletPublicReceived -= handler; // Clean up
            return null;
        }

        return await _publicKeyTcs.Task;
    }

    /// <summary>
    /// Gets your doleroWallet PRIVATE key as a string (awaitable)
    /// ⚠️ WARNING: Private key should be stored securely!
    /// </summary>
    /// <returns>The doleroWallet private key, or null if request fails</returns>
    public async Task<string> GetDoleroWalletPrivateKey()
    {
        if (!isLoggedIn)
        {
            Debug.LogError("❌ Must be logged in to request doleroWallet private key");
            return null;
        }

        if (websocket == null || websocket.State != WebSocketState.Open)
        {
            Debug.LogError("❌ WebSocket is not connected");
            return null;
        }

        // Create a new TaskCompletionSource for this request
        _privateKeyTcs = new TaskCompletionSource<string>();

        // Subscribe to the event temporarily
        Action<string, string, string> handler = null;
        handler = (publicKey, privateKey, createdAt) =>
        {
            _privateKeyTcs.SetResult(privateKey);
            OnDoleroWalletPrivateReceived -= handler; // Unsubscribe after receiving
        };

        OnDoleroWalletPrivateReceived += handler;

        // Send the request
        string messageJson = CreateMessageJson("GET_DOLERO_WALLET_PRIVATE");
        await websocket.SendText(messageJson);
        Debug.Log("📤 Sent GET_DOLERO_WALLET_PRIVATE request");

        // Wait for the response (with 10 second timeout)
        var timeoutTask = Task.Delay(10000);
        var completedTask = await Task.WhenAny(_privateKeyTcs.Task, timeoutTask);

        if (completedTask == timeoutTask)
        {
            Debug.LogError("⏱️ Timeout waiting for doleroWallet private key");
            OnDoleroWalletPrivateReceived -= handler; // Clean up
            return null;
        }

        return await _privateKeyTcs.Task;
    }

    /// <summary>
    /// Gets your doleroWallet on-chain balance in SOL (awaitable)
    /// </summary>
    /// <returns>The balance in SOL, or -1 if request fails</returns>
    public async Task<float> GetDoleroWalletBalance()
    {
        if (!isLoggedIn)
        {
            Debug.LogError("❌ Must be logged in to request doleroWallet balance");
            return -1f;
        }

        if (websocket == null || websocket.State != WebSocketState.Open)
        {
            Debug.LogError("❌ WebSocket is not connected");
            return -1f;
        }

        // Create a new TaskCompletionSource for this request
        _balanceTcs = new TaskCompletionSource<float>();

        // Subscribe to the event temporarily
        Action<float> handler = null;
        handler = (balance) =>
        {
            _balanceTcs.SetResult(balance);
            OnDoleroWalletBalanceReceived -= handler; // Unsubscribe after receiving
        };

        OnDoleroWalletBalanceReceived += handler;

        // Send the request
        string messageJson = CreateMessageJson("GET_DOLERO_WALLET_BALANCE");
        await websocket.SendText(messageJson);
        Debug.Log("📤 Sent GET_DOLERO_WALLET_BALANCE request");

        // Wait for the response (with 10 second timeout)
        var timeoutTask = Task.Delay(10000);
        var completedTask = await Task.WhenAny(_balanceTcs.Task, timeoutTask);

        if (completedTask == timeoutTask)
        {
            Debug.LogError("⏱️ Timeout waiting for doleroWallet balance");
            OnDoleroWalletBalanceReceived -= handler; // Clean up
            return -1f;
        }

        return await _balanceTcs.Task;
    }

    /// <summary>
    /// Requests a withdrawal from your doleroWallet to a target address
    /// Transfers SOL from your doleroWallet to any Solana address you specify
    /// Response will be received via OnDoleroWalletWithdrawalResponse event
    /// </summary>
    /// <param name="targetAddress">Destination Solana wallet address</param>
    /// <param name="amount">Amount in SOL to withdraw</param>
    public async Task RequestDoleroWalletWithdrawal(string targetAddress, float amount)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("❌ Must be logged in to request withdrawal");
            return;
        }

        if (websocket == null || websocket.State != WebSocketState.Open)
        {
            Debug.LogError("❌ WebSocket is not connected");
            return;
        }

        if (string.IsNullOrEmpty(targetAddress))
        {
            Debug.LogError("❌ Target address cannot be empty");
            return;
        }

        if (amount <= 0)
        {
            Debug.LogError("❌ Amount must be greater than 0");
            return;
        }

        // Create request data
        DoleroWalletWithdrawalRequestData requestData = new DoleroWalletWithdrawalRequestData
        {
            targetAddress = targetAddress,
            amount = amount
        };

        // Send the request
        string messageJson = CreateMessageJson("REQUEST_DOLEROWALLET_WITHDRAWAL", requestData);
        await websocket.SendText(messageJson);
        Debug.Log($"📤 Sent withdrawal request: {amount} SOL to {targetAddress}");
    }

    // --- MATCHMAKING ---
    public async Task SendMatchRequest(TableType tableType)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to request a match");
            return;
        }

        MatchRequestData matchData = new MatchRequestData { tableType = tableType.ToString() };
        string messageJson = CreateMessageJson("MATCH_REQUEST", matchData);

        await websocket.SendText(messageJson);
        Debug.Log($"Sent match request for table: {tableType}");
    }

    public async Task SendCancelMatchRequest()
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to cancel match request");
            return;
        }

        string messageJson = CreateMessageJson("MATCH_CANCELLED");
        await websocket.SendText(messageJson);
        Debug.Log("Sent cancel match request");
    }

    // --- GAME START (WAITING_FOR_PLAYERS → RELIC_SELECTION) ---
    public async Task SendGameStart(string matchId)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to start a game");
            return;
        }

        GameStartData gameStartData = new GameStartData { matchId = matchId };
        string messageJson = CreateMessageJson("GAME_START", gameStartData);

        await websocket.SendText(messageJson);
        Debug.Log($"Sent GAME_START request for match: {matchId}");
    }

    // --- PHASE 1: RELIC SELECTION ---
    public async Task SendRelicSelect(string gameId, string relicType)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to select a relic");
            return;
        }

        if (relicType == "BACKSIDE")
        {
            relicType = "JOKER";
        }

        RelicSelectData relicData = new RelicSelectData
        {
            gameId = gameId,
            relicType = relicType
        };

        string messageJson = CreateMessageJson("RELIC_SELECT", relicData);
        await websocket.SendText(messageJson);

        Debug.Log($"Sent RELIC_SELECT: {relicType} for game {gameId}");
    }

    // --- PHASE 2: CARD PLAYING ---
    public async Task SendCardPlay(string gameId, string cardId)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to play a card");
            return;
        }

        CardPlayData cardPlayData = new CardPlayData
        {
            gameId = gameId,
            cardId = cardId
            // No position - that's set at lock time!
        };

        string messageJson = CreateMessageJson("CARD_PLAY", cardPlayData);
        await websocket.SendText(messageJson);

        Debug.Log($"📤 Sent CARD_PLAY: {cardId}");
    }

    public async Task SendCardSwap(string gameId)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to swap cards");
            return;
        }

        CardSwapData swapData = new CardSwapData
        {
            gameId = gameId
        };

        string messageJson = CreateMessageJson("CARD_SWAP", swapData);
        await websocket.SendText(messageJson);
        Debug.Log($"Sent CARD_SWAP for game {gameId} - entire hand will be swapped");
    }

    public async Task SendCardLock(string gameId, string[] cardOrder)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to lock cards");
            return;
        }

        // Validate: Must be exactly 3 positions
        if (cardOrder == null || cardOrder.Length != 3)
        {
            Debug.LogError($"Invalid card order length: {cardOrder?.Length ?? 0}. Must be exactly 3 positions (use 'BLANK' for empty slots)!");
            return;
        }

        CardLockData lockData = new CardLockData
        {
            gameId = gameId,
            cardOrder = cardOrder  // Always 3 positions: e.g., ["HEARTS_7", "BLANK", "SPADES_KING"]
        };

        string messageJson = CreateMessageJson("CARD_LOCK", lockData);
        await websocket.SendText(messageJson);
        Debug.Log($"Sent CARD_LOCK with order: [{string.Join(", ", cardOrder)}] for game {gameId}");
    }

    // --- PHASE 3: BETTING ---
    public async Task SendBettingAction(string gameId, string action, float amount = 0)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to bet");
            return;
        }

        BettingActionData actionData = new BettingActionData
        {
            gameId = gameId,
            action = action,
            amount = amount
        };

        string messageJson = CreateMessageJson("BETTING_ACTION", actionData);
        await websocket.SendText(messageJson);
        Debug.Log($"Sent BETTING_ACTION: {action} (amount: {amount}) for game {gameId}");
    }

    // --- GENERAL: CLIENT READY (Used between phases) ---
    public async Task SendClientReady(string gameId)
    {
        if (!isLoggedIn)
        {
            Debug.LogError("Must be logged in to send CLIENT_READY");
            return;
        }

        Debug.Log("Sent Player Ready");

        ClientReadyData readyData = new ClientReadyData
        {
            gameId = gameId
        };

        string messageJson = CreateMessageJson("CLIENT_READY", readyData);
        await websocket.SendText(messageJson);
        Debug.Log($"Sent CLIENT_READY for game {gameId}");
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // DATA CLASSES - Organized by Game Flow
    // ═══════════════════════════════════════════════════════════════════════════════

    // --- BASE MESSAGE ---
    [Serializable]
    private class WebSocketMessageRaw
    {
        public string type;
        public string data;
        public string error;
    }

    // --- LOGIN ---
    [Serializable]
    public class LoginRequestData
    {
        public string publicKey;
    }

    [Serializable]
    public class LoginSuccessData
    {
        public string publicKey;
    }

    // --- DOLERO WALLET ---
    [Serializable]
    public class DoleroWalletPublicData
    {
        public string mainWalletPublicKey;
        public string doleroPublicKey;
        public string createdAt;
    }

    [Serializable]
    public class DoleroWalletPrivateData
    {
        public string mainWalletPublicKey;
        public string doleroPublicKey;
        public string doleroPrivateKey;  // ⚠️ Store securely!
        public string createdAt;
    }

    [Serializable]
    public class DoleroWalletBalanceData
    {
        public string doleroPublicKey;
        public float balance;  // Balance in SOL
        public long balanceLamports;  // Balance in lamports
    }

    [Serializable]
    public class DoleroWalletWithdrawalRequestData
    {
        public string targetAddress;
        public float amount;
    }

    [Serializable]
    public class DoleroWalletWithdrawalResponseData
    {
        public bool success;
        public string signature;
        public string reason;
        public float amount;
        public string targetAddress;
    }

    // --- MATCHMAKING ---
    [Serializable]
    public class MatchRequestData
    {
        public string tableType;
    }

    [Serializable]
    public class MatchQueuedData
    {
        public string message;
        public string tableType;
    }

    [Serializable]
    public class MatchFoundData
    {
        public string matchId;
        public string opponentPublicKey;
        public string playerRole;
        public string tableType;
    }

    // --- GAME EVENTS ---
    [Serializable]
    public class GameEvent
    {
        public string type;
        public string gameId;
        public GameEventData data;
        public string timestamp;
    }

    [Serializable]
    public class Card
    {
        public string suit;
        public string rank;
        public string id;
    }

    [Serializable]
    public class GameEventData
    {
        // PHASE_CHANGED
        public string phase;
        public int roundNumber;
        public string[] relicsOffered;
        public int timeLimit;

        // GAME_STARTED
        public string player1;
        public string player2;
        public string tableType;
        public string startedAt;

        // RELIC_SELECTED
        public string playerRole;
        public string relicType;
        public string jokerResult;

        // CARDS_DEALT
        public Card[] hand;
        public int swapsRemaining;
        public string selectedRelic;

        // CARDS_SWAPPED
        public int swappedCount;
        public Card[] revealedCards;  // For Third Eye relic

        // CARDS_REVEALED_PARTIAL (betting phase start)
        public Card[] rivalCards;    // Only your opponent's revealed cards (positions 1 & 2)
        public Card[] player1Cards;  // Positions [2] and [1] revealed
        public Card[] player2Cards;  // Positions [2] and [1] revealed

        // BETTING
        public float pot;
        public float player1AlreadyBetted;
        public float player2AlreadyBetted;
        public float maxBet;
        public float seatFee;
        public string action;  // "REVEAL", "RAISE", "CALL", "FOLD", "ROUND_START", etc.
        public float amount;   // Raise/call amount (0 for REVEAL/FOLD/ROUND_START)
        public float currentRaiseAmount;

        // RESOLUTION_REVEAL
        public Card rivalFinalCard;            // Rival's 3rd card (position 2)
        public int playerScore;                 // ✅ Your own score
        public int rivalScore;                  // ✅ Rival's score
        public string winnerRole;               // "PLAYER_1", "PLAYER_2", or null for tie
        public int playerReceivedDamage;        // ✅ Your damage (negative = damage, positive = heal)
        public int rivalReceivedDamage;         // ✅ Rival's damage
        public int playerCurrentHearts;         // ✅ NEW! Your hearts BEFORE damage
        public int rivalCurrentHearts;          // ✅ NEW! Rival's hearts BEFORE damage

        // ROUND_ENDED
        public string winner;  // Winner's public key (null for tie)
        public int player1Hearts;
        public int player2Hearts;

        // GAME_ENDED
        public float finalPot;
        public float rakeAmount;
        public float winnerPayout;

        // PLAYER_DISCONNECTED
        public string disconnectedPlayer;  // Disconnected player's public key
        public string disconnectedRole;    // ⭐ NEW: "PLAYER_1" or "PLAYER_2"
    }

    // --- GAME START ---
    [Serializable]
    public class GameStartData
    {
        public string matchId;
    }

    // --- RELIC SELECTION ---
    [Serializable]
    public class RelicSelectData
    {
        public string gameId;
        public string relicType;  // As string (e.g. "FAST_HAND")
    }

    // --- CARD PLAYING ---
    [Serializable]
    public class CardPlayData
    {
        public string gameId;
        public string cardId;  // e.g., "HEARTS_7" - position set at lock time
    }

    [Serializable]
    public class CardSwapData
    {
        public string gameId;
        // cardIds is optional - not needed since entire hand swaps
    }

    [Serializable]
    public class CardLockData
    {
        public string gameId;
        public string[] cardOrder;  // Final order of cards for reveal
    }

    // --- BETTING ---
    [Serializable]
    public class BettingActionData
    {
        public string gameId;
        public string action;  // "REVEAL", "RAISE", "CALL", "FOLD"
        public float amount;   // For RAISE only
    }

    // --- CLIENT READY ---
    [Serializable]
    public class ClientReadyData
    {
        public string gameId;
    }

    // ⭐ NEW: FORFEIT
    [Serializable]
    public class ForfeitData
    {
        public string gameId;
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // HELPER METHODS
    // ═══════════════════════════════════════════════════════════════════════════════

    private string CreateMessageJson(string type, object data = null)
    {
        if (data != null)
        {
            string dataJson = JsonUtility.ToJson(data);
            return $"{{\"type\":\"{type}\",\"data\":{dataJson}}}";
        }
        else
        {
            return $"{{\"type\":\"{type}\"}}";
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // CARD CONVERSION HELPERS (STATIC)
    // ═══════════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// Converts server Card to local CardDictionary.Card
    /// </summary>
    public static CardDictionary.Card ConvertServerCard(Card serverCard)
    {
        // ✅ Handle null server cards
        if (serverCard == null)
        {
            Debug.LogWarning("Server card is null! Creating blank card.");
            return new CardDictionary.Card(CardDictionary.Ranks.Blank, CardDictionary.Suits.Hearts);
        }

        // ✅ Handle BLANK cards from server
        if (serverCard.rank == "BLANK" || serverCard.suit == "BLANK")
        {
            Debug.Log("Server sent BLANK card - converting to local blank");
            return new CardDictionary.Card(CardDictionary.Ranks.Blank, CardDictionary.Suits.Hearts);
        }

        return CardDictionary.convertServerCardToLocalCard(serverCard.rank, serverCard.suit);
    }

    /// <summary>
    /// Converts array of server Cards to local CardDictionary.Card array
    /// </summary>
    public static CardDictionary.Card[] ConvertServerCards(Card[] serverCards)
    {
        if (serverCards == null || serverCards.Length == 0)
        {
            return new CardDictionary.Card[0];
        }

        CardDictionary.Card[] localCards = new CardDictionary.Card[serverCards.Length];

        for (int i = 0; i < serverCards.Length; i++)
        {
            localCards[i] = ConvertServerCard(serverCards[i]);
        }

        return localCards;
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // DEBUG / TESTING
    // ═══════════════════════════════════════════════════════════════════════════════

    private async Task keyTester()
    {
        if (!Application.isPlaying)
        {
            return;
        }

        var kb = Keyboard.current;

        if (kb != null)
        {
            if (kb.zKey.wasPressedThisFrame)
            {
            }

            if (kb.qKey.wasPressedThisFrame)
            {
                string pubKey = await GetDoleroWalletPublicKey();
                Debug.Log("Public Key is" + pubKey);
            }


            if (kb.wKey.wasPressedThisFrame)
            {
                string privkey = await GetDoleroWalletPrivateKey();
                Debug.Log("private Key is" + privkey);
            }

            if (kb.eKey.wasPressedThisFrame)
            {
                Debug.Log("Balance is");
                Debug.Log(await GetDoleroWalletBalance());
            }

        }
    }
}
