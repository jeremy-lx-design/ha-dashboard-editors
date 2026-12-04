"""Constants for Dashboard Editors."""

DOMAIN = "dashboard_editors"

PANEL_URL_PATH = "dashboard-editors"
PANEL_COMPONENT = "dashboard-editors-panel"
STATIC_URL = "/dashboard_editors_static"

# options: {"editors": {"<dashboard url_path>": ["<user id>", ...]}}
CONF_EDITORS = "editors"

# Largest dashboard config accepted from a non-admin, as JSON.
MAX_CONFIG_BYTES = 512 * 1024
