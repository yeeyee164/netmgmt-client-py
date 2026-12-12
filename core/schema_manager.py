# -*- encoding: utf-8 -*-
"""
schema_manager.py

Thread-safe Singleton facade orchestrating schema contexts, metadata database,
model catalog, dependency resolution, validation, and wire serialization.
"""
from __future__ import annotations
import logging
import threading
from pathlib import Path
from typing import Optional, Union, Sequence, Dict, Any, Callable, List

logger = logging.getLogger(__name__)

from config.schema import SchemaProfile, ModuleRef
from config.operations import Change, OperationConfig
from config.selectors import PathSelector
from core.schema_context import SchemaContext, ContextRegistry
from core.schema_db import SchemaDB
from core.schema_catalog import ModelCatalog
from core.schema_resolver import SchemaResolver
from core.schema_validator import SchemaValidator
from core.schema_serializer import SchemaSerializer
from core.schema_errors import SchemaError, SchemaNotFoundError
from modules.stats_hooks import NOOP_STATS_RECORDER, StatsRecorder


class SchemaManager:
    """
    Singleton entry point for all YANG schema management and operations.
    Thread-safe initialization via threading.RLock.
    """
    _instance: Optional[SchemaManager] = None
    _lock = threading.RLock()

    def __new__(cls, *args, **kwargs):
        with cls._lock:
            if cls._instance is None:
                cls._instance = super().__new__(cls)
                cls._instance._initialized = False
            return cls._instance

    def __init__(self, global_cache_dir: Optional[Union[str, Path]] = None):
        with self._lock:
            if getattr(self, "_initialized", False):
                if global_cache_dir is not None:
                    target_dir = Path(global_cache_dir).expanduser().resolve()
                    # targeted directory has changed: reinitialize SchemaManager class
                    if self.db.cache_dir != target_dir:
                        self.initialize(global_cache_dir)
                return
            self.db = SchemaDB(cache_dir=global_cache_dir)
            self.registry = ContextRegistry()
            self.catalog = ModelCatalog()
            self.resolver = SchemaResolver(schema_db=self.db)
            self.validator = SchemaValidator()
            self.serializer = SchemaSerializer()
            self._stats_recorder: StatsRecorder = NOOP_STATS_RECORDER
            self._initialized = True

    def set_stats_recorder(self, stats_recorder: Optional[StatsRecorder]) -> None:
        """Sets the runtime StatsRecorder across SchemaManager and its child subsystems."""
        with self._lock:
            rec = stats_recorder or NOOP_STATS_RECORDER
            self._stats_recorder = rec
            if hasattr(self, "db") and hasattr(self.db, "set_stats_recorder"):
                self.db.set_stats_recorder(rec)
            if hasattr(self, "registry") and hasattr(self.registry, "set_stats_recorder"):
                self.registry.set_stats_recorder(rec)
            if hasattr(self, "validator") and hasattr(self.validator, "set_stats_recorder"):
                self.validator.set_stats_recorder(rec)

    @classmethod
    def reset_instance(cls) -> None:
        """Resets the singleton for clean test isolation."""
        with cls._lock:
            if cls._instance is not None:
                try:
                    cls._instance.set_stats_recorder(NOOP_STATS_RECORDER)
                except Exception:
                    pass
                try:
                    cls._instance.db.close()
                except Exception:
                    pass
                cls._instance.registry.clear()
            cls._instance = None

    def initialize(self, global_cache_dir: Optional[Union[str, Path]] = None) -> None:
        """Initializes or safely reconfigures global cache directory and database."""
        with self._lock:
            if global_cache_dir is not None:
                new_cache = Path(global_cache_dir).expanduser().resolve()
                if not getattr(self, "_initialized", False) or self.db.cache_dir != new_cache:
                    if hasattr(self, "db"):
                        try:
                            self.db.close()
                        except Exception:
                            pass
                    if hasattr(self, "registry"):
                        self.registry.clear()
                    else:
                        self.registry = ContextRegistry()
                    self.db = SchemaDB(cache_dir=new_cache)
                    self.resolver = SchemaResolver(schema_db=self.db)
                    if not hasattr(self, "catalog"):
                        self.catalog = ModelCatalog()
                    if not hasattr(self, "validator"):
                        self.validator = SchemaValidator()
                    if not hasattr(self, "serializer"):
                        self.serializer = SchemaSerializer()
                    self._initialized = True

    def get_or_create_context(
        self,
        profile: Union[str, SchemaProfile],
        search_dirs: Sequence[Union[str, Path]] = (),
        strict: bool = False,
    ) -> SchemaContext:
        """
        Retrieves or instantiates an isolated SchemaContext for the target profile.
        When strict=True, missing profile modules will raise SchemaNotFoundError.
        """
        profile_id = profile if isinstance(profile, str) else profile.profile_id
        profile_obj = profile if isinstance(profile, SchemaProfile) else None
        with self._lock:
            sctx = self.registry.get_or_create_context(
                profile_id=profile_id,
                search_dirs=search_dirs,
                profile=profile_obj,
            )
            # If profile object passed, persist it in DB and ensure its modules
            if profile_obj is not None:
                self.db.save_profile(profile_obj)
                if profile_obj.modules:
                    try:
                        self.resolver.ensure_profile(
                            context=sctx,
                            profile=profile_obj,
                            search_dirs=search_dirs,
                        )
                    except SchemaNotFoundError as err:
                        if strict:
                            raise
                        logger.warning(
                            f"[SchemaManager] Schema module not found during profile loading: {err}"
                        )
            return sctx

    def load_module_file(
        self,
        file_path: Union[str, Path],
        profile_id: str,
        search_dirs: Sequence[Union[str, Path]] = (),
    ) -> None:
        """
        Loads a single YANG file into the target profile context after resolving dependencies.
        """
        with self._lock:
            sctx = self.registry.get_or_create_context(profile_id=profile_id, search_dirs=search_dirs)
            p = Path(file_path).expanduser().resolve()
            if not p.is_file():
                raise SchemaNotFoundError(f"File not found: '{p}'")

            # Store in DB cache and index
            content = p.read_text(encoding="utf-8")
            mod_name = p.stem.split("@")[0]
            self.db.store_module_content(
                name=mod_name,
                content=content,
                source="local_dir",
                verify_with_libyang=False,
            )

            # Ensure dependencies and parse into context
            self.resolver.ensure_module(
                context=sctx,
                module_name=mod_name,
                search_dirs=list(search_dirs) + [p.parent],
            )

    def load_module_str(
        self,
        module_content: str,
        profile_id: str,
        name: Optional[str] = None,
        revision: Optional[str] = None,
        search_dirs: Sequence[Union[str, Path]] = (),
    ) -> None:
        """
        Parses and registers an in-memory YANG module string into the target profile context.
        """
        with self._lock:
            sctx = self.registry.get_or_create_context(profile_id=profile_id, search_dirs=search_dirs)
            if name:
                self.db.store_module_content(
                    name=name,
                    content=module_content,
                    revision=revision,
                    source="in_memory",
                    verify_with_libyang=False,
                )
                self.resolver.ensure_module(
                    context=sctx,
                    module_name=name,
                    revision=revision,
                    search_dirs=search_dirs,
                )
            else:
                sctx.parse_module_str(module_content)

    def resolve_and_load(
        self,
        module_name: str,
        revision: Optional[str],
        profile_id: str,
        search_dirs: Sequence[Union[str, Path]] = (),
        fetch_callback: Optional[Callable[[str, Optional[str]], Optional[str]]] = None,
    ) -> None:
        """
        Resolves module and all transitive dependencies, downloading via fetch_callback if missing.
        """
        with self._lock:
            sctx = self.registry.get_or_create_context(profile_id=profile_id, search_dirs=search_dirs)
            self.resolver.ensure_module(
                context=sctx,
                module_name=module_name,
                revision=revision,
                search_dirs=search_dirs,
                fetch_callback=fetch_callback,
            )

    def validate_path(
        self,
        path: Union[str, PathSelector],
        profile_id: str,
        operation: Optional[OperationConfig] = None,
        stats_recorder: Optional[StatsRecorder] = None,
    ) -> Any:
        """
        Validates an XPath path against the compiled context for profile_id.
        """
        sctx = self.registry.get_context(profile_id)
        if sctx is None:
            raise SchemaError(f"No SchemaContext initialized for profile '{profile_id}'")
        return self.validator.validate_path(
            path=path,
            schema_context=sctx,
            operation=operation,
            stats_recorder=stats_recorder,
        )

    def validate_payload(
        self,
        path: Union[str, PathSelector],
        value: Any,
        profile_id: str,
        operation: Optional[OperationConfig] = None,
        stats_recorder: Optional[StatsRecorder] = None,
    ) -> None:
        """
        Validates value constraints against compiled schema at path.
        """
        sctx = self.registry.get_context(profile_id)
        if sctx is None:
            raise SchemaError(f"No SchemaContext initialized for profile '{profile_id}'")
        self.validator.validate_payload(
            path=path,
            value=value,
            schema_context=sctx,
            operation=operation,
            stats_recorder=stats_recorder,
        )

    def validate_and_serialize_netconf_edit(
        self,
        changes: Sequence[Change],
        profile_id: str,
        default_operation: str = "merge",
    ) -> str:
        """
        Validates changes against schema and serializes to namespaced XML for NETCONF <edit-config>.
        """
        sctx = self.registry.get_context(profile_id)
        if sctx is None:
            raise SchemaError(f"No SchemaContext initialized for profile '{profile_id}'")

        # Validate each change path and payload
        for ch in changes:
            self.validator.validate_path(path=ch.path, schema_context=sctx)
            if ch.value is not None:
                self.validator.validate_payload(path=ch.path, value=ch.value, schema_context=sctx)

        return self.serializer.serialize_netconf_edit_config(
            schema_context=sctx,
            changes=changes,
            default_operation=default_operation,
        )

    def validate_and_serialize_gnmi_change(
        self,
        change: Change,
        profile_id: str,
    ) -> str:
        """
        Validates a Change against schema and serializes to RFC 7951 JSON for gNMI.
        """
        sctx = self.registry.get_context(profile_id)
        if sctx is None:
            raise SchemaError(f"No SchemaContext initialized for profile '{profile_id}'")

        self.validator.validate_path(path=change.path, schema_context=sctx)
        if change.value is not None:
            self.validator.validate_payload(path=change.path, value=change.value, schema_context=sctx)

        return self.serializer.serialize_gnmi_update(
            schema_context=sctx,
            change=change,
        )

    _INTERNAL_YANG_MODULES = frozenset({
        "ietf-yang-metadata",
        "yang",
        "default",
        "ietf-yang-schema-mount",
    })

    @staticmethod
    def _format_snode_constraint(snode_type: Any) -> Optional[str]:
        if snode_type is None:
            return None
        parts: List[str] = []
        try:
            if hasattr(snode_type, "range") and snode_type.range():
                parts.append(f"range {snode_type.range()}")
        except Exception:
            pass
        try:
            if hasattr(snode_type, "length") and snode_type.length():
                parts.append(f"length {snode_type.length()}")
        except Exception:
            pass
        try:
            if hasattr(snode_type, "enums"):
                enum_names = [e.name() for e in snode_type.enums()]
                if enum_names:
                    parts.append(" | ".join(enum_names))
        except Exception:
            pass
        try:
            if hasattr(snode_type, "patterns"):
                pats = [str(p) for p in snode_type.patterns()]
                if pats:
                    parts.append(f"pattern {', '.join(pats[:2])}")
        except Exception:
            pass
        return "; ".join(parts) if parts else None

    @classmethod
    def _serialize_snode(
        cls,
        snode: Any,
        module_name: str,
        depth: int,
        max_depth: int,
    ) -> Dict[str, Any]:
        name = str(snode.name())
        kind = str(snode.keyword()) if hasattr(snode, "keyword") else "node"
        path = str(snode.schema_path()) if hasattr(snode, "schema_path") else f"/{name}"
        config = not bool(snode.config_false()) if hasattr(snode, "config_false") else True
        description: Optional[str] = None
        try:
            desc = snode.description() if hasattr(snode, "description") else None
            description = str(desc) if desc else None
        except Exception:
            description = None

        keys: List[str] = []
        if kind == "list" and hasattr(snode, "keys"):
            try:
                keys = [str(k.name()) for k in snode.keys()]
            except Exception:
                keys = []

        type_name: Optional[str] = None
        constraint: Optional[str] = None
        if hasattr(snode, "type"):
            try:
                stype = snode.type()
                if stype is not None:
                    type_name = str(stype.name()) if hasattr(stype, "name") else None
                    constraint = cls._format_snode_constraint(stype)
            except Exception:
                pass
        elif kind == "list" and keys:
            type_name = f"list (key: {', '.join(keys)})"
        elif kind in ("container", "list", "choice", "case", "rpc", "action", "notification"):
            type_name = kind

        children: List[Dict[str, Any]] = []
        if depth < max_depth and hasattr(snode, "children"):
            try:
                for child in snode.children():
                    children.append(
                        cls._serialize_snode(child, module_name, depth + 1, max_depth)
                    )
            except Exception:
                pass

        return {
            "id": f"{module_name}:{path}",
            "name": name,
            "module": module_name,
            "kind": kind,
            "path": path,
            "config": config,
            "type": type_name,
            "constraint": constraint,
            "description": description,
            "keys": keys,
            "children": children,
        }

    def list_loaded_profiles(self) -> List[Dict[str, Any]]:
        """Returns summary records for in-memory SchemaContext profiles currently loaded."""
        with self._lock:
            out: List[Dict[str, Any]] = []
            for pid in self.registry.list_profile_ids():
                sctx = self.registry.get_context(pid)
                mod_count = 0
                if sctx is not None:
                    try:
                        mod_count = sum(
                            1
                            for m in sctx.yang
                            if m.implemented() and m.name() not in self._INTERNAL_YANG_MODULES
                        )
                    except Exception:
                        mod_count = 0
                out.append(
                    {
                        "profile_id": pid,
                        "content_id": None,
                        "module_count": mod_count,
                        "created_at": None,
                        "updated_at": None,
                    }
                )
            return out

    def get_profile_tree(
        self,
        profile_id: str,
        module_name: Optional[str] = None,
        max_depth: int = 8,
    ) -> Optional[Dict[str, Any]]:
        """
        Builds a recursive schema node tree from a compiled libyang SchemaContext.
        Returns None if `profile_id` is neither loaded in memory nor stored in SchemaDB.
        """
        with self._lock:
            has_mem = self.registry.has_context(profile_id)
            db_modules = self.db.get_profile_modules(profile_id)
            has_db = self.db.get_profile_json(profile_id) is not None or len(db_modules) > 0
            if not has_mem and not has_db:
                return None

            sctx = self.registry.get_or_create_context(profile_id=profile_id)
            for mod_meta in db_modules:
                m_name = mod_meta.get("name")
                m_rev = mod_meta.get("revision")
                if not m_name or sctx.has_module(m_name, revision=m_rev):
                    continue
                try:
                    self.resolver.ensure_module(
                        context=sctx,
                        module_name=m_name,
                        revision=m_rev,
                    )
                except Exception as exc:
                    logger.warning(
                        "[SchemaManager] Skipping cached module '%s' for tree '%s': %s",
                        m_name,
                        profile_id,
                        exc,
                    )

            nodes: List[Dict[str, Any]] = []
            modules_included = 0
            for mod in sctx.yang:
                try:
                    if not mod.implemented():
                        continue
                    m_name = str(mod.name())
                except Exception:
                    continue
                if m_name in self._INTERNAL_YANG_MODULES:
                    continue
                if module_name and m_name != module_name:
                    continue
                modules_included += 1
                try:
                    raw_children = list(mod.children())
                except Exception:
                    raw_children = []
                if not raw_children:
                    continue
                mod_desc: Optional[str] = None
                try:
                    d = mod.description() if hasattr(mod, "description") else None
                    mod_desc = str(d) if d else None
                except Exception:
                    mod_desc = None
                serialized_children = [
                    self._serialize_snode(ch, m_name, 1, max_depth)
                    for ch in raw_children
                ]
                nodes.append(
                    {
                        "id": f"mod:{m_name}",
                        "name": m_name,
                        "module": m_name,
                        "kind": "module",
                        "path": f"/{m_name}",
                        "config": True,
                        "type": "module",
                        "constraint": None,
                        "description": mod_desc,
                        "keys": [],
                        "children": serialized_children,
                    }
                )

            return {
                "profile_id": profile_id,
                "module_count": modules_included,
                "nodes": nodes,
            }