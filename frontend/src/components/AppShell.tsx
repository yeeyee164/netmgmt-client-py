import {
  useEffect,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  Activity,
  ArrowRight,
  Database,
  LayoutGrid,
  Menu,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import { ThemePicker } from './ThemePicker';

export type ViewId = 'overview' | 'workbench' | 'schemas' | 'telemetry';

export interface ViewMeta {
  id: ViewId;
  label: string;
  shortRoute: string;
  title: string;
  subtitle: string;
}

export const VIEW_META: Record<ViewId, ViewMeta> = {
  overview: {
    id: 'overview',
    label: 'Overview & Devices',
    shortRoute: '/devices',
    title: 'Overview & Device Inventory',
    subtitle: 'GET /api/v1/devices • GET /api/v1/stats',
  },
  workbench: {
    id: 'workbench',
    label: 'RPC Workbench',
    shortRoute: '/ops',
    title: 'RPC & Transaction Workbench',
    subtitle: 'POST /api/v1/operations/execute • /api/v1/sessions',
  },
  schemas: {
    id: 'schemas',
    label: 'YANG Explorer',
    shortRoute: '/schemas',
    title: 'YANG Schema Explorer & Validator',
    subtitle: 'GET /api/v1/schemas/profiles • POST /api/v1/schemas/validate',
  },
  telemetry: {
    id: 'telemetry',
    label: 'Live Telemetry',
    shortRoute: '/subscriptions',
    title: 'Live Telemetry Studio',
    subtitle: 'POST /api/v1/subscriptions • WS /api/v1/subscriptions/{id}/ws',
  },
};

export interface TargetOption {
  id: string;
  protocol: 'gnmi' | 'netconf';
}

export type BackendStatus = 'connected' | 'offline' | 'checking';

export interface AppShellProps {
  activeView: ViewId;
  onSelectView: (view: ViewId) => void;
  targets: TargetOption[];
  selectedTargetId: string;
  onSelectTarget: (targetId: string) => void;
  backendStatus: BackendStatus;
  deviceCount?: number;
  activeLocksCount?: number;
  activeStreamsCount?: number;
  onOpenConnectionSettings?: () => void;
  children: ReactNode;
}

const VIEW_ICONS: Record<ViewId, typeof LayoutGrid> = {
  overview: LayoutGrid,
  workbench: Terminal,
  schemas: Database,
  telemetry: Activity,
};

const SIDEBAR_COLLAPSED_KEY = 'netmgmt_workbench_sidebar_collapsed';
const SIDEBAR_WIDTH_KEY = 'netmgmt_workbench_sidebar_width';
const DEFAULT_SIDEBAR_WIDTH = 256;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 420;

export function AppShell({
  activeView,
  onSelectView,
  targets,
  selectedTargetId,
  onSelectTarget,
  backendStatus,
  deviceCount = 0,
  activeLocksCount = 0,
  activeStreamsCount = 0,
  onOpenConnectionSettings,
  children,
}: AppShellProps) {
  const { theme } = useTheme();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) {
        return raw;
      }
    } catch {
      // ignore
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleSidebarResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    if (sidebarCollapsed) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setResizingSidebar(true);

    const onMove = (moveEv: PointerEvent) => {
      const clamped = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(startWidth + (moveEv.clientX - startX))),
      );
      setSidebarWidth(clamped);
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
      } catch {
        // ignore
      }
    };

    const onUp = () => {
      setResizingSidebar(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleSidebarSeparatorKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (sidebarCollapsed) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 16 : -16;
      const clamped = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, sidebarWidth + delta),
      );
      setSidebarWidth(clamped);
      try {
        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clamped));
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  const handleNavClick = (view: ViewId) => {
    onSelectView(view);
    setMobileNavOpen(false);
  };

  const currentMeta = VIEW_META[activeView];

  const statusConfig: Record<
    BackendStatus,
    { label: string; dotClass: string; textClass: string }
  > = {
    connected: {
      label: 'CONNECTED',
      dotClass: 'bg-emerald-500 animate-pulse',
      textClass: 'text-emerald-600 dark:text-emerald-400',
    },
    checking: {
      label: 'CHECKING',
      dotClass: 'bg-amber-500 animate-pulse',
      textClass: 'text-amber-600 dark:text-amber-400',
    },
    offline: {
      label: 'OFFLINE',
      dotClass: 'bg-rose-500',
      textClass: 'text-rose-600 dark:text-rose-400',
    },
  };
  const statusInfo = statusConfig[backendStatus];

  const renderBadge = (viewId: ViewId, active: boolean) => {
    if (viewId === 'overview' && deviceCount > 0) {
      return (
        <span
          className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
            active
              ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
          }`}
        >
          {deviceCount}
        </span>
      );
    }
    if (viewId === 'workbench' && activeLocksCount > 0) {
      return (
        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-amber-500/15 text-amber-600 dark:text-amber-400">
          {activeLocksCount} lock
        </span>
      );
    }
    if (viewId === 'telemetry' && activeStreamsCount > 0) {
      return (
        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
          {activeStreamsCount} live
        </span>
      );
    }
    return (
      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
        {VIEW_META[viewId].shortRoute}
      </span>
    );
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {mobileNavOpen && (
        <div
          data-testid="mobile-sidebar-backdrop"
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-30 lg:hidden transition-opacity"
        />
      )}

      <aside
        aria-label="Sidebar"
        style={
          {
            '--aside-w': sidebarCollapsed ? '4.25rem' : `${sidebarWidth}px`,
          } as CSSProperties
        }
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-72 lg:w-[var(--aside-w)] shrink-0 bg-surface dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transform transition-[transform,width] duration-150 ease-in-out ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div>
          <div
            className={`h-16 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 ${
              sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-expanded={!sidebarCollapsed}
                aria-label={
                  sidebarCollapsed
                    ? 'Expand Workspace Sidebar'
                    : 'Collapse Workspace Sidebar'
                }
                title={
                  sidebarCollapsed
                    ? 'Click to expand Workspace'
                    : 'Click to shrink Workspace'
                }
                className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 flex items-center justify-center text-white shadow-md shadow-cyan-500/20 shrink-0 cursor-pointer hover:brightness-110 active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-cyan-500"
              >
                <ArrowRight
                  className={`w-5 h-5 transition-transform duration-150 ${
                    sidebarCollapsed ? '' : 'rotate-180'
                  }`}
                  aria-hidden="true"
                />
              </button>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-sm font-bold tracking-tight truncate">
                    NetMgmt Studio
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                    netmgmt-client-py
                  </div>
                </div>
              )}
            </div>
            {!sidebarCollapsed && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close Navigation"
                className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>

          <nav aria-label="Workspace" className="p-2.5 space-y-1">
            {!sidebarCollapsed && (
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Workspace
              </div>
            )}
            {(Object.keys(VIEW_META) as ViewId[]).map((viewId) => {
              const meta = VIEW_META[viewId];
              const Icon = VIEW_ICONS[viewId];
              const active = activeView === viewId;
              return (
                <button
                  key={viewId}
                  type="button"
                  onClick={() => handleNavClick(viewId)}
                  aria-current={active ? 'page' : undefined}
                  aria-label={meta.label}
                  title={meta.label}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                  } py-2.5 rounded-xl text-xs transition-colors focus-visible:outline-2 focus-visible:outline-cyan-500 ${
                    active
                      ? 'font-semibold bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 shadow-xs'
                      : 'font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && (
                      <span className="truncate">{meta.label}</span>
                    )}
                  </span>
                  {!sidebarCollapsed && renderBadge(viewId, active)}
                </button>
              );
            })}
          </nav>

          {!sidebarCollapsed && (
            <div className="mx-3 mt-3 p-3 rounded-2xl bg-slate-100/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  FastAPI ASL
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-mono ${statusInfo.textClass}`}
                >
                  <span className={`w-2 h-2 rounded-full ${statusInfo.dotClass}`} />
                  {statusInfo.label}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                /api/v1 (proxy :8000)
              </div>
              <div className="flex items-center justify-between gap-1.5 pt-1">
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-[10px] font-mono">
                    gNMI
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-mono">
                    NETCONF
                  </span>
                </div>
                {onOpenConnectionSettings && (
                  <button
                    type="button"
                    onClick={onOpenConnectionSettings}
                    aria-label="Connection Settings"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500/40"
                  >
                    <Settings className="w-3 h-3" aria-hidden="true" />
                    <span>Auth</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
          {sidebarCollapsed ? (
            onOpenConnectionSettings ? (
              <button
                type="button"
                onClick={onOpenConnectionSettings}
                aria-label="Connection Settings"
                title="Connection Settings"
                className="mx-auto p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            ) : (
              <span className="mx-auto font-mono text-[10px]">ly5</span>
            )
          ) : (
            <>
              <span className="font-mono truncate">libyang v5</span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono truncate">
                {theme.label}
              </span>
            </>
          )}
        </div>

        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Workspace Sidebar"
            aria-valuenow={sidebarWidth}
            aria-valuemin={MIN_SIDEBAR_WIDTH}
            aria-valuemax={MAX_SIDEBAR_WIDTH}
            tabIndex={0}
            title="Drag to resize Workspace sidebar"
            onPointerDown={handleSidebarResizeStart}
            onDoubleClick={() => {
              setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
              try {
                localStorage.removeItem(SIDEBAR_WIDTH_KEY);
              } catch {
                // ignore
              }
            }}
            onKeyDown={handleSidebarSeparatorKey}
            className={`hidden lg:block absolute top-0 right-0 h-full w-1.5 cursor-col-resize transition-colors ${
              resizingSidebar
                ? 'bg-cyan-500/50'
                : 'hover:bg-cyan-500/30'
            }`}
          />
        )}
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-16 px-4 lg:px-6 bg-surface/85 dark:bg-slate-900/85 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open Navigation"
              className="lg:hidden p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight truncate">
                {currentMeta.title}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                {currentMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:flex items-center gap-2 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1.5">
              <label
                htmlFor="global-target-select"
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400"
              >
                Target:
              </label>
              <select
                id="global-target-select"
                value={selectedTargetId}
                onChange={(e) => onSelectTarget(e.target.value)}
                disabled={targets.length === 0}
                className="bg-transparent text-xs font-mono font-medium text-slate-800 dark:text-slate-100 focus:outline-none cursor-pointer disabled:opacity-60"
              >
                {targets.length === 0 ? (
                  <option value="">No targets</option>
                ) : (
                  targets.map((target) => (
                    <option
                      key={target.id}
                      value={target.id}
                      className="bg-surface dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {target.id} ({target.protocol.toUpperCase()})
                    </option>
                  ))
                )}
              </select>
            </div>

            <ThemePicker />
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>
    </div>
  );
}
