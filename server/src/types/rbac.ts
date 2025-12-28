/**
 * RBAC (Role-Based Access Control) Types
 */

// Permissions enum - granular permissions for role-based access
export enum Permission {
  // View permissions
  VIEW_DASHBOARD = 'view:dashboard',
  VIEW_METRICS = 'view:metrics',
  VIEW_GAMES = 'view:games',
  VIEW_PLAYERS = 'view:players',
  VIEW_SECURITY = 'view:security',
  
  // Config permissions
  CONFIG_VIEW = 'config:view',
  CONFIG_MODIFY = 'config:modify',
  CONFIG_SERVER_STATE = 'config:server_state',
  
  // Action permissions
  ACTION_END_GAMES = 'action:end_games',
  ACTION_KICK_PLAYER = 'action:kick_player',
  ACTION_BAN_PLAYER = 'action:ban_player',
  ACTION_CLEAR_QUEUE = 'action:clear_queue',
  ACTION_RESTART_SERVER = 'action:restart_server',
  ACTION_TERMINATE_ALL = 'action:terminate_all',
  
  // Management permissions
  MANAGE_USERS = 'manage:users',
  MANAGE_ROLES = 'manage:roles',
  
  // Security permissions
  SECURITY_VIEW = 'security:view',
  SECURITY_UNBAN = 'security:unban',
}

// Role interface
export interface Role {
  id: string;
  name: string;
  permissions: Permission[];
  locked: boolean; // If true, role cannot be modified/deleted
  createdAt: number;
  updatedAt: number;
}

// User interface
export interface User {
  id: string;
  username: string;
  passwordHash: string;
  roleId: string;
  enabled: boolean;
  createdAt: number;
  lastLogin?: number;
  createdBy?: string; // Username of creator
}

// User session
export interface UserSession {
  userId: string;
  username: string;
  roleId: string;
  roleName: string;
  permissions: Permission[];
  loginTime: number;
  socketId: string;
}

// Activity log entry
export interface ActivityLog {
  id: string;
  userId: string;
  username: string;
  action: string;
  details?: string;
  timestamp: number;
  ip?: string;
}

