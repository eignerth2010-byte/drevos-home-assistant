"""Admin-only, non-persistent proxy to the Pi's bounded owner API (MIT)."""
import json
import re

try:
    import probatio as vol
except ImportError:
    import voluptuous as vol
from homeassistant.components import websocket_api

from .api import DrevosAuthError, DrevosError, DrevosRejectedError
from .const import DOMAIN, PROFILE

FIELDS = (
    "kammertemperatur", "kerntemperatur", "kammertemperatur_soll", "kerntemperatur_ziel",
    "rauch_soll", "timer_dauer", "timer_restzeit", "timer_laufzeit", "heizung_freigabe",
    "rauch_freigabe", "konvektion", "luefter", "timer_laeuft", "automatik", "fahrenheit",
)
SIMPLE = {"status", "stop", "verification-read", "verification-report"}


def validate_payload(payload):
    """Accept only owner actions; never accept URLs, serial writes or shell commands."""
    if not isinstance(payload, dict) or len(json.dumps(payload, allow_nan=False).encode()) > 6500:
        raise ValueError("Invalid maintenance request")
    action = payload.get("action")
    if action in SIMPLE and set(payload) == {"action"}:
        return payload.copy()
    if (action == "start" and set(payload) == {"action", "grant", "duration"}
            and payload["grant"] == "full-system-access" and type(payload["duration"]) is int
            and payload["duration"] == 900):
        return payload.copy()
    if action == "search-start" and set(payload) == {"action", "channel"} and payload["channel"] in ("chamber", "core"):
        return payload.copy()
    if (action == "search-sample" and set(payload) == {"action", "search", "display", "adopt"}
            and isinstance(payload["search"], str) and re.fullmatch(r"[a-f0-9]{32}", payload["search"])
            and payload["adopt"] is True and isinstance(payload["display"], str)):
        text = payload["display"].strip().replace(",", ".").replace("−", "-")
        if re.fullmatch(r"-?\d{1,3}(?:\.\d)?", text) and -100 <= float(text) <= 250:
            return {**payload, "display": text}
    if (action == "verification-save" and set(payload) == {"action", "snapshot", "checks"}
            and isinstance(payload["snapshot"], str) and re.fullmatch(r"[a-f0-9]{32}", payload["snapshot"])
            and isinstance(payload["checks"], dict) and set(payload["checks"]) == set(FIELDS)):
        for check in payload["checks"].values():
            if (not isinstance(check, dict) or set(check) != {"status", "display"}
                    or check["status"] not in ("correct", "different", "unknown")
                    or not isinstance(check["display"], str) or len(check["display"]) > 64
                    or any(ord(c) < 32 for c in check["display"])):
                raise ValueError("Invalid comparison")
        return json.loads(json.dumps(payload))
    raise ValueError("Unsupported maintenance action")


def async_setup_maintenance(hass):
    """Register once. No entity, service event, recorder state or code storage."""
    data = hass.data.setdefault(DOMAIN, {})
    if not data.get("maintenance_registered"):
        websocket_api.async_register_command(hass, websocket_maintenance)
        data["maintenance_registered"] = True


@websocket_api.websocket_command({
    "type": "drevos/maintenance",
    vol.Required("gateway_id"): str,
    vol.Required("payload"): dict,
})
@websocket_api.async_response
async def websocket_maintenance(hass, connection, message):
    """Every operation, including reading a private code, requires an active admin."""
    user = connection.user
    if user is None or not user.is_admin or not user.is_active:
        connection.send_error(message["id"], "unauthorized", "Administrator access required")
        return
    try:
        payload = validate_payload(message["payload"])
    except (ValueError, TypeError, OverflowError):
        connection.send_error(message["id"], "invalid_request", "Invalid maintenance request")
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
        if info.get("diagnostics_version") != 1:
            connection.send_error(message["id"], "pi_update_required", "Update the Drevos Pi software")
            return
        # Stop and status stay reachable while a slower comparison is in flight.
        if payload["action"] == "status":
            result = await client.request("GET", "maintenance")
        else:
            result = await client.request("POST", "maintenance", payload)
        if result.get("adopted") is True:
            coordinator.info = info
            await coordinator.async_request_refresh()
        connection.send_result(message["id"], result)
    except DrevosAuthError:
        connection.send_error(message["id"], "gateway_auth", "Gateway authentication failed")
    except DrevosRejectedError:
        connection.send_error(message["id"], "busy", "Gateway busy; request was not retried")
    except DrevosError:
        connection.send_error(message["id"], "request_failed", "Request outcome uncertain; refresh status before repeating")
