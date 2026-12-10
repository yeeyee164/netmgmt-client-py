# -*- coding: utf-8 -*-
"""
CLI configuration builder translating command-line arguments into ParsedConfig.
"""
from typing import Any, Dict, List, Optional, Tuple

from application.devices import DeviceRegistryService
from application.dto import AdhocEndpointDTO
from config.delivery import DeliveryMode, DeliveryPolicy
from config.model import (
    ConnectionConfig,
    ExecutionConfig,
    OutputConfig,
    OutputFormat,
    OutputType,
    Protocol,
    SecurityProfile,
    SessionConfig,
)
from config.operations import (
    CapabilitiesOperation,
    Change,
    ChangeType,
    EditConfigOperation,
    GetConfigOperation,
    GetOperation,
    GetSchemaOperation,
    NetconfTransactionOperation,
    OperationConfig,
    SetOperation,
    SubscribeOperation,
    TransactionType,
)
from config.protocol_options import GNMIOptions, NetconfOptions
from config.schema import SchemaConfig
from config.selectors import FilterSelector, PathSelector
from cli.adapters import session_to_execution_request
from cli.cli_args import _parse_cli_mutation_flags
from cli.models import ConfigBuilder, ParsedConfig
from cli.normalizers import _parse_schema_config, parse_typed_mutation, resolve_delivery_mode
from util.utils import read_payload


def _is_real_value(val: Any, expected_types: Tuple[type, ...]) -> bool:
    return val is not None and isinstance(val, expected_types)


class CLIConfigBuilder(ConfigBuilder):
    """
    Parses all command-line arguments via argparse.
    Translates parsed arguments (merged with optional global settings) into a canonical ParsedConfig.
    """

    def __init__(self, args: Any, global_settings: Optional[Dict[str, Any]] = None):
        self.args = args
        self.global_settings: Dict[str, Any] = global_settings if isinstance(global_settings, dict) else {}
        self._global_block: Dict[str, Any] = (
            self.global_settings.get("global", {})
            if isinstance(self.global_settings.get("global"), dict)
            else {}
        )
        raw_explicit = getattr(args, "_explicit_args", None)
        self._explicit_args: set[str] = raw_explicit if isinstance(raw_explicit, set) else set()

    def _is_explicit(self, dest: str) -> bool:
        return dest in self._explicit_args

    def _get_global_value(self, *keys: str, default: Any = None) -> Any:
        for k in keys:
            if k in self._global_block:
                return self._global_block[k]
            if k in self.global_settings:
                return self.global_settings[k]
        return default

    def _resolve_scalar(
        self,
        cli_dest: str,
        *global_keys: str,
        default: Any,
        expected_types: Tuple[type, ...],
    ) -> Any:
        if self._is_explicit(cli_dest):
            return getattr(self.args, cli_dest)
        g_val = self._get_global_value(*global_keys, default=None)
        if g_val is not None:
            return g_val
        raw = getattr(self.args, cli_dest, None)
        if _is_real_value(raw, expected_types):
            return raw
        return default

    def _resolve_bool(self, cli_dest: str, *global_keys: str, default: bool = False) -> bool:
        if self._is_explicit(cli_dest):
            return bool(getattr(self.args, cli_dest))
        g_val = self._get_global_value(*global_keys, default=None)
        if g_val is not None:
            return bool(g_val)
        raw = getattr(self.args, cli_dest, None)
        if isinstance(raw, bool):
            return raw
        return default

    def _build_device_registry(self, default_protocol: str) -> Optional[DeviceRegistryService]:
        raw_devices = self.global_settings.get("devices")
        if not isinstance(raw_devices, dict) or not raw_devices:
            return None
        registry = DeviceRegistryService()
        g_user = self._get_global_value("username", default="")
        g_pass = self._get_global_value("password", default="")
        g_insecure = bool(self._get_global_value("insecure", default=False))
        g_sec = self._get_global_value("security", default={})
        if not isinstance(g_sec, dict):
            g_sec = {}

        for dev_id, dev_info in raw_devices.items():
            if not isinstance(dev_info, dict):
                continue
            dev_target = dev_info.get("target") or dev_info.get("host", "")
            dev_proto = dev_info.get("protocol") or default_protocol
            dev_sec = dev_info.get("security", {}) if isinstance(dev_info.get("security"), dict) else {}
            ep_dto = AdhocEndpointDTO(
                target=str(dev_target),
                protocol=str(dev_proto),
                username=dev_info.get("username", g_user),
                password=dev_info.get("password", g_pass),
                tls_ca=dev_sec.get("tls_ca", g_sec.get("tls_ca", "")) or None,
                tls_cert=dev_sec.get("tls_cert", g_sec.get("tls_cert", "")) or None,
                tls_key=dev_sec.get("tls_key", g_sec.get("tls_key", "")) or None,
                skip_verify=bool(dev_sec.get("skip_verify", g_sec.get("skip_verify", False))),
                insecure=bool(dev_info.get("insecure", g_insecure)),
                tls_server_name=dev_sec.get("tls_server_name", g_sec.get("tls_server_name", "")) or None,
                tls_version=dev_sec.get("tls_version", g_sec.get("tls_version", "")) or None,
                ssh_key=dev_sec.get("ssh_key", g_sec.get("ssh_key")) or None,
            )
            registry.register_device(str(dev_id), ep_dto)
        return registry

    def build(self) -> ParsedConfig:
        sessions: List[SessionConfig] = []
        debug_val = self._resolve_bool("debug", "debug", default=False)

        if not getattr(self.args, 'protocol', None) or not getattr(self.args, 'operation', None):
            print("[CLI] Error: You must specify a protocol and an operation, or use a --config file.")
            return ParsedConfig(sessions=[], debug=debug_val)

        times = self._resolve_scalar("times", "times", default=1, expected_types=(int,))
        if isinstance(times, bool) or times <= 0:
            print("[Config] times option should be positive integer. Ignore given value")
            times = 1

        timeout_val = self._resolve_scalar("timeout", "timeout", default=30, expected_types=(int,))
        if isinstance(timeout_val, bool) or timeout_val <= 0:
            timeout_val = 30

        retry_count_val = self._resolve_scalar("retry_count", "retry_count", default=0, expected_types=(int,))
        if isinstance(retry_count_val, bool) or retry_count_val < 0:
            retry_count_val = 0

        continue_on_error = self._resolve_bool("continue_on_error", "continue_on_error", "continue-on-error", default=False)
        validate_only = self._resolve_bool("validate_only", "validate_only", default=False)

        protocol = self.args.protocol.lower()
        operation = self.args.operation.lower()

        raw_targets = getattr(self.args, "target", None)
        targets = list(raw_targets) if isinstance(raw_targets, (list, tuple)) else ([raw_targets] if isinstance(raw_targets, str) and raw_targets else [])
        raw_dev_ids = getattr(self.args, "device_id", None)
        device_ids = list(raw_dev_ids) if isinstance(raw_dev_ids, (list, tuple)) else ([raw_dev_ids] if isinstance(raw_dev_ids, str) and raw_dev_ids else [])

        if not targets and not device_ids:
            raise ValueError("At least one --target (-t) or --device-id must be specified.")

        device_registry = self._build_device_registry(default_protocol=protocol)
        schema_cfg = self._build_schema_config()

        endpoint_specs: List[Tuple[str, Optional[str], Optional[AdhocEndpointDTO]]] = []
        for t in targets:
            endpoint_specs.append((t, None, None))
        for dev_id in device_ids:
            if device_registry is None or not device_registry.has_device(dev_id):
                raise ValueError(f"Device '{dev_id}' not found in --global-config 'devices:' inventory.")
            ep = device_registry.get_device(dev_id)
            if ep.protocol and ep.protocol.lower() != protocol:
                raise ValueError(
                    f"Device '{dev_id}' uses protocol '{ep.protocol}', but CLI invoked protocol '{protocol}'."
                )
            endpoint_specs.append((ep.target, dev_id, ep))

        session_device_ids: List[Optional[str]] = []
        resolved_targets: List[str] = []

        for target, dev_id, reg_ep in endpoint_specs:
            security_profile = self._build_security_profile(reg_ep=reg_ep)
            username = self._resolve_scalar(
                "username",
                "username",
                default=(reg_ep.username if reg_ep and reg_ep.username is not None else ""),
                expected_types=(str,),
            )
            if not self._is_explicit("username") and reg_ep and reg_ep.username is not None and not self._get_global_value("username"):
                username = reg_ep.username

            password = self._resolve_scalar(
                "password",
                "password",
                default=(reg_ep.password if reg_ep and reg_ep.password is not None else ""),
                expected_types=(str,),
            )
            if not self._is_explicit("password") and reg_ep and reg_ep.password is not None and not self._get_global_value("password"):
                password = reg_ep.password

            insecure_val = self._resolve_bool(
                "insecure",
                "insecure",
                default=(bool(reg_ep.insecure) if reg_ep else False),
            )
            if not self._is_explicit("insecure") and reg_ep is not None and self._get_global_value("insecure") is None:
                insecure_val = bool(reg_ep.insecure)

            conn = ConnectionConfig(
                target=target,
                username=username or "",
                password=password or "",
                security=security_profile,
                insecure=insecure_val,
            )
            exec_cfg = ExecutionConfig(
                timeout=timeout_val,
                retry_count=retry_count_val,
                times=times,
                continue_on_error=continue_on_error,
            )

            raw_paths = getattr(self.args, 'path', None)
            if isinstance(raw_paths, str):
                paths = [raw_paths]
            elif isinstance(raw_paths, (list, tuple)):
                paths = list(raw_paths)
            else:
                paths = []

            raw_prefix = getattr(self.args, "prefix", "")
            prefix = raw_prefix if isinstance(raw_prefix, str) else ""

            if protocol == 'gnmi':
                proto_enum = Protocol.GNMI
                op_obj = self._build_gnmi_operation(operation, paths, prefix, schema_validate=schema_cfg.validate)
            elif protocol == 'netconf':
                proto_enum = Protocol.NETCONF
                op_obj = self._build_netconf_operation(operation, paths)
            else:
                raise ValueError(f"Unknown protocol: {protocol}")

            session = SessionConfig(
                connection=conn,
                protocol=proto_enum,
                operation=op_obj,
                execution=exec_cfg,
                schema=schema_cfg,
            )
            sessions.append(session)
            session_device_ids.append(dev_id)
            resolved_targets.append(target)

        outputs = self._build_outputs()
        requests = [
            session_to_execution_request(sess, device_id=dev_id, validate_only=validate_only)
            for sess, dev_id in zip(sessions, session_device_ids)
        ]

        return ParsedConfig(
            sessions=sessions,
            outputs=outputs,
            targets=resolved_targets,
            debug=debug_val,
            log_level=self._resolve_scalar("log_level", "log_level", default="ERROR", expected_types=(str,)),
            syslog_server=self._resolve_scalar("syslog_server", "syslog_server", default="", expected_types=(str,)),
            log_file=self._resolve_scalar("log_file", "log_file", default="", expected_types=(str,)),
            requests=requests,
            device_registry=device_registry,
            stats=self._resolve_bool("stats", "stats", default=False),
            stats_format=self._resolve_scalar("stats_format", "stats_format", default="table", expected_types=(str,)) or "table",
            stats_file=self._resolve_scalar("stats_file", "stats_file", default=None, expected_types=(str,)),
            validate_only=validate_only,
        )

    def _build_security_profile(self, reg_ep: Optional[AdhocEndpointDTO] = None) -> SecurityProfile:
        g_sec = self._get_global_value("security", default={})
        if not isinstance(g_sec, dict):
            g_sec = {}

        def _sec_field(cli_dest: str, sec_key: str, default: str = "") -> str:
            if self._is_explicit(cli_dest):
                return getattr(self.args, cli_dest) or ""
            if reg_ep is not None and getattr(reg_ep, sec_key, None) is not None:
                return getattr(reg_ep, sec_key) or ""
            if sec_key in g_sec and g_sec[sec_key] is not None:
                return str(g_sec[sec_key])
            raw = getattr(self.args, cli_dest, None)
            return raw if isinstance(raw, str) else default

        def _sec_bool(cli_dest: str, sec_key: str, default: bool = False) -> bool:
            if self._is_explicit(cli_dest):
                return bool(getattr(self.args, cli_dest))
            if reg_ep is not None and getattr(reg_ep, sec_key, None) is not None:
                return bool(getattr(reg_ep, sec_key))
            if sec_key in g_sec:
                return bool(g_sec[sec_key])
            raw = getattr(self.args, cli_dest, None)
            return raw if isinstance(raw, bool) else default

        ssh_key_val = _sec_field("ssh_key", "ssh_key", default="")
        return SecurityProfile(
            tls_ca=_sec_field("tls_ca", "tls_ca", default=""),
            tls_cert=_sec_field("tls_cert", "tls_cert", default=""),
            tls_key=_sec_field("tls_key", "tls_key", default=""),
            skip_verify=_sec_bool("skip_verify", "skip_verify", default=False),
            tls_server_name=_sec_field("tls_server_name", "tls_server_name", default=""),
            tls_version=_sec_field("tls_version", "tls_version", default="1.3") or "1.3",
            ssh_key=ssh_key_val or None if getattr(self.args, "ssh_key", None) is None and not ssh_key_val else ssh_key_val,
        )

    def _build_schema_config(self) -> SchemaConfig:
        base_schema = _parse_schema_config(
            self.global_settings.get("schema") or self._global_block.get("schema"),
            fallback_dict={**self.global_settings, **self._global_block},
        ) if self.global_settings else SchemaConfig()

        raw_yang_dirs = getattr(self.args, 'yang_dir', None)
        if self._is_explicit('yang_dir') or (_is_real_value(raw_yang_dirs, (list, tuple, str)) and raw_yang_dirs):
            yang_dirs = [raw_yang_dirs] if isinstance(raw_yang_dirs, str) else list(raw_yang_dirs)
        else:
            yang_dirs = list(base_schema.yang_dirs)

        raw_cache = getattr(self.args, 'yang_cache_dir', None)
        if self._is_explicit('yang_cache_dir') or (_is_real_value(raw_cache, str) and raw_cache):
            yang_cache_dir = raw_cache or None
        else:
            yang_cache_dir = base_schema.cache_dir

        raw_val = getattr(self.args, 'validate_schema', None)
        if self._is_explicit('validate_schema') or (isinstance(raw_val, bool) and raw_val):
            validate_schema = bool(raw_val)
        else:
            validate_schema = base_schema.validate

        raw_no_disc = getattr(self.args, 'no_auto_discovery', None)
        if self._is_explicit('no_auto_discovery') or (isinstance(raw_no_disc, bool) and raw_no_disc):
            auto_discovery = not bool(raw_no_disc)
        else:
            auto_discovery = base_schema.auto_discovery

        raw_no_fetch = getattr(self.args, 'no_auto_fetch', None)
        if self._is_explicit('no_auto_fetch') or (isinstance(raw_no_fetch, bool) and raw_no_fetch):
            auto_fetch = not bool(raw_no_fetch)
        else:
            auto_fetch = base_schema.auto_fetch

        raw_prof = getattr(self.args, 'schema_profile', None)
        if self._is_explicit('schema_profile') or (_is_real_value(raw_prof, str) and raw_prof):
            schema_profile = raw_prof or None
        else:
            schema_profile = base_schema.profile

        return SchemaConfig(
            yang_dirs=tuple(yang_dirs),
            cache_dir=yang_cache_dir,
            validate=bool(validate_schema),
            auto_discovery=bool(auto_discovery),
            auto_fetch=bool(auto_fetch),
            profile=schema_profile,
        )

    def _build_gnmi_operation(
        self,
        operation: str,
        paths: List[str],
        prefix: str,
        *,
        schema_validate: bool = False,
    ) -> OperationConfig:
        if operation in ('capability', 'capabilities'):
            return CapabilitiesOperation()

        raw_enc = getattr(self.args, "encoding", None)
        encoding = raw_enc if isinstance(raw_enc, str) and raw_enc else "json_ietf"

        if operation == 'get':
            raw_type = getattr(self.args, "type", None)
            if not isinstance(raw_type, str):
                raw_type = ""
            raw_dt = getattr(self.args, "data_type", None)
            if not isinstance(raw_dt, str):
                raw_dt = ""
            data_type = raw_type or raw_dt or 'all'
            return GetOperation(
                selector=PathSelector(paths=tuple(paths), prefix=prefix),
                read_scope=data_type,
                protocol_options=GNMIOptions(encoding=encoding),
            )

        if operation == 'set':
            changes: List[Change] = []
            require_type = not schema_validate
            gnmi_updates = _parse_cli_mutation_flags(self.args, 'update', require_type=require_type)
            gnmi_replaces = _parse_cli_mutation_flags(self.args, 'replace', require_type=require_type)

            raw_deletes = getattr(self.args, "delete", None)
            if not isinstance(raw_deletes, (list, tuple, str)):
                raw_deletes = getattr(self.args, "deletes", None)
            if isinstance(raw_deletes, str):
                raw_deletes = [raw_deletes]
            elif not isinstance(raw_deletes, (list, tuple)):
                raw_deletes = []
            gnmi_deletes = [d.strip() for d in raw_deletes if isinstance(d, str) and d.strip()]

            for p, t, v in gnmi_updates:
                changes.append(Change(path=p, operation=ChangeType.MERGE, value=v, type=t))
            for p, t, v in gnmi_replaces:
                changes.append(Change(path=p, operation=ChangeType.REPLACE, value=v, type=t))
            for d in gnmi_deletes:
                changes.append(Change(path=d, operation=ChangeType.DELETE, value=None))

            return SetOperation(
                changes=tuple(changes),
                prefix=prefix,
                protocol_options=GNMIOptions(encoding=encoding),
            )

        if operation in ('subscribe', 'stream', 'once', 'poll'):
            raw_mode = getattr(self.args, "mode", "stream")
            mode_str = (raw_mode if isinstance(raw_mode, str) else "stream").lower()
            raw_sub_mode = getattr(self.args, "sub_mode", getattr(self.args, "stream_mode", "sample"))
            sub_mode_str = (raw_sub_mode if isinstance(raw_sub_mode, str) else "sample").lower()
            del_mode = resolve_delivery_mode(mode_str, sub_mode_str)

            raw_interval = getattr(self.args, "sample_interval", getattr(self.args, "interval", 0))
            sample_interval = raw_interval if isinstance(raw_interval, int) and not isinstance(raw_interval, bool) else 0
            raw_hb = getattr(self.args, "heartbeat_interval", 0)
            heartbeat_interval = raw_hb if isinstance(raw_hb, int) and not isinstance(raw_hb, bool) else 0
            suppress_redundant = bool(getattr(self.args, "suppress_redundant", False)) if isinstance(getattr(self.args, "suppress_redundant", False), bool) else False

            del_policy = DeliveryPolicy(
                mode=del_mode,
                interval=sample_interval,
                heartbeat=heartbeat_interval,
                suppress_redundant=suppress_redundant,
            )
            upd_only_raw = getattr(self.args, "update_only", False) or getattr(self.args, "updates_only", False)
            updates_only = bool(upd_only_raw) if isinstance(upd_only_raw, bool) else False
            return SubscribeOperation(
                selector=PathSelector(paths=tuple(paths), prefix=prefix),
                delivery=del_policy,
                subscription_name="cli_execution",
                protocol_options=GNMIOptions(encoding=encoding, updates_only=updates_only),
            )

        raise ValueError(f"Unknown gNMI operation: {operation}")

    def _build_netconf_operation(self, operation: str, paths: List[str]) -> OperationConfig:
        device_name = self._resolve_scalar("device", "device", default="default", expected_types=(str,)) or "default"

        if operation in ('capability', 'capabilities'):
            return CapabilitiesOperation()

        if operation in ('get', 'get-config'):
            raw_filter_arg = getattr(self.args, "filter", "")
            raw_filter = read_payload(raw_filter_arg) if isinstance(raw_filter_arg, str) else ""
            raw_nc_xpath = getattr(self.args, "nc_xpath", None)
            nc_xpath = list(raw_nc_xpath) if isinstance(raw_nc_xpath, (list, tuple)) else []
            explicit_filter_type = getattr(self.args, "filter_type", None)
            if not isinstance(explicit_filter_type, str):
                explicit_filter_type = None

            if raw_filter:
                filter_type = explicit_filter_type or ("subtree" if raw_filter.strip().startswith('<') else "xpath")
                selector = FilterSelector(expression=raw_filter, filter_type=filter_type)
            elif nc_xpath:
                selector = PathSelector(paths=tuple(nc_xpath))
            elif paths:
                selector = PathSelector(paths=tuple(paths))
            else:
                selector = PathSelector(paths=())

            raw_source = getattr(self.args, "source", "")
            source = raw_source if isinstance(raw_source, str) and raw_source else "running"
            read_scope = "config" if operation == "get-config" else "all"
            return GetOperation(
                selector=selector,
                read_scope=read_scope,
                protocol_options=NetconfOptions(source=source, device=device_name),
            )

        if operation in ('get-schema', 'get_schema'):
            identifier = getattr(self.args, "identifier", "")
            if not identifier and paths:
                identifier = paths[0]
            version = getattr(self.args, "version", "")
            if not isinstance(version, str):
                version = ""
            schema_format = getattr(self.args, "schema_format", "yang")
            if not isinstance(schema_format, str) or not schema_format:
                schema_format = "yang"
            return GetSchemaOperation(
                identifier=identifier,
                version=version or None,
                format=schema_format,
            )

        if operation in ('edit-config', 'edit_config', 'set'):
            raw_cfg = getattr(self.args, "nc_config", "")
            if not isinstance(raw_cfg, str):
                raw_cfg = ""
            config_payload = read_payload(raw_cfg) if raw_cfg else ""

            changes: List[Change] = []
            for flag_name, ctype in (
                ("update", ChangeType.MERGE),
                ("replace", ChangeType.REPLACE),
                ("create", ChangeType.CREATE),
            ):
                entries = getattr(self.args, flag_name, None)
                if isinstance(entries, (list, tuple)):
                    for item in entries:
                        p, t, v = parse_typed_mutation(item)
                        changes.append(Change(path=p, operation=ctype, value=v, type=t))
            for flag_name, ctype in (("delete", ChangeType.DELETE), ("remove", ChangeType.REMOVE)):
                entries = getattr(self.args, flag_name, None)
                if isinstance(entries, (list, tuple)):
                    for d in entries:
                        if isinstance(d, str) and d.strip():
                            changes.append(Change(path=d.strip(), operation=ctype, value=None))

            if not config_payload and not changes:
                raise ValueError(
                    "NETCONF edit-config requires either --nc-config (-C) or at least one mutation flag "
                    "(--update, --replace, --create, --delete, --remove)."
                )

            raw_prefix = getattr(self.args, "prefix", "")
            prefix_val = raw_prefix if isinstance(raw_prefix, str) else ""
            target_ds = getattr(self.args, "target_datastore", None) or getattr(self.args, "target", "candidate")
            if not isinstance(target_ds, str) or not target_ds:
                target_ds = "candidate"
            default_op = getattr(self.args, "default_operation", "merge")
            error_opt = getattr(self.args, "error_option", "stop-on-error")
            test_opt = getattr(self.args, "test_option", None)
            if not isinstance(test_opt, str):
                test_opt = None
            commit_val = getattr(self.args, "commit", True)
            if not isinstance(commit_val, bool):
                commit_val = True
            lock_val = getattr(self.args, "lock_target", False) or getattr(self.args, "lock", False)
            val_candidate = getattr(self.args, "validate_candidate", False) or getattr(self.args, "validate", False)
            confirmed_val = getattr(self.args, "confirmed", False)
            confirm_timeout_val = getattr(self.args, "confirm_timeout", None)
            if not isinstance(confirm_timeout_val, int) or isinstance(confirm_timeout_val, bool):
                confirm_timeout_val = None
            persist_val = getattr(self.args, "persist", "")
            if not isinstance(persist_val, str):
                persist_val = ""
            persist_id_val = getattr(self.args, "persist_id", "")
            if not isinstance(persist_id_val, str):
                persist_id_val = ""

            nc_opts = NetconfOptions(
                target_datastore=target_ds,
                config=config_payload if config_payload else None,
                default_operation=default_op,
                error_option=error_opt,
                test_option=test_opt,
                commit=commit_val,
                device=device_name,
                lock_target=bool(lock_val) if isinstance(lock_val, bool) else False,
                validate_candidate=bool(val_candidate) if isinstance(val_candidate, bool) else False,
                confirmed=bool(confirmed_val) if isinstance(confirmed_val, bool) else False,
                confirm_timeout=confirm_timeout_val,
                persist=persist_val,
                persist_id=persist_id_val,
            )
            return SetOperation(
                changes=tuple(changes),
                prefix=prefix_val,
                protocol_options=nc_opts,
            )

        if operation in ('lock', 'unlock', 'validate', 'commit', 'cancel-commit', 'cancel_commit', 'discard-changes', 'discard_changes'):
            target_ds = getattr(self.args, "target_datastore", "candidate")
            if not isinstance(target_ds, str) or not target_ds:
                target_ds = "candidate"
            source_ds = getattr(self.args, "source_datastore", "candidate")
            if not isinstance(source_ds, str) or not source_ds:
                source_ds = "candidate"
            confirmed_val = getattr(self.args, "confirmed", False)
            confirm_timeout_val = getattr(self.args, "confirm_timeout", None)
            if not isinstance(confirm_timeout_val, int) or isinstance(confirm_timeout_val, bool):
                confirm_timeout_val = None
            persist_val = getattr(self.args, "persist", "")
            if not isinstance(persist_val, str):
                persist_val = ""
            persist_id_val = getattr(self.args, "persist_id", "")
            if not isinstance(persist_id_val, str):
                persist_id_val = ""

            if operation == 'lock':
                tx_type = TransactionType.LOCK
            elif operation == 'unlock':
                tx_type = TransactionType.UNLOCK
            elif operation == 'validate':
                tx_type = TransactionType.VALIDATE
            elif operation == 'commit':
                tx_type = TransactionType.COMMIT
            elif operation in ('cancel-commit', 'cancel_commit'):
                tx_type = TransactionType.CANCEL_COMMIT
            else:
                tx_type = TransactionType.DISCARD_CHANGES

            return NetconfTransactionOperation(
                operation=tx_type,
                target_datastore=target_ds,
                source_datastore=source_ds,
                confirmed=bool(confirmed_val) if isinstance(confirmed_val, bool) else False,
                confirm_timeout=confirm_timeout_val,
                persist=persist_val,
                persist_id=persist_id_val,
            )

        if operation == 'subscribe':
            raw_filter_arg = getattr(self.args, "filter", "")
            raw_filter = read_payload(raw_filter_arg) if isinstance(raw_filter_arg, str) else ""
            raw_nc_xpath = getattr(self.args, "nc_xpath", None)
            nc_xpath = list(raw_nc_xpath) if isinstance(raw_nc_xpath, (list, tuple)) else []
            explicit_filter_type = getattr(self.args, "filter_type", None)
            if not isinstance(explicit_filter_type, str):
                explicit_filter_type = None

            if raw_filter:
                filter_type = explicit_filter_type or ("subtree" if raw_filter.strip().startswith('<') else "xpath")
                selector = FilterSelector(expression=raw_filter, filter_type=filter_type)
            elif nc_xpath:
                selector = PathSelector(paths=tuple(nc_xpath))
            elif paths:
                selector = PathSelector(paths=tuple(paths))
            else:
                selector = PathSelector(paths=())

            raw_stream = getattr(self.args, "stream_name", "NETCONF")
            stream_name = raw_stream if isinstance(raw_stream, str) and raw_stream else "NETCONF"
            start_time = getattr(self.args, "start_time", None)
            if not isinstance(start_time, str):
                start_time = None
            stop_time = getattr(self.args, "stop_time", None)
            if not isinstance(stop_time, str):
                stop_time = None
            raw_poll = getattr(self.args, "poll_timeout", 1.0)
            poll_timeout = float(raw_poll) if isinstance(raw_poll, (int, float)) and not isinstance(raw_poll, bool) else 1.0

            nc_opts = NetconfOptions(
                stream_name=stream_name,
                start_time=start_time,
                stop_time=stop_time,
                poll_timeout=poll_timeout,
                device=device_name,
            )
            return SubscribeOperation(
                selector=selector,
                delivery=DeliveryPolicy(mode=DeliveryMode.EVENT_DRIVEN),
                subscription_name=stream_name,
                protocol_options=nc_opts,
            )

        raise ValueError(f"Unknown NETCONF operation: {operation}")

    def _build_outputs(self) -> List[OutputConfig]:
        has_cli_output = any(
            self._is_explicit(k)
            for k in ("output_type", "output_format", "output_file", "output_syslog_host", "output_syslog_port")
        )
        merged_g_outputs: Dict[str, Any] = {}
        for src in (
            self.global_settings.get("outputs")
            if "outputs" in self.global_settings
            else self.global_settings.get("output"),
            self._global_block.get("outputs")
            if "outputs" in self._global_block
            else self._global_block.get("output"),
        ):
            if isinstance(src, dict):
                merged_g_outputs.update(src)

        if not has_cli_output and merged_g_outputs:
            outputs: List[OutputConfig] = []
            for og_name, og_item in merged_g_outputs.items():
                if not isinstance(og_item, dict):
                    continue
                raw_type = og_item.get("output-type", og_item.get("output_type", "stdout"))
                raw_fmt = og_item.get("format", "json")
                outputs.append(OutputConfig(
                    name=str(og_name),
                    format=OutputFormat(raw_fmt),
                    output_type=OutputType(raw_type),
                    path=og_item.get("path"),
                    syslog_host=og_item.get("syslog_host"),
                    syslog_port=og_item.get("syslog_port"),
                ))
            if outputs:
                return outputs

        raw_type = getattr(self.args, "output_type", None)
        if not isinstance(raw_type, (str, OutputType)) or not raw_type:
            raw_type = OutputType.STDOUT
        raw_format = getattr(self.args, "output_format", None)
        if not isinstance(raw_format, (str, OutputFormat)) or not raw_format:
            raw_format = OutputFormat.JSON
        output_type = OutputType(raw_type) if isinstance(raw_type, str) else raw_type
        output_format = OutputFormat(raw_format) if isinstance(raw_format, str) else raw_format

        output_path = None
        syslog_host = None
        syslog_port = None

        if output_type == OutputType.FILE:
            raw_path = getattr(self.args, "output_file", None)
            output_path = raw_path if isinstance(raw_path, str) else None
        elif output_type == OutputType.SYSLOG:
            raw_host = getattr(self.args, "output_syslog_host", None)
            syslog_host = raw_host if isinstance(raw_host, str) and raw_host else None
            raw_port = getattr(self.args, "output_syslog_port", None)
            syslog_port = raw_port if isinstance(raw_port, int) and not isinstance(raw_port, bool) else 514
            if not syslog_host:
                srv = getattr(self.args, "syslog_server", "")
                if isinstance(srv, str) and srv.strip():
                    if ":" in srv:
                        h_part, p_part = srv.rsplit(":", 1)
                        syslog_host = h_part.strip()
                        if p_part.strip().isdigit():
                            syslog_port = int(p_part.strip())
                    else:
                        syslog_host = srv.strip()

        return [OutputConfig(
            output_type=output_type,
            format=output_format,
            path=output_path,
            syslog_host=syslog_host,
            syslog_port=syslog_port,
        )]

