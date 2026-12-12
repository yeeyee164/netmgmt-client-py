import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { statsKeys } from './stats';
import type {
  ExecutionResultSchema,
  SessionCreateRequestSchema,
  SessionExecutionRequestSchema,
  SessionInfoResponseSchema,
} from './types';

export const sessionKeys = {
  all: ['sessions'] as const,
  list: () => [...sessionKeys.all, 'list'] as const,
  detail: (sessionId: string) => [...sessionKeys.all, 'detail', sessionId] as const,
};

export function useSessions() {
  return useQuery({
    queryKey: sessionKeys.list(),
    queryFn: () => apiRequest<SessionInfoResponseSchema[]>('/api/v1/sessions'),
  });
}

export function useSession(sessionId: string | null | undefined) {
  return useQuery({
    queryKey: sessionKeys.detail(sessionId ?? ''),
    queryFn: () =>
      apiRequest<SessionInfoResponseSchema>(
        `/api/v1/sessions/${encodeURIComponent(sessionId ?? '')}`,
      ),
    enabled: Boolean(sessionId),
  });
}

export function useCreateSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      deviceId,
      payload,
    }: {
      deviceId: string;
      payload?: SessionCreateRequestSchema;
    }) =>
      apiRequest<SessionInfoResponseSchema>(
        `/api/v1/devices/${encodeURIComponent(deviceId)}/sessions`,
        {
          method: 'POST',
          json: payload ?? {},
        },
      ),
    onSuccess: (session) => {
      queryClient.setQueryData(sessionKeys.detail(session.session_id), session);
      void queryClient.invalidateQueries({ queryKey: sessionKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function useCloseSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      apiRequest<void>(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      }),
    onSuccess: (_data, sessionId) => {
      queryClient.removeQueries({ queryKey: sessionKeys.detail(sessionId) });
      void queryClient.invalidateQueries({ queryKey: sessionKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function useExecuteSessionOperations() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      sessionId,
      payload,
    }: {
      sessionId: string;
      payload: SessionExecutionRequestSchema;
    }) =>
      apiRequest<ExecutionResultSchema>(
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/operations`,
        {
          method: 'POST',
          json: payload,
        },
      ),
    onSettled: (_data, _error, vars) => {
      void queryClient.invalidateQueries({
        queryKey: sessionKeys.detail(vars.sessionId),
      });
      void queryClient.invalidateQueries({ queryKey: sessionKeys.list() });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}
