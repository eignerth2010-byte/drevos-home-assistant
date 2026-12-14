"""Exercise the actual HA boundary for interactive, one-use thermal proofs."""
import importlib.util
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

DIRECTORY = Path(__file__).parents[1] / "custom_components/drevos"


@pytest.fixture
def environment(monkeypatch):
    def module(name, **values):
        value = ModuleType(name)
        value.__dict__.update(values)
        monkeypatch.setitem(sys.modules, name, value)
        return value
    registrations = []
    ws = module("homeassistant.components.websocket_api",
                websocket_command=lambda schema: lambda fn: fn,
                async_response=lambda fn: fn,
                async_register_command=lambda *args: registrations.append(args))
    module("homeassistant")
    module("homeassistant.components", websocket_api=ws)
    name = "_drevos_thermal_test"
    package = module(name)
    package.__path__ = [str(DIRECTORY)]
    module(name + ".const", DOMAIN="drevos", PROFILE="drevos_fx3u_v1")
    for suffix in ("api", "thermal"):
        spec = importlib.util.spec_from_file_location(name + "." + suffix, DIRECTORY / (suffix + ".py"))
        value = importlib.util.module_from_spec(spec)
        monkeypatch.setitem(sys.modules, name + "." + suffix, value)
        spec.loader.exec_module(value)
    api, handler = sys.modules[name + ".api"], sys.modules[name + ".thermal"]
    client = SimpleNamespace(
        info=AsyncMock(return_value={"id": "oven_a", "profile": "drevos_fx3u_v1", "thermal_version": 1}),
        request=AsyncMock(return_value={"version": 1, "mode": "standard", "maxChamberC": 120}),
        command=AsyncMock(return_value={"available": True, "thermal_mode": "extended"}),
    )
    coordinator = SimpleNamespace(client=client, async_request_refresh=AsyncMock(),
                                  async_set_updated_data=Mock(), info={}, data={"available": True})
    entry = SimpleNamespace(unique_id="oven_a", disabled_by=None, runtime_data=coordinator,
                            data={"token": "private_fixture_token"})
    hass = SimpleNamespace(data={}, config_entries=SimpleNamespace(async_entries=lambda _: [entry]))
    results, errors = [], []
    connection = SimpleNamespace(user=SimpleNamespace(is_admin=True, is_active=True),
                                 send_result=lambda *args: results.append(args),
                                 send_error=lambda *args: errors.append(args))
    async def call(payload, gateway="oven_a"):
        await handler.websocket_thermal(hass, connection, {"id": 7, "gateway_id": gateway, "payload": payload})
    return SimpleNamespace(**locals())


@pytest.mark.asyncio
@pytest.mark.parametrize("user", [None, SimpleNamespace(is_admin=False, is_active=True), SimpleNamespace(is_admin=True, is_active=False)])
async def test_every_thermal_operation_requires_active_admin_before_any_network(environment, user):
    e = environment
    e.connection.user = user
    for action in ("status", "mode", "prepare", "confirm", "execute"):
        await e.call({"action": action})
    assert all(error[1] == "unauthorized" for error in e.errors)
    e.client.info.assert_not_awaited()
    e.client.request.assert_not_awaited()
    e.client.command.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("payload", [
    {"action": "mode", "mode": "extended"},
    {"action": "mode", "mode": "extended", "model": "smart100", "sealConfirmed": True, "manufacturerConditionsConfirmed": True},
    {"action": "mode", "mode": "extended", "model": "smart50", "sealConfirmed": False, "manufacturerConditionsConfirmed": True},
    {"action": "mode", "mode": "extended", "model": "smart50", "sealConfirmed": 1, "manufacturerConditionsConfirmed": True},
    {"action": "prepare", "name": "kammertemperatur_soll", "value": "151"},
    {"action": "prepare", "name": "kammertemperatur_soll", "value": "NaN"},
    {"action": "prepare", "name": "Y001", "value": "ON"},
    {"action": "prepare", "name": "heizelement", "value": "OFF"},
    {"action": "confirm", "ticket": "a" * 32, "stage": True},
    {"action": "confirm", "ticket": "a" * 32, "stage": 3},
    {"action": "execute", "name": "heizelement", "value": "ON"},
    {"action": "status", "url": "http://other.invalid"},
    {"action": []},
])
async def test_invalid_or_unbounded_requests_never_leave_ha(environment, payload):
    e = environment
    await e.call(payload)
    assert e.errors[-1][1] == "invalid_request"
    e.client.info.assert_not_awaited()
    e.client.request.assert_not_awaited()


@pytest.mark.asyncio
async def test_fixed_proxy_and_one_use_proof_never_persist_in_states_or_entry_data(environment):
    e = environment
    proof = "a" * 32
    for payload in [
        {"action": "status"},
        {"action": "mode", "mode": "extended", "model": "smart50", "sealConfirmed": True, "manufacturerConditionsConfirmed": True},
        {"action": "prepare", "name": "kammertemperatur_soll", "value": "150"},
        {"action": "confirm", "ticket": proof, "stage": 1},
        {"action": "confirm", "ticket": proof, "stage": 2},
    ]:
        await e.call(payload)
        if payload["action"] == "status":
            e.client.request.assert_awaited_with("GET", "thermal")
        else:
            e.client.request.assert_awaited_with("POST", "thermal", payload)
    e.coordinator.async_request_refresh.assert_awaited_once()
    e.client.command.assert_not_awaited()
    await e.call({"action": "execute", "name": "kammertemperatur_soll", "value": "150", "thermalAuthorization": proof})
    e.client.command.assert_awaited_once_with("kammertemperatur_soll", "150", thermal_authorization=proof)
    e.coordinator.async_set_updated_data.assert_called_once_with({"available": True, "thermal_mode": "extended"})
    assert proof not in json.dumps(e.hass.data) and proof not in json.dumps(e.coordinator.data)
    assert e.entry.data == {"token": "private_fixture_token"}


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["unknown", "disabled", "unloaded", "ambiguous", "identity", "old", "boolean_capability"])
async def test_missing_ambiguous_or_older_gateway_cannot_receive_thermal_requests(environment, case):
    e = environment
    if case == "disabled": e.entry.disabled_by = "user"
    if case == "unloaded": del e.entry.runtime_data
    if case == "ambiguous": e.hass.config_entries.async_entries = lambda _: [e.entry, e.entry]
    if case == "identity": e.client.info.return_value["id"] = "other"
    if case == "old": del e.client.info.return_value["thermal_version"]
    if case == "boolean_capability": e.client.info.return_value["thermal_version"] = True
    await e.call({"action": "status"}, "other" if case == "unknown" else "oven_a")
    assert e.errors
    e.client.request.assert_not_awaited()
    e.client.command.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("kind,code", [("DrevosAuthError", "gateway_auth"), ("DrevosRejectedError", "rejected"), ("DrevosError", "request_failed")])
async def test_failed_requests_are_not_retried_or_leaked(environment, kind, code):
    e = environment
    e.client.request.side_effect = getattr(e.api, kind)("private_fixture_token")
    await e.call({"action": "prepare", "name": "heizelement", "value": "ON"})
    assert e.client.request.await_count == 1 and e.errors[-1][1] == code
    assert "private_fixture_token" not in str(e.errors)


def test_registration_once(environment):
    e = environment
    e.handler.async_setup_thermal(e.hass)
    e.handler.async_setup_thermal(e.hass)
    assert len(e.registrations) == 1


def load_entity_classes(e, monkeypatch):
    def module(name, **values):
        value = ModuleType(name)
        value.__dict__.update(values)
        monkeypatch.setitem(sys.modules, name, value)
        return value
    class CoordinatorEntity:
        def __init__(self, coordinator): self.coordinator = coordinator
        @property
        def available(self): return True
    class HomeAssistantError(Exception):
        def __init__(self, *args, **kwargs):
            super().__init__(*args)
            self.translation_key = kwargs.get("translation_key")
    module("homeassistant.helpers")
    module("homeassistant.helpers.entity", DeviceInfo=lambda **kwargs: kwargs)
    module("homeassistant.helpers.update_coordinator", CoordinatorEntity=CoordinatorEntity,
           DataUpdateCoordinator=type("DataUpdateCoordinator", (), {}), UpdateFailed=Exception)
    module("homeassistant.exceptions", HomeAssistantError=HomeAssistantError, ConfigEntryAuthFailed=Exception)
    module("homeassistant.components.number", NumberEntity=type("NumberEntity", (), {}),
           NumberMode=SimpleNamespace(BOX="box"), NumberDeviceClass=SimpleNamespace(TEMPERATURE="temperature"))
    sys.modules[e.name + ".const"].NUMBERS = {}
    for suffix in ("entity", "number", "coordinator"):
        spec = importlib.util.spec_from_file_location(e.name + "." + suffix, DIRECTORY / (suffix + ".py"))
        value = importlib.util.module_from_spec(spec)
        monkeypatch.setitem(sys.modules, e.name + "." + suffix, value)
        spec.loader.exec_module(value)
    return sys.modules[e.name + ".number"], sys.modules[e.name + ".coordinator"], HomeAssistantError


def test_actual_number_range_tracks_validated_active_gateway_state_only(environment, monkeypatch):
    e = environment
    numbers, _, _ = load_entity_classes(e, monkeypatch)
    coordinator = SimpleNamespace(info={"id": "oven_a", "name": "Fixture", "version": "0", "thermal_version": 1}, data={})
    entity = numbers.DrevosNumber(coordinator, "kammertemperatur_soll", 0, 120, "°C", "mdi:thermometer")
    assert entity.native_max_value == 120
    coordinator.data = {"thermal_mode": "extended", "chamber_max_c": 150, "thermal_revision": "a" * 32}
    assert entity.native_max_value == 150
    assert entity.extra_state_attributes["drevos_thermal_mode"] == "extended"
    for invalid in ["", None, "not-a-revision"]:
        coordinator.data["thermal_revision"] = invalid
        assert entity.native_max_value == 120
    coordinator.data["thermal_revision"] = "a" * 32
    del coordinator.info["thermal_version"]
    assert entity.native_max_value == 120
    coordinator.info["thermal_version"] = 1
    coordinator.data["thermal_mode"] = "standard"
    assert entity.native_max_value == 120


@pytest.mark.asyncio
async def test_actual_coordinator_blocks_unconfirmed_services_only_in_extended_mode(environment, monkeypatch):
    e = environment
    _, coordination, error = load_entity_classes(e, monkeypatch)
    coordinator = coordination.DrevosCoordinator.__new__(coordination.DrevosCoordinator)
    coordinator.data = {"thermal_mode": "extended"}
    coordinator.client = SimpleNamespace(command=AsyncMock(return_value={"available": True}))
    coordinator.async_set_updated_data = Mock()
    coordinator.async_request_refresh = AsyncMock()
    for name, value in [("kammertemperatur_soll", "150"), ("kammertemperatur_soll", "85"), ("kammertemperatur_soll", "0"), ("heizelement", "ON")]:
        with pytest.raises(error) as failure:
            await coordinator.command(name, value)
        assert failure.value.translation_key == "thermal_confirmation_required"
    coordinator.client.command.assert_not_awaited()
    for name, value in [("heizelement", "OFF"), ("luefter", "ON"), ("kerntemperatur_ziel", "75")]:
        await coordinator.command(name, value)
        coordinator.client.command.assert_awaited_with(name, value)
    coordinator.data = {"thermal_mode": "standard"}
    await coordinator.command("kammertemperatur_soll", "120")
    coordinator.client.command.assert_awaited_with("kammertemperatur_soll", "120")
