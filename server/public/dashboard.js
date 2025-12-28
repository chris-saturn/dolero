// DOLERO Dashboard - Real-Time WebSocket Client

// Global state
let ws = null;
let mySocketId = null;
let currentUser = null; // { username, roleName, permissions }
let currentAction = null;
let metricsData = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;
let editingUserId = null;
let editingRoleId = null;
let usersData = [];
let rolesData = [];

// Get WebSocket URL (same server, same port as dashboard)
function getWebSocketURL() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.hostname;
    // Use same port as the webpage (no explicit port for production)
    // For local dev: ws://localhost:8080, for Render: wss://dolero-live.onrender.com
    if (window.location.port) {
        return `${protocol}//${host}:${window.location.port}`;
    }
    return `${protocol}//${host}`;
}

// Connect to dashboard
async function connectDashboard() {
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;
    
    if (!username || !password) {
        showError('loginError', 'Please enter username and password');
        return;
    }
    
    // Store credentials temporarily
    window.loginCredentials = { username, password };
    initWebSocket();
}

// Get client IP (best effort)
async function getClientIP() {
    try {
        // Try to get IP from ipify API
        const response = await fetch('https://api.ipify.org?format=json');
        const data = await response.json();
        return data.ip;
    } catch (error) {
        // Fallback to 'unknown' if can't get IP
        return 'unknown';
    }
}

// Initialize WebSocket connection
function initWebSocket() {
    const url = getWebSocketURL();
    console.log('Connecting to:', url);
    
    ws = new WebSocket(url);
    
    ws.onopen = async () => {
        console.log('WebSocket connected!');
        updateConnectionStatus(true);
        
        // Get client IP
        const clientIP = await getClientIP();
        console.log('Client IP:', clientIP);
        
        // Authenticate with username + password
        sendMessage({
            type: 'DASHBOARD_AUTH',
            data: {
                username: window.loginCredentials.username,
                password: window.loginCredentials.password,
                ip: clientIP
            }
        });
    };
    
    ws.onmessage = (event) => {
        try {
            const message = JSON.parse(event.data);
            handleMessage(message);
        } catch (error) {
            console.error('Error parsing message:', error);
        }
    };
    
    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        showNotification('Connection error', 'error');
    };
    
    ws.onclose = () => {
        console.log('WebSocket disconnected');
        updateConnectionStatus(false);
        
        // Attempt reconnection
        if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
            reconnectAttempts++;
            setTimeout(() => {
                console.log(`Reconnection attempt ${reconnectAttempts}...`);
                initWebSocket();
            }, 3000 * reconnectAttempts);
        }
    };
}

// Send message to server
function sendMessage(message) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
    } else {
        console.error('WebSocket not connected');
        showNotification('Not connected to server', 'error');
    }
}

// Handle incoming messages
function handleMessage(message) {
    console.log('Received:', message.type);
    
    switch (message.type) {
        case 'DASHBOARD_AUTH_SUCCESS':
            handleAuthSuccess(message);
            break;
        case 'DASHBOARD_AUTH_FAILED':
            handleAuthFailed(message);
            break;
        case 'METRICS_UPDATE':
            handleMetricsUpdate(message);
            break;
        case 'CONFIG_UPDATE':
            handleConfigUpdate(message);
            break;
        case 'WEB3_WALLETS_DATA':
            updateWeb3WalletsUI(message.data);
            break;
        case 'ADMIN_ACTION_COMPLETE':
            handleActionComplete(message);
            break;
        case 'SECURITY_STATS':
            handleSecurityStats(message);
            break;
        case 'SECURITY_ALERT':
            handleSecurityAlert(message);
            break;
        case 'SECURITY_EVENT':
            handleSecurityEvent(message);
            break;
        case 'MATCHMAKING_EVENT':
            handleMatchmakingEvent(message);
            break;
        case 'GAME_EVENT':
            handleGameEvent(message);
            break;
        case 'PLAYER_EVENT':
            handlePlayerEvent(message);
            break;
        case 'CONNECTION_EVENT':
            handleConnectionEvent(message);
            break;
        case 'USERS_DATA':
            handleUsersData(message);
            break;
        case 'ROLES_DATA':
            handleRolesData(message);
            break;
        case 'ACTIVITY_LOGS':
            handleActivityLogs(message);
            break;
        case 'USER_CREATED':
        case 'USER_UPDATED':
        case 'USER_DELETED':
        case 'ROLE_CREATED':
        case 'ROLE_UPDATED':
        case 'ROLE_DELETED':
            // Refresh lists
            requestUsers();
            requestRoles();
            requestActivityLogs();
            showNotification('Action completed!', 'success');
            break;
        case 'RBAC_EVENT':
            // Real-time RBAC event from server
            requestUsers();
            requestRoles();
            requestActivityLogs();
            break;
        case 'ERROR':
            showNotification(message.error || 'An error occurred', 'error');
            break;
    }
}

// Handle successful authentication
function handleAuthSuccess(message) {
    console.log('Dashboard authenticated!');
    reconnectAttempts = 0;
    
    // Parse data if it's a string
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    mySocketId = data.socketId;
    currentUser = data.user;
    
    // Clear login credentials
    delete window.loginCredentials;
    
    // Hide login modal, show dashboard
    document.getElementById('loginModal').classList.remove('active');
    document.getElementById('dashboard').classList.remove('hidden');
    
    // Update header with user info
    document.getElementById('currentUsername').textContent = currentUser.username;
    document.getElementById('currentRole').textContent = currentUser.roleName;
    
    showNotification(`Welcome, ${currentUser.username}! (${currentUser.roleName})`, 'success');
    
    // Update UI based on permissions
    updateUIForPermissions();
    
    // Request initial metrics
    requestMetrics();
    
    // Request Web3 wallets data
    requestWeb3Wallets();
    
    // Start uptime counter
    startUptimeCounter();
}

// Update UI based on user permissions
function updateUIForPermissions() {
    if (!currentUser) return;
    
    const permissions = currentUser.permissions;
    
    // Hide tabs user doesn't have permission for
    hideTabIfNoPermission('security', permissions.includes('view:security'));
    hideTabIfNoPermission('access', permissions.includes('manage:users') || permissions.includes('manage:roles'));
    hideTabIfNoPermission('params', permissions.includes('config:view'));
    
    console.log('Permissions loaded:', permissions);
}

// Hide tab button if no permission
function hideTabIfNoPermission(tabName, hasPermission) {
    const tabButton = document.querySelector(`[data-tab="${tabName}"]`);
    if (tabButton && !hasPermission) {
        tabButton.style.display = 'none';
    }
}

// Handle failed authentication
function handleAuthFailed(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    let errorMsg = data.reason || 'Invalid password';
    
    // Add retry time if available
    if (data.retryAfter) {
        const minutes = Math.ceil(data.retryAfter / 60);
        errorMsg += ` (${minutes > 1 ? minutes + ' minutes' : data.retryAfter + ' seconds'})`;
    }
    
    showError('loginError', errorMsg);
}

// Request metrics from server
function requestMetrics() {
    sendMessage({
        type: 'REQUEST_METRICS'
    });
}

// Handle metrics update
function handleMetricsUpdate(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    metricsData = data;
    updateDashboard(data);
    document.getElementById('lastUpdate').textContent = `Last update: ${new Date().toLocaleTimeString()}`;
}

// Handle config update
function handleConfigUpdate(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    updateConfigUI(data.config);
    showNotification(`Config updated: ${data.key}`, 'success');
}

// Handle admin action complete
function handleActionComplete(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    showNotification(`✅ ${data.action} completed! Affected: ${data.affected}`, 'success');
    requestMetrics(); // Refresh metrics
}

// Update dashboard with metrics
function updateDashboard(metrics) {
    // Header stats
    document.getElementById('headerActiveGames').textContent = metrics.activeGames || 0;
    document.getElementById('headerConnections').textContent = `${metrics.activeConnections || 0}/${metrics.maxConnections || 1000}`;
    
    // Overview metrics
    document.getElementById('activeConnections').textContent = metrics.activeConnections || 0;
    document.getElementById('peakConnections').textContent = metrics.peakConcurrentConnections || 0;
    document.getElementById('totalConnections').textContent = metrics.totalConnectionsEver || 0;
    document.getElementById('messagesReceived').textContent = metrics.messagesReceived || 0;
    document.getElementById('activeGames').textContent = metrics.activeGames || 0;
    
    // Memory usage
    if (metrics.memoryUsage && metrics.memoryUsage.heapUsed) {
        const memoryMB = (metrics.memoryUsage.heapUsed / 1024 / 1024).toFixed(2);
        document.getElementById('memoryUsage').textContent = `${memoryMB} MB`;
    }
    
    // Update matchmaking queues
    updateMatchmakingQueues(metrics.matchmakingQueues);
    
    // Update players tab
    updatePlayersList(metrics);
    
    // Update config if available
    if (metrics.config) {
        updateConfigUI(metrics.config);
    }
}

// Update matchmaking queues display
function updateMatchmakingQueues(queues) {
    const matchmakingList = document.getElementById('matchmakingList');
    
    if (!queues || (Array.isArray(queues) && queues.length === 0) || (queues instanceof Map && queues.size === 0) || Object.keys(queues).length === 0) {
        matchmakingList.innerHTML = '<div class="empty-state">No players in queue</div>';
        return;
    }
    
    // Convert to array if it's an object/Map
    let queueArray = [];
    if (queues instanceof Map) {
        queueArray = Array.from(queues.entries());
    } else if (typeof queues === 'object') {
        queueArray = Object.entries(queues);
    }
    
    let html = '';
    let totalInQueue = 0;
    
    queueArray.forEach(([tableType, players]) => {
        if (players && players.length > 0) {
            totalInQueue += players.length;
            html += `
                <div class="queue-section">
                    <h4>🎲 ${tableType} Table</h4>
                    <div class="queue-count">${players.length} player${players.length !== 1 ? 's' : ''} waiting</div>
                    <div class="queue-players">
                        ${players.map(p => `
                            <div class="queue-player">
                                <span class="player-key">${p.playerPublicKey ? p.playerPublicKey.substring(0, 8) + '...' : 'Unknown'}</span>
                                <span class="queue-time">${p.requestTime ? formatTimeSince(new Date(p.requestTime).getTime()) : ''}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        }
    });
    
    if (totalInQueue === 0) {
        matchmakingList.innerHTML = '<div class="empty-state">No players in queue</div>';
    } else {
        matchmakingList.innerHTML = html;
    }
}

// Format time since timestamp
function formatTimeSince(timestamp) {
    const seconds = Math.floor((Date.now() - timestamp) / 1000);
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ago`;
}

// Update players list
function updatePlayersList(metrics) {
    const playersList = document.getElementById('playersList');
    const totalConns = document.getElementById('totalConnectionsPlayers');
    const loggedIn = document.getElementById('loggedInPlayers');
    
    totalConns.textContent = metrics.activeConnections || 0;
    loggedIn.textContent = metrics.loggedInPlayers || 0;
    
    // Note: Full player list would come from a dedicated event
    // For now, show placeholder
    if (metrics.activeConnections > 0) {
        playersList.innerHTML = `
            <div class="player-item">
                <span class="player-status">🟢</span>
                <div class="player-details">
                    <div class="player-key">Players connected: ${metrics.activeConnections}</div>
                    <div class="player-socket">Use TUI for detailed player list</div>
                </div>
            </div>
        `;
    } else {
        playersList.innerHTML = '<div class="empty-state">No active connections</div>';
    }
}

// Update config UI
function updateConfigUI(config) {
    // Server state
    const stateOnline = document.getElementById('stateOnline');
    const stateMaintenance = document.getElementById('stateMaintenance');
    
    if (config.MAINTENANCE_MODE) {
        stateOnline.classList.remove('active');
        stateMaintenance.classList.add('active');
    } else {
        stateOnline.classList.add('active');
        stateMaintenance.classList.remove('active');
    }
    
    // Checkboxes
    document.getElementById('allowDuplicateWallets').checked = config.ALLOW_DUPLICATE_WALLETS;
    document.getElementById('anti21Protection').checked = config.ANTI_21_PROTECTION;
    document.getElementById('enforceHeartLimit').checked = config.ENFORCE_LIVE_LIMIT;
    document.getElementById('verboseLogging').checked = config.VERBOSE_LOGGING;
    document.getElementById('logClientMessages').checked = config.LOG_CLIENT_MESSAGES;
    document.getElementById('logPingPong').checked = config.LOG_PING_PONG;
    
    // Solana Network Dropdown
    if (config.SOLANA_NETWORK) {
        document.getElementById('solanaNetwork').value = config.SOLANA_NETWORK;
        updateNetworkBadge(config.SOLANA_NETWORK);
    }
}

// Update network badge in header
function updateNetworkBadge(network) {
    const networkBadge = document.getElementById('networkBadge');
    const networkIcon = document.getElementById('networkIcon');
    const networkName = document.getElementById('networkName');
    
    // Remove all network classes
    networkBadge.classList.remove('mainnet', 'devnet', 'testnet');
    
    // Update based on network
    switch(network) {
        case 'mainnet':
            networkIcon.textContent = '🔴';
            networkName.textContent = 'MAINNET';
            networkBadge.classList.add('mainnet');
            networkBadge.title = 'MAINNET - Real SOL transactions';
            break;
        case 'testnet':
            networkIcon.textContent = '🟡';
            networkName.textContent = 'TESTNET';
            networkBadge.classList.add('testnet');
            networkBadge.title = 'TESTNET - Test network';
            break;
        case 'devnet':
        default:
            networkIcon.textContent = '🟢';
            networkName.textContent = 'DEVNET';
            networkBadge.classList.add('devnet');
            networkBadge.title = 'DEVNET - Development network';
            break;
    }
}

// Update config value
function updateConfig(param, value) {
    sendMessage({
        type: 'ADMIN_SET_CONFIG',
        data: {
            param,
            value,
            password: prompt('Enter admin password:')
        }
    });
}

// Update Solana Network
function updateSolanaNetwork(network) {
    const warnings = {
        mainnet: '⚠️ You are switching to MAINNET! All transactions will use REAL SOL. Are you sure?',
        testnet: 'Switching to Testnet. All transactions will use test SOL.',
        devnet: 'Switching to Devnet. All transactions will use test SOL.'
    };

    const networkWarning = document.getElementById('networkWarning');
    const warningText = document.getElementById('warningText');

    // Show warning
    if (network === 'mainnet') {
        const confirmed = confirm(warnings[network]);
        if (!confirmed) {
            // Reset dropdown to current value
            document.getElementById('solanaNetwork').value = currentConfig.SOLANA_NETWORK || 'devnet';
            return;
        }
    }

    // Update network badge immediately for better UX
    updateNetworkBadge(network);

    // Update config
    sendMessage({
        type: 'ADMIN_SET_CONFIG',
        data: {
            param: 'SOLANA_NETWORK',
            value: network,
            password: prompt('Enter admin password:')
        }
    });

    // Show warning message
    warningText.textContent = warnings[network];
    networkWarning.style.display = 'block';
    networkWarning.style.background = network === 'mainnet' ? '#ff4444' : '#ff8800';

    setTimeout(() => {
        networkWarning.style.display = 'none';
    }, 5000);
}

// Request Web3 Wallets Data
function requestWeb3Wallets() {
    sendMessage({
        type: 'REQUEST_WEB3_WALLETS'
    });
}

// Toggle Web3 Operations
function toggleWeb3Operations(enabled) {
    sendMessage({
        type: 'ADMIN_SET_CONFIG',
        data: {
            param: 'WEB3_OPERATIONS_ENABLED',
            value: enabled,
            password: prompt('Enter admin password:')
        }
    });
}

// Update Web3 Wallets UI
function updateWeb3WalletsUI(data) {
    if (!data) return;

    // Update Web3 Operations toggle
    const web3Toggle = document.getElementById('web3OperationsEnabled');
    if (web3Toggle) {
        web3Toggle.checked = data.web3Enabled || false;
    }

    // Update Operations Wallet
    if (data.operationsWallet) {
        document.getElementById('operationsPublicKey').textContent = data.operationsWallet.publicKey || 'Not available';
        document.getElementById('operationsPrivateKey').textContent = '••••••••'; // Hidden by default
        document.getElementById('operationsPrivateKey').dataset.fullKey = data.operationsWallet.privateKey || '';
        document.getElementById('operationsPrivateKey').classList.add('hidden-key');
        document.getElementById('operationsBalance').textContent = `${(data.operationsWallet.balance || 0).toFixed(4)} SOL`;
        
        // Show warning if balance is low
        if (data.operationsWallet.balance < 0.1) {
            document.getElementById('operationsBalance').style.color = 'var(--accent-danger)';
        } else {
            document.getElementById('operationsBalance').style.color = 'var(--accent-success)';
        }
    }

    // Update Treasury Wallet
    if (data.treasuryWallet) {
        document.getElementById('treasuryPublicKey').textContent = data.treasuryWallet.publicKey || 'Not available';
        document.getElementById('treasuryPrivateKey').textContent = '••••••••'; // Hidden by default
        document.getElementById('treasuryPrivateKey').dataset.fullKey = data.treasuryWallet.privateKey || '';
        document.getElementById('treasuryPrivateKey').classList.add('hidden-key');
        document.getElementById('treasuryBalance').textContent = `${(data.treasuryWallet.balance || 0).toFixed(4)} SOL`;
    }
}

// Toggle Private Key Visibility (with admin password)
function togglePrivateKey(elementId) {
    const element = document.getElementById(elementId);
    const toggleBtn = document.getElementById(elementId + 'Toggle');
    
    if (element.classList.contains('hidden-key')) {
        // Ask for admin password before revealing
        const password = prompt('⚠️ WARNING: You are about to view a private key!\n\nThis should ONLY be done in secure environments.\n\nEnter admin password to reveal:');
        
        if (!password) {
            return; // User cancelled
        }
        
        // TODO: In production, verify password against server
        // For now, just show a warning
        
        // Show the key
        element.classList.remove('hidden-key');
        element.textContent = element.dataset.fullKey || '••••••••';
        toggleBtn.textContent = '🙈';
        
        // Auto-hide after 30 seconds for security
        setTimeout(() => {
            if (!element.classList.contains('hidden-key')) {
                element.classList.add('hidden-key');
                element.textContent = '••••••••';
                toggleBtn.textContent = '👁️';
                console.log('Private key auto-hidden after 30 seconds');
            }
        }, 30000);
        
    } else {
        // Hide the key
        element.classList.add('hidden-key');
        element.textContent = '••••••••';
        toggleBtn.textContent = '👁️';
    }
}

// Copy to Clipboard
function copyToClipboard(elementId) {
    const element = document.getElementById(elementId);
    const text = element.dataset.fullKey || element.textContent;
    
    navigator.clipboard.writeText(text).then(() => {
        // Show temporary success message
        const originalText = element.textContent;
        element.textContent = '✅ Copied!';
        setTimeout(() => {
            if (element.classList.contains('hidden-key')) {
                element.textContent = '••••••••';
            } else {
                element.textContent = text;
            }
        }, 1500);
    }).catch(err => {
        console.error('Failed to copy:', err);
        alert('Failed to copy to clipboard');
    });
}

// Update Treasury Wallet
function updateTreasuryWallet() {
    const publicKey = document.getElementById('newTreasuryPublicKey').value.trim();
    const privateKey = document.getElementById('newTreasuryPrivateKey').value.trim();
    const password = document.getElementById('treasuryUpdatePassword').value;

    if (!publicKey || !privateKey) {
        alert('Please enter both public and private keys');
        return;
    }

    if (!password) {
        alert('Admin password is required');
        return;
    }

    if (!confirm('Are you sure you want to update the treasury wallet? This will change where rake is sent.')) {
        return;
    }

    sendMessage({
        type: 'UPDATE_TREASURY_WALLET',
        data: {
            publicKey,
            privateKey,
            password
        }
    });

    // Clear form
    document.getElementById('newTreasuryPublicKey').value = '';
    document.getElementById('newTreasuryPrivateKey').value = '';
    document.getElementById('treasuryUpdatePassword').value = '';
}

// Update connection status indicator
function updateConnectionStatus(connected) {
    const statusIndicator = document.getElementById('connectionStatus');
    const statusText = document.getElementById('connectionText');
    
    if (connected) {
        statusIndicator.className = 'status-indicator connected';
        statusText.textContent = 'Connected';
    } else {
        statusIndicator.className = 'status-indicator disconnected';
        statusText.textContent = 'Disconnected';
    }
}

// Tab switching
document.addEventListener('DOMContentLoaded', () => {
    const tabButtons = document.querySelectorAll('.tab-button');
    const tabPanes = document.querySelectorAll('.tab-pane');
    
    tabButtons.forEach(button => {
        button.addEventListener('click', () => {
            const targetTab = button.dataset.tab;
            
            // Remove active class from all
            tabButtons.forEach(btn => btn.classList.remove('active'));
            tabPanes.forEach(pane => pane.classList.remove('active'));
            
            // Add active class to current
            button.classList.add('active');
            document.getElementById(`${targetTab}-tab`).classList.add('active');
            
            // Load security stats when security tab is opened
            if (targetTab === 'security') {
                requestSecurityStats();
            }
            
            // Load RBAC data when access tab is opened
            if (targetTab === 'access') {
                requestUsers();
                requestRoles();
                requestActivityLogs();
            }
        });
    });
    
    // Server state toggle
    const stateOnline = document.getElementById('stateOnline');
    const stateMaintenance = document.getElementById('stateMaintenance');
    
    stateOnline.addEventListener('click', () => {
        if (!stateOnline.classList.contains('active')) {
            updateConfig('MAINTENANCE_MODE', false);
        }
    });
    
    stateMaintenance.addEventListener('click', () => {
        if (!stateMaintenance.classList.contains('active')) {
            showConfirmModal({
                message: 'Enable Maintenance Mode?',
                affected: [
                    'New logins will be blocked',
                    'Matchmaking will be disabled',
                    'Active games will continue',
                    'Connected players can finish'
                ],
                action: () => updateConfig('MAINTENANCE_MODE', true)
            });
        }
    });
});

// Admin actions
function endAllGames() {
    showConfirmModal({
        message: 'End ALL active games?',
        affected: [
            `${metricsData?.activeGames || 0} active games will be ended`,
            'All players will be refunded',
            'No winners will be declared'
        ],
        action: () => {
            sendMessage({
                type: 'ADMIN_END_ALL_GAMES',
                data: {
                    password: document.getElementById('adminPasswordInput').value,
                    adminSocketId: mySocketId
                }
            });
        }
    });
}

function clearMatchmaking() {
    showConfirmModal({
        message: 'Clear matchmaking queue?',
        affected: [
            'All players will be removed from queue',
            'No games will be affected'
        ],
        action: () => {
            sendMessage({
                type: 'ADMIN_CLEAR_MATCHMAKING',
                data: {
                    password: document.getElementById('adminPasswordInput').value
                }
            });
        }
    });
}

function terminateAllConnections() {
    showConfirmModal({
        message: '🚨 TERMINATE ALL CONNECTIONS?',
        affected: [
            `${metricsData?.activeConnections || 0} players will be kicked`,
            `${metricsData?.activeGames || 0} games will be ended`,
            'All bets will be refunded',
            '⚠️ This is VERY disruptive!'
        ],
        action: () => {
            sendMessage({
                type: 'ADMIN_TERMINATE_ALL',
                data: {
                    password: document.getElementById('adminPasswordInput').value,
                    adminSocketId: mySocketId
                }
            });
        }
    });
}

function gracefulRestart() {
    showConfirmModal({
        message: 'Gracefully restart server?',
        affected: [
            'New connections will be blocked',
            'Active games will finish normally',
            'Server will restart when all games end',
            '⏱️ This may take up to 10 minutes'
        ],
        action: () => {
            sendMessage({
                type: 'ADMIN_GRACEFUL_RESTART',
                data: {
                    password: document.getElementById('adminPasswordInput').value
                }
            });
        }
    });
}

function forceRestart() {
    showConfirmModal({
        message: '🚨 FORCE RESTART IMMEDIATELY?',
        affected: [
            `${metricsData?.activeConnections || 0} players will be kicked`,
            `${metricsData?.activeGames || 0} games will be ended`,
            'Server will restart in 2 seconds',
            '⚠️ VERY DISRUPTIVE!'
        ],
        action: () => {
            sendMessage({
                type: 'ADMIN_FORCE_RESTART',
                data: {
                    password: document.getElementById('adminPasswordInput').value
                }
            });
        }
    });
}

// Show confirmation modal
function showConfirmModal(options) {
    document.getElementById('confirmMessage').textContent = options.message;
    
    const affectedList = document.getElementById('affectedList');
    affectedList.innerHTML = options.affected
        .map(item => `<li>${item}</li>`)
        .join('');
    
    currentAction = options.action;
    document.getElementById('confirmModal').style.display = 'flex';
}

// Confirm action
function confirmAction() {
    const password = document.getElementById('adminPasswordInput').value;
    
    if (!password) {
        alert('Admin password required!');
        return;
    }
    
    // Execute the action
    if (typeof currentAction === 'function') {
        currentAction();
    }
    
    // Close modal
    cancelAction();
}

// Cancel action
function cancelAction() {
    document.getElementById('confirmModal').style.display = 'none';
    document.getElementById('adminPasswordInput').value = '';
    currentAction = null;
}

// Show error message
function showError(elementId, message) {
    const errorElement = document.getElementById(elementId);
    errorElement.textContent = message;
    setTimeout(() => {
        errorElement.textContent = '';
    }, 5000);
}

// Show notification toast
function showNotification(message, type = 'success') {
    const toast = document.getElementById('notificationToast');
    toast.textContent = message;
    toast.className = `notification-toast ${type} show`;
    
    setTimeout(() => {
        toast.classList.remove('show');
    }, 3000);
}

// Uptime counter
function startUptimeCounter() {
    setInterval(() => {
        if (metricsData && metricsData.uptime) {
            const uptime = metricsData.uptime;
            const hours = Math.floor(uptime / 3600);
            const minutes = Math.floor((uptime % 3600) / 60);
            const seconds = uptime % 60;
            
            const uptimeString = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            document.getElementById('headerUptime').textContent = uptimeString;
            
            // Increment uptime for next second
            metricsData.uptime++;
        }
    }, 1000);
}

// Request security stats
function requestSecurityStats() {
    sendMessage({
        type: 'REQUEST_SECURITY_STATS'
    });
}

// Handle security stats
function handleSecurityStats(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    
    // Update security metrics
    document.getElementById('secTotalAttempts').textContent = data.stats.totalAttempts24h || 0;
    document.getElementById('secFailedAttempts').textContent = data.stats.failedAttempts24h || 0;
    document.getElementById('secSuccessRate').textContent = data.stats.successRate24h || '0%';
    document.getElementById('secLockedIPs').textContent = data.stats.currentlyLocked || 0;
    document.getElementById('secBannedIPs').textContent = data.stats.bannedIPs || 0;
    document.getElementById('secLastHour').textContent = data.stats.attemptsLastHour || 0;
    
    // Update banned IPs list
    const bannedList = document.getElementById('bannedIPsList');
    if (data.bannedIPs && data.bannedIPs.length > 0) {
        bannedList.innerHTML = data.bannedIPs.map(ban => `
            <div class="security-item banned">
                <div>
                    <div class="security-ip">🚫 ${ban.ip}</div>
                    <div class="security-details">
                        Banned: ${new Date(ban.bannedAt).toLocaleString()}<br>
                        Reason: ${ban.reason} (${ban.attempts} attempts)
                    </div>
                </div>
                <div class="security-actions">
                    <button class="secondary" onclick="unbanIP('${ban.ip}')">Unban</button>
                </div>
            </div>
        `).join('');
    } else {
        bannedList.innerHTML = '<div class="empty-state">No banned IPs</div>';
    }
    
    // Update locked IPs list
    const lockedList = document.getElementById('lockedIPsList');
    if (data.lockedIPs && data.lockedIPs.length > 0) {
        lockedList.innerHTML = data.lockedIPs.map(lock => {
            const remainingSeconds = Math.max(0, Math.floor((lock.lockedUntil - Date.now()) / 1000));
            const remainingMinutes = Math.ceil(remainingSeconds / 60);
            return `
                <div class="security-item locked">
                    <div>
                        <div class="security-ip">🔒 ${lock.ip}</div>
                        <div class="security-details">
                            ${lock.failedAttempts} failed attempts<br>
                            Unlocks in: ${remainingMinutes} minute${remainingMinutes !== 1 ? 's' : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    } else {
        lockedList.innerHTML = '<div class="empty-state">No locked IPs</div>';
    }
    
    // Update failed attempts by IP
    const failedList = document.getElementById('failedAttemptsList');
    if (data.failedAttemptsByIP && data.failedAttemptsByIP.length > 0) {
        failedList.innerHTML = data.failedAttemptsByIP.slice(0, 10).map(item => `
            <div class="security-item failed">
                <div>
                    <div class="security-ip">⚠️ ${item.ip}</div>
                    <div class="security-details">
                        ${item.count} failed attempt${item.count !== 1 ? 's' : ''} in last 24h<br>
                        Last attempt: ${new Date(item.lastAttempt).toLocaleString()}
                    </div>
                </div>
            </div>
        `).join('');
    } else {
        failedList.innerHTML = '<div class="empty-state">No failed attempts</div>';
    }
    
    // Update recent attempts
    const recentList = document.getElementById('recentLoginAttempts');
    if (data.stats.recentAttempts && data.stats.recentAttempts.length > 0) {
        recentList.innerHTML = data.stats.recentAttempts.map(attempt => `
            <div class="security-item">
                <div>
                    <div class="security-ip">${attempt.ip}</div>
                    <div class="security-details">
                        ${new Date(attempt.timestamp).toLocaleString()}
                    </div>
                </div>
                <span class="attempt-status ${attempt.success ? 'success' : 'failed'}">
                    ${attempt.success ? '✓ Success' : '✗ Failed'}
                </span>
            </div>
        `).join('');
    } else {
        recentList.innerHTML = '<div class="empty-state">No recent attempts</div>';
    }
}

// Handle real-time matchmaking events
function handleMatchmakingEvent(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    console.log('Matchmaking event:', data.event);
    
    // Request updated metrics to refresh matchmaking queue display
    requestMetrics();
}

// Handle real-time game events
function handleGameEvent(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    console.log('Game event:', data.event);
    
    // Request updated metrics to refresh active games display
    requestMetrics();
}

// Handle real-time player events
function handlePlayerEvent(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    console.log('Player event:', data.event);
    
    // Request updated metrics to refresh player count
    requestMetrics();
}

// Handle real-time connection events
function handleConnectionEvent(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    console.log('Connection event:', data.event);
    
    // Request updated metrics to refresh connection count
    requestMetrics();
}

// Handle security alert
function handleSecurityAlert(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    
    if (data.type === 'IP_BANNED') {
        showNotification(`🚫 IP Banned: ${data.ip} - ${data.reason}`, 'error');
    }
    
    // Refresh security stats
    requestSecurityStats();
}

// Handle security event
function handleSecurityEvent(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    
    if (data.type === 'FAILED_LOGIN') {
        // Silently refresh security stats (don't spam notifications)
        requestSecurityStats();
    }
}

// Unban IP (admin action)
function unbanIP(ip) {
    const password = prompt('Enter admin password to unban IP:');
    if (!password) return;
    
    sendMessage({
        type: 'ADMIN_UNBAN_IP',
        data: {
            ip,
            password
        }
    });
    
    showNotification(`Unbanning IP: ${ip}...`, 'success');
}

// ===== RBAC FUNCTIONS =====

// Request users list
function requestUsers() {
    sendMessage({ type: 'REQUEST_USERS' });
}

// Request roles list
function requestRoles() {
    sendMessage({ type: 'REQUEST_ROLES' });
}

// Request activity logs
function requestActivityLogs() {
    sendMessage({ type: 'REQUEST_ACTIVITY_LOGS' });
}

// Handle users data
function handleUsersData(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    usersData = data.users;
    renderUsersList(data.users);
}

// Handle roles data
function handleRolesData(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    rolesData = data.roles;
    renderRolesList(data.roles);
}

// Handle activity logs
function handleActivityLogs(message) {
    const data = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
    renderActivityLogs(data.logs);
}

// Render users list
function renderUsersList(users) {
    const list = document.getElementById('usersList');
    
    if (!users || users.length === 0) {
        list.innerHTML = '<div class="empty-state">No users found</div>';
        return;
    }
    
    list.innerHTML = users.map(user => `
        <div class="rbac-item ${!user.enabled ? 'disabled' : ''}">
            <div class="rbac-info">
                <div class="rbac-name">
                    👤 ${user.username}
                    ${user.username === currentUser?.username ? ' <span class="rbac-badge admin">(You)</span>' : ''}
                </div>
                <div class="rbac-details">
                    Role: <strong>${user.roleName}</strong> • 
                    Created: ${new Date(user.createdAt).toLocaleDateString()} •
                    ${user.enabled ? '✅ Enabled' : '❌ Disabled'}
                    ${user.lastLogin ? ` • Last login: ${new Date(user.lastLogin).toLocaleString()}` : ''}
                </div>
            </div>
            <div class="rbac-actions">
                <button class="secondary" onclick="editUser('${user.id}')">Edit</button>
                ${user.username !== currentUser?.username ? 
                    `<button class="danger" onclick="deleteUser('${user.id}')">Delete</button>` : ''}
            </div>
        </div>
    `).join('');
}

// Render roles list
function renderRolesList(roles) {
    const list = document.getElementById('rolesList');
    
    if (!roles || roles.length === 0) {
        list.innerHTML = '<div class="empty-state">No roles found</div>';
        return;
    }
    
    list.innerHTML = roles.map(role => `
        <div class="rbac-item ${role.locked ? 'locked' : ''}">
            <div class="rbac-info">
                <div class="rbac-name">
                    🎭 ${role.name}
                    ${role.locked ? ' 🔒' : ''}
                </div>
                <div class="rbac-details">
                    ${role.permissions.length} permissions • 
                    ${role.userCount || 0} user${(role.userCount || 0) !== 1 ? 's' : ''} •
                    ${role.locked ? 'Locked (cannot modify)' : 'Custom role'}
                </div>
            </div>
            <div class="rbac-actions">
                ${!role.locked ? `
                    <button class="secondary" onclick="editRole('${role.id}')">Edit</button>
                    <button class="danger" onclick="deleteRole('${role.id}')">Delete</button>
                ` : '<span class="rbac-badge admin">SYSTEM ROLE</span>'}
            </div>
        </div>
    `).join('');
}

// Render activity logs
function renderActivityLogs(logs) {
    const list = document.getElementById('activityLogList');
    
    if (!logs || logs.length === 0) {
        list.innerHTML = '<div class="empty-state">No activity logged</div>';
        return;
    }
    
    list.innerHTML = logs.slice(0, 50).map(log => `
        <div class="activity-item">
            <div class="activity-info">
                <div class="activity-user">${log.username}</div>
                <div class="activity-action">${formatAction(log.action)}</div>
                ${log.details ? `<div class="activity-details">${log.details}</div>` : ''}
            </div>
            <div class="activity-time">${new Date(log.timestamp).toLocaleString()}</div>
        </div>
    `).join('');
}

// Format action name
function formatAction(action) {
    return action.replace(/_/g, ' ').toLowerCase()
        .replace(/\b\w/g, l => l.toUpperCase());
}

// Show add user modal
function showAddUserModal() {
    editingUserId = null;
    document.getElementById('userModalTitle').textContent = 'Add User';
    document.getElementById('userUsername').value = '';
    document.getElementById('userPassword').value = '';
    document.getElementById('userUsername').disabled = false;
    document.getElementById('userEnabledGroup').style.display = 'none';
    
    // Populate role dropdown
    const roleSelect = document.getElementById('userRole');
    roleSelect.innerHTML = rolesData.map(role => 
        `<option value="${role.id}">${role.name}</option>`
    ).join('');
    
    document.getElementById('userModal').style.display = 'flex';
}

// Show edit user modal
function editUser(userId) {
    const user = usersData.find(u => u.id === userId);
    if (!user) return;
    
    editingUserId = userId;
    document.getElementById('userModalTitle').textContent = 'Edit User';
    document.getElementById('userUsername').value = user.username;
    document.getElementById('userPassword').value = '';
    document.getElementById('userPassword').placeholder = 'Leave blank to keep current password';
    document.getElementById('userUsername').disabled = true;
    document.getElementById('userEnabled').checked = user.enabled;
    document.getElementById('userEnabledGroup').style.display = 'block';
    
    // Populate role dropdown
    const roleSelect = document.getElementById('userRole');
    roleSelect.innerHTML = rolesData.map(role => 
        `<option value="${role.id}" ${role.id === user.roleId ? 'selected' : ''}>${role.name}</option>`
    ).join('');
    
    document.getElementById('userModal').style.display = 'flex';
}

// Close user modal
function closeUserModal() {
    document.getElementById('userModal').style.display = 'none';
    editingUserId = null;
}

// Save user (create or update)
function saveUser() {
    const username = document.getElementById('userUsername').value;
    const password = document.getElementById('userPassword').value;
    const roleId = document.getElementById('userRole').value;
    const enabled = document.getElementById('userEnabled').checked;
    
    if (!username) {
        alert('Username is required');
        return;
    }
    
    if (editingUserId) {
        // Update existing user
        const updates = { roleId, enabled };
        if (password) {
            updates.password = password;
        }
        
        sendMessage({
            type: 'UPDATE_USER',
            data: {
                userId: editingUserId,
                ...updates
            }
        });
    } else {
        // Create new user
        if (!password) {
            alert('Password is required for new users');
            return;
        }
        
        sendMessage({
            type: 'CREATE_USER',
            data: { username, password, roleId }
        });
    }
    
    closeUserModal();
    showNotification('Saving user...', 'success');
}

// Delete user
function deleteUser(userId) {
    const user = usersData.find(u => u.id === userId);
    if (!user) return;
    
    if (!confirm(`Delete user "${user.username}"? This cannot be undone!`)) {
        return;
    }
    
    sendMessage({
        type: 'DELETE_USER',
        data: { userId }
    });
    
    showNotification(`Deleting user: ${user.username}...`, 'success');
}

// Show add role modal
function showAddRoleModal() {
    editingRoleId = null;
    document.getElementById('roleModalTitle').textContent = 'Create Role';
    document.getElementById('roleName').value = '';
    
    renderPermissionsCheckboxes([]);
    
    document.getElementById('roleModal').style.display = 'flex';
}

// Show edit role modal
function editRole(roleId) {
    const role = rolesData.find(r => r.id === roleId);
    if (!role) return;
    
    if (role.locked) {
        alert('Cannot edit Admin role - it is locked!');
        return;
    }
    
    editingRoleId = roleId;
    document.getElementById('roleModalTitle').textContent = 'Edit Role';
    document.getElementById('roleName').value = role.name;
    
    renderPermissionsCheckboxes(role.permissions);
    
    document.getElementById('roleModal').style.display = 'flex';
}

// Render permissions checkboxes
function renderPermissionsCheckboxes(selectedPermissions) {
    const permissionsList = document.getElementById('permissionsList');
    
    const allPermissions = [
        { group: 'View', permissions: [
            { id: 'view:dashboard', label: 'View Dashboard' },
            { id: 'view:metrics', label: 'View Metrics' },
            { id: 'view:games', label: 'View Games' },
            { id: 'view:players', label: 'View Players' },
            { id: 'view:security', label: 'View Security' }
        ]},
        { group: 'Configuration', permissions: [
            { id: 'config:view', label: 'View Config' },
            { id: 'config:modify', label: 'Modify Config' },
            { id: 'config:server_state', label: 'Change Server State' }
        ]},
        { group: 'Actions', permissions: [
            { id: 'action:end_games', label: 'End Games' },
            { id: 'action:kick_player', label: 'Kick Player' },
            { id: 'action:ban_player', label: 'Ban Player' },
            { id: 'action:clear_queue', label: 'Clear Queue' },
            { id: 'action:restart_server', label: 'Restart Server' },
            { id: 'action:terminate_all', label: 'Terminate All' }
        ]},
        { group: 'Management', permissions: [
            { id: 'manage:users', label: 'Manage Users' },
            { id: 'manage:roles', label: 'Manage Roles' }
        ]},
        { group: 'Security', permissions: [
            { id: 'security:view', label: 'View Security' },
            { id: 'security:unban', label: 'Unban IPs' }
        ]}
    ];
    
    permissionsList.innerHTML = allPermissions.map(group => `
        <div style="grid-column: 1 / -1; font-weight: 600; color: var(--accent-primary); margin-top: var(--spacing-sm);">
            ${group.group}
        </div>
        ${group.permissions.map(perm => `
            <div class="permission-item">
                <input type="checkbox" id="perm_${perm.id}" value="${perm.id}" 
                    ${selectedPermissions.includes(perm.id) ? 'checked' : ''} />
                <label for="perm_${perm.id}">${perm.label}</label>
            </div>
        `).join('')}
    `).join('');
}

// Close role modal
function closeRoleModal() {
    document.getElementById('roleModal').style.display = 'none';
    editingRoleId = null;
}

// Save role (create or update)
function saveRole() {
    const name = document.getElementById('roleName').value;
    
    if (!name) {
        alert('Role name is required');
        return;
    }
    
    // Get selected permissions
    const permissions = Array.from(document.querySelectorAll('#permissionsList input[type="checkbox"]:checked'))
        .map(cb => cb.value);
    
    if (permissions.length === 0) {
        alert('Please select at least one permission');
        return;
    }
    
    if (editingRoleId) {
        // Update existing role
        sendMessage({
            type: 'UPDATE_ROLE',
            data: {
                roleId: editingRoleId,
                name,
                permissions
            }
        });
    } else {
        // Create new role
        sendMessage({
            type: 'CREATE_ROLE',
            data: { name, permissions }
        });
    }
    
    closeRoleModal();
    showNotification('Saving role...', 'success');
}

// Delete role
function deleteRole(roleId) {
    const role = rolesData.find(r => r.id === roleId);
    if (!role) return;
    
    if (role.locked) {
        alert('Cannot delete Admin role - it is locked!');
        return;
    }
    
    if (!confirm(`Delete role "${role.name}"? This cannot be undone!`)) {
        return;
    }
    
    sendMessage({
        type: 'DELETE_ROLE',
        data: { roleId }
    });
    
    showNotification(`Deleting role: ${role.name}...`, 'success');
}

