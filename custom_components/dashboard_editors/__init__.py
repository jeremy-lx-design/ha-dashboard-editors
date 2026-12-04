"""Dashboard Editors: let chosen non-admin users edit chosen dashboards.

Home Assistant only lets administrators save dashboards. This integration adds
websocket commands that any signed-in user may call, but which only read or
write the storage dashboards an administrator assigned to that user, plus a
sidebar panel that uses them.
"""

from __future__ import annotations

import hashlib
import json
import logging
from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.const import (
    LOVELACE_DATA,
    MODE_STORAGE,
    ConfigNotFound,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .const import (
    CONF_EDITORS,
    DOMAIN,
    MAX_CONFIG_BYTES,
    PANEL_COMPONENT,
    PANEL_URL_PATH,
    STATIC_URL,
)

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

FRONTEND_DIR = Path(__file__).parent / "frontend"
VERSION = json.loads((Path(__file__).parent / "manifest.json").read_text())["version"]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the websocket commands and the panel's static files once."""
    websocket_api.async_register_command(hass, ws_list)
    websocket_api.async_register_command(hass, ws_get)
    websocket_api.async_register_command(hass, ws_save)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(STATIC_URL, str(FRONTEND_DIR), cache_headers=False)]
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Add the sidebar panel."""
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_URL_PATH,
        webcomponent_name=PANEL_COMPONENT,
        sidebar_title="Edit dashboards",
        sidebar_icon="mdi:view-dashboard-edit",
        module_url=f"{STATIC_URL}/panel.js?v={VERSION}",
        require_admin=False,
    )
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Remove the sidebar panel."""
    frontend.async_remove_panel(hass, PANEL_URL_PATH)
    return True


# ---- permissions -------------------------------------------------------------


def _editors(hass: HomeAssistant) -> dict[str, list[str]]:
    # read on every request, so option changes apply at once
    entries = hass.config_entries.async_entries(DOMAIN)
    if not entries:
        return {}
    return entries[0].options.get(CONF_EDITORS, {})


def _storage_dashboards(hass: HomeAssistant) -> dict[str, Any]:
    """Storage-mode dashboards other than the default one, by url_path."""
    return {
        url_path: dash
        for url_path, dash in hass.data[LOVELACE_DATA].dashboards.items()
        if url_path is not None and dash.mode == MODE_STORAGE
    }


@callback
def _allowed(hass: HomeAssistant, connection: websocket_api.ActiveConnection) -> dict[str, Any]:
    """Dashboards the connected user may edit."""
    dashboards = _storage_dashboards(hass)
    user = connection.user
    if user.is_admin:
        return dashboards
    editors = _editors(hass)
    return {
        url_path: dash
        for url_path, dash in dashboards.items()
        if user.id in editors.get(url_path, [])
    }


def _hash(config: Any) -> str:
    return hashlib.sha256(
        json.dumps(config, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()[:16]


async def _load(dash: Any) -> dict[str, Any] | None:
    try:
        return await dash.async_load(False)
    except ConfigNotFound:
        return None


# ---- websocket commands --------------------------------------------------------


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/list"})
@callback
def ws_list(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """List the dashboards the user may edit."""
    connection.send_result(
        msg["id"],
        [
            {
                "url_path": url_path,
                "title": (dash.config or {}).get("title") or url_path,
                "icon": (dash.config or {}).get("icon"),
            }
            for url_path, dash in sorted(_allowed(hass, connection).items())
        ],
    )


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/get", vol.Required("url_path"): str}
)
@websocket_api.async_response
async def ws_get(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Return a dashboard's config and a hash of it for conflict detection."""
    dash = _allowed(hass, connection).get(msg["url_path"])
    if dash is None:
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Not allowed")
        return
    config = await _load(dash)
    connection.send_result(
        msg["id"], {"config": config, "hash": _hash(config)}
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save",
        vol.Required("url_path"): str,
        vol.Required("config"): dict,
        vol.Optional("hash"): str,
    }
)
@websocket_api.async_response
async def ws_save(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Save a dashboard the user may edit."""
    dash = _allowed(hass, connection).get(msg["url_path"])
    if dash is None:
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Not allowed")
        return
    config = msg["config"]
    if not isinstance(config.get("views"), list) or not all(
        isinstance(v, dict) for v in config["views"]
    ):
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "views must be a list of objects")
        return
    if len(json.dumps(config)) > MAX_CONFIG_BYTES:
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "Dashboard too large")
        return
    if "hash" in msg and msg["hash"] != _hash(await _load(dash)):
        connection.send_error(
            msg["id"], "conflict", "The dashboard changed since you opened it; reload it first"
        )
        return
    await dash.async_save(config)
    _LOGGER.info("Dashboard %s saved by %s", msg["url_path"], connection.user.name)
    connection.send_result(msg["id"], {"hash": _hash(config)})
