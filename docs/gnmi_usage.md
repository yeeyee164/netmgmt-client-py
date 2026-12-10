# gNMI User Guide (netmgnt-client-py)

## 1. Overview

**`netmgnt-client-py`** provides a full-featured, high-performance client for the **gRPC Network Management Interface (gNMI)**. Built on top of `grpcio` and Protobuf stubs, it connects to any gNMI-compliant network operating system (Nokia SR Linux, Arista EOS, Cisco IOS-XE/XR, Juniper Junos) over HTTP/2.

### Supported RPC Operations
* **`capability`**: Query gNMI server version, supported YANG models, and supported encodings.
* **`get`**: Retrieve operational state and configuration datastores across single or multiple paths.
* **`set`**: Atomic configuration mutations (`update`, `replace`, `delete`) with optional offline YANG schema validation.
* **`subscribe`**: Long-lived streaming telemetry supporting:
  * **`STREAM`**: Real-time telemetry (`sample` interval, `on_change` event-driven, or `target_defined`).
  * **`ONCE`**: Single snapshot retrieval across multiple targets.
  * **`POLL`**: Interactive on-demand polling controller.

---

## 2. CLI Usage & Recipes

### 2.1 Basic CLI Syntax

```bash
python client_main.py [connection & output options] gnmi <operation> [operation options]
```

#### Common Connection, Execution & Output Flags
Common flags can be placed either before `gnmi` or after the operation subcommand (or loaded as defaults via `-g / --global-config <settings.yaml>`):
* `-g, --global-config <FILE>`: Shared global settings YAML (`global:`, `devices:`, `outputs:`, `schema:`, logging, stats).
* `-t, --target <IP:PORT>` / `--device-id <ID>`: Target router endpoint (e.g. `172.20.20.2:57401`) or registered device ID from `devices:`.
* `-u, --username <USER>` / `-p, --password <PASS>`: Authentication credentials.
* `-i, --insecure`: Use plaintext gRPC (disable TLS).
* `--tls-ca <FILE>`, `--tls-cert <FILE>`, `--tls-key <FILE>`: TLS mutual authentication certificates.
* `--timeout <SEC>`, `--retry-count <N>`, `--validate-only`: Execution timeout, retry count, and offline schema validation-only mode.
* `--output-format {json,text,xml}`: Output format (default: `json`).
* `--output-type {stdout,stderr,file,syslog}`: Destination sink (default: `stdout`).
* `--output-file <PATH>`: Destination file when `--output-type file` is selected.
* `--output-syslog-host <HOST>`, `--output-syslog-port <PORT>`: Syslog target when `--output-type syslog` is selected.
* `-e, --encoding {json_ietf,json,bytes,proto,ascii}`: gNMI wire encoding (default: `json_ietf`).

---

### 2.2 CLI Operation Recipes

#### Recipe 1: Query Server Capabilities
Discover the device's supported YANG models, gNMI version, and supported encodings:
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi capability
```

#### Recipe 2: Get Operational State & Configuration
Query operational state or configuration for a specific path:
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi get --path 'openconfig:/interfaces/interface[name=mgmt0]/state'
```

Query with a common prefix and multiple paths:
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi get --prefix 'openconfig:/interfaces/interface[name=mgmt0]' \
           --path 'state/oper-status' \
           --path 'state/counters'
```

#### Recipe 3: Set Configuration Mutations
Apply atomic configuration modifications using `update`, `replace`, or `delete`.

**Update a single leaf value inline (paired flags with explicit `--update-type`):**
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi set --update-path 'openconfig:/interfaces/interface[name=mgmt0]/config/description' \
           --update-type string \
           --update-value 'Configured-via-gNMI'
```

**Alternative inline syntax (`PATH:::TYPE:::VALUE`):**
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi set --update 'openconfig:/interfaces/interface[name=mgmt0]/config/description:::string:::Configured-via-gNMI'
```

**Replace from a JSON payload file (paired flags):**
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi set --replace-path 'openconfig:/system/config' \
           --replace-type json_ietf \
           --replace-file system_config.json
```

**Delete a container or leaf:**
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi set --delete 'openconfig:/interfaces/interface[name=mgmt0]/config/description'
```

#### Recipe 4: Streaming Telemetry (STREAM Mode)

**Periodic Sampling (SAMPLE):**
Receive updates every 10 seconds (optionally with `--heartbeat-interval` and `--suppress-redundant`):
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi subscribe --mode stream --sub-mode sample --sample-interval 10 \
                 --heartbeat-interval 60 --suppress-redundant \
                 --path '/interfaces/interface[name=mgmt0]/state/counters'
```

**Event-Driven Telemetry (ON_CHANGE):**
Receive immediate notifications only when values mutate:
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi subscribe --mode stream --sub-mode on_change \
                 --path 'openconfig:/interfaces/interface[name=mgmt0]/state/oper-status'
```

#### Recipe 5: Snapshot (ONCE) and Interactive Polling (POLL)

**One-Time Snapshot:**
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi subscribe --mode once --path 'openconfig:/interfaces/interface[name=mgmt0]'
```

**Interactive On-Demand Polling (POLL Mode):**
Starts an interactive terminal menu allowing you to trigger on-demand telemetry polls:
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  gnmi subscribe --mode poll --path 'openconfig:/interfaces/interface[name=mgmt0]/state'
```

#### Recipe 6: Strict Offline YANG Validation
Validate paths and payload values against local YANG definitions using the built-in `libyang` engine before transmitting to the device (when `--validate-schema` is enabled, `--update-type` / `--replace-type` on paired flags may be omitted):
```bash
python client_main.py -t 172.20.20.2:57401 -u admin -p NokiaSrl1! -i \
  --yang-dir ./yang/srlinux \
  --validate-schema \
  gnmi set --update-path 'openconfig:/interfaces/interface[name=mgmt0]/config/description' \
           --update-value 'Valid-Description'
```

---

## 3. YAML Configuration Pipelines

Using YAML allows you to separate shared environment settings (`-g / --global-config`) from protocol pipelines (`gnmi -c`):

```bash
python client_main.py gnmi -c pipeline.yaml
# Or with global defaults:
python client_main.py -g global.yaml gnmi -c pipeline.yaml
```

### 3.1 Sequential Operational Pipeline

Execute a sequence of dependent operations (e.g., Query -> Mutate -> Verify -> Delete) over a single persistent session (YAML `set` mutations use `PATH:::TYPE:::VALUE` strings):

```yaml
protocol: "gnmi"
insecure: true

targets:
  172.20.20.2:57401:
    username: "admin"
    password: "NokiaSrl1!"
    operations:
      # Step 1: Query capabilities
      - capability: {}

      # Step 2: Read current hostname
      - get:
          path:
            - "openconfig:/system/state/hostname"

      # Step 3: Apply mutation using PATH:::TYPE:::VALUE
      - set:
          update:
            - "openconfig:/interfaces/interface[name=mgmt0]/config/description:::string:::Managed-via-YAML"

      # Step 4: Verify mutation
      - get:
          path:
            - "openconfig:/interfaces/interface[name=mgmt0]/config/description"
```

### 3.2 Multi-Target Streaming Subscriptions & Per-Target Output Routing

Stream metrics from multiple endpoints concurrently across named subscription profiles, optionally routing each target to specific named sinks from `outputs:` via `outputs:` or `output:` (omitting `outputs:`/`output:` on a target defaults to `stdout` in `json` format):

```yaml
protocol: "gnmi"
insecure: true

subscriptions:
  interface_counters:
    mode: "stream"
    encoding: "json_ietf"
    subscription:
      path:
        - 'openconfig:/interfaces/interface[name="mgmt0"]/state/counters'
      mode: "sample"
      sample_interval: 15

  interface_status:
    mode: "stream"
    encoding: "json_ietf"
    subscription:
      path:
        - 'openconfig:/interfaces/interface[name="mgmt0"]/state/oper-status'
      mode: "on_change"

targets:
  172.20.20.2:57401:
    username: "admin"
    password: "NokiaSrl1!"
    outputs: [file_sink, stdout_sink]
    subscriptions:
      - interface_counters
      - interface_status

  172.20.20.3:57401:
    username: "admin"
    password: "NokiaSrl1!"
    output: file_sink
    subscriptions:
      - interface_counters

outputs:
  file_sink:
    output-type: file
    path: "/tmp/gnmi_telemetry.json"
    format: json
  stdout_sink:
    output-type: stdout
    format: json
```

