"""Shared device identity and availability."""
import re

from homeassistant.helpers.entity import DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DOMAIN


class DrevosEntity(CoordinatorEntity):
    _attr_has_entity_name = True

    def __init__(self, coordinator, key, control=False):
        super().__init__(coordinator)
        self.key = key
        self.control = control
        self._attr_unique_id = coordinator.info["id"] + "_" + key
        self._attr_translation_key = key
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, coordinator.info["id"])}, name=coordinator.info["name"],
            manufacturer="Drevos", model="FX3U profile v1 (community integration)",
            sw_version=coordinator.info["version"],
        )

    @property
    def available(self):
        data = self.coordinator.data or {}
        return (super().available and data.get("available", False)
                and (not self.control or data.get("controls_available", False)))

    @property
    def extra_state_attributes(self):
        attributes = {"drevos_key": self.key, "drevos_gateway_id": self.coordinator.info["id"],
                      "drevos_device_name": self.coordinator.info["name"]}
        if self.key == "kammertemperatur_soll":
            data = self.coordinator.data or {}
            supported = (type(self.coordinator.info.get("thermal_version")) is int
                         and self.coordinator.info["thermal_version"] == 1)
            extended = (supported and data.get("thermal_mode") == "extended"
                        and data.get("chamber_max_c") == 150
                        and isinstance(data.get("thermal_revision"), str)
                        and re.fullmatch(r"[a-f0-9]{32}", data["thermal_revision"]) is not None)
            attributes.update(drevos_thermal_supported=supported,
                              drevos_thermal_mode="extended" if extended else "standard",
                              drevos_chamber_max_c=150 if extended else 120,
                              drevos_thermal_revision=data.get("thermal_revision", "") if extended else "")
        return attributes
