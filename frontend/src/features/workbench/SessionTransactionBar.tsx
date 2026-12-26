import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  Eye,
  Lock,
  Play,
  PowerOff,
  Unlock,
  X,
} from 'lucide-react';
import type {
  DeviceProfileResponseSchema,
  ProtocolLiteral,
  SchemaProfileSummarySchema,
  SessionInfoResponseSchema,
} from '../../api/types';
import type { PipelineProtocolKind } from './presets';

export type SessionQuickAction =
  | 'lock'
  | 'validate'
  | 'commit'
  | 'discard_changes'
  | 'unlock';

export interface SessionTransactionBarProps {
  protocol: ProtocolLiteral;
  onChangeProtocol: (protocol: ProtocolLiteral) => void;
  pipelineProtocol?: PipelineProtocolKind;
  devices: DeviceProfileResponseSchema[];
  selectedTargetId: string;
  onSelectTarget: (deviceId: string) => void;
  gnmiTargetId?: string;
  netconfTargetId?: string;
  onSelectGnmiTarget?: (deviceId: string) => void;
  onSelectNetconfTarget?: (deviceId: string) => void;
  activeSession: SessionInfoResponseSchema | null;
  isBusy: boolean;
  conflictError: string | null;
  onOpenSession: () => Promise<void>;
  onCloseSession: () => Promise<void>;
  onSessionAction: (action: SessionQuickAction) => Promise<void>;
  onClearConflict: () => void;
  schemaProfiles?: SchemaProfileSummarySchema[];
  selectedSchemaProfileId?: string;
  onSelectSchemaProfile?: (profileId: string) => void;
  onInspectSchemaProfile?: () => void;
}

function computeRemainingSeconds(expiresAt: number): number {
  return Math.max(0, Math.round(expiresAt - Date.now() / 1000));
}

export function SessionTransactionBar({
  protocol,
  onChangeProtocol,
  pipelineProtocol,
  devices,
  selectedTargetId,
  onSelectTarget,
  gnmiTargetId = '',
  netconfTargetId = '',
  onSelectGnmiTarget,
  onSelectNetconfTarget,
  activeSession,
  isBusy,
  conflictError,
  onOpenSession,
  onCloseSession,
  onSessionAction,
  onClearConflict,
  schemaProfiles = [],
  selectedSchemaProfileId = '',
  onSelectSchemaProfile,
  onInspectSchemaProfile,
}: SessionTransactionBarProps) {
  const [ttlSeconds, setTtlSeconds] = useState<number>(() =>
    activeSession ? computeRemainingSeconds(activeSession.expires_at) : 0,
  );

  useEffect(() => {
    if (!activeSession) {
      setTtlSeconds(0);
      return;
    }
    setTtlSeconds(computeRemainingSeconds(activeSession.expires_at));
    const timer = setInterval(() => {
      setTtlSeconds(computeRemainingSeconds(activeSession.expires_at));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeSession]);

  const isGnmi = protocol === 'gnmi';
  const isMixed = pipelineProtocol === 'gnmi+netconf';
  const showNetconfSessionControls = !isGnmi || isMixed;
  const gnmiDevices = devices.filter((d) => d.protocol.toLowerCase() === 'gnmi');
  const netconfDevices = devices.filter(
    (d) => d.protocol.toLowerCase() === 'netconf',
  );
  const lockedDatastores = activeSession?.locked_datastores ?? [];
  const hasCandidateLock = lockedDatastores.includes('candidate');

  return (
    <div className="space-y-2.5">
      <div className="p-3.5 rounded-2xl bg-surface dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Workbench Protocol"
            className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl"
          >
            <button
              type="button"
              onClick={() => onChangeProtocol('gnmi')}
              aria-pressed={isGnmi}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                isGnmi
                  ? 'bg-surface dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              gNMI
            </button>
            <button
              type="button"
              onClick={() => onChangeProtocol('netconf')}
              aria-pressed={!isGnmi}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                !isGnmi
                  ? 'bg-surface dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
              }`}
            >
              NETCONF
            </button>
          </div>

          {isMixed ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="mixed-pipeline-badge"
                className="px-2 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30 text-[10px] font-mono font-semibold uppercase"
              >
                GNMI+NETCONF
              </span>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="workbench-gnmi-target-select"
                  className="text-[11px] font-medium text-cyan-700 dark:text-cyan-300"
                >
                  gNMI Target:
                </label>
                <select
                  id="workbench-gnmi-target-select"
                  aria-label="gNMI Target"
                  value={gnmiTargetId}
                  onChange={(e) => onSelectGnmiTarget?.(e.target.value)}
                  disabled={gnmiDevices.length === 0}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-cyan-500/30 text-xs font-mono font-medium focus:outline-none disabled:opacity-60"
                >
                  {gnmiDevices.length === 0 ? (
                    <option value="">No gNMI devices</option>
                  ) : (
                    gnmiDevices.map((d) => (
                      <option key={d.device_id} value={d.device_id}>
                        {d.device_id}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="workbench-netconf-target-select"
                  className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300"
                >
                  NETCONF Target:
                </label>
                <select
                  id="workbench-netconf-target-select"
                  aria-label="NETCONF Target"
                  value={netconfTargetId}
                  onChange={(e) => onSelectNetconfTarget?.(e.target.value)}
                  disabled={netconfDevices.length === 0}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-indigo-500/30 text-xs font-mono font-medium focus:outline-none disabled:opacity-60"
                >
                  {netconfDevices.length === 0 ? (
                    <option value="">No NETCONF devices</option>
                  ) : (
                    netconfDevices.map((d) => (
                      <option key={d.device_id} value={d.device_id}>
                        {d.device_id}
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="workbench-target-select" className="sr-only">
                Workbench Target Device
              </label>
              <select
                id="workbench-target-select"
                value={selectedTargetId}
                onChange={(e) => onSelectTarget(e.target.value)}
                disabled={devices.length === 0}
                className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono font-medium focus:outline-none disabled:opacity-60"
              >
                {devices.length === 0 ? (
                  <option value="">No registered devices</option>
                ) : (
                  devices.map((d) => (
                    <option key={d.device_id} value={d.device_id}>
                      {d.device_id} ({d.protocol.toUpperCase()})
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {showNetconfSessionControls && activeSession ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                data-testid="session-status-badge"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-mono border ${
                  hasCandidateLock
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                }`}
              >
                {hasCandidateLock ? (
                  <Lock className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Unlock className="w-3 h-3" aria-hidden="true" />
                )}
                <span>
                  {hasCandidateLock
                    ? `LOCKED: ${lockedDatastores.join(',')}`
                    : `Session ${activeSession.session_id.slice(0, 8)}`}
                </span>
                <span className="opacity-80">• {ttlSeconds}s TTL</span>
              </span>
              {activeSession.has_uncommitted_changes && (
                <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-mono border border-amber-500/30">
                  uncommitted
                </span>
              )}
            </div>
          ) : showNetconfSessionControls ? (
            <span
              data-testid="session-status-badge"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
            >
              SSH Session: none open
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-2.5 py-1">
              <Database className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              <label htmlFor="workbench-yang-profile-select" className="sr-only">
                Selected YANG Profile
              </label>
              <select
                id="workbench-yang-profile-select"
                aria-label="Selected YANG Profile"
                value={selectedSchemaProfileId}
                onChange={(e) => onSelectSchemaProfile?.(e.target.value)}
                disabled={schemaProfiles.length === 0}
                className="bg-transparent text-xs font-mono font-medium max-w-[200px] focus:outline-none disabled:opacity-60"
              >
                {schemaProfiles.length === 0 ? (
                  <option value="">No YANG profiles</option>
                ) : (
                  <>
                    <option value="">Auto / None</option>
                    {schemaProfiles.map((prof) => (
                      <option
                        key={prof.profile_id}
                        value={prof.profile_id}
                        className="bg-surface dark:bg-slate-900"
                      >
                        {prof.display_name || prof.profile_id} ({prof.module_count} mod)
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>

            <button
              type="button"
              onClick={onInspectSchemaProfile}
              disabled={!selectedSchemaProfileId}
              aria-label="Inspect YANG Profile"
              title={
                selectedSchemaProfileId
                  ? `Inspect ${selectedSchemaProfileId}`
                  : 'Select a YANG profile to inspect'
              }
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-cyan-500/15 hover:text-cyan-600 dark:hover:text-cyan-400 disabled:opacity-50 border border-slate-200 dark:border-slate-700 text-xs font-semibold transition-colors"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Inspect YANG Profile</span>
            </button>
          </div>

          {showNetconfSessionControls && (
            <div className="flex flex-wrap items-center gap-1.5">
              {!activeSession ? (
                <button
                  type="button"
                  disabled={
                    isBusy || (isMixed ? !netconfTargetId : !selectedTargetId)
                  }
                  onClick={() => void onOpenSession()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                >
                  <Play className="w-3 h-3" aria-hidden="true" />
                  <span>Open Session</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onSessionAction('lock')}
                    className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold transition-colors"
                  >
                    Lock Candidate
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onSessionAction('validate')}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-xs font-medium border border-slate-200 dark:border-slate-700"
                  >
                    Validate
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onSessionAction('commit')}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                  >
                    Commit
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onSessionAction('discard_changes')}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-60 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-xs font-semibold transition-colors"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onSessionAction('unlock')}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-xs font-medium border border-slate-200 dark:border-slate-700"
                  >
                    Unlock
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onCloseSession()}
                    aria-label="Close Session"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300 disabled:opacity-60 text-xs font-medium border border-slate-200 dark:border-slate-700 transition-colors"
                  >
                    <PowerOff className="w-3 h-3" aria-hidden="true" />
                    <span>Close Session</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {conflictError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-medium truncate">
              Session Lock / Concurrency Conflict (409): {conflictError}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearConflict}
            aria-label="Dismiss conflict warning"
            className="p-1 rounded hover:bg-amber-500/20 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
