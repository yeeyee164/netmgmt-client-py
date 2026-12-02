# -*- coding: utf-8 -*-
"""
TDD regression suite validating and preventing RISK-001, RISK-002, and RISK-003
from `possible-risks.md`.
"""

from concurrent.futures import ThreadPoolExecutor
import threading
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
import pytest

from api.deps import APISettings
from api.main import create_app
from application.devices import DeviceRegistryService
from application.dto import AdhocEndpointDTO, ExecutionRequestDTO, OperationStepDTO
from application.exceptions import PermissionDeniedError
from application.operations import DeviceOperationService
from application.sessions import DeviceSessionManager
from application.stats import StatsCollector, StatsService


def _make_multi_tenant_app():
    settings = APISettings(
        auth_enabled=True,
        api_keys={
            "token-admin": "admin-user",
            "token-alice": "alice",
            "token-bob": "bob",
        },
        admin_owners=("admin-user",),
        rpc_concurrency_limit=4,
        allow_adhoc_endpoints=True,
    )
    return create_app(settings=settings)


ADMIN_HEADERS = {"Authorization": "Bearer token-admin"}
ALICE_HEADERS = {"Authorization": "Bearer token-alice"}
BOB_HEADERS = {"Authorization": "Bearer token-bob"}


class TestTenantIsolation:
    def test_non_admin_cannot_see_other_tenant_ops_sessions_targets_or_global_scope(self):
        app = _make_multi_tenant_app()
        collector: StatsCollector = app.state.stats_collector
        sess_mgr: DeviceSessionManager = app.state.session_manager
        reg: DeviceRegistryService = app.state.device_registry

        reg.register_device(
            "alice-dev",
            AdhocEndpointDTO(target="10.1.1.1:57400", protocol="gnmi", insecure=True),
        )
        reg.register_device(
            "bob-dev",
            AdhocEndpointDTO(target="10.2.2.2:830", protocol="netconf"),
        )

        # Bob opens a managed session + candidate lock
        fake_nc = MagicMock()
        fake_nc.__enter__.return_value = fake_nc
        with patch.object(sess_mgr, "_client_factory", return_value=fake_nc):
            bob_sess = sess_mgr.create_session(owner_id="bob", device_id="bob-dev")
            with sess_mgr.acquire_session(bob_sess.session_id, owner_id="bob") as lease:
                lease.record_step_outcome(
                    OperationStepDTO(op_type="lock", datastore="candidate"), True
                )

        sub_svc = app.state.subscription_service
        stop_subs_ev = threading.Event()

        class _DummyWorker:
            def __init__(self, *args, **kwargs):
                self._stop = False
                self.is_running = True

            def start(self):
                while not stop_subs_ev.is_set() and not self._stop:
                    stop_subs_ev.wait(0.02)
                self.is_running = False

            def stop(self):
                self._stop = True
                self.is_running = False

            def request_stop(self):
                self._stop = True
                self.is_running = False

        with patch("application.subscriptions.SubscribeSession", _DummyWorker):
            sub_alice = sub_svc.start_subscription(
                ExecutionRequestDTO(
                    device_id="alice-dev",
                    operations=[OperationStepDTO(op_type="subscribe", paths=["/interfaces"])],
                ),
                owner_id="alice",
            )
            sub_bob = sub_svc.start_subscription(
                ExecutionRequestDTO(
                    device_id="bob-dev",
                    operations=[OperationStepDTO(op_type="subscribe", paths=["/system"])],
                ),
                owner_id="bob",
            )

        try:
            with TestClient(app) as client:
                # Alice executes 1 operation on her target; Bob executes 2 on his secret target
                with patch("application.operations.DeviceOperationService._resolve_worker") as mock_res:
                    def _worker_for(cfg, client=None):
                        fake_client = MagicMock()
                        fake_client.execute_get.return_value = {"interfaces": {}}
                        fake_client.consume_last_rpc_metrics.return_value = {
                            "wire_rpc_ms": 1.5,
                            "request_bytes": 32,
                            "response_bytes": 64,
                            "path_count": 1,
                        }
                        return DeviceOperationService.resolve_worker(cfg, client=fake_client)

                    mock_res.side_effect = _worker_for

                    r_op_alice = client.post(
                        "/api/v1/operations/execute",
                        headers=ALICE_HEADERS,
                        json={
                            "device_id": "alice-dev",
                            "operations": [{"op_type": "get", "paths": ["/interfaces"]}],
                        },
                    )
                    assert r_op_alice.status_code == 200

                    for _ in range(2):
                        r_op_bob = client.post(
                            "/api/v1/operations/execute",
                            headers=BOB_HEADERS,
                            json={
                                "adhoc_endpoint": {
                                    "target": "10.2.2.2:57400",
                                    "protocol": "gnmi",
                                    "insecure": True,
                                },
                                "operations": [{"op_type": "get", "paths": ["/system"]}],
                            },
                        )
                        assert r_op_bob.status_code == 200

                # Alice checks REST stats -> must ONLY see Alice's op, target, subscription, 0 Bob sessions/locks
                r_alice = client.get("/api/v1/stats", headers=ALICE_HEADERS)
                assert r_alice.status_code == 200
                a_body = r_alice.json()
                assert a_body["operations"]["total"] == 1
                assert a_body["operations"]["by_target"] == {"10.1.1.1:57400": 1}
                assert "10.2.2.2:57400" not in a_body["operations"]["by_target"]
                assert a_body["sessions"]["active"] == 0
                assert a_body["sessions"]["created_total"] == 0
                assert a_body["sessions"]["datastore_locks_active"] == 0
                assert a_body["subscriptions_active"] == 1
                assert [s["subscription_id"] for s in a_body["subscriptions"]] == [sub_alice]

                # Non-admin requesting explicit global scope must be rejected (403)
                assert (
                    client.get("/api/v1/stats?scope=global", headers=ALICE_HEADERS).status_code
                    == 403
                )

                # Admin sees global totals across both tenants
                r_admin = client.get("/api/v1/stats", headers=ADMIN_HEADERS)
                assert r_admin.status_code == 200
                adm_body = r_admin.json()
                assert adm_body["operations"]["total"] == 3
                assert adm_body["sessions"]["active"] == 1
                assert adm_body["sessions"]["datastore_locks_active"] == 1
                assert adm_body["subscriptions_active"] == 2

                # WebSocket stats interface enforces the exact same tenant isolation
                with client.websocket_connect("/api/v1/stats/ws?token=token-alice") as ws:
                    frame = ws.receive_json()
                    assert frame["operations"]["total"] == 1
                    assert "10.2.2.2:57400" not in frame["operations"]["by_target"]
                    assert frame["sessions"]["active"] == 0
                    assert frame["subscriptions_active"] == 1
                    assert [s["subscription_id"] for s in frame["subscriptions"]] == [sub_alice]

                # Non-admin requesting global WS scope is rejected (1008 policy violation)
                with pytest.raises(Exception):
                    with client.websocket_connect(
                        "/api/v1/stats/ws?token=token-alice&scope=global"
                    ) as ws_forbidden:
                        ws_forbidden.receive_json()
        finally:
            stop_subs_ev.set()
            sub_svc.stop_subscription(sub_alice, owner_id="alice")
            sub_svc.stop_subscription(sub_bob, owner_id="bob")


class TestCardinalityAndOverflowLRU:
    def test_lru_eviction_bounds_buckets_and_preserves_totals_on_reintroduction(self):
        collector = StatsCollector(max_targets=3)
        targets = [
            "10.0.0.1:57400",
            "10.0.0.2:57400",
            "10.0.0.3:57400",
            "10.0.0.4:57400",
            "10.0.0.5:57400",
        ]
        for idx, tgt in enumerate(targets):
            collector.record_operation_step(
                protocol="gnmi",
                target=tgt,
                op_type="get",
                success=True,
                duration_ms=float(idx + 1),
                wire_rpc_ms=float(idx + 1),
            )

        # Strict bound: individual tracked buckets never exceed max_targets
        assert len(collector._op_buckets) <= 3

        snap = StatsService(collector).get_snapshot()
        assert snap.operations.total == 5
        assert snap.operations.target_cardinality_limit == 3
        assert snap.operations.evicted_targets_total == 2
        assert snap.operations.overflow_operations == 2
        # Most recent 3 targets remain individually visible; oldest 2 evicted to _overflow
        assert snap.operations.by_target.get("_overflow") == 2
        assert "10.0.0.5:57400" in snap.operations.by_target
        assert "10.0.0.4:57400" in snap.operations.by_target
        assert "10.0.0.3:57400" in snap.operations.by_target
        assert "10.0.0.1:57400" not in snap.operations.by_target

        # Reintroduce previously evicted target 10.0.0.1 -> gets fresh individual bucket; total conserved
        collector.record_operation_step(
            protocol="gnmi",
            target="10.0.0.1:57400",
            op_type="get",
            success=True,
            duration_ms=10.0,
            wire_rpc_ms=10.0,
        )
        assert len(collector._op_buckets) <= 3
        snap2 = StatsService(collector).get_snapshot()
        assert snap2.operations.total == 6
        assert snap2.operations.evicted_targets_total == 3
        assert snap2.operations.overflow_operations == 3
        assert snap2.operations.by_target.get("10.0.0.1:57400") == 1
        assert snap2.operations.wire_rpc_latency.count == 6

    def test_lru_eviction_promotes_recently_accessed_target_over_fifo(self):
        collector = StatsCollector(max_targets=3)
        for tgt in ("10.0.0.1:57400", "10.0.0.2:57400", "10.0.0.3:57400"):
            collector.record_operation_step(
                protocol="gnmi",
                target=tgt,
                op_type="get",
                success=True,
                duration_ms=2.0,
            )

        # Touch oldest target 10.0.0.1 -> promotes it to MRU so 10.0.0.2 is now LRU
        collector.record_operation_step(
            protocol="gnmi",
            target="10.0.0.1:57400",
            op_type="get",
            success=True,
            duration_ms=3.0,
        )

        # Insert 4th target -> must evict LRU (10.0.0.2), NOT promoted 10.0.0.1
        collector.record_operation_step(
            protocol="gnmi",
            target="10.0.0.4:57400",
            op_type="get",
            success=True,
            duration_ms=4.0,
        )

        snap = StatsService(collector).get_snapshot()
        assert snap.operations.total == 5
        assert snap.operations.evicted_targets_total == 1
        assert snap.operations.overflow_operations == 1
        assert snap.operations.by_target == {
            "10.0.0.1:57400": 2,
            "10.0.0.3:57400": 1,
            "10.0.0.4:57400": 1,
            "_overflow": 1,
        }


class TestAtomicResetConsistency:
    def test_snapshot_never_observes_partial_reset_across_domains(self):
        collector = StatsCollector()
        svc = StatsService(collector)

        # Seed multiple domains identically plus live gauges that must survive reset()
        collector.record_subscription_started(
            "sub-live", "gnmi", "periodic", "10.0.0.1:57400"
        )
        collector.record_datastore_lock_acquired("10.0.0.1:57400", "candidate")
        collector.websocket_connected("stats")
        for i in range(20):
            collector.record_operation_step(
                protocol="gnmi", target="10.0.0.1:57400", op_type="get", success=True, duration_ms=2.0
            )
            collector.record_session_opened("gnmi", "10.0.0.1:57400")
            collector.record_schema_validation("gnmi", True, 1.0)
            collector.record_subscription_started(f"sub-{i}", "gnmi", "periodic", "10.0.0.1:57400")
            collector.record_subscription_ended(f"sub-{i}", "gnmi", "10.0.0.1:57400", "client_stopped")

        # Verify reset_generation increments atomically across reset()
        snap_before = svc.get_snapshot()
        assert snap_before.reset_generation == 0

        # Pause reset thread while holding collector._lock so a concurrent snapshot()
        # either blocks cleanly or reads consistent pre-reset/post-reset epoch state,
        # never observing operations.total != schemas.validations_passed.
        reset_started = threading.Event()
        release_lock = threading.Event()
        original_lock = collector._lock
        reset_tid = None
        observed_torn = []

        class _SelectiveLock:
            def __enter__(self_l):
                acquired = original_lock.__enter__()
                if threading.get_ident() == reset_tid:
                    reset_started.set()
                    release_lock.wait(timeout=2.0)
                return acquired

            def __exit__(self_l, *args):
                return original_lock.__exit__(*args)

            def locked(self_l):
                return original_lock.locked()

        collector._lock = _SelectiveLock()  # type: ignore[assignment]

        def _do_reset():
            nonlocal reset_tid
            reset_tid = threading.get_ident()
            collector.reset()

        t_reset = threading.Thread(target=_do_reset)
        t_reset.start()
        assert reset_started.wait(timeout=2.0)

        snap_holder = []
        t_snap = threading.Thread(target=lambda: snap_holder.append(svc.get_snapshot()))
        t_snap.start()
        t_snap.join(timeout=0.05)
        assert not snap_holder, "snapshot() should serialize on epoch swap instead of reading mid-reset"

        release_lock.set()
        t_reset.join(timeout=2.0)
        t_snap.join(timeout=2.0)
        collector._lock = original_lock

        assert len(snap_holder) == 1
        s_mid = snap_holder[0]
        if s_mid.operations.total != s_mid.schemas.validations_passed:
            observed_torn.append((s_mid.operations.total, s_mid.schemas.validations_passed))

        assert not observed_torn, f"Observed torn cross-domain snapshot during reset: {observed_torn}"
        snap_after = svc.get_snapshot()
        assert snap_after.reset_generation == 1
        assert snap_after.operations.total == 0
        assert snap_after.sessions.created_total == 0
        assert snap_after.schemas.validations_passed == 0
        assert snap_after.sessions.active == 20
        assert snap_after.sessions.datastore_locks_active == 1
        assert snap_after.subscriptions_active == 1
        assert snap_after.runtime.websocket_clients_active == {"stats": 1}

    def test_snapshot_sorts_latency_outside_collector_lock(self):
        import application.stats as stats_mod

        collector = StatsCollector()
        svc = StatsService(collector)
        collector.record_connect("gnmi", "10.0.0.1:57400", 3.0)
        collector.record_operation_step(
            protocol="gnmi",
            target="10.0.0.1:57400",
            op_type="get",
            success=True,
            duration_ms=4.0,
            wire_rpc_ms=2.0,
        )
        collector.record_datastore_lock_acquired("10.0.0.1:57400", "candidate")
        collector.record_datastore_lock_released("10.0.0.1:57400", "candidate", 12.0)
        collector.record_schema_validation("gnmi", True, 1.5)
        collector.record_worker_semaphore_wait("unary", 0.5)

        lock_states = []
        real_summarize = stats_mod.summarize_latency_buffers

        def _spy_summarize(buffers):
            lock_states.append(collector._lock.locked())
            return real_summarize(buffers)

        with patch.object(stats_mod, "summarize_latency_buffers", side_effect=_spy_summarize):
            snap = svc.get_snapshot()

        assert lock_states, "Expected summarize_latency_buffers to run during snapshot"
        assert all(not locked for locked in lock_states), (
            f"Percentile sorting ran while collector._lock was held: {lock_states}"
        )
        assert snap.operations.total == 1
        assert snap.operations.wire_rpc_latency.count == 1

    def test_concurrent_reset_and_recording_never_corrupts_or_drops_post_reset_events(self):
        collector = StatsCollector()
        svc = StatsService(collector)
        stop_flag = threading.Event()
        errors = []

        def _writer(tid: int):
            try:
                i = 0
                while not stop_flag.is_set() and i < 300:
                    collector.record_operation_step(
                        protocol="gnmi",
                        target=f"10.0.0.{tid % 4}:57400",
                        op_type="get",
                        success=True,
                        duration_ms=1.0,
                        owner_id=f"user-{tid % 2}",
                    )
                    collector.record_schema_validation("gnmi", True, 0.5)
                    i += 1
            except Exception as exc:
                errors.append(exc)

        def _resetter():
            try:
                for _ in range(15):
                    svc.reset()
            except Exception as exc:
                errors.append(exc)

        def _reader():
            try:
                for _ in range(40):
                    s = svc.get_snapshot()
                    assert s.operations.total >= 0
                    assert s.schemas.validations_passed >= 0
            except Exception as exc:
                errors.append(exc)

        with ThreadPoolExecutor(max_workers=10) as pool:
            futs = [pool.submit(_writer, i) for i in range(6)]
            futs.append(pool.submit(_resetter))
            futs.extend(pool.submit(_reader) for _ in range(3))
            for f in futs:
                f.result()
        stop_flag.set()

        assert not errors
        # Record a deterministic post-reset batch after resetter finishes
        collector.reset()
        gen_after_reset = svc.get_snapshot().reset_generation
        collector.record_operation_step(
            protocol="gnmi", target="10.0.0.9:57400", op_type="get", success=True, duration_ms=1.0
        )
        final_snap = svc.get_snapshot()
        assert final_snap.reset_generation == gen_after_reset
        assert final_snap.operations.total == 1


class TestCodeReviewRegressions:
    def test_non_admin_denied_unowned_subscription_stats_and_whitespace_owner_normalized(self):
        app = _make_multi_tenant_app()
        collector: StatsCollector = app.state.stats_collector
        collector.record_subscription_started(
            "sub-system", "gnmi", "periodic", "10.0.0.1:57400", owner_id=None
        )
        collector.record_subscription_started(
            "sub-alice-ws", "gnmi", "periodic", "10.0.0.2:57400", owner_id="  alice  "
        )

        svc = StatsService(collector)
        with pytest.raises(PermissionDeniedError):
            svc.get_subscription_stats("sub-system", owner_id="alice", is_admin=False)

        assert svc.get_subscription_stats("sub-alice-ws", owner_id="alice", is_admin=False).owner_id == "alice"
        assert svc.get_subscription_stats("sub-system", owner_id="admin-user", is_admin=True).subscription_id == "sub-system"

        with TestClient(app) as client:
            assert (
                client.get("/api/v1/stats/subscriptions/sub-system", headers=ALICE_HEADERS).status_code
                == 403
            )
            assert (
                client.get("/api/v1/stats/subscriptions/sub-alice-ws", headers=ALICE_HEADERS).status_code
                == 200
            )
            assert (
                client.get("/api/v1/stats/subscriptions/sub-system", headers=ADMIN_HEADERS).status_code
                == 200
            )

    def test_live_sessions_by_owner_pruned_after_close_and_lock_release(self):
        collector = StatsCollector()
        collector.record_session_opened("netconf", "10.0.0.1:830", owner_id="ephemeral-tenant")
        collector.record_datastore_lock_acquired("10.0.0.1:830", "candidate", owner_id="ephemeral-tenant")
        assert "ephemeral-tenant" in collector._live_sessions_by_owner

        # Closing session while lock still active retains entry until lock releases
        collector.record_session_closed(
            "netconf", "10.0.0.1:830", "explicit_close", owner_id="ephemeral-tenant"
        )
        assert "ephemeral-tenant" in collector._live_sessions_by_owner

        collector.record_datastore_lock_released(
            "10.0.0.1:830", "candidate", 5.0, owner_id="ephemeral-tenant"
        )
        assert "ephemeral-tenant" not in collector._live_sessions_by_owner

        snap = StatsService(collector).get_snapshot(owner_id="ephemeral-tenant", scope="tenant")
        assert snap.sessions.active == 0
        assert snap.sessions.datastore_locks_active == 0
        assert snap.sessions.created_total == 1

    def test_post_schemas_validate_attributes_stats_to_caller_owner(self):
        app = _make_multi_tenant_app()
        schema_svc = app.state.schema_service

        def _fake_validate_path(*, path, profile_id="default", stats_recorder=None):
            if stats_recorder is not None:
                stats_recorder.record_schema_validation("gnmi", True, 1.25)

        with TestClient(app) as client:
            with patch.object(
                schema_svc._schema_manager, "get_or_create_context", return_value=MagicMock()
            ), patch.object(
                schema_svc._schema_manager, "validate_path", side_effect=_fake_validate_path
            ):
                resp = client.post(
                    "/api/v1/schemas/validate",
                    headers=ALICE_HEADERS,
                    json={
                        "adhoc_endpoint": {
                            "target": "10.1.1.1:57400",
                            "protocol": "gnmi",
                            "insecure": True,
                        },
                        "operations": [{"op_type": "get", "paths": ["/interfaces"]}],
                    },
                )
                assert resp.status_code == 200
                assert resp.json()["valid"] is True

            alice_stats = client.get("/api/v1/stats", headers=ALICE_HEADERS).json()
            bob_stats = client.get("/api/v1/stats", headers=BOB_HEADERS).json()
            assert alice_stats["schemas"]["validations_passed"] == 1
            assert alice_stats["operations"]["total"] == 0
            assert bob_stats["schemas"]["validations_passed"] == 0
