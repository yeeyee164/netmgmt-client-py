# -*- coding: utf-8 -*-
"""
Pydantic v2 HTTP schemas for YANG schema catalog and pre-flight validation endpoints.
"""

from typing import Any
from pydantic import BaseModel, Field

from api.schemas.common import StrictRequestModel
from api.schemas.operations import ExecutionRequestSchema


class SchemaModuleSchema(BaseModel):
    """Public YANG module metadata (host filesystem paths omitted)."""

    module_id: int | None = None
    name: str
    revision: str | None = None
    namespace: str | None = None
    kind: str | None = None
    sha256: str | None = None
    source: str | None = None
    source_uri: str | None = None
    created_at: str | None = None


class SchemaStatisticsResponseSchema(BaseModel):
    """Summary metrics from the schema database cache."""

    statistics: dict[str, Any]


class SchemaValidateRequestSchema(ExecutionRequestSchema):
    """Request payload for offline pre-flight YANG schema validation."""


class SchemaValidateResponseSchema(BaseModel):
    """Pre-flight YANG schema validation outcome."""

    valid: bool
    errors: list[str] = Field(default_factory=list)


class SchemaProfileSummarySchema(BaseModel):
    """Summary metadata for a cached, directory, device-view, or active YANG schema profile."""

    profile_id: str
    display_name: str | None = None
    source_kind: str | None = None
    content_id: str | None = None
    module_count: int = 0
    declared_module_count: int = 0
    device_keys: list[str] = Field(default_factory=list)
    created_at: str | None = None
    updated_at: str | None = None


class DeviceSchemaSummarySchema(BaseModel):
    """Resolved YANG profile/view summary for a registered device."""

    device_id: str
    target: str
    protocol: str
    active_profile_id: str | None = None
    supported_models_count: int = 0
    cached_models_count: int = 0


class NetconfSupportedModelSchema(BaseModel):
    """YANG model advertised in a NETCONF target's `<hello>` joined against local cache."""

    name: str
    revision: str | None = None
    namespace: str | None = None
    features: list[str] = Field(default_factory=list)
    cached: bool = False
    cached_revision: str | None = None
    source: str | None = None
    last_seen: str | None = None


class NetconfDiscoverModelsResponseSchema(BaseModel):
    """Discovered NETCONF `<hello>` model catalog for a target device."""

    device_id: str
    target: str
    profile_id: str
    capabilities_count: int = 0
    total_models: int = 0
    cached_count: int = 0
    models: list[NetconfSupportedModelSchema] = Field(default_factory=list)


class NetconfModelSelectionSchema(StrictRequestModel):
    """Single selected YANG model identifier + optional revision for `<get-schema>`."""

    name: str = Field(min_length=1, max_length=255)
    revision: str | None = Field(default=None, max_length=64)


class NetconfFetchModelsRequestSchema(StrictRequestModel):
    """Batch request to download selected YANG models via NETCONF `<get-schema>`."""

    models: list[NetconfModelSelectionSchema] = Field(min_length=1, max_length=500)
    target_profile_dir: str | None = Field(default=None, max_length=128)


class NetconfFetchItemResultSchema(BaseModel):
    """Per-model outcome from a batch NETCONF `<get-schema>` fetch."""

    name: str
    revision: str | None = None
    success: bool
    error: str | None = None


class NetconfFetchModelsResponseSchema(BaseModel):
    """Summary response from a batch NETCONF `<get-schema>` download."""

    device_id: str
    target: str
    profile_id: str
    fetched_count: int = 0
    failed_count: int = 0
    results: list[NetconfFetchItemResultSchema] = Field(default_factory=list)


class SchemaTreeNodeSchema(BaseModel):
    """Recursive compiled YANG schema node metadata for tree exploration."""

    id: str
    name: str
    module: str
    kind: str
    path: str
    config: bool = True
    type: str | None = None
    constraint: str | None = None
    description: str | None = None
    keys: list[str] = Field(default_factory=list)
    children: list["SchemaTreeNodeSchema"] = Field(default_factory=list)


SchemaTreeNodeSchema.model_rebuild()


class SchemaTreeResponseSchema(BaseModel):
    """Compiled YANG module tree response for a schema profile."""

    profile_id: str
    module_count: int = 0
    nodes: list[SchemaTreeNodeSchema] = Field(default_factory=list)
