import { useState } from 'react';
import { Database, Trash2 } from 'lucide-react';
import type { DeviceProfileResponseSchema } from '../../api/types';
import { formatSecuritySummary, type DeviceObservation } from './sessionStore';

export interface DeviceCardProps {
  device: DeviceProfileResponseSchema;
  observation?: DeviceObservation;
  isTestingCaps: boolean;
  isDeleting: boolean;
  onTestCaps: (device: DeviceProfileResponseSchema) => void;
  onOpenWorkbench: (device: DeviceProfileResponseSchema) => void;
  onGatherYang?: (device: DeviceProfileResponseSchema) => void;
  onDelete: (deviceId: string) => void;
}

export function DeviceCard({
  device,
  observation,
  isTestingCaps,
  isDeleting,
  onTestCaps,
  onOpenWorkbench,
  onGatherYang,
  onDelete,
}: DeviceCardProps) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const isGnmi = device.protocol.toLowerCase() === 'gnmi';
  const protoBadgeClass = isGnmi
    ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30'
    : 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30';

  const statusDotClass = !observation
    ? 'bg-slate-400'
    : observation.status === 'healthy'
      ? 'bg-emerald-500'
      : observation.status === 'degraded'
        ? 'bg-amber-500'
        : 'bg-rose-500';

  const statusLabel = !observation
    ? 'Not probed yet'
    : observation.status === 'healthy'
      ? 'Reachable'
      : observation.status === 'degraded'
        ? 'High latency'
        : 'Probe failed';

  const securityLabel = formatSecuritySummary(device);
  const rttDisplay = observation
    ? `${Math.round(observation.latencyMs)} ms`
    : 'Untested';

  return (
    <article
      aria-label={`Device ${device.device_id}`}
      className="p-4 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 transition-colors shadow-sm flex flex-col justify-between gap-3"
    >
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                title={statusLabel}
                aria-label={statusLabel}
                className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`}
              />
              <h3 className="text-xs font-bold font-mono truncate">
                {device.device_id}
              </h3>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono">
              {device.username ? `user: ${device.username}` : 'anonymous endpoint'}
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-semibold border shrink-0 uppercase ${protoBadgeClass}`}
          >
            {device.protocol}
          </span>
        </div>

        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-1 text-[11px] font-mono">
          <div className="flex justify-between gap-2">
            <span className="text-slate-400 shrink-0">Target</span>
            <span className="truncate">{device.target}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400 shrink-0">Security</span>
            <span className="text-emerald-600 dark:text-emerald-400 truncate">
              {securityLabel}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-400 shrink-0">RTT</span>
            <span
              className={
                observation?.status === 'error'
                  ? 'text-rose-500'
                  : observation?.status === 'degraded'
                    ? 'text-amber-500'
                    : ''
              }
            >
              {rttDisplay}
            </span>
          </div>
        </div>
      </div>

      <div className="space-y-2 pt-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isTestingCaps}
            onClick={() => onTestCaps(device)}
            className="flex-1 py-1.5 px-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-[11px] font-semibold transition-colors"
          >
            {isTestingCaps ? 'Testing...' : 'Test Caps'}
          </button>
          <button
            type="button"
            onClick={() => onOpenWorkbench(device)}
            className="flex-1 py-1.5 px-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold transition-colors"
          >
            Workbench
          </button>
          {!isGnmi && onGatherYang && (
            <button
              type="button"
              onClick={() => onGatherYang(device)}
              title="Discover supported YANG models (<hello>) and gather via <get-schema>"
              className="inline-flex items-center gap-1 py-1.5 px-2 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30 text-[11px] font-semibold transition-colors whitespace-nowrap"
            >
              <Database className="w-3 h-3" aria-hidden="true" />
              <span>Gather YANG</span>
            </button>
          )}
          {!confirmingDelete && (
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setConfirmingDelete(true)}
              aria-label={`Remove ${device.device_id}`}
              title="Unregister device"
              className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-500 text-slate-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {confirmingDelete && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-[11px]">
            <span className="font-medium text-rose-700 dark:text-rose-300">
              Unregister?
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="px-2 py-0.5 rounded-md bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setConfirmingDelete(false);
                  onDelete(device.device_id);
                }}
                className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-semibold"
              >
                Confirm
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
