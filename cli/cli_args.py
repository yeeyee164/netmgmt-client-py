# -*- coding: utf-8 -*-
"""
CLI argument parsers and action handlers for gNMI and NETCONF.
"""
import argparse
from typing import Any, List, Optional, Sequence, Tuple

from application.dto import VALID_GNMI_VALUE_TYPES
from cli.normalizers import parse_typed_mutation


def _mark_explicit(namespace: argparse.Namespace, dest: str) -> None:
    explicit = getattr(namespace, "_explicit_args", None)
    if explicit is None:
        explicit = set()
        setattr(namespace, "_explicit_args", explicit)
    explicit.add(dest)


class _TrackingStoreAction(argparse._StoreAction):
    def __call__(self, parser, namespace, values, option_string=None):
        super().__call__(parser, namespace, values, option_string)
        _mark_explicit(namespace, self.dest)


class _TrackingStoreTrueAction(argparse._StoreTrueAction):
    def __call__(self, parser, namespace, values, option_string=None):
        super().__call__(parser, namespace, values, option_string)
        _mark_explicit(namespace, self.dest)


class _TrackingStoreFalseAction(argparse._StoreFalseAction):
    def __call__(self, parser, namespace, values, option_string=None):
        super().__call__(parser, namespace, values, option_string)
        _mark_explicit(namespace, self.dest)


class _TrackingAppendAction(argparse._AppendAction):
    def __call__(self, parser, namespace, values, option_string=None):
        super().__call__(parser, namespace, values, option_string)
        _mark_explicit(namespace, self.dest)


class _TrackingSubParsersAction(argparse._SubParsersAction):
    def __call__(self, parser, namespace, values, option_string=None):
        parent_explicit = set(getattr(namespace, "_explicit_args", set()) or ())
        super().__call__(parser, namespace, values, option_string)
        child_explicit = set(getattr(namespace, "_explicit_args", set()) or ())
        setattr(namespace, "_explicit_args", parent_explicit | child_explicit)


def _register_tracking_actions(parser: argparse.ArgumentParser) -> None:
    parser.register("action", None, _TrackingStoreAction)
    parser.register("action", "store", _TrackingStoreAction)
    parser.register("action", "store_true", _TrackingStoreTrueAction)
    parser.register("action", "store_false", _TrackingStoreFalseAction)
    parser.register("action", "append", _TrackingAppendAction)
    parser.register("action", "parsers", _TrackingSubParsersAction)


class PairedAction(argparse.Action):
    def __init__(self, option_strings, dest, group_type=None, kind=None, **kwargs):
        self.group_type = group_type
        self.kind = kind
        super().__init__(option_strings, dest, **kwargs)

    def __call__(self, parser, namespace, values, option_string=None):
        items = getattr(namespace, self.dest, None)
        if items is None:
            items = []
            setattr(namespace, self.dest, items)
        items.append(values)
        _mark_explicit(namespace, self.dest)

        order_attr = f"_{self.group_type}_order"
        order_list = getattr(namespace, order_attr, None)
        if order_list is None:
            order_list = []
            setattr(namespace, order_attr, order_list)
        order_list.append((self.kind, values))


def _validate_gnmi_value_type(val_type: Optional[str], group_type: str, path: str) -> Optional[str]:
    if val_type is None:
        return None
    t_clean = str(val_type).strip().lower()
    if not t_clean:
        raise ValueError(f"--{group_type}-type cannot be empty for path '{path}'")
    if t_clean not in VALID_GNMI_VALUE_TYPES:
        raise ValueError(
            f"Unsupported gNMI value type '{t_clean}' for path '{path}'. "
            f"Valid types: {sorted(VALID_GNMI_VALUE_TYPES)}"
        )
    return t_clean


def _parse_paired_options(
    args: Any,
    group_type: str,
    *,
    require_type: bool = True,
) -> List[Tuple[str, Optional[str], str]]:
    r"""
    Parses paired options (--\<group\>-path with optional/required --\<group\>-type and --\<group\>-value or --\<group\>-file).
    - \<group\> is either `update` or `replace`

    Supports both interleaved order and batch lists, validating that every path
    is strictly paired with exactly one value or file (and a valid type when required).
    """
    order_attr = f"_{group_type}_order"
    order_list = getattr(args, order_attr, None)
    if not isinstance(order_list, list):
        order_list = None

    results: List[Tuple[str, Optional[str], str]] = []
    if order_list:
        current_path: Optional[str] = None
        current_type: Optional[str] = None
        current_value: Optional[str] = None

        def _flush_current() -> None:
            nonlocal current_path, current_type, current_value
            if current_path is None:
                return
            if current_value is None:
                raise ValueError(
                    f"Each --{group_type}-path must be paired with either a --{group_type}-value or --{group_type}-file "
                    f"(unpaired path: '{current_path}')"
                )
            if require_type and not current_type:
                raise ValueError(
                    f"--{group_type}-type is required for path '{current_path}' when --validate-schema is not enabled"
                )
            results.append((current_path, current_type, current_value))
            current_path = None
            current_type = None
            current_value = None

        for kind, val in order_list:
            if kind == 'path':
                if current_path is not None:
                    _flush_current()
                val_clean = val.strip()
                if not val_clean:
                    raise ValueError(f"--{group_type}-path cannot be empty")
                current_path = val_clean
            elif kind == 'type':
                if current_path is None:
                    raise ValueError(f"--{group_type}-type must be preceded by --{group_type}-path")
                if current_type is not None:
                    raise ValueError(f"Duplicate --{group_type}-type for path '{current_path}'")
                current_type = _validate_gnmi_value_type(val, group_type, current_path)
            elif kind == 'value':
                if current_path is None:
                    raise ValueError(f"--{group_type}-value must be preceded by --{group_type}-path")
                if current_value is not None:
                    raise ValueError(f"Multiple values/files provided for --{group_type}-path '{current_path}'")
                current_value = val.strip()
            elif kind == 'file':
                if current_path is None:
                    raise ValueError(f"--{group_type}-file must be preceded by --{group_type}-path")
                if current_value is not None:
                    raise ValueError(f"Multiple values/files provided for --{group_type}-path '{current_path}'")
                file_val = val.strip()
                if not file_val:
                    raise ValueError(f"--{group_type}-file cannot be empty")
                if not file_val.startswith('@'):
                    file_val = f"@{file_val}"
                current_value = file_val

        _flush_current()
    else:
        paths = getattr(args, f"{group_type}_path", None)
        types = getattr(args, f"{group_type}_type", None)
        values = getattr(args, f"{group_type}_value", None)
        files = getattr(args, f"{group_type}_file", None)
        if not isinstance(paths, (list, tuple, str)):
            paths = []
        if not isinstance(types, (list, tuple, str)):
            types = []
        if not isinstance(values, (list, tuple, str)):
            values = []
        if not isinstance(files, (list, tuple, str)):
            files = []
        if isinstance(paths, str):
            paths = [paths]
        if isinstance(types, str):
            types = [types]
        if isinstance(values, str):
            values = [values]
        if isinstance(files, str):
            files = [files]

        if paths:
            total_val_files = len(values) + len(files)
            if len(paths) != total_val_files:
                raise ValueError(
                    f"Mismatched paired options: {len(paths)} --{group_type}-path options provided, "
                    f"but {total_val_files} values/files given"
                )
            if types and len(types) != len(paths):
                raise ValueError(
                    f"Mismatched paired options: {len(paths)} --{group_type}-path options provided, "
                    f"but {len(types)} --{group_type}-type options given"
                )
            if require_type and not types:
                raise ValueError(
                    f"--{group_type}-type is required for every --{group_type}-path when --validate-schema is not enabled"
                )

            val_idx = 0
            file_idx = 0
            for idx, p in enumerate(paths):
                p_clean = p.strip()
                t_clean = _validate_gnmi_value_type(types[idx], group_type, p_clean) if types else None
                if val_idx < len(values):
                    results.append((p_clean, t_clean, values[val_idx].strip()))
                    val_idx += 1
                elif file_idx < len(files):
                    file_val = files[file_idx].strip()
                    if not file_val.startswith('@'):
                        file_val = f"@{file_val}"
                    results.append((p_clean, t_clean, file_val))
                    file_idx += 1
        elif values or files or types:
            raise ValueError(
                f"--{group_type}-value, --{group_type}-file, or --{group_type}-type provided without preceding --{group_type}-path"
            )

    return results


def _parse_cli_mutation_flags(
    args: Any,
    group_type: str,
    *,
    require_type: bool = True,
) -> List[Tuple[str, Optional[str], str]]:
    """Parses CLI mutation options (--update/--replace in PATH:::TYPE:::VALUE notation and paired options)."""
    results: List[Tuple[str, Optional[str], str]] = []
    plural_list = getattr(args, f"{group_type}s", None)
    singular_list = getattr(args, group_type, None)
    raw_list = plural_list if isinstance(plural_list, (list, tuple)) and plural_list else (
        singular_list if isinstance(singular_list, (list, tuple)) else []
    )
    for item in raw_list:
        if isinstance(item, tuple):
            if len(item) == 3:
                results.append((str(item[0]), item[1], str(item[2])))
            elif len(item) == 2:
                if require_type:
                    raise ValueError(f"Mutation tuple {item!r} is missing explicit type.")
                results.append((str(item[0]), None, str(item[1])))
            else:
                raise ValueError(f"Invalid mutation tuple: {item!r}")
        elif isinstance(item, str):
            p, t, v = parse_typed_mutation(item)
            results.append((p, t, v))
        else:
            raise ValueError(f"Invalid mutation option entry: {item!r}")
    results.extend(_parse_paired_options(args, group_type, require_type=require_type))
    return results


def add_schema_args(p: Any, is_child: bool = False) -> None:
    """Adds YANG schema management CLI options to a parser or subparser."""
    _register_tracking_actions(p)
    d_list = argparse.SUPPRESS if is_child else []
    d_bool = argparse.SUPPRESS if is_child else False
    d_str = argparse.SUPPRESS if is_child else ""

    grp = p.add_argument_group("Schema Options")
    grp.add_argument('--yang-dir', action='append', default=d_list,
                     help="Directory containing offline YANG models (can be specified multiple times)")
    grp.add_argument('--yang-cache-dir', default=d_str,
                     help="Directory for storing cached/downloaded YANG models")
    grp.add_argument('--validate-schema', dest='validate_schema', action='store_true', default=d_bool,
                     help="Enable strict YANG schema validation")
    grp.add_argument('--no-auto-discovery', dest='no_auto_discovery', action='store_true', default=d_bool,
                     help="Disable dynamic YANG schema/capability discovery")
    grp.add_argument('--no-auto-fetch', dest='no_auto_fetch', action='store_true', default=d_bool,
                     help="Disable automatic YANG schema fetching via protocol")
    grp.add_argument('--schema-profile', dest='schema_profile', default=d_str,
                     help="Schema profile fingerprint or identifier")


def add_common_args(
    p: Any,
    is_child: bool = False,
    *,
    include_target: bool = True,
    group: Optional[Any] = None,
) -> None:
    """Adds common connection, output, execution, security, logging, and stats options."""
    _register_tracking_actions(p)
    d_none = argparse.SUPPRESS if is_child else None
    d_bool = argparse.SUPPRESS if is_child else False
    d_str = argparse.SUPPRESS if is_child else ""

    grp = group if group is not None else p.add_argument_group("Global Options")

    if include_target:
        grp.add_argument('-t', '--target', action='append', default=d_none,
                         help="Target endpoint(s) in IP:PORT format")
    grp.add_argument('--device-id', action='append', default=d_none,
                     help="Registered device ID(s) from --global-config 'devices:' inventory")
    grp.add_argument('-d', '--debug', action='store_true', default=d_bool,
                     help="Enable debug logging and configuration dump")
    grp.add_argument('--times', default=argparse.SUPPRESS if is_child else 1, type=int,
                     help="Generate duplicated requests - only use for testing")
    grp.add_argument('--timeout', default=argparse.SUPPRESS if is_child else 30, type=int,
                     help="Per-request connection and execution timeout in seconds (default: 30)")
    grp.add_argument('--retry-count', default=argparse.SUPPRESS if is_child else 0, type=int,
                     help="Execution retry count (default: 0)")
    grp.add_argument('--continue-on-error', action='store_true', default=d_bool,
                     help="Continue sequential execution despite operation errors")
    grp.add_argument('--validate-only', action='store_true', default=d_bool,
                     help="Run offline schema validation only without connecting to target devices")
    grp.add_argument('-u', '--username', default=d_str, help="Username")
    grp.add_argument('-p', '--password', default=d_str, help="Password")
    grp.add_argument('-i', '--insecure', action='store_true', default=d_bool,
                     help="Use insecure plaintext connection if set")

    # output specifiers
    grp.add_argument('--output-type', default=argparse.SUPPRESS if is_child else 'stdout',
                     choices=['file', 'stdout', 'stderr', 'syslog'],
                     help="Destination sink for output data")
    grp.add_argument('--output-file', default=d_none,
                     help="Specify path of file when `--output-type` is `file`")
    grp.add_argument('--output-format', default=argparse.SUPPRESS if is_child else 'json',
                     choices=['json', 'text', 'xml'],
                     help="Specify output format")
    grp.add_argument('--output-syslog-host', default=d_str,
                     help="Syslog server host when `--output-type` is `syslog`")
    grp.add_argument('--output-syslog-port', type=int, default=argparse.SUPPRESS if is_child else 514,
                     help="Syslog server UDP port when `--output-type` is `syslog` (default: 514)")

    # security options
    grp.add_argument('--tls-ca', default=d_str, help="Path to CA certificate")
    grp.add_argument('--tls-cert', default=d_str, help="Path to client certificate")
    grp.add_argument('--tls-key', default=d_str, help="Path to client private key")
    grp.add_argument('--skip-verify', action='store_true', default=d_bool,
                     help="Skip TLS server certificate verification")
    grp.add_argument('--tls-server-name', default=d_str,
                     help="Server name override for TLS certificate verification")
    grp.add_argument('--tls-version', default=argparse.SUPPRESS if is_child else '1.3',
                     choices=['1.0', '1.1', '1.2', '1.3'],
                     help="Set TLS version (default: 1.3)")
    grp.add_argument('--ssh-key', default=d_none, help="Path to SSH private key")

    # logger
    grp.add_argument('--log-level', default=argparse.SUPPRESS if is_child else 'ERROR',
                     choices=['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'],
                     help="Set logging level")
    grp.add_argument('--syslog-server', default=d_str, help="IP:PORT of application Syslog server")
    grp.add_argument('--log-file', default=d_str, help="Path to save local logs")

    # statistics & observability options
    grp.add_argument('--stats', action='store_true', default=d_bool,
                     help="Print execution statistics summary to stderr upon completion")
    grp.add_argument('--stats-format', default=argparse.SUPPRESS if is_child else 'table',
                     choices=['table', 'json'],
                     help="Format for CLI execution statistics output (default: table)")
    grp.add_argument('--stats-file', default=d_none,
                     help="Optional file path to export JSON execution statistics snapshot")


def _add_netconf_protocol_options(p: Any, *, is_child: bool) -> None:
    _register_tracking_actions(p)
    nc_grp = p.add_argument_group("NETCONF Options")
    nc_grp.add_argument(
        '--device',
        default=argparse.SUPPRESS if is_child else 'default',
        help="Name of vendor-specific device driver (e.g. default, sros, junos)",
    )
    if not is_child:
        nc_grp.add_argument(
            '-c', '--config', dest='protocol_config', default='',
            help='Path to NETCONF YAML pipeline configuration file',
        )


def netconf_args(parser: Any, root_prog: Optional[str] = None) -> None:
    """Constructs the NETCONF subcommand hierarchy and operations."""
    prog = root_prog or getattr(parser, "_prog_prefix", None) or "client_main.py"
    base_nc_usage = f"{prog} [Global Options] [Schema Options] netconf [NETCONF Options]"

    parser_nc = parser.add_parser(
        'netconf',
        help='NETwork CONFiguration',
        allow_abbrev=False,
        usage=f"{base_nc_usage} <operation> ...",
    )
    _add_netconf_protocol_options(parser_nc, is_child=False)
    add_common_args(parser_nc, is_child=True)
    add_schema_args(parser_nc, is_child=True)

    subparsers = parser_nc.add_subparsers(dest='operation', help='specify supported NETCONF operation')

    # <hello>
    parser_cap = subparsers.add_parser(
        'capability',
        help="Fetch NETCONF Server Capabilities",
        allow_abbrev=False,
        usage=f"{base_nc_usage} capability",
    )
    _add_netconf_protocol_options(parser_cap, is_child=True)
    add_common_args(parser_cap, is_child=True)
    add_schema_args(parser_cap, is_child=True)

    # <get>
    parser_get = subparsers.add_parser(
        'get',
        help="NETCONF <get>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} get [NETCONF Get Options]",
    )
    op_get = parser_get.add_argument_group("NETCONF Get Options")
    op_get.add_argument('--filter', default='',
                        help="XML filter string or path to file. If given path not exists, consider it as a 'XML' formatted request")
    op_get.add_argument('--filter-type', choices=['xpath', 'subtree'], default=None,
                        help="Explicit NETCONF filter type ('xpath' or 'subtree')")
    op_get.add_argument('--nc-xpath', action='append', help="List of selected NETCONF XPaths")
    _add_netconf_protocol_options(parser_get, is_child=True)
    add_common_args(parser_get, is_child=True)
    add_schema_args(parser_get, is_child=True)

    # <get-config>
    parser_get_config = subparsers.add_parser(
        'get-config',
        help="NETCONF <get-config>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} get-config [NETCONF Get-Config Options]",
    )
    op_gc = parser_get_config.add_argument_group("NETCONF Get-Config Options")
    op_gc.add_argument('--source', default='', help="Specify one of 'running', 'candidate', 'startup'")
    op_gc.add_argument('--filter', default='',
                       help="XML filter string or path to file. If given path not exists, consider it as a 'XML' formatted request")
    op_gc.add_argument('--filter-type', choices=['xpath', 'subtree'], default=None,
                       help="Explicit NETCONF filter type ('xpath' or 'subtree')")
    op_gc.add_argument('--nc-xpath', action='append', help="List of selected NETCONF XPaths")
    _add_netconf_protocol_options(parser_get_config, is_child=True)
    add_common_args(parser_get_config, is_child=True)
    add_schema_args(parser_get_config, is_child=True)

    # <get-schema>
    parser_get_schema = subparsers.add_parser(
        'get-schema',
        help="NETCONF <get-schema>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} get-schema [NETCONF Get-Schema Options]",
    )
    op_gs = parser_get_schema.add_argument_group("NETCONF Get-Schema Options")
    op_gs.add_argument('--identifier', default='',
                       help="Identifier for the schema list entry.", required=True)
    op_gs.add_argument('--version', help="Version of the schema requested")
    op_gs.add_argument('--schema-format', default='yang', help="The data modeling language of the schema")
    _add_netconf_protocol_options(parser_get_schema, is_child=True)
    add_common_args(parser_get_schema, is_child=True)
    add_schema_args(parser_get_schema, is_child=True)

    # <edit-config>
    parser_set = subparsers.add_parser(
        'edit-config',
        aliases=['set'],
        help="NETCONF <edit-config>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} edit-config [NETCONF Edit-Config Options]",
    )
    op_edit = parser_set.add_argument_group("NETCONF Edit-Config Options")
    op_edit.add_argument('--target-datastore', '--target', dest='target_datastore', default='candidate',
                         choices=['candidate', 'running', 'startup'], help="Target datastore (default: candidate)")
    op_edit.add_argument('-C', '--config', '--nc-config', dest='nc_config', default='',
                         help="XML string or path to file containing configuration tree")
    op_edit.add_argument('--prefix', default='', help="Optional base path prefix for structured mutations")
    op_edit.add_argument('--update', action='append', help="Structured merge mutation (PATH:::TYPE:::VALUE)")
    op_edit.add_argument('--replace', action='append', help="Structured replace mutation (PATH:::TYPE:::VALUE)")
    op_edit.add_argument('--create', action='append', help="Structured create mutation (PATH:::TYPE:::VALUE)")
    op_edit.add_argument('--delete', action='append', help="Structured delete path")
    op_edit.add_argument('--remove', action='append', help="Structured remove path")
    op_edit.add_argument('--default-operation', choices=['merge', 'replace', 'none'], default='merge',
                         help="Default operation for <edit-config> (default: merge)")
    op_edit.add_argument('--error-option', choices=['stop-on-error', 'continue-on-error', 'rollback-on-error'],
                         default='stop-on-error', help="Error option behavior (default: stop-on-error)")
    op_edit.add_argument('--test-option', choices=['test-then-set', 'set', 'test-only'], default=None,
                         help="Test option if target supports :validate")
    op_edit.add_argument('--no-commit', dest='commit', action='store_false', default=True,
                         help="Do not commit candidate datastore changes after edit-config")
    op_edit.add_argument('--lock', dest='lock_target', action='store_true', default=False,
                         help="Acquire datastore lock prior to edit-config and unlock in finally")
    op_edit.add_argument('--validate', dest='validate_candidate', action='store_true', default=False,
                         help="Validate candidate configuration before commit")
    op_edit.add_argument('--confirmed', action='store_true', default=False,
                         help="Request confirmed commit")
    op_edit.add_argument('--confirm-timeout', dest='confirm_timeout', type=int, default=None,
                         help="Confirmed commit timeout in seconds")
    op_edit.add_argument('--persist', dest='persist', default="",
                         help="Confirmed commit persist token")
    op_edit.add_argument('--persist-id', dest='persist_id', default="",
                         help="Confirmed commit persist-id token")
    _add_netconf_protocol_options(parser_set, is_child=True)
    add_common_args(parser_set, is_child=True, include_target=False)
    add_schema_args(parser_set, is_child=True)

    # <lock>
    parser_lock = subparsers.add_parser(
        'lock',
        help="NETCONF <lock>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} lock [NETCONF Lock Options]",
    )
    op_lock = parser_lock.add_argument_group("NETCONF Lock Options")
    op_lock.add_argument('--target-datastore', '--target', dest='target_datastore', default='candidate',
                         choices=['candidate', 'running', 'startup'], help="Target datastore to lock (default: candidate)")
    _add_netconf_protocol_options(parser_lock, is_child=True)
    add_common_args(parser_lock, is_child=True, include_target=False)
    add_schema_args(parser_lock, is_child=True)

    # <unlock>
    parser_unlock = subparsers.add_parser(
        'unlock',
        help="NETCONF <unlock>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} unlock [NETCONF Unlock Options]",
    )
    op_unlock = parser_unlock.add_argument_group("NETCONF Unlock Options")
    op_unlock.add_argument('--target-datastore', '--target', dest='target_datastore', default='candidate',
                           choices=['candidate', 'running', 'startup'], help="Target datastore to unlock (default: candidate)")
    _add_netconf_protocol_options(parser_unlock, is_child=True)
    add_common_args(parser_unlock, is_child=True, include_target=False)
    add_schema_args(parser_unlock, is_child=True)

    # <validate>
    parser_validate = subparsers.add_parser(
        'validate',
        help="NETCONF <validate>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} validate [NETCONF Validate Options]",
    )
    op_val = parser_validate.add_argument_group("NETCONF Validate Options")
    op_val.add_argument('--source-datastore', '--source', dest='source_datastore', default='candidate',
                        choices=['candidate', 'running', 'startup'], help="Source datastore to validate (default: candidate)")
    _add_netconf_protocol_options(parser_validate, is_child=True)
    add_common_args(parser_validate, is_child=True)
    add_schema_args(parser_validate, is_child=True)

    # <commit>
    parser_commit = subparsers.add_parser(
        'commit',
        help="NETCONF <commit>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} commit [NETCONF Commit Options]",
    )
    op_commit = parser_commit.add_argument_group("NETCONF Commit Options")
    op_commit.add_argument('--confirmed', action='store_true', default=False,
                           help="Request confirmed commit")
    op_commit.add_argument('--confirm-timeout', dest='confirm_timeout', type=int, default=None,
                           help="Confirmed commit timeout in seconds")
    op_commit.add_argument('--persist', dest='persist', default="",
                           help="Confirmed commit persist token")
    op_commit.add_argument('--persist-id', dest='persist_id', default="",
                           help="Confirmed commit persist-id token")
    _add_netconf_protocol_options(parser_commit, is_child=True)
    add_common_args(parser_commit, is_child=True)
    add_schema_args(parser_commit, is_child=True)

    # <cancel-commit>
    parser_cancel_commit = subparsers.add_parser(
        'cancel-commit',
        aliases=['cancel_commit'],
        help="NETCONF <cancel-commit>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} cancel-commit [NETCONF Cancel-Commit Options]",
    )
    op_cancel = parser_cancel_commit.add_argument_group("NETCONF Cancel-Commit Options")
    op_cancel.add_argument('--persist-id', dest='persist_id', default="",
                           help="Cancel confirmed commit using persist-id token")
    _add_netconf_protocol_options(parser_cancel_commit, is_child=True)
    add_common_args(parser_cancel_commit, is_child=True)
    add_schema_args(parser_cancel_commit, is_child=True)

    # <discard-changes>
    parser_discard = subparsers.add_parser(
        'discard-changes',
        aliases=['discard_changes'],
        help="NETCONF <discard-changes>",
        allow_abbrev=False,
        usage=f"{base_nc_usage} discard-changes",
    )
    _add_netconf_protocol_options(parser_discard, is_child=True)
    add_common_args(parser_discard, is_child=True)
    add_schema_args(parser_discard, is_child=True)

    # <create-subscription> (RFC 5277)
    parser_sub = subparsers.add_parser(
        'subscribe',
        help="NETCONF Event Notification (RFC 5277)",
        allow_abbrev=False,
        usage=f"{base_nc_usage} subscribe [NETCONF Subscribe Options]",
    )
    op_sub = parser_sub.add_argument_group("NETCONF Subscribe Options")
    op_sub.add_argument('--stream', '--stream-name', dest='stream_name', default='NETCONF',
                        help="Event stream name to subscribe to (default: NETCONF)")
    op_sub.add_argument('--filter', default='',
                        help="XML filter string or path to file")
    op_sub.add_argument('--filter-type', choices=['xpath', 'subtree'], default=None,
                        help="Explicit NETCONF filter type ('xpath' or 'subtree')")
    op_sub.add_argument('--nc-xpath', action='append', help="List of selected NETCONF XPaths")
    op_sub.add_argument('--start-time', default=None,
                        help="Start time for notification replay (ISO 8601 / RFC 3339)")
    op_sub.add_argument('--stop-time', default=None,
                        help="Stop time for notification replay (ISO 8601 / RFC 3339)")
    op_sub.add_argument('--poll-timeout', type=float, default=1.0,
                        help="Poll timeout in seconds for notifications (default: 1.0)")
    _add_netconf_protocol_options(parser_sub, is_child=True)
    add_common_args(parser_sub, is_child=True)
    add_schema_args(parser_sub, is_child=True)


def _add_gnmi_protocol_options(p: Any, *, is_child: bool, include_encoding: bool = True) -> None:
    _register_tracking_actions(p)
    if not is_child or include_encoding:
        gnmi_grp = p.add_argument_group("gNMI Options")
        if not is_child:
            gnmi_grp.add_argument(
                '-c', '--config', dest='protocol_config', default='',
                help='Path to gNMI YAML pipeline configuration file',
            )
        if include_encoding:
            gnmi_grp.add_argument(
                '-e', '--encoding',
                default=argparse.SUPPRESS if is_child else 'json_ietf',
                help="encoding formats defined at gNMI",
                choices=['json', 'json_ietf', 'bytes', 'proto', 'ascii'],
            )


def gnmi_args(parser: Any, root_prog: Optional[str] = None) -> None:
    """Constructs the gNMI subcommand hierarchy and operations."""
    prog = root_prog or getattr(parser, "_prog_prefix", None) or "client_main.py"
    base_gnmi_usage = f"{prog} [Global Options] [Schema Options] gnmi [gNMI Options]"

    parser_gnmi = parser.add_parser(
        'gnmi',
        help='gRPC Network Management Interfaces',
        allow_abbrev=False,
        usage=f"{base_gnmi_usage} <operation> ...",
    )
    _add_gnmi_protocol_options(parser_gnmi, is_child=False, include_encoding=True)
    add_common_args(parser_gnmi, is_child=True)
    add_schema_args(parser_gnmi, is_child=True)

    # Top-Level Operation Parser
    subparsers = parser_gnmi.add_subparsers(dest='operation', help="specify gNMI RPC operation")

    # UNARY: Capabilities
    parser_cap = subparsers.add_parser(
        'capability',
        help='execute CAPABILITIES RPC',
        allow_abbrev=False,
        usage=f"{prog} [Global Options] [Schema Options] gnmi capability",
    )
    add_common_args(parser_cap, is_child=True)
    add_schema_args(parser_cap, is_child=True)

    # UNARY: Get
    parser_get = subparsers.add_parser(
        'get',
        help='execute GET RPC',
        allow_abbrev=False,
        usage=f"{base_gnmi_usage} get [gNMI Get Options]",
    )
    op_get = parser_get.add_argument_group("gNMI Get Options")
    op_get.add_argument('--type', choices=['all', 'config', 'state', 'operational', ''], default='',
                        help="The type of data that is requested from the target (default: all)")
    op_get.add_argument('--path', action='append', help="List of gNMI Paths")
    op_get.add_argument('--prefix', default='', help="common prefix for all given paths")
    _add_gnmi_protocol_options(parser_get, is_child=True, include_encoding=True)
    add_common_args(parser_get, is_child=True)
    add_schema_args(parser_get, is_child=True)

    # UNARY: Set
    parser_set = subparsers.add_parser(
        'set',
        help='execute SET RPC',
        allow_abbrev=False,
        usage=f"{base_gnmi_usage} set [gNMI Set Options]",
    )
    op_set = parser_set.add_argument_group("gNMI Set Options")
    op_set.add_argument('--prefix', default='', help="common prefix for all given paths")
    op_set.add_argument('--update', action='append',
                        help='Update path, type, and inline value (format: PATH:::TYPE:::VALUE)')
    op_set.add_argument('--update-path', action=PairedAction, group_type='update', kind='path',
                        help='Target path for update operation (paired with --update-type and --update-value/--update-file)')
    op_set.add_argument('--update-type', action=PairedAction, group_type='update', kind='type',
                        help='Explicit gNMI value type for update operation (required unless --validate-schema is enabled)')
    op_set.add_argument('--update-value', action=PairedAction, group_type='update', kind='value',
                        help='Inline value for update operation (paired with --update-path)')
    op_set.add_argument('--update-file', action=PairedAction, group_type='update', kind='file',
                        help='File path containing payload for update operation (paired with --update-path)')
    op_set.add_argument('--replace', action='append',
                        help='Replace path, type, and inline value (format: PATH:::TYPE:::VALUE)')
    op_set.add_argument('--replace-path', action=PairedAction, group_type='replace', kind='path',
                        help='Target path for replace operation (paired with --replace-type and --replace-value/--replace-file)')
    op_set.add_argument('--replace-type', action=PairedAction, group_type='replace', kind='type',
                        help='Explicit gNMI value type for replace operation (required unless --validate-schema is enabled)')
    op_set.add_argument('--replace-value', action=PairedAction, group_type='replace', kind='value',
                        help='Inline value for replace operation (paired with --replace-path)')
    op_set.add_argument('--replace-file', action=PairedAction, group_type='replace', kind='file',
                        help='File path containing payload for replace operation (paired with --replace-path)')
    op_set.add_argument('--delete', action='append', help='Delete path')
    _add_gnmi_protocol_options(parser_set, is_child=True, include_encoding=True)
    add_common_args(parser_set, is_child=True)
    add_schema_args(parser_set, is_child=True)

    # Subscribe operation
    parser_sub = subparsers.add_parser(
        'subscribe',
        help="specify mode for STREAM mode of Subscribe RPC",
        allow_abbrev=False,
        usage=f"{base_gnmi_usage} subscribe [gNMI Subscribe Options]",
    )
    op_sub = parser_sub.add_argument_group("gNMI Subscribe Options")
    op_sub.add_argument('--path', action='append', help="List of gNMI Paths")
    op_sub.add_argument('--prefix', default='', help="common prefix for all given paths")
    op_sub.add_argument('--mode', choices=['once', 'poll', 'stream'], default='stream',
                        help='one of once, poll or stream(default is stream)')
    op_sub.add_argument('--sub-mode', choices=['sample', 'on_change', 'target_defined'],
                        default='sample', help='choose Subscribe stream mode(default is sample)')
    op_sub.add_argument('--update-only', help="skip initial responses from server", action='store_true')
    op_sub.add_argument('--sample-interval', type=int, default=90, help='sample interval in seconds')
    op_sub.add_argument('--heartbeat-interval', type=int, default=0,
                        help='heartbeat interval in seconds (default: 0)')
    op_sub.add_argument('--suppress-redundant', action='store_true', default=False,
                        help='suppress unchanged periodic updates')
    _add_gnmi_protocol_options(parser_sub, is_child=True, include_encoding=True)
    add_common_args(parser_sub, is_child=True)
    add_schema_args(parser_sub, is_child=True)


def build_args(args: Optional[Sequence[str]] = None) -> argparse.Namespace:
    """Builds and parses top-level CLI command line arguments."""
    parser = argparse.ArgumentParser(
        description="gNMI / NETCONF Client",
        allow_abbrev=False,
        usage="%(prog)s [Global Options] [Schema Options] {netconf,gnmi} ...",
    )
    _register_tracking_actions(parser)

    global_group = parser.add_argument_group("Global Options")
    global_group.add_argument(
        '-g', '--global-config', dest='global_config', default='',
        help='Path to global settings YAML file (shared defaults, not protocol pipelines)',
    )
    add_common_args(parser, is_child=False, group=global_group)
    add_schema_args(parser, is_child=False)

    proto_parser = parser.add_subparsers(dest='protocol', help="select NB protocol")

    # add NETCONF parser
    netconf_args(proto_parser, root_prog=parser.prog)

    # add gNMI parser
    gnmi_args(proto_parser, root_prog=parser.prog)

    return parser.parse_args(args)
