# -*- coding: utf-8 -*-
"""
Pydantic v2 HTTP schemas for YANG schema catalog and pre-flight validation endpoints.
"""

from typing import Any
from pydantic import BaseModel, Field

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
    """Summary metadata for a cached or active YANG schema profile."""

    profile_id: str
    content_id: str | None = None
    module_count: int = 0
    created_at: str | None = None
    updated_at: str | None = None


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
