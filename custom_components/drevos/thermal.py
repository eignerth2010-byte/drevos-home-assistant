"""Non-persistent admin proxy for explicit extended-temperature confirmations."""
import re

try:
    import probatio as vol
except ImportError:
    import voluptuous as vol
from homeassistant.components import websocket_api

from .api import DrevosAuthError, DrevosBusyError, DrevosError, DrevosRejectedError
from .const import DOMAIN, PROFILE


def opaque(value):
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{32}", value) is not None


def protected_command(payload):
    name, value = payload.get("name"), payload.get("value")
    if name == "heizelement" and value == "ON":
        return
    if (name == "kammertemperatur_soll" and isinstance(value, str)
            and re.fullmatch(r"0|[1-9]\d{0,2}", value) and int(value) <= 150):
        return
    raise ValueError("Invalid protected command")


def validate_payload(payload):
    if not isinstance(payload, dict):
        raise TypeError("Invalid thermal request")
    action = payload.get("action")
    if action == "status" and set(payload) == {"action"}:
        return payload.copy()
    if action == "mode":
        if set(payload) == {"action", "mode"} and payload["mode"] == "standard":
            return payload.copy()
        if (set(payload) == {"action", "mode", "model", "sealConfirmed", "manufacturerConditionsConfirmed"}
                and payload["mode"] == "extended" and payload["model"] in ("smart20", "smart30", "smart50")
                and payload["sealConfirmed"] is True and payload["manufacturerConditionsConfirmed"] is True):
            return payload.copy()
    if action == "prepare" and set(payload) == {"action", "name", "value"}:
        protected_command(payload)
        return payload.copy()
    if (action == "confirm" and set(payload) == {"action", "ticket", "stage"}
            and opaque(payload["ticket"]) and type(payload["stage"]) is int and payload["stage"] in (1, 2)):
        return payload.copy()
    if (action == "execute" and set(payload) == {"action", "name", "value", "thermalAuthorization"}
            and opaque(payload["thermalAuthorization"])):
        protected_command(payload)
        return payload.copy()
    raise ValueError("Invalid thermal request")


def async_setup_thermal(hass):
    data = hass.data.setdefault(DOMAIN, {})
    if not data.get("thermal_registered"):
        websocket_api.async_register_command(hass, websocket_thermal)
        data["thermal_registered"] = True


@websocket_api.websocket_command({
    "type": "drevos/thermal",
    vol.Required("gateway_id"): str,
    vol.Required("payload"): dict,
})
@websocket_api.async_response
async def websocket_thermal(hass, connection, message):
    """Never put short-lived proof tokens in entities, entry data or events."""
    user = connection.user
    if user is None or not user.is_admin or not user.is_active:
        connection.send_error(message["id"], "unauthorized", "Administrator access required")
        return
    try:
        payload = validate_payload(message["payload"])
    except (ValueError, TypeError, OverflowError):
        connection.send_error(message["id"], "invalid_request", "Invalid thermal request")
        return
    entries = [entry for entry in hass.config_entries.async_entries(DOMAIN)
               if entry.unique_id == message["gateway_id"] and entry.disabled_by is None]
    coordinator = getattr(entries[0], "runtime_data", None) if len(entries) == 1 else None
    if coordinator is None:
        connection.send_error(message["id"], "not_ready", "Drevos gateway is not loaded")
        return
    client = coordinator.client
    try:
        info = await client.info()
        if info.get("id") != entries[0].unique_id or info.get("profile") != PROFILE:
            connection.send_error(message["id"], "wrong_gateway", "Gateway identity changed")
            return
        if type(info.get("thermal_version")) is not int or info["thermal_version"] != 1:
            connection.send_error(message["id"], "pi_update_required", "Update the Drevos Pi software")
            return
        if payload["action"] == "execute":
            result = await client.command(payload["name"], payload["value"],
                                          thermal_authorization=payload["thermalAuthorization"])
            coordinator.async_set_updated_data(result)
        else:
            result = await client.request("GET", "thermal") if payload["action"] == "status" else await client.request("POST", "thermal", payload)
            if payload["action"] == "mode":
                coordinator.info = info
                await coordinator.async_request_refresh()
        connection.send_result(message["id"], result)
    except DrevosAuthError:
        connection.send_error(message["id"], "gateway_auth", "Gateway authentication failed")
    except (DrevosBusyError, DrevosRejectedError):
        connection.send_error(message["id"], "rejected", "Gateway refused request; refresh status and check the oven")
    except DrevosError:
        connection.send_error(message["id"], "request_failed", "Request outcome uncertain; refresh status before repeating")
