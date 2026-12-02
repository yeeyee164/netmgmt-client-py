# -*- coding: utf-8 -*-
"""
Per-execution scoped metrics tracker (`ExecutionStatsScope`) and multi-run
aggregator (`aggregate_execution_stats`) for `application.stats`.
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any, Callable, Dict, List, Optional, Sequence

from application.dto import ExecutionStatsDTO, ExecutionStepStatsDTO

if TYPE_CHECKING:
    from application.stats import StatsCollector


class ExecutionStatsScope:
    """
    Per-execution StatsRecorder scope.

    Accumulates per-run step timings, payload sizes, validation status, and rollbacks
    for attachment to `ExecutionResultDTO.stats`, while forwarding all observations
    to the parent `StatsCollector` for runtime aggregates.
    """

    def __init__(
        self,
        *,
        parent: Optional[StatsCollector],
        protocol: str,
        target: str,
        request_id: Optional[str] = None,
        owner_id: Optional[str] = None,
        connection_reused: bool = False,
        clock: Callable[[], float] = time.perf_counter,
    ):
        self._parent = parent
        self._protocol = (protocol or "unknown").strip().lower()
        self._target = (target or "unknown").strip() or "unknown"
        self._request_id = request_id
        self._owner_id = owner_id
        self._connection_reused = connection_reused
        self._clock = clock
        self._start_mono = self._clock()

        self._connect_duration_ms: float = 0.0
        self._validation_duration_ms: float = 0.0
        self._validation_passed: Optional[bool] = None
        self._operations_total: int = 0
        self._operations_succeeded: int = 0
        self._operations_failed: int = 0
        self._operations_aborted: int = 0
        self._request_payload_bytes: int = 0
        self._response_payload_bytes: int = 0
        self._rollbacks: Dict[str, int] = {}
        self._steps: List[ExecutionStepStatsDTO] = []

    def _forward(self, method_name: str, *args: Any, **kwargs: Any) -> None:
        if self._parent is not None:
            getattr(self._parent, method_name)(*args, **kwargs)

    def _forward_owned(
        self,
        method_name: str,
        *args: Any,
        owner_id: Optional[str] = None,
        **kwargs: Any,
    ) -> None:
        self._forward(
            method_name,
            *args,
            owner_id=owner_id if owner_id is not None else self._owner_id,
            **kwargs,
        )

    def record_connect(
        self,
        protocol: str,
        target: str,
        duration_ms: float,
        reused: bool = False,
        owner_id: Optional[str] = None,
    ) -> None:
        if reused:
            self._connection_reused = True
        else:
            self._connect_duration_ms += max(0.0, float(duration_ms))
        self._forward_owned(
            "record_connect", protocol, target, duration_ms, reused=reused, owner_id=owner_id
        )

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
        step_idx = len(self._steps)
        self._operations_total += 1
        if success:
            self._operations_succeeded += 1
        else:
            self._operations_failed += 1
        req_b = max(0, int(request_bytes))
        resp_b = max(0, int(response_bytes))
        self._request_payload_bytes += req_b
        self._response_payload_bytes += resp_b
        self._steps.append(
            ExecutionStepStatsDTO(
                step_index=step_idx,
                op_type=op_type,
                success=success,
                aborted=False,
                duration_ms=max(0.0, float(duration_ms)),
                wire_rpc_ms=max(0.0, float(wire_rpc_ms)) if wire_rpc_ms is not None else None,
                request_bytes=req_b,
                response_bytes=resp_b,
                path_count=max(0, int(path_count)),
                error_category=error_category,
                error_code=error_code,
            )
        )
        self._forward_owned(
            "record_operation_step",
            protocol=protocol,
            target=target,
            op_type=op_type,
            success=success,
            duration_ms=duration_ms,
            wire_rpc_ms=wire_rpc_ms,
            request_bytes=req_b,
            response_bytes=resp_b,
            path_count=path_count,
            error_category=error_category,
            error_code=error_code,
            owner_id=owner_id,
        )

    def record_operation_aborted(
        self,
        protocol: str,
        target: str,
        op_type: str,
        owner_id: Optional[str] = None,
    ) -> None:
        step_idx = len(self._steps)
        self._operations_aborted += 1
        self._steps.append(
            ExecutionStepStatsDTO(
                step_index=step_idx,
                op_type=op_type,
                success=False,
                aborted=True,
                duration_ms=0.0,
            )
        )
        self._forward_owned(
            "record_operation_aborted", protocol, target, op_type, owner_id=owner_id
        )

    def record_netconf_rollback(
        self, target: str, action: str, owner_id: Optional[str] = None
    ) -> None:
        act = (action or "unknown").strip().lower()
        self._rollbacks[act] = self._rollbacks.get(act, 0) + 1
        self._forward_owned("record_netconf_rollback", target, action, owner_id=owner_id)

    def record_schema_validation(
        self,
        protocol: str,
        passed: bool,
        duration_ms: float,
        owner_id: Optional[str] = None,
    ) -> None:
        self._validation_duration_ms += max(0.0, float(duration_ms))
        if self._validation_passed is None:
            self._validation_passed = passed
        elif not passed:
            self._validation_passed = False
        self._forward_owned(
            "record_schema_validation", protocol, passed, duration_ms, owner_id=owner_id
        )

    def record_schema_cache_access(self, hit: bool, layer_or_source: str) -> None:
        self._forward("record_schema_cache_access", hit, layer_or_source)

    def record_schema_context_compiled(
        self, profile_id: str, duration_ms: float, loaded_profiles_count: int
    ) -> None:
        self._forward(
            "record_schema_context_compiled", profile_id, duration_ms, loaded_profiles_count
        )

    def record_subscription_started(
        self,
        subscription_id: str,
        protocol: str,
        delivery_mode: str,
        target: str,
        owner_id: Optional[str] = None,
    ) -> None:
        self._forward_owned(
            "record_subscription_started",
            subscription_id,
            protocol,
            delivery_mode,
            target,
            owner_id=owner_id,
        )

    def record_subscription_event(
        self,
        subscription_id: str,
        protocol: str,
        target: str,
        event_kind: str,
        payload_bytes: int = 0,
    ) -> None:
        self._forward(
            "record_subscription_event",
            subscription_id,
            protocol,
            target,
            event_kind,
            payload_bytes=payload_bytes,
        )

    def record_subscription_sync(self, subscription_id: str, elapsed_ms: float) -> None:
        self._forward("record_subscription_sync", subscription_id, elapsed_ms)

    def record_subscription_poll(self, subscription_id: str) -> None:
        self._forward("record_subscription_poll", subscription_id)

    def record_subscription_queue_depth(self, subscription_id: str, depth: int) -> None:
        self._forward("record_subscription_queue_depth", subscription_id, depth)

    def record_subscription_drop(self, subscription_id: str, reason: str) -> None:
        self._forward("record_subscription_drop", subscription_id, reason)

    def record_subscription_ended(
        self, subscription_id: str, protocol: str, target: str, reason: str
    ) -> None:
        self._forward("record_subscription_ended", subscription_id, protocol, target, reason)

    def record_session_opened(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned("record_session_opened", protocol, target, owner_id=owner_id)

    def record_session_closed(
        self, protocol: str, target: str, reason: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned(
            "record_session_closed", protocol, target, reason, owner_id=owner_id
        )

    def record_session_operation(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned("record_session_operation", protocol, target, owner_id=owner_id)

    def record_session_reconnect(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned("record_session_reconnect", protocol, target, owner_id=owner_id)

    def record_session_idle_eviction(
        self, protocol: str, target: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned("record_session_idle_eviction", protocol, target, owner_id=owner_id)

    def record_datastore_lock_acquired(
        self, target: str, datastore: str, owner_id: Optional[str] = None
    ) -> None:
        self._forward_owned(
            "record_datastore_lock_acquired", target, datastore, owner_id=owner_id
        )

    def record_datastore_lock_released(
        self,
        target: str,
        datastore: str,
        hold_ms: float,
        reclaimed: bool = False,
        owner_id: Optional[str] = None,
    ) -> None:
        self._forward_owned(
            "record_datastore_lock_released",
            target,
            datastore,
            hold_ms,
            reclaimed=reclaimed,
            owner_id=owner_id,
        )

    def finalize(self, *, total_duration_ms: Optional[float] = None) -> ExecutionStatsDTO:
        elapsed_ms = (
            max(0.0, float(total_duration_ms))
            if total_duration_ms is not None
            else max(0.0, (self._clock() - self._start_mono) * 1000.0)
        )
        self._forward_owned("record_execution_duration", self._protocol, self._target, elapsed_ms)
        return ExecutionStatsDTO(
            protocol=self._protocol,
            target=self._target,
            request_id=self._request_id,
            total_duration_ms=elapsed_ms,
            connect_duration_ms=self._connect_duration_ms,
            connection_reused=self._connection_reused,
            validation_duration_ms=self._validation_duration_ms,
            validation_passed=self._validation_passed,
            operations_total=self._operations_total,
            operations_succeeded=self._operations_succeeded,
            operations_failed=self._operations_failed,
            operations_aborted=self._operations_aborted,
            request_payload_bytes=self._request_payload_bytes,
            response_payload_bytes=self._response_payload_bytes,
            rollbacks=dict(self._rollbacks),
            steps=list(self._steps),
        )


def aggregate_execution_stats(
    stats_list: Sequence[ExecutionStatsDTO],
    *,
    request_id: Optional[str] = None,
) -> Optional[ExecutionStatsDTO]:
    """Combines multiple per-repetition ExecutionStatsDTOs (e.g. `times > 1`) into one."""
    valid = [s for s in stats_list if s is not None]
    if not valid:
        return None
    if len(valid) == 1:
        return valid[0]

    combined_rollbacks: Dict[str, int] = {}
    combined_steps: List[ExecutionStepStatsDTO] = []
    val_passed: Optional[bool] = None
    step_idx = 0

    for item in valid:
        for k, v in item.rollbacks.items():
            combined_rollbacks[k] = combined_rollbacks.get(k, 0) + v
        if item.validation_passed is not None:
            val_passed = (
                item.validation_passed
                if val_passed is None
                else (val_passed and item.validation_passed)
            )
        for st in item.steps:
            combined_steps.append(
                ExecutionStepStatsDTO(
                    step_index=step_idx,
                    op_type=st.op_type,
                    success=st.success,
                    aborted=st.aborted,
                    duration_ms=st.duration_ms,
                    wire_rpc_ms=st.wire_rpc_ms,
                    request_bytes=st.request_bytes,
                    response_bytes=st.response_bytes,
                    path_count=st.path_count,
                    error_category=st.error_category,
                    error_code=st.error_code,
                )
            )
            step_idx += 1

    return ExecutionStatsDTO(
        protocol=valid[0].protocol,
        target=valid[0].target,
        request_id=request_id or valid[0].request_id,
        total_duration_ms=sum(s.total_duration_ms for s in valid),
        connect_duration_ms=sum(s.connect_duration_ms for s in valid),
        connection_reused=all(s.connection_reused for s in valid),
        validation_duration_ms=sum(s.validation_duration_ms for s in valid),
        validation_passed=val_passed,
        operations_total=sum(s.operations_total for s in valid),
        operations_succeeded=sum(s.operations_succeeded for s in valid),
        operations_failed=sum(s.operations_failed for s in valid),
        operations_aborted=sum(s.operations_aborted for s in valid),
        request_payload_bytes=sum(s.request_payload_bytes for s in valid),
        response_payload_bytes=sum(s.response_payload_bytes for s in valid),
        rollbacks=combined_rollbacks,
        steps=combined_steps,
    )
