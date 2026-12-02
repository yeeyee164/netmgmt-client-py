# -*- coding: utf-8 -*-
"""
Application Statistics Collector, Scoped Execution Tracker & Query Service.

Provides thread-safe metric collection (`StatsCollector`), lock-free
per-execution scoped recording (`ExecutionStatsScope`), and read/filter/reset
access (`StatsService`) across all five observability domains.
"""

from __future__ import annotations

from collections import OrderedDict
from functools import wraps
import logging
import threading
import time
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from application.dto import (
    LatencySummaryDTO,
    OperationStatsSummaryDTO,
    RuntimeHealthStatsDTO,
    SchemaStatsSummaryDTO,
    SessionStatsSummaryDTO,
    StatsSnapshotDTO,
    SubscriptionStatsDTO,
)
from application.exceptions import PermissionDeniedError, SubscriptionNotFoundError
from application.stats_models import (
    _LatencyBuffer,
    _LatencySnapshot,
    _MetricsEpoch,
    _OVERFLOW_KEY,
    _SchemaOwnerStats,
    _SessionLiveGauge,
    _SessionOwnerCounters,
    _SlidingRateCounter,
    _SubscriptionRecord,
    _TargetOpStats,
    _normalize_owner,
    summarize_latency_buffers,
)
from application.stats_scope import ExecutionStatsScope, aggregate_execution_stats

logger = logging.getLogger(__name__)


def _suppress_stats_errors(fn: Callable[..., Any]) -> Callable[..., Any]:
    """Ensures metrics instrumentation never raises into caller execution paths."""

    @wraps(fn)
    def _wrapper(*args: Any, **kwargs: Any) -> Any:
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            logger.debug("[StatsCollector] %s error: %s", fn.__name__, exc)
            return None

    return _wrapper


def _merge_counts(dst: Dict[str, int], src: Dict[str, int]) -> None:
    for key, cnt in src.items():
        dst[key] = dst.get(key, 0) + cnt


class StatsCollector:
    """
    Thread-safe runtime metrics collector implementing `StatsRecorder`.

    Uses a single internal lock protecting an atomically swappable `_MetricsEpoch` plus
    live active gauges, with shallow copy-out in `snapshot()` so all latency percentile
    sorting and DTO assembly occur outside the lock.
    """

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.perf_counter,
        wall_clock: Callable[[], float] = time.time,
        max_latency_samples: int = 1000,
        max_targets: int = 500,
        max_closed_subscriptions: int = 200,
        rate_window_seconds: int = 10,
    ):
        self._clock = clock
        self._wall_clock = wall_clock
        self._max_latency_samples = max(1, int(max_latency_samples))
        self._max_targets = max(1, int(max_targets))
        self._max_closed_subscriptions = max(1, int(max_closed_subscriptions))
        self._rate_window_seconds = max(1, int(rate_window_seconds))
        self._started_mono = self._clock()

        # Lock hierarchy: self._lock -> rec.lock.
        # _gauge_lock and external gauge callbacks are NEVER invoked inside self._lock.
        self._lock = threading.Lock()
        self._epoch = _MetricsEpoch(
            generation=0,
            max_latency_samples=self._max_latency_samples,
        )

        # Live active gauges preserved across epoch resets
        self._active_subs: Dict[str, _SubscriptionRecord] = {}
        self._live_sessions_by_owner: Dict[str, _SessionLiveGauge] = {}
        self._schema_profiles_loaded: int = 0
        self._worker_threads_active: Dict[str, int] = {}
        self._websocket_clients_by_owner: Dict[str, Dict[str, int]] = {}

        # Authoritative live gauge providers (prevent drift across errors/resets)
        self._gauge_lock = threading.Lock()
        self._gauge_providers: Dict[str, Callable[[], Any]] = {}

    @property
    def _op_buckets(self) -> "OrderedDict[Tuple[str, str, str], _TargetOpStats]":
        return self._epoch.op_buckets

    def register_gauge_provider(self, name: str, provider: Callable[[], Any]) -> None:
        """Registers a read-only callback returning live gauge values on snapshot."""
        try:
            with self._gauge_lock:
                self._gauge_providers[name] = provider
        except Exception as exc:
            logger.debug("[StatsCollector] Failed to register gauge provider '%s': %s", name, exc)

    def _read_gauge(self, name: str) -> Optional[Any]:
        with self._gauge_lock:
            provider = self._gauge_providers.get(name)
        if provider is None:
            return None
        try:
            return provider()
        except Exception as exc:
            logger.debug("[StatsCollector] Gauge provider '%s' failed: %s", name, exc)
            return None

    def _get_overflow_bucket_locked(self, owner_key: str, proto: str) -> _TargetOpStats:
        epoch = self._epoch
        ov_key = (owner_key, proto)
        ov_bucket = epoch.overflow_buckets.get(ov_key)
        if ov_bucket is None:
            ov_bucket = _TargetOpStats(max_latency_samples=self._max_latency_samples)
            epoch.overflow_buckets[ov_key] = ov_bucket
        return ov_bucket

    def _get_op_bucket_locked(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> _TargetOpStats:
        epoch = self._epoch
        proto = (protocol or "unknown").strip().lower()
        tgt = (target or "unknown").strip() or "unknown"
        owner_key = _normalize_owner(owner_id)
        if tgt == _OVERFLOW_KEY:
            return self._get_overflow_bucket_locked(owner_key, proto)

        key = (owner_key, proto, tgt)
        bucket = epoch.op_buckets.get(key)
        if bucket is not None:
            epoch.op_buckets.move_to_end(key)
            return bucket

        while len(epoch.op_buckets) >= self._max_targets:
            (evicted_owner, evicted_proto, _), evicted_bucket = epoch.op_buckets.popitem(
                last=False
            )
            epoch.evicted_targets_total += 1
            epoch.evicted_targets_by_owner[evicted_owner] = (
                epoch.evicted_targets_by_owner.get(evicted_owner, 0) + 1
            )
            self._get_overflow_bucket_locked(evicted_owner, evicted_proto).merge_from(
                evicted_bucket
            )

        bucket = _TargetOpStats(max_latency_samples=self._max_latency_samples)
        epoch.op_buckets[key] = bucket
        return bucket

    # ------------------------------------------------------------------
    # Domain A: RPC & Pipeline Execution
    # ------------------------------------------------------------------

    @_suppress_stats_errors
    def record_connect(
        self,
        protocol: str,
        target: str,
        duration_ms: float,
        reused: bool = False,
        owner_id: Optional[str] = None,
    ) -> None:
        if reused:
            return
        with self._lock:
            bucket = self._get_op_bucket_locked(protocol, target, owner_id=owner_id)
            bucket.connect_latency.observe(duration_ms)

    @_suppress_stats_errors
    def record_execution_duration(
        self,
        protocol: str,
        target: str,
        duration_ms: float,
        owner_id: Optional[str] = None,
    ) -> None:
        """Records total wall-clock execution duration for one request/pipeline."""
        with self._lock:
            bucket = self._get_op_bucket_locked(protocol, target, owner_id=owner_id)
            bucket.execution_latency.observe(duration_ms)

    @_suppress_stats_errors
    def record_operation_step(
        self,
        *,
        protocol: str,
        target: str,
        op_type: str,
        success: bool,
        duration_ms: float,
        wire_rpc_ms: Optional[float] = None,
        request_bytes: int = 0,
        response_bytes: int = 0,
        path_count: int = 0,
        error_category: Optional[str] = None,
        error_code: Optional[str] = None,
        owner_id: Optional[str] = None,
    ) -> None:
        norm_op = (op_type or "unknown").strip().lower()
        with self._lock:
            bucket = self._get_op_bucket_locked(protocol, target, owner_id=owner_id)
            bucket.total += 1
            if success:
                bucket.succeeded += 1
            else:
                bucket.failed += 1
            bucket.by_op_type[norm_op] = bucket.by_op_type.get(norm_op, 0) + 1
            bucket.request_bytes_total += max(0, int(request_bytes))
            bucket.response_bytes_total += max(0, int(response_bytes))
            if wire_rpc_ms is not None:
                bucket.wire_rpc_latency.observe(wire_rpc_ms)
            if not success:
                cat = error_category or error_code or "rpc_error"
                bucket.errors_by_category[cat] = bucket.errors_by_category.get(cat, 0) + 1

    @_suppress_stats_errors
    def record_operation_aborted(
        self,
        protocol: str,
        target: str,
        op_type: str,
        owner_id: Optional[str] = None,
    ) -> None:
        with self._lock:
            bucket = self._get_op_bucket_locked(protocol, target, owner_id=owner_id)
            bucket.aborted += 1

    @_suppress_stats_errors
    def record_netconf_rollback(
        self, target: str, action: str, owner_id: Optional[str] = None
    ) -> None:
        act = (action or "unknown").strip().lower()
        with self._lock:
            bucket = self._get_op_bucket_locked("netconf", target, owner_id=owner_id)
            bucket.netconf_rollbacks[act] = bucket.netconf_rollbacks.get(act, 0) + 1

    # ------------------------------------------------------------------
    # Domain B: Streaming Telemetry & Subscriptions
    # ------------------------------------------------------------------

    def _update_active_subscription(
        self,
        subscription_id: str,
        updater: Callable[[_SubscriptionRecord], None],
    ) -> None:
        with self._lock:
            rec = self._active_subs.get(subscription_id)
        if rec is None:
            return
        with rec.lock:
            updater(rec)

    @_suppress_stats_errors
    def record_subscription_started(
        self,
        subscription_id: str,
        protocol: str,
        delivery_mode: str,
        target: str,
        owner_id: Optional[str] = None,
    ) -> None:
        now_mono = self._clock()
        cleaned_owner = (
            owner_id.strip()
            if isinstance(owner_id, str) and owner_id.strip()
            else None
        )
        rec = _SubscriptionRecord(
            subscription_id=subscription_id,
            protocol=(protocol or "unknown").strip().lower(),
            delivery_mode=(delivery_mode or "periodic").strip().lower(),
            target=(target or "unknown").strip() or "unknown",
            owner_id=cleaned_owner,
            start_mono=now_mono,
            rate_window_seconds=self._rate_window_seconds,
            clock=self._clock,
        )
        with self._lock:
            self._active_subs[subscription_id] = rec

    @_suppress_stats_errors
    def record_subscription_event(
        self,
        subscription_id: str,
        protocol: str,
        target: str,
        event_kind: str,
        payload_bytes: int = 0,
    ) -> None:
        now_mono = self._clock()
        kind = (event_kind or "update").strip().lower()

        def _apply(rec: _SubscriptionRecord) -> None:
            rec.events_total += 1
            rec.events_by_kind[kind] = rec.events_by_kind.get(kind, 0) + 1
            if rec.time_to_first_event_ms is None:
                rec.time_to_first_event_ms = max(0.0, (now_mono - rec.start_mono) * 1000.0)
            rec.rate_counter.increment()

        self._update_active_subscription(subscription_id, _apply)

    @_suppress_stats_errors
    def record_subscription_sync(self, subscription_id: str, elapsed_ms: float) -> None:
        val = max(0.0, float(elapsed_ms))

        def _apply(rec: _SubscriptionRecord) -> None:
            if rec.time_to_sync_ms is None:
                rec.time_to_sync_ms = val

        self._update_active_subscription(subscription_id, _apply)

    @_suppress_stats_errors
    def record_subscription_poll(self, subscription_id: str) -> None:
        def _apply(rec: _SubscriptionRecord) -> None:
            rec.poll_triggers_total += 1

        self._update_active_subscription(subscription_id, _apply)

    @_suppress_stats_errors
    def record_subscription_queue_depth(self, subscription_id: str, depth: int) -> None:
        d = max(0, int(depth))

        def _apply(rec: _SubscriptionRecord) -> None:
            rec.queue_depth_current = d
            if d > rec.queue_depth_peak:
                rec.queue_depth_peak = d

        self._update_active_subscription(subscription_id, _apply)

    @_suppress_stats_errors
    def record_subscription_drop(self, subscription_id: str, reason: str) -> None:
        rsn = (reason or "queue_full").strip().lower()

        def _apply(rec: _SubscriptionRecord) -> None:
            rec.events_dropped[rsn] = rec.events_dropped.get(rsn, 0) + 1

        self._update_active_subscription(subscription_id, _apply)

    @_suppress_stats_errors
    def record_subscription_ended(
        self, subscription_id: str, protocol: str, target: str, reason: str
    ) -> None:
        now_mono = self._clock()
        with self._lock:
            rec = self._active_subs.pop(subscription_id, None)
            if rec is None:
                return
            with rec.lock:
                rec.active = False
                rec.disconnect_reason = (reason or "client_stopped").strip().lower()
                rec.queue_depth_current = 0
            dto = rec.to_dto(now_mono)
            closed_subs = self._epoch.closed_subs
            closed_subs[subscription_id] = dto
            closed_subs.move_to_end(subscription_id)
            while len(closed_subs) > self._max_closed_subscriptions:
                closed_subs.popitem(last=False)

    # ------------------------------------------------------------------
    # Domain C: Stateful Sessions & Connection Lifecycle
    # ------------------------------------------------------------------

    def _get_session_live_locked(self, owner_id: Optional[str]) -> _SessionLiveGauge:
        owner_key = _normalize_owner(owner_id)
        entry = self._live_sessions_by_owner.get(owner_key)
        if entry is None:
            entry = _SessionLiveGauge()
            self._live_sessions_by_owner[owner_key] = entry
        return entry

    def _prune_session_live_locked(self, owner_key: str) -> None:
        entry = self._live_sessions_by_owner.get(owner_key)
        if entry is not None and not entry.active_by_protocol and entry.locks_active == 0:
            self._live_sessions_by_owner.pop(owner_key, None)

    def _get_session_counters_locked(self, owner_id: Optional[str]) -> _SessionOwnerCounters:
        owner_key = _normalize_owner(owner_id)
        counters_map = self._epoch.session_counters_by_owner
        entry = counters_map.get(owner_key)
        if entry is None:
            entry = _SessionOwnerCounters(max_latency_samples=self._max_latency_samples)
            counters_map[owner_key] = entry
        return entry

    @_suppress_stats_errors
    def record_session_opened(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        proto = (protocol or "unknown").strip().lower()
        with self._lock:
            live = self._get_session_live_locked(owner_id)
            live.active_by_protocol[proto] = live.active_by_protocol.get(proto, 0) + 1
            self._get_session_counters_locked(owner_id).created_total += 1

    @_suppress_stats_errors
    def record_session_closed(
        self,
        protocol: str,
        target: str,
        reason: str,
        owner_id: Optional[str] = None,
    ) -> None:
        proto = (protocol or "unknown").strip().lower()
        rsn = (reason or "explicit_close").strip().lower()
        owner_key = _normalize_owner(owner_id)
        with self._lock:
            live = self._live_sessions_by_owner.get(owner_key)
            if live is not None:
                cur = live.active_by_protocol.get(proto, 0)
                if cur <= 1:
                    live.active_by_protocol.pop(proto, None)
                else:
                    live.active_by_protocol[proto] = cur - 1
                self._prune_session_live_locked(owner_key)
            counters = self._get_session_counters_locked(owner_id)
            counters.closed_by_reason[rsn] = counters.closed_by_reason.get(rsn, 0) + 1

    @_suppress_stats_errors
    def record_session_operation(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        with self._lock:
            self._get_session_counters_locked(owner_id).ops_total += 1

    @_suppress_stats_errors
    def record_session_reconnect(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        with self._lock:
            self._get_session_counters_locked(owner_id).reconnects_total += 1

    @_suppress_stats_errors
    def record_session_idle_eviction(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        with self._lock:
            self._get_session_counters_locked(owner_id).idle_evictions_total += 1

    @_suppress_stats_errors
    def record_datastore_lock_acquired(
        self, target: str, datastore: str, owner_id: Optional[str] = None
    ) -> None:
        with self._lock:
            self._get_session_live_locked(owner_id).locks_active += 1

    @_suppress_stats_errors
    def record_datastore_lock_released(
        self,
        target: str,
        datastore: str,
        hold_ms: float,
        reclaimed: bool = False,
        owner_id: Optional[str] = None,
    ) -> None:
        owner_key = _normalize_owner(owner_id)
        with self._lock:
            live = self._live_sessions_by_owner.get(owner_key)
            if live is not None:
                live.locks_active = max(0, live.locks_active - 1)
                self._prune_session_live_locked(owner_key)
            counters = self._get_session_counters_locked(owner_id)
            counters.lock_hold_ms.observe(hold_ms)
            if reclaimed:
                counters.orphaned_lock_reclaims_total += 1

    # ------------------------------------------------------------------
    # Domain D: YANG Schema Engine & Pre-Flight Validation
    # ------------------------------------------------------------------

    @_suppress_stats_errors
    def record_schema_validation(
        self,
        protocol: str,
        passed: bool,
        duration_ms: float,
        owner_id: Optional[str] = None,
    ) -> None:
        owner_key = _normalize_owner(owner_id)
        with self._lock:
            stats_map = self._epoch.schema_stats_by_owner
            entry = stats_map.get(owner_key)
            if entry is None:
                entry = _SchemaOwnerStats(max_latency_samples=self._max_latency_samples)
                stats_map[owner_key] = entry
            if passed:
                entry.validations_passed += 1
            else:
                entry.validations_failed += 1
            entry.validation_latency.observe(duration_ms)

    @_suppress_stats_errors
    def record_schema_cache_access(self, hit: bool, layer_or_source: str) -> None:
        key = (layer_or_source or "unknown").strip().lower()
        with self._lock:
            target_map = self._epoch.schema_cache_hits if hit else self._epoch.schema_cache_misses
            target_map[key] = target_map.get(key, 0) + 1

    @_suppress_stats_errors
    def record_schema_context_compiled(
        self, profile_id: str, duration_ms: float, loaded_profiles_count: int
    ) -> None:
        with self._lock:
            self._epoch.schema_compile_latency.observe(duration_ms)
            self._schema_profiles_loaded = max(0, int(loaded_profiles_count))

    # ------------------------------------------------------------------
    # Domain E: Backend Concurrency & Runtime Health
    # ------------------------------------------------------------------

    @_suppress_stats_errors
    def record_worker_semaphore_wait(self, worker_type: str, wait_ms: float) -> None:
        with self._lock:
            self._epoch.worker_semaphore_wait.observe(wait_ms)

    @_suppress_stats_errors
    def worker_thread_enter(self, worker_type: str) -> None:
        wt = (worker_type or "unary").strip().lower()
        with self._lock:
            self._worker_threads_active[wt] = self._worker_threads_active.get(wt, 0) + 1

    @_suppress_stats_errors
    def worker_thread_exit(self, worker_type: str) -> None:
        wt = (worker_type or "unary").strip().lower()
        with self._lock:
            cur = self._worker_threads_active.get(wt, 0)
            if cur <= 1:
                self._worker_threads_active.pop(wt, None)
            else:
                self._worker_threads_active[wt] = cur - 1

    @_suppress_stats_errors
    def websocket_connected(
        self, channel: str, owner_id: Optional[str] = None
    ) -> None:
        ch = (channel or "subscriptions").strip().lower()
        owner_key = _normalize_owner(owner_id)
        with self._lock:
            per_owner = self._websocket_clients_by_owner.setdefault(owner_key, {})
            per_owner[ch] = per_owner.get(ch, 0) + 1

    @_suppress_stats_errors
    def websocket_disconnected(
        self, channel: str, owner_id: Optional[str] = None
    ) -> None:
        ch = (channel or "subscriptions").strip().lower()
        owner_key = _normalize_owner(owner_id)
        with self._lock:
            per_owner = self._websocket_clients_by_owner.get(owner_key)
            if not per_owner:
                return
            cur = per_owner.get(ch, 0)
            if cur <= 1:
                per_owner.pop(ch, None)
            else:
                per_owner[ch] = cur - 1
            if not per_owner:
                self._websocket_clients_by_owner.pop(owner_key, None)

    # ------------------------------------------------------------------
    # Reset & Snapshot Queries
    # ------------------------------------------------------------------

    def reset(self) -> float:
        """
        Atomically swaps the cumulative metrics epoch across all five domains
        while preserving live active gauges.
        """
        with self._lock:
            self._epoch = _MetricsEpoch(
                generation=self._epoch.generation + 1,
                max_latency_samples=self._max_latency_samples,
            )
            for rec in self._active_subs.values():
                rec.reset_cumulative()
            return float(self._wall_clock())

    @staticmethod
    def _resolve_scope(
        scope: Optional[str],
        include_all_subscriptions: bool,
        owner_id: Optional[str],
    ) -> Tuple[bool, str, Optional[str]]:
        if scope == "global":
            include_all = True
        elif scope == "tenant":
            include_all = False
        else:
            include_all = bool(include_all_subscriptions)
        is_global = include_all or owner_id is None
        scope_label = "global" if is_global else "tenant"
        owner_filter = None if is_global else _normalize_owner(owner_id)
        return is_global, scope_label, owner_filter

    @staticmethod
    def _summarize_optional(snap: Optional[_LatencySnapshot]) -> LatencySummaryDTO:
        return summarize_latency_buffers((snap,)) if snap is not None else LatencySummaryDTO()

    @staticmethod
    def _snapshot_ops_locked(
        epoch: _MetricsEpoch,
        owner_filter: Optional[str],
        norm_proto: Optional[str],
        norm_target: Optional[str],
    ) -> Tuple[
        Dict[str, Any],
        List[_LatencySnapshot],
        List[_LatencySnapshot],
        List[_LatencySnapshot],
    ]:
        total = succeeded = failed = aborted = overflow_ops = req_bytes = resp_bytes = 0
        by_protocol: Dict[str, int] = {}
        by_target: Dict[str, int] = {}
        by_op_type: Dict[str, int] = {}
        errors_by_category: Dict[str, int] = {}
        netconf_rollbacks: Dict[str, int] = {}
        exec_snaps: List[_LatencySnapshot] = []
        conn_snaps: List[_LatencySnapshot] = []
        wire_snaps: List[_LatencySnapshot] = []

        def _fold(proto_k: str, tgt_display: str, b: _TargetOpStats, is_overflow: bool) -> None:
            nonlocal total, succeeded, failed, aborted, overflow_ops, req_bytes, resp_bytes
            total += b.total
            succeeded += b.succeeded
            failed += b.failed
            aborted += b.aborted
            if is_overflow:
                overflow_ops += b.total
            if b.total > 0:
                by_protocol[proto_k] = by_protocol.get(proto_k, 0) + b.total
                by_target[tgt_display] = by_target.get(tgt_display, 0) + b.total
            _merge_counts(by_op_type, b.by_op_type)
            _merge_counts(errors_by_category, b.errors_by_category)
            _merge_counts(netconf_rollbacks, b.netconf_rollbacks)
            req_bytes += b.request_bytes_total
            resp_bytes += b.response_bytes_total
            if b.execution_latency.count > 0:
                exec_snaps.append(b.execution_latency.copy_snapshot())
            if b.connect_latency.count > 0:
                conn_snaps.append(b.connect_latency.copy_snapshot())
            if b.wire_rpc_latency.count > 0:
                wire_snaps.append(b.wire_rpc_latency.copy_snapshot())

        for (owner_k, proto_k, tgt_k), b in epoch.op_buckets.items():
            if (
                (owner_filter is None or owner_k == owner_filter)
                and (norm_proto is None or proto_k == norm_proto)
                and (norm_target is None or tgt_k == norm_target)
            ):
                _fold(proto_k, tgt_k, b, is_overflow=False)

        for (owner_k, proto_k), b in epoch.overflow_buckets.items():
            if (
                (owner_filter is None or owner_k == owner_filter)
                and (norm_proto is None or proto_k == norm_proto)
                and (norm_target is None or norm_target == _OVERFLOW_KEY)
            ):
                _fold(proto_k, _OVERFLOW_KEY, b, is_overflow=True)

        evicted_total = (
            epoch.evicted_targets_total
            if owner_filter is None
            else epoch.evicted_targets_by_owner.get(owner_filter, 0)
        )
        fields = {
            "total": total,
            "succeeded": succeeded,
            "failed": failed,
            "aborted": aborted,
            "by_protocol": by_protocol,
            "by_target": by_target,
            "by_op_type": by_op_type,
            "errors_by_category": errors_by_category,
            "netconf_rollbacks": netconf_rollbacks,
            "request_bytes_total": req_bytes,
            "response_bytes_total": resp_bytes,
            "overflow_operations": overflow_ops,
            "evicted_targets_total": evicted_total,
        }
        return fields, exec_snaps, conn_snaps, wire_snaps

    def _snapshot_sessions_locked(
        self, epoch: _MetricsEpoch, owner_filter: Optional[str]
    ) -> Tuple[Dict[str, Any], List[_LatencySnapshot]]:
        active_by_proto: Dict[str, int] = {}
        locks_active = 0
        for owner_k, live_entry in self._live_sessions_by_owner.items():
            if owner_filter is not None and owner_k != owner_filter:
                continue
            for p_k, cnt in live_entry.active_by_protocol.items():
                if cnt > 0:
                    active_by_proto[p_k] = active_by_proto.get(p_k, 0) + cnt
            locks_active += live_entry.locks_active

        created_total = session_ops_total = idle_evictions = reclaims = reconnects = 0
        closed_by_reason: Dict[str, int] = {}
        hold_snaps: List[_LatencySnapshot] = []
        for owner_k, entry in epoch.session_counters_by_owner.items():
            if owner_filter is not None and owner_k != owner_filter:
                continue
            created_total += entry.created_total
            session_ops_total += entry.ops_total
            _merge_counts(closed_by_reason, entry.closed_by_reason)
            if entry.lock_hold_ms.count > 0:
                hold_snaps.append(entry.lock_hold_ms.copy_snapshot())
            idle_evictions += entry.idle_evictions_total
            reclaims += entry.orphaned_lock_reclaims_total
            reconnects += entry.reconnects_total

        fields = {
            "active_by_protocol": active_by_proto,
            "datastore_locks_active": locks_active,
            "created_total": created_total,
            "closed_by_reason": closed_by_reason,
            "operations_per_session_avg": (
                session_ops_total / created_total if created_total > 0 else 0.0
            ),
            "idle_evictions_total": idle_evictions,
            "orphaned_lock_reclaims_total": reclaims,
            "reconnects_total": reconnects,
        }
        return fields, hold_snaps

    def _snapshot_schemas_locked(
        self, epoch: _MetricsEpoch, owner_filter: Optional[str], is_global: bool
    ) -> Tuple[Dict[str, Any], List[_LatencySnapshot], Optional[_LatencySnapshot]]:
        val_passed = val_failed = 0
        val_snaps: List[_LatencySnapshot] = []
        for owner_k, entry in epoch.schema_stats_by_owner.items():
            if owner_filter is not None and owner_k != owner_filter:
                continue
            val_passed += entry.validations_passed
            val_failed += entry.validations_failed
            if entry.validation_latency.count > 0:
                val_snaps.append(entry.validation_latency.copy_snapshot())

        fields: Dict[str, Any] = {
            "validations_passed": val_passed,
            "validations_failed": val_failed,
            "cache_hits": dict(epoch.schema_cache_hits) if is_global else {},
            "cache_misses": dict(epoch.schema_cache_misses) if is_global else {},
            "profiles_loaded": self._schema_profiles_loaded if is_global else 0,
        }
        compile_snap = (
            epoch.schema_compile_latency.copy_snapshot()
            if is_global and epoch.schema_compile_latency.count > 0
            else None
        )
        return fields, val_snaps, compile_snap

    def _snapshot_runtime_locked(
        self, epoch: _MetricsEpoch, owner_filter: Optional[str], is_global: bool
    ) -> Tuple[Dict[str, int], Dict[str, int], Optional[_LatencySnapshot]]:
        if not is_global:
            return (
                dict(self._websocket_clients_by_owner.get(owner_filter, {})),
                {},
                None,
            )
        ws_clients: Dict[str, int] = {}
        for per_owner in self._websocket_clients_by_owner.values():
            _merge_counts(ws_clients, per_owner)
        worker_wait_snap = (
            epoch.worker_semaphore_wait.copy_snapshot()
            if epoch.worker_semaphore_wait.count > 0
            else None
        )
        return ws_clients, dict(self._worker_threads_active), worker_wait_snap

    @staticmethod
    def _filter_sub_dtos(
        dtos: Iterable[SubscriptionStatsDTO],
        *,
        norm_proto: Optional[str],
        norm_target: Optional[str],
        is_global: bool,
        owner_filter: Optional[str],
    ) -> List[SubscriptionStatsDTO]:
        return [
            dto
            for dto in dtos
            if (norm_proto is None or dto.protocol == norm_proto)
            and (norm_target is None or dto.target == norm_target)
            and (is_global or dto.owner_id == owner_filter)
        ]

    @staticmethod
    def _apply_live_session_gauges(
        sess_fields: Dict[str, Any],
        *,
        owner_filter: Optional[str],
        is_global: bool,
        live_sess_by_proto: Any,
        live_sess_by_owner: Any,
        live_locks: Any,
        live_locks_by_owner: Any,
    ) -> None:
        active_by_proto = sess_fields["active_by_protocol"]
        sess_active = sum(active_by_proto.values())
        locks_active = sess_fields["datastore_locks_active"]

        if is_global:
            if isinstance(live_sess_by_proto, dict):
                active_by_proto = {
                    k: int(v) for k, v in live_sess_by_proto.items() if int(v) > 0
                }
                sess_active = sum(active_by_proto.values())
            elif live_sess_by_proto is not None:
                sess_active = int(live_sess_by_proto)
            if live_locks is not None:
                locks_active = int(live_locks)
        else:
            if isinstance(live_sess_by_owner, dict):
                owner_live = live_sess_by_owner.get(owner_filter, {})
                active_by_proto = {
                    k: int(v) for k, v in owner_live.items() if int(v) > 0
                }
                sess_active = sum(active_by_proto.values())
            if isinstance(live_locks_by_owner, dict):
                locks_active = int(live_locks_by_owner.get(owner_filter, 0))

        sess_fields["active"] = sess_active
        sess_fields["active_by_protocol"] = active_by_proto
        sess_fields["datastore_locks_active"] = locks_active

    def snapshot(
        self,
        *,
        protocol: Optional[str] = None,
        target: Optional[str] = None,
        owner_id: Optional[str] = None,
        include_all_subscriptions: bool = True,
        scope: Optional[str] = None,
    ) -> StatsSnapshotDTO:
        """Builds an atomic, read-only StatsSnapshotDTO across all five domains."""
        norm_proto = protocol.strip().lower() if protocol else None
        norm_target = target.strip() if target else None
        is_global, scope_label, owner_filter = self._resolve_scope(
            scope, include_all_subscriptions, owner_id
        )

        # Phase 1: Read external gauge providers outside self._lock to avoid
        # lock-order inversion with DeviceSessionManager / SubscriptionService.
        live_subs_gauge = self._read_gauge("subscriptions_active")
        live_sess_by_proto = self._read_gauge("sessions_active")
        live_sess_by_owner = self._read_gauge("sessions_active_by_owner")
        live_locks = self._read_gauge("datastore_locks_active")
        live_locks_by_owner = self._read_gauge("datastore_locks_active_by_owner")
        live_profiles = self._read_gauge("schema_profiles_loaded")

        now_mono = self._clock()
        now_wall = float(self._wall_clock())

        # Phase 2: Shallow copy-out under self._lock (NO percentile sorting here).
        with self._lock:
            epoch = self._epoch
            gen = epoch.generation
            ops_fields, exec_snaps, conn_snaps, wire_snaps = self._snapshot_ops_locked(
                epoch, owner_filter, norm_proto, norm_target
            )
            active_dtos = [rec.to_dto(now_mono) for rec in self._active_subs.values()]
            closed_dtos = list(epoch.closed_subs.values())
            sess_fields, hold_snaps = self._snapshot_sessions_locked(epoch, owner_filter)
            schema_fields, val_snaps, compile_snap = self._snapshot_schemas_locked(
                epoch, owner_filter, is_global
            )
            ws_clients, worker_threads, worker_wait_snap = self._snapshot_runtime_locked(
                epoch, owner_filter, is_global
            )

        # Phase 3: Lock-free sorting, percentile computation, filtering, and DTO assembly
        ops_summary = OperationStatsSummaryDTO(
            **ops_fields,
            execution_latency=summarize_latency_buffers(exec_snaps),
            connect_latency=summarize_latency_buffers(conn_snaps),
            wire_rpc_latency=summarize_latency_buffers(wire_snaps),
            target_cardinality_limit=self._max_targets,
        )

        sub_filter_kw = dict(
            norm_proto=norm_proto,
            norm_target=norm_target,
            is_global=is_global,
            owner_filter=owner_filter,
        )
        active_subs = self._filter_sub_dtos(active_dtos, **sub_filter_kw)
        closed_subs = self._filter_sub_dtos(closed_dtos, **sub_filter_kw)
        subscriptions_active = (
            int(live_subs_gauge)
            if (
                live_subs_gauge is not None
                and is_global
                and norm_proto is None
                and norm_target is None
            )
            else len(active_subs)
        )

        self._apply_live_session_gauges(
            sess_fields,
            owner_filter=owner_filter,
            is_global=is_global,
            live_sess_by_proto=live_sess_by_proto,
            live_sess_by_owner=live_sess_by_owner,
            live_locks=live_locks,
            live_locks_by_owner=live_locks_by_owner,
        )

        if is_global:
            denom = sum(schema_fields["cache_hits"].values()) + sum(
                schema_fields["cache_misses"].values()
            )
            hit_ratio = (sum(schema_fields["cache_hits"].values()) / denom) if denom > 0 else 0.0
            if live_profiles is not None:
                schema_fields["profiles_loaded"] = int(live_profiles)
        else:
            hit_ratio = 0.0

        return StatsSnapshotDTO(
            generated_at_epoch=now_wall,
            reset_generation=gen,
            scope=scope_label,
            operations=ops_summary,
            subscriptions_active=subscriptions_active,
            subscriptions=active_subs + closed_subs,
            sessions=SessionStatsSummaryDTO(
                **sess_fields,
                datastore_lock_hold_ms=summarize_latency_buffers(hold_snaps),
            ),
            schemas=SchemaStatsSummaryDTO(
                **schema_fields,
                cache_hit_ratio=hit_ratio,
                validation_latency=summarize_latency_buffers(val_snaps),
                compile_latency=self._summarize_optional(compile_snap),
            ),
            runtime=RuntimeHealthStatsDTO(
                process_uptime_seconds=max(0.0, now_mono - self._started_mono),
                worker_threads_active=worker_threads,
                worker_semaphore_wait=self._summarize_optional(worker_wait_snap),
                websocket_clients_active=ws_clients,
            ),
        )

    def get_subscription_stats(
        self,
        subscription_id: str,
        *,
        owner_id: Optional[str] = None,
        is_admin: bool = False,
    ) -> SubscriptionStatsDTO:
        """Returns stats for one active or recently closed subscription with ownership check."""
        now_mono = self._clock()
        with self._lock:
            rec = self._active_subs.get(subscription_id)
            closed_dto = self._epoch.closed_subs.get(subscription_id) if rec is None else None

        dto = rec.to_dto(now_mono) if rec is not None else closed_dto
        if dto is None:
            raise SubscriptionNotFoundError(
                f"Subscription statistics for '{subscription_id}' not found."
            )
        if (
            not is_admin
            and owner_id is not None
            and _normalize_owner(dto.owner_id) != _normalize_owner(owner_id)
        ):
            raise PermissionDeniedError(
                f"Caller '{owner_id}' is not authorized to view stats for subscription '{subscription_id}'."
            )
        return dto


class StatsService:
    """Application Service Layer facade for querying and resetting runtime statistics."""

    def __init__(self, collector: Optional[StatsCollector] = None):
        self._collector = collector or StatsCollector()

    @property
    def collector(self) -> StatsCollector:
        return self._collector

    def get_snapshot(
        self,
        *,
        protocol: Optional[str] = None,
        target: Optional[str] = None,
        owner_id: Optional[str] = None,
        include_all_subscriptions: bool = True,
        scope: Optional[str] = None,
    ) -> StatsSnapshotDTO:
        return self._collector.snapshot(
            protocol=protocol,
            target=target,
            owner_id=owner_id,
            include_all_subscriptions=include_all_subscriptions,
            scope=scope,
        )

    def get_subscription_stats(
        self,
        subscription_id: str,
        *,
        owner_id: Optional[str] = None,
        is_admin: bool = False,
    ) -> SubscriptionStatsDTO:
        return self._collector.get_subscription_stats(
            subscription_id,
            owner_id=owner_id,
            is_admin=is_admin,
        )

    def reset(self) -> float:
        return self._collector.reset()
