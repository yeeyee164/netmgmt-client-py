# -*- encoding: utf-8 -*-
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import pytest

from application.operation_mapper import OperationRequestMapper
from cli.cmd import FileConfigBuilder, FileConfigError, build_args, config_builder, parse_args
from config.delivery import DeliveryMode
from config.model import OutputConfig, OutputFormat, OutputType, Protocol
from config.operations import (
    CapabilitiesOperation,
    EditConfigOperation,
    GetOperation,
    NetconfTransactionOperation,
    SetOperation,
    SubscribeOperation,
    TransactionType,
)
from config.protocol_options import GNMIOptions, NetconfOptions
from config.selectors import FilterSelector
from modules.output import OutputHandler

pytestmark = pytest.mark.unit


class TestCLIConfigBuilderOutputs:
    def test_cli_output_type_file_uses_output_file_arg(self):
        parsed = parse_args([
            "-t", "10.0.0.1:57401",
            "--output-type", "file",
            "--output-file", "/tmp/gnmi_out.json",
            "--output-format", "json",
            "gnmi", "capability",
        ])
        assert len(parsed.outputs) == 1
        out = parsed.outputs[0]
        assert out.output_type == OutputType.FILE
        assert out.format == OutputFormat.JSON
        assert out.path == "/tmp/gnmi_out.json"

    def test_cli_output_type_file_without_output_file_raises_value_error(self):
        with pytest.raises(ValueError, match="path must be specified"):
            parse_args([
                "-t", "10.0.0.1:57401",
                "--output-type", "file",
                "gnmi", "capability",
            ])

    def test_cli_output_type_syslog_uses_syslog_host_and_port(self):
        parsed = parse_args([
            "-t", "10.0.0.1:57401",
            "--output-type", "syslog",
            "--output-syslog-host", "10.20.30.40",
            "--output-syslog-port", "1514",
            "gnmi", "capability",
        ])
        assert len(parsed.outputs) == 1
        out = parsed.outputs[0]
        assert out.output_type == OutputType.SYSLOG
        assert out.syslog_host == "10.20.30.40"
        assert out.syslog_port == 1514

    def test_cli_output_type_syslog_falls_back_to_syslog_server(self):
        parsed = parse_args([
            "-t", "10.0.0.1:57401",
            "--output-type", "syslog",
            "--syslog-server", "10.20.30.41:5514",
            "gnmi", "capability",
        ])
        out = parsed.outputs[0]
        assert out.output_type == OutputType.SYSLOG
        assert out.syslog_host == "10.20.30.41"
        assert out.syslog_port == 5514

    @patch("modules.output.logging.handlers.SysLogHandler")
    def test_output_handler_syslog_emission_and_close(self, mock_syslog_cls):
        mock_handler = MagicMock()
        mock_syslog_cls.return_value = mock_handler

        out_cfg = parse_args([
            "-t", "10.0.0.1:57401",
            "--output-type", "syslog",
            "--output-syslog-host", "10.10.10.50",
            "--output-syslog-port", "514",
            "gnmi", "capability",
        ]).outputs[0]

        oh = OutputHandler(out_cfg)
        mock_syslog_cls.assert_called_once_with(address=("10.10.10.50", 514))
        oh.write({
            "target": "10.0.0.1:57401",
            "protocol": "gnmi",
            "rpc": "capability",
            "data": SimpleNamespace(
                gNMI_version="0.8.0",
                supported_encodings=[],
                supported_models=[],
            ),
        })
        mock_handler.emit.assert_called_once()
        emitted_msg = mock_handler.emit.call_args[0][0].msg
        assert "\n" not in emitted_msg
        assert '": "' not in emitted_msg
        oh.close()
        mock_handler.close.assert_called_once()

    def test_output_handler_cli_pretty_vs_file_compact_json_and_xml(self, tmp_path):
        import io
        import json

        cap_data = SimpleNamespace(
            gNMI_version="0.8.0",
            supported_encodings=[],
            supported_models=[],
        )

        # 1. CLI (STDOUT / STDERR) JSON remains prettified
        for out_type in (OutputType.STDOUT, OutputType.STDERR):
            oh_cli = OutputHandler(OutputConfig(output_type=out_type, format=OutputFormat.JSON))
            buf = io.StringIO()
            oh_cli.stream = buf
            oh_cli.write({
                "target": "10.0.0.1:57401",
                "protocol": "gnmi",
                "rpc": "capability",
                "data": cap_data,
            })
            text = buf.getvalue()
            assert '\n  "' in text
            assert json.loads(text)["gNMI_version"] == "0.8.0"

        # 2. FILE JSON (normal + error) has no indentation
        out_json_file = tmp_path / "telemetry.json"
        oh_file = OutputHandler(OutputConfig(output_type=OutputType.FILE, format=OutputFormat.JSON, path=str(out_json_file)))
        oh_file.write({
            "target": "10.0.0.1:57401",
            "protocol": "gnmi",
            "rpc": "capability",
            "data": cap_data,
        })
        oh_file.write({
            "target": "10.0.0.1:57401",
            "protocol": "gnmi",
            "rpc": "get",
            "data": None,
            "error": "RPC failed",
        })
        oh_file.close()

        lines = out_json_file.read_text(encoding="utf-8").splitlines()
        assert len(lines) == 2
        for line in lines:
            assert '": "' not in line
            assert "\n" not in line
        assert json.loads(lines[0])["gNMI_version"] == "0.8.0"
        assert json.loads(lines[1])["error"] == "RPC failed"

        # 3. CLI XML remains prettified vs FILE XML is compact
        xml_reply = SimpleNamespace(xml="<rpc-reply><data><interfaces><interface><name>mgmt0</name></interface></interfaces></data></rpc-reply>")
        oh_cli_xml = OutputHandler(OutputConfig(output_type=OutputType.STDOUT, format=OutputFormat.XML))
        xml_buf = io.StringIO()
        oh_cli_xml.stream = xml_buf
        oh_cli_xml.write({"target": "10.0.0.1:830", "protocol": "netconf", "rpc": "get", "data": xml_reply})
        assert "\n  <data>" in xml_buf.getvalue()

        out_xml_file = tmp_path / "telemetry.xml"
        oh_file_xml = OutputHandler(OutputConfig(output_type=OutputType.FILE, format=OutputFormat.XML, path=str(out_xml_file)))
        oh_file_xml.write({"target": "10.0.0.1:830", "protocol": "netconf", "rpc": "get", "data": xml_reply})
        oh_file_xml.close()
        file_xml_text = out_xml_file.read_text(encoding="utf-8").strip()
        assert "\n" not in file_xml_text
        assert "  <" not in file_xml_text
        assert "<name>mgmt0</name>" in file_xml_text


class TestGlobalConfigAndPrecedence:
    def test_global_config_requires_protocol_subcommand(self, tmp_path):
        g_file = tmp_path / "global.yaml"
        g_file.write_text("global:\n  username: admin\n", encoding="utf-8")

        args = build_args(["-g", str(g_file)])
        with pytest.raises(FileConfigError, match="requires a protocol subcommand"):
            config_builder(args)

    def test_global_config_rejects_protocol_pipeline_keys(self, tmp_path):
        g_file = tmp_path / "bad_global.yaml"
        g_file.write_text("protocol: gnmi\ntargets:\n  10.0.0.1:57401: {}\n", encoding="utf-8")

        args = build_args(["-g", str(g_file), "gnmi", "capability"])
        with pytest.raises(FileConfigError, match="cannot define protocol pipeline keys"):
            config_builder(args)

    def test_precedence_cli_over_target_over_proto_over_global_config(self, tmp_path):
        g_file = tmp_path / "global.yaml"
        g_file.write_text(
            """
global:
  username: g_user
  password: g_pass
  insecure: true
  timeout: 15
  retry_count: 1
  log_level: INFO
devices:
  leaf1:
    target: 10.0.0.10:57401
    protocol: gnmi
    username: dev_user
outputs:
  syslog_sink:
    output-type: syslog
    syslog_host: 10.9.9.9
    syslog_port: 514
    format: json
schema:
  yang_dirs:
    - /global/yang
  validate: false
""",
            encoding="utf-8",
        )
        p_file = tmp_path / "proto.yaml"
        p_file.write_text(
            """
protocol: gnmi
timeout: 25
targets:
  leaf1_alias:
    device_id: leaf1
    password: tgt_pass
    output: syslog_sink
    schema:
      validate: true
    operations:
      - get:
          type: all
          path:
            - /system/state/hostname
""",
            encoding="utf-8",
        )

        # CLI overrides log_level back to ERROR and timeout to 45, leaving password from target and username from device
        parsed = parse_args([
            "-g", str(g_file),
            "gnmi", "-c", str(p_file),
            "--log-level", "ERROR",
            "--timeout", "45",
        ])
        assert len(parsed.sessions) == 1
        sess = parsed.sessions[0]
        assert sess.target == "10.0.0.10:57401"
        assert sess.username == "dev_user"
        assert sess.password == "tgt_pass"
        assert sess.insecure is True
        assert sess.execution.timeout == 45
        assert sess.execution.retry_count == 1
        assert sess.schema.validate is True
        assert sess.schema.yang_dirs == (Path("/global/yang"),)
        assert parsed.log_level == "ERROR"
        assert parsed.outputs[0].output_type == OutputType.SYSLOG
        assert parsed.outputs[0].syslog_host == "10.9.9.9"
        assert parsed.session_outputs == [("syslog_sink",)]
        assert parsed.targets == ["10.0.0.10:57401"]

    def test_global_config_devices_with_cli_device_id(self, tmp_path):
        g_file = tmp_path / "global.yaml"
        g_file.write_text(
            """
devices:
  srl1:
    target: 172.20.20.2:57401
    protocol: gnmi
    username: admin
    password: secret
    insecure: true
""",
            encoding="utf-8",
        )
        parsed = parse_args([
            "-g", str(g_file),
            "gnmi", "get",
            "--device-id", "srl1",
            "--type", "all",
            "--path", "/system/state/hostname",
            "--validate-only",
        ])
        assert len(parsed.sessions) == 1
        assert parsed.sessions[0].target == "172.20.20.2:57401"
        assert parsed.requests[0].device_id == "srl1"
        assert parsed.requests[0].validate_only is True
        assert parsed.sessions[0].operation.read_scope == "all"


class TestCLIFlagPlacementAndProtocolAdditions:
    def test_common_flags_after_subcommand_and_encoding_not_shadowed(self):
        parsed = parse_args([
            "gnmi", "-e", "json", "set",
            "-t", "10.0.0.1:57401",
            "-u", "admin", "-p", "pw", "-i",
            "--timeout", "12", "--retry-count", "2",
            "--update", "/system/config/hostname:::string:::leaf-01",
        ])
        sess = parsed.sessions[0]
        assert sess.target == "10.0.0.1:57401"
        assert sess.execution.timeout == 12
        assert sess.execution.retry_count == 2
        assert isinstance(sess.operation, SetOperation)
        assert sess.operation.protocol_options.encoding == "json"

    def test_gnmi_subscribe_heartbeat_and_suppress_redundant(self):
        parsed = parse_args([
            "-t", "10.0.0.1:57401",
            "gnmi", "-e", "proto", "subscribe",
            "--path", "/interfaces",
            "--mode", "stream",
            "--sub-mode", "sample",
            "--sample-interval", "15",
            "--heartbeat-interval", "60",
            "--suppress-redundant",
        ])
        op = parsed.sessions[0].operation
        assert isinstance(op, SubscribeOperation)
        assert op.delivery.interval == 15
        assert op.delivery.heartbeat == 60
        assert op.delivery.suppress_redundant is True
        assert op.protocol_options.encoding == "proto"

    def test_netconf_new_subcommands_filter_type_device_and_structured_edit(self):
        for cmd, tx_type in (
            ("lock", TransactionType.LOCK),
            ("unlock", TransactionType.UNLOCK),
            ("validate", TransactionType.VALIDATE),
        ):
            parsed = parse_args(["-t", "10.0.0.1:830", "netconf", cmd])
            op = parsed.sessions[0].operation
            assert isinstance(op, NetconfTransactionOperation)
            assert op.operation == tx_type

        parsed_get = parse_args([
            "-t", "10.0.0.1:830",
            "netconf", "--device", "sros",
            "get-config",
            "--source", "running",
            "--filter", "/interfaces",
            "--filter-type", "subtree",
        ])
        get_op = parsed_get.sessions[0].operation
        assert isinstance(get_op, GetOperation)
        assert isinstance(get_op.selector, FilterSelector)
        assert get_op.selector.filter_type == "subtree"
        assert get_op.protocol_options.device == "sros"
        assert parsed_get.requests[0].operations[0].options["device"] == "sros"

        parsed_edit = parse_args([
            "-t", "10.0.0.1:830",
            "netconf", "--device", "junos",
            "edit-config",
            "--target", "candidate",
            "--update", "/interfaces/interface[name=mgmt0]/config/description:::string:::hi",
            "--delete", "/interfaces/interface[name=eth1]",
        ])
        edit_op = parsed_edit.sessions[0].operation
        assert isinstance(edit_op, SetOperation)
        assert len(edit_op.changes) == 2
        assert edit_op.protocol_options.target_datastore == "candidate"
        assert edit_op.protocol_options.device == "junos"


class TestYAMLSubscriptionsTargetAliasAndSchemaFix:
    def test_yaml_reusable_subscriptions_update_only_false_and_operations_subscribe(self, tmp_path):
        cfg_file = tmp_path / "sub_reuse.yaml"
        cfg_file.write_text(
            """
protocol: gnmi
subscriptions:
  if_counters:
    mode: stream
    encoding: json_ietf
    update_only: false
    subscription:
      path:
        - /interfaces/interface[name=mgmt0]/state/counters
      mode: sample
      sample_interval: 10
      heartbeat: 30
      suppress_redundant: true

targets:
  alias_one:
    target: 10.1.1.1:57401
    timeout: 42
    retry_count: 3
    subscriptions:
      - if_counters
  alias_two:
    target: 10.1.1.2:57401
    operations:
      - subscribe:
          ref: if_counters
      - subscribe:
          mode: once
          subscription:
            path:
              - /system/state/hostname
""",
            encoding="utf-8",
        )
        parsed = FileConfigBuilder(str(cfg_file), protocol="gnmi").build()
        assert len(parsed.sessions) == 2

        s1 = parsed.sessions[0]
        assert s1.target == "10.1.1.1:57401"
        assert s1.execution.timeout == 42
        assert s1.execution.retry_count == 3
        assert isinstance(s1.operation, SubscribeOperation)
        assert s1.operation.delivery.mode == DeliveryMode.PERIODIC
        assert s1.operation.delivery.heartbeat == 30
        assert s1.operation.delivery.suppress_redundant is True
        assert s1.operation.protocol_options.updates_only is False

        s2 = parsed.sessions[1]
        assert s2.target == "10.1.1.2:57401"
        assert len(s2.operations) == 2
        assert isinstance(s2.operations[0], SubscribeOperation)
        assert s2.operations[0].subscription_name == "if_counters"
        assert isinstance(s2.operations[1], SubscribeOperation)
        assert s2.operations[1].delivery.mode == DeliveryMode.SNAPSHOT

    def test_yaml_netconf_structured_edit_config_with_target_candidate(self, tmp_path):
        cfg_file = tmp_path / "nc_struct.yaml"
        cfg_file.write_text(
            """
protocol: netconf
targets:
  172.20.20.2:830:
    device: sros
    operations:
      - edit-config:
          target: candidate
          update:
            - /interfaces/interface[name=mgmt0]/config/description:::string:::ok
          create:
            - /system/config/hostname:::string:::srl-1
          remove:
            - /system/config/domain-name
""",
            encoding="utf-8",
        )
        parsed = FileConfigBuilder(str(cfg_file), protocol="netconf").build()
        op = parsed.sessions[0].operation
        assert isinstance(op, EditConfigOperation)
        assert op.protocol_options.target_datastore == "candidate"
        assert op.protocol_options.device == "sros"
        assert len(op.changes) == 3

    def test_operation_mapper_does_not_force_schema_validate_when_false(self):
        parsed = parse_args([
            "-t", "10.0.0.1:57401",
            "--yang-dir", "/tmp/models",
            "gnmi", "capability",
        ])
        assert parsed.sessions[0].schema.validate is False
        req = parsed.requests[0]
        assert req.schema_validate is False
        rebuilt = OperationRequestMapper.build_session_config(req, req.adhoc_endpoint)
        assert rebuilt.schema.validate is False
        assert rebuilt.schema.yang_dirs == (Path("/tmp/models"),)


class TestCLIHelpOrderingAndDevicePlacement:
    @staticmethod
    def _capture_help(argv):
        import contextlib
        import io
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            with pytest.raises(SystemExit) as exc_info:
                build_args(argv)
        assert exc_info.value.code == 0
        return buf.getvalue()

    def test_gnmi_help_orders_protocol_before_global_and_schema(self):
        out = self._capture_help(["gnmi", "--help"])
        assert "[Global Options] [Schema Options] gnmi [gNMI Options] <operation> ..." in out
        idx_gnmi = out.index("gNMI Options:")
        idx_global = out.index("Global Options:")
        idx_schema = out.index("Schema Options:")
        assert idx_gnmi < idx_global < idx_schema

    def test_gnmi_set_help_orders_op_then_protocol_then_global_then_schema(self):
        out = self._capture_help(["gnmi", "set", "--help"])
        assert "[Global Options] [Schema Options] gnmi [gNMI Options] set [gNMI Set Options]" in out
        idx_set = out.index("gNMI Set Options:")
        idx_gnmi = out.index("gNMI Options:")
        idx_global = out.index("Global Options:")
        idx_schema = out.index("Schema Options:")
        assert idx_set < idx_gnmi < idx_global < idx_schema
        assert "--update-type" in out
        assert "--replace-type" in out

    def test_gnmi_capability_help_orders_global_before_schema(self):
        out = self._capture_help(["gnmi", "capability", "--help"])
        assert "[Global Options] [Schema Options] gnmi capability" in out
        assert "gNMI Options:" not in out
        assert out.index("Global Options:") < out.index("Schema Options:")

    def test_netconf_and_edit_config_help_ordering(self):
        nc_out = self._capture_help(["netconf", "--help"])
        assert "[Global Options] [Schema Options] netconf [NETCONF Options] <operation> ..." in nc_out
        assert nc_out.index("NETCONF Options:") < nc_out.index("Global Options:") < nc_out.index("Schema Options:")

        edit_out = self._capture_help(["netconf", "edit-config", "--help"])
        assert "[Global Options] [Schema Options] netconf [NETCONF Options] edit-config [NETCONF Edit-Config Options]" in edit_out
        idx_edit = edit_out.index("NETCONF Edit-Config Options:")
        idx_nc = edit_out.index("NETCONF Options:")
        idx_global = edit_out.index("Global Options:")
        idx_schema = edit_out.index("Schema Options:")
        assert idx_edit < idx_nc < idx_global < idx_schema

    def test_netconf_device_flag_accepted_after_operation(self):
        parsed = parse_args([
            "-t", "10.0.0.1:830",
            "netconf", "get",
            "--device", "junos",
            "--filter", "/interfaces",
        ])
        assert parsed.sessions[0].operation.protocol_options.device == "junos"


class TestPerTargetOutputRouting:
    def test_yaml_target_output_tag_selection_and_unary_routing(self, tmp_path):
        from application.dto import ExecutionResultDTO, StepResultDTO
        from cli.runner import CLIApplicationRunner
        from specs.gnmi import gnmi_pb2

        sink_a_path = tmp_path / "sink_a.json"
        sink_b_path = tmp_path / "sink_b.json"
        unused_path = tmp_path / "unused.json"
        cfg_file = tmp_path / "routed_unary.yaml"
        cfg_file.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: file",
                f"    path: {sink_a_path}",
                "    format: json",
                "  sink_b:",
                "    output-type: file",
                f"    path: {sink_b_path}",
                "    format: json",
                "  unused_sink:",
                "    output-type: file",
                f"    path: {unused_path}",
                "    format: json",
                "targets:",
                "  router_a:",
                "    host: 10.0.0.1",
                "    port: 57400",
                "    outputs:",
                "      - sink_a",
                "    operations:",
                "      - get:",
                "          paths: [/system]",
                "  router_b:",
                "    host: 10.0.0.2",
                "    port: 57400",
                "    output: sink_b",
                "    operations:",
                "      - get:",
                "          paths: [/interfaces]",
            ]),
            encoding="utf-8",
        )

        parsed = FileConfigBuilder(str(cfg_file), protocol="gnmi").build()
        assert parsed.session_outputs == [("sink_a",), ("sink_b",)]

        resp_a = gnmi_pb2.GetResponse(
            notification=[
                gnmi_pb2.Notification(
                    timestamp=1,
                    update=[
                        gnmi_pb2.Update(
                            path=gnmi_pb2.Path(elem=[gnmi_pb2.PathElem(name="node")]),
                            val=gnmi_pb2.TypedValue(string_val="VALUE_FROM_A"),
                        )
                    ],
                )
            ]
        )
        resp_b = gnmi_pb2.GetResponse(
            notification=[
                gnmi_pb2.Notification(
                    timestamp=2,
                    update=[
                        gnmi_pb2.Update(
                            path=gnmi_pb2.Path(elem=[gnmi_pb2.PathElem(name="node")]),
                            val=gnmi_pb2.TypedValue(string_val="VALUE_FROM_B"),
                        )
                    ],
                )
            ]
        )
        fake_results = [
            ExecutionResultDTO(
                target="10.0.0.1:57400",
                protocol="gnmi",
                success=True,
                results=[StepResultDTO(op_type="get", success=True, data=resp_a)],
            ),
            ExecutionResultDTO(
                target="10.0.0.2:57400",
                protocol="gnmi",
                success=True,
                results=[StepResultDTO(op_type="get", success=True, data=resp_b)],
            ),
        ]

        with patch("cli.runner.DeviceOperationService.execute_batch", return_value=fake_results):
            results = CLIApplicationRunner.execute(parsed)

        assert len(results) == 2
        assert sink_a_path.exists()
        assert sink_b_path.exists()
        assert not unused_path.exists(), "Unreferenced file output must not be opened or created"
        a_text = sink_a_path.read_text(encoding="utf-8")
        b_text = sink_b_path.read_text(encoding="utf-8")
        assert "VALUE_FROM_A" in a_text and "VALUE_FROM_B" not in a_text
        assert "VALUE_FROM_B" in b_text and "VALUE_FROM_A" not in b_text

    def test_yaml_target_output_tag_selection_streaming_routing(self, tmp_path):
        from cli.runner import CLIApplicationRunner, CLIStreamRunner

        sink_a_path = tmp_path / "stream_a.json"
        sink_b_path = tmp_path / "stream_b.json"
        cfg_file = tmp_path / "routed_stream.yaml"
        cfg_file.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: file",
                f"    path: {sink_a_path}",
                "    format: json",
                "  sink_b:",
                "    output-type: file",
                f"    path: {sink_b_path}",
                "    format: json",
                "subscriptions:",
                "  iface_sub:",
                "    paths: [/interfaces]",
                "targets:",
                "  router_a:",
                "    host: 10.0.0.1",
                "    port: 57400",
                "    outputs: [sink_a]",
                "    subscriptions: [iface_sub]",
                "  router_b:",
                "    host: 10.0.0.1",
                "    port: 57400",
                "    output: sink_b",
                "    subscriptions: [iface_sub]",
            ]),
            encoding="utf-8",
        )

        parsed = FileConfigBuilder(str(cfg_file), protocol="gnmi").build()
        assert parsed.session_outputs == [("sink_a",), ("sink_b",)]

        mock_sub_svc = MagicMock()
        mock_sub_svc.is_poll_subscription.return_value = False
        mock_sub_svc.has_active_threads.return_value = False

        counter = {"idx": 0}

        def fake_start(request, shared_queue=None):
            counter["idx"] += 1
            sid = f"sub_{counter['idx']}"
            shared_queue.put({
                "session_id": sid,
                "target": request.adhoc_endpoint.target,
                "protocol": "gnmi",
                "data": {"stream_idx": counter["idx"]},
            })
            return sid

        mock_sub_svc.start_subscription.side_effect = fake_start

        with patch(
            "cli.runner.CLIStreamRunner",
            side_effect=lambda **kw: CLIStreamRunner(subscription_service=mock_sub_svc, **kw),
        ):
            results = CLIApplicationRunner.execute(parsed)

        assert results == []
        a_text = sink_a_path.read_text(encoding="utf-8")
        b_text = sink_b_path.read_text(encoding="utf-8")
        assert "'stream_idx': 1" in a_text and "'stream_idx': 2" not in a_text
        assert "'stream_idx': 2" in b_text and "'stream_idx': 1" not in b_text

    def test_yaml_target_unknown_or_empty_output_tag_raises(self, tmp_path):
        unknown_cfg = tmp_path / "unknown_tag.yaml"
        unknown_cfg.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: stdout",
                "targets:",
                "  r1:",
                "    host: 10.0.0.1",
                "    outputs: [does_not_exist]",
                "    operations:",
                "      - capability: {}",
            ]),
            encoding="utf-8",
        )
        with pytest.raises(FileConfigError, match="unknown output tag.*does_not_exist"):
            FileConfigBuilder(str(unknown_cfg), protocol="gnmi").build()

        empty_cfg = tmp_path / "empty_tags.yaml"
        empty_cfg.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: stdout",
                "targets:",
                "  r1:",
                "    host: 10.0.0.1",
                "    outputs: []",
                "    operations:",
                "      - capability: {}",
            ]),
            encoding="utf-8",
        )
        with pytest.raises(FileConfigError, match="cannot be empty"):
            FileConfigBuilder(str(empty_cfg), protocol="gnmi").build()

    def test_cli_output_flag_overrides_yaml_per_target_output_routing(self, tmp_path):
        cfg_file = tmp_path / "override.yaml"
        cfg_file.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: file",
                f"    path: {tmp_path / 'a.json'}",
                "targets:",
                "  r1:",
                "    host: 10.0.0.1",
                "    outputs: [sink_a]",
                "    operations:",
                "      - capability: {}",
            ]),
            encoding="utf-8",
        )
        parsed = parse_args(["--output-type", "stderr", "gnmi", "-c", str(cfg_file)])
        assert parsed.session_outputs == []
        assert len(parsed.outputs) == 1
        assert parsed.outputs[0].output_type == OutputType.STDERR

    def test_untagged_yaml_target_defaults_to_stdout_json_without_broadcast(self, tmp_path, capsys):
        from application.dto import ExecutionResultDTO, StepResultDTO
        from cli.runner import CLIApplicationRunner
        from specs.gnmi import gnmi_pb2

        sink_a_path = tmp_path / "sink_a.json"
        cfg_file = tmp_path / "mixed_routing.yaml"
        cfg_file.write_text(
            "\n".join([
                "outputs:",
                "  sink_a:",
                "    output-type: file",
                f"    path: {sink_a_path}",
                "    format: json",
                "targets:",
                "  router_a:",
                "    host: 10.0.0.1",
                "    port: 57400",
                "    output: sink_a",
                "    operations:",
                "      - get:",
                "          paths: [/system]",
                "  router_b:",
                "    host: 10.0.0.2",
                "    port: 57400",
                "    operations:",
                "      - get:",
                "          paths: [/interfaces]",
            ]),
            encoding="utf-8",
        )

        parsed = FileConfigBuilder(str(cfg_file), protocol="gnmi").build()
        assert parsed.session_outputs == [("sink_a",), ()]

        resp_a = gnmi_pb2.GetResponse(
            notification=[
                gnmi_pb2.Notification(
                    timestamp=1,
                    update=[
                        gnmi_pb2.Update(
                            path=gnmi_pb2.Path(elem=[gnmi_pb2.PathElem(name="node")]),
                            val=gnmi_pb2.TypedValue(string_val="ONLY_FILE_A"),
                        )
                    ],
                )
            ]
        )
        resp_b = gnmi_pb2.GetResponse(
            notification=[
                gnmi_pb2.Notification(
                    timestamp=2,
                    update=[
                        gnmi_pb2.Update(
                            path=gnmi_pb2.Path(elem=[gnmi_pb2.PathElem(name="node")]),
                            val=gnmi_pb2.TypedValue(string_val="ONLY_STDOUT_B"),
                        )
                    ],
                )
            ]
        )
        fake_results = [
            ExecutionResultDTO(
                target="10.0.0.1:57400",
                protocol="gnmi",
                success=True,
                results=[StepResultDTO(op_type="get", success=True, data=resp_a)],
            ),
            ExecutionResultDTO(
                target="10.0.0.2:57400",
                protocol="gnmi",
                success=True,
                results=[StepResultDTO(op_type="get", success=True, data=resp_b)],
            ),
        ]

        with patch("cli.runner.DeviceOperationService.execute_batch", return_value=fake_results):
            CLIApplicationRunner.execute(parsed)

        captured_out = capsys.readouterr().out
        a_text = sink_a_path.read_text(encoding="utf-8")
        assert "ONLY_FILE_A" in a_text and "ONLY_STDOUT_B" not in a_text
        assert "ONLY_STDOUT_B" in captured_out and "ONLY_FILE_A" not in captured_out

        # When outputs: defines a sink but zero targets select it, it must not be created
        unselected_file = tmp_path / "never_created.json"
        unselected_cfg = tmp_path / "all_untagged.yaml"
        unselected_cfg.write_text(
            "\n".join([
                "outputs:",
                "  unused_sink:",
                "    output-type: file",
                f"    path: {unselected_file}",
                "    format: json",
                "targets:",
                "  router_c:",
                "    host: 10.0.0.3",
                "    port: 57400",
                "    operations:",
                "      - get:",
                "          paths: [/system]",
            ]),
            encoding="utf-8",
        )
        parsed_unselected = FileConfigBuilder(str(unselected_cfg), protocol="gnmi").build()
        assert parsed_unselected.session_outputs == [()]
        with patch("cli.runner.DeviceOperationService.execute_batch", return_value=[fake_results[1]]):
            CLIApplicationRunner.execute(parsed_unselected)
        assert not unselected_file.exists()

    def test_protocol_yaml_outputs_overwrite_matching_global_config_tags(self, tmp_path):
        g_file = tmp_path / "global.yaml"
        g_file.write_text(
            "\n".join([
                "outputs:",
                "  shared_sink:",
                "    output-type: file",
                f"    path: {tmp_path / 'global.json'}",
                "    format: json",
                "  global_only:",
                "    output-type: syslog",
                "    syslog_host: 10.9.9.9",
                "    syslog_port: 514",
                "    format: json",
            ]),
            encoding="utf-8",
        )
        p_file = tmp_path / "proto.yaml"
        p_file.write_text(
            "\n".join([
                "protocol: gnmi",
                "outputs:",
                "  shared_sink:",
                "    output-type: file",
                f"    path: {tmp_path / 'proto.json'}",
                "    format: json",
                "targets:",
                "  r1:",
                "    host: 10.0.0.1",
                "    port: 57400",
                "    output: shared_sink",
                "    operations:",
                "      - capability: {}",
                "  r2:",
                "    host: 10.0.0.2",
                "    port: 57400",
                "    output: global_only",
                "    operations:",
                "      - capability: {}",
            ]),
            encoding="utf-8",
        )

        parsed = parse_args(["-g", str(g_file), "gnmi", "-c", str(p_file)])
        assert parsed.session_outputs == [("shared_sink",), ("global_only",)]
        by_name = {o.name: o for o in parsed.outputs}
        assert by_name["shared_sink"].path == str(tmp_path / "proto.json")
        assert by_name["global_only"].output_type == OutputType.SYSLOG
        assert by_name["global_only"].syslog_host == "10.9.9.9"

    def test_adhoc_cli_with_global_config_outputs_and_defaults(self, tmp_path):
        g_with_out = tmp_path / "global_with_out.yaml"
        g_with_out.write_text(
            "\n".join([
                "outputs:",
                "  g_file:",
                "    output-type: file",
                f"    path: {tmp_path / 'adhoc.json'}",
                "    format: text",
            ]),
            encoding="utf-8",
        )
        parsed_with = parse_args([
            "-g", str(g_with_out),
            "gnmi", "capability",
            "-t", "10.0.0.1:57400",
        ])
        assert parsed_with.session_outputs == []
        assert len(parsed_with.outputs) == 1
        assert parsed_with.outputs[0].output_type == OutputType.FILE
        assert parsed_with.outputs[0].path == str(tmp_path / "adhoc.json")
        assert parsed_with.outputs[0].format == OutputFormat.TEXT

        g_no_out = tmp_path / "global_no_out.yaml"
        g_no_out.write_text("global:\n  insecure: true\n", encoding="utf-8")
        parsed_default = parse_args([
            "-g", str(g_no_out),
            "gnmi", "capability",
            "-t", "10.0.0.1:57400",
        ])
        assert len(parsed_default.outputs) == 1
        assert parsed_default.outputs[0].output_type == OutputType.STDOUT
        assert parsed_default.outputs[0].format == OutputFormat.JSON

        parsed_override = parse_args([
            "-g", str(g_with_out),
            "--output-type", "stderr",
            "gnmi", "capability",
            "-t", "10.0.0.1:57400",
        ])
        assert len(parsed_override.outputs) == 1
        assert parsed_override.outputs[0].output_type == OutputType.STDERR

    def test_workbench_exported_gnmi_and_netconf_yaml_manifests_parse_cleanly(self, tmp_path):
        from config.operations import (
            CapabilitiesOperation,
            ChangeType,
            EditConfigOperation,
            GetOperation,
            NetconfTransactionOperation,
            SetOperation,
            TransactionType,
        )

        gnmi_yaml = tmp_path / "workbench_gnmi.yaml"
        gnmi_yaml.write_text(
            "\n".join([
                'protocol: "gnmi"',
                "targets:",
                "  172.20.20.2:57400:",
                "    operations:",
                "      - capability: {}",
                "      - get:",
                "          path:",
                '            - "/interfaces/interface[name=ethernet-1/1]/state"',
                '          type: "all"',
                '          encoding: "json_ietf"',
                "      - set:",
                "          update:",
                '            - "/interfaces/interface[name=ethernet-1/1]/config/description:::string:::Uplink-to-Core-01"',
                "          replace:",
                '            - "/interfaces/interface[name=ethernet-1/1]/config/mtu:::uint16:::9000"',
                "          delete:",
                '            - "/interfaces/interface[name=ethernet-1/1]/config/unused"',
                '          encoding: "json_ietf"',
            ]),
            encoding="utf-8",
        )
        parsed_gnmi = FileConfigBuilder(str(gnmi_yaml)).build()
        assert len(parsed_gnmi.sessions) == 1
        gnmi_ops = parsed_gnmi.sessions[0].operations
        assert isinstance(gnmi_ops[0], CapabilitiesOperation)
        assert isinstance(gnmi_ops[1], GetOperation)
        assert gnmi_ops[1].selector.paths == ("/interfaces/interface[name=ethernet-1/1]/state",)
        assert isinstance(gnmi_ops[2], SetOperation)
        assert [(c.operation, c.path, c.type, c.value) for c in gnmi_ops[2].changes] == [
            (ChangeType.DELETE, "/interfaces/interface[name=ethernet-1/1]/config/unused", None, None),
            (ChangeType.MERGE, "/interfaces/interface[name=ethernet-1/1]/config/description", "string", "Uplink-to-Core-01"),
            (ChangeType.REPLACE, "/interfaces/interface[name=ethernet-1/1]/config/mtu", "uint16", "9000"),
        ]

        netconf_yaml = tmp_path / "workbench_netconf.yaml"
        netconf_yaml.write_text(
            "\n".join([
                'protocol: "netconf"',
                "targets:",
                "  172.20.20.5:830:",
                "    operations:",
                "      - lock:",
                '          target: "candidate"',
                "      - edit-config:",
                '          target: "candidate"',
                '          default_operation: "merge"',
                "          commit: false",
                "          config: |",
                '            <config><system xmlns="http://openconfig.net/yang/system"><config><hostname>ocnos-pe-01</hostname></config></system></config>',
                "      - validate:",
                '          source: "candidate"',
                "      - commit:",
                "          confirmed: true",
                "          confirm_timeout: 60",
                "      - unlock:",
                '          target: "candidate"',
            ]),
            encoding="utf-8",
        )
        parsed_nc = FileConfigBuilder(str(netconf_yaml)).build()
        assert len(parsed_nc.sessions) == 1
        nc_ops = parsed_nc.sessions[0].operations
        assert isinstance(nc_ops[0], NetconfTransactionOperation)
        assert nc_ops[0].operation == TransactionType.LOCK
        assert isinstance(nc_ops[1], EditConfigOperation)
        assert nc_ops[1].protocol_options.commit is False
        assert nc_ops[1].protocol_options.target_datastore == "candidate"
        assert isinstance(nc_ops[2], NetconfTransactionOperation)
        assert nc_ops[2].operation == TransactionType.VALIDATE
        assert isinstance(nc_ops[3], NetconfTransactionOperation)
        assert nc_ops[3].operation == TransactionType.COMMIT
        assert nc_ops[3].confirmed is True
        assert nc_ops[3].confirm_timeout == 60
        assert isinstance(nc_ops[4], NetconfTransactionOperation)
        assert nc_ops[4].operation == TransactionType.UNLOCK


