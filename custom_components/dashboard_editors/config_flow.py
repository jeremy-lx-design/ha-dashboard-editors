"""Config and options flows for Dashboard Editors."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
)

from .const import CONF_EDITORS, DOMAIN


class DashboardEditorsConfigFlow(ConfigFlow, domain=DOMAIN):
    """Add the integration; editors are chosen in its options."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(title="Dashboard Editors", data={}, options={CONF_EDITORS: {}})
        return self.async_show_form(step_id="user")

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        return DashboardEditorsOptionsFlow()


class DashboardEditorsOptionsFlow(OptionsFlow):
    """Pick a dashboard, then the users who may edit it."""

    def __init__(self) -> None:
        self._url_path: str | None = None

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            self._url_path = user_input["dashboard"]
            return await self.async_step_users()
        editors = self.config_entry.options.get(CONF_EDITORS, {})
        names = await self._user_names()
        options = []
        for url_path, dash in sorted(self.hass.data[LOVELACE_DATA].dashboards.items(), key=lambda i: i[0] or ""):
            if url_path is None or dash.mode != MODE_STORAGE:
                continue
            title = (dash.config or {}).get("title") or url_path
            who = ", ".join(names.get(u, "?") for u in editors.get(url_path, []))
            label = f"{title} ({url_path})" + (f": {who}" if who else "")
            options.append(SelectOptionDict(value=url_path, label=label))
        if not options:
            return self.async_abort(reason="no_dashboards")
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required("dashboard"): SelectSelector(
                        SelectSelectorConfig(options=options, mode=SelectSelectorMode.LIST)
                    )
                }
            ),
        )

    async def async_step_users(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        editors = dict(self.config_entry.options.get(CONF_EDITORS, {}))
        if user_input is not None:
            if user_input["users"]:
                editors[self._url_path] = list(user_input["users"])
            else:
                editors.pop(self._url_path, None)
            return self.async_create_entry(data={**self.config_entry.options, CONF_EDITORS: editors})
        names = await self._user_names()
        return self.async_show_form(
            step_id="users",
            description_placeholders={"dashboard": self._url_path},
            data_schema=vol.Schema(
                {
                    vol.Optional("users", default=[u for u in editors.get(self._url_path, []) if u in names]): SelectSelector(
                        SelectSelectorConfig(
                            options=[SelectOptionDict(value=k, label=v) for k, v in sorted(names.items(), key=lambda i: i[1].lower())],
                            multiple=True,
                            mode=SelectSelectorMode.LIST,
                        )
                    )
                }
            ),
        )

    async def _user_names(self) -> dict[str, str]:
        """Active people who are not administrators (they can already edit everything)."""
        return {
            u.id: u.name or u.id
            for u in await self.hass.auth.async_get_users()
            if u.is_active and not u.system_generated and not u.is_admin
        }
