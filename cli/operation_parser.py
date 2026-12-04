# -*- coding: utf-8 -*-
"""
YAML Operation Item Parser.
Translates individual YAML `operations:` entries into typed `OperationConfig` instances.
"""
from typing import Any, Dict, List, Optional

from application.dto import VALID_GNMI_ENCODINGS
from config.model import Protocol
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
    TransactionType,
)
from config.protocol_options import GNMIOptions, NetconfOptions
from config.selectors import FilterSelector, PathSelector
from cli.models import FileConfigError
from cli.normalizers import (
    _normalize_delete_entries,
    build_subscribe_operation,
    extract_filter_expression,
    parse_typed_mutation,
)
from util.utils import read_payload


def parse_operation_item(
    op_item: Any,
    protocol: Protocol = Protocol.NETCONF,
    step_index: Optional[int] = None,
    default_op_id: Optional[str] = None,
    subscriptions_catalog: Optional[Dict[str, Any]] = None,
    device: str = "default",
) -> OperationConfig:
    """
    Parses a single operation entry from YAML into a typed OperationConfig.

    Args:
        op_item: data of 'operations' key in YAML
        protocol: currently supported protocol defined at `config/model.py`
        step_index: 1-based index of operation within sequential operations list
        default_op_id: optional fallback operation identifier
        subscriptions_catalog: optional top-level `subscriptions:` dict for `ref:` lookups
        device: default NETCONF vendor driver name

    Raises:
        FileConfigError: if given operation in `operations` is unsupported or invalid.

    Returns:
        OperationConfig subclass matching parsed operation.
    """
    if isinstance(op_item, OperationConfig):
        return op_item

    if not isinstance(op_item, dict):
        raise FileConfigError(f"Operation entry must be a dictionary, got {type(op_item).__name__}: {op_item}")

    # Extract top-level explicit id/name if present
    explicit_id = op_item.get("id") or op_item.get("op_id") or op_item.get("name")
    cleaned_item = {k: v for k, v in op_item.items() if k not in ("id", "op_id", "name")}

    if "operation" in cleaned_item or "type" in cleaned_item:
        op_name = str(cleaned_item.get("operation") or cleaned_item.get("type"))
        op_params = {k: v for k, v in cleaned_item.items() if k not in ("operation", "type")}
    elif len(cleaned_item) == 1:
        op_name = list(cleaned_item.keys())[0]
        params_val = cleaned_item[op_name]
        if params_val is None:
            op_params = {}
        elif isinstance(params_val, dict):
            op_params = params_val
        else:
            raise FileConfigError(
                f"Operation '{op_name}' parameters must be a mapping or empty, got {type(params_val).__name__}: {params_val!r}"
            )
    else:
        raise FileConfigError(
            f"Invalid operation structure: {op_item}. "
            "Must be either a single-key mapping (e.g. {'get-schema': {...}}) "
            "or specify 'operation': '<type>'."
        )

    op_norm = op_name.strip().lower().replace("_", "-")

    # Extract nested id/name if top-level was not provided
    nested_id = op_params.get("id") or op_params.get("op_id") or op_params.get("name")
    final_op_id = explicit_id or nested_id
    if not final_op_id:
        proto_str = protocol.value.lower() if hasattr(protocol, "value") else str(protocol).lower()
        if step_index is not None:
            final_op_id = f"{proto_str}-{op_norm}-{step_index:02d}"
        elif default_op_id:
            final_op_id = default_op_id
        else:
            final_op_id = f"{proto_str}-{op_norm}"

    eff_device = str(op_params.get("device", device) or device)

    if op_norm in ("capability", "capabilities"):
        return CapabilitiesOperation(op_id=final_op_id)

    elif op_norm == "get-schema":
        ident = op_params.get("identifier")
        if not ident:
            raise FileConfigError("Missing mandatory parameter 'identifier' for get-schema operation")
        version = op_params.get("version")
        format_val = op_params.get("format", "yang") or "yang"
        return GetSchemaOperation(
            identifier=str(ident),
            version=str(version) if version is not None else None,
            format=str(format_val),
            op_id=final_op_id,
        )

    elif op_norm == "get-config":
        source = op_params.get("source", "running")
        raw_filter = op_params.get("filter", "")
        filter_type = op_params.get("filter_type")
        paths = op_params.get("paths", op_params.get("path", []))
        if isinstance(paths, str):
            paths = [paths]

        if raw_filter:
            filter_str, f_type = extract_filter_expression(raw_filter, default_type=filter_type)
            selector = FilterSelector(expression=filter_str, filter_type=f_type)
        elif paths:
            selector = PathSelector(paths=tuple(paths), prefix=op_params.get("prefix", ""))
        else:
            selector = PathSelector(paths=())

        nc_opts = NetconfOptions(source=source, device=eff_device)
        return GetConfigOperation(
            selector=selector,
            read_scope="config",
            protocol_options=nc_opts,
            op_id=final_op_id,
        )

    elif op_norm == "get":
        source = op_params.get("source", "running")
        raw_filter = op_params.get("filter", "")
        filter_type = op_params.get("filter_type")
        paths = op_params.get("paths", op_params.get("path", []))
        if isinstance(paths, str):
            paths = [paths]

        if raw_filter:
            filter_str, f_type = extract_filter_expression(raw_filter, default_type=filter_type)
            selector = FilterSelector(expression=filter_str, filter_type=f_type)
        elif paths:
            selector = PathSelector(paths=tuple(paths), prefix=op_params.get("prefix", ""))
        else:
            selector = PathSelector(paths=())

        read_scope = op_params.get("type", op_params.get("read_scope", "all"))
        if protocol == Protocol.NETCONF:
            p_opts = NetconfOptions(source=source, device=eff_device)
        else:
            encoding = str(op_params.get("encoding", "json_ietf") or "json_ietf").strip().lower()
            if encoding not in VALID_GNMI_ENCODINGS:
                raise FileConfigError(
                    f"Unsupported gNMI encoding '{encoding}'. Valid encodings: {sorted(VALID_GNMI_ENCODINGS)}"
                )
            p_opts = GNMIOptions(encoding=encoding)

        return GetOperation(
            selector=selector,
            read_scope=read_scope,
            protocol_options=p_opts,
            op_id=final_op_id,
        )

    elif op_norm in ("edit-config", "set"):
        def _parse_strict_mutations(items_raw: Any, op_type: ChangeType) -> List[Change]:
            if not items_raw:
                return []
            items = items_raw if isinstance(items_raw, list) else [items_raw]
            parsed: List[Change] = []
            for item in items:
                try:
                    p, t, v = parse_typed_mutation(item)
                except ValueError as e:
                    raise FileConfigError(str(e)) from None
                parsed.append(Change(path=p, operation=op_type, value=v, type=t))
            return parsed

        if protocol == Protocol.GNMI:
            if any(k in op_params for k in ("nc_config", "config")):
                raise FileConfigError("gNMI 'set' does not support NETCONF XML 'config'/'nc_config' payloads.")
            prefix = op_params.get("prefix", "")
            changes_list: List[Change] = []
            for d_path in _normalize_delete_entries(op_params.get("delete", [])):
                changes_list.append(Change(path=d_path, operation=ChangeType.DELETE))
            changes_list.extend(_parse_strict_mutations(op_params.get("update", []), ChangeType.MERGE))
            changes_list.extend(_parse_strict_mutations(op_params.get("replace", []), ChangeType.REPLACE))

            encoding = str(op_params.get("encoding", "json_ietf") or "json_ietf").strip().lower()
            if encoding not in VALID_GNMI_ENCODINGS:
                raise FileConfigError(
                    f"Unsupported gNMI encoding '{encoding}'. Valid encodings: {sorted(VALID_GNMI_ENCODINGS)}"
                )
            gnmi_opts = GNMIOptions(encoding=encoding)
            return SetOperation(
                changes=tuple(changes_list),
                prefix=prefix,
                protocol_options=gnmi_opts,
                op_id=final_op_id,
            )

        # NETCONF edit-config / set
        prefix = op_params.get("prefix", "")
        nc_changes: List[Change] = []
        for d_path in _normalize_delete_entries(op_params.get("delete", [])):
            nc_changes.append(Change(path=d_path, operation=ChangeType.DELETE))
        for r_path in _normalize_delete_entries(op_params.get("remove", [])):
            nc_changes.append(Change(path=r_path, operation=ChangeType.REMOVE))
        nc_changes.extend(_parse_strict_mutations(op_params.get("update", []), ChangeType.MERGE))
        nc_changes.extend(_parse_strict_mutations(op_params.get("replace", []), ChangeType.REPLACE))
        nc_changes.extend(_parse_strict_mutations(op_params.get("create", []), ChangeType.CREATE))

        target_ds = op_params.get("target_datastore") or op_params.get("target", "candidate")
        raw_cfg = op_params.get("config") or op_params.get("nc_config")
        cfg_payload = read_payload(raw_cfg) if isinstance(raw_cfg, str) and raw_cfg else (raw_cfg or "")
        def_op = op_params.get("default_operation", "merge")
        err_opt = op_params.get("error_option", "stop-on-error")
        test_opt = op_params.get("test_option")
        commit_val = op_params.get("commit", True)
        lock_val = op_params.get("lock_target") or op_params.get("lock", False)
        val_candidate = op_params.get("validate_candidate") or op_params.get("validate", False)
        confirmed_val = op_params.get("confirmed", False)
        confirm_timeout_val = op_params.get("confirm_timeout")
        persist_val = op_params.get("persist", "")
        persist_id_val = op_params.get("persist_id", "")

        nc_opts = NetconfOptions(
            target_datastore=target_ds,
            config=cfg_payload if cfg_payload else None,
            default_operation=def_op,
            error_option=err_opt,
            test_option=test_opt,
            commit=commit_val,
            device=eff_device,
            lock_target=bool(lock_val),
            validate_candidate=bool(val_candidate),
            confirmed=bool(confirmed_val),
            confirm_timeout=confirm_timeout_val,
            persist=persist_val,
            persist_id=persist_id_val,
        )
        return EditConfigOperation(
            changes=tuple(nc_changes),
            prefix=prefix,
            protocol_options=nc_opts,
            op_id=final_op_id,
        )

    elif op_norm == "subscribe":
        ref_name = op_params.get("ref") or op_params.get("subscription_ref")
        if ref_name:
            catalog = subscriptions_catalog or {}
            if ref_name not in catalog:
                raise FileConfigError(f"subscription {ref_name} not found")
            merged_sub = dict(catalog[ref_name])
            for k, v in op_params.items():
                if k not in ("ref", "subscription_ref", "id", "op_id", "name"):
                    merged_sub[k] = v
            sub_name = str(ref_name)
            sub_cfg = merged_sub
        else:
            sub_name = str(op_params.get("subscription_name") or op_params.get("stream_name") or final_op_id)
            sub_cfg = op_params

        return build_subscribe_operation(
            sub_name=sub_name,
            sub_cfg=sub_cfg,
            protocol=protocol,
            default_device=eff_device,
            op_id=final_op_id,
        )

    elif op_norm in ("lock", "unlock", "commit", "cancel-commit", "cancel_commit", "discard-changes", "discard_changes", "validate"):
        target_ds = op_params.get("target_datastore") or op_params.get("target", "candidate")
        source_ds = op_params.get("source_datastore") or op_params.get("source", "candidate")
        confirmed_val = op_params.get("confirmed", False)
        confirm_timeout_val = op_params.get("confirm_timeout")
        persist_val = op_params.get("persist", "")
        persist_id_val = op_params.get("persist_id", "")

        if op_norm == "lock":
            tx_type = TransactionType.LOCK
        elif op_norm == "unlock":
            tx_type = TransactionType.UNLOCK
        elif op_norm == "commit":
            tx_type = TransactionType.COMMIT
        elif op_norm in ("cancel-commit", "cancel_commit"):
            tx_type = TransactionType.CANCEL_COMMIT
        elif op_norm in ("discard-changes", "discard_changes"):
            tx_type = TransactionType.DISCARD_CHANGES
        elif op_norm == "validate":
            tx_type = TransactionType.VALIDATE
        else:
            raise FileConfigError(f"Unsupported transaction operation: {op_name}")

        return NetconfTransactionOperation(
            operation=tx_type,
            target_datastore=target_ds,
            source_datastore=source_ds,
            confirmed=bool(confirmed_val),
            confirm_timeout=confirm_timeout_val,
            persist=persist_val,
            persist_id=persist_id_val,
            op_id=final_op_id,
        )

    else:
        raise FileConfigError(
            f"Unsupported operation type '{op_name}'. Available: "
            "[capability, get, get-config, get-schema, edit-config, set, subscribe, lock, unlock, commit, cancel-commit, discard-changes, validate]"
        )
