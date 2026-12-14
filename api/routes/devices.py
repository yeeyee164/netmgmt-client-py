# -*- coding: utf-8 -*-
"""
FastAPI routes for device inventory and profile management.
"""

from fastapi import APIRouter, Depends, Response, status

from application.devices import (
    DeviceRegistryService,
    load_endpoints_from_env_file,
    parse_endpoints_from_content,
)
from application.exceptions import DeviceNotFoundError, InvalidRequestError
from api.adapters import (
    enforce_endpoint_dto_security_policy,
    enforce_endpoint_security_policy,
    to_adhoc_endpoint_dto,
    to_device_profile_response,
)
from api.deps import (
    APISettings,
    Principal,
    get_api_settings,
    get_current_principal,
    get_device_registry,
)
from api.schemas.devices import (
    DeviceImportRequestSchema,
    DeviceImportResponseSchema,
    DeviceProfileResponseSchema,
    DeviceRegisterRequestSchema,
)

router = APIRouter(prefix="/api/v1/devices", tags=["Devices"])


@router.get("", response_model=list[DeviceProfileResponseSchema])
async def list_devices(
    principal: Principal = Depends(get_current_principal),
    registry: DeviceRegistryService = Depends(get_device_registry),
) -> list[DeviceProfileResponseSchema]:
    """Lists all registered device profiles with sensitive credentials redacted."""
    _ = principal
    profiles: list[DeviceProfileResponseSchema] = []
    for device_id in registry.list_devices():
        ep = registry.get_device(device_id)
        profiles.append(to_device_profile_response(device_id, ep))
    return profiles


@router.post(
    "",
    response_model=DeviceProfileResponseSchema,
    status_code=status.HTTP_201_CREATED,
)
async def register_device(
    payload: DeviceRegisterRequestSchema,
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    registry: DeviceRegistryService = Depends(get_device_registry),
) -> DeviceProfileResponseSchema:
    """Registers or updates a device profile in `DeviceRegistryService`."""
    _ = principal
    enforce_endpoint_security_policy(
        payload.endpoint, settings, allow_adhoc_check=False
    )
    endpoint_dto = to_adhoc_endpoint_dto(payload.endpoint)
    registry.register_device(payload.device_id, endpoint_dto)
    return to_device_profile_response(payload.device_id, endpoint_dto)


@router.post("/import", response_model=DeviceImportResponseSchema)
async def import_devices(
    payload: DeviceImportRequestSchema,
    principal: Principal = Depends(get_current_principal),
    settings: APISettings = Depends(get_api_settings),
    registry: DeviceRegistryService = Depends(get_device_registry),
) -> DeviceImportResponseSchema:
    """Imports multiple device profiles from uploaded JSON/YAML or an allowed server path."""
    _ = principal
    if payload.server_file_path and payload.server_file_path.strip():
        if not settings.allow_client_filesystem_paths:
            raise InvalidRequestError(
                "Loading device configs from server paths is disabled (NETMGMT_ALLOW_CLIENT_PATHS=false). "
                "Upload the config file directly instead.",
                error_code="FORBIDDEN_FILESYSTEM_PATH",
            )
        parsed = load_endpoints_from_env_file(payload.server_file_path.strip())
    else:
        parsed = parse_endpoints_from_content(
            payload.content or "",
            filename=payload.filename,
        )

    for ep in parsed.values():
        enforce_endpoint_dto_security_policy(ep, settings)

    imported: list[DeviceProfileResponseSchema] = []
    skipped: list[str] = []
    for dev_id, ep in parsed.items():
        if not payload.replace_existing and registry.has_device(dev_id):
            skipped.append(dev_id)
            continue
        registry.register_device(dev_id, ep)
        imported.append(to_device_profile_response(dev_id, ep))

    return DeviceImportResponseSchema(
        imported_count=len(imported),
        devices=imported,
        skipped=skipped,
    )


@router.get("/{device_id}", response_model=DeviceProfileResponseSchema)
async def get_device(
    device_id: str,
    principal: Principal = Depends(get_current_principal),
    registry: DeviceRegistryService = Depends(get_device_registry),
) -> DeviceProfileResponseSchema:
    """Retrieves a single redacted device profile by identifier."""
    _ = principal
    endpoint = registry.get_device(device_id)
    return to_device_profile_response(device_id, endpoint)


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_device(
    device_id: str,
    principal: Principal = Depends(get_current_principal),
    registry: DeviceRegistryService = Depends(get_device_registry),
) -> Response:
    """Unregisters a device profile by identifier."""
    _ = principal
    if not registry.unregister_device(device_id):
        raise DeviceNotFoundError(
            f"Device '{device_id}' is not registered in the device catalog."
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
