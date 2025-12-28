/**
 * ServerConfig
 * Centralized server configuration management
 * Allows runtime configuration changes via admin dashboard
 * Persists settings to data/server-config.json
 */

import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';

export interface ConfigOptions {
  // Server State
  MAINTENANCE_MODE: boolean;
  
  // Authentication
  ALLOW_DUPLICATE_WALLETS: boolean;
  
  // Game Rules
  ANTI_21_PROTECTION: boolean;
  ENFORCE_LIVE_LIMIT: boolean;
  
  // Web3 / Solana
  SOLANA_NETWORK: 'mainnet' | 'devnet' | 'testnet';
  WEB3_OPERATIONS_ENABLED: boolean;
  
  // Server Limits
  MAX_CONNECTIONS: number;
  HEARTBEAT_INTERVAL: number;
  RATE_LIMIT_MAX_REQUESTS: number;
  
  // Logging
  VERBOSE_LOGGING: boolean;
  LOG_CLIENT_MESSAGES: boolean;
  LOG_PING_PONG: boolean;
}

export class ServerConfig extends EventEmitter {
  private config: ConfigOptions;
  private configFilePath: string;

  constructor() {
    super();
    
    // Set config file path
    this.configFilePath = path.join(process.cwd(), 'data', 'server-config.json');
    
    // Load config from file or use defaults
    this.config = this.loadConfig();
  }

  /**
   * Load configuration from file, or return defaults if file doesn't exist
   */
  private loadConfig(): ConfigOptions {
    const defaults: ConfigOptions = {
      // Server State
      MAINTENANCE_MODE: false,
      
      // Authentication
      ALLOW_DUPLICATE_WALLETS: false,
      
      // Game Rules
      ANTI_21_PROTECTION: true,
      ENFORCE_LIVE_LIMIT: true,
      
      // Web3 / Solana
      SOLANA_NETWORK: (process.env.SOLANA_NETWORK as 'mainnet' | 'devnet' | 'testnet') || 'devnet',
      WEB3_OPERATIONS_ENABLED: false, // Default: disabled, toggle via dashboard
      
      // Server Limits
      MAX_CONNECTIONS: parseInt(process.env.MAX_CONNECTIONS || '1000'),
      HEARTBEAT_INTERVAL: parseInt(process.env.HEARTBEAT_INTERVAL || '30000'),
      RATE_LIMIT_MAX_REQUESTS: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '20'),
      
      // Logging
      VERBOSE_LOGGING: true,
      LOG_CLIENT_MESSAGES: true,
      LOG_PING_PONG: false
    };

    try {
      // Check if config file exists
      if (fs.existsSync(this.configFilePath)) {
        const fileContent = fs.readFileSync(this.configFilePath, 'utf-8');
        const savedConfig = JSON.parse(fileContent);
        
        // Merge saved config with defaults (in case new options were added)
        const mergedConfig = { ...defaults, ...savedConfig };
        
        console.log('✅ [ServerConfig] Loaded configuration from file');
        return mergedConfig;
      } else {
        console.log('📝 [ServerConfig] No config file found, using defaults');
        
        // Save defaults to file
        this.saveConfigToFile(defaults);
        
        return defaults;
      }
    } catch (error) {
      console.error('❌ [ServerConfig] Error loading config file, using defaults:', error);
      return defaults;
    }
  }

  /**
   * Save current configuration to file
   */
  private saveConfigToFile(config?: ConfigOptions): void {
    const configToSave = config || this.config;
    
    try {
      // Ensure data directory exists
      const dataDir = path.dirname(this.configFilePath);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }

      // Write config to file
      fs.writeFileSync(
        this.configFilePath,
        JSON.stringify(configToSave, null, 2),
        'utf-8'
      );
      
      console.log('💾 [ServerConfig] Configuration saved to file');
    } catch (error) {
      console.error('❌ [ServerConfig] Error saving config file:', error);
    }
  }

  /**
   * Get a configuration value
   */
  get<K extends keyof ConfigOptions>(key: K): ConfigOptions[K] {
    return this.config[key];
  }

  /**
   * Set a configuration value and persist to file
   */
  set<K extends keyof ConfigOptions>(key: K, value: ConfigOptions[K]): void {
    const oldValue = this.config[key];
    this.config[key] = value;
    
    console.log(`⚙️ Config changed: ${key} = ${value} (was: ${oldValue})`);
    
    // Save to file
    this.saveConfigToFile();
    
    // Emit change event
    this.emit('config:changed', { key, value, oldValue });
  }

  /**
   * Get all configuration values
   */
  getAll(): ConfigOptions {
    return { ...this.config };
  }

  /**
   * Validate and set a configuration value
   */
  setValidated<K extends keyof ConfigOptions>(key: K, value: any): { success: boolean; error?: string } {
    // Type validation
    const expectedType = typeof this.config[key];
    const actualType = typeof value;

    if (expectedType !== actualType) {
      return {
        success: false,
        error: `Invalid type for ${key}. Expected ${expectedType}, got ${actualType}`
      };
    }

    // Range validation for numbers
    if (typeof value === 'number') {
      if (key === 'MAX_CONNECTIONS' && (value < 1 || value > 10000)) {
        return { success: false, error: 'MAX_CONNECTIONS must be between 1 and 10000' };
      }
      if (key === 'HEARTBEAT_INTERVAL' && (value < 5000 || value > 300000)) {
        return { success: false, error: 'HEARTBEAT_INTERVAL must be between 5000 and 300000 ms' };
      }
      if (key === 'RATE_LIMIT_MAX_REQUESTS' && (value < 1 || value > 1000)) {
        return { success: false, error: 'RATE_LIMIT_MAX_REQUESTS must be between 1 and 1000' };
      }
    }

    // Validation for SOLANA_NETWORK
    if (key === 'SOLANA_NETWORK') {
      const validNetworks = ['mainnet', 'devnet', 'testnet'];
      if (!validNetworks.includes(value as string)) {
        return { success: false, error: 'SOLANA_NETWORK must be mainnet, devnet, or testnet' };
      }
    }

    this.set(key, value as ConfigOptions[K]);
    return { success: true };
  }

  /**
   * Gets the Solana RPC URL based on current network selection
   */
  getSolanaRpcUrl(): string {
    const network = this.config.SOLANA_NETWORK;
    
    switch (network) {
      case 'mainnet':
        return process.env.SOLANA_MAINNET_RPC_URL || 'https://api.mainnet-beta.solana.com';
      case 'testnet':
        return process.env.SOLANA_TESTNET_RPC_URL || 'https://api.testnet.solana.com';
      case 'devnet':
      default:
        return process.env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
    }
  }
}

