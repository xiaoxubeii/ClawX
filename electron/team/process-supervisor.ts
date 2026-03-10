import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import type { RoleRuntimeSnapshot, RoleRuntimeStatus, TeamRoleDefinition } from './types';

interface StartRoleInput {
  teamId: string;
  role: TeamRoleDefinition;
  soulPath: string;
}

interface RuntimeRecord {
  key: string;
  teamId: string;
  roleId: string;
  roleName: string;
  soulPath: string;
  process: ChildProcess;
  status: RoleRuntimeStatus;
  startedAt?: string;
  lastHeartbeatAt?: string;
  currentTaskId?: string;
  lastError?: string;
}

interface RuntimeMessage {
  type?: string;
  taskId?: string;
  output?: string;
  error?: string;
  ts?: number;
  busy?: boolean;
  currentTaskId?: string | null;
}

export interface RuntimeTaskResult {
  teamId: string;
  roleId: string;
  taskId: string;
  output: string;
}

export interface RuntimeTaskError {
  teamId: string;
  roleId: string;
  taskId: string;
  error: string;
}

// Lightweight role runtime script executed in a dedicated Node process.
// It keeps role isolation while avoiding direct renderer access.
const WORKER_BOOTSTRAP_SCRIPT = [
  "const fs = require('node:fs/promises');",
  "const teamId = process.env.CLAWX_TEAM_ID || 'unknown-team';",
  "const roleId = process.env.CLAWX_ROLE_ID || 'unknown-role';",
  "const roleName = process.env.CLAWX_ROLE_NAME || roleId;",
  "const soulPath = process.env.CLAWX_SOUL_PATH || '';",
  'let busy = false;',
  'let currentTaskId = null;',
  "let cachedSoul = '';",
  'function send(payload) {',
  "  if (typeof process.send === 'function') {",
  '    process.send(payload);',
  '  }',
  '}',
  'async function readSoul() {',
  "  if (!soulPath) return '';",
  '  if (cachedSoul) return cachedSoul;',
  '  try {',
  "    cachedSoul = await fs.readFile(soulPath, 'utf-8');",
  '    return cachedSoul;',
  '  } catch {',
  "    return '';",
  '  }',
  '}',
  'function summarizePersona(rawSoul) {',
  "  if (!rawSoul) return 'No SOUL profile loaded.';",
  "  const compact = rawSoul.replace(/\\s+/g, ' ').trim();",
  '  if (!compact) return "No SOUL profile loaded.";',
  "  return compact.slice(0, 220) + (compact.length > 220 ? '...' : '');",
  '}',
  'function buildOutput(taskInput, personaSummary) {',
  "  const taskSnippet = taskInput.slice(0, 640) + (taskInput.length > 640 ? '...' : '');",
  "  return [",
  "    `Role: ${roleName} (${roleId})`,",
  "    `Team: ${teamId}`,",
  "    'Work Summary:',",
  "    `- Interpreted request: ${taskSnippet || '(empty input)'}`,",
  "    `- Persona anchor: ${personaSummary}`,",
  "    '- Proposed next action: execute role-specific analysis and return structured deliverables.'",
  "  ].join('\\n');",
  '}',
  'send({ type: "ready", ts: Date.now(), pid: process.pid });',
  'const heartbeat = setInterval(() => {',
  '  send({ type: "heartbeat", ts: Date.now(), busy, currentTaskId });',
  '}, 4000);',
  'heartbeat.unref();',
  'process.on("message", async (payload) => {',
  '  if (!payload || typeof payload !== "object") return;',
  '  if (payload.type === "shutdown") {',
  '    send({ type: "shutdown-ack", ts: Date.now() });',
  '    process.exit(0);',
  '    return;',
  '  }',
  '  if (payload.type !== "task") return;',
  '  if (busy) {',
  '    send({ type: "task-error", taskId: String(payload.taskId || ""), error: "role runtime is busy", ts: Date.now() });',
  '    return;',
  '  }',
  '  busy = true;',
  '  currentTaskId = String(payload.taskId || "");',
  '  send({ type: "task-started", taskId: currentTaskId, ts: Date.now() });',
  '  try {',
  '    const personaSummary = summarizePersona(await readSoul());',
  '    const input = typeof payload.input === "string" ? payload.input : "";',
  '    const latencyMs = Math.min(4500, Math.max(900, input.length * 18));',
  '    await new Promise((resolve) => setTimeout(resolve, latencyMs));',
  '    send({ type: "task-result", taskId: currentTaskId, output: buildOutput(input, personaSummary), ts: Date.now() });',
  '  } catch (error) {',
  '    send({ type: "task-error", taskId: currentTaskId, error: String(error), ts: Date.now() });',
  '  } finally {',
  '    busy = false;',
  '    currentTaskId = null;',
  '  }',
  '});',
  'process.on("SIGTERM", () => process.exit(0));',
].join('\n');

function runtimeKey(teamId: string, roleId: string): string {
  return `${teamId}:${roleId}`;
}

function toSnapshot(record: RuntimeRecord): RoleRuntimeSnapshot {
  return {
    teamId: record.teamId,
    roleId: record.roleId,
    roleName: record.roleName,
    status: record.status,
    pid: record.process.pid,
    startedAt: record.startedAt,
    lastHeartbeatAt: record.lastHeartbeatAt,
    currentTaskId: record.currentTaskId,
    lastError: record.lastError,
  };
}

export class TeamProcessSupervisor extends EventEmitter {
  private readonly runtimes = new Map<string, RuntimeRecord>();

  private async waitForReady(record: RuntimeRecord, timeoutMs = 5000): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        record.process.removeListener('message', onMessage);
        record.process.removeListener('error', onError);
        record.process.removeListener('exit', onExit);
        fn();
      };

      const onMessage = (raw: unknown) => {
        if (!raw || typeof raw !== 'object') return;
        const message = raw as RuntimeMessage;
        if (message.type === 'ready') {
          finish(resolve);
        }
      };

      const onError = (error: Error) => {
        finish(() => reject(error));
      };

      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        finish(() => reject(new Error(
          `Role runtime exited before ready (team=${record.teamId}, role=${record.roleId}, code=${code}, signal=${signal})`,
        )));
      };

      const timeout = setTimeout(() => {
        finish(() => reject(new Error(
          `Role runtime startup timeout after ${timeoutMs}ms (team=${record.teamId}, role=${record.roleId})`,
        )));
      }, timeoutMs);
      timeout.unref();

      record.process.on('message', onMessage);
      record.process.on('error', onError);
      record.process.on('exit', onExit);
    });
  }

  async startRole(input: StartRoleInput): Promise<RoleRuntimeSnapshot> {
    const key = runtimeKey(input.teamId, input.role.id);
    const existing = this.runtimes.get(key);
    if (existing && existing.status !== 'stopped') {
      return toSnapshot(existing);
    }

    const child = spawn(process.execPath, ['-e', WORKER_BOOTSTRAP_SCRIPT], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...process.env,
        // Main process execPath is Electron in dev/packaged mode. Force Node
        // semantics so `-e` runs the worker bootstrap script instead of being
        // interpreted as an Electron app path.
        ELECTRON_RUN_AS_NODE: '1',
        CLAWX_TEAM_ID: input.teamId,
        CLAWX_ROLE_ID: input.role.id,
        CLAWX_ROLE_NAME: input.role.name,
        CLAWX_SOUL_PATH: input.soulPath,
      },
      windowsHide: true,
    });

    const record: RuntimeRecord = {
      key,
      teamId: input.teamId,
      roleId: input.role.id,
      roleName: input.role.name,
      soulPath: input.soulPath,
      process: child,
      status: 'starting',
      startedAt: new Date().toISOString(),
    };

    this.runtimes.set(key, record);
    this.emit('runtime-status', toSnapshot(record));

    child.stdout?.on('data', (chunk) => {
      this.emit('runtime-log', {
        teamId: record.teamId,
        roleId: record.roleId,
        level: 'info' as const,
        message: String(chunk).trim(),
      });
    });

    child.stderr?.on('data', (chunk) => {
      const line = String(chunk).trim();
      if (!line) return;
      record.lastError = line;
      this.emit('runtime-log', {
        teamId: record.teamId,
        roleId: record.roleId,
        level: 'warn' as const,
        message: line,
      });
    });

    child.on('message', (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const message = raw as RuntimeMessage;
      this.handleRuntimeMessage(record, message);
    });

    child.on('error', (error) => {
      record.status = 'error';
      record.lastError = String(error);
      this.emit('runtime-status', toSnapshot(record));
      this.emit('runtime-log', {
        teamId: record.teamId,
        roleId: record.roleId,
        level: 'error' as const,
        message: `Role runtime process error: ${String(error)}`,
      });
    });

    child.on('exit', (code, signal) => {
      const wasIntentional = record.status === 'stopped' || record.status === 'error';
      record.status = wasIntentional ? 'stopped' : 'error';
      record.currentTaskId = undefined;
      record.lastHeartbeatAt = new Date().toISOString();
      if (!wasIntentional) {
        record.lastError = `role runtime exited unexpectedly (code=${code}, signal=${signal})`;
      }
      this.emit('runtime-status', toSnapshot(record));
      if (!wasIntentional) {
        this.emit('runtime-log', {
          teamId: record.teamId,
          roleId: record.roleId,
          level: 'error' as const,
          message: record.lastError ?? 'Role runtime exited unexpectedly',
        });
      }
    });

    try {
      await this.waitForReady(record);
      return toSnapshot(record);
    } catch (error) {
      const message = String(error);
      record.status = 'error';
      record.lastError = message;
      this.emit('runtime-status', toSnapshot(record));
      this.emit('runtime-log', {
        teamId: record.teamId,
        roleId: record.roleId,
        level: 'error' as const,
        message,
      });

      if (record.process.exitCode === null && !record.process.killed) {
        try {
          record.process.kill('SIGTERM');
        } catch {
          // noop
        }
      }
      throw new Error(message);
    }
  }

  private handleRuntimeMessage(record: RuntimeRecord, message: RuntimeMessage): void {
    const ts = message.ts ? new Date(message.ts).toISOString() : new Date().toISOString();

    switch (message.type) {
      case 'ready':
        record.status = 'idle';
        record.lastHeartbeatAt = ts;
        this.emit('runtime-status', toSnapshot(record));
        this.emit('runtime-log', {
          teamId: record.teamId,
          roleId: record.roleId,
          level: 'info' as const,
          message: `Role runtime ready (pid=${record.process.pid ?? 'unknown'})`,
        });
        return;

      case 'heartbeat':
        record.lastHeartbeatAt = ts;
        if (message.busy === true && record.status !== 'busy') {
          record.status = 'busy';
        }
        if (message.busy === false && record.status === 'busy') {
          record.status = 'idle';
        }
        record.currentTaskId = message.currentTaskId || undefined;
        this.emit('runtime-status', toSnapshot(record));
        return;

      case 'task-started':
        record.status = 'busy';
        record.currentTaskId = message.taskId;
        record.lastHeartbeatAt = ts;
        this.emit('runtime-status', toSnapshot(record));
        return;

      case 'task-result': {
        record.status = 'idle';
        record.currentTaskId = undefined;
        record.lastHeartbeatAt = ts;
        this.emit('runtime-status', toSnapshot(record));
        this.emit('task-result', {
          teamId: record.teamId,
          roleId: record.roleId,
          taskId: message.taskId ?? '',
          output: message.output ?? '',
        } satisfies RuntimeTaskResult);
        return;
      }

      case 'task-error':
        record.status = 'error';
        record.currentTaskId = undefined;
        record.lastError = message.error ?? 'Unknown runtime task error';
        record.lastHeartbeatAt = ts;
        this.emit('runtime-status', toSnapshot(record));
        this.emit('task-error', {
          teamId: record.teamId,
          roleId: record.roleId,
          taskId: message.taskId ?? '',
          error: record.lastError,
        } satisfies RuntimeTaskError);
        this.emit('runtime-log', {
          teamId: record.teamId,
          roleId: record.roleId,
          level: 'error' as const,
          message: record.lastError,
        });
        return;

      default:
        return;
    }
  }

  async dispatchTask(teamId: string, roleId: string, taskId: string, input: string): Promise<void> {
    const key = runtimeKey(teamId, roleId);
    const record = this.runtimes.get(key);
    if (!record || record.status === 'stopped') {
      throw new Error(`Role runtime not started: ${roleId}`);
    }
    if (record.status === 'starting') {
      throw new Error(`Role runtime still starting: ${roleId}`);
    }
    if (record.status === 'busy') {
      throw new Error(`Role runtime is busy: ${roleId}`);
    }
    if (!record.process.connected) {
      throw new Error(`Role runtime IPC channel is disconnected: ${roleId}`);
    }

    record.currentTaskId = taskId;
    record.status = 'busy';
    this.emit('runtime-status', toSnapshot(record));

    record.process.send({
      type: 'task',
      taskId,
      input,
    });
  }

  async stopRole(teamId: string, roleId: string): Promise<void> {
    const key = runtimeKey(teamId, roleId);
    const record = this.runtimes.get(key);
    if (!record) return;

    if (record.process.exitCode !== null || record.process.killed) {
      record.status = 'stopped';
      this.emit('runtime-status', toSnapshot(record));
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      const forceKill = () => {
        try {
          record.process.kill('SIGTERM');
        } catch {
          // noop
        }

        setTimeout(() => {
          if (record.process.exitCode === null) {
            try {
              record.process.kill('SIGKILL');
            } catch {
              // noop
            }
          }
        }, 1200).unref();
      };

      const timeout = setTimeout(() => {
        forceKill();
        finish();
      }, 3000);

      timeout.unref();

      record.process.once('exit', () => {
        clearTimeout(timeout);
        finish();
      });

      if (record.process.connected) {
        record.process.send({ type: 'shutdown' });
      } else {
        forceKill();
      }
    });

    record.status = 'stopped';
    record.currentTaskId = undefined;
    this.emit('runtime-status', toSnapshot(record));
  }

  async stopTeam(teamId: string): Promise<void> {
    const targets = [...this.runtimes.values()].filter((runtime) => runtime.teamId === teamId);
    await Promise.all(targets.map((runtime) => this.stopRole(runtime.teamId, runtime.roleId)));
  }

  async stopAll(): Promise<void> {
    const targets = [...this.runtimes.values()];
    await Promise.all(targets.map((runtime) => this.stopRole(runtime.teamId, runtime.roleId)));
  }

  getTeamSnapshots(teamId: string): RoleRuntimeSnapshot[] {
    return [...this.runtimes.values()]
      .filter((runtime) => runtime.teamId === teamId)
      .map((runtime) => toSnapshot(runtime));
  }

  getAllSnapshots(): RoleRuntimeSnapshot[] {
    return [...this.runtimes.values()].map((runtime) => toSnapshot(runtime));
  }
}
