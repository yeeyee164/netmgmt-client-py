// TypeScript contracts mirroring api/schemas/*.py and application/dto.py.

export type ProtocolLiteral = 'gnmi' | 'netconf';
export type DatastoreLiteral =
  | 'running'
  | 'candidate'
  | 'startup'
  | 'all'
  | 'operational'
  | 'intended';
export type FilterTypeLiteral = 'xpath' | 'subtree';
export type MutationOperationLiteral =
  | 'merge'
  | 'replace'
  | 'delete'
  | 'remove'
  | 'create';
export type DeliveryModeLiteral =
  | 'periodic'
  | 'event_driven'
  | 'snapshot'
  | 'on_demand'
  | 'server_determined';

export const PROTOCOL_OPERATION_MATRIX: Record<ProtocolLiteral, readonly string[]> = {
  gnmi: ['capabilities', 'capability', 'get', 'set', 'subscribe'],
  netconf: [
    'capabilities',
    'capability',
    'get',
    'get_config',
    'get_schema',
    'schema',
    'set',
    'edit_config',
    'edit',
    'subscribe',
    'lock',
    'unlock',
    'commit',
    'cancel_commit',
    'discard_changes',
    'validate',
  ],
};

// --- Common schemas (api/schemas/common.py) ---

export interface APIErrorResponseSchema {
  error_code: string;
  message: string;
  target?: string | null;
}

export interface HealthResponseSchema {
  status: string;
}

export interface ReadinessResponseSchema {
  status: string;
  ready: boolean;
  services: Record<string, boolean>;
}

// --- Devices schemas (api/schemas/devices.py) ---

export interface AdhocEndpointSchema {
  target: string;
  protocol: ProtocolLiteral;
  username?: string | null;
  password?: string | null;
  tls_ca?: string | null;
  tls_cert?: string | null;
  tls_key?: string | null;
  skip_verify?: boolean;
  insecure?: boolean;
  tls_server_name?: string | null;
  tls_version?: string | null;
  ssh_key?: string | null;
  gnmi_use_tunnel?: boolean;
  gnmi_target_name?: string | null;
}

export interface DeviceRegisterRequestSchema {
  device_id: string;
  endpoint: AdhocEndpointSchema;
}

export interface DeviceProfileResponseSchema {
  device_id: string;
  target: string;
  protocol: string;
  username: string | null;
  has_password: boolean;
  has_tls_ca: boolean;
  has_tls_cert: boolean;
  has_tls_key: boolean;
  has_ssh_key: boolean;
  skip_verify: boolean;
  insecure: boolean;
  tls_server_name: string | null;
  tls_version: string | null;
  gnmi_use_tunnel: boolean;
  gnmi_target_name: string | null;
}

export interface DeviceImportRequestSchema {
  content?: string | null;
  filename?: string;
  server_file_path?: string | null;
  replace_existing?: boolean;
}

export interface DeviceImportResponseSchema {
  imported_count: number;
  devices: DeviceProfileResponseSchema[];
  skipped: string[];
}

// --- Stats schemas (api/schemas/stats.py) ---

export interface LatencySummarySchema {
  count: number;
  min_ms: number;
  avg_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
}

export interface ExecutionStepStatsSchema {
  step_index: number;
  op_type: string;
  success: boolean;
  aborted: boolean;
  duration_ms: number;
  wire_rpc_ms: number | null;
  request_bytes: number;
  response_bytes: number;
  path_count: number;
  error_category: string | null;
  error_code: string | null;
}

export interface ExecutionStatsSchema {
  protocol: string;
  target: string;
  request_id: string | null;
  total_duration_ms: number;
  connect_duration_ms: number;
  connection_reused: boolean;
  validation_duration_ms: number;
  validation_passed: boolean | null;
  operations_total: number;
  operations_succeeded: number;
  operations_failed: number;
  operations_aborted: number;
  request_payload_bytes: number;
  response_payload_bytes: number;
  rollbacks: Record<string, number>;
  steps: ExecutionStepStatsSchema[];
}

export interface SubscriptionStatsResponseSchema {
  subscription_id: string;
  protocol: string;
  delivery_mode: string;
  target: string;
  owner_id: string | null;
  active: boolean;
  uptime_seconds: number;
  events_by_kind: Record<string, number>;
  events_total: number;
  event_rate_eps: number;
  time_to_first_event_ms: number | null;
  time_to_sync_ms: number | null;
  queue_depth_current: number;
  queue_depth_peak: number;
  events_dropped: Record<string, number>;
  poll_triggers_total: number;
  disconnect_reason: string | null;
}

export interface OperationStatsSummarySchema {
  total: number;
  succeeded: number;
  failed: number;
  aborted: number;
  by_protocol: Record<string, number>;
  by_target: Record<string, number>;
  by_op_type: Record<string, number>;
  errors_by_category: Record<string, number>;
  netconf_rollbacks: Record<string, number>;
  request_bytes_total: number;
  response_bytes_total: number;
  execution_latency: LatencySummarySchema;
  connect_latency: LatencySummarySchema;
  wire_rpc_latency: LatencySummarySchema;
  overflow_operations: number;
  evicted_targets_total: number;
  target_cardinality_limit: number;
}

export interface SessionStatsSummarySchema {
  active: number;
  active_by_protocol: Record<string, number>;
  created_total: number;
  closed_by_reason: Record<string, number>;
  operations_per_session_avg: number;
  datastore_locks_active: number;
  datastore_lock_hold_ms: LatencySummarySchema;
  idle_evictions_total: number;
  orphaned_lock_reclaims_total: number;
  reconnects_total: number;
}

export interface SchemaStatsSummarySchema {
  validations_passed: number;
  validations_failed: number;
  validation_latency: LatencySummarySchema;
  cache_hits: Record<string, number>;
  cache_misses: Record<string, number>;
  cache_hit_ratio: number;
  profiles_loaded: number;
  compile_latency: LatencySummarySchema;
}

export interface RuntimeHealthStatsSchema {
  process_uptime_seconds: number;
  worker_threads_active: Record<string, number>;
  worker_semaphore_wait: LatencySummarySchema;
  websocket_clients_active: Record<string, number>;
}

export interface StatsSnapshotResponseSchema {
  generated_at_epoch: number;
  reset_generation: number;
  scope: string;
  operations: OperationStatsSummarySchema;
  subscriptions_active: number;
  subscriptions: SubscriptionStatsResponseSchema[];
  sessions: SessionStatsSummarySchema;
  schemas: SchemaStatsSummarySchema;
  runtime: RuntimeHealthStatsSchema;
}

export interface StatsResetResponseSchema {
  status: string;
  reset_at_epoch: number;
}

// --- Operations schemas (api/schemas/operations.py) ---

export interface MutationChangeSchema {
  path: string;
  value?: unknown;
  operation?: MutationOperationLiteral;
  value_type?: string | null;
}

export interface TelemetryPolicySchema {
  mode?: DeliveryModeLiteral;
  sample_interval_sec?: number;
  heartbeat_interval_sec?: number | null;
  suppress_redundant?: boolean;
}

export interface OperationStepSchema {
  op_type: string;
  op_id?: string | null;
  paths?: string[];
  filter_expression?: string | null;
  filter_type?: FilterTypeLiteral | null;
  prefix?: string | null;
  datastore?: DatastoreLiteral;
  changes?: MutationChangeSchema[];
  xml_payload?: string | null;
  telemetry?: TelemetryPolicySchema | null;
  options?: Record<string, unknown>;
}

export interface ExecutionRequestSchema {
  device_id?: string | null;
  adhoc_endpoint?: AdhocEndpointSchema | null;
  protocol?: ProtocolLiteral | null;
  operations: OperationStepSchema[];
  schema_profile_id?: string | null;
  schema_dirs?: string[];
  schema_cache_dir?: string | null;
  schema_validate?: boolean;
  schema_auto_discovery?: boolean;
  schema_auto_fetch?: boolean;
  validate_only?: boolean;
  timeout_seconds?: number;
  times?: number;
  continue_on_error?: boolean;
}

export interface StepResultSchema {
  op_type: string;
  op_id: string | null;
  success: boolean;
  data: unknown;
  error: string | null;
  error_code: string | null;
}

export interface ExecutionResultSchema {
  target: string;
  protocol: string;
  success: boolean;
  results: StepResultSchema[];
  error_summary: string | null;
  error_code: string | null;
  execution_time_ms: number;
  stats: ExecutionStatsSchema | null;
}

// --- Sessions schemas (api/schemas/sessions.py) ---

export interface SessionCreateRequestSchema {
  protocol?: ProtocolLiteral | null;
  ttl_seconds?: number | null;
}

export interface SessionExecutionRequestSchema {
  operations: OperationStepSchema[];
  protocol?: ProtocolLiteral | null;
  schema_profile_id?: string | null;
  schema_dirs?: string[];
  schema_cache_dir?: string | null;
  schema_validate?: boolean;
  schema_auto_discovery?: boolean;
  schema_auto_fetch?: boolean;
  validate_only?: boolean;
  timeout_seconds?: number;
  times?: number;
  continue_on_error?: boolean;
}

export interface SessionInfoResponseSchema {
  session_id: string;
  device_id: string | null;
  target: string;
  protocol: string;
  owner_id: string;
  state: string;
  created_at: number;
  last_activity: number;
  expires_at: number;
  in_use: boolean;
  locked_datastores: string[];
  has_uncommitted_changes: boolean;
}

// --- Subscriptions schemas (api/schemas/subscriptions.py) ---

export interface SubscriptionCreateRequestSchema extends ExecutionRequestSchema {
  queue_size?: number;
}

export interface SubscriptionCreateResponseSchema {
  subscription_id: string;
  target: string;
  protocol: string;
  subscription_name: string;
  state: string;
  owner_id: string | null;
}

export interface SubscriptionInfoResponseSchema {
  subscription_id: string;
  session_id: string | null;
  target: string;
  protocol: string;
  subscription_name: string;
  owner_id: string | null;
  created_at: number;
  stopped_at: number | null;
  is_alive: boolean;
  state: string;
  error: string | null;
  is_poll_mode: boolean;
  dropped_count: number;
}

export interface SubscriptionCommandResponseSchema {
  subscription_id: string;
  command: string;
  status: string;
}

export interface StreamEventSchema {
  session_id: string;
  target: string;
  protocol: string;
  subscription_name: string;
  data: unknown;
  timestamp: number;
  is_sync_marker: boolean;
  error: string | null;
  sequence: number | null;
}

// --- Schemas catalog & validation (api/schemas/schemas.py + D1 endpoints) ---

export interface SchemaModuleSchema {
  module_id: number | null;
  name: string;
  revision: string | null;
  namespace: string | null;
  kind: string | null;
  sha256: string | null;
  source: string | null;
  source_uri: string | null;
  created_at: string | null;
}

export interface SchemaStatisticsResponseSchema {
  statistics: Record<string, unknown>;
}

export type SchemaValidateRequestSchema = ExecutionRequestSchema;

export interface SchemaValidateResponseSchema {
  valid: boolean;
  errors: string[];
}

export interface SchemaProfileSummarySchema {
  profile_id: string;
  display_name?: string | null;
  source_kind?: string | null;
  content_id: string | null;
  module_count: number;
  declared_module_count?: number;
  device_keys?: string[];
  created_at: string | null;
  updated_at: string | null;
}

export interface DeviceSchemaSummarySchema {
  device_id: string;
  target: string;
  protocol: string;
  active_profile_id: string | null;
  supported_models_count: number;
  cached_models_count: number;
}

export interface NetconfSupportedModelSchema {
  name: string;
  revision: string | null;
  namespace: string | null;
  features: string[];
  cached: boolean;
  cached_revision: string | null;
  source: string | null;
  last_seen: string | null;
}

export interface NetconfDiscoverModelsResponseSchema {
  device_id: string;
  target: string;
  profile_id: string;
  capabilities_count: number;
  total_models: number;
  cached_count: number;
  models: NetconfSupportedModelSchema[];
}

export interface NetconfModelSelectionSchema {
  name: string;
  revision?: string | null;
}

export interface NetconfFetchModelsRequestSchema {
  models: NetconfModelSelectionSchema[];
  target_profile_dir?: string | null;
}

export interface NetconfFetchItemResultSchema {
  name: string;
  revision: string | null;
  success: boolean;
  error: string | null;
}

export interface NetconfFetchModelsResponseSchema {
  device_id: string;
  target: string;
  profile_id: string;
  fetched_count: number;
  failed_count: number;
  results: NetconfFetchItemResultSchema[];
}

export interface SchemaTreeNodeSchema {
  id: string;
  name: string;
  module: string;
  kind: string;
  path: string;
  config: boolean;
  type: string | null;
  constraint: string | null;
  description: string | null;
  keys: string[];
  children: SchemaTreeNodeSchema[];
}

export interface SchemaTreeResponseSchema {
  profile_id: string;
  module_count: number;
  nodes: SchemaTreeNodeSchema[];
}
