# -*- encoding: utf-8 -*-
"""
cmd.py - Unified Presentation Facade for netmgmt-client-py.

Provides a backwards-compatible interface for CLI and YAML configuration parsing.
Decomposed into modular submodules under `cli/`:
- `cli.models`: ParsedConfig, ConfigBuilder, FileConfigError
- `cli.normalizers`: resolve_delivery_mode, extract_filter_expression, etc.
- `cli.cli_args`: build_args, subparsers, PairedAction
- `cli.cli_builder`: CLIConfigBuilder
- `cli.file_builder`: FileConfigBuilder, parse_operation_item
- `cli.adapters`: session_to_execution_request, execution_request_to_session
"""
import argparse
from typing import Any, Dict, List, Optional, Tuple, Type

# Re-exported domain models for backwards compatibility
from config.delivery import (
    DeliveryMode,
    DeliveryPolicy,
)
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
from config.protocol_options import (
    GNMIOptions,
    NetconfOptions,
)
from config.schema import SchemaConfig
from config.selectors import (
    FilterSelector,
    PathSelector,
    Selector,
)
from util.utils import read_payload

# Submodule exports
from cli.models import (
    ConfigBuilder,
    FileConfigError,
    ParsedConfig,
)
from cli.normalizers import (
    _RPC_MODE_TO_DELIVERY,
    _STREAM_SUB_MODE_TO_DELIVERY,
    _normalize_delete_entries,
    _normalize_mode_token,
    _normalize_mutation_entries,
    _parse_schema_config,
    build_subscribe_operation,
    extract_filter_expression,
    load_global_settings,
    parse_typed_mutation,
    resolve_delivery_mode,
)
from cli.cli_args import (
    PairedAction,
    _parse_cli_mutation_flags,
    _parse_paired_options,
    add_common_args,
    add_schema_args,
    build_args,
    gnmi_args,
    netconf_args,
)
from cli.adapters import (
    execution_request_to_session,
    session_to_execution_request,
)
from cli.cli_builder import CLIConfigBuilder
from cli.file_builder import (
    FileConfigBuilder,
    parse_operation_item,
)


def config_builder(args: Any) -> ParsedConfig:
    """Builds an appropriate `ParsedConfig` class from CLI arguments or YAML config."""
    global_config_file = getattr(args, 'global_config', '')
    global_settings = load_global_settings(global_config_file) if global_config_file else None

    protocol = getattr(args, 'protocol', None)
    protocol_config = getattr(args, 'protocol_config', '')
    if not protocol_config and getattr(args, 'operation', None) is None:
        protocol_config = getattr(args, 'config', '') or ''

    if protocol_config:
        if not protocol:
            raise FileConfigError(
                "A protocol subcommand ('gnmi' or 'netconf') is required when loading a protocol YAML via -c/--config."
            )
        return FileConfigBuilder(
            protocol_config,
            protocol=protocol,
            global_settings=global_settings,
            cli_overrides=args,
        ).build()

    if global_settings is not None and not protocol:
        raise FileConfigError(
            "--global-config (-g) only sets global defaults and requires a protocol subcommand ('gnmi' or 'netconf')."
        )

    return CLIConfigBuilder(args, global_settings=global_settings).build()


def parse_args(args: Optional[List[str]] = None) -> ParsedConfig:
    """Helper to parse raw argument list and build ParsedConfig directly."""
    return config_builder(build_args(args))
