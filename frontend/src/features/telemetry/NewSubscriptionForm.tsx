import React, { useEffect, useState } from 'react';
import { Plus, Radio } from 'lucide-react';
import type {
  DeliveryModeLiteral,
  DeviceProfileResponseSchema,
  ProtocolLiteral,
  SubscriptionCreateRequestSchema,
} from '../../api/types';

export interface NewSubscriptionFormProps {
  devices: DeviceProfileResponseSchema[];
  selectedTargetId: string;
  onSelectTarget: (deviceId: string) => void;
  initialPath?: string | null;
  onConsumedInitialPath?: () => void;
  onCreateSubscription: (payload: SubscriptionCreateRequestSchema) => Promise<void>;
  isSubmitting?: boolean;
}

const DELIVERY_MODES: Array<{ value: DeliveryModeLiteral; label: string }> = [
  { value: 'periodic', label: 'Periodic (Sample)' },
  { value: 'event_driven', label: 'Event Driven (On Change)' },
  { value: 'on_demand', label: 'On Demand (Poll)' },
  { value: 'snapshot', label: 'Snapshot (Sync Once)' },
  { value: 'server_determined', label: 'Server Determined' },
];

export const NewSubscriptionForm: React.FC<NewSubscriptionFormProps> = ({
  devices,
  selectedTargetId,
  onSelectTarget,
  initialPath = null,
  onConsumedInitialPath,
  onCreateSubscription,
  isSubmitting = false,
}) => {
  const [subscriptionName, setSubscriptionName] = useState('telemetry-stream');
  const [pathsText, setPathsText] = useState(
    '/interfaces/interface/state/counters'
  );
  const [mode, setMode] = useState<DeliveryModeLiteral>('periodic');
  const [sampleIntervalSec, setSampleIntervalSec] = useState('5');
  const [heartbeatIntervalSec, setHeartbeatIntervalSec] = useState('');
  const [suppressRedundant, setSuppressRedundant] = useState(false);
  const [queueSize, setQueueSize] = useState('1000');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPath && initialPath.trim()) {
      setPathsText(initialPath.trim());
      onConsumedInitialPath?.();
    }
  }, [initialPath, onConsumedInitialPath]);

  const activeDevice =
    devices.find((d) => d.device_id === selectedTargetId) ?? devices[0] ?? null;
  const effectiveTargetId = activeDevice?.device_id ?? selectedTargetId;
  const protocol: ProtocolLiteral =
    activeDevice?.protocol === 'netconf' ? 'netconf' : 'gnmi';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!effectiveTargetId) {
      setFormError('Select a registered target device before starting a stream.');
      return;
    }

    const parsedPaths = pathsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (parsedPaths.length === 0) {
      setFormError('Enter at least one YANG path or XPath to subscribe to.');
      return;
    }

    const parsedSample = Number(sampleIntervalSec);
    if (
      mode === 'periodic' &&
      (!Number.isFinite(parsedSample) || parsedSample <= 0)
    ) {
      setFormError('Sample interval must be greater than 0 seconds for periodic mode.');
      return;
    }

    const parsedQueueSize = Number(queueSize);
    if (
      !Number.isInteger(parsedQueueSize) ||
      parsedQueueSize < 10 ||
      parsedQueueSize > 10000
    ) {
      setFormError('Queue size must be an integer between 10 and 10000.');
      return;
    }

    const parsedHeartbeat =
      heartbeatIntervalSec.trim() === '' ? null : Number(heartbeatIntervalSec);
    if (
      parsedHeartbeat !== null &&
      (!Number.isFinite(parsedHeartbeat) || parsedHeartbeat <= 0)
    ) {
      setFormError('Heartbeat interval must be a positive number of seconds.');
      return;
    }

    const cleanName = subscriptionName.trim() || 'telemetry-stream';

    const payload: SubscriptionCreateRequestSchema = {
      device_id: effectiveTargetId,
      protocol,
      queue_size: parsedQueueSize,
      operations: [
        {
          op_type: 'subscribe',
          paths: parsedPaths,
          telemetry: {
            mode,
            sample_interval_sec:
              mode === 'periodic' && Number.isFinite(parsedSample)
                ? parsedSample
                : 1,
            heartbeat_interval_sec: parsedHeartbeat,
            suppress_redundant: suppressRedundant,
          },
          options: {
            subscription_name: cleanName,
          },
        },
      ],
    };

    try {
      await onCreateSubscription(payload);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Failed to create subscription.'
      );
    }
  };

  return (
    <section
      aria-label="New Telemetry Subscription"
      className="flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-surface dark:bg-slate-900 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <Radio
            className="h-4 w-4 text-cyan-600 dark:text-cyan-400"
            aria-hidden="true"
          />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            New Subscription
          </h2>
        </div>
        <span className="rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] uppercase text-slate-600 dark:text-slate-300">
          {protocol}
        </span>
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-3.5 p-4">
        {formError ? (
          <div
            role="alert"
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400"
          >
            {formError}
          </div>
        ) : null}

        <div>
          <label
            htmlFor="telemetry-target-select"
            className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            Target Device
          </label>
          <select
            id="telemetry-target-select"
            value={effectiveTargetId}
            onChange={(e) => onSelectTarget(e.target.value)}
            disabled={devices.length === 0 || isSubmitting}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
          >
            {devices.length === 0 ? (
              <option value="">No registered devices</option>
            ) : (
              devices.map((device) => (
                <option key={device.device_id} value={device.device_id}>
                  {device.device_id} ({device.protocol.toUpperCase()} ·{' '}
                  {device.target})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="telemetry-sub-name"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Subscription Name
            </label>
            <input
              id="telemetry-sub-name"
              type="text"
              value={subscriptionName}
              onChange={(e) => setSubscriptionName(e.target.value)}
              disabled={isSubmitting}
              placeholder="interfaces-counters"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="telemetry-delivery-mode"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Delivery Mode
            </label>
            <select
              id="telemetry-delivery-mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as DeliveryModeLiteral)}
              disabled={isSubmitting}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              {DELIVERY_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="telemetry-paths-input"
            className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            Subscription Paths (one per line)
          </label>
          <textarea
            id="telemetry-paths-input"
            rows={3}
            value={pathsText}
            onChange={(e) => setPathsText(e.target.value)}
            disabled={isSubmitting}
            placeholder="/interfaces/interface/state/counters"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor="telemetry-sample-interval"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Sample Interval (sec)
            </label>
            <input
              id="telemetry-sample-interval"
              type="number"
              min="0.1"
              step="any"
              value={sampleIntervalSec}
              onChange={(e) => setSampleIntervalSec(e.target.value)}
              disabled={isSubmitting || mode !== 'periodic'}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
            />
          </div>

          <div>
            <label
              htmlFor="telemetry-heartbeat-interval"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Heartbeat (sec, opt)
            </label>
            <input
              id="telemetry-heartbeat-interval"
              type="number"
              min="1"
              step="1"
              value={heartbeatIntervalSec}
              onChange={(e) => setHeartbeatIntervalSec(e.target.value)}
              disabled={isSubmitting}
              placeholder="Optional"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="telemetry-queue-size"
              className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300"
            >
              Fanout Queue Size
            </label>
            <input
              id="telemetry-queue-size"
              type="number"
              min="10"
              max="10000"
              step="50"
              value={queueSize}
              onChange={(e) => setQueueSize(e.target.value)}
              disabled={isSubmitting}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={suppressRedundant}
            onChange={(e) => setSuppressRedundant(e.target.checked)}
            disabled={isSubmitting}
            className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-cyan-600 focus:ring-cyan-500"
          />
          <span>Suppress redundant unchanged updates</span>
        </label>

        <button
          type="submit"
          disabled={isSubmitting || !effectiveTargetId}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{isSubmitting ? 'Starting Stream...' : 'Start Subscription'}</span>
        </button>
      </form>
    </section>
  );
};
