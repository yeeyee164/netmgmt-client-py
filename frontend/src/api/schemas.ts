import { useMutation, useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';
import type {
  SchemaModuleSchema,
  SchemaProfileSummarySchema,
  SchemaStatisticsResponseSchema,
  SchemaTreeResponseSchema,
  SchemaValidateRequestSchema,
  SchemaValidateResponseSchema,
} from './types';

export const schemaKeys = {
  all: ['schemas'] as const,
  modules: () => [...schemaKeys.all, 'modules'] as const,
  statistics: () => [...schemaKeys.all, 'statistics'] as const,
  profiles: () => [...schemaKeys.all, 'profiles'] as const,
  profileModules: (profileId: string) =>
    [...schemaKeys.all, 'profile-modules', profileId] as const,
  tree: (profileId: string, module?: string, maxDepth?: number) =>
    [...schemaKeys.all, 'tree', profileId, module ?? '', maxDepth ?? ''] as const,
};

export function useSchemaModules() {
  return useQuery({
    queryKey: schemaKeys.modules(),
    queryFn: () => apiRequest<SchemaModuleSchema[]>('/api/v1/schemas/modules'),
  });
}

export function useSchemaStatistics() {
  return useQuery({
    queryKey: schemaKeys.statistics(),
    queryFn: () =>
      apiRequest<SchemaStatisticsResponseSchema>('/api/v1/schemas/statistics'),
  });
}

export function useSchemaProfiles() {
  return useQuery({
    queryKey: schemaKeys.profiles(),
    queryFn: () =>
      apiRequest<SchemaProfileSummarySchema[]>('/api/v1/schemas/profiles'),
  });
}

export function useProfileModules(profileId: string | null | undefined) {
  return useQuery({
    queryKey: schemaKeys.profileModules(profileId ?? ''),
    queryFn: () =>
      apiRequest<SchemaModuleSchema[]>(
        `/api/v1/schemas/profiles/${encodeURIComponent(profileId ?? '')}/modules`,
      ),
    enabled: Boolean(profileId),
  });
}

export function useSchemaTree(
  profileId: string | null | undefined,
  options?: { module?: string; maxDepth?: number; enabled?: boolean },
) {
  const mod = options?.module;
  const maxDepth = options?.maxDepth;
  return useQuery({
    queryKey: schemaKeys.tree(profileId ?? '', mod, maxDepth),
    queryFn: () =>
      apiRequest<SchemaTreeResponseSchema>(
        `/api/v1/schemas/profiles/${encodeURIComponent(profileId ?? '')}/tree`,
        {
          params: {
            module: mod,
            max_depth: maxDepth,
          },
        },
      ),
    enabled: Boolean(profileId) && (options?.enabled ?? true),
  });
}

export function useValidateSchema() {
  return useMutation({
    mutationFn: (payload: SchemaValidateRequestSchema) =>
      apiRequest<SchemaValidateResponseSchema>('/api/v1/schemas/validate', {
        method: 'POST',
        json: payload,
      }),
  });
}
