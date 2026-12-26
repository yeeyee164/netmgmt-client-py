import React from 'react';
import { Activity, AlertCircle, Radio, RefreshCw, Square } from 'lucide-react';
import type { SubscriptionInfoResponseSchema } from '../../api/types';

export interface SubscriptionListProps {
  subscriptions: SubscriptionInfoResponseSchema[];
  selectedSubscriptionId: string | null;
  onSelectSubscription: (subscriptionId: string) => void;
  onTriggerPoll: (subscriptionId: string) => void;
  onStopSubscription: (subscriptionId: string) => void;
  isLoading?: boolean;
  isPollingId?: string | null;
  isStoppingId?: string | null;
  errorMessage?: string | null;
}

function getStateBadgeClass(state: string, isAlive: boolean): string {
  const normalized = state.toLowerCase();
  if (normalized === 'error' || normalized === 'failed') {
    return 'border-rose-500/40 bg-rose-500/15 text-rose-600 dark:text-rose-400';
  }
  if (
    isAlive ||
    normalized === 'active' ||
    normalized === 'streaming' ||
    normalized === 'running'
  ) {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400';
  }
  if (normalized === 'stopped' || normalized === 'closed') {
    return 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400';
  }
  return 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400';
}

export const SubscriptionList: React.FC<SubscriptionListProps> = ({
  subscriptions,
  selectedSubscriptionId,
  onSelectSubscription,
  onTriggerPoll,
  onStopSubscription,
  isLoading = false,
  isPollingId = null,
  isStoppingId = null,
  errorMessage = null,
}) => {
  return (
    <section
      aria-label="Active Subscriptions Registry"
      className="flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-surface dark:bg-slate-900 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Radio
            className="h-4 w-4 text-cyan-600 dark:text-cyan-400"
            aria-hidden="true"
          />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Active Subscriptions
          </h2>
        </div>
        <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
          {subscriptions.length} total
        </span>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <div className="p-3">
        {isLoading && subscriptions.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading telemetry subscriptions...
          </div>
        ) : subscriptions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-4 py-8 text-center">
            <Activity
              className="mx-auto mb-2 h-6 w-6 text-slate-400"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              No subscriptions registered
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Create a subscription on the left or pick a leaf path from the YANG Explorer.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {subscriptions.map((sub) => {
              const isSelected = sub.subscription_id === selectedSubscriptionId;
              const isPolling = isPollingId === sub.subscription_id;
              const isStopping = isStoppingId === sub.subscription_id;

              return (
                <div
                  key={sub.subscription_id}
                  className={`rounded-xl border p-3 transition-colors ${
                    isSelected
                      ? 'border-cyan-500 bg-cyan-500/10'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectSubscription(sub.subscription_id)}
                      aria-pressed={isSelected}
                      className="min-w-0 flex-1 text-left focus:outline-none"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {sub.subscription_name || sub.subscription_id}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${getStateBadgeClass(
                            sub.state,
                            sub.is_alive
                          )}`}
                        >
                          {sub.state}
                        </span>
                        <span className="rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:text-slate-300">
                          {sub.protocol}
                        </span>
                        {sub.is_poll_mode ? (
                          <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-600 dark:text-cyan-400">
                            POLL
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{sub.target}</span>
                        <span>ID: {sub.subscription_id}</span>
                        {sub.dropped_count > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            Dropped: {sub.dropped_count}
                          </span>
                        ) : null}
                      </div>

                      {sub.error ? (
                        <p className="mt-1.5 text-[11px] text-rose-600 dark:text-rose-400">
                          {sub.error}
                        </p>
                      ) : null}
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {sub.is_poll_mode ? (
                        <button
                          type="button"
                          onClick={() => onTriggerPoll(sub.subscription_id)}
                          disabled={!sub.is_alive || isPolling || isStopping}
                          aria-label={`Trigger Poll for ${sub.subscription_name || sub.subscription_id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-surface dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isPolling ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{isPolling ? 'Polling...' : 'Trigger Poll'}</span>
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onStopSubscription(sub.subscription_id)}
                        disabled={isStopping}
                        aria-label={`Stop Stream ${sub.subscription_name || sub.subscription_id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                        <span>{isStopping ? 'Stopping...' : 'Stop Stream'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
