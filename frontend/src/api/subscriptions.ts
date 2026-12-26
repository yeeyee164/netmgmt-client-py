import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, buildWebSocketUrl } from './client';
import { statsKeys } from './stats';
import type {
  StreamEventSchema,
  SubscriptionCommandResponseSchema,
  SubscriptionCreateRequestSchema,
  SubscriptionCreateResponseSchema,
  SubscriptionInfoResponseSchema,
} from './types';

export const subscriptionKeys = {
  all: ['subscriptions'] as const,
  list: () => [...subscriptionKeys.all, 'list'] as const,
  detail: (subscriptionId: string) =>
    [...subscriptionKeys.all, 'detail', subscriptionId] as const,
};

export function useSubscriptions() {
  return useQuery({
    queryKey: subscriptionKeys.list(),
    queryFn: () =>
      apiRequest<SubscriptionInfoResponseSchema[]>('/api/v1/subscriptions'),
  });
}

export function useSubscription(subscriptionId: string | null | undefined) {
  return useQuery({
    queryKey: subscriptionKeys.detail(subscriptionId ?? ''),
    queryFn: () =>
      apiRequest<SubscriptionInfoResponseSchema>(
        `/api/v1/subscriptions/${encodeURIComponent(subscriptionId ?? '')}`,
      ),
    enabled: Boolean(subscriptionId),
  });
}

export function useCreateSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: SubscriptionCreateRequestSchema) =>
      apiRequest<SubscriptionCreateResponseSchema>('/api/v1/subscriptions', {
        method: 'POST',
        json: payload,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function usePollSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (subscriptionId: string) =>
      apiRequest<SubscriptionCommandResponseSchema>(
        `/api/v1/subscriptions/${encodeURIComponent(subscriptionId)}/poll`,
        {
          method: 'POST',
        },
      ),
    onSuccess: (_data, subscriptionId) => {
      void queryClient.invalidateQueries({
        queryKey: subscriptionKeys.detail(subscriptionId),
      });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function useStopSubscription() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (subscriptionId: string) =>
      apiRequest<void>(
        `/api/v1/subscriptions/${encodeURIComponent(subscriptionId)}`,
        {
          method: 'DELETE',
        },
      ),
    onSuccess: (_data, subscriptionId) => {
      queryClient.removeQueries({
        queryKey: subscriptionKeys.detail(subscriptionId),
      });
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export type StreamConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'closed'
  | 'error';

export interface UseSubscriptionStreamOptions {
  enabled?: boolean;
  maxEvents?: number;
  flushIntervalMs?: number;
  paused?: boolean;
  onEvent?: (event: StreamEventSchema) => void;
}

export interface UseSubscriptionStreamResult {
  status: StreamConnectionStatus;
  events: StreamEventSchema[];
  totalReceived: number;
  bufferedWhilePaused: number;
  lastError: string | null;
  clear: () => void;
}

export function useSubscriptionStream(
  subscriptionId: string | null | undefined,
  options: UseSubscriptionStreamOptions = {},
): UseSubscriptionStreamResult {
  const {
    enabled = true,
    maxEvents = 500,
    flushIntervalMs = 150,
    paused = false,
    onEvent,
  } = options;

  const [status, setStatus] = useState<StreamConnectionStatus>('idle');
  const [events, setEvents] = useState<StreamEventSchema[]>([]);
  const [totalReceived, setTotalReceived] = useState(0);
  const [bufferedWhilePaused, setBufferedWhilePaused] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);

  const ringRef = useRef<StreamEventSchema[]>([]);
  const totalRef = useRef(0);
  const pausedRef = useRef(paused);
  const pausedCountRef = useRef(0);
  const dirtyRef = useRef(false);
  const onEventRef = useRef(onEvent);

  pausedRef.current = paused;
  onEventRef.current = onEvent;

  const clear = useCallback(() => {
    ringRef.current = [];
    pausedCountRef.current = 0;
    dirtyRef.current = false;
    setEvents([]);
    setBufferedWhilePaused(0);
  }, []);

  // Flush buffered ring when unpausing
  useEffect(() => {
    if (!paused && dirtyRef.current) {
      dirtyRef.current = false;
      pausedCountRef.current = 0;
      setEvents([...ringRef.current]);
      setTotalReceived(totalRef.current);
      setBufferedWhilePaused(0);
    }
  }, [paused]);

  useEffect(() => {
    if (!enabled || !subscriptionId) {
      setStatus('idle');
      return;
    }

    ringRef.current = [];
    totalRef.current = 0;
    pausedCountRef.current = 0;
    dirtyRef.current = false;
    setEvents([]);
    setTotalReceived(0);
    setBufferedWhilePaused(0);
    setLastError(null);

    const url = buildWebSocketUrl(
      `/api/v1/subscriptions/${encodeURIComponent(subscriptionId)}/ws`,
    );

    setStatus('connecting');
    const ws = new WebSocket(url);

    ws.onopen = () => {
      setStatus('open');
    };

    ws.onmessage = (msg: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(msg.data) as StreamEventSchema;
        const nextRing = ringRef.current;
        nextRing.push(parsed);
        if (nextRing.length > maxEvents) {
          nextRing.splice(0, nextRing.length - maxEvents);
        }
        totalRef.current += 1;
        dirtyRef.current = true;
        if (pausedRef.current) {
          pausedCountRef.current += 1;
        }
        onEventRef.current?.(parsed);
      } catch {
        // Ignore non-JSON control messages
      }
    };

    ws.onerror = () => {
      setLastError('Subscription WebSocket connection error');
      setStatus('error');
    };

    ws.onclose = () => {
      if (dirtyRef.current && !pausedRef.current) {
        dirtyRef.current = false;
        setEvents([...ringRef.current]);
        setTotalReceived(totalRef.current);
      }
      setStatus((prev) => (prev === 'error' ? 'error' : 'closed'));
    };

    const interval = setInterval(() => {
      if (!dirtyRef.current) return;
      if (pausedRef.current) {
        setTotalReceived(totalRef.current);
        setBufferedWhilePaused(pausedCountRef.current);
        return;
      }
      dirtyRef.current = false;
      pausedCountRef.current = 0;
      setEvents([...ringRef.current]);
      setTotalReceived(totalRef.current);
      setBufferedWhilePaused(0);
    }, Math.max(50, flushIntervalMs));

    return () => {
      clearInterval(interval);
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      // Consumer detach only: never issue DELETE /api/v1/subscriptions/{id} on unmount.
      ws.close(1000);
    };
  }, [enabled, subscriptionId, maxEvents, flushIntervalMs]);

  return {
    status,
    events,
    totalReceived,
    bufferedWhilePaused,
    lastError,
    clear,
  };
}
