# -*- coding: utf-8 -*-
"""
YAML file configuration builder and operation pipeline parser.
"""
from typing import Any, Dict, List, Optional, Tuple

from application.devices import DeviceRegistryService
from application.dto import AdhocEndpointDTO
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
    GetOperation,
    GetSchemaOperation,
    OperationConfig,
    SetOperation,
)
from config.protocol_options import GNMIOptions, NetconfOptions
from config.schema import SchemaConfig
from config.selectors import FilterSelector, PathSelector
from cli.adapters import session_to_execution_request
from cli.models import ConfigBuilder, FileConfigError, ParsedConfig
from cli.normalizers import (
    _normalize_delete_entries,
    _normalize_mutation_entries,
    _parse_schema_config,
    build_subscribe_operation,
    extract_filter_expression,
)
from cli.operation_parser import parse_operation_item
from util.utils import read_payload

_SCHEMA_KEYS = (
    'schema',
    'yang_dirs',
    'yang_dir',
    'cache_dir',
    'yang_cache_dir',
    'validate',
    'enable_schema_validation',
    'auto_discovery',
    'auto_fetch',
    'profile',
    'device_profile',
)


class FileConfigBuilder(ConfigBuilder):
    """
    Parse YAML formatted configure file (protocol-specific), optionally inheriting
    from `-g / --global-config` defaults and overridden by explicit CLI flags.
    """

    def __init__(
        self,
        path: str,
        protocol: str = "",
        global_settings: Optional[Dict[str, Any]] = None,
        cli_overrides: Optional[Any] = None,
    ):
        self.protocol = protocol
        self.path = path
        self.global_settings: Dict[str, Any] = global_settings if isinstance(global_settings, dict) else {}
        self.cli_overrides = cli_overrides
        raw_explicit = getattr(cli_overrides, "_explicit_args", None) if cli_overrides is not None else None
        self._explicit_cli: set[str] = raw_explicit if isinstance(raw_explicit, set) else set()
        self.data: Dict[str, Any] = {}
        try:
            import yaml as _yaml
        except Exception as e:
            raise RuntimeError("PyYAML is required to use --config file parsing. Install with `pip install pyyaml`") from e

        with open(path, 'r', encoding='utf-8') as yfile:
            loaded = _yaml.safe_load(yfile)
        if loaded is None:
            self.data = {}
        elif not isinstance(loaded, dict):
            raise FileConfigError(f"YAML config '{path}' must be a dictionary, got {type(loaded).__name__}")
        else:
            self.data = loaded

    def _cli_explicit(self, dest: str) -> bool:
        return dest in self._explicit_cli

    def _cli_val(self, dest: str, fallback: Any) -> Any:
        if self.cli_overrides is not None and self._cli_explicit(dest):
            return getattr(self.cli_overrides, dest)
        return fallback

    def build(self) -> ParsedConfig:
        d = self.data
        gs = self.global_settings
        gs_global = gs.get('global', {}) if isinstance(gs.get('global'), dict) else {}
        global_cfg = d.get('global', {}) if isinstance(d.get('global'), dict) else {}

        def _pick_global(key: str, default: Any = None, *alt_keys: str) -> Any:
            all_keys = (key,) + alt_keys
            for k in all_keys:
                if k in global_cfg:
                    return global_cfg[k]
                if k in d:
                    return d[k]
            for k in all_keys:
                if k in gs_global:
                    return gs_global[k]
                if k in gs:
                    return gs[k]
            return default

        sessions: List[SessionConfig] = []

        global_username = _pick_global('username', '')
        global_password = _pick_global('password', '')
        global_times = _pick_global('times', 1)
        global_timeout = _pick_global('timeout', 30)
        global_retry_count = _pick_global('retry_count', 0)
        global_insecure = bool(_pick_global('insecure', False))
        global_continue_on_error = bool(_pick_global('continue_on_error', False, 'continue-on-error'))
        global_validate_only = bool(self._cli_val('validate_only', _pick_global('validate_only', False)))
        global_device = str(_pick_global('device', 'default') or 'default')
        global_protocol = global_cfg.get('protocol', d.get('protocol', self.protocol))

        if global_protocol and self.protocol and str(global_protocol).lower() != str(self.protocol).lower():
            raise FileConfigError(
                f"Given protocol is {global_protocol}, but user runs with protocol {self.protocol}"
            )
        effective_default_protocol = str(global_protocol or self.protocol or 'gnmi').lower()

        # Global security profile: gs -> protocol YAML global/root -> CLI overrides
        gs_sec = gs_global.get('security', gs.get('security', {}))
        if not isinstance(gs_sec, dict):
            gs_sec = {}
        yaml_sec = global_cfg.get('security', d.get('security', {}))
        if not isinstance(yaml_sec, dict):
            yaml_sec = {}
        merged_sec_dict = dict(gs_sec)
        merged_sec_dict.update(yaml_sec)

        global_security = SecurityProfile(
            tls_ca=str(merged_sec_dict.get('tls_ca', '') or ''),
            tls_cert=str(merged_sec_dict.get('tls_cert', '') or ''),
            tls_key=str(merged_sec_dict.get('tls_key', '') or ''),
            skip_verify=bool(merged_sec_dict.get('skip_verify', False)),
            tls_server_name=str(merged_sec_dict.get('tls_server_name', '') or ''),
            tls_version=str(merged_sec_dict.get('tls_version', '') or ''),
            ssh_key=merged_sec_dict.get('ssh_key', '') or '',
        )

        debug = bool(self._cli_val('debug', _pick_global('debug', False)))

        # Schema config: gs -> protocol YAML -> CLI overrides
        gs_fallback = {**gs, **gs_global}
        gs_schema = _parse_schema_config(
            gs.get('schema') or gs_global.get('schema'),
            fallback_dict=gs_fallback,
        ) if gs else SchemaConfig()

        proto_fallback = {**d, **global_cfg}
        has_proto_schema = (
            'schema' in d
            or 'schema' in global_cfg
            or any(k in proto_fallback for k in _SCHEMA_KEYS)
        )
        global_schema = (
            _parse_schema_config(
                global_cfg.get('schema') if 'schema' in global_cfg else d.get('schema'),
                fallback_dict=proto_fallback,
                base_schema=gs_schema,
            )
            if has_proto_schema
            else gs_schema
        )

        # CLI schema overrides
        if self.cli_overrides is not None and any(
            self._cli_explicit(k)
            for k in ('yang_dir', 'yang_cache_dir', 'validate_schema', 'no_auto_discovery', 'no_auto_fetch', 'schema_profile')
        ):
            cli_schema_overrides: Dict[str, Any] = {}
            if self._cli_explicit('yang_dir'):
                cli_schema_overrides['yang_dirs'] = list(getattr(self.cli_overrides, 'yang_dir') or [])
            if self._cli_explicit('yang_cache_dir'):
                cli_schema_overrides['cache_dir'] = getattr(self.cli_overrides, 'yang_cache_dir') or None
            if self._cli_explicit('validate_schema'):
                cli_schema_overrides['validate'] = bool(getattr(self.cli_overrides, 'validate_schema'))
            if self._cli_explicit('no_auto_discovery'):
                cli_schema_overrides['auto_discovery'] = not bool(getattr(self.cli_overrides, 'no_auto_discovery'))
            if self._cli_explicit('no_auto_fetch'):
                cli_schema_overrides['auto_fetch'] = not bool(getattr(self.cli_overrides, 'no_auto_fetch'))
            if self._cli_explicit('schema_profile'):
                cli_schema_overrides['profile'] = getattr(self.cli_overrides, 'schema_profile') or None
            global_schema = _parse_schema_config(cli_schema_overrides, base_schema=global_schema)

        targets = d.get('targets', {})
        if not isinstance(targets, dict):
            targets = {}

        # Optional `devices:` inventory block (global_settings + protocol YAML)
        device_registry = DeviceRegistryService()
        raw_devices: Dict[str, Any] = {}
        if isinstance(gs.get('devices'), dict):
            raw_devices.update(gs['devices'])
        if isinstance(d.get('devices'), dict):
            raw_devices.update(d['devices'])

        for dev_id, dev_info in raw_devices.items():
            if not isinstance(dev_info, dict):
                continue
            dev_target = dev_info.get('target') or dev_info.get('host', '')
            dev_proto = dev_info.get('protocol', effective_default_protocol) or 'gnmi'
            dev_sec = dev_info.get('security', {}) if isinstance(dev_info.get('security'), dict) else {}
            ep_dto = AdhocEndpointDTO(
                target=str(dev_target),
                protocol=str(dev_proto),
                username=dev_info.get('username', global_username),
                password=dev_info.get('password', global_password),
                tls_ca=dev_sec.get('tls_ca', merged_sec_dict.get('tls_ca', '')) or None,
                tls_cert=dev_sec.get('tls_cert', merged_sec_dict.get('tls_cert', '')) or None,
                tls_key=dev_sec.get('tls_key', merged_sec_dict.get('tls_key', '')) or None,
                skip_verify=bool(dev_sec.get('skip_verify', merged_sec_dict.get('skip_verify', False))),
                insecure=bool(dev_info.get('insecure', global_insecure)),
                tls_server_name=dev_sec.get('tls_server_name', merged_sec_dict.get('tls_server_name', '')) or None,
                tls_version=dev_sec.get('tls_version', merged_sec_dict.get('tls_version', '')) or None,
                ssh_key=dev_sec.get('ssh_key', merged_sec_dict.get('ssh_key')) or None,
            )
            device_registry.register_device(str(dev_id), ep_dto)

        session_device_ids: List[Optional[str]] = []
        resolved_target_list: List[str] = []
        session_outputs: List[Tuple[str, ...]] = []
        subs_catalog = d.get('subscriptions', {}) if isinstance(d.get('subscriptions'), dict) else {}

        # Pre-check CLI output override & build output catalog so per-target `outputs:`/`output:` tags can be validated
        cli_output_explicit = self.cli_overrides is not None and any(
            self._cli_explicit(k)
            for k in ('output_type', 'output_format', 'output_file', 'output_syslog_host', 'output_syslog_port')
        )
        merged_outputs: Dict[str, Any] = {}
        for src in (
            gs.get('outputs') if 'outputs' in gs else gs.get('output'),
            gs_global.get('outputs') if 'outputs' in gs_global else gs_global.get('output'),
            d.get('outputs') if 'outputs' in d else d.get('output'),
            global_cfg.get('outputs') if 'outputs' in global_cfg else global_cfg.get('output'),
        ):
            if isinstance(src, dict):
                merged_outputs.update(src)
        output_group = merged_outputs if merged_outputs else None

        output_catalog_names = (
            set(output_group.keys())
            if isinstance(output_group, dict)
            else set()
        )

        # targets in YAML
        for target_key, tgt_info in targets.items():
            if not isinstance(tgt_info, dict):
                tgt_info = {}
            ref_device_id: Optional[str] = tgt_info.get('device_id')
            if not ref_device_id and device_registry.has_device(str(target_key)):
                ref_device_id = str(target_key)

            raw_tgt_outputs = tgt_info.get('outputs') if 'outputs' in tgt_info else tgt_info.get('output')
            if raw_tgt_outputs is not None:
                if isinstance(raw_tgt_outputs, str):
                    tgt_out_list = [raw_tgt_outputs.strip()] if raw_tgt_outputs.strip() else []
                elif isinstance(raw_tgt_outputs, (list, tuple)):
                    tgt_out_list = [str(o).strip() for o in raw_tgt_outputs if o is not None and str(o).strip()]
                else:
                    raise FileConfigError(
                        f"Target '{target_key}' field 'outputs' must be a tag name or list of tag names."
                    )
                if not tgt_out_list:
                    raise FileConfigError(f"Target '{target_key}' field 'outputs' cannot be empty.")
                if not cli_output_explicit:
                    missing = [o for o in tgt_out_list if o not in output_catalog_names]
                    if missing:
                        raise FileConfigError(
                            f"Target '{target_key}' references unknown output tag(s) {missing}. "
                            f"Available outputs: {sorted(output_catalog_names)}"
                        )
                t_output_names: Tuple[str, ...] = tuple(tgt_out_list)
            else:
                t_output_names = ()

            reg_ep = device_registry.get_device(ref_device_id) if ref_device_id else None
            resolved_target = tgt_info.get('target') or (reg_ep.target if reg_ep else str(target_key))

            t_username = self._cli_val(
                'username',
                tgt_info.get('username', reg_ep.username if (reg_ep and reg_ep.username is not None) else global_username),
            )
            t_password = self._cli_val(
                'password',
                tgt_info.get('password', reg_ep.password if (reg_ep and reg_ep.password is not None) else global_password),
            )
            t_times = int(self._cli_val('times', tgt_info.get('times', global_times)))
            t_timeout = int(self._cli_val('timeout', tgt_info.get('timeout', global_timeout)))
            t_retry_count = int(self._cli_val('retry_count', tgt_info.get('retry_count', global_retry_count)))
            t_continue_on_error = bool(
                self._cli_val(
                    'continue_on_error',
                    tgt_info.get(
                        'continue_on_error',
                        tgt_info.get('continue-on-error', global_continue_on_error),
                    ),
                )
            )
            t_device = str(self._cli_val('device', tgt_info.get('device', global_device)) or 'default')
            t_protocol = tgt_info.get('protocol', reg_ep.protocol if reg_ep else effective_default_protocol) or 'gnmi'
            t_insecure = bool(
                self._cli_val(
                    'insecure',
                    tgt_info.get('insecure', reg_ep.insecure if reg_ep else global_insecure),
                )
            )
            proto_enum = Protocol.GNMI if str(t_protocol).lower() == 'gnmi' else Protocol.NETCONF

            has_target_schema = 'schema' in tgt_info or any(k in tgt_info for k in _SCHEMA_KEYS)
            t_schema = (
                _parse_schema_config(tgt_info.get('schema'), fallback_dict=tgt_info, base_schema=global_schema)
                if has_target_schema
                else global_schema
            )

            base_security = (
                SecurityProfile(
                    tls_ca=reg_ep.tls_ca if reg_ep.tls_ca is not None else global_security.tls_ca,
                    tls_cert=reg_ep.tls_cert if reg_ep.tls_cert is not None else global_security.tls_cert,
                    tls_key=reg_ep.tls_key if reg_ep.tls_key is not None else global_security.tls_key,
                    skip_verify=bool(reg_ep.skip_verify) if reg_ep.skip_verify else global_security.skip_verify,
                    tls_server_name=reg_ep.tls_server_name if reg_ep.tls_server_name is not None else global_security.tls_server_name,
                    tls_version=reg_ep.tls_version if reg_ep.tls_version is not None else global_security.tls_version,
                    ssh_key=reg_ep.ssh_key if reg_ep.ssh_key is not None else global_security.ssh_key,
                )
                if reg_ep is not None
                else global_security
            )
            t_sec_override = tgt_info.get('security') if isinstance(tgt_info.get('security'), dict) else {}
            if t_sec_override:
                t_security = SecurityProfile(
                    tls_ca=t_sec_override.get('tls_ca', base_security.tls_ca),
                    tls_cert=t_sec_override.get('tls_cert', base_security.tls_cert),
                    tls_key=t_sec_override.get('tls_key', base_security.tls_key),
                    skip_verify=bool(t_sec_override.get('skip_verify', base_security.skip_verify)),
                    tls_server_name=t_sec_override.get('tls_server_name', base_security.tls_server_name),
                    tls_version=t_sec_override.get('tls_version', base_security.tls_version),
                    ssh_key=t_sec_override.get('ssh_key', base_security.ssh_key),
                )
            else:
                t_security = base_security

            if self.cli_overrides is not None and any(
                self._cli_explicit(k)
                for k in ('tls_ca', 'tls_cert', 'tls_key', 'skip_verify', 'tls_server_name', 'tls_version', 'ssh_key')
            ):
                t_security = SecurityProfile(
                    tls_ca=self._cli_val('tls_ca', t_security.tls_ca) or '',
                    tls_cert=self._cli_val('tls_cert', t_security.tls_cert) or '',
                    tls_key=self._cli_val('tls_key', t_security.tls_key) or '',
                    skip_verify=bool(self._cli_val('skip_verify', t_security.skip_verify)),
                    tls_server_name=self._cli_val('tls_server_name', t_security.tls_server_name) or '',
                    tls_version=self._cli_val('tls_version', t_security.tls_version) or '',
                    ssh_key=self._cli_val('ssh_key', t_security.ssh_key) or '',
                )

            conn = ConnectionConfig(
                target=str(resolved_target),
                username=t_username or '',
                password=t_password or '',
                security=t_security,
                insecure=t_insecure,
            )
            exec_cfg = ExecutionConfig(
                times=t_times,
                timeout=t_timeout,
                retry_count=t_retry_count,
                continue_on_error=t_continue_on_error,
            )

            # Check if sequential `operations` pipeline is specified
            if 'operations' in tgt_info:
                ops_raw = tgt_info['operations']
                if not isinstance(ops_raw, list):
                    raise FileConfigError(f"'operations' for target {target_key} must be a list")
                if not ops_raw:
                    raise FileConfigError(f"'operations' for target {target_key} cannot be empty")

                parsed_ops = [
                    parse_operation_item(
                        op_entry,
                        protocol=proto_enum,
                        step_index=idx,
                        subscriptions_catalog=subs_catalog,
                        device=t_device,
                    )
                    for idx, op_entry in enumerate(ops_raw, 1)
                ]
                session = SessionConfig(
                    connection=conn,
                    protocol=proto_enum,
                    operations=parsed_ops,
                    execution=exec_cfg,
                    schema=t_schema,
                )
                sessions.append(session)
                session_device_ids.append(ref_device_id)
                resolved_target_list.append(str(resolved_target))
                session_outputs.append(t_output_names)
                continue

            # Deprecate legacy top-level target fields
            for dep_key in ('get-path', 'update-list', 'delete-list', 'replace-list'):
                if dep_key in tgt_info:
                    sugg = "get: { path: [...] }" if dep_key == "get-path" else "set: { ... }"
                    raise FileConfigError(
                        f"Target '{target_key}' uses deprecated field '{dep_key}'. "
                        f"Please use the 'operations:' sequence (e.g. 'operations: [ - {sugg} ]')."
                    )

            # Legacy single-operation flat target keys (retained for single-operation convenience)
            t_sub_list = tgt_info.get('subscriptions', [])
            t_set_block = tgt_info.get('set', {})
            t_op = (tgt_info.get('operation', '') or tgt_info.get('type', '')).lower()

            t_raw_filter = tgt_info.get('filter', '')
            t_raw_config = tgt_info.get('config') or tgt_info.get('nc_config')
            if isinstance(t_set_block, dict) and not t_raw_config:
                t_raw_config = t_set_block.get('config') or t_set_block.get('nc_config')

            is_capability = t_op in ('capability', 'capabilities')
            is_get_schema = t_op in ('get-schema', 'get_schema') or bool(tgt_info.get('identifier'))
            is_subscribe = len(t_sub_list) > 0
            is_get = t_op in ('get', 'get-config', 'get_config') or bool(t_raw_filter)
            is_set = (
                bool(t_set_block) or t_op in ('set', 'edit-config', 'edit_config')
                or bool(t_raw_config)
            )

            if is_capability or is_get_schema or is_subscribe or is_get:
                if not (bool(t_set_block) or bool(t_raw_config) or t_op in ('set', 'edit-config', 'edit_config')):
                    is_set = False

            tgt_cnt = sum([1 for flag in [is_capability, is_get_schema, is_subscribe, is_get, is_set] if flag])
            if tgt_cnt > 1:
                raise FileConfigError(f"target {target_key} holds two or more RPC types - only one type of RPC is allowed")

            if is_capability:
                op_obj: OperationConfig = CapabilitiesOperation()
            elif is_get_schema:
                ident = tgt_info.get('identifier')
                op_obj = GetSchemaOperation(
                    identifier=ident,
                    version=tgt_info.get('version'),
                    format=tgt_info.get('format', 'yang') or 'yang',
                )
            elif is_subscribe:
                for sub_name in t_sub_list:
                    if sub_name not in subs_catalog:
                        raise FileConfigError(f"subscription {sub_name} not found")
                    op_obj = build_subscribe_operation(
                        sub_name=str(sub_name),
                        sub_cfg=subs_catalog[sub_name],
                        protocol=proto_enum,
                        default_device=t_device,
                    )
                    session = SessionConfig(
                        connection=conn,
                        protocol=proto_enum,
                        operation=op_obj,
                        execution=exec_cfg,
                        schema=t_schema,
                    )
                    sessions.append(session)
                    session_device_ids.append(ref_device_id)
                    resolved_target_list.append(str(resolved_target))
                    session_outputs.append(t_output_names)
                continue

            elif is_get:
                paths = tgt_info.get('paths', tgt_info.get('path', []))
                if isinstance(paths, str):
                    paths = [paths]

                if t_raw_filter:
                    filter_str, f_type = extract_filter_expression(
                        t_raw_filter,
                        default_type=tgt_info.get('filter_type'),
                    )
                    selector = FilterSelector(expression=filter_str, filter_type=f_type)
                else:
                    selector = PathSelector(paths=tuple(paths), prefix=tgt_info.get('prefix', ''))

                read_scope = 'config' if t_op in ('get-config', 'get_config') else 'all'
                if proto_enum == Protocol.NETCONF:
                    p_opts = NetconfOptions(source=tgt_info.get('source', 'running'), device=t_device)
                else:
                    p_opts = GNMIOptions(encoding=tgt_info.get('encoding', 'json_ietf'))

                op_obj = GetOperation(
                    selector=selector,
                    read_scope=read_scope,
                    protocol_options=p_opts,
                )
            else:
                if proto_enum == Protocol.NETCONF and t_raw_config:
                    cfg_payload = read_payload(t_raw_config) if isinstance(t_raw_config, str) else str(t_raw_config)
                    nc_opts = NetconfOptions(
                        target_datastore=tgt_info.get('target_datastore', tgt_info.get('target', 'candidate')),
                        config=cfg_payload,
                        default_operation=tgt_info.get('default_operation', 'merge'),
                        error_option=tgt_info.get('error_option', 'stop-on-error'),
                        test_option=tgt_info.get('test_option'),
                        commit=tgt_info.get('commit', True),
                        device=t_device,
                        lock_target=bool(tgt_info.get('lock_target', tgt_info.get('lock', False))),
                        validate_candidate=bool(tgt_info.get('validate_candidate', tgt_info.get('validate', False))),
                        confirmed=bool(tgt_info.get('confirmed', False)),
                        confirm_timeout=tgt_info.get('confirm_timeout'),
                        persist=str(tgt_info.get('persist', '') or ''),
                        persist_id=str(tgt_info.get('persist_id', '') or ''),
                    )
                    op_obj = SetOperation(
                        changes=(),
                        protocol_options=nc_opts,
                    )
                else:
                    updates: List[Tuple[str, str, str]] = []
                    replaces: List[Tuple[str, str, str]] = []
                    deletes: List[str] = []
                    set_prefix = tgt_info.get('prefix', '')
                    set_encoding = tgt_info.get('encoding', 'json_ietf')

                    if t_set_block and isinstance(t_set_block, dict):
                        set_prefix = t_set_block.get('prefix', set_prefix)
                        set_encoding = t_set_block.get('encoding', set_encoding)
                        updates.extend(_normalize_mutation_entries(t_set_block.get('update')))
                        replaces.extend(_normalize_mutation_entries(t_set_block.get('replace')))
                        deletes.extend(_normalize_delete_entries(t_set_block.get('delete')))

                    changes = []
                    for p, t, v in updates:
                        changes.append(Change(path=p, operation=ChangeType.MERGE, value=v, type=t))
                    for p, t, v in replaces:
                        changes.append(Change(path=p, operation=ChangeType.REPLACE, value=v, type=t))
                    for d_p in deletes:
                        changes.append(Change(path=d_p, operation=ChangeType.DELETE, value=None))

                    p_opts = GNMIOptions(encoding=set_encoding) if proto_enum == Protocol.GNMI else NetconfOptions(device=t_device)
                    op_obj = SetOperation(
                        changes=tuple(changes),
                        prefix=set_prefix,
                        protocol_options=p_opts,
                    )

            session = SessionConfig(
                connection=conn,
                protocol=proto_enum,
                operation=op_obj,
                execution=exec_cfg,
                schema=t_schema,
            )
            sessions.append(session)
            session_device_ids.append(ref_device_id)
            resolved_target_list.append(str(resolved_target))
            session_outputs.append(t_output_names)

        # Parsing outputs: CLI explicit overrides > protocol YAML > global_settings > default STDOUT/JSON
        outputs: List[OutputConfig] = []
        if cli_output_explicit:
            raw_type = getattr(self.cli_overrides, 'output_type', 'stdout') or 'stdout'
            raw_fmt = getattr(self.cli_overrides, 'output_format', 'json') or 'json'
            out_type = OutputType(raw_type)
            out_fmt = OutputFormat(raw_fmt)
            out_path = getattr(self.cli_overrides, 'output_file', None) if out_type == OutputType.FILE else None
            syslog_host = None
            syslog_port = None
            if out_type == OutputType.SYSLOG:
                syslog_host = getattr(self.cli_overrides, 'output_syslog_host', None) or None
                syslog_port = getattr(self.cli_overrides, 'output_syslog_port', 514)
                if not syslog_host:
                    srv = getattr(self.cli_overrides, 'syslog_server', '') or ''
                    if isinstance(srv, str) and srv.strip():
                        if ':' in srv:
                            h_part, p_part = srv.rsplit(':', 1)
                            syslog_host = h_part.strip()
                            if p_part.strip().isdigit():
                                syslog_port = int(p_part.strip())
                        else:
                            syslog_host = srv.strip()
            outputs.append(OutputConfig(
                format=out_fmt,
                output_type=out_type,
                path=out_path,
                syslog_host=syslog_host,
                syslog_port=syslog_port,
            ))
        elif output_group is None:
            outputs.append(OutputConfig(
                format=OutputFormat.JSON,
                output_type=OutputType.STDOUT,
            ))
        else:
            for og_name, og_item in output_group.items():
                if not isinstance(og_item, dict):
                    continue
                raw_type = og_item.get('output-type', og_item.get('output_type', 'stdout'))
                raw_fmt = og_item.get('format', 'json')
                outputs.append(OutputConfig(
                    name=og_name,
                    format=OutputFormat(raw_fmt),
                    output_type=OutputType(raw_type),
                    path=og_item.get('path'),
                    syslog_host=og_item.get('syslog_host'),
                    syslog_port=og_item.get('syslog_port'),
                ))
            if not outputs:
                outputs.append(OutputConfig(
                    format=OutputFormat.JSON,
                    output_type=OutputType.STDOUT,
                ))

        requests = [
            session_to_execution_request(sess, device_id=dev_id, validate_only=global_validate_only)
            for sess, dev_id in zip(sessions, session_device_ids)
        ]

        return ParsedConfig(
            sessions=sessions,
            targets=resolved_target_list,
            outputs=outputs,
            debug=debug,
            log_level=str(self._cli_val('log_level', _pick_global('log_level', 'ERROR'))),
            syslog_server=str(self._cli_val('syslog_server', _pick_global('syslog_server', ''))),
            log_file=str(self._cli_val('log_file', _pick_global('log_file', ''))),
            requests=requests,
            device_registry=device_registry if raw_devices else None,
            stats=bool(self._cli_val('stats', _pick_global('stats', False))),
            stats_format=str(self._cli_val('stats_format', _pick_global('stats_format', 'table')) or 'table'),
            stats_file=self._cli_val('stats_file', _pick_global('stats_file', None)),
            validate_only=global_validate_only,
            session_outputs=[] if cli_output_explicit else session_outputs,
        )

