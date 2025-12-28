/**
 * SecurityManager
 * Handles brute force protection, rate limiting, and IP banning
 */

import { EventEmitter } from 'events';

interface LoginAttempt {
  ip: string;
  timestamp: number;
  success: boolean;
}

interface IPLockout {
  ip: string;
  lockedUntil: number;
  failedAttempts: number;
}

interface BannedIP {
  ip: string;
  bannedAt: number;
  reason: string;
  attempts: number;
}

export class SecurityManager extends EventEmitter {
  private loginAttempts: LoginAttempt[] = [];
  private ipLockouts: Map<string, IPLockout> = new Map();
  private bannedIPs: Map<string, BannedIP> = new Map();

  // Configuration
  private readonly MAX_ATTEMPTS_PER_MINUTE = 5;
  private readonly LOCKOUT_THRESHOLDS = [
    { attempts: 3, duration: 5 * 60 * 1000 },      // 3 attempts = 5 minutes
    { attempts: 5, duration: 15 * 60 * 1000 },     // 5 attempts = 15 minutes
    { attempts: 10, duration: 60 * 60 * 1000 }     // 10 attempts = 1 hour
  ];
  private readonly BAN_THRESHOLD = 20; // 20 failed attempts = permanent ban

  // Cleanup interval
  private cleanupInterval: NodeJS.Timeout;

  constructor() {
    super();
    
    // Clean up old attempts every 5 minutes
    this.cleanupInterval = setInterval(() => {
      this.cleanupOldAttempts();
    }, 5 * 60 * 1000);

    console.log('🔒 Security Manager initialized');
  }

  /**
   * Check if login attempt is allowed
   * @param ip - Client IP address
   * @returns Object with allowed status and reason if blocked
   */
  canAttemptLogin(ip: string): { allowed: boolean; reason?: string; retryAfter?: number } {
    // Check if IP is banned
    if (this.bannedIPs.has(ip)) {
      const ban = this.bannedIPs.get(ip)!;
      console.warn(`🚫 Banned IP attempted login: ${ip}`);
      return {
        allowed: false,
        reason: `IP permanently banned. Reason: ${ban.reason}`
      };
    }

    // Check if IP is locked out
    const lockout = this.ipLockouts.get(ip);
    if (lockout && Date.now() < lockout.lockedUntil) {
      const retryAfter = Math.ceil((lockout.lockedUntil - Date.now()) / 1000);
      console.warn(`⏳ Locked out IP attempted login: ${ip} (retry in ${retryAfter}s)`);
      return {
        allowed: false,
        reason: `Too many failed attempts. Try again in ${Math.ceil(retryAfter / 60)} minutes.`,
        retryAfter
      };
    }

    // Check rate limiting (max attempts per minute)
    const recentAttempts = this.getRecentAttempts(ip, 60 * 1000);
    if (recentAttempts.length >= this.MAX_ATTEMPTS_PER_MINUTE) {
      console.warn(`⚠️ Rate limit exceeded for IP: ${ip}`);
      return {
        allowed: false,
        reason: `Too many login attempts. Please wait 1 minute.`,
        retryAfter: 60
      };
    }

    return { allowed: true };
  }

  /**
   * Record a login attempt
   * @param ip - Client IP address
   * @param success - Whether login was successful
   */
  recordAttempt(ip: string, success: boolean): void {
    const attempt: LoginAttempt = {
      ip,
      timestamp: Date.now(),
      success
    };

    this.loginAttempts.push(attempt);

    if (!success) {
      this.handleFailedAttempt(ip);
    } else {
      // Clear lockout on successful login
      this.ipLockouts.delete(ip);
      console.log(`✅ Successful login from ${ip}`);
    }

    // Emit event for monitoring
    this.emit('login:attempt', attempt);
  }

  /**
   * Handle failed login attempt
   */
  private handleFailedAttempt(ip: string): void {
    const failedAttempts = this.getFailedAttempts(ip);
    const failedCount = failedAttempts.length;

    console.warn(`❌ Failed login attempt from ${ip} (total: ${failedCount})`);

    // Check if should be banned
    if (failedCount >= this.BAN_THRESHOLD) {
      this.banIP(ip, `${failedCount} failed login attempts`, failedCount);
      return;
    }

    // Check if should be locked out
    for (const threshold of this.LOCKOUT_THRESHOLDS) {
      if (failedCount >= threshold.attempts) {
        const lockedUntil = Date.now() + threshold.duration;
        this.ipLockouts.set(ip, {
          ip,
          lockedUntil,
          failedAttempts: failedCount
        });

        const minutesLocked = threshold.duration / 60 / 1000;
        console.warn(`🔒 IP ${ip} locked out for ${minutesLocked} minutes (${failedCount} failed attempts)`);
        
        this.emit('lockout:applied', {
          ip,
          duration: threshold.duration,
          failedAttempts: failedCount
        });
        
        break;
      }
    }
  }

  /**
   * Ban an IP address
   */
  banIP(ip: string, reason: string, attempts: number): void {
    const ban: BannedIP = {
      ip,
      bannedAt: Date.now(),
      reason,
      attempts
    };

    this.bannedIPs.set(ip, ban);
    this.ipLockouts.delete(ip); // Remove lockout if exists

    console.error(`🚫 IP BANNED: ${ip} - Reason: ${reason} (${attempts} attempts)`);
    
    this.emit('ip:banned', ban);
  }

  /**
   * Unban an IP address (admin action)
   */
  unbanIP(ip: string): boolean {
    if (this.bannedIPs.has(ip)) {
      this.bannedIPs.delete(ip);
      console.log(`✅ IP unbanned: ${ip}`);
      this.emit('ip:unbanned', { ip });
      return true;
    }
    return false;
  }

  /**
   * Get recent attempts for an IP
   */
  private getRecentAttempts(ip: string, timeWindow: number): LoginAttempt[] {
    const cutoff = Date.now() - timeWindow;
    return this.loginAttempts.filter(
      attempt => attempt.ip === ip && attempt.timestamp > cutoff
    );
  }

  /**
   * Get all failed attempts for an IP (last 24 hours)
   */
  private getFailedAttempts(ip: string): LoginAttempt[] {
    const cutoff = Date.now() - (24 * 60 * 60 * 1000); // 24 hours
    return this.loginAttempts.filter(
      attempt => attempt.ip === ip && !attempt.success && attempt.timestamp > cutoff
    );
  }

  /**
   * Clean up old login attempts (older than 24 hours)
   */
  private cleanupOldAttempts(): void {
    const cutoff = Date.now() - (24 * 60 * 60 * 1000);
    const beforeCount = this.loginAttempts.length;
    
    this.loginAttempts = this.loginAttempts.filter(
      attempt => attempt.timestamp > cutoff
    );

    const cleaned = beforeCount - this.loginAttempts.length;
    if (cleaned > 0) {
      console.log(`🧹 Cleaned up ${cleaned} old login attempts`);
    }

    // Clean up expired lockouts
    const now = Date.now();
    for (const [ip, lockout] of this.ipLockouts.entries()) {
      if (now >= lockout.lockedUntil) {
        this.ipLockouts.delete(ip);
        console.log(`🔓 Lockout expired for IP: ${ip}`);
      }
    }
  }

  /**
   * Get security statistics
   */
  getStats() {
    const now = Date.now();
    const last24h = now - (24 * 60 * 60 * 1000);
    const lastHour = now - (60 * 60 * 1000);

    const attempts24h = this.loginAttempts.filter(a => a.timestamp > last24h);
    const failedAttempts24h = attempts24h.filter(a => !a.success);
    const attemptsLastHour = this.loginAttempts.filter(a => a.timestamp > lastHour);

    return {
      totalAttempts24h: attempts24h.length,
      failedAttempts24h: failedAttempts24h.length,
      successRate24h: attempts24h.length > 0 
        ? ((attempts24h.length - failedAttempts24h.length) / attempts24h.length * 100).toFixed(1) + '%'
        : '0%',
      attemptsLastHour: attemptsLastHour.length,
      currentlyLocked: this.ipLockouts.size,
      bannedIPs: this.bannedIPs.size,
      recentAttempts: this.loginAttempts.slice(-20).reverse() // Last 20 attempts
    };
  }

  /**
   * Get all banned IPs
   */
  getBannedIPs(): BannedIP[] {
    return Array.from(this.bannedIPs.values());
  }

  /**
   * Get all locked out IPs
   */
  getLockedIPs(): IPLockout[] {
    const now = Date.now();
    return Array.from(this.ipLockouts.values()).filter(
      lockout => lockout.lockedUntil > now
    );
  }

  /**
   * Get failed attempts grouped by IP
   */
  getFailedAttemptsByIP(): { ip: string; count: number; lastAttempt: number }[] {
    const cutoff = Date.now() - (24 * 60 * 60 * 1000);
    const failedAttempts = this.loginAttempts.filter(
      a => !a.success && a.timestamp > cutoff
    );

    const byIP = new Map<string, { count: number; lastAttempt: number }>();
    
    failedAttempts.forEach(attempt => {
      const existing = byIP.get(attempt.ip);
      if (existing) {
        existing.count++;
        existing.lastAttempt = Math.max(existing.lastAttempt, attempt.timestamp);
      } else {
        byIP.set(attempt.ip, {
          count: 1,
          lastAttempt: attempt.timestamp
        });
      }
    });

    return Array.from(byIP.entries())
      .map(([ip, data]) => ({ ip, ...data }))
      .sort((a, b) => b.count - a.count);
  }

  /**
   * Cleanup on shutdown
   */
  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
    console.log('🔒 Security Manager stopped');
  }
}

