/**
 * Sidebar Component
 * Navigation sidebar with menu items.
 * No longer fixed - sits inside the flex layout below the title bar.
 */
import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Home,
  MessageSquare,
  Radio,
  Users2,
  Puzzle,
  Clock,
  Settings,
  ShieldCheck,
  Wrench,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Terminal,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useSettingsStore } from '@/stores/settings';
import { useChatStore } from '@/stores/chat';
import { useTeamStore } from '@/stores/team';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useTranslation } from 'react-i18next';

interface NavItemProps {
  to: string;
  icon: React.ReactNode;
  label: string;
  badge?: string;
  collapsed?: boolean;
  onClick?: () => void;
}

function NavItem({ to, icon, label, badge, collapsed, onClick }: NavItemProps) {
  return (
    <NavLink
      to={to}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
          'hover:bg-accent hover:text-accent-foreground',
          isActive
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground',
          collapsed && 'justify-center px-2'
        )
      }
    >
      {icon}
      {!collapsed && (
        <>
          <span className="flex-1">{label}</span>
          {badge && (
            <Badge variant="secondary" className="ml-auto">
              {badge}
            </Badge>
          )}
        </>
      )}
    </NavLink>
  );
}

export function Sidebar() {
  const sidebarCollapsed = useSettingsStore((state) => state.sidebarCollapsed);
  const setSidebarCollapsed = useSettingsStore((state) => state.setSidebarCollapsed);
  const devModeUnlocked = useSettingsStore((state) => state.devModeUnlocked);
  const initTeams = useTeamStore((state) => state.init);
  const teams = useTeamStore((state) => state.teams);
  const runtimes = useTeamStore((state) => state.runtimes);
  const teamLoading = useTeamStore((state) => state.loading);
  const selectTeam = useTeamStore((state) => state.selectTeam);

  const sessions = useChatStore((s) => s.sessions);
  const currentSessionKey = useChatStore((s) => s.currentSessionKey);
  const sessionLabels = useChatStore((s) => s.sessionLabels);
  const sessionLastActivity = useChatStore((s) => s.sessionLastActivity);
  const switchSession = useChatStore((s) => s.switchSession);
  const newSession = useChatStore((s) => s.newSession);
  const deleteSession = useChatStore((s) => s.deleteSession);

  const navigate = useNavigate();
  const location = useLocation();
  const isOnChat = location.pathname === '/' || location.pathname.startsWith('/chat');
  const isOnTeams = location.pathname === '/teams' || location.pathname.startsWith('/teams/');

  const mainSessions = sessions.filter((s) => s.key.endsWith(':main'));
  const otherSessions = sessions.filter((s) => !s.key.endsWith(':main'));

  const getSessionLabel = (key: string, displayName?: string, label?: string) =>
    sessionLabels[key] ?? label ?? displayName ?? key;

  const openDevConsole = async () => {
    try {
      const result = await window.electron.ipcRenderer.invoke('gateway:getControlUiUrl') as {
        success: boolean;
        url?: string;
        error?: string;
      };
      if (result.success && result.url) {
        window.electron.openExternal(result.url);
      } else {
        console.error('Failed to get Dev Console URL:', result.error);
      }
    } catch (err) {
      console.error('Error opening Dev Console:', err);
    }
  };

  const { t } = useTranslation();
  const [sessionToDelete, setSessionToDelete] = useState<{ key: string; label: string } | null>(null);
  const [chatExpanded, setChatExpanded] = useState(true);
  const [teamsExpanded, setTeamsExpanded] = useState(true);

  useEffect(() => {
    void initTeams().catch(() => {});
  }, [initTeams]);

  useEffect(() => {
    if (isOnChat) {
      setChatExpanded(true);
    }
  }, [isOnChat]);

  useEffect(() => {
    if (isOnTeams) {
      setTeamsExpanded(true);
    }
  }, [isOnTeams]);

  const upperNavItems = [
    { to: '/cron', icon: <Clock className="h-5 w-5" />, label: t('sidebar.cronTasks') },
    { to: '/skills', icon: <Puzzle className="h-5 w-5" />, label: t('sidebar.skills') },
    { to: '/channels', icon: <Radio className="h-5 w-5" />, label: t('sidebar.channels') },
  ];

  const lowerNavItems = [
    { to: '/dashboard', icon: <Home className="h-5 w-5" />, label: t('sidebar.dashboard') },
    { to: '/openclaw-manager', icon: <Wrench className="h-5 w-5" />, label: t('sidebar.openclawManager') },
    { to: '/ops', icon: <ShieldCheck className="h-5 w-5" />, label: t('sidebar.intelligentOps') },
    { to: '/settings', icon: <Settings className="h-5 w-5" />, label: t('sidebar.settings') },
  ];

  const teamStatusDotClass = (status: string) => {
    if (status === 'running') return 'bg-green-500';
    if (status === 'starting' || status === 'hibernating') return 'bg-amber-500';
    if (status === 'error') return 'bg-red-500';
    return 'bg-slate-400';
  };

  const openTeamRoute = (teamId: string) => {
    selectTeam(teamId);
    navigate(`/teams/${teamId}`);
  };

  const createNewConversation = () => {
    newSession();
    navigate('/');
  };

  return (
    <aside
      className={cn(
        'flex shrink-0 flex-col border-r bg-background transition-all duration-300',
        sidebarCollapsed ? 'w-16' : 'w-64'
      )}
    >
      <nav className="flex-1 overflow-hidden flex flex-col p-2 gap-1">
        {sidebarCollapsed ? (
          <>
            <NavItem
              to="/"
              icon={<MessageSquare className="h-5 w-5" />}
              label={t('sidebar.conversations', 'Conversations')}
              collapsed
            />
            <NavItem
              to="/teams"
              icon={<Users2 className="h-5 w-5" />}
              label={t('sidebar.teams', 'Teams')}
              collapsed
            />
          </>
        ) : (
          <>
            <div className="space-y-1">
              <div
                className={cn(
                  'flex items-center rounded-lg text-sm font-medium transition-colors',
                  isOnChat
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <button
                  onClick={() => navigate('/')}
                  className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
                >
                  <MessageSquare className="h-5 w-5 shrink-0" />
                  <span className="truncate">{t('sidebar.conversations', 'Conversations')}</span>
                </button>
                <div className="mr-2 flex items-center gap-1">
                  <button
                    onClick={() => setChatExpanded((prev) => !prev)}
                    className="rounded p-1 hover:bg-accent"
                    aria-label={t('sidebar.conversations', 'Conversations')}
                  >
                    <ChevronDown className={cn('h-4 w-4 transition-transform', chatExpanded && 'rotate-180')} />
                  </button>
                  <button
                    onClick={createNewConversation}
                    className="rounded p-1 hover:bg-accent"
                    aria-label={t('sidebar.newChat', 'New Chat')}
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {chatExpanded && (
                <div className="ml-5 max-h-72 space-y-0.5 overflow-y-auto border-l pl-2">
                  {sessions.length === 0 && (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      {t('sidebar.noConversations', 'No conversations')}
                    </p>
                  )}

                  {[...mainSessions, ...[...otherSessions].sort((a, b) =>
                    (sessionLastActivity[b.key] ?? 0) - (sessionLastActivity[a.key] ?? 0)
                  )].map((s) => (
                    <div key={s.key} className="group relative flex items-center">
                      <button
                        onClick={() => { switchSession(s.key); navigate('/'); }}
                        className={cn(
                          'w-full text-left rounded-md px-2 py-1.5 text-xs truncate transition-colors',
                          !s.key.endsWith(':main') && 'pr-7',
                          'hover:bg-accent hover:text-accent-foreground',
                          isOnChat && currentSessionKey === s.key
                            ? 'bg-accent/60 text-accent-foreground font-medium'
                            : 'text-muted-foreground',
                        )}
                      >
                        {getSessionLabel(s.key, s.displayName, s.label)}
                      </button>
                      {!s.key.endsWith(':main') && (
                        <button
                          aria-label="Delete session"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSessionToDelete({
                              key: s.key,
                              label: getSessionLabel(s.key, s.displayName, s.label),
                            });
                          }}
                          className={cn(
                            'absolute right-1 flex items-center justify-center rounded p-0.5 transition-opacity',
                            'opacity-0 group-hover:opacity-100',
                            'text-muted-foreground hover:text-destructive hover:bg-destructive/10',
                          )}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <div
                className={cn(
                  'flex items-center rounded-lg text-sm font-medium transition-colors',
                  isOnTeams
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                )}
              >
                <button
                  onClick={() => navigate('/teams')}
                  className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left"
                >
                  <Users2 className="h-5 w-5 shrink-0" />
                  <span className="truncate">{t('sidebar.teams', 'Teams')}</span>
                </button>
                <button
                  onClick={() => setTeamsExpanded((prev) => !prev)}
                  className="rounded p-1 mr-2 hover:bg-accent"
                  aria-label={t('sidebar.teams', 'Teams')}
                >
                  <ChevronDown className={cn('h-4 w-4 transition-transform', teamsExpanded && 'rotate-180')} />
                </button>
              </div>

              {teamsExpanded && (
                <div className="ml-5 space-y-1 border-l pl-2">
                  {teamLoading && teams.length === 0 && (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      {t('sidebar.teamsLoading', 'Loading teams...')}
                    </p>
                  )}
                  {!teamLoading && teams.length === 0 && (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      {t('sidebar.noTeams', 'No teams yet')}
                    </p>
                  )}

                  {teams.map((team) => {
                    const runtime = runtimes[team.id];
                    const isActive = location.pathname === `/teams/${team.id}`;
                    return (
                      <button
                        key={team.id}
                        onClick={() => openTeamRoute(team.id)}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                          isActive
                            ? 'bg-accent text-accent-foreground'
                            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
                        )}
                      >
                        <span className={cn('h-2 w-2 shrink-0 rounded-full', teamStatusDotClass(team.status))} />
                        <span className="min-w-0 flex-1 truncate">{team.name}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">
                          {runtime?.runningTasks ?? 0}/{runtime?.queuedTasks ?? 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {upperNavItems.map((item) => (
          <NavItem
            key={item.to}
            {...item}
            collapsed={sidebarCollapsed}
          />
        ))}

        <div className="my-2 h-px bg-border" />

        {lowerNavItems.map((item) => (
          <NavItem
            key={item.to}
            {...item}
            collapsed={sidebarCollapsed}
          />
        ))}
      </nav>

      <div className="p-2 space-y-2">
        {devModeUnlocked && !sidebarCollapsed && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={openDevConsole}
          >
            <Terminal className="h-4 w-4 mr-2" />
            {t('sidebar.devConsole')}
            <ExternalLink className="h-3 w-3 ml-auto" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon"
          className="w-full"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        >
          {sidebarCollapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </Button>
      </div>

      <ConfirmDialog
        open={!!sessionToDelete}
        title={t('common.confirm', 'Confirm')}
        message={sessionToDelete ? t('sidebar.deleteSessionConfirm', `Delete "${sessionToDelete.label}"?`) : ''}
        confirmLabel={t('common.delete', 'Delete')}
        cancelLabel={t('common.cancel', 'Cancel')}
        variant="destructive"
        onConfirm={async () => {
          if (!sessionToDelete) return;
          await deleteSession(sessionToDelete.key);
          if (currentSessionKey === sessionToDelete.key) navigate('/');
          setSessionToDelete(null);
        }}
        onCancel={() => setSessionToDelete(null)}
      />
    </aside>
  );
}
