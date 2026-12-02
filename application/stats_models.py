# -*- coding: utf-8 -*-
"""
Internal statistics primitives, bounded buffers, epoch state containers, and helpers
for `application.stats`.
"""

from __future__ import annotations

from collections import OrderedDict, deque
from dataclasses import dataclass, field
import math
import threading
import time
from typing import Callable, Dict, Iterable, List, Optional, Tuple, Union

from application.dto import LatencySummaryDTO, SubscriptionStatsDTO

_OVERFLOW_KEY = "_overflow"
_UNOWNED_OWNER = "__unowned__"


def _normalize_owner(owner_id: Optional[str]) -> str:
    if isinstance(owner_id, str):
        cleaned = owner_id.strip()
        if cleaned:
            return cleaned
    return _UNOWNED_OWNER


def _percentile_nearest_rank(sorted_vals: List[float], q: float) -> float:
    n = len(sorted_vals)
    if n == 0:
        return 0.0
    idx = max(0, min(n - 1, math.ceil(q * n) - 1))
    return sorted_vals[idx]


@dataclass(frozen=True)
class _LatencySnapshot:
    """Immutable copy of latency buffer state for lock-free percentile sorting."""

    count: int
    total_sum: float
    min_val: Optional[float]
    max_val: Optional[float]
    samples: List[float]


class _LatencyBuffer:
    """Bounded ring buffer storing recent latency observations in O(1) per write."""

    def __init__(self, maxlen: int = 1000):
        self.maxlen = max(1, int(maxlen))
        self.samples: deque[float] = deque(maxlen=self.maxlen)
        self.count: int = 0
        self.total_sum: float = 0.0
        self.min_val: Optional[float] = None
        self.max_val: Optional[float] = None

    def observe(self, value_ms: float) -> None:
        val = max(0.0, float(value_ms))
        self.samples.append(val)
        self.count += 1
        self.total_sum += val
        if self.min_val is None or val < self.min_val:
            self.min_val = val
        if self.max_val is None or val > self.max_val:
            self.max_val = val

    def merge_from(self, other: "_LatencyBuffer") -> None:
        if other.count == 0:
            return
        self.count += other.count
        self.total_sum += other.total_sum
        if other.min_val is not None and (self.min_val is None or other.min_val < self.min_val):
            self.min_val = other.min_val
        if other.max_val is not None and (self.max_val is None or other.max_val > self.max_val):
            self.max_val = other.max_val
        self.samples.extend(other.samples)

    def copy_snapshot(self) -> _LatencySnapshot:
        return _LatencySnapshot(
            count=self.count,
            total_sum=self.total_sum,
            min_val=self.min_val,
            max_val=self.max_val,
            samples=list(self.samples),
        )

    def summary(self) -> LatencySummaryDTO:
        return summarize_latency_buffers((self,))


def summarize_latency_buffers(
    buffers: Iterable[Union[_LatencyBuffer, _LatencySnapshot]],
) -> LatencySummaryDTO:
    """Computes a LatencySummaryDTO across one or more _LatencyBuffer/_LatencySnapshot instances."""
    total_count = 0
    total_sum = 0.0
    min_val: Optional[float] = None
    max_val: Optional[float] = None
    merged_samples: List[float] = []

    for buf in buffers:
        if buf.count == 0:
            continue
        total_count += buf.count
        total_sum += buf.total_sum
        if buf.min_val is not None and (min_val is None or buf.min_val < min_val):
            min_val = buf.min_val
        if buf.max_val is not None and (max_val is None or buf.max_val > max_val):
            max_val = buf.max_val
        merged_samples.extend(buf.samples)

    if total_count == 0:
        return LatencySummaryDTO()

    sorted_vals = sorted(merged_samples)
    return LatencySummaryDTO(
        count=total_count,
        min_ms=min_val if min_val is not None else 0.0,
        avg_ms=total_sum / total_count,
        p50_ms=_percentile_nearest_rank(sorted_vals, 0.50),
        p95_ms=_percentile_nearest_rank(sorted_vals, 0.95),
        p99_ms=_percentile_nearest_rank(sorted_vals, 0.99),
        max_ms=max_val if max_val is not None else 0.0,
    )


class _SlidingRateCounter:
    """Fixed-size ring of 1-second buckets for O(1) sliding-window event rate."""

    def __init__(self, window_seconds: int = 10, clock: Callable[[], float] = time.perf_counter):
        self._window = max(1, int(window_seconds))
        self._clock = clock
        self._buckets: List[int] = [0] * self._window
        self._bucket_ts: List[int] = [-1] * self._window

    def increment(self, count: int = 1) -> None:
        sec = math.floor(self._clock())
        idx = sec % self._window
        if self._bucket_ts[idx] != sec:
            self._bucket_ts[idx] = sec
            self._buckets[idx] = 0
        self._buckets[idx] += count

    def rate_eps(self, start_mono: float) -> float:
        now = self._clock()
        sec = math.floor(now)
        cutoff = sec - self._window
        total = 0
        for idx in range(self._window):
            ts = self._bucket_ts[idx]
            if cutoff < ts <= sec:
                total += self._buckets[idx]
        uptime = max(0.0, now - start_mono)
        denom = min(max(uptime, 1.0), float(self._window))
        return total / denom

    def reset(self) -> None:
        for idx in range(self._window):
            self._buckets[idx] = 0
            self._bucket_ts[idx] = -1


@dataclass
class _TargetOpStats:
    """Per-(owner, protocol, target) operation counters and latency buffers."""

    max_latency_samples: int = 1000
    total: int = 0
    succeeded: int = 0
    failed: int = 0
    aborted: int = 0
    by_op_type: Dict[str, int] = field(default_factory=dict)
    errors_by_category: Dict[str, int] = field(default_factory=dict)
    netconf_rollbacks: Dict[str, int] = field(default_factory=dict)
    request_bytes_total: int = 0
    response_bytes_total: int = 0
    execution_latency: _LatencyBuffer = field(init=False)
    connect_latency: _LatencyBuffer = field(init=False)
    wire_rpc_latency: _LatencyBuffer = field(init=False)

    def __post_init__(self) -> None:
        self.execution_latency = _LatencyBuffer(self.max_latency_samples)
        self.connect_latency = _LatencyBuffer(self.max_latency_samples)
        self.wire_rpc_latency = _LatencyBuffer(self.max_latency_samples)

    def merge_from(self, other: "_TargetOpStats") -> None:
        self.total += other.total
        self.succeeded += other.succeeded
        self.failed += other.failed
        self.aborted += other.aborted
        for op_k, cnt in other.by_op_type.items():
            self.by_op_type[op_k] = self.by_op_type.get(op_k, 0) + cnt
        for cat_k, cnt in other.errors_by_category.items():
            self.errors_by_category[cat_k] = self.errors_by_category.get(cat_k, 0) + cnt
        for rb_k, cnt in other.netconf_rollbacks.items():
            self.netconf_rollbacks[rb_k] = self.netconf_rollbacks.get(rb_k, 0) + cnt
        self.request_bytes_total += other.request_bytes_total
        self.response_bytes_total += other.response_bytes_total
        self.execution_latency.merge_from(other.execution_latency)
        self.connect_latency.merge_from(other.connect_latency)
        self.wire_rpc_latency.merge_from(other.wire_rpc_latency)


@dataclass
class _SessionLiveGauge:
    """Per-owner live active session and datastore lock gauges preserved across resets."""

    active_by_protocol: Dict[str, int] = field(default_factory=dict)
    locks_active: int = 0


@dataclass
class _SessionOwnerCounters:
    """Per-owner cumulative session and lock metrics scoped to a metrics epoch."""

    max_latency_samples: int = 1000
    created_total: int = 0
    ops_total: int = 0
    closed_by_reason: Dict[str, int] = field(default_factory=dict)
    lock_hold_ms: _LatencyBuffer = field(init=False)
    idle_evictions_total: int = 0
    orphaned_lock_reclaims_total: int = 0
    reconnects_total: int = 0

    def __post_init__(self) -> None:
        self.lock_hold_ms = _LatencyBuffer(self.max_latency_samples)


@dataclass
class _SchemaOwnerStats:
    """Per-owner schema validation metrics scoped to a metrics epoch."""

    max_latency_samples: int = 1000
    validations_passed: int = 0
    validations_failed: int = 0
    validation_latency: _LatencyBuffer = field(init=False)

    def __post_init__(self) -> None:
        self.validation_latency = _LatencyBuffer(self.max_latency_samples)


class _SubscriptionRecord:
    """Per-subscription isolated stats protected by its own fine-grained lock."""

    def __init__(
        self,
        *,
        subscription_id: str,
        protocol: str,
        delivery_mode: str,
        target: str,
        owner_id: Optional[str],
        start_mono: float,
        rate_window_seconds: int,
        clock: Callable[[], float],
    ):
        self.lock = threading.Lock()
        self.subscription_id = subscription_id
        self.protocol = protocol
        self.delivery_mode = delivery_mode
        self.target = target
        self.owner_id = owner_id
        self.start_mono = start_mono
        self.active = True
        self.events_by_kind: Dict[str, int] = {}
        self.events_total: int = 0
        self.rate_counter = _SlidingRateCounter(window_seconds=rate_window_seconds, clock=clock)
        self.time_to_first_event_ms: Optional[float] = None
        self.time_to_sync_ms: Optional[float] = None
        self.queue_depth_current: int = 0
        self.queue_depth_peak: int = 0
        self.events_dropped: Dict[str, int] = {}
        self.poll_triggers_total: int = 0
        self.disconnect_reason: Optional[str] = None

    def reset_cumulative(self) -> None:
        """Resets cumulative subscription counters while keeping live active/depth gauges."""
        with self.lock:
            self.events_total = 0
            self.events_by_kind.clear()
            self.events_dropped.clear()
            self.poll_triggers_total = 0
            self.rate_counter.reset()
            self.queue_depth_peak = self.queue_depth_current

    def _to_dto_unsafe(self, now_mono: float) -> SubscriptionStatsDTO:
        uptime = max(0.0, now_mono - self.start_mono)
        return SubscriptionStatsDTO(
            subscription_id=self.subscription_id,
            protocol=self.protocol,
            delivery_mode=self.delivery_mode,
            target=self.target,
            owner_id=self.owner_id,
            active=self.active,
            uptime_seconds=uptime,
            events_by_kind=dict(self.events_by_kind),
            events_total=self.events_total,
            event_rate_eps=self.rate_counter.rate_eps(self.start_mono),
            time_to_first_event_ms=self.time_to_first_event_ms,
            time_to_sync_ms=self.time_to_sync_ms,
            queue_depth_current=self.queue_depth_current,
            queue_depth_peak=self.queue_depth_peak,
            events_dropped=dict(self.events_dropped),
            poll_triggers_total=self.poll_triggers_total,
            disconnect_reason=self.disconnect_reason,
        )

    def to_dto(self, now_mono: float) -> SubscriptionStatsDTO:
        with self.lock:
            return self._to_dto_unsafe(now_mono)

    def mark_ended_and_to_dto(self, reason: str, now_mono: float) -> SubscriptionStatsDTO:
        with self.lock:
            self.active = False
            self.disconnect_reason = (reason or "client_stopped").strip().lower()
            self.queue_depth_current = 0
            return self._to_dto_unsafe(now_mono)


class _MetricsEpoch:
    """
    Swappable container holding all resettable cumulative statistics across the five domains.

    Live active gauges (`_active_subs`, `_live_sessions_by_owner`, `_schema_profiles_loaded`,
    `_worker_threads_active`, `_websocket_clients_by_owner`) live on `StatsCollector` directly
    so `reset()` swaps the epoch atomically without disturbing active state.
    """

    def __init__(self, *, generation: int = 0, max_latency_samples: int = 1000):
        self.generation: int = generation
        self.max_latency_samples: int = max_latency_samples

        # Domain A: RPC & pipeline operations (LRU-bounded per-(owner, protocol, target))
        self.op_buckets: "OrderedDict[Tuple[str, str, str], _TargetOpStats]" = OrderedDict()
        self.overflow_buckets: Dict[Tuple[str, str], _TargetOpStats] = {}
        self.evicted_targets_total: int = 0
        self.evicted_targets_by_owner: Dict[str, int] = {}

        # Domain B: Recently closed subscription summaries
        self.closed_subs: "OrderedDict[str, SubscriptionStatsDTO]" = OrderedDict()

        # Domain C: Cumulative session & datastore lock metrics (partitioned by owner_id)
        self.session_counters_by_owner: Dict[str, _SessionOwnerCounters] = {}

        # Domain D: Schema validations & cache access / compilation stats
        self.schema_stats_by_owner: Dict[str, _SchemaOwnerStats] = {}
        self.schema_cache_hits: Dict[str, int] = {}
        self.schema_cache_misses: Dict[str, int] = {}
        self.schema_compile_latency = _LatencyBuffer(max_latency_samples)

        # Domain E: Runtime semaphore wait latency
        self.worker_semaphore_wait = _LatencyBuffer(max_latency_samples)
