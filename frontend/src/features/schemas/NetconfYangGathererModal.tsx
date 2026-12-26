import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { ApiError } from '../../api/client';
import {
  useFetchNetconfModels,
  useNetconfModels,
} from '../../api/schemas';
import type {
  DeviceProfileResponseSchema,
  NetconfFetchModelsResponseSchema,
  NetconfSupportedModelSchema,
} from '../../api/types';
import { useOptionalToast } from '../../components/ToastProvider';

export interface NetconfYangGathererModalProps {
  open: boolean;
  devices: DeviceProfileResponseSchema[];
  initialDeviceId?: string | null;
  onClose: () => void;
  onFetched?: (profileId: string) => void;
}

type StatusFilter = 'all' | 'missing' | 'cached';

function modelKey(model: Pick<NetconfSupportedModelSchema, 'name' | 'revision'>): string {
  return `${model.name}@@${model.revision ?? ''}`;
}

export function NetconfYangGathererModal({
  open,
  devices,
  initialDeviceId = null,
  onClose,
  onFetched,
}: NetconfYangGathererModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const deviceSelectId = useId();
  const filterInputId = useId();
  const statusSelectId = useId();
  const profileDirInputId = useId();

  const toast = useOptionalToast();

  const netconfDevices = useMemo(
    () => devices.filter((d) => d.protocol.toLowerCase() === 'netconf'),
    [devices],
  );

  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [discoverEnabled, setDiscoverEnabled] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [targetProfileDir, setTargetProfileDir] = useState('');
  const [fetchResult, setFetchResult] =
    useState<NetconfFetchModelsResponseSchema | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setActionError(null);
      setFetchResult(null);
      setDiscoverEnabled(false);
      setSelectedKeys(new Set());
      setSelectedDeviceId((prev) => {
        if (
          initialDeviceId &&
          netconfDevices.some((d) => d.device_id === initialDeviceId)
        ) {
          return initialDeviceId;
        }
        if (prev && netconfDevices.some((d) => d.device_id === prev)) {
          return prev;
        }
        return netconfDevices[0]?.device_id ?? '';
      });
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, initialDeviceId, netconfDevices]);

  const modelsQuery = useNetconfModels(selectedDeviceId || null, {
    refresh: true,
    enabled: open && discoverEnabled && Boolean(selectedDeviceId),
  });
  const fetchMutation = useFetchNetconfModels();

  const models = useMemo(
    () => modelsQuery.data?.models ?? [],
    [modelsQuery.data],
  );

  const filteredModels = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return models.filter((m) => {
      if (statusFilter === 'missing' && m.cached) return false;
      if (statusFilter === 'cached' && !m.cached) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        (m.revision ?? '').toLowerCase().includes(q) ||
        m.features.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [models, searchText, statusFilter]);

  const handleClose = () => {
    setActionError(null);
    onClose();
  };

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (open) {
      handleClose();
    }
  };

  const handleSelectDeviceChange = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setDiscoverEnabled(false);
    setSelectedKeys(new Set());
    setFetchResult(null);
    setActionError(null);
  };

  const handleQueryHello = () => {
    if (!selectedDeviceId) return;
    setActionError(null);
    setFetchResult(null);
    if (discoverEnabled) {
      void modelsQuery.refetch();
    } else {
      setDiscoverEnabled(true);
    }
  };

  const toggleModel = (model: NetconfSupportedModelSchema) => {
    const key = modelKey(model);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleSelectMissing = () => {
    const next = new Set<string>();
    for (const m of models) {
      if (!m.cached) {
        next.add(modelKey(m));
      }
    }
    setSelectedKeys(next);
  };

  const handleSelectAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const m of filteredModels) {
        next.add(modelKey(m));
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedKeys(new Set());
  };

  const handleGatherSelected = async () => {
    if (!selectedDeviceId || selectedKeys.size === 0) return;
    setActionError(null);

    const selectedModels = models
      .filter((m) => selectedKeys.has(modelKey(m)))
      .map((m) => ({
        name: m.name,
        revision: m.revision,
      }));

    try {
      const res = await fetchMutation.mutateAsync({
        deviceId: selectedDeviceId,
        payload: {
          models: selectedModels,
          target_profile_dir: targetProfileDir.trim() || null,
        },
      });
      setFetchResult(res);
      if (res.fetched_count > 0) {
        onFetched?.(res.profile_id);
        void modelsQuery.refetch();
      }
      toast?.showToast(
        res.fetched_count > 0
          ? 'YANG Models Gathered'
          : 'YANG Gather Finished with Errors',
        `Fetched ${res.fetched_count}, Failed ${res.failed_count} for ${selectedDeviceId}.`,
        res.failed_count === 0 ? 'success' : 'warning',
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to gather NETCONF YANG schemas.';
      setActionError(msg);
      toast?.showToast('YANG Gather Failed', msg, 'error');
    }
  };

  const discoverErrorMessage = modelsQuery.error
    ? modelsQuery.error instanceof ApiError
      ? modelsQuery.error.message
      : modelsQuery.error instanceof Error
        ? modelsQuery.error.message
        : 'Failed to query NETCONF <hello> capabilities.'
    : null;

  const missingCount = models.filter((m) => !m.cached).length;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-3xl rounded-2xl bg-surface dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-2xl p-0 backdrop:bg-slate-950/70 backdrop:backdrop-blur-sm"
    >
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Database
            className="w-4 h-4 text-indigo-500 shrink-0"
            aria-hidden="true"
          />
          <h1 id={titleId} className="text-sm font-bold truncate">
            Gather NETCONF YANG Models (<code>&lt;hello&gt;</code> &amp;{' '}
            <code>&lt;get-schema&gt;</code>)
          </h1>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close NETCONF YANG Gatherer Modal"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
        {netconfDevices.length === 0 ? (
          <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2 text-xs">
            <div className="font-semibold">No NETCONF Target Devices Registered</div>
            <p className="text-slate-500 dark:text-slate-400">
              Register or import at least one NETCONF device on the Overview page
              to inspect its <code>&lt;hello&gt;</code> capabilities and gather
              YANG modules via <code>&lt;get-schema&gt;</code>.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-52">
                <label
                  htmlFor={deviceSelectId}
                  className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                >
                  NETCONF Target Device
                </label>
                <select
                  id={deviceSelectId}
                  value={selectedDeviceId}
                  onChange={(e) => handleSelectDeviceChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
                >
                  {netconfDevices.map((dev) => (
                    <option key={dev.device_id} value={dev.device_id}>
                      {dev.device_id} ({dev.target})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={!selectedDeviceId || modelsQuery.isFetching}
                onClick={handleQueryHello}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    modelsQuery.isFetching ? 'animate-spin' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {modelsQuery.isFetching
                    ? 'Querying <hello>...'
                    : 'Query <hello> Capabilities'}
                </span>
              </button>
            </div>

            {(discoverErrorMessage || actionError) && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2"
              >
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{discoverErrorMessage ?? actionError}</span>
              </div>
            )}

            {fetchResult && (
              <div
                role="status"
                className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      Gathered {fetchResult.fetched_count} model(s)
                      {fetchResult.failed_count > 0
                        ? ` (${fetchResult.failed_count} failed)`
                        : ''}{' '}
                      • Profile: <code>{fetchResult.profile_id}</code>
                    </span>
                  </div>
                  {fetchResult.fetched_count > 0 && (
                    <button
                      type="button"
                      onClick={handleClose}
                      className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                    >
                      Browse Profile in Explorer
                    </button>
                  )}
                </div>
                {fetchResult.results.some((r) => !r.success) && (
                  <ul className="pl-6 list-disc space-y-0.5 text-[11px] text-rose-600 dark:text-rose-300 font-mono">
                    {fetchResult.results
                      .filter((r) => !r.success)
                      .map((r) => (
                        <li key={`${r.name}-${r.revision ?? ''}`}>
                          {r.name}: {r.error ?? 'fetch failed'}
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            )}

            {!discoverEnabled && !modelsQuery.data && (
              <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                Click{' '}
                <strong className="font-semibold text-slate-700 dark:text-slate-200">
                  Query &lt;hello&gt; Capabilities
                </strong>{' '}
                to retrieve the target device&apos;s advertised YANG modules and
                compare them against your deduplicated local schema cache.
              </div>
            )}

            {modelsQuery.data && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      {modelsQuery.data.total_models} advertised
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                      {modelsQuery.data.cached_count} cached
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                      {missingCount} missing
                    </span>
                  </div>
                  <span className="text-slate-500 dark:text-slate-400">
                    View: <code>{modelsQuery.data.profile_id}</code>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-44">
                    <Search
                      className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <label htmlFor={filterInputId} className="sr-only">
                      Filter YANG models
                    </label>
                    <input
                      id={filterInputId}
                      type="text"
                      value={searchText}
                      onChange={(e) => setSearchText(e.target.value)}
                      placeholder="Filter YANG models by name, revision, or feature..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>

                  <label htmlFor={statusSelectId} className="sr-only">
                    Filter by cache status
                  </label>
                  <select
                    id={statusSelectId}
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as StatusFilter)
                    }
                    className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    <option value="all">All Status</option>
                    <option value="missing">Missing Only</option>
                    <option value="cached">Cached Only</option>
                  </select>

                  <button
                    type="button"
                    onClick={handleSelectMissing}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"
                  >
                    Select Missing
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium"
                  >
                    Select All Visible
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-medium"
                  >
                    Clear
                  </button>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="max-h-64 overflow-y-auto">
                    <table className="w-full text-left text-xs border-separate border-spacing-0">
                      <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/90 text-slate-500 dark:text-slate-400 uppercase text-[10px] tracking-wider">
                        <tr>
                          <th
                            scope="col"
                            className="w-9 px-3 py-2 border-b border-slate-200 dark:border-slate-800"
                          >
                            Pick
                          </th>
                          <th
                            scope="col"
                            className="px-3 py-2 border-b border-slate-200 dark:border-slate-800"
                          >
                            Module
                          </th>
                          <th
                            scope="col"
                            className="px-3 py-2 border-b border-slate-200 dark:border-slate-800"
                          >
                            Revision
                          </th>
                          <th
                            scope="col"
                            className="px-3 py-2 border-b border-slate-200 dark:border-slate-800"
                          >
                            Features
                          </th>
                          <th
                            scope="col"
                            className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 text-right"
                          >
                            Cache
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {filteredModels.length === 0 ? (
                          <tr>
                            <td
                              colSpan={5}
                              className="p-4 text-center text-xs text-slate-500 dark:text-slate-400"
                            >
                              No YANG modules match the current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredModels.map((model) => {
                            const key = modelKey(model);
                            const checked = selectedKeys.has(key);
                            return (
                              <tr
                                key={key}
                                onClick={() => toggleModel(model)}
                                className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                              >
                                <td
                                  className="px-3 py-2"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleModel(model)}
                                    aria-label={`Select ${model.name}`}
                                    className="rounded accent-cyan-600"
                                  />
                                </td>
                                <th
                                  scope="row"
                                  className="px-3 py-2 font-mono font-semibold text-left"
                                >
                                  {model.name}
                                </th>
                                <td className="px-3 py-2 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {model.revision ?? 'latest'}
                                </td>
                                <td className="px-3 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
                                  {model.features.length > 0
                                    ? model.features.join(', ')
                                    : '—'}
                                </td>
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold ${
                                      model.cached
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    }`}
                                  >
                                    {model.cached ? 'Cached' : 'Missing'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor={profileDirInputId}
                    className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Also Save Into Directory Profile (optional)
                  </label>
                  <input
                    id={profileDirInputId}
                    aria-label="Target Directory Profile (optional)"
                    type="text"
                    value={targetProfileDir}
                    onChange={(e) => setTargetProfileDir(e.target.value)}
                    placeholder="e.g. ocnos-edge (models are always deduplicated in shared models/ store)"
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                </div>
              </div>
            )}
          </>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {selectedKeys.size} model(s) selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              disabled={
                !selectedDeviceId ||
                selectedKeys.size === 0 ||
                fetchMutation.isPending
              }
              onClick={() => void handleGatherSelected()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {fetchMutation.isPending
                  ? 'Gathering <get-schema>...'
                  : 'Gather Selected Models (<get-schema>)'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

