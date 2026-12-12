import { useCallback, useSyncExternalStore } from 'react';
import type {
  DeviceProfileResponseSchema,
  OperationStepSchema,
  ProtocolLiteral,
} from '../../api/types';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  deviceId: string;
  target: string;
  protocol: ProtocolLiteral;
  summary: string;
  status: 'OK' | 'ERROR' | 'YANG_ERR';
  latencyMs: number;
  errorMessage?: string | null;
  steps: OperationStepSchema[];
}

export interface DeviceObservation {
  status: 'healthy' | 'degraded' | 'error';
  latencyMs: number;
  checkedAt: number;
  modelsCount?: number;
}

const AUDIT_LOG_STORAGE_KEY = 'netmgmt_workbench_audit_log';
const OBSERVATIONS_STORAGE_KEY = 'netmgmt_workbench_device_observations';
const MAX_AUDIT_ENTRIES = 50;

let auditEntriesCache: AuditLogEntry[] = readSessionJson<AuditLogEntry[]>(
  AUDIT_LOG_STORAGE_KEY,
  [],
);
let observationsCache: Record<string, DeviceObservation> = readSessionJson<
  Record<string, DeviceObservation>
>(OBSERVATIONS_STORAGE_KEY, {});

const auditListeners = new Set<() => void>();
const observationListeners = new Set<() => void>();

function readSessionJson<T>(key: string, fallback: T): T {
  if (typeof sessionStorage === 'undefined') return fallback;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeSessionJson(key: string, value: unknown): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function notifyAuditListeners(): void {
  for (const listener of auditListeners) {
    listener();
  }
}

function notifyObservationListeners(): void {
  for (const listener of observationListeners) {
    listener();
  }
}

export function getAuditLogEntries(): AuditLogEntry[] {
  return auditEntriesCache;
}

export function appendAuditLogEntry(entry: AuditLogEntry): void {
  auditEntriesCache = [entry, ...auditEntriesCache].slice(0, MAX_AUDIT_ENTRIES);
  writeSessionJson(AUDIT_LOG_STORAGE_KEY, auditEntriesCache);
  notifyAuditListeners();
}

export function clearAuditLogEntries(): void {
  auditEntriesCache = [];
  writeSessionJson(AUDIT_LOG_STORAGE_KEY, auditEntriesCache);
  notifyAuditListeners();
}

export function resetSessionAuditStoreForTests(): void {
  auditEntriesCache = [];
  observationsCache = {};
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.removeItem(AUDIT_LOG_STORAGE_KEY);
      sessionStorage.removeItem(OBSERVATIONS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  notifyAuditListeners();
  notifyObservationListeners();
}

export function useSessionAuditLog() {
  const entries = useSyncExternalStore(
    useCallback((cb) => {
      auditListeners.add(cb);
      return () => {
        auditListeners.delete(cb);
      };
    }, []),
    getAuditLogEntries,
    getAuditLogEntries,
  );

  return {
    entries,
    appendEntry: appendAuditLogEntry,
    clearEntries: clearAuditLogEntries,
  };
}

export function getDeviceObservations(): Record<string, DeviceObservation> {
  return observationsCache;
}

export function recordDeviceObservation(
  deviceId: string,
  observation: DeviceObservation,
): void {
  observationsCache = {
    ...observationsCache,
    [deviceId]: observation,
  };
  writeSessionJson(OBSERVATIONS_STORAGE_KEY, observationsCache);
  notifyObservationListeners();
}

export function clearDeviceObservation(deviceId: string): void {
  if (!(deviceId in observationsCache)) return;
  const next = { ...observationsCache };
  delete next[deviceId];
  observationsCache = next;
  writeSessionJson(OBSERVATIONS_STORAGE_KEY, observationsCache);
  notifyObservationListeners();
}

export function useDeviceObservations() {
  const observations = useSyncExternalStore(
    useCallback((cb) => {
      observationListeners.add(cb);
      return () => {
        observationListeners.delete(cb);
      };
    }, []),
    getDeviceObservations,
    getDeviceObservations,
  );

  return {
    observations,
    recordObservation: recordDeviceObservation,
    clearObservation: clearDeviceObservation,
  };
}

export function formatSecuritySummary(device: DeviceProfileResponseSchema): string {
  const proto = device.protocol.toLowerCase();
  if (proto === 'netconf') {
    if (device.has_ssh_key) return 'SSH Key';
    if (device.has_tls_cert && device.has_tls_key) return 'NETCONF mTLS';
    if (device.has_password) return 'SSH Password';
    return 'SSH / Default';
  }
  if (device.insecure) return 'Insecure gRPC';
  if (device.has_tls_cert && device.has_tls_key) {
    return device.has_tls_ca ? 'mTLS (CA Verified)' : 'mTLS';
  }
  if (device.skip_verify) return 'TLS (Skip Verify)';
  if (device.has_tls_ca) return 'TLS (CA Verified)';
  if (device.has_password) return 'TLS / Password';
  return 'Default TLS';
}

export function formatTimeStampNow(): string {
  const now = new Date();
  return now.toTimeString().split(' ')[0] ?? now.toISOString();
}
