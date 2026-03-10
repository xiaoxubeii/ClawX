import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import type {
  OpsActionRecord,
  OpsEvent,
  OpsIpcResponse,
  OpsOverviewPayload,
  OpsStatusPayload,
  OpsSubsystem,
} from '@/types/ops';

const OPS_SUBSYSTEM_KEYS: OpsSubsystem[] = [
  'gateway',
  'openclaw',
  'localModel',
  'teams',
  'scheduler',
  'copilot',
];

export function Ops() {
  const { t } = useTranslation('settings');
  const [opsStatus, setOpsStatus] = useState<OpsStatusPayload | null>(null);
  const [opsEvents, setOpsEvents] = useState<OpsEvent[]>([]);
  const [opsActions, setOpsActions] = useState<OpsActionRecord[]>([]);
  const [loadingOps, setLoadingOps] = useState(false);
  const [runningOpsCheck, setRunningOpsCheck] = useState(false);

  const refreshOpsOverview = async () => {
    setLoadingOps(true);
    try {
      const [statusResp, eventsResp, actionsResp] = await Promise.all([
        window.electron.ipcRenderer.invoke('ops:status') as Promise<OpsIpcResponse<OpsStatusPayload>>,
        window.electron.ipcRenderer.invoke('ops:events:list', 20) as Promise<OpsIpcResponse<OpsEvent[]>>,
        window.electron.ipcRenderer.invoke('ops:actions:list', 20) as Promise<OpsIpcResponse<OpsActionRecord[]>>,
      ]);

      if (!statusResp.success || !statusResp.data) {
        throw new Error(statusResp.error || 'Failed to load ops status');
      }

      setOpsStatus(statusResp.data);
      setOpsEvents(eventsResp.success && eventsResp.data ? eventsResp.data : []);
      setOpsActions(actionsResp.success && actionsResp.data ? actionsResp.data : []);
    } catch (error) {
      toast.error(`${t('ops.toast.statusFailed')}: ${String(error)}`);
    } finally {
      setLoadingOps(false);
    }
  };

  const handleRunOpsCheck = async () => {
    setRunningOpsCheck(true);
    try {
      const response = await window.electron.ipcRenderer.invoke('ops:runCheckNow') as OpsIpcResponse<OpsOverviewPayload>;
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to run ops check');
      }

      setOpsStatus(response.data.status);
      setOpsEvents(response.data.events);
      setOpsActions(response.data.actions);
      toast.success(t('ops.toast.checkSuccess'));
    } catch (error) {
      toast.error(`${t('ops.toast.checkFailed')}: ${String(error)}`);
    } finally {
      setRunningOpsCheck(false);
    }
  };

  const handleToggleOpsAutoRemediation = async (enable: boolean) => {
    try {
      const channel = enable ? 'ops:resumeAutoRemediation' : 'ops:pauseAutoRemediation';
      const result = await window.electron.ipcRenderer.invoke(channel) as OpsIpcResponse<OpsStatusPayload>;
      if (!result.success || !result.data) {
        throw new Error(result.error || 'Failed to toggle auto remediation');
      }

      setOpsStatus(result.data);
      toast.success(enable ? t('ops.toast.resumeSuccess') : t('ops.toast.pauseSuccess'));
      await refreshOpsOverview();
    } catch (error) {
      toast.error(`${t('ops.toast.toggleFailed')}: ${String(error)}`);
    }
  };

  useEffect(() => {
    void refreshOpsOverview();
  }, []);

  useEffect(() => {
    const unsubscribeUpdated = window.electron.ipcRenderer.on(
      'ops:updated',
      (...args: unknown[]) => {
        const payload = args[0] as OpsOverviewPayload | undefined;
        if (!payload?.status) return;
        setOpsStatus(payload.status);
        setOpsEvents(Array.isArray(payload.events) ? payload.events : []);
        setOpsActions(Array.isArray(payload.actions) ? payload.actions : []);
      },
    );

    const unsubscribeEvent = window.electron.ipcRenderer.on(
      'ops:event',
      (...args: unknown[]) => {
        const payload = args[0] as OpsEvent | undefined;
        if (!payload?.id) return;

        setOpsEvents((prev) => [payload, ...prev.filter((item) => item.id !== payload.id)].slice(0, 50));
      },
    );

    const unsubscribeAction = window.electron.ipcRenderer.on(
      'ops:action',
      (...args: unknown[]) => {
        const payload = args[0] as OpsActionRecord | undefined;
        if (!payload?.id) return;

        setOpsActions((prev) => [payload, ...prev.filter((item) => item.id !== payload.id)].slice(0, 50));
      },
    );

    return () => {
      unsubscribeUpdated?.();
      unsubscribeEvent?.();
      unsubscribeAction?.();
    };
  }, []);

  const overallOpsStatus = opsStatus?.snapshot.overall ?? 'degraded';
  const autoRemediationEnabled = opsStatus ? !opsStatus.paused : false;
  const recentOpsEvents = opsEvents.slice(0, 8);
  const recentOpsActions = opsActions.slice(0, 8);

  const getOpsStatusVariant = (
    status: 'healthy' | 'degraded' | 'critical'
  ): 'success' | 'warning' | 'destructive' => {
    if (status === 'healthy') return 'success';
    if (status === 'critical') return 'destructive';
    return 'warning';
  };

  const getOpsSeverityVariant = (
    severity: OpsEvent['severity']
  ): 'secondary' | 'warning' | 'destructive' => {
    if (severity === 'error') return 'destructive';
    if (severity === 'warn') return 'warning';
    return 'secondary';
  };

  const getOpsActionStatusVariant = (
    status: OpsActionRecord['status']
  ): 'secondary' | 'success' | 'warning' | 'destructive' => {
    if (status === 'success') return 'success';
    if (status === 'failed') return 'destructive';
    if (status === 'blocked') return 'warning';
    return 'secondary';
  };

  const formatOpsTime = (value?: string): string => {
    if (!value) return t('ops.common.notAvailable');
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t('ops.common.notAvailable');
    return date.toLocaleString();
  };

  const getOpsActionLabel = (actionType: OpsActionRecord['actionType']): string => {
    switch (actionType) {
      case 'gateway.start':
        return t('ops.actions.gatewayStart');
      case 'gateway.restart':
        return t('ops.actions.gatewayRestart');
      case 'openclaw.doctor.fix':
        return t('ops.actions.doctorFix');
      case 'localModel.service.start':
        return t('ops.actions.localModelServiceStart');
      case 'teams.restartErrored':
        return t('ops.actions.teamsRestartErrored');
      default:
        return actionType;
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">{t('ops.title')}</h1>
        <p className="text-muted-foreground">{t('ops.description')}</p>
      </div>

      <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={getOpsStatusVariant(overallOpsStatus)}>
              {t('ops.status.' + overallOpsStatus)}
            </Badge>
            <Badge variant="secondary">
              {t('ops.labels.healthScore', { score: opsStatus?.snapshot.score ?? 0 })}
            </Badge>
            <Badge variant={(opsStatus?.snapshot.activeIncidents ?? 0) > 0 ? 'warning' : 'success'}>
              {t('ops.labels.activeIncidents', { count: opsStatus?.snapshot.activeIncidents ?? 0 })}
            </Badge>
            <Badge variant={autoRemediationEnabled ? 'success' : 'warning'}>
              {autoRemediationEnabled
                ? t('ops.labels.autoRemediationActive')
                : t('ops.labels.autoRemediationPaused')}
            </Badge>
            {opsStatus?.lastDoctorAt && (
              <Badge variant={opsStatus.lastDoctorOk ? 'success' : 'destructive'}>
                {opsStatus.lastDoctorOk ? t('ops.labels.doctorOk') : t('ops.labels.doctorFailed')}
              </Badge>
            )}
          </div>

          <div className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <Label>{t('ops.controls.autoRemediation')}</Label>
                <p className="text-xs text-muted-foreground mt-1">{t('ops.controls.autoRemediationDesc')}</p>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={autoRemediationEnabled}
                  onCheckedChange={(checked) => { void handleToggleOpsAutoRemediation(checked); }}
                  disabled={!opsStatus || loadingOps}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { void handleRunOpsCheck(); }}
                  disabled={runningOpsCheck || loadingOps}
                >
                  <RefreshCw className={'h-4 w-4 mr-2' + (runningOpsCheck || loadingOps ? ' animate-spin' : '')} />
                  {runningOpsCheck
                    ? t('ops.controls.checking')
                    : (loadingOps ? t('ops.controls.loading') : t('ops.controls.runCheck'))}
                </Button>
              </div>
            </div>
            <div className="text-xs text-muted-foreground space-y-1">
              <p>{t('ops.labels.lastCheckAt', { time: formatOpsTime(opsStatus?.snapshot.lastCheckAt) })}</p>
              <p>{t('ops.labels.lastDoctorAt', { time: formatOpsTime(opsStatus?.lastDoctorAt) })}</p>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {OPS_SUBSYSTEM_KEYS.map((subsystemKey) => {
              const subsystemHealth = opsStatus?.snapshot.subsystems[subsystemKey];
              if (!subsystemHealth) {
                return (
                  <div key={subsystemKey} className="rounded-lg border border-border/60 bg-background/40 p-3">
                    <p className="text-sm font-medium">{t('ops.subsystems.' + subsystemKey)}</p>
                    <p className="text-xs text-muted-foreground mt-2">{t('ops.common.notAvailable')}</p>
                  </div>
                );
              }

              return (
                <div key={subsystemKey} className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{t('ops.subsystems.' + subsystemKey)}</p>
                    <Badge variant={getOpsStatusVariant(subsystemHealth.status)}>
                      {t('ops.status.' + subsystemHealth.status)}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{subsystemHealth.message}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {t('ops.labels.updatedAt', { time: formatOpsTime(subsystemHealth.updatedAt) })}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-3">
              <p className="text-sm font-medium">{t('ops.lists.recentEvents')}</p>
              {recentOpsEvents.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('ops.empty.events')}</p>
              ) : (
                <div className="space-y-2">
                  {recentOpsEvents.map((event) => (
                    <div key={event.id} className="rounded-md border border-border/50 p-2 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={getOpsSeverityVariant(event.severity)}>
                          {t('ops.severity.' + event.severity)}
                        </Badge>
                        <Badge variant="outline">{t('ops.subsystems.' + event.subsystem)}</Badge>
                        <span className="text-[11px] text-muted-foreground">{formatOpsTime(event.ts)}</span>
                      </div>
                      <p className="text-xs font-medium">{event.summary}</p>
                      {event.copilotSummary && (
                        <p className="text-xs text-muted-foreground">{t('ops.labels.copilot')} {event.copilotSummary}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-border/60 bg-background/40 p-3 space-y-3">
              <p className="text-sm font-medium">{t('ops.lists.recentActions')}</p>
              {recentOpsActions.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('ops.empty.actions')}</p>
              ) : (
                <div className="space-y-2">
                  {recentOpsActions.map((action) => (
                    <div key={action.id} className="rounded-md border border-border/50 p-2 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={getOpsActionStatusVariant(action.status)}>
                          {t('ops.actionStatus.' + action.status)}
                        </Badge>
                        <span className="text-[11px] text-muted-foreground">{formatOpsTime(action.startedAt)}</span>
                      </div>
                      <p className="text-xs font-medium">{getOpsActionLabel(action.actionType)}</p>
                      {action.verifyResult && (
                        <p className="text-xs text-muted-foreground">{action.verifyResult}</p>
                      )}
                      {action.error && (
                        <p className="text-xs text-destructive">{action.error}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
      </div>
    </div>
  );
}

export default Ops;
