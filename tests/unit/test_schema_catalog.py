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


SAMPLE_LEAF_YANG = """
module demo-if {
  yang-version 1.1;
  namespace "urn:demo:if";
  prefix dif;
  revision 2024-05-01;
  container interfaces {
    leaf enabled {
      type boolean;
    }
  }
}
"""


def test_schema_db_reconciles_profile_links_and_device_views(tmp_path):
    from config.schema import ModuleRef, SchemaProfile
    from core.schema_manager import SchemaManager

    SchemaManager.reset_instance()
    try:
        mgr = SchemaManager(global_cache_dir=tmp_path)
        prof = SchemaProfile(
            modules=(ModuleRef(name="demo-if", revision="2024-05-01"),),
            datastore_schemas=("running", "candidate"),
            content_id="demo-nos",
        )
        # Save profile BEFORE module is in cache (previously left module_count == 0 permanently)
        mgr.db.save_profile(prof)
        mgr.db.bind_device("10.0.0.1:830", "netconf", prof.profile_id)
        assert mgr.db.list_profiles()[0]["module_count"] == 0

        # Store module afterwards -> links automatically reconcile
        mgr.db.store_module_content(
            name="demo-if",
            content=SAMPLE_LEAF_YANG,
            revision="2024-05-01",
            source="netconf_get_schema",
            verify_with_libyang=True,
        )
        reconciled = mgr.db.list_profiles()
        assert reconciled[0]["module_count"] == 1
        assert reconciled[0]["declared_module_count"] == 1
        assert reconciled[0]["display_name"] == "demo-nos"
        assert reconciled[0]["device_keys"] == ["10.0.0.1:830"]

        tree = mgr.get_profile_tree(prof.profile_id)
        assert tree is not None
        assert tree["module_count"] == 1
        assert tree["nodes"][0]["name"] == "demo-if"

        # Two devices share the same cached module via device_supported_models JOIN
        mgr.db.save_device_supported_models(
            "10.0.0.10:830",
            "netconf",
            [{"name": "demo-if", "revision": "2024-05-01", "features": ["ipv4"]}],
        )
        mgr.db.save_device_supported_models(
            "10.0.0.11:830",
            "netconf",
            [
                {"name": "demo-if", "revision": "2024-05-01", "features": []},
                {"name": "demo-missing", "revision": "2024-05-01", "features": []},
            ],
        )
        m10 = mgr.db.get_device_supported_models("10.0.0.10:830")
        m11 = mgr.db.get_device_supported_models("10.0.0.11:830")
        assert m10[0]["cached"] is True
        assert {m["name"]: m["cached"] for m in m11} == {
            "demo-if": True,
            "demo-missing": False,
        }

        profiles = mgr.list_profiles()
        pids = {p["profile_id"] for p in profiles}
        assert "cached-models" in pids
        assert "device:10.0.0.11:830" in pids
        dev_tree = mgr.get_profile_tree("device:10.0.0.11:830")
        assert dev_tree is not None
        assert dev_tree["module_count"] == 1
        assert dev_tree["nodes"][0]["name"] == "demo-if"
    finally:
        SchemaManager.reset_instance()


def test_schema_manager_dir_profile_discovery_and_tree(tmp_path):
    from core.schema_manager import SchemaManager

    SchemaManager.reset_instance()
    try:
        mgr = SchemaManager(global_cache_dir=tmp_path)
        vendor_dir = mgr.db.profiles_dir / "srlinux-demo"
        vendor_dir.mkdir(parents=True)
        (vendor_dir / "demo-if@2024-05-01.yang").write_text(SAMPLE_LEAF_YANG, encoding="utf-8")

        profiles = mgr.list_profiles()
        dir_prof = next(p for p in profiles if p["profile_id"] == "dir:srlinux-demo")
        assert dir_prof["source_kind"] == "directory"
        assert dir_prof["module_count"] == 1

        tree = mgr.get_profile_tree("dir:srlinux-demo")
        assert tree is not None
        assert tree["module_count"] == 1
        assert tree["nodes"][0]["name"] == "demo-if"
    finally:
        SchemaManager.reset_instance()


def test_netconf_discover_and_fetch_models_service(tmp_path):
    from application.devices import DeviceRegistryService
    from application.dto import (
        AdhocEndpointDTO,
        ExecutionResultDTO,
        StepResultDTO,
    )
    from application.exceptions import InvalidRequestError
    from application.schemas import SchemaCatalogService
    from core.schema_manager import SchemaManager

    SchemaManager.reset_instance()
    try:
        mgr = SchemaManager(global_cache_dir=tmp_path)
        registry = DeviceRegistryService(
            {
                "n2": AdhocEndpointDTO(target="172.20.20.4:830", protocol="netconf"),
                "g1": AdhocEndpointDTO(target="172.20.20.2:57400", protocol="gnmi"),
            }
        )

        class FakeOpService:
            def __init__(self):
                self.requests = []

            def execute(self, request, owner_id=None):
                self.requests.append(request)
                if request.operations[0].op_type == "capability":
                    return ExecutionResultDTO(
                        target="172.20.20.4:830",
                        protocol="netconf",
                        success=True,
                        results=[
                            StepResultDTO(
                                op_type="capability",
                                success=True,
                                data=[
                                    "urn:ietf:params:netconf:base:1.1",
                                    "urn:demo:if?module=demo-if&revision=2024-05-01&features=ipv4,vrf",
                                    "urn:demo:other?module=other-mod&revision=2023-01-01",
                                ],
                            )
                        ],
                    )
                return ExecutionResultDTO(
                    target="172.20.20.4:830",
                    protocol="netconf",
                    success=True,
                    results=[
                        StepResultDTO(
                            op_type="get_schema",
                            success=True,
                            data=f"<data xmlns='urn:ietf:params:xml:ns:yang:ietf-netconf-monitoring'>{SAMPLE_LEAF_YANG}</data>",
                        )
                    ],
                )

        fake_ops = FakeOpService()
        svc = SchemaCatalogService(
            schema_manager=mgr,
            device_registry=registry,
            operation_service=fake_ops,
        )

        with pytest.raises(InvalidRequestError, match="NETCONF is required"):
            svc.discover_netconf_models("g1")

        discovered = svc.discover_netconf_models("n2")
        assert discovered["total_models"] == 2
        assert discovered["cached_count"] == 0
        assert discovered["profile_id"] == "device:172.20.20.4:830"
        assert discovered["models"][0]["features"] == ["ipv4", "vrf"]

        with pytest.raises(InvalidRequestError, match="Invalid 'target_profile_dir'"):
            svc.fetch_netconf_models(
                "n2",
                [{"name": "demo-if", "revision": "2024-05-01"}],
                target_profile_dir="../escape",
            )

        fetched = svc.fetch_netconf_models(
            "n2",
            [{"name": "demo-if", "revision": "2024-05-01"}],
            target_profile_dir="netopeer2-custom",
        )
        assert fetched["fetched_count"] == 1
        assert fetched["failed_count"] == 0
        assert fetched["profile_id"] == "dir:netopeer2-custom"
        assert (mgr.db.profiles_dir / "netopeer2-custom" / "demo-if@2024-05-01.yang").is_file()

        summary = svc.get_device_schema_summary("n2")
        assert summary["supported_models_count"] == 2
        assert summary["cached_models_count"] == 1
        assert summary["active_profile_id"] == "device:172.20.20.4:830"
    finally:
        SchemaManager.reset_instance()

