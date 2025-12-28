/**
 * RBACManager
 * Manages users, roles, and permissions with JSON persistence
 */

import * as fs from 'fs';
import * as path from 'path';
import * as bcrypt from 'bcrypt';
import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import { User, Role, Permission, UserSession, ActivityLog } from '../types/rbac';

const SALT_ROUNDS = 10;
const DATA_DIR = path.join(__dirname, '../../data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const ROLES_FILE = path.join(DATA_DIR, 'roles.json');
const ACTIVITY_LOG_FILE = path.join(DATA_DIR, 'activity.json');

export class RBACManager extends EventEmitter {
  private users: Map<string, User> = new Map();
  private roles: Map<string, Role> = new Map();
  private sessions: Map<string, UserSession> = new Map(); // socketId -> session
  private activityLogs: ActivityLog[] = [];

  constructor() {
    super();
    this.ensureDataDirectory();
    this.loadRoles();
    this.loadUsers();
    this.loadActivityLogs();
    this.createDefaultData();
    console.log('🎭 RBAC Manager initialized');
  }

  /**
   * Ensure data directory exists
   */
  private ensureDataDirectory(): void {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      console.log('📁 Created data directory');
    }
  }

  /**
   * Load roles from JSON file
   */
  private loadRoles(): void {
    if (fs.existsSync(ROLES_FILE)) {
      try {
        const data = fs.readFileSync(ROLES_FILE, 'utf-8');
        const roles: Role[] = JSON.parse(data);
        roles.forEach(role => this.roles.set(role.id, role));
        console.log(`✅ Loaded ${roles.length} roles`);
      } catch (error) {
        console.error('❌ Error loading roles:', error);
      }
    }
  }

  /**
   * Save roles to JSON file
   */
  private saveRoles(): void {
    try {
      const roles = Array.from(this.roles.values());
      fs.writeFileSync(ROLES_FILE, JSON.stringify(roles, null, 2));
      console.log(`💾 Saved ${roles.length} roles`);
    } catch (error) {
      console.error('❌ Error saving roles:', error);
    }
  }

  /**
   * Load users from JSON file
   */
  private loadUsers(): void {
    if (fs.existsSync(USERS_FILE)) {
      try {
        const data = fs.readFileSync(USERS_FILE, 'utf-8');
        const users: User[] = JSON.parse(data);
        users.forEach(user => this.users.set(user.id, user));
        console.log(`✅ Loaded ${users.length} users`);
      } catch (error) {
        console.error('❌ Error loading users:', error);
      }
    }
  }

  /**
   * Save users to JSON file
   */
  private saveUsers(): void {
    try {
      const users = Array.from(this.users.values());
      fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
      console.log(`💾 Saved ${users.length} users`);
    } catch (error) {
      console.error('❌ Error saving users:', error);
    }
  }

  /**
   * Load activity logs
   */
  private loadActivityLogs(): void {
    if (fs.existsSync(ACTIVITY_LOG_FILE)) {
      try {
        const data = fs.readFileSync(ACTIVITY_LOG_FILE, 'utf-8');
        this.activityLogs = JSON.parse(data);
        // Keep only last 1000 entries
        this.activityLogs = this.activityLogs.slice(-1000);
        console.log(`✅ Loaded ${this.activityLogs.length} activity logs`);
      } catch (error) {
        console.error('❌ Error loading activity logs:', error);
      }
    }
  }

  /**
   * Save activity logs
   */
  private saveActivityLogs(): void {
    try {
      // Keep only last 1000 entries
      const logsToSave = this.activityLogs.slice(-1000);
      fs.writeFileSync(ACTIVITY_LOG_FILE, JSON.stringify(logsToSave, null, 2));
    } catch (error) {
      console.error('❌ Error saving activity logs:', error);
    }
  }

  /**
   * Create default roles and admin user if they don't exist
   */
  private createDefaultData(): void {
    // Create default roles if none exist
    if (this.roles.size === 0) {
      this.createDefaultRoles();
    }

    // Create default admin user if no users exist
    if (this.users.size === 0) {
      this.createDefaultAdmin();
    }
  }

  /**
   * Create default roles
   */
  private createDefaultRoles(): void {
    const adminRole: Role = {
      id: 'role_admin',
      name: 'Admin',
      permissions: Object.values(Permission), // All permissions
      locked: true, // Cannot be modified
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    const viewerRole: Role = {
      id: 'role_viewer',
      name: 'Dashboard Viewer',
      permissions: [
        Permission.VIEW_DASHBOARD,
        Permission.VIEW_METRICS,
        Permission.VIEW_GAMES,
        Permission.VIEW_PLAYERS,
        Permission.VIEW_SECURITY,
        Permission.CONFIG_VIEW,
        Permission.SECURITY_VIEW
      ],
      locked: false, // Can be modified
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    this.roles.set(adminRole.id, adminRole);
    this.roles.set(viewerRole.id, viewerRole);

    this.saveRoles();

    console.log('✅ Created default roles: Admin, Dashboard Viewer');
  }

  /**
   * Create default admin user
   */
  private async createDefaultAdmin(): Promise<void> {
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const passwordHash = await bcrypt.hash(adminPassword, SALT_ROUNDS);

    const adminUser: User = {
      id: uuidv4(),
      username: 'admin',
      passwordHash,
      roleId: 'role_admin',
      enabled: true,
      createdAt: Date.now(),
      createdBy: 'system'
    };

    this.users.set(adminUser.id, adminUser);
    this.saveUsers();

    console.log('✅ Created default admin user (username: admin)');
  }

  /**
   * Authenticate user
   */
  async authenticateUser(username: string, password: string, socketId: string, ip?: string): Promise<{ success: boolean; session?: UserSession; error?: string }> {
    // Find user by username
    const user = Array.from(this.users.values()).find(u => u.username === username);

    if (!user) {
      this.logActivity('system', 'LOGIN_FAILED', `Username not found: ${username}`, ip);
      return { success: false, error: 'Invalid username or password' };
    }

    if (!user.enabled) {
      this.logActivity(user.id, 'LOGIN_FAILED', 'Account disabled', ip);
      return { success: false, error: 'Account is disabled' };
    }

    // Verify password
    const passwordMatch = await bcrypt.compare(password, user.passwordHash);

    if (!passwordMatch) {
      this.logActivity(user.id, 'LOGIN_FAILED', 'Incorrect password', ip);
      return { success: false, error: 'Invalid username or password' };
    }

    // Get role
    const role = this.roles.get(user.roleId);
    if (!role) {
      return { success: false, error: 'User role not found' };
    }

    // Update last login
    user.lastLogin = Date.now();
    this.saveUsers();

    // Create session
    const session: UserSession = {
      userId: user.id,
      username: user.username,
      roleId: role.id,
      roleName: role.name,
      permissions: role.permissions,
      loginTime: Date.now(),
      socketId
    };

    this.sessions.set(socketId, session);

    this.logActivity(user.id, 'LOGIN_SUCCESS', `Logged in as ${role.name}`, ip);

    console.log(`✅ User authenticated: ${username} (${role.name})`);

    return { success: true, session };
  }

  /**
   * Get session by socket ID
   */
  getSession(socketId: string): UserSession | undefined {
    return this.sessions.get(socketId);
  }

  /**
   * Check if user has permission
   */
  hasPermission(socketId: string, permission: Permission): boolean {
    const session = this.sessions.get(socketId);
    if (!session) return false;
    return session.permissions.includes(permission);
  }

  /**
   * Logout user
   */
  logout(socketId: string): void {
    const session = this.sessions.get(socketId);
    if (session) {
      this.logActivity(session.userId, 'LOGOUT', 'User logged out');
      this.sessions.delete(socketId);
      console.log(`👋 User logged out: ${session.username}`);
    }
  }

  /**
   * Create new user
   */
  async createUser(username: string, password: string, roleId: string, createdBy: string): Promise<{ success: boolean; user?: User; error?: string }> {
    // Check if username already exists
    const existing = Array.from(this.users.values()).find(u => u.username === username);
    if (existing) {
      return { success: false, error: 'Username already exists' };
    }

    // Verify role exists
    if (!this.roles.has(roleId)) {
      return { success: false, error: 'Invalid role ID' };
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const user: User = {
      id: uuidv4(),
      username,
      passwordHash,
      roleId,
      enabled: true,
      createdAt: Date.now(),
      createdBy
    };

    this.users.set(user.id, user);
    this.saveUsers();

    this.logActivity(createdBy, 'USER_CREATED', `Created user: ${username}`);
    this.emit('user:created', user);

    console.log(`✅ User created: ${username}`);

    return { success: true, user };
  }

  /**
   * Update user
   */
  async updateUser(userId: string, updates: { password?: string; roleId?: string; enabled?: boolean }, updatedBy: string): Promise<{ success: boolean; error?: string }> {
    const user = this.users.get(userId);
    if (!user) {
      return { success: false, error: 'User not found' };
    }

    // Update password if provided
    if (updates.password) {
      user.passwordHash = await bcrypt.hash(updates.password, SALT_ROUNDS);
      this.logActivity(updatedBy, 'USER_PASSWORD_CHANGED', `Changed password for: ${user.username}`);
    }

    // Update role if provided
    if (updates.roleId) {
      if (!this.roles.has(updates.roleId)) {
        return { success: false, error: 'Invalid role ID' };
      }
      const oldRole = this.roles.get(user.roleId)?.name;
      const newRole = this.roles.get(updates.roleId)?.name;
      user.roleId = updates.roleId;
      this.logActivity(updatedBy, 'USER_ROLE_CHANGED', `Changed role for ${user.username}: ${oldRole} → ${newRole}`);
    }

    // Update enabled status if provided
    if (updates.enabled !== undefined) {
      user.enabled = updates.enabled;
      this.logActivity(updatedBy, updates.enabled ? 'USER_ENABLED' : 'USER_DISABLED', `User: ${user.username}`);
    }

    this.saveUsers();
    this.emit('user:updated', user);

    console.log(`✅ User updated: ${user.username}`);

    return { success: true };
  }

  /**
   * Delete user
   */
  deleteUser(userId: string, deletedBy: string): { success: boolean; error?: string } {
    const user = this.users.get(userId);
    if (!user) {
      return { success: false, error: 'User not found' };
    }

    // Cannot delete yourself
    const session = Array.from(this.sessions.values()).find(s => s.username === deletedBy);
    if (session && session.userId === userId) {
      return { success: false, error: 'Cannot delete yourself' };
    }

    this.users.delete(userId);
    this.saveUsers();

    this.logActivity(deletedBy, 'USER_DELETED', `Deleted user: ${user.username}`);
    this.emit('user:deleted', { userId, username: user.username });

    console.log(`✅ User deleted: ${user.username}`);

    return { success: true };
  }

  /**
   * Get all users (without password hashes)
   */
  getAllUsers(): Omit<User, 'passwordHash'>[] {
    return Array.from(this.users.values()).map(user => {
      const { passwordHash, ...userWithoutPassword } = user;
      return userWithoutPassword;
    });
  }

  /**
   * Get all roles
   */
  getAllRoles(): Role[] {
    return Array.from(this.roles.values());
  }

  /**
   * Create new role
   */
  createRole(name: string, permissions: Permission[], createdBy: string): { success: boolean; role?: Role; error?: string } {
    // Check if role name already exists
    const existing = Array.from(this.roles.values()).find(r => r.name === name);
    if (existing) {
      return { success: false, error: 'Role name already exists' };
    }

    const role: Role = {
      id: `role_${uuidv4()}`,
      name,
      permissions,
      locked: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    this.roles.set(role.id, role);
    this.saveRoles();

    this.logActivity(createdBy, 'ROLE_CREATED', `Created role: ${name}`);
    this.emit('role:created', role);

    console.log(`✅ Role created: ${name}`);

    return { success: true, role };
  }

  /**
   * Update role
   */
  updateRole(roleId: string, updates: { name?: string; permissions?: Permission[] }, updatedBy: string): { success: boolean; error?: string } {
    const role = this.roles.get(roleId);
    if (!role) {
      return { success: false, error: 'Role not found' };
    }

    if (role.locked) {
      return { success: false, error: 'Cannot modify locked role (Admin)' };
    }

    if (updates.name) {
      role.name = updates.name;
    }

    if (updates.permissions) {
      role.permissions = updates.permissions;
    }

    role.updatedAt = Date.now();

    this.saveRoles();

    this.logActivity(updatedBy, 'ROLE_UPDATED', `Updated role: ${role.name}`);
    this.emit('role:updated', role);

    console.log(`✅ Role updated: ${role.name}`);

    return { success: true };
  }

  /**
   * Delete role
   */
  deleteRole(roleId: string, deletedBy: string): { success: boolean; error?: string } {
    const role = this.roles.get(roleId);
    if (!role) {
      return { success: false, error: 'Role not found' };
    }

    if (role.locked) {
      return { success: false, error: 'Cannot delete locked role (Admin)' };
    }

    // Check if any users have this role
    const usersWithRole = Array.from(this.users.values()).filter(u => u.roleId === roleId);
    if (usersWithRole.length > 0) {
      return { success: false, error: `Cannot delete role: ${usersWithRole.length} user(s) still have this role` };
    }

    this.roles.delete(roleId);
    this.saveRoles();

    this.logActivity(deletedBy, 'ROLE_DELETED', `Deleted role: ${role.name}`);
    this.emit('role:deleted', { roleId, roleName: role.name });

    console.log(`✅ Role deleted: ${role.name}`);

    return { success: true };
  }

  /**
   * Log activity
   */
  private logActivity(userId: string, action: string, details?: string, ip?: string): void {
    const user = this.users.get(userId) || Array.from(this.users.values()).find(u => u.username === userId);
    
    const log: ActivityLog = {
      id: uuidv4(),
      userId,
      username: user?.username || userId,
      action,
      details,
      timestamp: Date.now(),
      ip
    };

    this.activityLogs.push(log);

    // Save periodically (every 10 logs)
    if (this.activityLogs.length % 10 === 0) {
      this.saveActivityLogs();
    }

    this.emit('activity:logged', log);
  }

  /**
   * Get recent activity logs
   */
  getActivityLogs(limit: number = 100): ActivityLog[] {
    return this.activityLogs.slice(-limit).reverse();
  }

  /**
   * Get user count by role
   */
  getUserCountByRole(roleId: string): number {
    return Array.from(this.users.values()).filter(u => u.roleId === roleId).length;
  }
}

