import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { findTeamTemplate, listTeamTemplates } from './templates';
import { TeamPersistenceStore } from './store';
import { TeamProcessSupervisor } from './process-supervisor';
import { routeRole } from './routing';
import { logger } from '../utils/logger';
import type {
  CreateTeamPayload,
  DispatchTaskPayload,
  FeishuGatewayConfig,
  OpenClawAgentConfig,
  RoleRuntimeSnapshot,
  TeamAuditLogEntry,
  TeamRoleDefinition,
  TeamRuntimeSnapshot,
  TeamTask,
  TeamTemplate,
  UpdateFeishuPayload,
  UpdateTeamPayload,
  VirtualTeam,
} from './types';

const FEISHU_SECRET_MASK = '********';
const DEFAULT_AGENT_PROVIDER = 'openclaw';
const DEFAULT_AGENT_MODEL = 'auto';
const DEFAULT_AGENT_TEMPERATURE = 0.2;
const DEFAULT_AGENT_MAX_TOKENS = 2048;
const AGENT_MIN_TEMPERATURE = 0;
const AGENT_MAX_TEMPERATURE = 2;
const AGENT_MIN_MAX_TOKENS = 128;
const AGENT_MAX_MAX_TOKENS = 32768;

function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function assertTeamId(teamId: string): void {
  if (!/^[a-z0-9][a-z0-9-_]{1,63}$/i.test(teamId)) {
    throw new Error(`Invalid team id: ${teamId}`);
  }
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
}

function buildDefaultSystemPrompt(roleName: string, personality: string): string {
  return [
    `You are ${roleName}.`,
    `Persona: ${personality}.`,
    'Follow responsibilities and boundaries defined in SOUL.md.',
    'Return structured, concise, and actionable output.',
  ].join('\n');
}

function normalizeAgentConfig(
  agent: OpenClawAgentConfig | undefined,
  roleName: string,
  personality: string,
): OpenClawAgentConfig {
  const provider = agent?.provider?.trim() || DEFAULT_AGENT_PROVIDER;
  const model = agent?.model?.trim() || DEFAULT_AGENT_MODEL;
  const systemPrompt =
    agent?.systemPrompt?.trim() || buildDefaultSystemPrompt(roleName, personality);

  const rawTemperature = typeof agent?.temperature === 'number'
    ? agent.temperature
    : DEFAULT_AGENT_TEMPERATURE;
  const rawMaxTokens = typeof agent?.maxTokens === 'number'
    ? agent.maxTokens
    : DEFAULT_AGENT_MAX_TOKENS;

  return {
    provider,
    model,
    systemPrompt,
    temperature: clampNumber(rawTemperature, AGENT_MIN_TEMPERATURE, AGENT_MAX_TEMPERATURE),
    maxTokens: Math.round(
      clampNumber(rawMaxTokens, AGENT_MIN_MAX_TOKENS, AGENT_MAX_MAX_TOKENS),
    ),
  };
}

function normalizeRole(role: TeamRoleDefinition): TeamRoleDefinition {
  const roleId = sanitizeId(role.id || role.name);
  if (!roleId) {
    throw new Error(`Invalid role id for role ${role.name}`);
  }

  const roleName = role.name?.trim() || roleId;
  const personality = role.personality?.trim() || 'Professional and focused.';

  return {
    id: roleId,
    name: roleName,
    personality,
    responsibilities: normalizeStringList(role.responsibilities),
    boundaries: normalizeStringList(role.boundaries),
    keywords: normalizeStringList(role.keywords).map((item) => item.toLowerCase()),
    enabled: role.enabled !== false,
    agent: normalizeAgentConfig(role.agent, roleName, personality),
  };
}

function uniqueByRoleId(roles: TeamRoleDefinition[]): TeamRoleDefinition[] {
  const seen = new Set<string>();
  const result: TeamRoleDefinition[] = [];

  for (const role of roles) {
    if (seen.has(role.id)) continue;
    seen.add(role.id);
    result.push(role);
  }

  return result;
}

function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 4) return FEISHU_SECRET_MASK;
  return `${secret.slice(0, 2)}${'*'.repeat(Math.max(4, secret.length - 4))}${secret.slice(-2)}`;
}

function cloneTeam(team: VirtualTeam): VirtualTeam {
  return JSON.parse(JSON.stringify(team)) as VirtualTeam;
}

function buildDefaultFeishuConfig(input?: Partial<FeishuGatewayConfig>): FeishuGatewayConfig {
  return {
    enabled: input?.enabled ?? false,
    appId: input?.appId?.trim() ?? '',
    appSecret: input?.appSecret?.trim() ?? '',
    verificationToken: input?.verificationToken?.trim() ?? '',
    encryptKey: input?.encryptKey?.trim() ?? '',
    botName: input?.botName?.trim() || 'AI Virtual Team',
  };
}

export class TeamOrchestrator extends EventEmitter {
  private readonly persistence = new TeamPersistenceStore();
  private readonly supervisor = new TeamProcessSupervisor();

  private readonly teams = new Map<string, VirtualTeam>();
  private readonly taskMap = new Map<string, TeamTask>();
  private readonly teamTaskOrder = new Map<string, string[]>();
  private readonly teamTaskQueue = new Map<string, string[]>();
  private readonly teamLogs = new Map<string, TeamAuditLogEntry[]>();
  private readonly drainingQueue = new Set<string>();

  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    super();

    this.supervisor.on('runtime-status', (snapshot: RoleRuntimeSnapshot) => {
      this.emitRuntimeSnapshot(snapshot.teamId);
    });

    this.supervisor.on('runtime-log', (event: { teamId: string; roleId: string; level: 'info' | 'warn' | 'error'; message: string }) => {
      const runtimeMessage = `[team=${event.teamId} role=${event.roleId}] ${event.message}`;
      if (event.level === 'error') {
        logger.error(`Role runtime error ${runtimeMessage}`);
      } else if (event.level === 'warn') {
        logger.warn(`Role runtime warning ${runtimeMessage}`);
      } else {
        logger.info(`Role runtime info ${runtimeMessage}`);
      }
      this.appendLog(event.teamId, {
        level: event.level,
        source: 'runtime',
        message: `[${event.roleId}] ${event.message}`,
      });
    });

    this.supervisor.on('task-result', (event: { teamId: string; roleId: string; taskId: string; output: string }) => {
      const task = this.taskMap.get(event.taskId);
      if (!task) return;
      task.status = 'completed';
      task.completedAt = new Date().toISOString();
      task.result = event.output;
      this.emit('task-changed', { ...task });
      this.appendLog(event.teamId, {
        level: 'info',
        source: 'task',
        message: `Task ${task.id} completed by role ${event.roleId}`,
      });
      void this.drainTeamQueue(event.teamId);
      this.emitRuntimeSnapshot(event.teamId);
    });

    this.supervisor.on('task-error', (event: { teamId: string; roleId: string; taskId: string; error: string }) => {
      const task = this.taskMap.get(event.taskId);
      if (!task) return;
      task.status = 'failed';
      task.completedAt = new Date().toISOString();
      task.error = event.error;
      this.emit('task-changed', { ...task });
      this.appendLog(event.teamId, {
        level: 'error',
        source: 'task',
        message: `Task ${task.id} failed in role ${event.roleId}: ${event.error}`,
      });
      void this.drainTeamQueue(event.teamId);
      this.emitRuntimeSnapshot(event.teamId);
    });
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return;
    }
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.initPromise = (async () => {
      const persistedTeams = await this.persistence.listTeams();
      let recoveredTeamCount = 0;

      for (const team of persistedTeams) {
        // Runtime processes are in-memory only; after app restart we must not keep stale
        // "running/starting/hibernating" statuses from disk.
        if (team.status === 'running' || team.status === 'starting' || team.status === 'hibernating') {
          team.status = 'stopped';
          team.updatedAt = new Date().toISOString();
          team.lastError = undefined;
          recoveredTeamCount += 1;
        }
        this.teams.set(team.id, team);
        this.teamTaskOrder.set(team.id, []);
        this.teamTaskQueue.set(team.id, []);
        this.teamLogs.set(team.id, []);
        this.emitRuntimeSnapshot(team.id);
      }

      if (recoveredTeamCount > 0) {
        await this.persistence.saveTeams(persistedTeams);
        logger.info(`Recovered ${recoveredTeamCount} team(s) to stopped state after app restart`);
      }

      this.initialized = true;
      logger.info(`TeamOrchestrator initialized with ${persistedTeams.length} team(s)`);
    })();

    try {
      await this.initPromise;
    } finally {
      this.initPromise = null;
    }
  }

  listTemplates(locale?: string): TeamTemplate[] {
    return listTeamTemplates(locale).map((template) => JSON.parse(JSON.stringify(template)) as TeamTemplate);
  }

  listTeams(): VirtualTeam[] {
    return [...this.teams.values()].map((team) => this.toPublicTeam(team));
  }

  getTeam(teamId: string): VirtualTeam | null {
    const team = this.teams.get(teamId);
    return team ? this.toPublicTeam(team) : null;
  }

  private getRequiredTeam(teamId: string): VirtualTeam {
    assertTeamId(teamId);
    const team = this.teams.get(teamId);
    if (!team) {
      throw new Error(`Team not found: ${teamId}`);
    }
    return team;
  }

  private toPublicTeam(team: VirtualTeam): VirtualTeam {
    const cloned = cloneTeam(team);
    cloned.feishu.appSecret = maskSecret(cloned.feishu.appSecret);
    return cloned;
  }

  private emitTeamChanged(team: VirtualTeam): void {
    this.emit('team-changed', this.toPublicTeam(team));
  }

  private emitTeamRemoved(teamId: string): void {
    this.emit('team-removed', teamId);
  }

  private appendLog(teamId: string, input: {
    level: 'info' | 'warn' | 'error';
    source: 'orchestrator' | 'runtime' | 'gateway' | 'task';
    message: string;
    meta?: Record<string, unknown>;
  }): void {
    const entry: TeamAuditLogEntry = {
      id: randomUUID(),
      teamId,
      timestamp: new Date().toISOString(),
      level: input.level,
      source: input.source,
      message: input.message,
      meta: input.meta,
    };

    const entries = this.teamLogs.get(teamId) ?? [];
    entries.push(entry);
    if (entries.length > 800) {
      entries.splice(0, entries.length - 800);
    }
    this.teamLogs.set(teamId, entries);
    this.emit('log', { ...entry });
  }

  getLogs(teamId: string, limit = 100): TeamAuditLogEntry[] {
    assertTeamId(teamId);
    const entries = this.teamLogs.get(teamId) ?? [];
    return entries.slice(Math.max(0, entries.length - limit)).map((entry) => ({ ...entry }));
  }

  getTasks(teamId: string, limit = 100): TeamTask[] {
    assertTeamId(teamId);
    const taskOrder = this.teamTaskOrder.get(teamId) ?? [];
    return taskOrder
      .slice(Math.max(0, taskOrder.length - limit))
      .map((taskId) => this.taskMap.get(taskId))
      .filter((task): task is TeamTask => !!task)
      .map((task) => ({ ...task }));
  }

  getRuntime(teamId: string): TeamRuntimeSnapshot {
    assertTeamId(teamId);
    return this.computeRuntimeSnapshot(teamId);
  }

  getRuntimeOverview(): TeamRuntimeSnapshot[] {
    return [...this.teams.keys()].map((teamId) => this.computeRuntimeSnapshot(teamId));
  }

  private emitRuntimeSnapshot(teamId: string): void {
    if (!this.teams.has(teamId)) return;
    const snapshot = this.computeRuntimeSnapshot(teamId);
    this.emit('runtime-changed', { ...snapshot, roles: snapshot.roles.map((role) => ({ ...role })) });
  }

  private computeRuntimeSnapshot(teamId: string): TeamRuntimeSnapshot {
    const team = this.getRequiredTeam(teamId);
    const runtimeByRole = new Map(this.supervisor.getTeamSnapshots(teamId).map((snapshot) => [snapshot.roleId, snapshot]));

    const roleSnapshots = team.roles.map((role) => {
      const runtime = runtimeByRole.get(role.id);
      if (runtime) {
        return runtime;
      }
      return {
        teamId,
        roleId: role.id,
        roleName: role.name,
        status: 'stopped',
      } as RoleRuntimeSnapshot;
    });

    const runningTasks = (this.teamTaskOrder.get(teamId) ?? [])
      .map((taskId) => this.taskMap.get(taskId))
      .filter((task): task is TeamTask => !!task)
      .filter((task) => task.status === 'running').length;

    const queuedTasks = this.teamTaskQueue.get(teamId)?.length ?? 0;

    return {
      teamId,
      status: team.status,
      roles: roleSnapshots,
      runningTasks,
      queuedTasks,
      gatewayConnected:
        team.status === 'running' &&
        team.feishu.enabled &&
        Boolean(team.feishu.appId && team.feishu.appSecret),
      lastUpdatedAt: new Date().toISOString(),
      lastError: team.lastError,
    };
  }

  private buildTeamId(rawName: string): string {
    const base = sanitizeId(rawName || `team-${Date.now()}`);
    if (!base) {
      return `team-${Date.now()}`;
    }

    let candidate = base;
    let index = 1;
    while (this.teams.has(candidate)) {
      candidate = `${base}-${index}`;
      index += 1;
    }
    return candidate;
  }

  private validateRoles(roles: TeamRoleDefinition[]): TeamRoleDefinition[] {
    if (!Array.isArray(roles) || roles.length === 0) {
      throw new Error('At least one role is required to create a team');
    }

    const normalized = uniqueByRoleId(roles.map((role) => normalizeRole(role)));
    if (normalized.length === 0) {
      throw new Error('No valid roles provided');
    }

    return normalized;
  }

  async createTeam(payload: CreateTeamPayload): Promise<VirtualTeam> {
    await this.ensureInitialized();

    const name = payload.name?.trim();
    if (!name) {
      throw new Error('Team name is required');
    }

    const roles = this.validateRoles(payload.roles);
    const now = new Date().toISOString();
    const teamId = this.buildTeamId(name);

    const team: VirtualTeam = {
      id: teamId,
      name,
      domain: payload.domain?.trim() || 'general',
      description: payload.description?.trim() || '',
      templateId: payload.templateId,
      createdAt: now,
      updatedAt: now,
      status: 'stopped',
      roles,
      feishu: buildDefaultFeishuConfig(payload.feishu),
    };

    await this.persistence.ensureTeamFilesystem(team);
    await this.persistence.saveTeam(team);

    this.teams.set(team.id, team);
    this.teamTaskOrder.set(team.id, []);
    this.teamTaskQueue.set(team.id, []);
    this.teamLogs.set(team.id, []);

    this.appendLog(team.id, {
      level: 'info',
      source: 'orchestrator',
      message: `Team created from ${team.templateId ? `template ${team.templateId}` : 'custom configuration'}`,
    });
    this.emitTeamChanged(team);
    this.emitRuntimeSnapshot(team.id);
    return this.toPublicTeam(team);
  }

  async createTeamFromTemplate(templateId: string, customName?: string, locale?: string): Promise<VirtualTeam> {
    await this.ensureInitialized();
    const template = findTeamTemplate(templateId, locale);
    if (!template) {
      throw new Error(`Template not found: ${templateId}`);
    }

    return this.createTeam({
      name: customName?.trim() || template.name,
      domain: template.domain,
      description: template.description,
      templateId: template.id,
      roles: template.roles,
    });
  }

  async updateTeam(teamId: string, payload: UpdateTeamPayload): Promise<VirtualTeam> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);

    if (payload.name?.trim()) {
      team.name = payload.name.trim();
    }
    if (payload.domain?.trim()) {
      team.domain = payload.domain.trim();
    }
    if (payload.description !== undefined) {
      team.description = payload.description.trim();
    }

    let roleStructureChanged = false;
    if (payload.roles) {
      const normalizedRoles = this.validateRoles(payload.roles);
      const oldRoleSignature = JSON.stringify(team.roles.map((role) => role.id));
      const nextRoleSignature = JSON.stringify(normalizedRoles.map((role) => role.id));
      roleStructureChanged = oldRoleSignature !== nextRoleSignature;
      team.roles = normalizedRoles;
    }

    team.updatedAt = new Date().toISOString();
    team.lastError = undefined;

    await this.persistence.ensureTeamFilesystem(team);
    await this.persistence.cleanupStaleRoleDirectories(team);
    await this.persistence.saveTeam(team);

    this.appendLog(team.id, {
      level: 'info',
      source: 'orchestrator',
      message: 'Team configuration updated',
    });

    if (roleStructureChanged && team.status === 'running') {
      await this.hibernateTeam(team.id);
      await this.startTeam(team.id);
    }

    this.emitTeamChanged(team);
    this.emitRuntimeSnapshot(team.id);
    return this.toPublicTeam(team);
  }

  async updateFeishu(teamId: string, payload: UpdateFeishuPayload): Promise<VirtualTeam> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);

    if (payload.enabled !== undefined) {
      team.feishu.enabled = payload.enabled;
    }
    if (payload.appId !== undefined) {
      team.feishu.appId = payload.appId.trim();
    }
    if (payload.appSecret !== undefined) {
      const candidate = payload.appSecret.trim();
      if (candidate && candidate !== FEISHU_SECRET_MASK) {
        team.feishu.appSecret = candidate;
      }
      if (!candidate) {
        team.feishu.appSecret = '';
      }
    }
    if (payload.verificationToken !== undefined) {
      team.feishu.verificationToken = payload.verificationToken.trim();
    }
    if (payload.encryptKey !== undefined) {
      team.feishu.encryptKey = payload.encryptKey.trim();
    }
    if (payload.botName !== undefined) {
      team.feishu.botName = payload.botName.trim() || team.feishu.botName;
    }

    team.updatedAt = new Date().toISOString();
    await this.persistence.saveTeam(team);

    this.appendLog(team.id, {
      level: 'info',
      source: 'gateway',
      message: 'Feishu gateway settings updated',
      meta: {
        enabled: team.feishu.enabled,
        appIdConfigured: Boolean(team.feishu.appId),
        appSecretConfigured: Boolean(team.feishu.appSecret),
      },
    });

    this.emitTeamChanged(team);
    this.emitRuntimeSnapshot(team.id);
    return this.toPublicTeam(team);
  }

  async startTeam(teamId: string): Promise<TeamRuntimeSnapshot> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);
    const enabledRoles = team.roles.filter((role) => role.enabled);

    if (enabledRoles.length === 0) {
      team.status = 'error';
      team.lastError = 'No enabled roles to start';
      await this.persistence.saveTeam(team);
      this.emitTeamChanged(team);
      this.emitRuntimeSnapshot(team.id);
      throw new Error(team.lastError);
    }

    if (team.status === 'running') {
      const runtimeByRole = new Map(
        this.supervisor.getTeamSnapshots(teamId).map((snapshot) => [snapshot.roleId, snapshot.status]),
      );
      const missingOrUnhealthyRuntime = enabledRoles.some((role) => {
        const status = runtimeByRole.get(role.id);
        return !status || status === 'stopped' || status === 'error';
      });

      if (!missingOrUnhealthyRuntime) {
        return this.computeRuntimeSnapshot(teamId);
      }

      this.appendLog(team.id, {
        level: 'warn',
        source: 'orchestrator',
        message: 'Detected stale role runtime state while team marked running, rebuilding runtimes',
      });

      await this.supervisor.stopTeam(team.id);
    }

    try {
      team.status = 'starting';
      team.lastError = undefined;
      team.updatedAt = new Date().toISOString();
      await this.persistence.ensureTeamFilesystem(team);
      await this.persistence.saveTeam(team);
      this.emitTeamChanged(team);
      this.emitRuntimeSnapshot(team.id);

      for (const role of enabledRoles) {
        const soulPath = this.persistence.getRoleSoulPath(team.id, role.id);
        await this.supervisor.startRole({
          teamId: team.id,
          role,
          soulPath,
        });
      }

      team.status = 'running';
      team.lastError = undefined;
      team.updatedAt = new Date().toISOString();
      await this.persistence.saveTeam(team);

      this.appendLog(team.id, {
        level: 'info',
        source: 'orchestrator',
        message: `Team started with ${enabledRoles.length} role process(es)`,
      });

      this.emitTeamChanged(team);
      this.emitRuntimeSnapshot(team.id);
      return this.computeRuntimeSnapshot(team.id);
    } catch (error) {
      team.status = 'error';
      team.lastError = String(error);
      team.updatedAt = new Date().toISOString();
      await this.persistence.saveTeam(team);
      this.appendLog(team.id, {
        level: 'error',
        source: 'orchestrator',
        message: `Failed to start team: ${team.lastError}`,
      });
      this.emitTeamChanged(team);
      this.emitRuntimeSnapshot(team.id);
      throw error;
    }
  }

  async hibernateTeam(teamId: string): Promise<TeamRuntimeSnapshot> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);

    if (team.status === 'stopped') {
      return this.computeRuntimeSnapshot(teamId);
    }

    team.status = 'hibernating';
    team.updatedAt = new Date().toISOString();
    await this.persistence.saveTeam(team);
    this.emitTeamChanged(team);
    this.emitRuntimeSnapshot(team.id);

    await this.supervisor.stopTeam(team.id);

    team.status = 'stopped';
    team.lastError = undefined;
    team.updatedAt = new Date().toISOString();
    await this.persistence.saveTeam(team);

    this.appendLog(team.id, {
      level: 'info',
      source: 'orchestrator',
      message: 'Team hibernated and all role runtimes stopped',
    });

    this.emitTeamChanged(team);
    this.emitRuntimeSnapshot(team.id);
    return this.computeRuntimeSnapshot(team.id);
  }

  async dissolveTeam(teamId: string): Promise<void> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);

    await this.supervisor.stopTeam(team.id);
    await this.persistence.removeTeam(team.id);

    this.teams.delete(team.id);
    this.teamTaskQueue.delete(team.id);
    this.teamTaskOrder.delete(team.id);
    this.teamLogs.delete(team.id);

    this.emitTeamRemoved(team.id);
  }

  async dispatchTask(teamId: string, payload: DispatchTaskPayload): Promise<TeamTask> {
    await this.ensureInitialized();
    const team = this.getRequiredTeam(teamId);

    if (team.status !== 'running') {
      throw new Error('Team is not running. Start the team before dispatching tasks.');
    }

    const input = payload.input?.trim();
    if (!input) {
      throw new Error('Task input is required');
    }

    const routed = routeRole(team.roles, input, payload.requestedRoleId);
    const task: TeamTask = {
      id: randomUUID(),
      teamId: team.id,
      input,
      requestedAt: new Date().toISOString(),
      routeMode: routed.mode,
      requestedRoleId: routed.requestedRoleId,
      assignedRoleId: routed.role.id,
      status: 'queued',
    };

    this.taskMap.set(task.id, task);

    const order = this.teamTaskOrder.get(team.id) ?? [];
    order.push(task.id);
    this.teamTaskOrder.set(team.id, order);

    const queue = this.teamTaskQueue.get(team.id) ?? [];
    queue.push(task.id);
    this.teamTaskQueue.set(team.id, queue);

    this.emit('task-changed', { ...task });
    this.appendLog(team.id, {
      level: 'info',
      source: 'task',
      message: `Task queued for role ${routed.role.name}`,
      meta: {
        taskId: task.id,
        routeMode: task.routeMode,
        assignedRoleId: task.assignedRoleId,
      },
    });

    this.emitRuntimeSnapshot(team.id);
    await this.drainTeamQueue(team.id);
    return { ...task };
  }

  private async drainTeamQueue(teamId: string): Promise<void> {
    if (this.drainingQueue.has(teamId)) {
      return;
    }

    // Serialize queue draining per team to avoid duplicate dispatch attempts.
    this.drainingQueue.add(teamId);

    try {
      const queue = this.teamTaskQueue.get(teamId);
      if (!queue || queue.length === 0) {
        return;
      }

      while (true) {
        const queueIds = this.teamTaskQueue.get(teamId);
        if (!queueIds || queueIds.length === 0) {
          break;
        }

        const runtimeState = new Map(
          this.supervisor
            .getTeamSnapshots(teamId)
            .map((snapshot) => [snapshot.roleId, snapshot.status]),
        );

        let dispatchedAny = false;

        for (let index = 0; index < queueIds.length; index += 1) {
          const taskId = queueIds[index];
          const task = this.taskMap.get(taskId);
          if (!task || task.status !== 'queued') {
            queueIds.splice(index, 1);
            index -= 1;
            continue;
          }

          const roleStatus = runtimeState.get(task.assignedRoleId);
          if (roleStatus !== 'idle') {
            continue;
          }

          task.status = 'running';
          task.startedAt = new Date().toISOString();
          this.emit('task-changed', { ...task });

          queueIds.splice(index, 1);
          index -= 1;

          try {
            await this.supervisor.dispatchTask(teamId, task.assignedRoleId, task.id, task.input);
            runtimeState.set(task.assignedRoleId, 'busy');
            dispatchedAny = true;
          } catch (error) {
            task.status = 'failed';
            task.error = String(error);
            task.completedAt = new Date().toISOString();
            this.emit('task-changed', { ...task });
            this.appendLog(teamId, {
              level: 'error',
              source: 'task',
              message: `Task ${task.id} dispatch failed: ${task.error}`,
            });
          }
        }

        if (!dispatchedAny) {
          break;
        }
      }
    } finally {
      this.drainingQueue.delete(teamId);
      this.emitRuntimeSnapshot(teamId);
    }
  }

  async shutdownAllTeams(): Promise<void> {
    await this.supervisor.stopAll();

    for (const team of this.teams.values()) {
      if (team.status === 'running' || team.status === 'starting' || team.status === 'hibernating') {
        team.status = 'stopped';
        team.updatedAt = new Date().toISOString();
        await this.persistence.saveTeam(team);
      }
    }
  }
}
