# Command Line User Interface & Ingestion Layer (`cli/`)

## 1. Overview

The [`cli/`](__init__.py) package provides the command-line based interface ingestion and configuration compilation engine for **`netmgnt-client-py`**. It parses:
1. **Interactive CLI Subparsers:** Nested `argparse` commands for ad-hoc inspection (`client_main.py gnmi ...`, `client_main.py netconf ...`).
2. **Global Settings YAML (`-g / --global-config`):** Optional shared defaults (`global:`, `devices:`, `outputs:`, `schema:`, credentials, logging, stats) applied before any protocol subcommand (`client_main.py -g global.yaml <gnmi|netconf> ...`).
3. **Protocol YAML Configurations (`<gnmi|netconf> -c`):** Multi-target, multi-operation, and streaming telemetry orchestration pipelines (`client_main.py gnmi -c pipeline.yaml`).

Regardless of the ingestion source (CLI or YAML), the parser compiles and normalizes inputs into a single canonical [`ParsedConfig`](models.py) instance executed by [`CLIApplicationRunner`](runner.py) through the [`application/`](../application/__init__.py) service layer.

---

## 2. Module Inventory

| File | Primary Exports | Responsibility |
| :--- | :--- | :--- |
| [`cli/cmd.py`](cmd.py) | `build_args`, `config_builder`, `parse_args`, `ParsedConfig`, `CLIConfigBuilder`, `FileConfigBuilder`, `parse_operation_item` | Unified backwards-compatible presentation facade re-exporting all cli submodules and dispatchers. |
| [`cli/models.py`](models.py) | `ParsedConfig`, `ConfigBuilder`, `FileConfigError` | Normalized domain execution configuration and base builder interfaces. |
| [`cli/normalizers.py`](normalizers.py) | `resolve_delivery_mode`, `extract_filter_expression`, `_parse_schema_config`, `parse_typed_mutation`, `load_global_settings`, `build_subscribe_operation` | Telemetry delivery mode translation (RFC 8641), XPath/subtree filter extraction, YANG schema merging, strict `PATH:::TYPE:::VALUE` mutation parsing, and global settings loading. |
| [`cli/cli_args.py`](cli_args.py) | `build_args`, `netconf_args`, `gnmi_args`, `add_schema_args`, `PairedAction` | CLI `argparse` hierarchy, interleaved paired option tracking, and subparser definitions. |
| [`cli/cli_builder.py`](cli_builder.py) | `CLIConfigBuilder` | Translates interactive CLI arguments into `ParsedConfig` sessions and operations. |
| [`cli/file_builder.py`](file_builder.py) | `FileConfigBuilder`, `parse_operation_item` (re-exported) | Ingests hierarchical YAML pipelines, targets, and device inventories. |
| [`cli/operation_parser.py`](operation_parser.py) | `parse_operation_item` | Parses individual YAML `operations:` entries into typed `OperationConfig` instances. |
| [`cli/adapters.py`](adapters.py) | `session_to_execution_request`, `execution_request_to_session` | Bidirectional adapters between internal `SessionConfig` and Application Service Layer `ExecutionRequestDTO`. |
| [`cli/runner.py`](runner.py) | `CLIApplicationRunner`, `CLIStreamRunner` | Presentation execution runners coordinating unary batches and streaming telemetry with `OutputHandler`. |
| [`cli/__init__.py`](__init__.py) | Package exports | Exposes primary public interface helpers. |

---

## 3. Architecture & Ingestion Flow

```mermaid
flowchart TD
    subgraph IngestionSources["Ingestion Sources"]
        CLI["CLI Command Line Arguments"]
        GLOBAL["Global Settings YAML (-g / --global-config)"]
        YAML["Protocol YAML File (<gnmi|netconf> -c / --config)"]
    end

    subgraph ParsingLayer["Parsing & Normalization Layer (cli/)"]
        BA["cli/cli_args.py\nbuild_args() (argparse)"]
        CB["cli/cmd.py\nconfig_builder() Dispatcher"]
        ACB["cli/cli_builder.py\nCLIConfigBuilder"]
        FCB["cli/file_builder.py\nFileConfigBuilder / parse_operation_item()"]
        NORM["cli/normalizers.py\nDelivery, Mutation & Schema Normalizers"]
    end

    subgraph OutputModel["Normalized Domain Model"]
        PC["cli/models.py\nParsedConfig"]
        SC["SessionConfig (Target Sessions)"]
        ADAPT["cli/adapters.py\nsession_to_execution_request()"]
        REQ["ExecutionRequestDTO"]
    end

    CLI --> BA --> CB
    GLOBAL --> CB
    YAML --> CB

    CB -->|"<protocol> -c passed"| FCB
    CB -->|"No -c flag"| ACB
    NORM -.-> ACB & FCB

    FCB --> PC
    ACB --> PC
    PC --> SC
    PC --> ADAPT --> REQ
    PC -->|Dispatched to| RUN["CLIApplicationRunner.execute()"]
```

---

## 4. Key Component Reference

### 4.1 `ParsedConfig` ([`cli/cmd.py`](cmd.py))
The canonical top-level execution model:
* **`sessions: List[SessionConfig]`**: The list of all target sessions to instantiate and execute.
* **`outputs: List[OutputConfig]`**: Output destination configurations (`stdout`, `stderr`, `file`, `syslog`) with formatting instructions (`json`, `xml`, `text`).
* **`debug: bool`**: Global debug logging flag.
* **`syslog_server` / `log_file` / `log_level`**: Application logging parameters.

### 4.2 CLI Argument Parser (`build_args`) ([`cli/cmd.py`](cmd.py))
Constructs the nested subparser hierarchy with shared common/schema flags (`add_common_args`, `add_schema_args`) usable before or after protocol/operation subcommands:
* **Global Settings Flag:** `-g / --global-config` loads shared non-protocol defaults (`global:`, `devices:`, `outputs:`, `schema:`, logging, stats) and requires a `gnmi` or `netconf` subcommand.
* **Top-Level / Common Flags:** Connection targets (`-t`, `--device-id`), credentials (`-u`, `-p`, `-i`), execution policies (`--timeout`, `--retry-count`, `--times`, `--continue-on-error`, `--validate-only`), security certificates (`--tls-ca`, `--ssh-key`), and outputs (`--output-type`, `--output-format`, `--output-file`, `--output-syslog-host`, `--output-syslog-port`).
* **Protocol Subparsers:**
  * `client_main.py gnmi [-c pipeline.yaml] ...` (`capability`, `get`, `set`, `subscribe`)
  * `client_main.py netconf [-c pipeline.yaml] ...` (`capability`, `get`, `get-config`, `get-schema`, `edit-config`, `lock`, `unlock`, `validate`, `commit`, `cancel-commit`, `discard-changes`, `subscribe`)
* **Typed Mutation Parsing (`PairedAction` & `PATH:::TYPE:::VALUE`):** Enforces explicit `PATH:::TYPE:::VALUE` notation on `--update` / `--replace`, and pairs `--update-path` / `--update-type` / `--update-value` (or `--update-file`) on CLI (`--update-type` optional only when `--validate-schema` is enabled).

### 4.3 YAML Pipeline Parser (`FileConfigBuilder`) ([`cli/cmd.py`](cmd.py))
Translates protocol-scoped YAML structures into sessions (merge precedence: `CLI flags > protocol target > protocol YAML > -g/--global-config > defaults`):
* **Target Mapping:** Parses `targets:` dictionaries where keys are `IP:PORT` or logical aliases (with `target:` or `device_id:` pointing to `devices:` inventory) and values define credentials, `operations:`, or `subscriptions:`.
* **Sequential Operation Pipelines:** Parses `operations:` lists, converting step definitions (`capability: {}`, `get: {path: ...}`, `set: {update: ["PATH:::TYPE:::VALUE"]}`, `edit-config: {config: ...}`, `subscribe: {ref: ...}`) into ordered [`OperationConfig`](../config/operations.py) sequences.
* **Reusable Multi-Protocol Subscriptions:** Parses top-level `subscriptions:` definitions shared across `targets.<t>.subscriptions:` and `- subscribe: {ref: ...}` steps in `operations:`.
* **Per-Target Output Routing:** Parses top-level `outputs:`/`output:` definitions keyed by tag name (merging `--global-config` -> protocol YAML so protocol definitions overwrite matching tag names). Each YAML target under `targets:` can select sinks via `outputs: [tag_a, tag_b]` or `output: tag_a`; YAML targets omitting `outputs:`/`output:` default to `stdout` (`json`) rather than broadcasting. In Ad-Hoc CLI mode without `--config`, `-g` `outputs:` applies unless CLI `--output-*` flags override it.
* **Schema Bindings:** Parses `schema:` blocks, loading local YANG directories (`yang_dirs`), cache locations, and validation flags, merging target overrides cleanly onto global schema defaults.

### 4.4 Delivery Mode Resolution (`resolve_delivery_mode`) ([`cli/cmd.py`](cmd.py))
Translates interface vocabulary (`--mode once|poll|stream`, `--sub-mode sample|on_change`) into protocol-neutral [`DeliveryMode`](../config/delivery.py) members:
* `stream + sample` -> `DeliveryMode.PERIODIC`
* `stream + on_change` -> `DeliveryMode.EVENT_DRIVEN`
* `once` -> `DeliveryMode.SNAPSHOT`
* `poll` -> `DeliveryMode.ON_DEMAND`

---

## 5. Usage Examples

### 5.1 Parsing CLI Arguments Programmatically
```python
from cli.cmd import build_args, config_builder

# Simulate CLI invocation
raw_args = [
    "-t", "172.20.20.2:57401",
    "-u", "admin",
    "-p", "NokiaSrl1!",
    "-i",
    "gnmi", "get",
    "--path", "/interfaces/interface[name=mgmt0]/state",
]

args = build_args(raw_args)
cfg = config_builder(args)

print(f"Loaded {len(cfg.sessions)} session(s)")
print("Protocol:", cfg.sessions[0].protocol)
print("Target:", cfg.sessions[0].target)
```

### 5.2 Building Configuration from YAML
```python
from cli.cmd import FileConfigBuilder

yaml_path = "tests/fixtures/netconf_transaction_pipeline_test.yaml"
builder = FileConfigBuilder(config_path=yaml_path, protocol="netconf")
parsed_cfg = builder.build()

session = parsed_cfg.sessions[0]
print(f"Target: {session.target}")
print(f"Total Operations in Pipeline: {len(session.operations)}")
for idx, op in enumerate(session.operations):
    print(f"  Step {idx+1}: {op.__class__.__name__}")
```

