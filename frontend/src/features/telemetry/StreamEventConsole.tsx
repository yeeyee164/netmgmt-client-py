import React, { useMemo, useState } from 'react';
import { Pause, Play, Search, Terminal, Trash2 } from 'lucide-react';
import type { StreamEventSchema } from '../../api/types';
import type { StreamConnectionStatus } from '../../api/subscriptions';

export interface StreamEventConsoleProps {
  subscriptionName: string | null;
  status: StreamConnectionStatus;
  events: StreamEventSchema[];
  totalReceived: number;
  bufferedWhilePaused: number;
  paused: boolean;
  lastError: string | null;
  onTogglePause: () => void;
  onClear: () => void;
}

function getStatusBadge(status: StreamConnectionStatus): { label: string; className: string } {
  switch (status) {
    case 'open':
      return {
        label: 'Live WS',
        className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
      };
    case 'connecting':
      return {
        label: 'Connecting',
        className: 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400',
      };
    case 'error':
      return {
        label: 'WS Error',
        className: 'border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-400',
      };
    case 'closed':
      return {
        label: 'Closed',
        className: 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
      };
    default:
      return {
        label: 'Idle',
        className: 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400',
      };
  }
}

function formatTimestamp(tsSeconds: number): string {
  const millis = tsSeconds > 1e12 ? tsSeconds : tsSeconds * 1000;
  try {
    return new Date(millis).toISOString().replace('T', ' ').slice(11, 23);
  } catch {
    return String(tsSeconds);
  }
}

function serializePayload(data: unknown): string {
  if (typeof data === 'string') {
    return data;
  }
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

export const StreamEventConsole: React.FC<StreamEventConsoleProps> = ({
  subscriptionName,
  status,
  events,
  totalReceived,
  bufferedWhilePaused,
  paused,
  lastError,
  onTogglePause,
  onClear,
}) => {
  const [filterText, setFilterText] = useState('');

  const filteredEvents = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    if (!query) {
      return events;
    }
    return events.filter((event) => {
      const payload = serializePayload(event.data).toLowerCase();
      const target = (event.target ?? '').toLowerCase();
      const subName = (event.subscription_name ?? '').toLowerCase();
      const errText = (event.error ?? '').toLowerCase();
      return (
        payload.includes(query) ||
        target.includes(query) ||
        subName.includes(query) ||
        errText.includes(query)
      );
    });
  }, [events, filterText]);

  const badge = getStatusBadge(status);

  return (
    <section
      aria-label="Live Stream Console"
      className="flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-surface dark:bg-slate-900 shadow-sm overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Terminal
            className="h-4 w-4 text-cyan-600 dark:text-cyan-400"
            aria-hidden="true"
          />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Event Stream Console
          </h2>
          {subscriptionName ? (
            <span className="rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
              {subscriptionName}
            </span>
          ) : null}
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badge.className}`}
          >
            {badge.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Showing {filteredEvents.length} / {events.length} buffered ({totalReceived} total · max 500)
          </span>

          {bufferedWhilePaused > 0 ? (
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
              +{bufferedWhilePaused} buffered
            </span>
          ) : null}

          <button
            type="button"
            onClick={onTogglePause}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            {paused ? (
              <>
                <Play className="h-3.5 w-3.5 text-emerald-500" aria-hidden="true" />
                <span>Resume</span>
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                <span>Pause</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClear}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear</span>
          </button>
        </div>
      </div>

      <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Filter stream events"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter stream payloads, paths, targets, or errors..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none"
          />
        </div>
      </div>

      {lastError ? (
        <div
          role="alert"
          className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
        >
          {lastError}
        </div>
      ) : null}

      <div className="term-surface max-h-96 overflow-y-auto bg-term p-3 font-mono text-xs text-term-text">
        {filteredEvents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-term-hover/60 px-4 py-10 text-center font-sans text-xs text-slate-400">
            {subscriptionName
              ? filterText.trim()
                ? 'No buffered events match the current filter.'
                : 'Waiting for incoming WebSocket telemetry notifications...'
              : 'Select an active subscription above to attach a live WebSocket stream viewer.'}
          </div>
        ) : (
          <div className="space-y-1.5">
            {filteredEvents.map((event, index) => {
              const rowKey = `${event.sequence ?? 'noseq'}-${event.timestamp}-${index}`;
              const payloadStr = serializePayload(event.data);

              return (
                <div
                  key={rowKey}
                  className="rounded-lg border border-slate-800 bg-term-hover/70 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="text-slate-300">
                      {formatTimestamp(event.timestamp)}
                    </span>
                    {event.sequence !== null ? (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                        seq #{event.sequence}
                      </span>
                    ) : null}
                    <span className="uppercase">{event.protocol}</span>
                    <span>{event.target}</span>
                    {event.is_sync_marker ? (
                      <span className="rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
                        SYNC
                      </span>
                    ) : null}
                    {event.error ? (
                      <span className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-400">
                        ERROR: {event.error}
                      </span>
                    ) : null}
                  </div>
                  <pre className="mt-1 whitespace-pre-wrap break-all text-[11px] text-term-text">
                    {payloadStr}
                  </pre>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
