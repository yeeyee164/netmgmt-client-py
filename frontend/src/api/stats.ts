import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, buildWebSocketUrl } from './client';
import type {
  ProtocolLiteral,
  StatsResetResponseSchema,
  StatsSnapshotResponseSchema,
  SubscriptionStatsResponseSchema,
} from './types';

export interface StatsFilters {
  protocol?: ProtocolLiteral;
  target?: string;
  scope?: 'tenant' | 'global';
}

export const statsKeys = {
  all: ['stats'] as const,
  snapshot: (filters?: StatsFilters) =>
    [...statsKeys.all, 'snapshot', filters ?? {}] as const,
  subscription: (subscriptionId: string) =>
    [...statsKeys.all, 'subscription', subscriptionId] as const,
};

export function useStatsSnapshot(
  filters?: StatsFilters,
  options?: { refetchInterval?: number | false; enabled?: boolean },
) {
  return useQuery({
    queryKey: statsKeys.snapshot(filters),
    queryFn: () =>
      apiRequest<StatsSnapshotResponseSchema>('/api/v1/stats', {
        params: {
          protocol: filters?.protocol,
          target: filters?.target,
          scope: filters?.scope,
        },
      }),
    refetchInterval: options?.refetchInterval,
    enabled: options?.enabled ?? true,
  });
}

export function useSubscriptionStats(subscriptionId: string | null | undefined) {
  return useQuery({
    queryKey: statsKeys.subscription(subscriptionId ?? ''),
    queryFn: () =>
      apiRequest<SubscriptionStatsResponseSchema>(
        `/api/v1/stats/subscriptions/${encodeURIComponent(subscriptionId ?? '')}`,
      ),
    enabled: Boolean(subscriptionId),
  });
}

export function useResetStats() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiRequest<StatsResetResponseSchema>('/api/v1/stats/reset', {
        method: 'POST',
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export type StatsStreamStatus =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'closed'
  | 'error';

export interface UseStatsStreamOptions extends StatsFilters {
  enabled?: boolean;
  intervalMs?: number;
}

export function useStatsStream(options: UseStatsStreamOptions = {}) {
  const { enabled = true, intervalMs = 1000, protocol, target, scope } = options;
  const [snapshot, setSnapshot] = useState<StatsSnapshotResponseSchema | null>(null);
  const [status, setStatus] = useState<StatsStreamStatus>('idle');
  const [lastError, setLastError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setStatus('idle');
      return;
    }

    const url = buildWebSocketUrl('/api/v1/stats/ws', {
      interval_ms: intervalMs,
      protocol,
      target,
      scope,
    });

    setStatus('connecting');
    setLastError(null);
    const ws = new WebSocket(url);

    ws.onopen = () => {
      setStatus('open');
    };

    ws.onmessage = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as StatsSnapshotResponseSchema;
        setSnapshot(parsed);
      } catch {
        // Ignore malformed non-JSON frame
      }
    };

    ws.onerror = () => {
      setLastError('Stats WebSocket connection error');
      setStatus('error');
    };

    ws.onclose = () => {
      setStatus((prev) => (prev === 'error' ? 'error' : 'closed'));
    };

    return () => {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close(1000);
    };
  }, [enabled, intervalMs, protocol, target, scope]);

  return { snapshot, status, lastError };
}
