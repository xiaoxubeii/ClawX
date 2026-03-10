import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  ChevronLeft,
  ChevronRight,
  Globe,
  Pause,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { formatRelativeTime } from '@/lib/utils';
import { useTeamStore } from '@/stores/team';
import type { MarketplaceSkill } from '@/types/skill';
import type { OpenClawAgentConfig, TeamRoleDefinition, TeamTemplate, VirtualTeam } from '@/types/team';

interface RoleDraft extends TeamRoleDefinition {
  responsibilitiesText: string;
  boundariesText: string;
  keywordsText: string;
  agentProvider: string;
  agentModel: string;
  agentSystemPrompt: string;
  agentTemperatureText: string;
  agentMaxTokensText: string;
}

interface AgentFormState {
  provider: string;
  model: string;
  systemPrompt: string;
  temperature: string;
  maxTokens: string;
}

type TeamsListTab = 'builtin' | 'market';
type CreateMode = 'template' | 'custom';

const TEMPLATE_PAGE_SIZE = 6;
const DEFAULT_AGENT_FORM: AgentFormState = {
  provider: 'openclaw',
  model: 'auto',
  systemPrompt: '',
  temperature: '0.2',
  maxTokens: '2048',
};

function statusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'running' || status === 'idle' || status === 'completed') return 'default';
  if (status === 'starting' || status === 'busy' || status === 'queued' || status === 'hibernating') return 'secondary';
  if (status === 'error' || status === 'failed' || status === 'warn') return 'destructive';
  return 'outline';
}

function parseCsv(input: string): string[] {
  return input
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeTemperature(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0.2;
  return Math.min(2, Math.max(0, parsed));
}

function normalizeMaxTokens(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 2048;
  return Math.round(Math.min(32768, Math.max(128, parsed)));
}

function buildDefaultRolePrompt(roleName: string, personality: string): string {
  return [
    `You are ${roleName}.`,
    `Persona: ${personality}.`,
    'Follow responsibilities and boundaries in SOUL.md.',
    'Provide actionable and concise output.',
  ].join('\n');
}

function resolveAgentFromForm(form: AgentFormState, roleName: string, personality: string): OpenClawAgentConfig {
  const prompt = form.systemPrompt.trim() || buildDefaultRolePrompt(roleName, personality);
  return {
    provider: form.provider.trim() || 'openclaw',
    model: form.model.trim() || 'auto',
    systemPrompt: prompt,
    temperature: normalizeTemperature(form.temperature),
    maxTokens: normalizeMaxTokens(form.maxTokens),
  };
}

function roleToDraft(role: TeamRoleDefinition): RoleDraft {
  const agent = role.agent;
  return {
    ...role,
    responsibilitiesText: role.responsibilities.join(', '),
    boundariesText: role.boundaries.join(', '),
    keywordsText: role.keywords.join(', '),
    agentProvider: agent?.provider || 'openclaw',
    agentModel: agent?.model || 'auto',
    agentSystemPrompt: agent?.systemPrompt || buildDefaultRolePrompt(role.name, role.personality),
    agentTemperatureText: String(typeof agent?.temperature === 'number' ? agent.temperature : 0.2),
    agentMaxTokensText: String(typeof agent?.maxTokens === 'number' ? agent.maxTokens : 2048),
  };
}

function draftToRole(draft: RoleDraft): TeamRoleDefinition {
  const roleName = draft.name.trim() || draft.id;
  const personality = draft.personality.trim() || 'Professional and focused.';

  return {
    id: draft.id,
    name: roleName,
    personality,
    responsibilities: parseCsv(draft.responsibilitiesText),
    boundaries: parseCsv(draft.boundariesText),
    keywords: parseCsv(draft.keywordsText),
    enabled: draft.enabled,
    agent: {
      provider: draft.agentProvider.trim() || 'openclaw',
      model: draft.agentModel.trim() || 'auto',
      systemPrompt: draft.agentSystemPrompt.trim() || buildDefaultRolePrompt(roleName, personality),
      temperature: normalizeTemperature(draft.agentTemperatureText),
      maxTokens: normalizeMaxTokens(draft.agentMaxTokensText),
    },
  };
}

function applyAgentFormToRole(role: TeamRoleDefinition, form: AgentFormState): TeamRoleDefinition {
  const roleName = role.name.trim() || role.id;
  const personality = role.personality.trim() || 'Professional and focused.';
  return {
    ...role,
    agent: resolveAgentFromForm(form, roleName, personality),
  };
}

function buildCustomDefaultRole(form: AgentFormState): TeamRoleDefinition {
  const roleName = 'Team Manager';
  const personality = 'Structured and accountable.';
  return {
    id: 'manager',
    name: roleName,
    personality,
    responsibilities: ['Task decomposition', 'Result consolidation', 'Cross-role coordination'],
    boundaries: ['Do not fabricate facts', 'Escalate missing information'],
    keywords: ['plan', 'split', 'summary', 'coordination'],
    enabled: true,
    agent: resolveAgentFromForm(form, roleName, personality),
  };
}

function buildMarketSeedRole(item: MarketplaceSkill): TeamRoleDefinition {
  const roleName = `${item.name} Coordinator`;
  const personality = 'Pragmatic and execution-focused.';
  return {
    id: 'manager',
    name: roleName,
    personality,
    responsibilities: ['Clarify request scope', 'Coordinate sub-tasks', 'Deliver consolidated output'],
    boundaries: ['No fabricated facts', 'Escalate unclear constraints'],
    keywords: ['summary', 'plan', 'coordination', 'delivery'],
    enabled: true,
    agent: resolveAgentFromForm(DEFAULT_AGENT_FORM, roleName, personality),
  };
}

export function Teams() {
  const { teamId: routeTeamId } = useParams<{ teamId?: string }>();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation('teams');

  const {
    init,
    templates,
    teams,
    runtimes,
    tasksByTeam,
    logsByTeam,
    selectedTeamId,
    loading,
    isInitialized,
    refreshAll,
    error,
    selectTeam,
    createTeam,
    updateTeam,
    startTeam,
    hibernateTeam,
    dissolveTeam,
    dispatchTask,
    clearError,
  } = useTeamStore();

  const [listTab, setListTab] = useState<TeamsListTab>('builtin');
  const [templatePage, setTemplatePage] = useState(1);

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>('template');
  const [creatingTeam, setCreatingTeam] = useState(false);

  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateTeamName, setTemplateTeamName] = useState('');
  const [templateAgentForm, setTemplateAgentForm] = useState<AgentFormState>(DEFAULT_AGENT_FORM);

  const [customName, setCustomName] = useState('');
  const [customDomain, setCustomDomain] = useState('general');
  const [customDescription, setCustomDescription] = useState('');
  const [customAgentForm, setCustomAgentForm] = useState<AgentFormState>(DEFAULT_AGENT_FORM);

  const [marketQuery, setMarketQuery] = useState('');
  const [marketSearching, setMarketSearching] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [marketResults, setMarketResults] = useState<MarketplaceSkill[]>([]);
  const [marketCreatingSlug, setMarketCreatingSlug] = useState<string | null>(null);

  const [roleDrafts, setRoleDrafts] = useState<RoleDraft[]>([]);
  const [taskInput, setTaskInput] = useState('');
  const [taskRequestedRoleId, setTaskRequestedRoleId] = useState('auto');
  const [feishuChannelConnected, setFeishuChannelConnected] = useState(false);
  const [pendingAction, setPendingAction] = useState<'none' | 'start' | 'hibernate' | 'dispatch' | 'saveTeam'>('none');
  const [teamToDissolve, setTeamToDissolve] = useState<VirtualTeam | null>(null);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    if (!routeTeamId) return;
    const exists = teams.some((team) => team.id === routeTeamId);
    if (exists && selectedTeamId !== routeTeamId) {
      selectTeam(routeTeamId);
    }
  }, [routeTeamId, teams, selectedTeamId, selectTeam]);

  useEffect(() => {
    if (!routeTeamId || !isInitialized || loading) return;
    const exists = teams.some((team) => team.id === routeTeamId);
    if (!exists) {
      navigate('/teams', { replace: true });
    }
  }, [routeTeamId, teams, isInitialized, loading, navigate]);

  const selectedTeam = useMemo(() => {
    if (!routeTeamId) return null;
    return teams.find((team) => team.id === routeTeamId) ?? null;
  }, [teams, routeTeamId]);

  const selectedTemplate = useMemo<TeamTemplate | null>(
    () => templates.find((template) => template.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId],
  );

  const totalTemplatePages = Math.max(1, Math.ceil(templates.length / TEMPLATE_PAGE_SIZE));
  const safeTemplatePage = Math.min(templatePage, totalTemplatePages);
  const pagedTemplates = templates.slice(
    (safeTemplatePage - 1) * TEMPLATE_PAGE_SIZE,
    safeTemplatePage * TEMPLATE_PAGE_SIZE,
  );

  const runtime = selectedTeam ? runtimes[selectedTeam.id] : undefined;
  const tasks = selectedTeam ? (tasksByTeam[selectedTeam.id] ?? []) : [];
  const logs = selectedTeam ? (logsByTeam[selectedTeam.id] ?? []) : [];

  useEffect(() => {
    if (!templates.length) {
      setSelectedTemplateId('');
      return;
    }

    const exists = templates.some((template) => template.id === selectedTemplateId);
    if (!exists) {
      setSelectedTemplateId(templates[0].id);
    }
  }, [templates, selectedTemplateId]);

  useEffect(() => {
    setTemplatePage(1);
  }, [templates.length]);

  useEffect(() => {
    if (!selectedTeam) {
      setRoleDrafts([]);
      return;
    }
    setRoleDrafts(selectedTeam.roles.map((role) => roleToDraft(role)));
    setTaskRequestedRoleId('auto');
  }, [selectedTeam]);

  useEffect(() => {
    if (!isInitialized) return;
    void refreshAll().catch(() => {});
  }, [i18n.language, isInitialized, refreshAll]);

  useEffect(() => {
    let cancelled = false;

    const refreshFeishuChannelStatus = async () => {
      try {
        const response = await window.electron.ipcRenderer.invoke(
          'gateway:rpc',
          'channels.status',
          { probe: true }
        ) as {
          success: boolean;
          result?: {
            channels?: Record<string, unknown>;
            channelAccounts?: Record<string, Array<{
              connected?: boolean;
              linked?: boolean;
              running?: boolean;
              lastConnectedAt?: number | null;
              lastInboundAt?: number | null;
              lastOutboundAt?: number | null;
            }>>;
          };
        };

        if (!response.success || !response.result) {
          if (!cancelled) setFeishuChannelConnected(false);
          return;
        }

        const now = Date.now();
        const recentMs = 10 * 60 * 1000;
        const accounts = response.result.channelAccounts?.feishu ?? [];
        const hasRecentActivity = (account: {
          lastConnectedAt?: number | null;
          lastInboundAt?: number | null;
          lastOutboundAt?: number | null;
        }) => (
          (typeof account.lastConnectedAt === 'number' && now - account.lastConnectedAt < recentMs) ||
          (typeof account.lastInboundAt === 'number' && now - account.lastInboundAt < recentMs) ||
          (typeof account.lastOutboundAt === 'number' && now - account.lastOutboundAt < recentMs)
        );

        const accountConnected = accounts.some((account) =>
          account.connected === true || account.linked === true || account.running === true || hasRecentActivity(account));
        const channelSummary = response.result.channels?.feishu as { running?: boolean } | undefined;
        const connected = accountConnected || channelSummary?.running === true;

        if (!cancelled) setFeishuChannelConnected(connected);
      } catch {
        if (!cancelled) setFeishuChannelConnected(false);
      }
    };

    void refreshFeishuChannelStatus();
    const timer = window.setInterval(() => {
      void refreshFeishuChannelStatus();
    }, 15000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const statusLabel = (value: string): string => (
    t(`status.${value}`, { defaultValue: t(`common:status.${value}`, value) })
  );

  const openCreateDialog = (mode: CreateMode, templateId?: string) => {
    setCreateMode(mode);
    if (templateId) {
      setSelectedTemplateId(templateId);
    }
    setCreateDialogOpen(true);
  };

  const searchRemoteTemplates = async (rawQuery?: string) => {
    setMarketSearching(true);
    setMarketError(null);
    try {
      const query = rawQuery ?? marketQuery;
      const response = await window.electron.ipcRenderer.invoke('clawhub:search', {
        query: query.trim(),
      }) as {
        success: boolean;
        results?: MarketplaceSkill[];
        error?: string;
      };

      if (!response.success) {
        throw new Error(response.error || t('market.searchError'));
      }

      setMarketResults(response.results ?? []);
    } catch (searchError) {
      setMarketError(String(searchError));
    } finally {
      setMarketSearching(false);
    }
  };

  useEffect(() => {
    if (listTab !== 'market') return;
    if (marketSearching || marketResults.length > 0 || marketError) return;
    void searchRemoteTemplates('team template');
  }, [listTab, marketSearching, marketResults.length, marketError]);

  const onCreateFromTemplate = async (templateId?: string) => {
    const resolvedTemplateId = templateId || selectedTemplateId;
    if (!resolvedTemplateId) {
      toast.error(t('create.templateRequired'));
      return;
    }

    const template = templates.find((item) => item.id === resolvedTemplateId);
    if (!template) {
      toast.error(t('create.templateRequired'));
      return;
    }

    setCreatingTeam(true);
    try {
      const roles = template.roles.map((role) => applyAgentFormToRole(role, templateAgentForm));
      const created = await createTeam({
        name: templateTeamName.trim() || template.name,
        domain: template.domain,
        description: template.description,
        templateId: template.id,
        roles,
      });

      setTemplateTeamName('');
      setTemplateAgentForm(DEFAULT_AGENT_FORM);
      setCreateDialogOpen(false);
      selectTeam(created.id);
      navigate(`/teams/${created.id}`);
      toast.success(t('toast.teamCreated', { name: created.name }));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setCreatingTeam(false);
    }
  };

  const onCreateCustomTeam = async () => {
    const name = customName.trim();
    if (!name) {
      toast.error(t('toast.nameRequired'));
      return;
    }

    setCreatingTeam(true);
    try {
      const created = await createTeam({
        name,
        domain: customDomain,
        description: customDescription,
        roles: [buildCustomDefaultRole(customAgentForm)],
      });

      setCustomName('');
      setCustomDescription('');
      setCustomDomain('general');
      setCustomAgentForm(DEFAULT_AGENT_FORM);
      setCreateDialogOpen(false);
      selectTeam(created.id);
      navigate(`/teams/${created.id}`);
      toast.success(t('toast.customCreated'));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setCreatingTeam(false);
    }
  };

  const onCreateFromMarketSeed = async (item: MarketplaceSkill) => {
    setMarketCreatingSlug(item.slug);
    try {
      const created = await createTeam({
        name: item.name,
        domain: 'general',
        description: item.description,
        roles: [buildMarketSeedRole(item)],
      });
      selectTeam(created.id);
      navigate(`/teams/${created.id}`);
      toast.success(t('toast.marketSeedCreated', { name: created.name }));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setMarketCreatingSlug(null);
    }
  };

  const onSaveRoles = async () => {
    if (!selectedTeam) return;
    setPendingAction('saveTeam');
    try {
      await updateTeam(selectedTeam.id, {
        roles: roleDrafts.map((draft) => draftToRole(draft)),
      });
      toast.success(t('toast.rolesSaved'));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setPendingAction('none');
    }
  };

  const onStartTeam = async () => {
    if (!selectedTeam) return;
    setPendingAction('start');
    try {
      await startTeam(selectedTeam.id);
      toast.success(t('toast.teamStarted'));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setPendingAction('none');
    }
  };

  const onHibernateTeam = async () => {
    if (!selectedTeam) return;
    setPendingAction('hibernate');
    try {
      await hibernateTeam(selectedTeam.id);
      toast.success(t('toast.teamHibernated'));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setPendingAction('none');
    }
  };

  const onDispatchTask = async () => {
    if (!selectedTeam) return;
    if (!taskInput.trim()) {
      toast.error(t('toast.taskInputRequired'));
      return;
    }

    setPendingAction('dispatch');
    try {
      await dispatchTask(selectedTeam.id, {
        input: taskInput,
        requestedRoleId: taskRequestedRoleId === 'auto' ? undefined : taskRequestedRoleId,
      });
      setTaskInput('');
      toast.success(t('toast.taskDispatched'));
    } catch (actionError) {
      toast.error(String(actionError));
    } finally {
      setPendingAction('none');
    }
  };

  const renderRoleStatus = (roleId: string) => {
    const runtimeRole = runtime?.roles.find((item) => item.roleId === roleId);
    const status = runtimeRole?.status ?? 'stopped';
    return <Badge variant={statusVariant(status)}>{statusLabel(status)}</Badge>;
  };

  const renderAgentPresetEditor = (
    form: AgentFormState,
    onPatch: (patch: Partial<AgentFormState>) => void,
  ) => (
    <div className="space-y-3 rounded-lg border border-border/70 p-3">
      <div>
        <p className="text-sm font-medium">{t('create.agentPresetTitle')}</p>
        <p className="text-xs text-muted-foreground">{t('create.agentPresetDescription')}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          <Label>{t('roles.agentProvider')}</Label>
          <Input
            value={form.provider}
            onChange={(event) => onPatch({ provider: event.target.value })}
            placeholder="openclaw"
            disabled={creatingTeam}
          />
        </div>
        <div className="space-y-2">
          <Label>{t('roles.agentModel')}</Label>
          <Input
            value={form.model}
            onChange={(event) => onPatch({ model: event.target.value })}
            placeholder="auto"
            disabled={creatingTeam}
          />
        </div>
        <div className="space-y-2">
          <Label>{t('roles.agentTemperature')}</Label>
          <Input
            type="number"
            min={0}
            max={2}
            step={0.1}
            value={form.temperature}
            onChange={(event) => onPatch({ temperature: event.target.value })}
            disabled={creatingTeam}
          />
        </div>
        <div className="space-y-2">
          <Label>{t('roles.agentMaxTokens')}</Label>
          <Input
            type="number"
            min={128}
            max={32768}
            step={1}
            value={form.maxTokens}
            onChange={(event) => onPatch({ maxTokens: event.target.value })}
            disabled={creatingTeam}
          />
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label>{t('roles.agentSystemPrompt')}</Label>
          <Textarea
            rows={4}
            value={form.systemPrompt}
            onChange={(event) => onPatch({ systemPrompt: event.target.value })}
            placeholder={t('create.agentPromptPlaceholder')}
            disabled={creatingTeam}
          />
        </div>
      </div>
    </div>
  );

  const gatewayConnected = Boolean(runtime?.gatewayConnected || feishuChannelConnected);

  return (
    <div className="space-y-6">
      {!routeTeamId ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{t('title')}</h1>
            <p className="text-muted-foreground">{t('subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => { void refreshAll(); }} disabled={loading}>
              {t('common:actions.refresh')}
            </Button>
            <Button onClick={() => openCreateDialog('template')}>
              <Plus className="mr-2 h-4 w-4" />
              {t('list.createTeam')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">{selectedTeam?.name || t('detail.missingTitle')}</h1>
            <p className="text-muted-foreground">
              {selectedTeam
                ? (selectedTeam.description || t('detail.descriptionEmpty'))
                : t('detail.missing')}
            </p>
            {selectedTeam && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('detail.lastUpdated', { time: formatRelativeTime(selectedTeam.updatedAt) })}
              </p>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/teams')}>
            <ArrowLeft className="mr-1 h-4 w-4" />
            {t('detail.back')}
          </Button>
        </div>
      )}

      {error && (
        <Card className="border-destructive">
          <CardContent className="flex items-center justify-between gap-4 pt-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={clearError}>{t('actions.clearError')}</Button>
          </CardContent>
        </Card>
      )}

      {!routeTeamId && (
        <Tabs value={listTab} onValueChange={(value) => setListTab(value as TeamsListTab)}>
          <TabsList>
            <TabsTrigger value="builtin" className="gap-2">
              <Puzzle className="h-4 w-4" />
              {t('tabs.builtin')}
            </TabsTrigger>
            <TabsTrigger value="market" className="gap-2">
              <Globe className="h-4 w-4" />
              {t('tabs.market')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="builtin" className="mt-6 space-y-6">
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">{t('management.title')}</h2>
                <p className="text-sm text-muted-foreground">{t('management.description')}</p>
              </div>

              {loading && teams.length === 0 && (
                <Card>
                  <CardContent className="py-8 text-sm text-muted-foreground">{t('management.loading')}</CardContent>
                </Card>
              )}

              {!loading && teams.length === 0 && (
                <Card>
                  <CardContent className="py-8 text-sm text-muted-foreground">{t('management.empty')}</CardContent>
                </Card>
              )}

              {teams.length > 0 && (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {teams.map((team) => {
                    const snapshot = runtimes[team.id];
                    return (
                      <Card key={team.id} className="border-border/70">
                        <CardHeader className="pb-3">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <CardTitle className="truncate text-base">{team.name}</CardTitle>
                              <CardDescription className="mt-1 line-clamp-2">
                                {team.description || team.domain}
                              </CardDescription>
                            </div>
                            <Badge variant={statusVariant(team.status)} className="shrink-0 whitespace-nowrap">{statusLabel(team.status)}</Badge>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant="secondary">{team.domain}</Badge>
                            {team.templateId && (
                              <Badge variant="outline">{t('list.templateBadge', { id: team.templateId })}</Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {t('management.quickStats', {
                              roles: team.roles.length,
                              running: snapshot?.runningTasks ?? 0,
                              queued: snapshot?.queuedTasks ?? 0,
                            })}
                          </p>
                          <Button
                            size="sm"
                            className="w-full"
                            onClick={() => {
                              selectTeam(team.id);
                              navigate(`/teams/${team.id}`);
                            }}
                          >
                            {t('management.open')}
                          </Button>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{t('template.title')}</h2>
                  <p className="text-sm text-muted-foreground">{t('template.description')}</p>
                </div>
                <Button onClick={() => openCreateDialog('custom')}>
                  <Plus className="mr-1 h-4 w-4" />
                  {t('custom.create')}
                </Button>
              </div>

              {templates.length === 0 ? (
                <Card>
                  <CardContent className="py-8 text-sm text-muted-foreground">{t('market.empty')}</CardContent>
                </Card>
              ) : (
                <>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {pagedTemplates.map((template) => (
                      <Card
                        key={template.id}
                        className="group border-border/70 transition-colors hover:border-primary/50"
                      >
                        <CardHeader className="pb-3">
                          <CardTitle className="text-base group-hover:text-primary">
                            {template.name}
                          </CardTitle>
                          <CardDescription className="line-clamp-2">{template.description}</CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant="secondary">{template.domain}</Badge>
                            <Badge variant="outline">
                              {t('market.rolesCount', { count: template.roles.length })}
                            </Badge>
                          </div>
                          <div className="max-h-20 overflow-hidden rounded-md border border-border/60 bg-background/70 p-2 text-xs text-muted-foreground">
                            {template.roles.map((role) => role.name).join(' · ')}
                          </div>
                          <Button
                            variant="outline"
                            className="w-full"
                            onClick={() => openCreateDialog('template', template.id)}
                          >
                            {t('market.useTemplate')}
                          </Button>
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safeTemplatePage <= 1}
                      onClick={() => setTemplatePage((prev) => Math.max(1, prev - 1))}
                    >
                      <ChevronLeft className="mr-1 h-4 w-4" />
                      {t('market.prev')}
                    </Button>
                    <span className="text-sm text-muted-foreground">
                      {t('market.page', { current: safeTemplatePage, total: totalTemplatePages })}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={safeTemplatePage >= totalTemplatePages}
                      onClick={() => setTemplatePage((prev) => Math.min(totalTemplatePages, prev + 1))}
                    >
                      {t('market.next')}
                      <ChevronRight className="ml-1 h-4 w-4" />
                    </Button>
                  </div>
                </>
              )}
            </div>
          </TabsContent>

          <TabsContent value="market" className="mt-6 space-y-4">
            <Card className="border-muted/60 bg-muted/20">
              <CardContent className="py-4 text-sm text-muted-foreground">
                {t('market.description')}
              </CardContent>
            </Card>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                void searchRemoteTemplates();
              }}
              className="flex flex-wrap items-center gap-3"
            >
              <div className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  value={marketQuery}
                  onChange={(event) => setMarketQuery(event.target.value)}
                  placeholder={t('market.searchPlaceholder')}
                />
              </div>
              <Button type="submit" disabled={marketSearching}>
                {t('market.searchButton')}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={marketSearching}
                onClick={() => {
                  void searchRemoteTemplates();
                }}
              >
                <RefreshCw className="mr-1 h-4 w-4" />
                {t('common:actions.refresh')}
              </Button>
            </form>

            {marketError && (
              <Card className="border-destructive">
                <CardContent className="py-4 text-sm text-destructive">{marketError}</CardContent>
              </Card>
            )}

            {marketResults.length > 0 ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {marketResults.map((item) => (
                  <Card key={item.slug} className="border-border/70">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">{item.name}</CardTitle>
                      <CardDescription className="line-clamp-2">{item.description}</CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="secondary">{item.slug}</Badge>
                        <Badge variant="outline">{item.version}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t('market.source')}: ClawHub
                      </p>
                      <Button
                        className="w-full"
                        variant="outline"
                        disabled={marketCreatingSlug === item.slug}
                        onClick={() => { void onCreateFromMarketSeed(item); }}
                      >
                        {marketCreatingSlug === item.slug ? t('create.creating') : t('market.useSeed')}
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : (
              <Card>
                <CardContent className="py-8 text-center text-sm text-muted-foreground">
                  {marketSearching
                    ? t('market.searching')
                    : marketQuery.trim()
                      ? t('market.noResults')
                      : t('market.emptyPrompt')}
                </CardContent>
              </Card>
            )}
          </TabsContent>
        </Tabs>
      )}

      {routeTeamId && !selectedTeam && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <p className="text-sm text-muted-foreground">{t('detail.missing')}</p>
            <Button variant="outline" size="sm" onClick={() => navigate('/teams')}>
              <ArrowLeft className="mr-1 h-4 w-4" />
              {t('detail.back')}
            </Button>
          </CardContent>
        </Card>
      )}

      {routeTeamId && selectedTeam && (
        <div className="space-y-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-start gap-2">
              <Button
                size="sm"
                onClick={() => void onStartTeam()}
                disabled={pendingAction !== 'none' || selectedTeam.status === 'running' || selectedTeam.status === 'starting'}
              >
                <Play className="mr-1 h-4 w-4" />
                {t('detail.start')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void onHibernateTeam()}
                disabled={pendingAction !== 'none' || selectedTeam.status === 'stopped' || selectedTeam.status === 'hibernating'}
              >
                <Pause className="mr-1 h-4 w-4" />
                {t('detail.hibernate')}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setTeamToDissolve(selectedTeam)}
                disabled={pendingAction !== 'none'}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                {t('detail.dissolve')}
              </Button>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{t('detail.status')}</p>
                <p className="mt-1 text-lg font-semibold">{statusLabel(selectedTeam.status)}</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{t('detail.gateway')}</p>
                <p className="mt-1 text-lg font-semibold">
                  {gatewayConnected ? t('detail.gatewayConnected') : t('detail.gatewayDisconnected')}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{t('detail.gatewayHint')}</p>
              </div>
              <div className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{t('detail.throughput')}</p>
                <p className="mt-1 text-lg font-semibold">
                  {t('detail.throughputValue', {
                    running: runtime?.runningTasks ?? 0,
                    queued: runtime?.queuedTasks ?? 0,
                  })}
                </p>
              </div>
            </div>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Bot className="h-4 w-4" />
                {t('roles.title')}
              </CardTitle>
              <CardDescription>{t('roles.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {roleDrafts.map((draft, index) => (
                <div key={draft.id} className="space-y-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Input
                        className="w-44"
                        value={draft.name}
                        onChange={(event) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], name: event.target.value };
                          setRoleDrafts(next);
                        }}
                      />
                      {renderRoleStatus(draft.id)}
                    </div>
                    <div className="flex items-center gap-2">
                      <Label htmlFor={`role-enabled-${draft.id}`}>{t('roles.enable')}</Label>
                      <Switch
                        id={`role-enabled-${draft.id}`}
                        checked={draft.enabled}
                        onCheckedChange={(checked) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], enabled: checked };
                          setRoleDrafts(next);
                        }}
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label>{t('roles.persona')}</Label>
                      <Textarea
                        value={draft.personality}
                        rows={2}
                        onChange={(event) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], personality: event.target.value };
                          setRoleDrafts(next);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t('roles.keywords')}</Label>
                      <Input
                        value={draft.keywordsText}
                        onChange={(event) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], keywordsText: event.target.value };
                          setRoleDrafts(next);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t('roles.responsibilities')}</Label>
                      <Textarea
                        value={draft.responsibilitiesText}
                        rows={2}
                        onChange={(event) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], responsibilitiesText: event.target.value };
                          setRoleDrafts(next);
                        }}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label>{t('roles.boundaries')}</Label>
                      <Textarea
                        value={draft.boundariesText}
                        rows={2}
                        onChange={(event) => {
                          const next = [...roleDrafts];
                          next[index] = { ...next[index], boundariesText: event.target.value };
                          setRoleDrafts(next);
                        }}
                      />
                    </div>
                  </div>

                  <div className="space-y-3 rounded-md border border-border/60 p-3">
                    <div>
                      <p className="text-sm font-medium">{t('roles.agentTitle')}</p>
                      <p className="text-xs text-muted-foreground">{t('roles.agentDescription')}</p>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-2">
                        <Label>{t('roles.agentProvider')}</Label>
                        <Input
                          value={draft.agentProvider}
                          onChange={(event) => {
                            const next = [...roleDrafts];
                            next[index] = { ...next[index], agentProvider: event.target.value };
                            setRoleDrafts(next);
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>{t('roles.agentModel')}</Label>
                        <Input
                          value={draft.agentModel}
                          onChange={(event) => {
                            const next = [...roleDrafts];
                            next[index] = { ...next[index], agentModel: event.target.value };
                            setRoleDrafts(next);
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>{t('roles.agentTemperature')}</Label>
                        <Input
                          type="number"
                          min={0}
                          max={2}
                          step={0.1}
                          value={draft.agentTemperatureText}
                          onChange={(event) => {
                            const next = [...roleDrafts];
                            next[index] = { ...next[index], agentTemperatureText: event.target.value };
                            setRoleDrafts(next);
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label>{t('roles.agentMaxTokens')}</Label>
                        <Input
                          type="number"
                          min={128}
                          max={32768}
                          step={1}
                          value={draft.agentMaxTokensText}
                          onChange={(event) => {
                            const next = [...roleDrafts];
                            next[index] = { ...next[index], agentMaxTokensText: event.target.value };
                            setRoleDrafts(next);
                          }}
                        />
                      </div>
                      <div className="space-y-2 md:col-span-2">
                        <Label>{t('roles.agentSystemPrompt')}</Label>
                        <Textarea
                          rows={3}
                          value={draft.agentSystemPrompt}
                          onChange={(event) => {
                            const next = [...roleDrafts];
                            next[index] = { ...next[index], agentSystemPrompt: event.target.value };
                            setRoleDrafts(next);
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))}

              <Button onClick={() => void onSaveRoles()} disabled={pendingAction !== 'none'}>
                {t('roles.save')}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Send className="h-4 w-4" />
                {t('dispatch.title')}
              </CardTitle>
              <CardDescription>{t('dispatch.description')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-2 md:col-span-2">
                  <Label>{t('dispatch.taskInput')}</Label>
                  <Textarea
                    rows={3}
                    value={taskInput}
                    onChange={(event) => setTaskInput(event.target.value)}
                    placeholder={t('dispatch.taskPlaceholder')}
                  />
                </div>
                <div className="space-y-2">
                  <Label>{t('dispatch.assignedRole')}</Label>
                  <Select
                    value={taskRequestedRoleId}
                    onChange={(event) => setTaskRequestedRoleId(event.target.value)}
                  >
                    <option value="auto">{t('dispatch.auto')}</option>
                    {selectedTeam.roles.map((role) => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))}
                  </Select>
                </div>
              </div>
              <Button onClick={() => void onDispatchTask()} disabled={pendingAction !== 'none' || selectedTeam.status !== 'running'}>
                {t('dispatch.submit')}
              </Button>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>{t('dispatch.recentTasks')}</Label>
                  <div className="max-h-56 space-y-2 overflow-auto rounded-lg border p-2">
                    {tasks.length === 0 && <p className="text-xs text-muted-foreground">{t('dispatch.noTasks')}</p>}
                    {tasks.slice(0, 20).map((task) => {
                      const role = selectedTeam.roles.find((item) => item.id === task.assignedRoleId);
                      return (
                        <div key={task.id} className="space-y-1 rounded border p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-medium">{role?.name || task.assignedRoleId}</span>
                            <Badge variant={statusVariant(task.status)}>{statusLabel(task.status)}</Badge>
                          </div>
                          <p className="line-clamp-3 text-xs text-muted-foreground">{task.input}</p>
                          {task.result && <p className="whitespace-pre-wrap text-xs">{task.result}</p>}
                          {task.error && <p className="text-xs text-destructive">{task.error}</p>}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label>{t('dispatch.logs')}</Label>
                  <div className="max-h-56 space-y-1 overflow-auto rounded-lg border p-2">
                    {logs.length === 0 && <p className="text-xs text-muted-foreground">{t('dispatch.noLogs')}</p>}
                    {logs.slice().reverse().slice(0, 80).map((entry) => (
                      <div key={entry.id} className="border-b pb-1 text-xs leading-relaxed last:border-b-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">{new Date(entry.timestamp).toLocaleTimeString()}</span>
                          <Badge variant={statusVariant(entry.level)}>{statusLabel(entry.level)}</Badge>
                        </div>
                        <p>{entry.message}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {createDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setCreateDialogOpen(false)}>
          <Card className="max-h-[90vh] w-full max-w-3xl overflow-y-auto" onClick={(event) => event.stopPropagation()}>
            <CardHeader className="flex flex-row items-start justify-between">
              <div>
                <CardTitle>{t('create.title')}</CardTitle>
                <CardDescription>{t('create.description')}</CardDescription>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setCreateDialogOpen(false)} disabled={creatingTeam}>
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              <Tabs value={createMode} onValueChange={(value) => setCreateMode(value as CreateMode)}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="template">{t('create.fromTemplate')}</TabsTrigger>
                  <TabsTrigger value="custom">{t('create.custom')}</TabsTrigger>
                </TabsList>

                <TabsContent value="template" className="mt-4 space-y-4">
                  <div className="space-y-2">
                    <Label>{t('create.template')}</Label>
                    <Select
                      value={selectedTemplateId}
                      onChange={(event) => setSelectedTemplateId(event.target.value)}
                      disabled={templates.length === 0 || creatingTeam}
                    >
                      {templates.map((template) => (
                        <option key={template.id} value={template.id}>{template.name}</option>
                      ))}
                    </Select>
                  </div>

                  {selectedTemplate && (
                    <Card className="border-border/60 bg-muted/20">
                      <CardContent className="space-y-2 py-4">
                        <p className="text-sm font-medium">{selectedTemplate.name}</p>
                        <p className="text-xs text-muted-foreground">{selectedTemplate.description}</p>
                        <div className="flex flex-wrap gap-1">
                          {selectedTemplate.roles.map((role) => (
                            <Badge key={role.id} variant="secondary">{role.name}</Badge>
                          ))}
                        </div>
                      </CardContent>
                    </Card>
                  )}

                  <div className="space-y-2">
                    <Label>{t('create.nameOverride')}</Label>
                    <Input
                      placeholder={t('template.nameOverridePlaceholder')}
                      value={templateTeamName}
                      onChange={(event) => setTemplateTeamName(event.target.value)}
                      disabled={creatingTeam}
                    />
                  </div>

                  {renderAgentPresetEditor(templateAgentForm, (patch) => {
                    setTemplateAgentForm((prev) => ({ ...prev, ...patch }));
                  })}

                  <Button
                    className="w-full"
                    onClick={() => { void onCreateFromTemplate(selectedTemplateId); }}
                    disabled={creatingTeam || !selectedTemplateId}
                  >
                    {creatingTeam ? t('create.creating') : t('create.createFromTemplate')}
                  </Button>
                </TabsContent>

                <TabsContent value="custom" className="mt-4 space-y-3">
                  <div className="space-y-2">
                    <Label>{t('custom.name')}</Label>
                    <Input
                      value={customName}
                      onChange={(event) => setCustomName(event.target.value)}
                      placeholder={t('custom.namePlaceholder')}
                      disabled={creatingTeam}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('custom.domain')}</Label>
                    <Input
                      value={customDomain}
                      onChange={(event) => setCustomDomain(event.target.value)}
                      placeholder={t('custom.domainPlaceholder')}
                      disabled={creatingTeam}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('custom.descriptionLabel')}</Label>
                    <Textarea
                      value={customDescription}
                      onChange={(event) => setCustomDescription(event.target.value)}
                      rows={4}
                      placeholder={t('custom.descriptionPlaceholder')}
                      disabled={creatingTeam}
                    />
                  </div>

                  {renderAgentPresetEditor(customAgentForm, (patch) => {
                    setCustomAgentForm((prev) => ({ ...prev, ...patch }));
                  })}

                  <Button className="w-full" onClick={() => { void onCreateCustomTeam(); }} disabled={creatingTeam}>
                    {creatingTeam ? t('create.creating') : t('custom.create')}
                  </Button>
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={!!teamToDissolve}
        title={t('dialog.dissolveTitle')}
        message={teamToDissolve ? t('dialog.dissolveMessage', { name: teamToDissolve.name }) : ''}
        confirmLabel={t('dialog.dissolveConfirm')}
        cancelLabel={t('dialog.cancel')}
        variant="destructive"
        onConfirm={() => {
          if (!teamToDissolve) return;
          const pendingTeamId = teamToDissolve.id;
          void dissolveTeam(pendingTeamId)
            .then(() => {
              if (routeTeamId === pendingTeamId) {
                navigate('/teams');
              }
              toast.success(t('toast.teamDissolved'));
              setTeamToDissolve(null);
            })
            .catch((actionError) => {
              toast.error(String(actionError));
              setTeamToDissolve(null);
            });
        }}
        onCancel={() => setTeamToDissolve(null)}
      />
    </div>
  );
}
