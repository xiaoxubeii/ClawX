import { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw,
  Play,
  Square,
  FolderOpen,
  Stethoscope,
  Wrench,
  Copy,
  PhoneCall,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import { useGatewayStore } from '@/stores/gateway';

interface OpenClawStatusInfo {
  packageExists: boolean;
  isBuilt: boolean;
  entryPath: string;
  dir: string;
  version?: string;
}

interface OpenClawDoctorResult {
  success: boolean;
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  output: string;
  durationMs: number;
  command: string;
  timedOut?: boolean;
}

interface VoiceCallPluginState {
  exists: boolean;
  enabled: boolean;
  pluginKey: 'voice-call' | 'voicecall';
  config: {
    provider?: string;
    fromNumber?: string;
    toNumber?: string;
    outbound?: {
      defaultMode?: string;
    };
  };
}

interface AssistantDataLayout {
  root: string;
  controlRoot: string;
  openclawStateDir: string;
  clawxConfigDir: string;
  vaultDir: string;
  memoryRootDir: string;
  workspaceRootDir: string;
  vectorStoreLanceDbDir: string;
}

interface AssistantDataHealth {
  root: string;
  writable: boolean;
  missingDirs: string[];
}

interface ManagedOpenClawDrift {
  driftDetected: boolean;
}

interface AssistantDataStatusPayload {
  layout: AssistantDataLayout;
  health: AssistantDataHealth;
  drift: ManagedOpenClawDrift;
}

interface AssistantDataStatusResponse {
  success: boolean;
  data?: AssistantDataStatusPayload;
  error?: string;
}

export function OpenClawManager() {
  const { t } = useTranslation('settings');
  const {
    status: gatewayStatus,
    start: startGateway,
    stop: stopGateway,
    restart: restartGateway,
    lastError: gatewayLastError,
  } = useGatewayStore();

  const [openclawStatus, setOpenclawStatus] = useState<OpenClawStatusInfo | null>(null);
  const [openclawConfigDir, setOpenclawConfigDir] = useState('');
  const [openclawSkillsDir, setOpenclawSkillsDir] = useState('');
  const [loadingOpenclawMeta, setLoadingOpenclawMeta] = useState(false);
  const [assistantDataChecking, setAssistantDataChecking] = useState(false);
  const [doctorRunning, setDoctorRunning] = useState<'none' | 'check' | 'fix'>('none');
  const [doctorResult, setDoctorResult] = useState<OpenClawDoctorResult | null>(null);
  const [assistantDataStatus, setAssistantDataStatus] = useState<AssistantDataStatusPayload | null>(null);

  const [voiceCallLoading, setVoiceCallLoading] = useState(false);
  const [voiceCallSaving, setVoiceCallSaving] = useState(false);
  const [voiceCallTesting, setVoiceCallTesting] = useState(false);
  const [voiceCallEnabled, setVoiceCallEnabled] = useState(true);
  const [voiceCallProvider, setVoiceCallProvider] = useState('mock');
  const [voiceCallFromNumber, setVoiceCallFromNumber] = useState('');
  const [voiceCallToNumber, setVoiceCallToNumber] = useState('');
  const [voiceCallDefaultMode, setVoiceCallDefaultMode] = useState<'notify' | 'conversation'>('notify');
  const [voiceCallResult, setVoiceCallResult] = useState<unknown | null>(null);

  const handleOpenPath = async (targetPath: string) => {
    if (!targetPath) return;
    try {
      await window.electron.ipcRenderer.invoke('shell:showItemInFolder', targetPath);
    } catch (error) {
      toast.error(`${t('openclawManager.openPathFailed')}: ${String(error)}`);
    }
  };

  const handleCopyPath = async (targetPath: string) => {
    if (!targetPath) return;
    try {
      await navigator.clipboard.writeText(targetPath);
      toast.success(t('openclawManager.pathCopied'));
    } catch (error) {
      toast.error(`${t('openclawManager.copyPathFailed')}: ${String(error)}`);
    }
  };

  const refreshOpenClawMeta = useCallback(async () => {
    setLoadingOpenclawMeta(true);
    setVoiceCallLoading(true);
    try {
      const [
        openclawStatusInfo,
        configDirPath,
        skillsDirPath,
        assistantDataResp,
        voiceCallResp,
      ] = await Promise.all([
        window.electron.ipcRenderer.invoke('openclaw:status') as Promise<OpenClawStatusInfo>,
        window.electron.ipcRenderer.invoke('openclaw:getConfigDir') as Promise<string>,
        window.electron.ipcRenderer.invoke('openclaw:getSkillsDir') as Promise<string>,
        window.electron.ipcRenderer.invoke('assistantData:getStatus') as Promise<AssistantDataStatusResponse>,
        window.electron.ipcRenderer.invoke('voicecall:getConfig') as Promise<{
          success: boolean;
          data?: VoiceCallPluginState;
          error?: string;
        }>,
      ]);

      setOpenclawStatus(openclawStatusInfo);
      setOpenclawConfigDir(configDirPath || '');
      setOpenclawSkillsDir(skillsDirPath || '');

      if (assistantDataResp.success && assistantDataResp.data) {
        setAssistantDataStatus(assistantDataResp.data);
      } else if (assistantDataResp.error) {
        toast.error(`${t('openclawManager.assistantDataLoadFailed')}: ${assistantDataResp.error}`);
      }

      if (voiceCallResp.success && voiceCallResp.data) {
        setVoiceCallEnabled(voiceCallResp.data.enabled);
        setVoiceCallProvider(voiceCallResp.data.config.provider || 'mock');
        setVoiceCallFromNumber(voiceCallResp.data.config.fromNumber || '');
        setVoiceCallToNumber(voiceCallResp.data.config.toNumber || '');
        const mode = voiceCallResp.data.config.outbound?.defaultMode;
        setVoiceCallDefaultMode(mode === 'conversation' ? 'conversation' : 'notify');
      } else if (voiceCallResp.error) {
        toast.error(`${t('openclawManager.voiceCallLoadFailed')}: ${voiceCallResp.error}`);
      }
    } catch (error) {
      toast.error(`${t('openclawManager.loadFailed')}: ${String(error)}`);
    } finally {
      setLoadingOpenclawMeta(false);
      setVoiceCallLoading(false);
    }
  }, [t]);

  const runAssistantDataHealthCheck = async () => {
    setAssistantDataChecking(true);
    try {
      const resp = await window.electron.ipcRenderer.invoke('assistantData:runHealthCheck') as AssistantDataStatusResponse;
      if (!resp.success || !resp.data) {
        throw new Error(resp.error || 'Assistant_Data health check failed');
      }
      setAssistantDataStatus(resp.data);
      toast.success(t('openclawManager.assistantDataHealthSuccess'));
    } catch (error) {
      toast.error(`${t('openclawManager.assistantDataHealthFailed')}: ${String(error)}`);
    } finally {
      setAssistantDataChecking(false);
    }
  };

  const runOpenClawDoctor = async (fix: boolean) => {
    setDoctorRunning(fix ? 'fix' : 'check');
    try {
      const result = await window.electron.ipcRenderer.invoke('openclaw:doctor', {
        fix,
        timeoutMs: 120000,
      }) as OpenClawDoctorResult;

      setDoctorResult(result);
      if (result.success) {
        toast.success(fix ? t('openclawManager.doctorFixSuccess') : t('openclawManager.doctorCheckSuccess'));
      } else {
        toast.error(fix ? t('openclawManager.doctorFixFailed') : t('openclawManager.doctorCheckFailed'));
      }
      await refreshOpenClawMeta();
    } catch (error) {
      toast.error(`${t('openclawManager.doctorInvokeFailed')}: ${String(error)}`);
    } finally {
      setDoctorRunning('none');
    }
  };

  const saveVoiceCallConfig = async () => {
    setVoiceCallSaving(true);
    try {
      const response = await window.electron.ipcRenderer.invoke('voicecall:saveConfig', {
        enabled: voiceCallEnabled,
        config: {
          provider: voiceCallProvider,
          fromNumber: voiceCallFromNumber || undefined,
          toNumber: voiceCallToNumber || undefined,
          outbound: {
            defaultMode: voiceCallDefaultMode,
          },
        },
      }) as { success: boolean; data?: VoiceCallPluginState; error?: string };

      if (!response.success) {
        throw new Error(response.error || 'Failed to save voice call config');
      }

      if (response.data) {
        setVoiceCallEnabled(response.data.enabled);
        setVoiceCallProvider(response.data.config.provider || 'mock');
        setVoiceCallFromNumber(response.data.config.fromNumber || '');
        setVoiceCallToNumber(response.data.config.toNumber || '');
      }

      toast.success(t('openclawManager.voiceCallSaveSuccess'));
    } catch (error) {
      toast.error(`${t('openclawManager.voiceCallSaveFailed')}: ${String(error)}`);
    } finally {
      setVoiceCallSaving(false);
    }
  };

  const runVoiceCallMockTest = async () => {
    setVoiceCallTesting(true);
    try {
      const response = await window.electron.ipcRenderer.invoke('voicecall:mockSmokeTest', {
        to: voiceCallToNumber || undefined,
        mode: voiceCallDefaultMode,
        message: 'ClawHarbor voice-call mock smoke test',
      }) as { success: boolean; result?: unknown; error?: string };

      if (!response.success) {
        throw new Error(response.error || 'Voice-call mock smoke test failed');
      }

      setVoiceCallResult(response.result ?? null);
      toast.success(t('openclawManager.voiceCallMockSuccess'));
    } catch (error) {
      toast.error(`${t('openclawManager.voiceCallMockFailed')}: ${String(error)}`);
    } finally {
      setVoiceCallTesting(false);
    }
  };

  useEffect(() => {
    void refreshOpenClawMeta();
  }, [refreshOpenClawMeta]);

  const assistantDataMissingCount = assistantDataStatus?.health.missingDirs.length ?? 0;
  const assistantDataHealthy = Boolean(
    assistantDataStatus &&
    assistantDataStatus.health.writable &&
    assistantDataMissingCount === 0 &&
    !assistantDataStatus.drift.driftDetected
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t('openclawManager.title')}</h1>
        <p className="text-muted-foreground">{t('openclawManager.description')}</p>
      </div>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <Label>{t('openclawManager.packageStatus')}</Label>
              <p className="text-sm text-muted-foreground">
                {openclawStatus?.version
                  ? t('openclawManager.version', { version: openclawStatus.version })
                  : t('openclawManager.versionUnknown')}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={openclawStatus?.packageExists && openclawStatus?.isBuilt ? 'success' : 'destructive'}>
                {openclawStatus?.packageExists
                  ? (openclawStatus?.isBuilt
                    ? t('openclawManager.packageReady')
                    : t('openclawManager.packageBroken'))
                  : t('openclawManager.packageMissing')}
              </Badge>
              <Button
                variant="outline"
                size="sm"
                onClick={refreshOpenClawMeta}
                disabled={loadingOpenclawMeta}
              >
                <RefreshCw className={`h-4 w-4 mr-2${loadingOpenclawMeta ? ' animate-spin' : ''}`} />
                {t('common:actions.refresh')}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t('openclawManager.packageDir')}</Label>
            <div className="flex gap-2">
              <Input readOnly value={openclawStatus?.dir || ''} placeholder={t('openclawManager.pathUnavailable')} className="font-mono" />
              <Button type="button" variant="outline" onClick={() => handleOpenPath(openclawStatus?.dir || '')} disabled={!openclawStatus?.dir}>
                <FolderOpen className="h-4 w-4 mr-2" />
                {t('openclawManager.openFolder')}
              </Button>
              <Button type="button" variant="outline" onClick={() => handleCopyPath(openclawStatus?.dir || '')} disabled={!openclawStatus?.dir}>
                <Copy className="h-4 w-4 mr-2" />
                {t('common:actions.copy')}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t('openclawManager.configDir')}</Label>
            <div className="flex gap-2">
              <Input readOnly value={openclawConfigDir} placeholder={t('openclawManager.pathUnavailable')} className="font-mono" />
              <Button type="button" variant="outline" onClick={() => handleOpenPath(openclawConfigDir)} disabled={!openclawConfigDir}>
                <FolderOpen className="h-4 w-4 mr-2" />
                {t('openclawManager.openFolder')}
              </Button>
              <Button type="button" variant="outline" onClick={() => handleCopyPath(openclawConfigDir)} disabled={!openclawConfigDir}>
                <Copy className="h-4 w-4 mr-2" />
                {t('common:actions.copy')}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t('openclawManager.skillsDir')}</Label>
            <div className="flex gap-2">
              <Input readOnly value={openclawSkillsDir} placeholder={t('openclawManager.pathUnavailable')} className="font-mono" />
              <Button type="button" variant="outline" onClick={() => handleOpenPath(openclawSkillsDir)} disabled={!openclawSkillsDir}>
                <FolderOpen className="h-4 w-4 mr-2" />
                {t('openclawManager.openFolder')}
              </Button>
              <Button type="button" variant="outline" onClick={() => handleCopyPath(openclawSkillsDir)} disabled={!openclawSkillsDir}>
                <Copy className="h-4 w-4 mr-2" />
                {t('common:actions.copy')}
              </Button>
            </div>
          </div>

          <Separator />

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Label>{t('openclawManager.assistantDataTitle')}</Label>
                <p className="text-sm text-muted-foreground">{t('openclawManager.assistantDataDescription')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={assistantDataHealthy ? 'success' : 'destructive'}>
                  {assistantDataHealthy
                    ? t('openclawManager.assistantDataHealthy')
                    : t('openclawManager.assistantDataAttention')}
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => { void runAssistantDataHealthCheck(); }}
                  disabled={assistantDataChecking}
                >
                  <RefreshCw className={`h-4 w-4 mr-2${assistantDataChecking ? ' animate-spin' : ''}`} />
                  {t('openclawManager.assistantDataHealthCheck')}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={assistantDataStatus?.health.writable ? 'success' : 'destructive'}>
                {assistantDataStatus?.health.writable
                  ? t('openclawManager.assistantDataWritable')
                  : t('openclawManager.assistantDataReadonly')}
              </Badge>
              <Badge variant={assistantDataMissingCount === 0 ? 'success' : 'destructive'}>
                {t('openclawManager.assistantDataMissing', { count: assistantDataMissingCount })}
              </Badge>
              <Badge variant={assistantDataStatus?.drift.driftDetected ? 'destructive' : 'success'}>
                {assistantDataStatus?.drift.driftDetected
                  ? t('openclawManager.assistantDataDriftDetected')
                  : t('openclawManager.assistantDataDriftClean')}
              </Badge>
            </div>

            <div className="space-y-2">
              <Label>{t('openclawManager.assistantDataRoot')}</Label>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={assistantDataStatus?.layout.root || ''}
                  placeholder={t('openclawManager.pathUnavailable')}
                  className="font-mono"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleOpenPath(assistantDataStatus?.layout.root || '')}
                  disabled={!assistantDataStatus?.layout.root}
                >
                  <FolderOpen className="h-4 w-4 mr-2" />
                  {t('openclawManager.openFolder')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleCopyPath(assistantDataStatus?.layout.root || '')}
                  disabled={!assistantDataStatus?.layout.root}
                >
                  <Copy className="h-4 w-4 mr-2" />
                  {t('common:actions.copy')}
                </Button>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataControl')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.controlRoot || ''} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataVault')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.vaultDir || ''} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataMemory')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.memoryRootDir || ''} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataWorkspace')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.workspaceRootDir || ''} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataVector')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.vectorStoreLanceDbDir || ''} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>{t('openclawManager.assistantDataOpenClawState')}</Label>
                <Input readOnly value={assistantDataStatus?.layout.openclawStateDir || ''} className="font-mono" />
              </div>
            </div>
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>{t('openclawManager.gatewayControl')}</Label>
            <p className="text-sm text-muted-foreground">{t('openclawManager.gatewayControlDesc')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  gatewayStatus.state === 'running'
                    ? 'success'
                    : gatewayStatus.state === 'error'
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {gatewayStatus.state}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void startGateway(); }}
                disabled={gatewayStatus.state === 'running' || gatewayStatus.state === 'starting'}
              >
                <Play className="h-4 w-4 mr-2" />
                {t('openclawManager.startGateway')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void stopGateway(); }}
                disabled={gatewayStatus.state === 'stopped'}
              >
                <Square className="h-4 w-4 mr-2" />
                {t('openclawManager.stopGateway')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void restartGateway(); }}
                disabled={gatewayStatus.state === 'starting'}
              >
                <RefreshCw className="h-4 w-4 mr-2" />
                {t('openclawManager.restartGateway')}
              </Button>
            </div>
            {gatewayLastError && (
              <p className="text-xs text-destructive">{gatewayLastError}</p>
            )}
          </div>

          <Separator />

          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <PhoneCall className="h-4 w-4" />
              <Label>{t('openclawManager.voiceCallTitle')}</Label>
            </div>
            <p className="text-sm text-muted-foreground">{t('openclawManager.voiceCallDescription')}</p>
            <p className="text-xs text-muted-foreground">{t('openclawManager.voiceCallMockHint')}</p>

            <div className="flex items-center justify-between rounded-lg border border-border/60 px-3 py-2">
              <div>
                <p className="text-sm font-medium">{t('openclawManager.voiceCallEnabled')}</p>
                <p className="text-xs text-muted-foreground">{t('openclawManager.voiceCallResult')}</p>
              </div>
              <Switch
                checked={voiceCallEnabled}
                onCheckedChange={setVoiceCallEnabled}
                disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
              />
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Label>{t('openclawManager.voiceCallProvider')}</Label>
                <Select
                  value={voiceCallProvider}
                  onChange={(event) => setVoiceCallProvider(event.target.value)}
                  disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
                >
                  <option value="mock">{t('openclawManager.voiceProviderMock')}</option>
                  <option value="twilio">{t('openclawManager.voiceProviderTwilio')}</option>
                  <option value="telnyx">{t('openclawManager.voiceProviderTelnyx')}</option>
                  <option value="plivo">{t('openclawManager.voiceProviderPlivo')}</option>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>{t('openclawManager.voiceCallMode')}</Label>
                <Select
                  value={voiceCallDefaultMode}
                  onChange={(event) => setVoiceCallDefaultMode(event.target.value === 'conversation' ? 'conversation' : 'notify')}
                  disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
                >
                  <option value="notify">notify</option>
                  <option value="conversation">conversation</option>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>{t('openclawManager.voiceCallFrom')}</Label>
                <Input
                  value={voiceCallFromNumber}
                  onChange={(event) => setVoiceCallFromNumber(event.target.value)}
                  placeholder="+15550001234"
                  disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
                />
              </div>

              <div className="space-y-2">
                <Label>{t('openclawManager.voiceCallTo')}</Label>
                <Input
                  value={voiceCallToNumber}
                  onChange={(event) => setVoiceCallToNumber(event.target.value)}
                  placeholder="+15550005678"
                  disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void saveVoiceCallConfig(); }}
                disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting}
              >
                {voiceCallSaving ? t('openclawManager.voiceCallSaving') : t('openclawManager.voiceCallSave')}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void runVoiceCallMockTest(); }}
                disabled={voiceCallLoading || voiceCallSaving || voiceCallTesting || voiceCallProvider !== 'mock'}
              >
                {voiceCallTesting ? t('openclawManager.voiceCallTesting') : t('openclawManager.voiceCallMockTest')}
              </Button>
            </div>

            {voiceCallResult !== null ? (
              <pre className="text-xs text-muted-foreground bg-black/10 dark:bg-black/40 p-3 rounded max-h-72 overflow-auto whitespace-pre-wrap font-mono">
                {JSON.stringify(voiceCallResult, null, 2) ?? ''}
              </pre>
            ) : null}
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>{t('openclawManager.doctorTitle')}</Label>
            <p className="text-sm text-muted-foreground">{t('openclawManager.doctorDescription')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void runOpenClawDoctor(false); }}
                disabled={doctorRunning !== 'none'}
              >
                <Stethoscope className={`h-4 w-4 mr-2${doctorRunning === 'check' ? ' animate-pulse' : ''}`} />
                {doctorRunning === 'check' ? t('openclawManager.doctorChecking') : t('openclawManager.doctorCheck')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => { void runOpenClawDoctor(true); }}
                disabled={doctorRunning !== 'none'}
              >
                <Wrench className={`h-4 w-4 mr-2${doctorRunning === 'fix' ? ' animate-pulse' : ''}`} />
                {doctorRunning === 'fix' ? t('openclawManager.doctorFixing') : t('openclawManager.doctorFix')}
              </Button>
            </div>

            {doctorResult && (
              <div className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant={doctorResult.success ? 'success' : 'destructive'}>
                    {doctorResult.success ? t('openclawManager.doctorSuccess') : t('openclawManager.doctorFailed')}
                  </Badge>
                  <span className="text-muted-foreground">
                    {t('openclawManager.doctorMeta', {
                      code: String(doctorResult.code ?? 'null'),
                      durationMs: doctorResult.durationMs,
                    })}
                  </span>
                  {doctorResult.timedOut && (
                    <span className="text-amber-500">{t('openclawManager.doctorTimeout')}</span>
                  )}
                </div>
                <pre className="text-xs text-muted-foreground bg-black/10 dark:bg-black/40 p-3 rounded max-h-72 overflow-auto whitespace-pre-wrap font-mono">
                  {doctorResult.output}
                </pre>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default OpenClawManager;
