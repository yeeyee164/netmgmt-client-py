import React, { useEffect, useMemo, useState } from 'react';
import {
  useCreateSubscription,
  usePollSubscription,
  useStopSubscription,
  useSubscriptionStream,
  useSubscriptions,
} from '../../api/subscriptions';
import type {
  DeviceProfileResponseSchema,
  StreamEventSchema,
  SubscriptionCreateRequestSchema,
} from '../../api/types';
import { ResizableSplit } from '../../components/ResizableSplit';
import { useOptionalToast } from '../../components/ToastProvider';
import { NewSubscriptionForm } from './NewSubscriptionForm';
import { SparklineCard } from './SparklineCard';
import { StreamEventConsole } from './StreamEventConsole';
import { SubscriptionList } from './SubscriptionList';

export interface TelemetryStudioPageProps {
  devices: DeviceProfileResponseSchema[];
  selectedTargetId: string;
  onSelectTarget: (deviceId: string) => void;
  queuedTelemetryPath?: string | null;
  onConsumedTelemetryPath?: () => void;
}

function extractFirstNumber(value: unknown, depth = 0): number | null {
  if (depth > 3 || value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num)) {
        return num;
      }
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractFirstNumber(item, depth + 1);
      if (found !== null) {
        return found;
      }
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const entryValue of Object.values(value as Record<string, unknown>)) {
      const found = extractFirstNumber(entryValue, depth + 1);
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}

function buildSparklineSeries(events: StreamEventSchema[]): {
  throughputSeries: number[];
  throughputLabel: string;
  metricSeries: number[];
  metricLabel: string;
  metricSubtitle: string;
} {
  const recent = events.slice(-20);
  if (recent.length === 0) {
    return {
      throughputSeries: [0, 0, 0, 0, 0, 0],
      throughputLabel: '0 ev',
      metricSeries: [0, 0, 0, 0, 0, 0],
      metricLabel: '0 B',
      metricSubtitle: 'Latest numeric / payload telemetry',
    };
  }

  const numericValues = recent.map((event) => extractFirstNumber(event.data));
  const hasNumericTelemetry = numericValues.some((val) => val !== null);

  const metricSeries = recent.map((event, idx) => {
    if (hasNumericTelemetry && numericValues[idx] !== null) {
      return numericValues[idx] as number;
    }
    try {
      return JSON.stringify(event.data ?? '').length;
    } catch {
      return 0;
    }
  });

  const latestMetric = metricSeries[metricSeries.length - 1] ?? 0;

  // Compute events-per-second density over consecutive timestamp buckets, or fallback to event index count
  const throughputSeries = recent.map((event, idx) => {
    if (idx === 0) {
      return 1;
    }
    const prev = recent[idx - 1];
    const dt = Math.abs(event.timestamp - prev.timestamp);
    if (dt > 0.01 && dt < 60) {
      return Number((1 / dt).toFixed(2));
    }
    return idx + 1;
  });

  const latestRate = throughputSeries[throughputSeries.length - 1] ?? 0;

  return {
    throughputSeries,
    throughputLabel: `${events.length} ev (${latestRate}/s)`,
    metricSeries,
    metricLabel: hasNumericTelemetry ? `${latestMetric}` : `${latestMetric} B`,
    metricSubtitle: hasNumericTelemetry
      ? 'Extracted numeric counter / gauge'
      : 'Payload size (bytes)',
  };
}

export const TelemetryStudioPage: React.FC<TelemetryStudioPageProps> = ({
  devices,
  selectedTargetId,
  onSelectTarget,
  queuedTelemetryPath = null,
  onConsumedTelemetryPath,
}) => {
  const toast = useOptionalToast();
  const subscriptionsQuery = useSubscriptions();
  const createMutation = useCreateSubscription();
  const pollMutation = usePollSubscription();
  const stopMutation = useStopSubscription();

  const subscriptions = subscriptionsQuery.data ?? [];
  const [selectedSubscriptionId, setSelectedSubscriptionId] = useState<string | null>(
    null
  );
  const [paused, setPaused] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);

  useEffect(() => {
    if (subscriptions.length === 0) {
      if (selectedSubscriptionId !== null) {
        setSelectedSubscriptionId(null);
      }
      return;
    }
    const stillExists = subscriptions.some(
      (s) => s.subscription_id === selectedSubscriptionId
    );
    if (!stillExists) {
      const aliveFirst = subscriptions.find((s) => s.is_alive) ?? subscriptions[0];
      setSelectedSubscriptionId(aliveFirst.subscription_id);
    }
  }, [subscriptions, selectedSubscriptionId]);

  const selectedSubscription = useMemo(
    () =>
      subscriptions.find((s) => s.subscription_id === selectedSubscriptionId) ??
      null,
    [subscriptions, selectedSubscriptionId]
  );

  const stream = useSubscriptionStream(selectedSubscriptionId, {
    enabled: Boolean(selectedSubscriptionId),
    maxEvents: 500,
    flushIntervalMs: 150,
    paused,
  });

  const sparklines = useMemo(
    () => buildSparklineSeries(stream.events),
    [stream.events]
  );

  const handleCreateSubscription = async (
    payload: SubscriptionCreateRequestSchema
  ) => {
    const created = await createMutation.mutateAsync(payload);
    setSelectedSubscriptionId(created.subscription_id);
    toast?.showToast(
      'Subscription Started',
      `${created.subscription_name} (${created.subscription_id}) is now ${created.state}.`,
      'success'
    );
  };

  const handleTriggerPoll = async (subscriptionId: string) => {
    setPollingId(subscriptionId);
    try {
      await pollMutation.mutateAsync(subscriptionId);
      toast?.showToast(
        'Poll Triggered',
        `On-demand poll dispatched for ${subscriptionId}.`,
        'info'
      );
    } catch (err) {
      toast?.showToast(
        'Poll Failed',
        err instanceof Error ? err.message : 'Unable to trigger poll.',
        'error'
      );
    } finally {
      setPollingId(null);
    }
  };

  const handleStopSubscription = async (subscriptionId: string) => {
    setStoppingId(subscriptionId);
    try {
      await stopMutation.mutateAsync(subscriptionId);
      if (selectedSubscriptionId === subscriptionId) {
        setSelectedSubscriptionId(null);
      }
      toast?.showToast(
        'Stream Stopped',
        `Terminated subscription ${subscriptionId}.`,
        'warning'
      );
    } catch (err) {
      toast?.showToast(
        'Stop Failed',
        err instanceof Error ? err.message : 'Unable to stop subscription.',
        'error'
      );
    } finally {
      setStoppingId(null);
    }
  };

  return (
    <ResizableSplit
      direction="vertical"
      storageKey="netmgmt_telemetry_vert_split"
      defaultRatio={0.52}
      minRatio={0.28}
      maxRatio={0.8}
      separatorLabel="Resize Telemetry Deck and Event Console"
      first={
        <ResizableSplit
          direction="horizontal"
          storageKey="netmgmt_telemetry_top_split"
          defaultRatio={0.42}
          minRatio={0.25}
          maxRatio={0.68}
          separatorLabel="Resize New Subscription and Stream Registry"
          first={
            <NewSubscriptionForm
              devices={devices}
              selectedTargetId={selectedTargetId}
              onSelectTarget={onSelectTarget}
              initialPath={queuedTelemetryPath}
              onConsumedInitialPath={onConsumedTelemetryPath}
              onCreateSubscription={handleCreateSubscription}
              isSubmitting={createMutation.isPending}
            />
          }
          second={
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SparklineCard
                  title="Stream Activity"
                  subtitle="Rolling event arrival cadence"
                  valueLabel={sparklines.throughputLabel}
                  series={sparklines.throughputSeries}
                  seriesType="throughput"
                />
                <SparklineCard
                  title="Telemetry Metric"
                  subtitle={sparklines.metricSubtitle}
                  valueLabel={sparklines.metricLabel}
                  series={sparklines.metricSeries}
                  seriesType="cpu"
                />
              </div>

              <SubscriptionList
                subscriptions={subscriptions}
                selectedSubscriptionId={selectedSubscriptionId}
                onSelectSubscription={setSelectedSubscriptionId}
                onTriggerPoll={handleTriggerPoll}
                onStopSubscription={handleStopSubscription}
                isLoading={subscriptionsQuery.isLoading}
                isPollingId={pollingId}
                isStoppingId={stoppingId}
                errorMessage={
                  subscriptionsQuery.error instanceof Error
                    ? subscriptionsQuery.error.message
                    : null
                }
              />
            </div>
          }
        />
      }
      second={
        <StreamEventConsole
          subscriptionName={
            selectedSubscription?.subscription_name ?? selectedSubscriptionId
          }
          status={stream.status}
          events={stream.events}
          totalReceived={stream.totalReceived}
          bufferedWhilePaused={stream.bufferedWhilePaused}
          paused={paused}
          lastError={stream.lastError}
          onTogglePause={() => setPaused((prev) => !prev)}
          onClear={stream.clear}
        />
      }
    />
  );
};
