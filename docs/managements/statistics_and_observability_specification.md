# Statistics & Observability Specification (`netmgmt-client-py`)

## 1. Purpose & Architectural Scope

This document specifies the **Statistics & Observability** subsystem for `netmgmt-client-py`. It defines the statistical items to collect, their exact semantics, system requirements, and an implementation design that serves both presentation layers without duplicating instrumentation logic:

1. **Command-Line Interface (`cli/` & `client_main.py`)**: Short-lived, one-shot executions (single RPCs, multi-step YAML pipelines, or bounded/interruptible streaming runs) that need a concise **per-execution** summary printed safely without polluting `stdout`.
2. **FastAPI / Future Web GUI Backend (`api/`)**: Long-running single-process, multi-client service processes that need both **per-execution** telemetry (attached to operation responses) and **runtime aggregate** metrics (exposed via versioned REST endpoints and periodic WebSocket updates for live dashboards).

### 1.1 Dual Collection Scopes

| Scope | Lifetime | Primary Consumer | Examples |
| --- | --- | --- | --- |
| **Per-Execution (`ExecutionStatsDTO`)** | Bound to a single unary operation, multi-step YAML pipeline, session execution, or single CLI subscription run | CLI summary footer (`stderr`), `ExecutionResultDTO.stats`, `ExecutionResultSchema.stats`, GUI job history | Step-by-step latency, connect vs. wire RPC split, payload size, validation pass/fail, recovery/rollback count, `request_id` |
| **Runtime Aggregate (`RuntimeStats` / `StatsSnapshotDTO`)** | Accumulated over the lifetime of the `StatsService` instance (process uptime or since last administrative reset) | FastAPI `GET /api/v1/stats`, live GUI dashboard (`WS /api/v1/stats/ws`), operational monitoring | Total ops by protocol/target, active sessions/locks, queue peak depth, schema cache hit ratio, latency percentiles (`p50`, `p95`, `p99`) |

### 1.2 Metric Primitives

- **Counter**: Monotonically non-decreasing integer count (resets only on process restart or explicit administrative reset).
- **Gauge**: Point-in-time value that can increase or decrease (e.g., active subscriptions, current queue depth, open datastore locks). Live resource gauges should be derived from authoritative service state via callbacks when available to eliminate drift.
- **Timer / Distribution**: Duration recorded in milliseconds (`ms`) using `time.perf_counter()`, summarized as `count`, `min_ms`, `avg_ms`, `max_ms`, and nearest-rank percentiles (`p50_ms`, `p95_ms`, `p99_ms`).
- **Rate**: Derived throughput over a sliding time window of `W` seconds (default `W = 10 s`): `rate = N_events(t - W, t) / W`.
- **Ratio**: Derived proportion in `[0.0, 1.0]` (e.g., cache hit ratio or operation success rate): `hit_ratio = hits / (hits + misses)`.

---

## 2. Statistical Items Specification

### 2.1 Domain A: RPC & Pipeline Execution

Collected across `application/operations.py`, `application/operation_mapper.py`, `managers/unary_worker.py`, `specs/gnmi_client.py`, and `specs/netconf_client.py`.

| Metric Key | Type | Unit | Scope | Labels / Dimensions | Meaning & Operational Interpretation |
| --- | --- | --- | --- | --- | --- |
| `operations_total` | Counter | count | Both | `protocol`, `op_type`, `target` | Total number of discrete RPC operations attempted (`capabilities`, `get`, `get-config`, `get-schema`, `set`, `edit-config`, `lock`, `unlock`, `validate`, `commit`, `cancel-commit`, `discard-changes`). |
| `operations_succeeded` | Counter | count | Both | `protocol`, `op_type`, `target` | Operations that completed without transport, validation, or device RPC errors. |
| `operations_failed` | Counter | count | Both | `protocol`, `op_type`, `target` | Operations that terminated with an error (pre-flight validation failure, transport error, gRPC error, or NETCONF `<rpc-error>`). |
| `operations_aborted` | Counter | count | Both | `protocol`, `target` | Subsequent steps in a multi-operation pipeline (`SequentialWorker`) that were skipped because an earlier step failed (`continue_on_error=False`) or the execution was cancelled. |
| `execution_duration_ms` | Timer | `ms` | Both | `protocol`, `target`, `mode` | Total wall-clock elapsed time for the entire request/pipeline (`execute_unary`, `execute_in_session`, or batch item) from service entry to normalized DTO return. |
| `step_duration_ms` | Timer | `ms` | Both | `protocol`, `op_type`, `target` | Per-step execution duration inside a single or multi-operation pipeline; pinpoints which specific step (e.g., `<validate>` vs. `<commit>`) caused slowness. |
| `connect_duration_ms` | Timer | `ms` | Both | `protocol`, `target` | Time spent establishing the underlying transport channel (gRPC TLS handshake or SSH/TLS NETCONF session + `<hello>` capability exchange). Zero when reusing an already-open session (`execute_in_session`). |
| `wire_rpc_duration_ms` | Timer | `ms` | Both | `protocol`, `op_type`, `target` | Time spent waiting strictly for the network device to process and reply to the wire RPC, excluding local connection setup, YANG validation, and output formatting. |
| `request_payload_bytes` | Counter | `bytes` | Both | `protocol`, `op_type`, `target` | Serialized byte size of the outbound request payload (Protobuf `ByteSize()` for gNMI; UTF-8 XML byte length for NETCONF). |
| `response_payload_bytes` | Counter | `bytes` | Both | `protocol`, `op_type`, `target` | Raw byte size of the inbound device reply before formatting. Helps detect oversized `<get>` or `GetResponse` dumps that can degrade GUI rendering. |
| `request_path_count` | Counter | count | Both | `protocol`, `op_type` | Number of target paths/selectors/updates bundled in a single RPC (e.g., path count in gNMI `GetRequest` or update/replace/delete items in `SetRequest`). |
| `errors_by_category` | Counter | count | Both | `protocol`, `error_category`, `error_code` | Categorized failure counts distinguishing `validation_error`, `auth_tls_error`, `timeout_error`, `transport_error`, `grpc_status` (e.g., `UNAVAILABLE`, `DEADLINE_EXCEEDED`), and `netconf_rpc_error` (e.g., `lock-denied`, `invalid-value`, `operation-failed`). |
| `netconf_rollbacks_total` | Counter | count | Both | `target`, `action` | Count of explicit or session-cleanup recovery actions executed on NETCONF targets: `discard_changes`, `cancel_commit`, and `forced_unlock` (best-effort `<unlock>` issued by `DeviceSessionManager._cleanup_record()`). Note: `SequentialWorker` aborts remaining steps on error rather than issuing automatic rollbacks. |

---

### 2.2 Domain B: Streaming Telemetry & Subscriptions

Collected across `managers/subscribe_session.py`, `application/subscriptions.py`, and `application/subscription_queue.py`.

| Metric Key | Type | Unit | Scope | Labels / Dimensions | Meaning & Operational Interpretation |
| --- | --- | --- | --- | --- | --- |
| `subscriptions_active` | Gauge | count | Runtime | `protocol`, `delivery_mode`, `target` | Number of currently open streaming sessions (gNMI `STREAM`/`POLL`/`ONCE` or NETCONF RFC 5277 event notification subscriptions). Derived from `SubscriptionService` active map when available. |
| `stream_events_total` | Counter | count | Both | `protocol`, `subscription_id`, `event_kind` | Total `StreamEvent` items received, split by `StreamEvent.event_kind` (`update`, `delete`, `notification`, `sync_response`, `error`) so control frames do not distort telemetry volume counts. |
| `stream_event_rate_eps` | Rate | `events/s` | Both | `subscription_id`, `target` | Real-time ingestion rate over a sliding window (default `W = 10 s`) for monitoring telemetry throughput and burst spikes in GUI charts. |
| `stream_time_to_first_event_ms` | Timer | `ms` | Both | `protocol`, `target` | Latency from subscription start (`execute_subscribe`) until the first `StreamEvent` arrives from the device. |
| `stream_time_to_sync_ms` | Timer | `ms` | Both | `protocol`, `target` | Latency from subscription start until the target signals initial state completion (`is_sync_marker = True` / `sync_response = true` in gNMI). |
| `subscription_queue_depth_current` | Gauge | count | Runtime | `subscription_id` | Current buffered `StreamEvent` depth inside `application/subscription_queue.py`. For `FanoutQueue` with attached consumers, reports the maximum current depth across attached `_ConsumerQueue`s (or the pre-attach buffer depth when no consumers are attached). |
| `subscription_queue_depth_peak` | Gauge | count | Both | `subscription_id` | High-water mark of buffered events observed across the subscription's queue(s) during its lifetime. Indicates consumer lag before drops occur. |
| `subscription_events_dropped_total` | Counter | count | Both | `subscription_id`, `reason` | Number of telemetry events discarded due to backpressure (`queue_full`) or disconnected consumer (`consumer_gone`). Recorded once per drop (`FanoutQueue._drop_oldest_and_put()` for `FanoutQueue`; `SubscribeSession._enqueue_item()` only when writing to a plain `queue.Queue` such as `CLIStreamRunner`'s shared queue) to prevent double-counting. |
| `subscription_poll_triggers_total` | Counter | count | Both | `subscription_id` | Number of client-initiated `StreamCommandType.POLL` commands dispatched on active `ON_DEMAND` (`POLL`) streams. |
| `subscription_uptime_seconds` | Gauge | `s` | Both | `subscription_id`, `target` | Elapsed active duration since the stream entered the running state. |
| `subscription_disconnects_total` | Counter | count | Both | `protocol`, `target`, `reason` | Count of stream terminations categorized by `client_stopped`, `server_eof`, `transport_error`, or `timeout`. |

---

### 2.3 Domain C: Stateful Sessions & Connection Lifecycle

Collected across `application/sessions.py` (`DeviceSessionManager`) and `application/devices.py` (`DeviceRegistryService`).

| Metric Key | Type | Unit | Scope | Labels / Dimensions | Meaning & Operational Interpretation |
| --- | --- | --- | --- | --- | --- |
| `sessions_active` | Gauge | count | Runtime | `protocol`, `target` | Number of live persistent transport handles (open SSH NETCONF sessions or pooled gRPC channels) currently managed by `DeviceSessionManager`. Derived from active session records when available. |
| `sessions_created_total` | Counter | count | Runtime | `protocol`, `target` | Cumulative number of persistent sessions opened. |
| `sessions_closed_total` | Counter | count | Runtime | `protocol`, `target`, `reason` | Cumulative sessions terminated, labeled by `explicit_close`, `idle_expiry`, `error`, or `shutdown`. |
| `operations_per_session_avg` | Ratio / Gauge | `ops/session` | Runtime | `protocol` | Average number of RPCs executed per session lifetime (`session_ops_total / sessions_created_total`); quantifies connection-reuse efficiency. |
| `datastore_locks_active` | Gauge | count | Runtime | `target`, `datastore` | Number of active NETCONF datastore locks (`candidate` or `running`) currently held by managed stateful sessions. Surfaces lock contention risks in multi-user GUIs. |
| `datastore_lock_hold_ms` | Timer | `ms` | Both | `target`, `datastore` | Duration a datastore lock was held from `<lock>` acquisition until `<unlock>` or forced reclamation, recorded in milliseconds for unit consistency with `LatencySummaryDTO`. |
| `session_idle_evictions_total` | Counter | count | Runtime | `protocol`, `target` | Number of expired sessions closed during lazy idle-timeout sweeps (`DeviceSessionManager.sweep_expired_sessions()` and `acquire_session()`). |
| `session_orphaned_lock_reclaims_total` | Counter | count | Runtime | `target`, `datastore` | Number of abandoned NETCONF datastore locks cleaned up via best-effort `<unlock>` in `DeviceSessionManager._cleanup_record()` when a session expires or closes while holding recorded locks (note: `_cleanup_record()` intentionally never issues `<discard-changes>` automatically). |
| `session_reconnects_total` | Counter | count | Both | `protocol`, `target` | Number of transport reconnect attempts performed after transient connection drops. |

---

### 2.4 Domain D: YANG Schema Engine & Pre-Flight Validation

Collected across `core/schema_manager.py`, `core/schema_db.py`, `core/schema_validator.py`, and `application/schemas.py` (`SchemaCatalogService`).

| Metric Key | Type | Unit | Scope | Labels / Dimensions | Meaning & Operational Interpretation |
| --- | --- | --- | --- | --- | --- |
| `schema_validations_total` | Counter | count | Both | `protocol`, `result` (`pass` / `fail`) | Number of pre-flight path and payload validations executed against compiled `libyang` contexts before touching a live device. |
| `schema_validation_duration_ms` | Timer | `ms` | Both | `protocol` | Time spent performing offline YANG schema validation and serialization per operation. |
| `schema_cache_hits_total` | Counter | count | Both | `layer` (`memory_context` / `disk_db`) | Number of schema lookups satisfied from in-memory compiled `SchemaContext` instances or from the content-addressed SQLite cache (`schema_db.py`). |
| `schema_cache_misses_total` | Counter | count | Both | `source` (`local_dir` / `netconf_get_schema`) | Number of lookups requiring fresh `.yang` file parsing or remote RFC 6022 `<get-schema>` retrieval. |
| `schema_cache_hit_ratio` | Ratio | `[0.0, 1.0]` | Runtime | `layer` | Derived cache effectiveness across memory and disk tiers; drops indicate frequent profile switching or cache invalidation. |
| `schema_profiles_loaded` | Gauge | count | Runtime | — | Number of compiled `SchemaContext` profiles currently resident in memory inside `SchemaManager.registry`. Tracks memory footprint across multi-vendor NOS profiles (e.g., SR Linux, cEOS, OcNOS). |
| `schema_context_compile_duration_ms` | Timer | `ms` | Both | `profile_id` | Time spent compiling YANG modules into a `libyang.Context`. Useful for diagnosing cold-start latency. |

---

### 2.5 Domain E: Backend Concurrency & Runtime Health

Collected across `api/` and `application/` for long-running server execution.

| Metric Key | Type | Unit | Scope | Labels / Dimensions | Meaning & Operational Interpretation |
| --- | --- | --- | --- | --- | --- |
| `worker_threads_active` | Gauge | count | Runtime | `worker_type` (`unary` / `subscribe` / `session`) | Number of blocking driver I/O operations currently executing on AnyIO/worker threads. Detects thread-pool saturation against slow routers. |
| `worker_semaphore_wait_ms` | Timer | `ms` | Runtime | `worker_type` | Time a request waited to acquire the `anyio.CapacityLimiter` (`rpc_limiter`) before starting execution via `run_sync_with_stats()`. High values indicate backend queueing pressure. |
| `websocket_clients_active` | Gauge | count | Runtime | `channel` (`subscriptions` / `stats`) | Count of currently connected FastAPI WebSocket clients. Comparing this against `subscriptions_active` quickly reveals orphaned backend streams. |
| `process_uptime_seconds` | Gauge | `s` | Runtime | — | Seconds elapsed since the `StatsService` / FastAPI application started. |

---

## 3. Requirements

### 3.1 Functional Requirements

- **FR-01 (Unified Collection Core)**: All statistics MUST be collected centrally through the Application Service Layer (`application/`) so CLI runs and FastAPI/GUI requests produce identical metric semantics.
- **FR-02 (Per-Execution Attachment)**: Every `ExecutionResultDTO` returned by `DeviceOperationService` (`execute_unary()`, `execute_batch()`, and `execute_in_session()`) MUST support an optional `stats: Optional[ExecutionStatsDTO]` payload containing timing splits, step summaries, payload sizes, `request_id`, and error/rollback counts for that execution.
- **FR-03 (Runtime Aggregate Snapshot)**: A dedicated `StatsService` MUST expose read-only, JSON-serializable snapshots (`StatsSnapshotDTO`) covering all five domains, with optional filtering by `protocol`, `target`, `subscription_id`, and caller `owner_id`.
- **FR-04 (CLI Presentation & Output Hygiene)**:
  - Statistics output in CLI MUST be opt-in via flags (`--stats`, `--stats-format table|json`, `--stats-file <path>`).
  - When printed to the terminal, CLI statistics MUST be written to `sys.stderr` so `sys.stdout` remains strictly clean for piped JSON/XML telemetry data.
  - When `--stats-file` is provided, the full JSON snapshot MUST be written cleanly to that file on exit (including on `SIGINT`/`Ctrl+C` for streaming subscriptions).
- **FR-05 (FastAPI REST & Live WebSocket Exposure)**:
  - Expose authenticated REST endpoints under `/api/v1/stats` for overall runtime snapshots, per-subscription metrics, and admin-restricted resets (`POST /api/v1/stats/reset` requiring `"admin"` scope).
  - Enforce multi-tenant isolation using `Principal.owner_id` so non-admin callers only inspect subscription stats they own (consistent with `/api/v1/subscriptions` and `/api/v1/sessions`).
  - Expose an authenticated WebSocket endpoint (`WS /api/v1/stats/ws`) that pushes periodic `StatsSnapshotResponse` frames at a configurable interval (default `1000 ms`, clamped to `[250 ms, 60000 ms]`) for live GUI dashboards.
- **FR-06 (Per-Subscription Granularity)**: Each active subscription MUST maintain its own isolated counters, event-rate window, queue high-water mark, and drop counter, queryable individually by `subscription_id`.
- **FR-07 (Extensible Export Readiness)**: The internal snapshot model MUST be clean enough to support a future Prometheus `/metrics` text-format adapter or OpenTelemetry exporter without changing instrumentation call sites.

### 3.2 Non-Functional Requirements

- **NFR-01 (Strict Layer Isolation)**:
  - Presentation layers (`cli/` and `api/`) MUST ONLY import statistics types and services from `application/` (never directly from `managers/`, `specs/`, or `core/`).
  - Lower layers (`managers/`, `core/`, `specs/`) MUST NOT import `application/`, `fastapi`, `pydantic`, or `cli/`. Instrumentation downward MUST use dependency inversion via a lightweight zero-dependency Protocol interface (`modules/stats_hooks.py`).
  - `application/dto.py` statistics dataclasses MUST remain pure Python dataclasses containing only JSON-serializable primitives.
- **NFR-02 (Zero-Failure / Non-Intrusive Guarantee)**: Recording a metric MUST NEVER raise an unhandled exception into an RPC, transaction rollback, or telemetry stream. If a recorder encounters an internal error, it must fail silently (logging at `DEBUG` level) and preserve normal network operation.
- **NFR-03 (Low-Overhead Hot Path & Thread Safety)**:
  - Recording an event on the streaming hot path (`SubscribeSession` / `subscription_queue.py`) MUST be `O(1)` and MUST NOT compute percentiles or serialize snapshots during writes.
  - All shared runtime state MUST be thread-safe across AnyIO worker threads, `SubscribeSession` threads, and the FastAPI `asyncio` event loop. Locks MUST be short-lived and partitioned by domain (or per-subscription) to avoid lock contention.
- **NFR-04 (Bounded Memory Footprint)**:
  - Latency samples MUST be stored in bounded ring buffers (`collections.deque(maxlen=N)`, default `N = 1000` per metric key) so memory usage remains constant (`O(N)` per key) during multi-day GUI backend operation.
  - Label cardinality (e.g., distinct `(protocol, target)` or closed `subscription_id` entries) MUST be bounded via an LRU cap (e.g., `max_targets = 500`, `max_closed_subscriptions = 200`) with an `"_overflow"` bucket for excess keys.
- **NFR-05 (No-Op Default for Unit Tests)**: Every worker and service MUST accept an optional `StatsRecorder` defaulting to a zero-overhead `NoOpStatsRecorder` that explicitly implements `StatsRecorder` methods, ensuring all existing unit tests continue passing with zero modifications.
- **NFR-06 (Deterministic Clock Injection)**: The collector MUST accept an injectable monotonic clock function (`clock: Callable[[], float] = time.perf_counter`) and wall clock (`wall_clock: Callable[[], float] = time.time`) to enable deterministic unit testing of timers, sliding-window rates, and uptime without `time.sleep()`.

### 3.3 Boundaries & Constraints

- **Always do**:
  - Preserve all existing dependency boundaries (`api/`, `cli/` → `application/` → `config/`, `core/`, `managers/`, `specs/`).
  - Write CLI terminal summaries strictly to `sys.stderr`; never alter `sys.stdout` payload formats.
  - Sanitize all metric labels and `error_code` values; never place credentials, tokens, passwords, private keys, or raw request/response payloads inside statistic labels or error summaries.
  - Run `pytest tests/unit -q` and `pytest -m "not live" tests/` offline after every implementation slice.
- **Ask first**:
  - Adding any new third-party dependencies (e.g., `prometheus_client` or OpenTelemetry SDKs); this specification intentionally uses Python standard library primitives only.
  - Changing the FastAPI single-worker process model (`APISettings.validate_startup()` enforces `--workers 1` because inventory, sessions, subscriptions, and runtime stats reside in process memory).
- **Never do**:
  - Never import `application/`, `fastapi`, or `pydantic` from `core/`, `managers/`, `specs/`, or `modules/`.
  - Never store per-request `ExecutionStatsScope` on the global `SchemaManager` singleton.
  - Never bypass authentication or `owner_id` ownership checks on `/api/v1/stats*` routes.

---

## 4. Architectural & Implementation Design

### 4.1 Layering & Dependency Inversion

To respect the strict dependency boundaries of `netmgmt-client-py`, instrumentation uses **Dependency Inversion** via a lightweight protocol contract in `modules/stats_hooks.py` (following the same cross-cutting pattern as `modules/logger.py` and `modules/security.py`):

```text
+---------------------------------------------------------------------------+
|                         Presentation Layer                                |
|  cli/ (runner.py, cli_args.py)        api/ (routes/stats.py, deps.py)     |
|     └─ prints ExecutionStatsDTO to       └─ GET /api/v1/stats             |
|        stderr / --stats-file             └─ WS /api/v1/stats/ws           |
|                                          └─ POST /api/v1/stats/reset      |
|                                          └─ embeds stats in op responses  |
+------------------------------------+--------------------------------------+
                                     |  (imports ONLY from application/)
                                     v
+---------------------------------------------------------------------------+
|                    Application Service Layer (application/)               |
|  dto.py          : Pure dataclasses (ExecutionStatsDTO, StatsSnapshotDTO) |
|  stats.py        : StatsCollector (implements StatsRecorder),             |
|                    ExecutionStatsScope, & StatsService                    |
|  operations.py   : Wraps unary/batch/session ops in ExecutionStatsScope   |
|  sessions.py     : Reports session/lock lifecycle & lazy idle evictions   |
|  subscriptions.py & subscription_queue.py : Reports stream & queue stats  |
+----------------------+-------------------------------+--------------------+
                       | (injects StatsRecorder)       | (injects StatsRecorder)
                       v                               v
+----------------------------------+    +-----------------------------------+
|  Execution & Protocol Tiers      |    |  YANG Schema Engine (core/)       |
|  managers/factory.py             |    |  schema_manager.py                |
|  managers/unary_worker.py        |    |  schema_db.py                     |
|  managers/subscribe_session.py   |    |  schema_validator.py              |
|  specs/gnmi_client.py            |    |                                   |
|  specs/netconf_client.py         |    |                                   |
|  specs/stream_types.py           |    |                                   |
+----------------------------------+    +-----------------------------------+
                       |                               |
                       +---------------+---------------+
                                       | (imports ONLY Protocol + NoOp)
                                       v
+---------------------------------------------------------------------------+
|           Cross-Cutting Hook Contract (modules/stats_hooks.py)            |
|  StatsRecorder (typing.Protocol) & NoOpStatsRecorder (zero-overhead)      |
+---------------------------------------------------------------------------+
```

### 4.2 Module & File Layout

| File | Status | Responsibility |
| --- | --- | --- |
| `modules/stats_hooks.py` | **New** | Defines the zero-dependency `StatsRecorder` (`typing.Protocol`) and `NoOpStatsRecorder` (`NOOP_STATS_RECORDER`) with explicit no-op methods so `managers/`, `specs/`, and `core/` can emit metrics without importing `application/`. |
| `specs/stream_types.py` | **Modified** | Adds `event_kind: str = "update"` (`"update"`, `"delete"`, `"notification"`, `"sync_response"`, `"error"`) to `StreamEvent` for protocol-agnostic stream event classification. |
| `application/dto.py` | **Modified** | Adds pure-Python statistics DTOs (`LatencySummaryDTO`, `ExecutionStepStatsDTO`, `ExecutionStatsDTO`, `SubscriptionStatsDTO`, `OperationStatsSummaryDTO`, `SessionStatsSummaryDTO`, `SchemaStatsSummaryDTO`, `RuntimeHealthStatsDTO`, `StatsSnapshotDTO`) and optional `stats: Optional[ExecutionStatsDTO] = None` on `ExecutionResultDTO`. |
| `application/stats.py` | **New** | Implements `StatsCollector` (thread-safe ring buffers, per-target indexed counters, gauge callbacks, sliding-window rate calculator), `ExecutionStatsScope` (per-run accumulator), and `StatsService` (read/filter/owner-scoped snapshot/reset facade). |
| `application/operations.py` | **Modified** | Creates `ExecutionStatsScope` per run in `execute_unary()`, `execute_batch()`, and `execute_in_session()`, forwards `stats_recorder` to workers and `SchemaCatalogService` per call, aggregates `times > 1` runs, and attaches `ExecutionStatsDTO` to `ExecutionResultDTO`. |
| `application/sessions.py` | **Modified** | Instruments `DeviceSessionManager` for session creation/closure, lock acquisition/release hold durations, lazy idle evictions, and best-effort `<unlock>` reclaims. |
| `application/subscriptions.py` & `application/subscription_queue.py` | **Modified** | Instruments `SubscriptionService` and `FanoutQueue` for active subscriptions, per-subscription queue depth (current/peak across consumers), dropped events, poll triggers, owner filtering, and disconnect reasons. |
| `managers/factory.py`, `managers/unary_worker.py`, `managers/subscribe_session.py` | **Modified** | Accepts optional `stats_recorder: StatsRecorder = NOOP_STATS_RECORDER`; records connect duration, per-step duration, aborted steps, payload sizes, explicit recovery actions, time-to-first-event, and time-to-sync. |
| `core/schema_manager.py`, `core/schema_db.py`, `core/schema_validator.py` | **Modified** | Adds `SchemaManager.set_stats_recorder()` (reset in `reset_instance()`) for runtime cache/compile metrics plus per-call `stats_recorder` arguments on validation methods to keep concurrent executions isolated. |
| `cli/cli_args.py`, `cli/runner.py`, `cli/stats_formatter.py` | **Modified / New** | Adds `--stats`, `--stats-format`, and `--stats-file` flags; renders human-readable ASCII tables or JSON summaries to `sys.stderr` or file on completion/interrupt. |
| `api/schemas/stats.py`, `api/schemas/operations.py`, `api/routes/stats.py`, `api/adapters.py`, `api/deps.py`, `api/main.py` | **Modified / New** | Wires `StatsService` in FastAPI lifespan, adds `run_sync_with_stats()` limiter wrapper, adds Pydantic response models and `ExecutionResultSchema.stats`, mounts authenticated `/api/v1/stats` REST & WebSocket routes, and propagates `X-Request-ID`. |
