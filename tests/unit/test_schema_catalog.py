import os
import sys
from dataclasses import dataclass
import pytest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from core.schema_catalog import ModelCatalog, ModelCatalogEntry
from core.schema_errors import SchemaDiscoveryError
from config.schema import ModuleRef


@dataclass
class DummyModelData:
    name: str
    organization: str = ""
    version: str = ""


def test_model_catalog_registration_and_lookup():
    catalog = ModelCatalog()
    entry = catalog.register_model(
        name="openconfig-interfaces",
        organization="openconfig",
        version="2.0.0",
        modules=[
            ModuleRef(name="openconfig-interfaces", revision="2021-04-06"),
            ModuleRef(name="openconfig-if-ip", revision="2021-04-06"),
        ],
    )

    # Exact lookup
    resolved = catalog.resolve_model("openconfig-interfaces", "openconfig", "2.0.0")
    assert resolved == entry

    # Wildcard lookup
    resolved_any_ver = catalog.resolve_model("openconfig-interfaces")
    assert resolved_any_ver == entry

    # Search for underlying module
    mod = catalog.find_module("openconfig-if-ip")
    assert mod is not None
    assert mod.revision == "2021-04-06"


def test_model_catalog_gnmi_modeldata_resolution():
    catalog = ModelCatalog()
    catalog.register_model(
        name="ietf-interfaces",
        organization="ietf",
        version="0.1.0",
        modules=[ModuleRef(name="ietf-interfaces", revision="2018-02-20")],
    )

    # Valid model data
    models = [DummyModelData(name="ietf-interfaces", organization="ietf", version="0.1.0")]
    profile = catalog.build_profile_from_gnmi_models(models, strict=True)
    assert len(profile.modules) == 1
    assert profile.modules[0].name == "ietf-interfaces"
    assert profile.modules[0].revision == "2018-02-20"

    # Unmapped model in strict mode raises SchemaDiscoveryError
    unmapped = [DummyModelData(name="unknown-vendor-model", organization="vendor", version="1.0")]
    with pytest.raises(SchemaDiscoveryError) as exc_info:
        catalog.build_profile_from_gnmi_models(unmapped, strict=True)
    assert "cannot be resolved" in str(exc_info.value)


def test_schema_catalog_service_list_profiles_and_get_profile_tree(tmp_path):
    from application.exceptions import ApplicationError
    from application.schemas import SchemaCatalogService
    from core.schema_manager import SchemaManager

    SchemaManager.reset_instance()
    try:
        mgr = SchemaManager(global_cache_dir=tmp_path)
        yang_src = """
        module ex-if {
          yang-version 1.1;
          namespace "urn:example:if";
          prefix exif;
          container interfaces {
            list interface {
              key "name";
              leaf name { type string; }
              leaf mtu {
                type uint16 { range "68..9500"; }
                description "Interface MTU";
              }
              leaf oper-status {
                config false;
                type enumeration { enum UP; enum DOWN; }
              }
            }
          }
        }
        """
        mgr.load_module_str(yang_src, profile_id="lab-ex", name="ex-if")
        svc = SchemaCatalogService(schema_manager=mgr)

        profiles = svc.list_profiles()
        assert any(p["profile_id"] == "lab-ex" and p["module_count"] >= 1 for p in profiles)

        tree = svc.get_profile_tree("lab-ex", module_name="ex-if", max_depth=6)
        assert tree["profile_id"] == "lab-ex"
        assert tree["module_count"] == 1
        assert len(tree["nodes"]) == 1
        mod_node = tree["nodes"][0]
        assert mod_node["name"] == "ex-if"
        assert mod_node["kind"] == "module"

        iface_list = mod_node["children"][0]["children"][0]
        assert iface_list["kind"] == "list"
        assert iface_list["keys"] == ["name"]
        by_name = {ch["name"]: ch for ch in iface_list["children"]}
        assert by_name["mtu"]["config"] is True
        assert by_name["mtu"]["type"] == "uint16"
        assert "68..9500" in (by_name["mtu"]["constraint"] or "")
        assert by_name["oper-status"]["config"] is False
        assert "UP | DOWN" in (by_name["oper-status"]["constraint"] or "")

        with pytest.raises(ApplicationError) as err:
            svc.get_profile_tree("nonexistent-profile")
        assert err.value.error_code == "SCHEMA_PROFILE_NOT_FOUND"
    finally:
        SchemaManager.reset_instance()

