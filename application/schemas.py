# -*- coding: utf-8 -*-
"""
Schema Catalog Service.
Provides offline YANG schema validation, metadata queries, and SQLite cache introspection.
"""

from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Sequence
import urllib.parse

from core.schema_manager import SchemaManager
from core.schema_db import SchemaDB
from application.dto import ExecutionRequestDTO, OperationStepDTO
from application.exceptions import ApplicationError, InvalidRequestError
from application.stats import ExecutionStatsScope, StatsCollector
from modules.stats_hooks import NOOP_STATS_RECORDER, StatsRecorder


class SchemaCatalogService:
    """
    Application-level facade bridging to the core YANG schema engine and SQLite database.

    Provides offline pre-flight schema validation, metadata queries, and SQLite cache
    introspection without coupling presentation adapters to low-level libyang contexts
    or database connection details.
    """

    def __init__(
        self,
        schema_manager: Optional[SchemaManager] = None,
        schema_db: Optional[SchemaDB] = None,
        stats_recorder: Optional[StatsRecorder] = None,
        device_registry: Any = None,
        operation_service: Any = None,
    ):
        """
        Initializes the schema catalog service with optional schema manager and database instances.

        Args:
            schema_manager: Optional custom SchemaManager instance (default: newly instantiated).
            schema_db: Optional custom SchemaDB instance (default: newly instantiated).
            stats_recorder: Optional StatsRecorder for schema cache and validation metrics.
        """
        self._schema_manager = schema_manager or SchemaManager()
        self._schema_db = schema_db or self._schema_manager.db
        self._device_registry = device_registry
        self._operation_service = operation_service
        self._stats_recorder: StatsRecorder = stats_recorder or NOOP_STATS_RECORDER
        if stats_recorder is not None and hasattr(self._schema_manager, "set_stats_recorder"):
            self._schema_manager.set_stats_recorder(self._stats_recorder)
        if hasattr(self._stats_recorder, "register_gauge_provider"):
            self._stats_recorder.register_gauge_provider(
                "schema_profiles_loaded",
                self._loaded_profiles_count,
            )

    def attach_runtime_services(
        self,
        *,
        device_registry: Any = None,
        operation_service: Any = None,
    ) -> None:
        """Wires device registry and operation execution services for live NETCONF discovery."""
        if device_registry is not None:
            self._device_registry = device_registry
        if operation_service is not None:
            self._operation_service = operation_service

    def _loaded_profiles_count(self) -> int:
        registry = getattr(self._schema_manager, "registry", None)
        if registry is not None and hasattr(registry, "profile_count"):
            return int(registry.profile_count())
        return 0

    def validate_request_schema(
        self,
        request: ExecutionRequestDTO,
        *,
        stats_recorder: Optional[StatsRecorder] = None,
        owner_id: Optional[str] = None,
    ) -> List[str]:
        """
        Validates operations in an ExecutionRequestDTO against compiled YANG schema nodes.

        Checks selector paths and mutation payloads against compiled YANG schema nodes
        within the specified profile context.

        Args:
            request: `ExecutionRequestDTO` containing operation steps, schema directories,
                and optional schema profile identifier.
            stats_recorder: Optional per-call StatsRecorder (e.g. ExecutionStatsScope).
            owner_id: Optional authenticated caller identifier for tenant-scoped metrics.

        Returns:
            List of string validation error diagnostics (empty list if all steps are valid).
        """
        profile_id = request.schema_profile_id or "default"
        search_dirs = [Path(p) for p in request.schema_dirs]
        proto_str = request.protocol or (
            request.adhoc_endpoint.protocol if request.adhoc_endpoint else "unknown"
        )
        if stats_recorder is not None:
            rec = stats_recorder
        elif owner_id is not None and isinstance(self._stats_recorder, StatsCollector):
            rec = ExecutionStatsScope(
                parent=self._stats_recorder,
                protocol=proto_str,
                target="schema-validate",
                owner_id=owner_id,
            )
        else:
            rec = self._stats_recorder

        errors: List[str] = []
        try:
            # Ensure context exists
            self._schema_manager.get_or_create_context(profile=profile_id, search_dirs=search_dirs)
        except Exception as e:
            return [f"Failed to initialize schema context for profile '{profile_id}': {e}"]

        for step_idx, step in enumerate(request.operations):
            # Validate simple paths
            for p in step.paths:
                try:
                    self._schema_manager.validate_path(
                        path=p,
                        profile_id=profile_id,
                        stats_recorder=rec,
                    )
                except Exception as e:
                    errors.append(f"Step {step_idx} ({step.op_type}) invalid path '{p}': {e}")

            # Validate mutation changes
            for change in step.changes:
                try:
                    self._schema_manager.validate_path(
                        path=change.path,
                        profile_id=profile_id,
                        stats_recorder=rec,
                    )
                    if change.value is not None:
                        self._schema_manager.validate_payload(
                            path=change.path,
                            value=change.value,
                            profile_id=profile_id,
                            stats_recorder=rec,
                        )
                except Exception as e:
                    errors.append(f"Step {step_idx} ({step.op_type}) mutation error on '{change.path}': {e}")

        return errors

    def list_cached_modules(self) -> List[Dict[str, Any]]:
        """
        Returns metadata for all YANG modules stored in the local SQLite schema cache.

        Returns:
            List of dictionaries containing module names, revisions, namespaces,
            and file storage paths.
        """
        return self._schema_db.list_modules()

    def get_database_statistics(self) -> Dict[str, Any]:
        """
        Returns SQLite schema database cache metrics and table counts.

        Returns:
            Dictionary containing metrics such as total modules, profiles, and device bindings.
        """
        return self._schema_db.get_database_statistics()

    def get_profile_modules(
        self,
        profile_id: str,
        *,
        extra_profile_dirs: Sequence[Any] = (),
    ) -> List[Dict[str, Any]]:
        """
        Returns the list of modules associated with a specific schema profile.
        """
        if hasattr(self._schema_manager, "get_profile_modules"):
            return self._schema_manager.get_profile_modules(
                profile_id,
                extra_profile_dirs=extra_profile_dirs,
            )
        return self._schema_db.get_profile_modules(profile_id)

    def list_profiles(
        self,
        *,
        extra_profile_dirs: Sequence[Any] = (),
    ) -> List[Dict[str, Any]]:
        """
        Returns unified schema profiles across cached models, directory profiles,
        device capability views, reconciled SQLite profiles, and active contexts.
        """
        if hasattr(self._schema_manager, "list_profiles"):
            return self._schema_manager.list_profiles(extra_profile_dirs=extra_profile_dirs)
        db_profiles = self._schema_db.list_profiles()
        seen = {p["profile_id"] for p in db_profiles}
        merged = list(db_profiles)
        if hasattr(self._schema_manager, "list_loaded_profiles"):
            for mem_prof in self._schema_manager.list_loaded_profiles():
                if mem_prof["profile_id"] not in seen:
                    merged.append(mem_prof)
                    seen.add(mem_prof["profile_id"])
        return merged

    def get_profile_tree(
        self,
        profile_id: str,
        *,
        module_name: Optional[str] = None,
        max_depth: int = 8,
        extra_profile_dirs: Sequence[Any] = (),
    ) -> Dict[str, Any]:
        """
        Returns a compiled YANG node tree for `profile_id` or raises a 404 ApplicationError.
        """
        tree = self._schema_manager.get_profile_tree(
            profile_id=profile_id,
            module_name=module_name,
            max_depth=max_depth,
            extra_profile_dirs=extra_profile_dirs,
        )
        if tree is None:
            raise ApplicationError(
                f"Schema profile '{profile_id}' was not found in cache or active contexts.",
                error_code="SCHEMA_PROFILE_NOT_FOUND",
            )
        return tree

    @staticmethod
    def parse_netconf_capabilities(capabilities: Sequence[Any]) -> List[Dict[str, Any]]:
        """
        Parses YANG module names, revisions, namespaces, and features from NETCONF `<hello>`
        capability URIs (RFC 6241 / RFC 6022).
        """
        by_key: Dict[tuple[str, str], Dict[str, Any]] = {}
        for cap in capabilities or ():
            cap_str = str(cap or "").strip()
            if not cap_str:
                continue
            try:
                parsed = urllib.parse.urlsplit(cap_str)
                if not parsed.query:
                    continue
                qs = urllib.parse.parse_qs(parsed.query)
            except Exception:
                continue

            mod_name = (qs.get("module") or [None])[0]
            if not mod_name:
                continue
            mod_name = mod_name.strip()
            if not mod_name:
                continue

            rev_raw = (qs.get("revision") or [None])[0]
            rev = rev_raw.strip() if isinstance(rev_raw, str) and rev_raw.strip() else None
            features = [
                f.strip()
                for item in qs.get("features", ())
                for f in item.split(",")
                if f.strip()
            ]
            namespace = (
                f"{parsed.scheme}://{parsed.netloc}{parsed.path}"
                if parsed.scheme
                else (parsed.path or None)
            )
            key = (mod_name, rev or "")
            existing = by_key.get(key)
            if existing is None:
                by_key[key] = {
                    "name": mod_name,
                    "revision": rev,
                    "namespace": namespace,
                    "features": sorted(set(features)),
                }
            else:
                merged_feats = set(existing["features"]) | set(features)
                existing["features"] = sorted(merged_feats)
                if not existing["namespace"] and namespace:
                    existing["namespace"] = namespace

        return sorted(by_key.values(), key=lambda m: (m["name"], m["revision"] or ""))

    @staticmethod
    def _extract_yang_text(data: Any) -> Optional[str]:
        if data is None:
            return None
        if isinstance(data, dict):
            for k in ("yang", "schema", "data", "content", "raw"):
                val = data.get(k)
                if isinstance(val, str) and val.strip():
                    data = val
                    break
            else:
                return None
        if isinstance(data, str):
            stripped = data.strip()
            if not stripped:
                return None
            if "<data" in stripped:
                try:
                    from xml.etree import ElementTree as ET

                    root = ET.fromstring(stripped)
                    for elem in root.iter():
                        if elem.tag.endswith("data") and elem.text and elem.text.strip():
                            return elem.text
                except Exception:
                    pass
            return data
        return str(data)

    def _require_netconf_device(self, device_id: str) -> Any:
        if self._device_registry is None:
            raise ApplicationError(
                "DeviceRegistryService is not wired into SchemaCatalogService.",
                error_code="SERVICE_NOT_READY",
            )
        ep = self._device_registry.get_device(device_id)
        if str(ep.protocol).lower() != "netconf":
            raise InvalidRequestError(
                f"Device '{device_id}' uses protocol '{ep.protocol}'; NETCONF is required for YANG capability/<get-schema> discovery."
            )
        return ep

    def get_device_schema_summary(self, device_id: str) -> Dict[str, Any]:
        """Returns the resolved active YANG profile/view metadata for a registered device."""
        if self._device_registry is None:
            raise ApplicationError(
                "DeviceRegistryService is not wired into SchemaCatalogService.",
                error_code="SERVICE_NOT_READY",
            )
        ep = self._device_registry.get_device(device_id)
        supported = self._schema_db.get_device_supported_models(ep.target)
        cached_supported_count = sum(1 for m in supported if m.get("cached"))
        bound_profile = self._schema_db.get_device_profile_id(ep.target)

        active_profile_id: Optional[str] = None
        if supported:
            active_profile_id = f"{SchemaManager.DEVICE_VIEW_PREFIX}{ep.target}"
        elif bound_profile:
            active_profile_id = bound_profile
        elif self._schema_db.list_modules():
            active_profile_id = SchemaManager.CACHED_MODELS_PROFILE_ID

        return {
            "device_id": device_id,
            "target": ep.target,
            "protocol": str(ep.protocol).lower(),
            "active_profile_id": active_profile_id,
            "supported_models_count": len(supported),
            "cached_models_count": cached_supported_count,
        }

    def discover_netconf_models(
        self,
        device_id: str,
        *,
        refresh: bool = True,
        owner_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Queries a NETCONF target's `<hello>` capabilities, extracts supported YANG models,
        stores the manifest in `device_supported_models`, and returns the live JOIN against cache.
        """
        ep = self._require_netconf_device(device_id)

        if not refresh:
            existing = self._schema_db.get_device_supported_models(ep.target)
            if existing:
                return {
                    "device_id": device_id,
                    "target": ep.target,
                    "profile_id": f"{SchemaManager.DEVICE_VIEW_PREFIX}{ep.target}",
                    "capabilities_count": len(existing),
                    "total_models": len(existing),
                    "cached_count": sum(1 for m in existing if m.get("cached")),
                    "models": existing,
                }

        if self._operation_service is None:
            raise ApplicationError(
                "DeviceOperationService is not wired into SchemaCatalogService.",
                error_code="SERVICE_NOT_READY",
            )

        exec_req = ExecutionRequestDTO(
            device_id=device_id,
            protocol="netconf",
            operations=[OperationStepDTO(op_type="capability")],
        )
        res = self._operation_service.execute(exec_req, owner_id=owner_id)
        if not res.success or not res.results or not res.results[0].success:
            err_msg = (
                (res.results[0].error if res.results and res.results[0].error else None)
                or res.error_summary
                or "Capability query failed."
            )
            raise ApplicationError(
                f"Failed to query NETCONF <hello> capabilities for '{device_id}': {err_msg}",
                error_code="NETCONF_CONNECT_FAILED",
            )

        raw_caps = res.results[0].data
        if isinstance(raw_caps, dict) and "capabilities" in raw_caps:
            cap_list = list(raw_caps.get("capabilities") or [])
        elif isinstance(raw_caps, (list, tuple)):
            cap_list = list(raw_caps)
        else:
            cap_list = []

        parsed_models = self.parse_netconf_capabilities(cap_list)
        self._schema_db.save_device_supported_models(
            device_key=ep.target,
            protocol="netconf",
            models=parsed_models,
        )
        joined = self._schema_db.get_device_supported_models(ep.target)
        return {
            "device_id": device_id,
            "target": ep.target,
            "profile_id": f"{SchemaManager.DEVICE_VIEW_PREFIX}{ep.target}",
            "capabilities_count": len(cap_list),
            "total_models": len(joined),
            "cached_count": sum(1 for m in joined if m.get("cached")),
            "models": joined,
        }

    def fetch_netconf_models(
        self,
        device_id: str,
        models: Sequence[Dict[str, Optional[str]]],
        *,
        target_profile_dir: Optional[str] = None,
        owner_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Fetches selected YANG models via batched NETCONF `<get-schema>` calls, saves them
        into the shared `models/` store (and optionally into a named `profiles/<dir>/` folder),
        and invalidates affected compiled contexts.
        """
        ep = self._require_netconf_device(device_id)
        if not models:
            raise InvalidRequestError("Select at least one YANG model to fetch via <get-schema>.")

        clean_dir: Optional[Path] = None
        clean_dir_name: Optional[str] = None
        if target_profile_dir is not None and str(target_profile_dir).strip():
            clean_dir_name = str(target_profile_dir).strip()
            if not re.fullmatch(r"[A-Za-z0-9._-]+", clean_dir_name) or clean_dir_name in {".", ".."}:
                raise InvalidRequestError(
                    "Invalid 'target_profile_dir'. Use only letters, digits, '.', '_', or '-'."
                )
            clean_dir = (self._schema_db.profiles_dir / clean_dir_name).resolve()
            clean_dir.mkdir(parents=True, exist_ok=True)

        if self._operation_service is None:
            raise ApplicationError(
                "DeviceOperationService is not wired into SchemaCatalogService.",
                error_code="SERVICE_NOT_READY",
            )

        normalized_requests: List[Dict[str, Optional[str]]] = []
        steps: List[OperationStepDTO] = []
        for item in models:
            name = str(item.get("name") or "").strip()
            if not name:
                continue
            rev_raw = item.get("revision")
            rev = str(rev_raw).strip() if rev_raw and str(rev_raw).strip() else None
            normalized_requests.append({"name": name, "revision": rev})
            steps.append(
                OperationStepDTO(
                    op_type="get_schema",
                    paths=[name],
                    options={
                        "identifier": name,
                        "version": rev or "",
                        "format": "yang",
                    },
                )
            )

        if not steps:
            raise InvalidRequestError("No valid YANG model identifiers were provided.")

        exec_req = ExecutionRequestDTO(
            device_id=device_id,
            protocol="netconf",
            operations=steps,
            continue_on_error=True,
        )
        res = self._operation_service.execute(exec_req, owner_id=owner_id)

        item_results: List[Dict[str, Any]] = []
        fetched_count = 0
        failed_count = 0
        for idx, req_item in enumerate(normalized_requests):
            step_res = res.results[idx] if idx < len(res.results) else None
            if step_res is None or not step_res.success:
                failed_count += 1
                err_txt = (
                    step_res.error
                    if step_res and step_res.error
                    else (res.error_summary or "get-schema failed")
                )
                item_results.append(
                    {
                        "name": req_item["name"],
                        "revision": req_item["revision"],
                        "success": False,
                        "error": str(err_txt),
                    }
                )
                continue

            yang_text = self._extract_yang_text(step_res.data)
            if not yang_text:
                failed_count += 1
                item_results.append(
                    {
                        "name": req_item["name"],
                        "revision": req_item["revision"],
                        "success": False,
                        "error": "Empty YANG schema payload returned by device.",
                    }
                )
                continue

            self._schema_db.store_module_content(
                name=req_item["name"],
                content=yang_text,
                revision=req_item["revision"],
                source="netconf_get_schema",
                source_uri=ep.target,
                verify_with_libyang=False,
            )
            if clean_dir is not None:
                fname = (
                    f"{req_item['name']}@{req_item['revision']}.yang"
                    if req_item["revision"]
                    else f"{req_item['name']}.yang"
                )
                (clean_dir / fname).write_text(yang_text, encoding="utf-8")

            fetched_count += 1
            item_results.append(
                {
                    "name": req_item["name"],
                    "revision": req_item["revision"],
                    "success": True,
                    "error": None,
                }
            )

        if hasattr(self._schema_manager, "invalidate_context"):
            self._schema_manager.invalidate_context(SchemaManager.CACHED_MODELS_PROFILE_ID)
            self._schema_manager.invalidate_context(
                f"{SchemaManager.DEVICE_VIEW_PREFIX}{ep.target}"
            )
            if clean_dir_name:
                self._schema_manager.invalidate_context(
                    f"{SchemaManager.DIR_PROFILE_PREFIX}{clean_dir_name}"
                )

        effective_profile_id = (
            f"{SchemaManager.DIR_PROFILE_PREFIX}{clean_dir_name}"
            if clean_dir_name
            else f"{SchemaManager.DEVICE_VIEW_PREFIX}{ep.target}"
        )
        return {
            "device_id": device_id,
            "target": ep.target,
            "profile_id": effective_profile_id,
            "fetched_count": fetched_count,
            "failed_count": failed_count,
            "results": item_results,
        }

