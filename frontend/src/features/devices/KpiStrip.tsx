import {
  Activity,
  CheckCircle2,
  Lock,
  RefreshCw,
  Server,
} from 'lucide-react';
import type {
  DeviceProfileResponseSchema,
  StatsSnapshotResponseSchema,
} from '../../api/types';
import type { DeviceObservation } from './sessionStore';

export interface KpiStripProps {
  devices: DeviceProfileResponseSchema[];
  stats: StatsSnapshotResponseSchema | undefined;
  observations: Record<string, DeviceObservation>;
  isLoading: boolean;
  pollIntervalMs: number | false;
  onChangePollInterval: (ms: number | false) => void;
  onRefresh: () => void;
}

export function KpiStrip({
  devices,
  stats,
  observations,
  isLoading,
  pollIntervalMs,
  onChangePollInterval,
  onRefresh,
}: KpiStripProps) {
  const totalDevices = devices.length;
  const gnmiCount = devices.filter((d) => d.protocol === 'gnmi').length;
  const netconfCount = devices.filter((d) => d.protocol === 'netconf').length;

  let healthyCount = 0;
  let degradedOrErrorCount = 0;
  for (const dev of devices) {
    const obs = observations[dev.device_id];
    if (!obs) continue;
    if (obs.status === 'healthy') healthyCount += 1;
    else degradedOrErrorCount += 1;
  }
  const hasObservations = healthyCount + degradedOrErrorCount > 0;

  const activeSessions = stats?.sessions.active ?? 0;
  const activeLocks = stats?.sessions.datastore_locks_active ?? 0;

  const opsTotal = stats?.operations.total ?? 0;
  const opsSucceeded = stats?.operations.succeeded ?? 0;
  const successRate =
    opsTotal > 0 ? `${((opsSucceeded / opsTotal) * 100).toFixed(1)}%` : '—';
  const avgMs = Math.round(stats?.operations.execution_latency.avg_ms ?? 0);
  const p95Ms = Math.round(stats?.operations.execution_latency.p95_ms ?? 0);

  const activeSubs = stats?.subscriptions_active ?? 0;
  const subsList = stats?.subscriptions ?? [];
  const totalEventRate = subsList
    .filter((s) => s.active)
    .reduce((acc, s) => acc + (s.event_rate_eps || 0), 0);
  const totalDrops = subsList.reduce((acc, s) => {
    const subDrops = Object.values(s.events_dropped ?? {}).reduce(
      (sum, count) => sum + count,
      0,
    );
    return acc + subDrops;
  }, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Runtime Telemetry & Inventory KPIs
        </h2>
        <div className="flex items-center gap-2">
          <label
            htmlFor="kpi-poll-select"
            className="text-[11px] text-slate-500 dark:text-slate-400"
          >
            Auto-refresh:
          </label>
          <select
            id="kpi-poll-select"
            value={pollIntervalMs === false ? 'off' : String(pollIntervalMs)}
            onChange={(e) => {
              const val = e.target.value;
              onChangePollInterval(val === 'off' ? false : Number(val));
            }}
            className="px-2 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-mono focus:outline-none"
          >
            <option value="5000">5s</option>
            <option value="15000">15s</option>
            <option value="off">Off</option>
          </select>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh KPIs and Devices"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-cyan-500/40 text-[11px] font-medium transition-colors"
          >
            <RefreshCw
              className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Managed Devices
            </span>
            <span className="p-1.5 rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
              <Server className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div
            data-testid="kpi-device-count"
            className="mt-2 text-2xl font-bold font-mono"
          >
            {totalDevices}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-mono">
            {hasObservations ? (
              <>
                <span className="text-emerald-600 dark:text-emerald-400">
                  {healthyCount} healthy
                </span>
                <span className="text-slate-400">•</span>
                <span
                  className={
                    degradedOrErrorCount > 0
                      ? 'text-amber-500'
                      : 'text-slate-400'
                  }
                >
                  {degradedOrErrorCount} degraded/err
                </span>
              </>
            ) : (
              <span>
                {gnmiCount} gNMI • {netconfCount} NETCONF
              </span>
            )}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Pooled Sessions
            </span>
            <span className="p-1.5 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Lock className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div
            data-testid="kpi-session-count"
            className="mt-2 text-2xl font-bold font-mono"
          >
            {activeSessions}
          </div>
          <div
            data-testid="kpi-lock-summary"
            className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono"
          >
            {activeLocks} datastore lock{activeLocks === 1 ? '' : 's'} active
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              RPC Success Rate
            </span>
            <span className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div
            data-testid="kpi-rpc-rate"
            className="mt-2 text-2xl font-bold font-mono"
          >
            {successRate}
          </div>
          <div
            data-testid="kpi-rpc-latency"
            className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono"
          >
            avg {avgMs}ms • p95 {p95Ms}ms ({opsTotal} ops)
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Active Telemetry
            </span>
            <span className="p-1.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
              <Activity className="w-4 h-4" aria-hidden="true" />
            </span>
          </div>
          <div
            data-testid="kpi-stream-count"
            className="mt-2 text-2xl font-bold font-mono"
          >
            {activeSubs}
          </div>
          <div
            data-testid="kpi-stream-rate"
            className="mt-1 text-xs text-indigo-600 dark:text-indigo-400 font-mono"
          >
            {totalEventRate.toFixed(1)} events/sec • {totalDrops} drops
          </div>
        </div>
      </div>
    </div>
  );
}
