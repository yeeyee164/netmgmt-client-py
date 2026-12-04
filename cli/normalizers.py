# -*- coding: utf-8 -*-
"""
Normalizers and translation helpers for configuration tokens, filters,
telemetry delivery modes, and YANG schemas.
"""
from typing import Any, Dict, List, Optional, Tuple

from application.dto import VALID_GNMI_VALUE_TYPES
from cli.models import FileConfigError
from config.delivery import DeliveryMode, DeliveryPolicy
from config.model import Protocol
from config.operations import SubscribeOperation
from config.protocol_options import GNMIOptions, NetconfOptions
from config.schema import SchemaConfig
from config.selectors import FilterSelector, PathSelector
from util.utils import read_payload

# =====================================================================
# Interface vocabulary -> protocol-neutral DeliveryMode translation
# =====================================================================

# Subscription-level modes (CLI `--mode`, YAML `subscriptions.<name>.mode`)
_RPC_MODE_TO_DELIVERY: Dict[str, DeliveryMode] = {
    "once": DeliveryMode.SNAPSHOT,
    "poll": DeliveryMode.ON_DEMAND,
}

# Per-path stream modes used only when the subscription-level mode is "stream"
# (CLI `--sub-mode`, YAML `subscriptions.<name>.subscription.mode`)
_STREAM_SUB_MODE_TO_DELIVERY: Dict[str, DeliveryMode] = {
    "sample": DeliveryMode.PERIODIC,
    "on_change": DeliveryMode.EVENT_DRIVEN,
    "target_defined": DeliveryMode.SERVER_DETERMINED,
}


def _normalize_mode_token(value: Any) -> str:
    """Normalizes mode string by lowercasing and replacing hyphens with underscores."""
    return str(value).strip().lower().replace("-", "_") if value is not None else ""


def extract_filter_expression(raw_filter: Any, default_type: Optional[str] = None) -> Tuple[str, str]:
    """Extracts filter expression and filter type from string or dictionary YAML input."""
    if isinstance(raw_filter, dict):
        expr = raw_filter.get("select") or raw_filter.get("expression") or raw_filter.get("filter") or ""
        filter_str = read_payload(expr) if isinstance(expr, str) else str(expr)
        f_type = raw_filter.get("type") or default_type or ("subtree" if filter_str.strip().startswith("<") else "xpath")
        return filter_str, f_type
    filter_str = read_payload(raw_filter) if isinstance(raw_filter, str) else str(raw_filter)
    f_type = default_type or ("subtree" if filter_str.strip().startswith("<") else "xpath")
    return filter_str, f_type


def resolve_delivery_mode(
    rpc_mode: Optional[str],
    sub_mode: Optional[str] = None,
    default_sub_mode: str = "sample",
) -> DeliveryMode:
    """Translate CLI/YAML subscription modes into a protocol-neutral `DeliveryMode`.

    Args:
        rpc_mode: subscription-level mode ("once" | "poll" | "stream"). Empty means "stream".
            A neutral `DeliveryMode` value (e.g. "on_demand") is also accepted.
        sub_mode: stream mode ("sample" | "on_change" | "target_defined"); only used
            when `rpc_mode` is "stream". A neutral `DeliveryMode` value is also accepted.
        default_sub_mode: stream mode applied when `sub_mode` is empty.

    Raises:
        ValueError: if either mode cannot be translated.
    """
    rpc = _normalize_mode_token(rpc_mode) or "stream"
    if rpc in _RPC_MODE_TO_DELIVERY:
        return _RPC_MODE_TO_DELIVERY[rpc]

    if rpc == "stream":
        sub = _normalize_mode_token(sub_mode) or _normalize_mode_token(default_sub_mode)
        if sub in _STREAM_SUB_MODE_TO_DELIVERY:
            return _STREAM_SUB_MODE_TO_DELIVERY[sub]
        token, valid = sub, sorted(_STREAM_SUB_MODE_TO_DELIVERY)
    else:
        token, valid = rpc, sorted(list(_RPC_MODE_TO_DELIVERY) + ["stream"])

    try:
        return DeliveryMode(token)  # neutral vocabulary passthrough
    except ValueError:
        raise ValueError(
            f"Unsupported subscription mode '{token}'. "
            f"Must be one of {valid} or a delivery mode {[m.value for m in DeliveryMode]}."
        ) from None


def _parse_schema_config(
    data: Any,
    fallback_dict: Optional[Dict[str, Any]] = None,
    base_schema: Optional[SchemaConfig] = None,
) -> SchemaConfig:
    """
    Parses a schema mapping from YAML/dict into a SchemaConfig instance.

    Args:
        data: part of parsed YAML data
        fallback_dict: fallback dictionary in case of `data` is incomplete
        base_schema: optional baseline SchemaConfig whose fields are inherited unless overridden

    Returns:
        `SchemaConfig`
    """
    def _extract_canonical_schema_fields(src: Dict[str, Any]) -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        if 'yang_dirs' in src:
            out['yang_dirs'] = src['yang_dirs']
        elif 'yang_dir' in src:
            out['yang_dirs'] = src['yang_dir']
        if 'cache_dir' in src:
            out['cache_dir'] = src['cache_dir']
        elif 'yang_cache_dir' in src:
            out['cache_dir'] = src['yang_cache_dir']
        if 'validate' in src:
            out['validate'] = src['validate']
        elif 'enable_schema_validation' in src:
            out['validate'] = src['enable_schema_validation']
        if 'auto_discovery' in src:
            out['auto_discovery'] = src['auto_discovery']
        if 'auto_fetch' in src:
            out['auto_fetch'] = src['auto_fetch']
        if 'profile' in src:
            out['profile'] = src['profile']
        elif 'device_profile' in src:
            out['profile'] = src['device_profile']
        return out

    schema_map: Dict[str, Any] = {}
    if base_schema is not None:
        schema_map.update({
            'yang_dirs': list(base_schema.yang_dirs),
            'cache_dir': base_schema.cache_dir,
            'validate': base_schema.validate,
            'auto_discovery': base_schema.auto_discovery,
            'auto_fetch': base_schema.auto_fetch,
            'profile': base_schema.profile,
        })

    if fallback_dict and isinstance(fallback_dict, dict):
        if 'schema' in fallback_dict and isinstance(fallback_dict['schema'], dict):
            schema_map.update(_extract_canonical_schema_fields(fallback_dict['schema']))
        else:
            schema_map.update(_extract_canonical_schema_fields(fallback_dict))

    if isinstance(data, dict):
        if 'schema' in data and isinstance(data['schema'], dict):
            schema_map.update(_extract_canonical_schema_fields(data['schema']))
        else:
            schema_map.update(_extract_canonical_schema_fields(data))

    yang_dirs = schema_map.get('yang_dirs', schema_map.get('yang_dir', []))
    if isinstance(yang_dirs, str):
        yang_dirs = [yang_dirs]
    elif not isinstance(yang_dirs, (list, tuple)):
        yang_dirs = []

    cache_dir = schema_map.get('cache_dir', schema_map.get('yang_cache_dir'))
    validate = schema_map.get('validate', schema_map.get('enable_schema_validation', False))
    auto_discovery = schema_map.get('auto_discovery', True)
    auto_fetch = schema_map.get('auto_fetch', True)
    profile = schema_map.get('profile', schema_map.get('device_profile'))

    return SchemaConfig(
        yang_dirs=tuple(yang_dirs),
        cache_dir=cache_dir,
        validate=bool(validate),
        auto_discovery=bool(auto_discovery),
        auto_fetch=bool(auto_fetch),
        profile=profile,
    )


def parse_typed_mutation(raw: str) -> Tuple[str, str, str]:
    """
    Strictly parses a 'PATH:::TYPE:::VALUE' mutation string.

    Untyped 'PATH:::VALUE' strings and strings without ':::' are rejected.
    """
    if not isinstance(raw, str):
        raise ValueError(f"Mutation item must be a 'PATH:::TYPE:::VALUE' string, got {type(raw).__name__}: {raw!r}")
    parts = raw.split(":::", 2)
    if len(parts) != 3:
        raise ValueError(
            f"Invalid mutation notation '{raw}'. Expected 'PATH:::TYPE:::VALUE' notation."
        )
    path = parts[0].strip()
    val_type = parts[1].strip().lower()
    value = parts[2].strip()
    if not path:
        raise ValueError(f"Mutation path cannot be empty in '{raw}'.")
    if not val_type:
        raise ValueError(f"Mutation type cannot be empty in '{raw}'. Expected 'PATH:::TYPE:::VALUE'.")
    if val_type not in VALID_GNMI_VALUE_TYPES:
        raise ValueError(
            f"Unsupported gNMI value type '{val_type}' in '{raw}'. "
            f"Valid types: {sorted(VALID_GNMI_VALUE_TYPES)}"
        )
    if value.startswith('@'):
        raise ValueError(
            f"'@file' references are not supported in 'PATH:::TYPE:::VALUE' notation ('{raw}'). "
            "Use paired '--update-file' / '--replace-file' options instead."
        )
    return path, val_type, value


def load_global_settings(path: str) -> Dict[str, Any]:
    """
    Loads a global settings YAML file passed via `--global-config / -g`.

    Global config provides defaults (credentials, security, logging, outputs, schema,
    execution policies, devices inventory) and must not define protocol-specific pipelines.
    """
    try:
        import yaml as _yaml
    except Exception as e:
        raise RuntimeError("PyYAML is required to load --global-config. Install with `pip install pyyaml`") from e

    with open(path, 'r', encoding='utf-8') as f:
        data = _yaml.safe_load(f)

    if data is None:
        return {}
    if not isinstance(data, dict):
        raise FileConfigError(f"Global config file '{path}' must contain a YAML mapping, got {type(data).__name__}.")

    forbidden = [k for k in ("targets", "operations", "subscriptions", "protocol") if k in data]
    if not forbidden and isinstance(data.get("global"), dict):
        if "protocol" in data["global"]:
            forbidden.append("global.protocol")
    if forbidden:
        raise FileConfigError(
            f"Global config '{path}' cannot define protocol pipeline keys {forbidden}. "
            "Use '<gnmi|netconf> -c <file>' for protocol pipelines."
        )
    return data


def build_subscribe_operation(
    sub_name: str,
    sub_cfg: Dict[str, Any],
    protocol: Protocol,
    *,
    default_device: str = "default",
    op_id: Optional[str] = None,
) -> SubscribeOperation:
    """
    Builds a SubscribeOperation from a reusable YAML subscription definition for gNMI or NETCONF.
    """
    if not isinstance(sub_cfg, dict):
        raise FileConfigError(f"Subscription '{sub_name}' must be a dictionary, got {type(sub_cfg).__name__}.")

    sub_details = sub_cfg.get("subscription") if isinstance(sub_cfg.get("subscription"), dict) else {}
    raw_paths = sub_details.get("path", sub_details.get("paths", sub_cfg.get("paths", sub_cfg.get("path", []))))
    if isinstance(raw_paths, str):
        paths = [raw_paths]
    elif isinstance(raw_paths, (list, tuple)):
        paths = [str(p) for p in raw_paths if p is not None]
    else:
        paths = []

    prefix = str(sub_cfg.get("prefix", sub_details.get("prefix", "")) or "")
    sub_mode = sub_details.get("mode", sub_cfg.get("sub_mode"))
    sample_interval = sub_details.get(
        "sample_interval",
        sub_cfg.get("sample_interval", 0 if protocol == Protocol.GNMI else 10),
    )
    heartbeat = int(sub_details.get("heartbeat", sub_details.get("heartbeat_interval", sub_cfg.get("heartbeat", sub_cfg.get("heartbeat_interval", 0)))) or 0)
    suppress_redundant = bool(sub_details.get("suppress_redundant", sub_cfg.get("suppress_redundant", False)))

    if protocol == Protocol.NETCONF:
        rpc_mode = sub_cfg.get("mode")
        if rpc_mode or sub_mode:
            try:
                d_mode = resolve_delivery_mode(rpc_mode, sub_mode, default_sub_mode="on_change")
            except ValueError as e:
                raise FileConfigError(f"subscription {sub_name}: {e}") from None
        else:
            d_mode = DeliveryMode.EVENT_DRIVEN

        del_policy = DeliveryPolicy(
            mode=d_mode,
            interval=int(sample_interval or 0),
            heartbeat=heartbeat,
            suppress_redundant=suppress_redundant,
        )
        raw_filter = sub_cfg.get("filter") or sub_details.get("filter")
        if raw_filter:
            filter_str, f_type = extract_filter_expression(
                raw_filter,
                default_type=sub_cfg.get("filter_type") or sub_details.get("filter_type"),
            )
            sub_selector = FilterSelector(expression=filter_str, filter_type=f_type)
        elif paths:
            sub_selector = PathSelector(paths=tuple(paths), prefix=prefix)
        else:
            sub_selector = PathSelector(paths=())

        st_name = sub_cfg.get("stream_name") or sub_cfg.get("stream") or sub_name or "NETCONF"
        nc_opts = NetconfOptions(
            stream_name=str(st_name),
            start_time=sub_cfg.get("start_time"),
            stop_time=sub_cfg.get("stop_time"),
            poll_timeout=float(sub_cfg.get("poll_timeout", 1.0)),
            device=str(sub_cfg.get("device", default_device) or default_device),
        )
        return SubscribeOperation(
            selector=sub_selector,
            delivery=del_policy,
            subscription_name=sub_name,
            protocol_options=nc_opts,
            op_id=op_id,
        )

    # gNMI subscription
    try:
        d_mode = resolve_delivery_mode(sub_cfg.get("mode"), sub_mode, default_sub_mode="target_defined")
    except ValueError as e:
        raise FileConfigError(f"subscription {sub_name}: {e}") from None

    del_policy = DeliveryPolicy(
        mode=d_mode,
        interval=int(sample_interval or 0),
        heartbeat=heartbeat,
        suppress_redundant=suppress_redundant,
    )
    if "updates_only" in sub_cfg:
        update_only = bool(sub_cfg.get("updates_only"))
    elif "update_only" in sub_cfg:
        update_only = bool(sub_cfg.get("update_only"))
    else:
        update_only = False

    return SubscribeOperation(
        selector=PathSelector(paths=tuple(paths), prefix=prefix),
        delivery=del_policy,
        subscription_name=sub_name,
        protocol_options=GNMIOptions(
            encoding=str(sub_cfg.get("encoding", "json_ietf") or "json_ietf"),
            updates_only=update_only,
        ),
        op_id=op_id,
    )


def _normalize_mutation_entries(raw_input: Any) -> List[Tuple[str, str, str]]:
    """Normalizes strict 'PATH:::TYPE:::VALUE' mutation entries from string or list of strings."""
    if not raw_input:
        return []
    items = raw_input if isinstance(raw_input, list) else [raw_input]
    results: List[Tuple[str, str, str]] = []
    for item in items:
        try:
            results.append(parse_typed_mutation(item))
        except ValueError as e:
            raise FileConfigError(str(e)) from None
    return results


def _normalize_delete_entries(raw_input: Any) -> List[str]:
    """Normalizes delete entries from list or single string."""
    if not raw_input:
        return []
    items = raw_input if isinstance(raw_input, list) else [raw_input]
    results: List[str] = []
    for d in items:
        if not isinstance(d, str) or not d.strip():
            raise FileConfigError(f"Delete entry must be a non-empty path string, got {type(d).__name__}: {d!r}")
        if ":::" in d:
            raise FileConfigError(f"Delete entry '{d}' should be a plain path without ':::' delimiter.")
        results.append(d.strip())
    return results

