"""Exercise the actual HA admin boundary and fixed Pi-owner forwarding."""
import importlib.util
import json
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
from unittest.mock import AsyncMock

import pytest

DIRECTORY = Path(__file__).parents[1] / "custom_components/drevos"


@pytest.fixture
def environment(monkeypatch):
    def module(name, **values):
        value = ModuleType(name)
        value.__dict__.update(values)
        monkeypatch.setitem(sys.modules, name, value)
        return value
    registrations=[]
    def command(schema):
        def decorate(fn):
            fn.schema=schema
            return fn
        return decorate
    ws=module("homeassistant.components.websocket_api", websocket_command=command,
              async_response=lambda fn:fn, async_register_command=lambda *args:registrations.append(args))
    module("homeassistant")
    module("homeassistant.components",websocket_api=ws)
    name="_drevos_maintenance_test"
    package=module(name);package.__path__=[str(DIRECTORY)]
    module(name+".const",DOMAIN="drevos",PROFILE="drevos_fx3u_v1")
    for suffix in ("api","maintenance"):
        spec=importlib.util.spec_from_file_location(name+"."+suffix,DIRECTORY/(suffix+".py"))
        value=importlib.util.module_from_spec(spec);monkeypatch.setitem(sys.modules,name+"."+suffix,value);spec.loader.exec_module(value)
    api=sys.modules[name+".api"];handler=sys.modules[name+".maintenance"]
    client=SimpleNamespace(info=AsyncMock(return_value={"id":"oven_a","profile":"drevos_fx3u_v1","diagnostics_version":1}),
                           request=AsyncMock(return_value={"available":True,"active":False,"code":None}))
    coordinator=SimpleNamespace(client=client,async_request_refresh=AsyncMock(),info={},data={"available":True})
    entry=SimpleNamespace(unique_id="oven_a",disabled_by=None,runtime_data=coordinator,data={"token":"private_fixture_token"})
    hass=SimpleNamespace(data={},config_entries=SimpleNamespace(async_entries=lambda domain:[entry]))
    results=[];errors=[]
    connection=SimpleNamespace(user=SimpleNamespace(is_admin=True,is_active=True),
                               send_result=lambda *args:results.append(args),send_error=lambda *args:errors.append(args))
    async def call(payload,gateway="oven_a"):
        await handler.websocket_maintenance(hass,connection,{"id":7,"gateway_id":gateway,"payload":payload})
    return SimpleNamespace(**locals())


@pytest.mark.asyncio
@pytest.mark.parametrize("user",[None,SimpleNamespace(is_admin=False,is_active=True),SimpleNamespace(is_admin=True,is_active=False)])
async def test_every_owner_operation_requires_active_admin_before_any_gateway_read(environment,user):
    e=environment;e.connection.user=user
    for action in ["status","start","stop","verification-read","verification-save","search-start","search-sample"]:
        await e.call({"action":action})
    assert all(error[1]=="unauthorized" for error in e.errors)
    e.client.info.assert_not_awaited();e.client.request.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("payload",[
    {"action":"command","name":"heizelement","value":"ON"},
    {"action":"status","url":"https://fixture.invalid"},
    {"action":"start","grant":"full-system-access","duration":1800},
    {"action":"start","duration":900},
    {"action":"search-sample","search":"a"*32,"display":"NaN","adopt":True},
    {"action":"search-sample","search":"a"*32,"display":"251","adopt":True},
    {"action":"verification-save","snapshot":"a"*32,"checks":{}},
    {"action":[]},{"action":"status","extra":"x"*7000},
])
async def test_unbounded_or_unknown_actions_are_never_forwarded(environment,payload):
    e=environment;await e.call(payload)
    assert e.errors[-1][1]=="invalid_request"
    e.client.info.assert_not_awaited();e.client.request.assert_not_awaited()


@pytest.mark.asyncio
async def test_exact_owner_grant_returns_code_only_to_requester_without_persisting_it(environment):
    e=environment;code="DVS1-SYNTHETIC-EXPIRED-FIXTURE"
    e.client.request.return_value={"active":True,"code":code}
    payload={"action":"start","grant":"full-system-access","duration":900}
    await e.call(payload)
    e.client.request.assert_awaited_once_with("POST","maintenance",payload)
    assert e.results==[(7,{"active":True,"code":code})]
    assert code not in json.dumps(e.hass.data) and code not in json.dumps(e.coordinator.data)
    assert e.entry.data=={"token":"private_fixture_token"}


@pytest.mark.asyncio
async def test_status_is_get_and_stop_uses_only_fixed_owner_endpoint(environment):
    e=environment;await e.call({"action":"status"})
    e.client.request.assert_awaited_with("GET","maintenance")
    await e.call({"action":"stop"})
    e.client.request.assert_awaited_with("POST","maintenance",{"action":"stop"})


@pytest.mark.asyncio
@pytest.mark.parametrize("case",["unknown","disabled","unloaded","ambiguous"])
async def test_gateway_selection_never_falls_back_to_another_oven(environment,case):
    e=environment
    if case=="disabled":e.entry.disabled_by="user"
    if case=="unloaded":del e.entry.runtime_data
    if case=="ambiguous":e.hass.config_entries.async_entries=lambda _: [e.entry,e.entry]
    await e.call({"action":"status"},"other" if case=="unknown" else "oven_a")
    assert e.errors[-1][1]=="not_ready";e.client.request.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("info,code",[({"id":"oven_b","profile":"drevos_fx3u_v1","diagnostics_version":1},"wrong_gateway"),
                                     ({"id":"oven_a","profile":"drevos_fx3u_v1"},"pi_update_required")])
async def test_identity_change_and_older_pi_do_not_receive_owner_commands(environment,info,code):
    e=environment;e.client.info.return_value=info;await e.call({"action":"stop"})
    assert e.errors[-1][1]==code;e.client.request.assert_not_awaited()


@pytest.mark.asyncio
async def test_unique_adoption_refreshes_entities_but_never_enables_controls(environment):
    e=environment;e.client.request.return_value={"adopted":True,"temperatureRegisters":{"chamber":301,"core":302}}
    payload={"action":"search-sample","search":"a"*32,"display":"−2,2","adopt":True}
    await e.call(payload)
    e.client.request.assert_awaited_once_with("POST","maintenance",{**payload,"display":"-2.2"})
    e.coordinator.async_request_refresh.assert_awaited_once()
    assert e.entry.data=={"token":"private_fixture_token"}


@pytest.mark.asyncio
@pytest.mark.parametrize("kind,code",[("DrevosAuthError","gateway_auth"),("DrevosRejectedError","busy"),("DrevosError","request_failed")])
async def test_failures_hide_private_details_and_never_repeat_actions(environment,kind,code):
    e=environment;e.client.request.side_effect=getattr(e.api,kind)("private_fixture_token")
    await e.call({"action":"stop"})
    assert e.client.request.await_count==1 and e.errors[-1][1]==code
    assert "private_fixture_token" not in str(e.errors)


def test_registration_once_and_complete_comparison_validation(environment):
    e=environment;e.handler.async_setup_maintenance(e.hass);e.handler.async_setup_maintenance(e.hass)
    assert len(e.registrations)==1
    checks={key:{"status":"unknown","display":""} for key in e.handler.FIELDS}
    payload={"action":"verification-save","snapshot":"b"*32,"checks":checks}
    result=e.handler.validate_payload(payload)
    checks["rauch_soll"]["display"]="changed after validation"
    assert result["checks"]["rauch_soll"]["display"]==""
