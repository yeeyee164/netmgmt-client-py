import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { statsKeys } from './stats';
import type { ExecutionRequestSchema, ExecutionResultSchema } from './types';

export function useExecuteOperation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: ExecutionRequestSchema) =>
      apiRequest<ExecutionResultSchema>('/api/v1/operations/execute', {
        method: 'POST',
        json: payload,
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}
