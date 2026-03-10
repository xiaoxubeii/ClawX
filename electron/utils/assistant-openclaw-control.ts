import { access, readFile, writeFile } from 'fs/promises';
import { constants } from 'fs';
import { join } from 'path';
import { getAssistantDataLayout } from './assistant-data-paths';
import { getOpenClawConfigDir } from './paths';

export interface ManagedOpenClawPatchResult {
  changed: boolean;
  driftDetected: boolean;
  configPath: string;
  changedFields: string[];
}

export interface ManagedOpenClawDriftStatus {
  driftDetected: boolean;
  configPath: string;
  expected: {
    workspace: string;
    qmdPaths: string[];
    lancedbPath: string;
  };
  current: {
    workspace?: string;
    qmdPaths: string[];
    lancedbPath?: string;
  };
}

function normalizePathList(paths: string[]): string[] {
  return [...new Set(paths.map((item) => item.trim()).filter(Boolean))].sort();
}

function getExpectedQmdPaths(): string[] {
  const layout = getAssistantDataLayout();
  return normalizePathList([
    layout.knowledgeBaseDir,
    layout.habitsPrefsDir,
    layout.userCorrectionsDir,
  ]);
}

function getConfigPath(): string {
  return join(getOpenClawConfigDir(), 'openclaw.json');
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readConfig(): Promise<Record<string, unknown>> {
  const configPath = getConfigPath();
  if (!(await fileExists(configPath))) {
    return {};
  }

  try {
    const raw = await readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

async function writeConfig(config: Record<string, unknown>): Promise<void> {
  const configPath = getConfigPath();
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8');
}

function ensureObject(
  parent: Record<string, unknown>,
  key: string
): Record<string, unknown> {
  const existing = parent[key];
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    return existing as Record<string, unknown>;
  }
  const created: Record<string, unknown> = {};
  parent[key] = created;
  return created;
}

function getCurrentManagedState(config: Record<string, unknown>): {
  workspace?: string;
  qmdPaths: string[];
  lancedbPath?: string;
} {
  const agents = config.agents as Record<string, unknown> | undefined;
  const defaults = agents?.defaults as Record<string, unknown> | undefined;

  const memory = config.memory as Record<string, unknown> | undefined;
  const qmd = memory?.qmd as Record<string, unknown> | undefined;
  const rawPaths = Array.isArray(qmd?.paths)
    ? (qmd?.paths as Array<Record<string, unknown>>)
    : [];
  const qmdPaths = normalizePathList(
    rawPaths
      .map((item) => item?.path)
      .filter((item): item is string => typeof item === 'string')
  );

  const plugins = config.plugins as Record<string, unknown> | undefined;
  const entries = plugins?.entries as Record<string, unknown> | undefined;
  const ltm = entries?.['memory-lancedb'] as Record<string, unknown> | undefined;
  const ltmCfg = ltm?.config as Record<string, unknown> | undefined;

  return {
    workspace: typeof defaults?.workspace === 'string' ? defaults.workspace : undefined,
    qmdPaths,
    lancedbPath: typeof ltmCfg?.dbPath === 'string' ? ltmCfg.dbPath : undefined,
  };
}

function isDrift(current: ReturnType<typeof getCurrentManagedState>): boolean {
  const layout = getAssistantDataLayout();
  const expectedPaths = getExpectedQmdPaths();

  if (current.workspace !== layout.workspaceDir) return true;
  if (current.lancedbPath !== layout.vectorStoreLanceDbDir) return true;

  const currentPaths = normalizePathList(current.qmdPaths);
  if (currentPaths.length !== expectedPaths.length) return true;
  for (let i = 0; i < expectedPaths.length; i++) {
    if (expectedPaths[i] !== currentPaths[i]) return true;
  }

  return false;
}

export async function checkManagedOpenClawDrift(): Promise<ManagedOpenClawDriftStatus> {
  const config = await readConfig();
  const current = getCurrentManagedState(config);
  const layout = getAssistantDataLayout();

  return {
    driftDetected: isDrift(current),
    configPath: getConfigPath(),
    expected: {
      workspace: layout.workspaceDir,
      qmdPaths: getExpectedQmdPaths(),
      lancedbPath: layout.vectorStoreLanceDbDir,
    },
    current,
  };
}

export async function applyManagedOpenClawConfig(
  gatewayToken?: string
): Promise<ManagedOpenClawPatchResult> {
  const config = await readConfig();
  const layout = getAssistantDataLayout();
  const changedFields: string[] = [];

  const current = getCurrentManagedState(config);
  const driftDetected = isDrift(current);

  const agents = ensureObject(config, 'agents');
  const defaults = ensureObject(agents, 'defaults');
  if (defaults.workspace !== layout.workspaceDir) {
    defaults.workspace = layout.workspaceDir;
    changedFields.push('agents.defaults.workspace');
  }

  const memory = ensureObject(config, 'memory');
  if (memory.backend !== 'qmd') {
    memory.backend = 'qmd';
    changedFields.push('memory.backend');
  }
  const qmd = ensureObject(memory, 'qmd');
  const expectedQmdPaths = getExpectedQmdPaths();
  const expectedPathEntries = expectedQmdPaths.map((path) => ({
    path,
    name: path.split('/').at(-1) || 'memory',
    pattern: '**/*.md',
  }));

  const currentQmdPaths = normalizePathList(
    (Array.isArray(qmd.paths) ? qmd.paths : [])
      .map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>).path : undefined))
      .filter((item): item is string => typeof item === 'string')
  );
  if (JSON.stringify(currentQmdPaths) !== JSON.stringify(expectedQmdPaths)) {
    qmd.paths = expectedPathEntries;
    changedFields.push('memory.qmd.paths');
  }

  const plugins = ensureObject(config, 'plugins');
  const entries = ensureObject(plugins, 'entries');
  const ltm = ensureObject(entries, 'memory-lancedb');
  if (ltm.enabled !== true) {
    ltm.enabled = true;
    changedFields.push('plugins.entries.memory-lancedb.enabled');
  }
  const ltmConfig = ensureObject(ltm, 'config');
  if (ltmConfig.dbPath !== layout.vectorStoreLanceDbDir) {
    ltmConfig.dbPath = layout.vectorStoreLanceDbDir;
    changedFields.push('plugins.entries.memory-lancedb.config.dbPath');
  }

  if (gatewayToken && gatewayToken.trim()) {
    const gateway = ensureObject(config, 'gateway');
    const auth = ensureObject(gateway, 'auth');
    if (auth.mode !== 'token') {
      auth.mode = 'token';
      changedFields.push('gateway.auth.mode');
    }
    if (auth.token !== gatewayToken) {
      auth.token = gatewayToken;
      changedFields.push('gateway.auth.token');
    }
  }

  const changed = changedFields.length > 0;
  if (changed) {
    await writeConfig(config);
  }

  return {
    changed,
    driftDetected,
    configPath: getConfigPath(),
    changedFields,
  };
}
