# -*- coding: utf-8 -*-
"""
Presentation Layer CLI Execution Runners.
Bridges CLI/YAML ParsedConfig and OutputHandlers with the Application Service Layer
(DeviceOperationService and SubscriptionService).
"""

import logging
import queue
import threading
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

from application.devices import DeviceRegistryService
from application.dto import (
    ExecutionRequestDTO,
    ExecutionResultDTO,
    StepResultDTO,
    SubscriptionStatsDTO,
    expand_request_repetitions,
)
from application.operations import DeviceOperationService
from application.stats import StatsCollector, StatsService
from application.subscriptions import SubscriptionService
from cli.stats_formatter import write_cli_stats
from config.model import OutputConfig, OutputFormat, OutputType
from modules.output import OutputHandler

logger = logging.getLogger(__name__)


class _RoutedQueue:
    """Queue proxy tagging emitted events with target-specific OutputHandlers."""

    def __init__(self, inner: queue.Queue, routed_handlers: Sequence[OutputHandler]):
        self._inner = inner
        self._handlers = list(routed_handlers)

    def put(self, item: Any, *args: Any, **kwargs: Any) -> Any:
        if isinstance(item, dict):
            item = dict(item)
            item["_routed_handlers"] = self._handlers
        return self._inner.put(item, *args, **kwargs)

    def put_nowait(self, item: Any) -> Any:
        if isinstance(item, dict):
            item = dict(item)
            item["_routed_handlers"] = self._handlers
        return self._inner.put_nowait(item)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)


class CLIStreamRunner:
    """
    Presentation-layer streaming telemetry runner for CLI sessions.
    Consumes events from SubscriptionService, routes to OutputHandlers,
    manages interactive gNMI POLL prompts, and handles Ctrl+C shutdown.
    """

    def __init__(
        self,
        subscription_service: Optional[SubscriptionService] = None,
        device_registry: Optional[DeviceRegistryService] = None,
        stats_collector: Optional[StatsCollector] = None,
    ):
        self.stats_collector = stats_collector
        self.subscription_service = subscription_service or SubscriptionService(
            device_registry=device_registry,
            stats_recorder=stats_collector,
        )
        self.data_queue: queue.Queue = queue.Queue(maxsize=1000)
        self.stream_errors: List[dict] = []
        self.last_subscription_stats: List[SubscriptionStatsDTO] = []

    def run(
        self,
        requests: Sequence[ExecutionRequestDTO],
        output_handlers: Optional[Sequence[OutputHandler]] = None,
        request_handlers: Optional[Sequence[Sequence[OutputHandler]]] = None,
    ) -> List[str]:
        """
        Starts streaming subscriptions for the given requests and blocks until completion
        or KeyboardInterrupt, routing received telemetry events to output_handlers
        (or per-request `request_handlers` when specified).
        """
        self.stream_errors = []
        self.last_subscription_stats = []
        expanded_requests = expand_request_repetitions(requests)

        if not expanded_requests:
            logger.error("[CLIStreamRunner] No valid subscription requests to start. Exiting.")
            return []

        expanded_req_handlers: Optional[List[List[OutputHandler]]] = None
        if request_handlers is not None and len(request_handlers) == len(requests):
            expanded_req_handlers = []
            for req, r_handlers in zip(requests, request_handlers):
                repeat = max(getattr(req, "times", 1), 1)
                for _ in range(repeat):
                    expanded_req_handlers.append(list(r_handlers))

        logger.info(f"[CLIStreamRunner] Starting {len(expanded_requests)} concurrent streaming sessions...")

        sub_ids: List[str] = []
        for idx, req in enumerate(expanded_requests):
            target_queue: Any = (
                _RoutedQueue(self.data_queue, expanded_req_handlers[idx])
                if expanded_req_handlers is not None
                else self.data_queue
            )
            sid = self.subscription_service.start_subscription(
                request=req,
                shared_queue=target_queue,
            )
            sub_ids.append(sid)

        poll_sub_ids = [
            sid for sid in sub_ids if self.subscription_service.is_poll_subscription(sid)
        ]
        if poll_sub_ids:
            controller_t = threading.Thread(
                target=self._interactive_poll_controller,
                args=(poll_sub_ids,),
                daemon=True,
            )
            controller_t.start()

        handlers = list(output_handlers) if output_handlers else []

        try:
            while self.subscription_service.has_active_threads() or not self.data_queue.empty():
                try:
                    message = self.data_queue.get(timeout=1.0)
                    routed_handlers = message.pop("_routed_handlers", None) if isinstance(message, dict) else None
                    if message.get("error") is not None:
                        self.stream_errors.append(message)
                    logger.debug(
                        f"\n--- [Telemetry from Session: {message.get('session_id')} | "
                        f"Target: {message.get('target')}] ---"
                    )
                    target_handlers = routed_handlers if routed_handlers is not None else handlers
                    for handler in target_handlers:
                        handler.write(message)
                    self.data_queue.task_done()
                except queue.Empty:
                    if not self.subscription_service.has_active_threads():
                        break
                    continue
        except KeyboardInterrupt:
            logger.info("\n[CLIStreamRunner] Ctrl+C Detected! Initiating graceful shutdown...")
        finally:
            self.subscription_service.stop_all()
            if self.stats_collector is not None:
                stats_svc = StatsService(self.stats_collector)
                for sid in sub_ids:
                    try:
                        self.last_subscription_stats.append(
                            stats_svc.get_subscription_stats(sid, is_admin=True)
                        )
                    except Exception:
                        pass
            logger.info("[CLIStreamRunner] All streaming sessions cleanly terminated. Goodbye!")

        return sub_ids

    def _interactive_poll_controller(self, poll_sub_ids: List[str]) -> None:
        """Interactive background CLI controller for triggering ON_DEMAND (poll) subscriptions."""
        time.sleep(2)

        while True:
            print("\n" + "=" * 40)
            print(" Interactive POLL Controller")
            print("=" * 40)
            infos = []
            for idx, sid in enumerate(poll_sub_ids):
                try:
                    info = self.subscription_service.get_subscription_info(sid)
                    infos.append(info)
                    print(
                        f"  [{idx}] {info['session_id']} - {info['target']} ({info['subscription_name']})"
                    )
                except Exception:
                    continue

            if not infos:
                break

            try:
                choice = (
                    input("\nType a session index to trigger, 'all', or press Enter to refresh: ")
                    .strip()
                    .lower()
                )
                if choice == "all":
                    for info in infos:
                        self.subscription_service.send_command(info["subscription_id"], "poll")
                        print(f"-> Sent POLL to {info['session_id']}")
                elif choice.isdigit():
                    idx = int(choice)
                    if 0 <= idx < len(infos):
                        target_info = infos[idx]
                        self.subscription_service.send_command(target_info["subscription_id"], "poll")
                        print(f"-> Sent POLL to {target_info['session_id']}")
                    else:
                        print("Invalid index.")
            except EOFError:
                break
            except KeyboardInterrupt:
                break


class CLIApplicationRunner:
    """
    Top-level presentation runner for CLI and YAML execution pipelines.
    Routes ParsedConfig requests to DeviceOperationService and SubscriptionService
    while managing OutputHandler lifecycles.
    """

    @staticmethod
    def is_stream_request(req: ExecutionRequestDTO) -> bool:
        return any(step.op_type.lower().strip() == "subscribe" for step in req.operations)

    @staticmethod
    def is_unary_request(req: ExecutionRequestDTO) -> bool:
        return bool(req.operations) and not CLIApplicationRunner.is_stream_request(req)

    @staticmethod
    def write_results(
        results: Sequence[ExecutionResultDTO],
        output_handlers: Optional[Sequence[OutputHandler]] = None,
        result_handlers: Optional[Sequence[Sequence[OutputHandler]]] = None,
    ) -> None:
        """
        Formats and writes structured ExecutionResultDTOs to presentation OutputHandlers.
        Owns CLI/file output routing exclusively in the presentation layer (ADR-002).
        """
        if not results or (not output_handlers and not result_handlers):
            return
        for idx, res in enumerate(results):
            target_handlers = (
                result_handlers[idx]
                if result_handlers is not None and idx < len(result_handlers)
                else (output_handlers or ())
            )
            for step in res.results:
                if step.op_type == "error" and not step.success:
                    continue
                item = {
                    "target": res.target,
                    "protocol": res.protocol,
                    "rpc": step.op_type,
                    "data": step.data if step.success else step.error,
                }
                if step.op_id:
                    item["op_id"] = step.op_id
                if not step.success and step.error:
                    item["error"] = step.error
                for handler in target_handlers:
                    handler.write(item)

    @staticmethod
    def execute(cfg: Any) -> List[ExecutionResultDTO]:
        """
        Executes all unary and streaming requests in ParsedConfig via the Application Service Layer.
        """
        from cli.adapters import session_to_execution_request

        output_cfgs = list(getattr(cfg, "outputs", []) or [])
        requests: List[ExecutionRequestDTO] = list(getattr(cfg, "requests", []) or [])
        if not requests and getattr(cfg, "sessions", None):
            requests = [session_to_execution_request(s) for s in cfg.sessions]

        session_outputs: List[Tuple[str, ...]] = list(getattr(cfg, "session_outputs", []) or [])
        has_per_request_routing = bool(session_outputs) and len(session_outputs) == len(requests)

        if has_per_request_routing:
            referenced_names = {name for names in session_outputs for name in names}
            has_unscoped = any(not names for names in session_outputs)
            handlers_by_name: Dict[str, OutputHandler] = {}
            all_handlers: List[OutputHandler] = []
            for out_cfg in output_cfgs:
                if out_cfg.name in referenced_names:
                    h = OutputHandler(out_cfg)
                    handlers_by_name[out_cfg.name] = h
                    all_handlers.append(h)

            default_handler: Optional[OutputHandler] = None
            if has_unscoped:
                default_handler = OutputHandler(
                    OutputConfig(format=OutputFormat.JSON, output_type=OutputType.STDOUT)
                )
                all_handlers.append(default_handler)

            def _resolve_handlers(names: Tuple[str, ...]) -> List[OutputHandler]:
                if not names:
                    return [default_handler] if default_handler is not None else []
                return [handlers_by_name[n] for n in names if n in handlers_by_name]

            req_handlers_all: List[List[OutputHandler]] = [_resolve_handlers(names) for names in session_outputs]
            handlers = all_handlers
        else:
            handlers = [OutputHandler(out_cfg) for out_cfg in output_cfgs]
            req_handlers_all = [handlers for _ in requests]

        device_registry: Optional[DeviceRegistryService] = getattr(cfg, "device_registry", None)
        stats_enabled = bool(getattr(cfg, "stats", False))
        stats_format = str(getattr(cfg, "stats_format", "table") or "table")
        stats_file = getattr(cfg, "stats_file", None)
        collector = StatsCollector() if (stats_enabled or stats_file) else None

        unary_pairs = [
            (r, h_list)
            for r, h_list in zip(requests, req_handlers_all)
            if CLIApplicationRunner.is_unary_request(r)
        ]
        stream_pairs = [
            (r, h_list)
            for r, h_list in zip(requests, req_handlers_all)
            if CLIApplicationRunner.is_stream_request(r)
        ]

        results: List[ExecutionResultDTO] = []
        collected_stats: List[Any] = []
        try:
            if unary_pairs:
                unary_requests = [p[0] for p in unary_pairs]
                expanded_unary_handlers: List[List[OutputHandler]] = []
                for req, h_list in unary_pairs:
                    repeat = max(getattr(req, "times", 1), 1)
                    for _ in range(repeat):
                        expanded_unary_handlers.append(h_list)
                op_service = DeviceOperationService(
                    device_registry=device_registry,
                    stats_recorder=collector,
                )
                batch_results = op_service.execute_batch(requests=unary_requests)
                CLIApplicationRunner.write_results(
                    batch_results,
                    output_handlers=handlers,
                    result_handlers=expanded_unary_handlers if has_per_request_routing else None,
                )
                results.extend(batch_results)
                if collector is not None:
                    collected_stats.extend(r.stats for r in batch_results if r.stats is not None)
            if stream_pairs:
                stream_requests = [p[0] for p in stream_pairs]
                stream_req_handlers = [p[1] for p in stream_pairs]
                stream_runner = CLIStreamRunner(
                    device_registry=device_registry,
                    stats_collector=collector,
                )
                if has_per_request_routing:
                    stream_runner.run(
                        requests=stream_requests,
                        output_handlers=handlers,
                        request_handlers=stream_req_handlers,
                    )
                else:
                    stream_runner.run(
                        requests=stream_requests,
                        output_handlers=handlers,
                    )
                if collector is not None:
                    collected_stats.extend(stream_runner.last_subscription_stats)
                for err_msg in getattr(stream_runner, "stream_errors", []):
                    err_str = str(err_msg.get("error"))
                    results.append(
                        ExecutionResultDTO(
                            target=str(err_msg.get("target") or "stream"),
                            protocol=str(err_msg.get("protocol") or "gnmi"),
                            success=False,
                            results=[
                                StepResultDTO(
                                    op_type="subscribe",
                                    success=False,
                                    error=err_str,
                                    error_code="STREAM_ERROR",
                                )
                            ],
                            error_summary=err_str,
                            error_code="STREAM_ERROR",
                        )
                    )
        finally:
            if (stats_enabled or stats_file) and collected_stats:
                write_cli_stats(
                    collected_stats,
                    print_stderr=stats_enabled,
                    fmt=stats_format,
                    file_path=stats_file,
                )
            for handler in handlers:
                handler.close()

        return results

