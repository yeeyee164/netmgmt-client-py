# -*- coding: utf-8 -*-
"""
FastAPI routes for YANG schema catalog queries and offline pre-flight validation.
"""

from functools import partial
from typing import Optional

import anyio
from fastapi import APIRouter, Depends, Query

from application.schemas import SchemaCatalogService
from api.adapters import (
    to_device_schema_summary_schema,
    to_execution_request_dto,
    to_netconf_discover_models_response_schema,
    to_netconf_fetch_models_response_schema,
    to_schema_module_schema,
    to_schema_profile_summary_schema,
    to_schema_tree_response_schema,
)
from api.deps import (
    APISettings,
    Principal,
    call_with_optional_kwargs,
    get_api_settings,
    get_current_principal,
    get_rpc_limiter,
    get_schema_service,
)
from api.schemas.schemas import (
    DeviceSchemaSummarySchema,
    NetconfDiscoverModelsResponseSchema,
    NetconfFetchModelsRequestSchema,
    NetconfFetchModelsResponseSchema,
    SchemaModuleSchema,
    SchemaProfileSummarySchema,
    SchemaStatisticsResponseSchema,
    SchemaTreeResponseSchema,
    SchemaValidateRequestSchema,
    SchemaValidateResponseSchema,
)

router = APIRouter(prefix="/api/v1/schemas", tags=["Schemas"])


@router.get("/modules", response_model=list[SchemaModuleSchema])
async def list_cached_modules(
    principal: Principal = Depends(get_current_principal),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> list[SchemaModuleSchema]:
    """Lists metadata for cached YANG modules in SQLite storage."""
    _ = principal
    modules = await anyio.to_thread.run_sync(
        schema_service.list_cached_modules,
        limiter=limiter,
    )
    return [to_schema_module_schema(m) for m in modules]


@router.get("/statistics", response_model=SchemaStatisticsResponseSchema)
async def get_schema_statistics(
    principal: Principal = Depends(get_current_principal),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> SchemaStatisticsResponseSchema:
    """Returns SQLite schema database cache metrics and table counts."""
    _ = principal
    stats = await anyio.to_thread.run_sync(
        schema_service.get_database_statistics,
        limiter=limiter,
    )
    return SchemaStatisticsResponseSchema(statistics=stats)


@router.get("/profiles", response_model=list[SchemaProfileSummarySchema])
async def list_schema_profiles(
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> list[SchemaProfileSummarySchema]:
    """Lists cached and active YANG schema profiles."""
    _ = principal
    extra_dirs = settings.allowed_schema_dirs or None
    profiles = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.list_profiles,
            optional_kwargs={"extra_profile_dirs": extra_dirs},
        ),
        limiter=limiter,
    )
    return [to_schema_profile_summary_schema(p) for p in profiles]


@router.get(
    "/profiles/{profile_id}/modules",
    response_model=list[SchemaModuleSchema],
)
async def get_profile_modules(
    profile_id: str,
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> list[SchemaModuleSchema]:
    """Lists YANG module metadata associated with a specific schema profile."""
    _ = principal
    extra_dirs = settings.allowed_schema_dirs or None
    modules = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.get_profile_modules,
            profile_id,
            optional_kwargs={"extra_profile_dirs": extra_dirs},
        ),
        limiter=limiter,
    )
    return [to_schema_module_schema(m) for m in modules]


@router.get(
    "/profiles/{profile_id}/tree",
    response_model=SchemaTreeResponseSchema,
)
async def get_profile_tree(
    profile_id: str,
    module: Optional[str] = Query(default=None, min_length=1, max_length=256),
    max_depth: int = Query(default=8, ge=1, le=20),
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> SchemaTreeResponseSchema:
    """Returns compiled YANG schema tree metadata for an active or cached profile."""
    _ = principal
    extra_dirs = settings.allowed_schema_dirs or None
    tree = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.get_profile_tree,
            profile_id,
            module_name=module,
            max_depth=max_depth,
            optional_kwargs={"extra_profile_dirs": extra_dirs},
        ),
        limiter=limiter,
    )
    return to_schema_tree_response_schema(tree)


@router.get("/devices/{device_id}/profile", response_model=DeviceSchemaSummarySchema)
async def get_device_schema_summary(
    device_id: str,
    principal: Principal = Depends(get_current_principal),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> DeviceSchemaSummarySchema:
    """Returns the resolved active YANG schema profile/view summary for a device."""
    _ = principal
    summary = await anyio.to_thread.run_sync(
        partial(schema_service.get_device_schema_summary, device_id),
        limiter=limiter,
    )
    return to_device_schema_summary_schema(summary)


@router.get(
    "/netconf/{device_id}/models",
    response_model=NetconfDiscoverModelsResponseSchema,
)
async def discover_netconf_models(
    device_id: str,
    refresh: bool = Query(default=True),
    principal: Principal = Depends(get_current_principal),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> NetconfDiscoverModelsResponseSchema:
    """Queries a NETCONF target's `<hello>` capabilities and joins against local YANG cache."""
    discovered = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.discover_netconf_models,
            device_id,
            refresh=refresh,
            optional_kwargs={"owner_id": principal.owner_id},
        ),
        limiter=limiter,
    )
    return to_netconf_discover_models_response_schema(discovered)


@router.post(
    "/netconf/{device_id}/fetch",
    response_model=NetconfFetchModelsResponseSchema,
)
async def fetch_netconf_models(
    device_id: str,
    payload: NetconfFetchModelsRequestSchema,
    principal: Principal = Depends(get_current_principal),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> NetconfFetchModelsResponseSchema:
    """Downloads selected YANG models via NETCONF `<get-schema>` into the shared cache."""
    model_dicts = [m.model_dump() for m in payload.models]
    result = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.fetch_netconf_models,
            device_id,
            model_dicts,
            target_profile_dir=payload.target_profile_dir,
            optional_kwargs={"owner_id": principal.owner_id},
        ),
        limiter=limiter,
    )
    return to_netconf_fetch_models_response_schema(result)


@router.post("/validate", response_model=SchemaValidateResponseSchema)
async def validate_request_schema(
    payload: SchemaValidateRequestSchema,
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    schema_service: SchemaCatalogService = Depends(get_schema_service),
    limiter: anyio.CapacityLimiter = Depends(get_rpc_limiter),
) -> SchemaValidateResponseSchema:
    """Performs offline pre-flight YANG path and payload validation without device I/O."""
    _ = principal
    request_dto = to_execution_request_dto(payload, settings=settings)
    errors = await anyio.to_thread.run_sync(
        partial(
            call_with_optional_kwargs,
            schema_service.validate_request_schema,
            request_dto,
            optional_kwargs={"owner_id": principal.owner_id},
        ),
        limiter=limiter,
    )
    return SchemaValidateResponseSchema(valid=len(errors) == 0, errors=errors)
