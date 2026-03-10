export type TeamLifecycleStatus = 'stopped' | 'starting' | 'running' | 'hibernating' | 'error';

export type RoleRuntimeStatus = 'stopped' | 'starting' | 'idle' | 'busy' | 'error';

export type TaskRouteMode = 'explicit' | 'implicit';

export type TaskStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface OpenClawAgentConfig {
  provider?: string;
  model: string;
  systemPrompt: string;
  temperature?: number;
  maxTokens?: number;
}

export interface TeamRoleDefinition {
  id: string;
  name: string;
  personality: string;
  responsibilities: string[];
  boundaries: string[];
  keywords: string[];
  enabled: boolean;
  agent?: OpenClawAgentConfig;
}

export interface FeishuGatewayConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  verificationToken: string;
  encryptKey: string;
  botName: string;
}

export interface VirtualTeam {
  id: string;
  name: string;
  domain: string;
  description: string;
  templateId?: string;
  createdAt: string;
  updatedAt: string;
  status: TeamLifecycleStatus;
  lastError?: string;
  roles: TeamRoleDefinition[];
  feishu: FeishuGatewayConfig;
}

export interface TeamTemplate {
  id: string;
  name: string;
  domain: string;
  description: string;
  roles: TeamRoleDefinition[];
}

export interface TeamTask {
  id: string;
  teamId: string;
  input: string;
  requestedAt: string;
  routeMode: TaskRouteMode;
  requestedRoleId?: string;
  assignedRoleId: string;
  status: TaskStatus;
  startedAt?: string;
  completedAt?: string;
  result?: string;
  error?: string;
}

export interface TeamAuditLogEntry {
  id: string;
  teamId: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: 'orchestrator' | 'runtime' | 'gateway' | 'task';
  message: string;
  meta?: Record<string, unknown>;
}

export interface RoleRuntimeSnapshot {
  teamId: string;
  roleId: string;
  roleName: string;
  status: RoleRuntimeStatus;
  pid?: number;
  startedAt?: string;
  lastHeartbeatAt?: string;
  currentTaskId?: string;
  lastError?: string;
}

export interface TeamRuntimeSnapshot {
  teamId: string;
  status: TeamLifecycleStatus;
  roles: RoleRuntimeSnapshot[];
  queuedTasks: number;
  runningTasks: number;
  gatewayConnected: boolean;
  lastUpdatedAt: string;
  lastError?: string;
}

export interface CreateTeamPayload {
  name: string;
  domain: string;
  description: string;
  templateId?: string;
  roles: TeamRoleDefinition[];
  feishu?: Partial<FeishuGatewayConfig>;
}

export interface UpdateTeamPayload {
  name?: string;
  domain?: string;
  description?: string;
  roles?: TeamRoleDefinition[];
}

export interface UpdateFeishuPayload {
  enabled?: boolean;
  appId?: string;
  appSecret?: string;
  verificationToken?: string;
  encryptKey?: string;
  botName?: string;
}

export interface DispatchTaskPayload {
  input: string;
  requestedRoleId?: string;
}

export interface TeamEventMap {
  'team-changed': (team: VirtualTeam) => void;
  'team-removed': (teamId: string) => void;
  'runtime-changed': (snapshot: TeamRuntimeSnapshot) => void;
  'task-changed': (task: TeamTask) => void;
  'log': (entry: TeamAuditLogEntry) => void;
}

export interface PersistedTeamStore {
  version: 1;
  teams: VirtualTeam[];
}
