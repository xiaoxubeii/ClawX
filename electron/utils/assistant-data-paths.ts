import { app } from 'electron';
import { access, mkdir } from 'fs/promises';
import { constants } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

export interface AssistantDataLayout {
  root: string;
  controlRoot: string;
  openclawStateDir: string;
  openclawConfigPath: string;
  clawxUserDataDir: string;
  clawxConfigDir: string;
  vaultDir: string;
  memoryRootDir: string;
  knowledgeBaseDir: string;
  habitsPrefsDir: string;
  userCorrectionsDir: string;
  interactionHistoryDir: string;
  vectorStoreRootDir: string;
  vectorStoreLanceDbDir: string;
  actionAssetsRootDir: string;
  uiAnchorsDir: string;
  workflowsDir: string;
  appBlueprintsDir: string;
  workspaceRootDir: string;
  workspaceDir: string;
  activeSessionsDir: string;
  inboxOutboxDir: string;
  screenshotsDir: string;
  taskLogsDir: string;
  clipboardDir: string;
}

export interface AssistantDataHealth {
  root: string;
  writable: boolean;
  missingDirs: string[];
}

const ASSISTANT_ROOT_ENV = 'CLAWX_ASSISTANT_DATA_ROOT';

function isNonEmpty(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function resolveRootPath(): string {
  const envRoot = process.env[ASSISTANT_ROOT_ENV]?.trim();
  if (isNonEmpty(envRoot)) {
    return envRoot;
  }
  return join(homedir(), 'Assistant_Data');
}

function requiredDirs(layout: AssistantDataLayout): string[] {
  return [
    layout.root,
    layout.controlRoot,
    layout.openclawStateDir,
    layout.clawxUserDataDir,
    layout.clawxConfigDir,
    layout.vaultDir,
    layout.memoryRootDir,
    layout.knowledgeBaseDir,
    layout.habitsPrefsDir,
    layout.userCorrectionsDir,
    layout.interactionHistoryDir,
    layout.vectorStoreRootDir,
    layout.vectorStoreLanceDbDir,
    layout.actionAssetsRootDir,
    layout.uiAnchorsDir,
    layout.workflowsDir,
    layout.appBlueprintsDir,
    layout.workspaceRootDir,
    layout.workspaceDir,
    layout.activeSessionsDir,
    layout.inboxOutboxDir,
    layout.screenshotsDir,
    layout.taskLogsDir,
    layout.clipboardDir,
  ];
}

export function getAssistantDataLayout(): AssistantDataLayout {
  const root = resolveRootPath();
  const controlRoot = join(root, '00_control');
  const openclawStateDir = join(controlRoot, 'openclaw_state');
  const clawxUserDataDir = join(controlRoot, 'clawx_user_data');
  const clawxConfigDir = join(controlRoot, 'clawx_config');
  const memoryRootDir = join(root, '02_memory');
  const workspaceRootDir = join(root, '04_workspace');

  return {
    root,
    controlRoot,
    openclawStateDir,
    openclawConfigPath: join(openclawStateDir, 'openclaw.json'),
    clawxUserDataDir,
    clawxConfigDir,
    vaultDir: join(root, '01_vault'),
    memoryRootDir,
    knowledgeBaseDir: join(memoryRootDir, 'knowledge_base'),
    habitsPrefsDir: join(memoryRootDir, 'habits_prefs'),
    userCorrectionsDir: join(memoryRootDir, 'user_corrections'),
    interactionHistoryDir: join(memoryRootDir, 'interaction_history'),
    vectorStoreRootDir: join(memoryRootDir, 'vector_store'),
    vectorStoreLanceDbDir: join(memoryRootDir, 'vector_store', 'lancedb'),
    actionAssetsRootDir: join(root, '03_action_assets'),
    uiAnchorsDir: join(root, '03_action_assets', 'ui_anchors'),
    workflowsDir: join(root, '03_action_assets', 'workflows'),
    appBlueprintsDir: join(root, '03_action_assets', 'app_blueprints'),
    workspaceRootDir,
    workspaceDir: join(workspaceRootDir, 'workspace'),
    activeSessionsDir: join(workspaceRootDir, 'active_sessions'),
    inboxOutboxDir: join(workspaceRootDir, 'inbox_outbox'),
    screenshotsDir: join(workspaceRootDir, 'screenshots'),
    taskLogsDir: join(workspaceRootDir, 'task_logs'),
    clipboardDir: join(workspaceRootDir, 'clipboard'),
  };
}

export async function ensureAssistantDataLayout(): Promise<AssistantDataLayout> {
  const layout = getAssistantDataLayout();
  const dirs = requiredDirs(layout);
  for (const dir of dirs) {
    await mkdir(dir, { recursive: true });
  }
  return layout;
}

export async function getAssistantDataHealth(): Promise<AssistantDataHealth> {
  const layout = getAssistantDataLayout();
  const dirs = requiredDirs(layout);
  const missingDirs: string[] = [];

  for (const dir of dirs) {
    try {
      await access(dir, constants.F_OK);
    } catch {
      missingDirs.push(dir);
    }
  }

  let writable = true;
  try {
    await access(layout.root, constants.W_OK);
  } catch {
    writable = false;
  }

  return {
    root: layout.root,
    writable,
    missingDirs,
  };
}

export async function configureAssistantDataEnvironment(): Promise<AssistantDataLayout> {
  const layout = await ensureAssistantDataLayout();

  process.env.OPENCLAW_HOME = layout.root;
  process.env.OPENCLAW_STATE_DIR = layout.openclawStateDir;
  process.env.OPENCLAW_CONFIG_PATH = layout.openclawConfigPath;

  app.setPath('userData', layout.clawxUserDataDir);

  return layout;
}
