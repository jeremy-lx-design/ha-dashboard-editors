# Dashboard Editors for Home Assistant

Home Assistant only lets **administrators** change dashboards. This integration lets you hand
a specific dashboard to specific people, so they can edit it without becoming administrators
and without being able to change anything else.

Typical uses: a family member who wants to arrange their own wall tablet, a guest-room
dashboard, a kid's room panel.

## What it adds

- An **Edit dashboards** page in the sidebar, visible to everyone. Each person only sees the
  dashboards they were given. If they were given none, the page says so.
- On that page they can rename views, add, move and remove sections and tiles, rename
  tiles, and choose what a tap does (turn on/off, details, nothing, or run a scene or
  routine).
- Nobody needs to know entity IDs: things are picked from a list grouped by room, with
  plain names ("Light", "Blind", "Speaker / TV"), their current state, filters (Lights,
  Switches, Scenes...) and a search by name or room. An **Advanced (JSON)** mode edits the whole dashboard for
  anything else. Cards it doesn't know are kept as they are.
- Saves go through Home Assistant's own dashboard storage, so open dashboards update at once.

Administrators keep editing dashboards the normal way and can also use the page.

## Install

**HACS:** add this repository as a custom repository (type *Integration*), install
*Dashboard Editors*, then restart Home Assistant.

**Manually:** copy `custom_components/dashboard_editors` into your `config/custom_components/`
folder and restart Home Assistant.

Then go to **Settings › Devices & services › Add integration › Dashboard Editors**.

## Choose who may edit what

**Settings › Devices & services › Dashboard Editors › Configure**, pick a dashboard, then tick
the people who may edit it. Run it again for each dashboard. Untick everyone to take the
right away. Changes apply immediately.

Only dashboards created in the UI (*storage* mode) can be shared; YAML dashboards and the
default *Overview* are not offered. Only non-administrator, non-system users are listed.

## Security

- Every request is checked on the server against the list you configured; the page itself
  grants nothing.
- A user can only read and save the dashboards assigned to them. They cannot create, delete
  or rename dashboards, change who has access, or touch any other setting.
- A dashboard is only configuration: an editor can place any entity on it, but what that
  entity can do is still limited by what that user is already allowed to do in Home
  Assistant. Note that Home Assistant does not restrict which entities a non-admin can see
  or control, with or without this integration.
- Saves are refused when the dashboard changed since the editor opened it, so two people
  don't overwrite each other.
- Each save is logged at `info` level with the user's name.

## Websocket API

For your own tools, any signed-in user can call:

| type | fields | returns |
| --- | --- | --- |
| `dashboard_editors/list` | | `[{url_path, title, icon}]` that the user may edit |
| `dashboard_editors/get` | `url_path` | `{config, hash}` |
| `dashboard_editors/save` | `url_path`, `config`, optional `hash` | `{hash}`; error `conflict` if `hash` is stale |

## License

MIT
