# -*- coding: utf-8 -*-
"""
Schema Catalog Service.
Provides offline YANG schema validation, metadata queries, and SQLite cache introspection.
"""

from pathlib import Path
from typing import Any, Dict, List, Optional

from core.schema_manager import SchemaManager
from core.schema_db import SchemaDB
from application.dto import ExecutionRequestDTO
from application.exceptions import ApplicationError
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
        self._stats_recorder: StatsRecorder = stats_recorder or NOOP_STATS_RECORDER
        if stats_recorder is not None and hasattr(self._schema_manager, "set_stats_recorder"):
            self._schema_manager.set_stats_recorder(self._stats_recorder)
        if hasattr(self._stats_recorder, "register_gauge_provider"):
            self._stats_recorder.register_gauge_provider(
                "schema_profiles_loaded",
                self._loaded_profiles_count,
            )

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

    def get_profile_modules(self, profile_id: str) -> List[Dict[str, Any]]:
        """
        Returns the list of modules associated with a specific schema profile.

        Args:
            profile_id: Identifier of the schema profile (e.g. 'srlinux', 'ocnos').

        Returns:
            List of module metadata dictionaries associated with the profile.
        """
        return self._schema_db.get_profile_modules(profile_id)

    def list_profiles(self) -> List[Dict[str, Any]]:
        """
        Returns cached SQLite schema profiles merged with any in-memory loaded contexts.
        """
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
    ) -> Dict[str, Any]:
        """
        Returns a compiled YANG node tree for `profile_id` or raises a 404 ApplicationError.
        """
        tree = self._schema_manager.get_profile_tree(
            profile_id=profile_id,
            module_name=module_name,
            max_depth=max_depth,
        )
        if tree is None:
            raise ApplicationError(
                f"Schema profile '{profile_id}' was not found in cache or active contexts.",
                error_code="SCHEMA_PROFILE_NOT_FOUND",
            )
        return tree

