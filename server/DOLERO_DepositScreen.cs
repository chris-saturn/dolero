using DG.Tweening;
using Org.BouncyCastle.Pqc.Crypto.Lms;
using TMPro;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;
using ZXing;
using ZXing.QrCode;



public class DOLERO_DepositScreen : MonoBehaviour
{
    // Start is called once before the first execution of Update after the MonoBehaviour is created

    public bool isActive = false;

    string doleroWallet_PubKey = "DOLERO_WALLET_PUBKEY_PLACEHOLDER";
    string doleroWallet_PriKey = "DOLERO_WALLET_PRIKEY_PLACEHOLDER";
    float doleroWallet_Balance = 0.0f;

    [SerializeField] GameObject Backdrop;

    [SerializeField] GameObject Screen01; //menu
    [SerializeField] TextMeshProUGUI Screen01_Address; //menu
    [SerializeField] TextMeshProUGUI Screen01_Balance; //menu

    [SerializeField] GameObject Screen02;
    [SerializeField] TextMeshProUGUI Screen02_Address; //menu
    [SerializeField] Image Screen02_Address_QRTexture; //menu
    [SerializeField] TextMeshProUGUI Screen02_Balance; //menu

    [SerializeField] GameObject Screen03;
    [SerializeField] TextMeshProUGUI Screen03_Balance;
    [SerializeField] TMP_InputField Screen03_Amount;
    [SerializeField] TMP_InputField Screen03_TargetAddress;

    public static DOLERO_DepositScreen Instance { get; private set; }

    void Awake()
    {
        /*
        if (Instance != null && Instance != this)
        {
            Debug.Log("removing duplicate DOLERO_DepositScreen instance");
            Destroy(this.gameObject);
            return;
        }

        Instance = this;
        DontDestroyOnLoad(this.gameObject);
        */
    }

    void Update()
    {
        keyTester();
    }

    private void keyTester()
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
                showWalletInfo();
            }


            if (kb.xKey.wasPressedThisFrame)
            {
                hideAll();
            }

        }
    }

    public async void initWalletInfo()
    {
        doleroWallet_PubKey = await DOLERO_ServerComunicator.Instance.GetDoleroWalletPublicKey();
        doleroWallet_PriKey = await DOLERO_ServerComunicator.Instance.GetDoleroWalletPrivateKey();
        doleroWallet_Balance = await DOLERO_ServerComunicator.Instance.GetDoleroWalletBalance();
    }

    public async void updateDoleroWalletBalance()
    {
        doleroWallet_Balance = await DOLERO_ServerComunicator.Instance.GetDoleroWalletBalance();
    }

    public async void showWalletInfo()
    {
        //initWalletInfo();
        Backdrop.SetActive(true);

        Screen01.SetActive(true);

        Screen01_Address.text = "Requesting...";

        DOVirtual.DelayedCall(1f, () =>
        {
            updateDataOnScreens();

        });

    }

    string pubkey;
    string privkey;
    float balance;


    private void updateText()
    {
        // Update Screen 01
        Screen01_Address.text = trimText(pubkey, 10, true);
        Screen01_Balance.text = balance.ToString("F2"); // Format with 2 decimals

        // Update Screen 02
        Screen02_Address.text = trimText(pubkey, 10, true);
        Screen02_Balance.text = balance.ToString("F2");

        // Update Screen 03
        Screen03_Balance.text = balance.ToString("F2");

        // Generate and display QR code (with memory management)
        UpdateQRCode(pubkey);
    }
    private async void updateDataOnScreens()
    {
        try
        {
            DOLERO_ServerComunicator SC = DOLERO_ServerComunicator.Instance;

            // Fetch wallet data
            pubkey = await SC.GetDoleroWalletPublicKey();
            privkey = await SC.GetDoleroWalletPrivateKey();
            balance = await SC.GetDoleroWalletBalance();

            // Validate data
            if (string.IsNullOrEmpty(pubkey))
            {
                Debug.LogError("Failed to retrieve wallet public key");
                displayToast("Error loading wallet data");
                return;
            }

            // Update Screen 01
            Screen01_Address.text = trimText(pubkey, 10, true);
            Screen01_Balance.text = balance.ToString("F2"); // Format with 2 decimals

            // Update Screen 02
            Screen02_Address.text = trimText(pubkey, 10, true);
            Screen02_Balance.text = balance.ToString("F2");

            // Update Screen 03
            Screen03_Balance.text = balance.ToString("F2");

            // Generate and display QR code (with memory management)
            UpdateQRCode(pubkey);
        }
        catch (System.Exception e)
        {
            Debug.LogError($"Error updating screens: {e.Message}");
            displayToast("Failed to load wallet data");
        }
    }

    public void onScreen01_DepositButtonPressed()
    {
        Screen01.SetActive(false);
        Screen02.SetActive(true);
    }

    public void onScreen01_WithdrawButtonPressed()
    {
        Screen01.SetActive(false);
        Screen03.SetActive(true);
    }

    public void onScreen01_CopyAddressButtonPressed()
    {
        copyToClipboard(pubkey);
        displayToast("Address copied to clipboard");
    }

    public void copyToClipboard(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            Debug.LogWarning("Attempted to copy null or empty text to clipboard");
            return;
        }

        GUIUtility.systemCopyBuffer = text;
        Debug.Log($"Copied to clipboard: {text}");
    }

    public void displayToast(string message, bool isLongDuration = false)
    {
#if UNITY_ANDROID && !UNITY_EDITOR
    try
    {
        // Get the Unity Player activity (current Android activity)
        AndroidJavaClass unityPlayer = new AndroidJavaClass("com.unity3d.player.UnityPlayer");
        AndroidJavaObject currentActivity = unityPlayer.GetStatic<AndroidJavaObject>("currentActivity");
        
        // Get the application context
        AndroidJavaObject context = currentActivity.Call<AndroidJavaObject>("getApplicationContext");
        
        // Run on UI thread (required for toast)
        currentActivity.Call("runOnUiThread", new AndroidJavaRunnable(() =>
        {
            // Create Toast
            // Toast.LENGTH_SHORT = 0, Toast.LENGTH_LONG = 1
            int duration = isLongDuration ? 1 : 0;
            
            AndroidJavaObject toast = new AndroidJavaClass("android.widget.Toast")
                .CallStatic<AndroidJavaObject>("makeText", context, message, duration);
            
            // Show the toast
            toast.Call("show");
        }));
        
        Debug.Log($"Toast displayed: {message}");
    }
    catch (System.Exception e)
    {
        Debug.LogError($"Failed to display Android toast: {e.Message}");
    }
#else
        // Fallback for editor and other platforms
        Debug.Log($"[TOAST] {message}");
#endif
    }

    public void onScreen01_BackButtonPressed()
    {
        hideAll();
    }

    public void onScreen02_CopyAddressButtonPressed()
    {
        copyToClipboard(pubkey);
        displayToast("Address copied to clipboard");
    }

    public void onScreen02_RefreshBalanceButtonPressed()
    {
        updateDataOnScreens();
    }


    public void onScreen02_BackButtonPressed()
    {
        Screen02.SetActive(false);
        Screen01.SetActive(true);
        updateText();
    }
    public void onScreen03_WithdrawbuttonPressed()
    {

        if(string.IsNullOrEmpty(Screen03_Amount.text) || string.IsNullOrEmpty(Screen03_TargetAddress.text))
        {
            displayToast("Please fill in all fields");
            return;
        }

        DOLERO_ServerComunicator SC = DOLERO_ServerComunicator.Instance;

        hideAll();
    }
    public void onScreen03_BackButtonPressed()
    {
        Screen03.SetActive(false);
        Screen01.SetActive(true);
        updateText();
    }

    public void hideAll()
    {
        Backdrop.SetActive(false);
        Screen01.SetActive(false);
        Screen02.SetActive(false);
        Screen03.SetActive(false);
    }

    public void onDoleroWalletResponse(bool success, string tx, string reason, float amount, string tadress)
    {
        if (success)
        {
            displayToast($"Withdrawal of {amount} DOLERO to {trimText(tadress, 5, true)} successful! TX: {trimText(tx, 10, true)}", true);
        }
        else
        {
            displayToast($"Withdrawal failed: {reason}", true);
        }
    }

    void Start()
    {
        DOLERO_ServerComunicator.Instance.OnDoleroWalletWithdrawalResponse += onDoleroWalletResponse; 
    }
    
    void OnDestroy()
    {
        // Unsubscribe to prevent memory leaks
        if (DOLERO_ServerComunicator.Instance != null)
        {
            DOLERO_ServerComunicator.Instance.OnDoleroWalletWithdrawalResponse -= onDoleroWalletResponse;
        }
    }


    //utils
    public string trimText(string text, int desiredLength, bool addEllipsis = true)
    {
        // Handle null or empty text
        if (string.IsNullOrEmpty(text))
        {
            return string.Empty;
        }

        // Handle invalid desired length
        if (desiredLength <= 0)
        {
            Debug.LogWarning("Desired length must be greater than 0");
            return string.Empty;
        }

        // If text is already shorter than or equal to desired length, return as is
        if (text.Length <= desiredLength)
        {
            return text;
        }

        // Trim the text
        if (addEllipsis)
        {
            // Reserve space for ellipsis
            int ellipsisLength = 3; // "..."

            if (desiredLength <= ellipsisLength)
            {
                // If desired length is too short for ellipsis, just return ellipsis
                return "...".Substring(0, desiredLength);
            }

            // Trim and add ellipsis
            return text.Substring(0, desiredLength - ellipsisLength) + "...";
        }
        else
        {
            // Trim without ellipsis
            return text.Substring(0, desiredLength);
        }
    }

    private Texture2D cachedQRTexture;
    private Sprite cachedQRSprite;

    public Texture2D generateQrTextureFromString(string text, int width = 256, int height = 256)
    {
        try
        {
            BarcodeWriter writer = new BarcodeWriter
            {
                Format = BarcodeFormat.QR_CODE,
                Options = new QrCodeEncodingOptions
                {
                    Height = height,
                    Width = width,
                    Margin = 1,
                    CharacterSet = "UTF-8"
                }
            };

            Color32[] pixels = writer.Write(text);
            Texture2D qrTexture = new Texture2D(width, height, TextureFormat.RGBA32, false);
            qrTexture.SetPixels32(pixels);
            qrTexture.Apply();

            return qrTexture;
        }
        catch (System.Exception e)
        {
            Debug.LogError($"QR Generation Error: {e.Message}");
            return null;
        }
    }

    private void UpdateQRCode(string address)
    {
        // Clean up old texture and sprite to prevent memory leak
        if (cachedQRSprite != null)
        {
            Destroy(cachedQRSprite);
            cachedQRSprite = null;
        }

        if (cachedQRTexture != null)
        {
            Destroy(cachedQRTexture);
            cachedQRTexture = null;
        }

        // Generate new QR code
        cachedQRTexture = generateQrTextureFromString(address, 256, 256);

        if (cachedQRTexture != null)
        {
            // Create sprite from texture
            cachedQRSprite = Sprite.Create(
                cachedQRTexture,
                new Rect(0, 0, 256, 256),
                new Vector2(0.5f, 0.5f),
                100f // Pixels per unit
            );

            // Assign to UI
            Screen02_Address_QRTexture.sprite = cachedQRSprite;
        }
        else
        {
            Debug.LogError("Failed to generate QR code texture");
        }
    }

    private void OnDestroy()
    {
        // Prevent memory leaks
        if (cachedQRSprite != null)
        {
            Destroy(cachedQRSprite);
        }

        if (cachedQRTexture != null)
        {
            Destroy(cachedQRTexture);
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════════
    // SOLANA ADDRESS VALIDATION
    // ═══════════════════════════════════════════════════════════════════════════════

    /// <summary>
    /// Validates if a string is a valid Solana wallet address
    /// Checks Base58 encoding and proper length (32 bytes decoded)
    /// </summary>
    /// <param name="address">The address string to validate</param>
    /// <returns>True if valid Solana address, false otherwise</returns>
    public static bool isValidSolAddress(string address)
    {
        // Check for null or empty
        if (string.IsNullOrEmpty(address))
        {
            return false;
        }

        // Solana addresses are typically 32-44 characters in Base58
        if (address.Length < 32 || address.Length > 44)
        {
            return false;
        }

        // Check if contains only valid Base58 characters
        // Base58 alphabet: 123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz
        // (excludes 0, O, I, l to avoid confusion)
        const string base58Chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

        foreach (char c in address)
        {
            if (base58Chars.IndexOf(c) == -1)
            {
                return false;
            }
        }

        // Try to decode from Base58 and check if it's 32 bytes
        try
        {
            byte[] decoded = DecodeBase58(address);

            // Solana public keys must be exactly 32 bytes
            if (decoded == null || decoded.Length != 32)
            {
                return false;
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Decodes a Base58 string to bytes
    /// Used internally by isValidSolAddress
    /// </summary>
    private static byte[] DecodeBase58(string input)
    {
        const string alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
        System.Numerics.BigInteger result = 0;

        for (int i = 0; i < input.Length; i++)
        {
            int digit = alphabet.IndexOf(input[i]);
            if (digit < 0)
            {
                throw new System.FormatException("Invalid Base58 character: " + input[i]);
            }

            result = result * 58 + digit;
        }

        // Convert to byte array
        byte[] bytes = result.ToByteArray();

        // BigInteger is little-endian, reverse to big-endian
        System.Array.Reverse(bytes);

        // Count leading zeros in the original string
        int leadingZeros = 0;
        for (int i = 0; i < input.Length && input[i] == '1'; i++)
        {
            leadingZeros++;
        }

        // Add leading zero bytes
        if (leadingZeros > 0)
        {
            byte[] withLeadingZeros = new byte[bytes.Length + leadingZeros];
            System.Array.Copy(bytes, 0, withLeadingZeros, leadingZeros, bytes.Length);
            return withLeadingZeros;
        }

        return bytes;
    }



}
