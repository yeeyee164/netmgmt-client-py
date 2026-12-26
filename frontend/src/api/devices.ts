import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from './client';
import { statsKeys } from './stats';
import type {
  DeviceImportRequestSchema,
  DeviceImportResponseSchema,
  DeviceProfileResponseSchema,
  DeviceRegisterRequestSchema,
} from './types';

export const deviceKeys = {
  all: ['devices'] as const,
  list: () => [...deviceKeys.all, 'list'] as const,
  detail: (deviceId: string) => [...deviceKeys.all, 'detail', deviceId] as const,
};

export function useDevices() {
  return useQuery({
    queryKey: deviceKeys.list(),
    queryFn: () => apiRequest<DeviceProfileResponseSchema[]>('/api/v1/devices'),
  });
}

export function useDevice(deviceId: string | null | undefined) {
  return useQuery({
    queryKey: deviceKeys.detail(deviceId ?? ''),
    queryFn: () =>
      apiRequest<DeviceProfileResponseSchema>(
        `/api/v1/devices/${encodeURIComponent(deviceId ?? '')}`,
      ),
    enabled: Boolean(deviceId),
  });
}

export function useRegisterDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: DeviceRegisterRequestSchema) =>
      apiRequest<DeviceProfileResponseSchema>('/api/v1/devices', {
        method: 'POST',
        json: payload,
      }),
    onSuccess: (device) => {
      queryClient.setQueryData(deviceKeys.detail(device.device_id), device);
      void queryClient.invalidateQueries({ queryKey: deviceKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function useDeleteDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (deviceId: string) =>
      apiRequest<void>(`/api/v1/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      }),
    onSuccess: (_data, deviceId) => {
      queryClient.removeQueries({ queryKey: deviceKeys.detail(deviceId) });
      void queryClient.invalidateQueries({ queryKey: deviceKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}

export function useImportDevices() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: DeviceImportRequestSchema) =>
      apiRequest<DeviceImportResponseSchema>('/api/v1/devices/import', {
        method: 'POST',
        json: payload,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: deviceKeys.all });
      void queryClient.invalidateQueries({ queryKey: statsKeys.all });
    },
  });
}
