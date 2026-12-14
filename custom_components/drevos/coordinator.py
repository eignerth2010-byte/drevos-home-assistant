"""One coordinated update for every entity; stale states become unavailable."""
from datetime import timedelta

from homeassistant.exceptions import ConfigEntryAuthFailed, HomeAssistantError
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .api import DrevosAuthError, DrevosBusyError, DrevosError, DrevosRejectedError
from .const import DOMAIN


class DrevosCoordinator(DataUpdateCoordinator):
    def __init__(self, hass, entry, client, info):
        import logging
        super().__init__(hass, logging.getLogger(__name__), config_entry=entry,
                         name="Drevos", update_interval=timedelta(seconds=5))
        self.client = client
        self.info = info

    async def _async_update_data(self):
        try:
            return await self.client.state()
        except DrevosAuthError:
            # A local token can be changed in Reconfigure without leaking it in diagnostics.
            raise ConfigEntryAuthFailed("Gateway authentication failed") from None
        except DrevosError:
            raise UpdateFailed("Drevos gateway unavailable") from None

    async def command(self, name, value):
        # A regular HA service/automation cannot supply the interactive proofs.
        # The gateway independently enforces this against races and old clients.
        if (self.data or {}).get("thermal_mode") == "extended" and (
                name == "kammertemperatur_soll" or name == "heizelement" and str(value) == "ON"):
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="thermal_confirmation_required"
            )
        try:
            data = await self.client.command(name, value)
            self.async_set_updated_data(data)
        except DrevosBusyError:
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="command_busy"
            ) from None
        except DrevosRejectedError:
            await self.async_request_refresh()
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="command_rejected"
            ) from None
        except DrevosError:
            await self.async_request_refresh()
            raise HomeAssistantError(
                translation_domain=DOMAIN, translation_key="command_failed"
            ) from None
