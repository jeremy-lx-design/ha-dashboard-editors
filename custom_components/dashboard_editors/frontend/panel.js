// Dashboard Editors panel: edit the dashboards an administrator shared with you.
// Plain web component, no build step. Talks to the dashboard_editors/* websocket commands.

const TAP = [
  ["", "Default"],
  ["toggle", "Turn on / off"],
  ["more-info", "Show details"],
  ["none", "Do nothing"],
  ["run", "Run a scene or routine"],
];
// What things are called for people who don't know entity domains.
const KINDS = {
  light: "Light", switch: "Switch", input_boolean: "Switch", fan: "Fan", cover: "Blind / cover", climate: "Heating / AC",
  media_player: "Speaker / TV", lock: "Lock", scene: "Scene", script: "Routine", button: "Button", input_button: "Button",
  vacuum: "Vacuum", humidifier: "Humidifier", water_heater: "Water heater", valve: "Valve", siren: "Siren",
  sensor: "Sensor", binary_sensor: "Sensor", camera: "Camera", automation: "Automation", person: "Person",
  weather: "Weather", remote: "Remote", alarm_control_panel: "Alarm", number: "Setting", select: "Setting", input_number: "Setting",
};
// Filter chips in the picker: label, domains (null = everything)
const GROUPS = [
  ["Lights", ["light"]],
  ["Switches", ["switch", "input_boolean"]],
  ["Scenes", ["scene"]],
  ["Routines", ["script"]],
  ["Heating & AC", ["climate", "fan", "humidifier", "water_heater"]],
  ["Blinds", ["cover", "valve"]],
  ["Speakers & TVs", ["media_player"]],
  ["Locks", ["lock", "alarm_control_panel"]],
  ["Sensors", ["sensor", "binary_sensor", "weather"]],
  ["Everything", null],
];
const DOMAIN_ICON = {
  light: "mdi:lightbulb", switch: "mdi:toggle-switch", input_boolean: "mdi:toggle-switch", fan: "mdi:fan", cover: "mdi:blinds",
  climate: "mdi:thermostat", media_player: "mdi:speaker", lock: "mdi:lock", scene: "mdi:palette", script: "mdi:script-text",
  button: "mdi:gesture-tap-button", sensor: "mdi:eye", binary_sensor: "mdi:checkbox-blank-circle-outline", vacuum: "mdi:robot-vacuum",
};
const domainOf = (id) => String(id || "").split(".")[0];

const ENTITY_CARDS = new Set(["tile", "entity", "button", "light", "thermostat", "media-control", "sensor", "gauge"]);

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const clone = (o) => JSON.parse(JSON.stringify(o));

class DashboardEditorsPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._list = null; // [{url_path, title}]
    this._dash = null; // url_path being edited
    this._config = null; // working copy
    this._hash = null;
    this._dirty = false;
    this._json = false; // advanced JSON mode
    this._msg = "";
    this._pick = null; // open picker: {mode: "set"|"add"|"target", v, s, c, group, q}
    this._onBeforeUnload = (e) => {
      if (this._dirty) e.preventDefault();
    };
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._loadList();
    if (this._menu) this._menu.hass = hass;
  }

  set narrow(v) {
    this._narrow = v;
    if (this._menu) this._menu.narrow = v;
  }

  connectedCallback() {
    window.addEventListener("beforeunload", this._onBeforeUnload);
  }

  disconnectedCallback() {
    window.removeEventListener("beforeunload", this._onBeforeUnload);
  }

  // ---- data -------------------------------------------------------------------

  async _loadList() {
    try {
      this._list = await this._hass.callWS({ type: "dashboard_editors/list" });
    } catch (e) {
      this._list = [];
      this._msg = `Could not list dashboards: ${e.message || e.code}`;
    }
    if (this._list.length === 1) return this._open(this._list[0].url_path);
    this._render();
  }

  async _open(url_path) {
    if (this._dirty && !confirm("Discard your unsaved changes?")) return;
    try {
      const r = await this._hass.callWS({ type: "dashboard_editors/get", url_path });
      this._dash = url_path;
      this._config = r.config ? clone(r.config) : { views: [{ title: "Home", type: "sections", sections: [] }] };
      this._hash = r.hash;
      this._dirty = false;
      this._msg = "";
    } catch (e) {
      this._msg = `Could not open ${url_path}: ${e.message || e.code}`;
    }
    this._render();
  }

  async _save() {
    if (this._json) {
      try {
        this._config = JSON.parse(this.shadowRoot.getElementById("json").value);
      } catch (e) {
        this._msg = `The JSON is not valid: ${e.message}`;
        return this._render();
      }
    }
    try {
      const r = await this._hass.callWS({ type: "dashboard_editors/save", url_path: this._dash, config: this._config, hash: this._hash });
      this._hash = r.hash;
      this._dirty = false;
      this._msg = "Saved.";
    } catch (e) {
      this._msg = `Not saved: ${e.message || e.code}`;
    }
    this._render();
  }

  _changed(rerender = true) {
    this._dirty = true;
    this._msg = "";
    if (rerender) this._render();
    else this._updateBar();
  }

  // ---- model helpers ----------------------------------------------------------

  // Sections of a view as {heading card or null, cards[]} references into the config.
  _sections(view) {
    if (view.type === "sections") {
      view.sections = view.sections || [];
      return view.sections.map((s) => {
        s.cards = s.cards || [];
        return s;
      });
    }
    view.cards = view.cards || [];
    return [{ cards: view.cards, _classic: true }];
  }

  _tapKind(card) {
    const a = card.tap_action;
    if (!a) return "";
    if (a.action === "perform-action" || a.action === "call-service") {
      const svc = a.perform_action || a.service || "";
      return /^(script|scene)\.[a-z0-9_]+$/.test(svc) || /^(script|scene)\.turn_on$/.test(svc) ? "run" : "custom";
    }
    return TAP.some(([k]) => k === a.action) ? a.action : "custom";
  }

  _tapTarget(card) {
    const a = card.tap_action || {};
    const svc = a.perform_action || a.service || "";
    if (/^(script|scene)\.turn_on$/.test(svc)) return (a.target || a.data || {}).entity_id || "";
    return svc;
  }

  _setTap(card, kind, target) {
    delete card.icon_tap_action;
    if (kind === "") delete card.tap_action;
    else if (kind === "run") {
      // scripts are services of their own; scenes are activated with scene.turn_on
      card.tap_action = /^scene\./.test(target || "")
        ? { action: "perform-action", perform_action: "scene.turn_on", target: { entity_id: target } }
        : { action: "perform-action", perform_action: target || "" };
      card.icon_tap_action = clone(card.tap_action); // tiles have a separate icon tap
    } else card.tap_action = { action: kind };
  }

  // ---- rendering --------------------------------------------------------------

  _render() {
    const root = this.shadowRoot;
    root.innerHTML = `<style>${CSS}</style>
      <div class="toolbar"><span id="menu"></span><div class="title">Edit dashboards</div></div>
      <div class="content">${this._body()}</div>
      ${this._pick ? this._pickerHtml() : ""}`;
    if (customElements.get("ha-menu-button")) {
      this._menu = document.createElement("ha-menu-button");
      this._menu.hass = this._hass;
      this._menu.narrow = this._narrow;
      root.getElementById("menu").appendChild(this._menu);
    }
    this._bind();
    this._icons(root);
    if (this._pick) {
      this._fillPicker();
      const q = root.getElementById("pick-q");
      q.addEventListener("input", () => {
        this._pick.q = q.value;
        this._fillPicker();
      });
      if (!matchMedia("(pointer: coarse)").matches) q.focus(); // no surprise keyboard on phones
    }
  }

  _body() {
    if (!this._list) return `<p class="muted">Loading…</p>`;
    const msg = this._msg ? `<div class="msg">${esc(this._msg)}</div>` : "";
    if (!this._list.length) return `${msg}<p>No dashboards have been shared with you for editing. Ask an administrator to add you in <b>Settings › Devices &amp; services › Dashboard Editors › Configure</b>.</p>`;
    const pick =
      this._list.length > 1
        ? `<div class="picker">${this._list.map((d) => `<button class="chip ${d.url_path === this._dash ? "on" : ""}" data-open="${esc(d.url_path)}">${esc(d.title)}</button>`).join("")}</div>`
        : "";
    if (!this._config) return pick + msg;
    const bar = `<div class="bar">
        <button class="primary" data-act="save">Save</button>
        <button data-act="revert">Discard changes</button>
        <a href="/${esc(this._dash)}" target="_top">Open dashboard</a>
        <label class="adv"><input type="checkbox" data-act="json" ${this._json ? "checked" : ""}> Advanced (JSON)</label>
        <span id="state" class="muted">${this._dirty ? "Unsaved changes" : ""}</span>
      </div>`;
    const edit = this._json
      ? `<textarea id="json" spellcheck="false">${esc(JSON.stringify(this._config, null, 2))}</textarea>`
      : (this._config.views || []).map((v, vi) => this._view(v, vi)).join("");
    return pick + bar + msg + edit;
  }

  _view(view, vi) {
    const secs = this._sections(view);
    const classic = view.type !== "sections";
    return `<div class="view">
      <div class="row head"><span class="lbl">View</span>
        <input data-path="v${vi}" data-field="title" value="${esc(view.title)}" placeholder="View name"></div>
      ${secs.map((s, si) => this._section(s, vi, si, secs.length, classic)).join("")}
      ${classic ? "" : `<button data-act="add-section" data-v="${vi}">+ Add section</button>`}
    </div>`;
  }

  _section(sec, vi, si, n, classic) {
    const head = sec.cards[0] && sec.cards[0].type === "heading" ? sec.cards[0] : null;
    const cards = sec.cards.map((c, ci) => (c === head ? "" : this._card(c, vi, si, ci, sec.cards.length, ci === 0 || sec.cards[ci - 1] === head))).join("");
    const at = `data-v="${vi}" data-s="${si}"`;
    return `<div class="section">
      ${
        classic
          ? ""
          : `<div class="row head"><span class="lbl">Section</span>
        <input ${at} data-field="heading" value="${esc(head ? head.heading : "")}" placeholder="Heading (optional)">
        <span class="tools">
          <button class="icon" title="Move up" data-act="sec-up" ${at} ${si === 0 ? "disabled" : ""}>▲</button>
          <button class="icon" title="Move down" data-act="sec-down" ${at} ${si === n - 1 ? "disabled" : ""}>▼</button>
          <button class="icon" title="Remove section" data-act="sec-del" ${at}>✕</button>
        </span></div>`
      }
      ${cards || `<p class="muted">No cards yet.</p>`}
      <button data-act="add-card" ${at}>+ Add a light, switch or other thing</button>
    </div>`;
  }

  _card(card, vi, si, ci, n, first) {
    const at = `data-v="${vi}" data-s="${si}" data-c="${ci}"`;
    const tools = `<span class="tools">
        <button class="icon" title="Move up" data-act="up" ${at} ${first ? "disabled" : ""}>▲</button>
        <button class="icon" title="Move down" data-act="down" ${at} ${ci === n - 1 ? "disabled" : ""}>▼</button>
        <button class="icon" title="Remove" data-act="del" ${at}>✕</button></span>`;
    if (!ENTITY_CARDS.has(card.type) || !("entity" in card)) {
      return `<div class="card other"><span>${esc(card.type || "card")} card <span class="muted">(edit in Advanced)</span></span>${tools}</div>`;
    }
    const st = this._hass.states[card.entity];
    const kind = this._tapKind(card);
    const tapOpts = TAP.map(([k, l]) => `<option value="${k}" ${k === kind ? "selected" : ""}>${l}</option>`).join("");
    const custom = kind === "custom" ? `<option value="custom" selected>Custom (kept)</option>` : "";
    return `<div class="card">
      <div class="grid">
        <label class="wide">Controls<button class="pickbtn" data-act="pick" ${at}>${this._thingHtml(card.entity)}</button></label>
        <label>Name on the tile<input ${at} data-field="name" value="${esc(card.name)}" placeholder="${esc(this._info(card.entity).name)}"></label>
        <label>Icon (optional)<input ${at} data-field="icon" value="${esc(card.icon)}" placeholder="Automatic"></label>
        <label>When tapped<select ${at} data-field="tap">${custom}${tapOpts}</select></label>
        ${kind === "run" ? `<label class="wide">Scene or routine to run<button class="pickbtn" data-act="pick-target" ${at}>${this._thingHtml(this._tapTarget(card))}</button></label>` : ""}
      </div>
      <div class="foot"><span class="muted">${st ? `Now: ${esc(this._stateText(st))}` : ""}</span>${tools}</div>
    </div>`;
  }

  // ---- friendly names and the picker ----------------------------------------

  // {name, area, kind, hidden, exists} for an entity, from what the frontend already knows.
  _info(id) {
    const h = this._hass;
    const st = h.states[id];
    const reg = (h.entities || {})[id] || {};
    const dev = reg.device_id ? (h.devices || {})[reg.device_id] : null;
    const areaId = reg.area_id || (dev && dev.area_id);
    const area = areaId && h.areas && h.areas[areaId] ? h.areas[areaId].name : "";
    let name = (st && st.attributes.friendly_name) || reg.name || id || "";
    // "Bedroom Big light" in the Bedroom reads better as "Big light"
    // ("Big light bathroom" too)
    const al = area.toLowerCase(), nl = name.toLowerCase();
    if (area && name.length > area.length + 1) {
      if (nl.startsWith(al + " ")) name = name.slice(area.length + 1);
      else if (nl.endsWith(" " + al)) name = name.slice(0, -area.length - 1);
    }
    const raw = domainOf(id).replace(/_/g, " ");
    const kind = KINDS[domainOf(id)] || raw.charAt(0).toUpperCase() + raw.slice(1);
    return { name, area, kind, hidden: !!(reg.hidden || reg.entity_category), exists: !!st };
  }

  _stateText(st) {
    const s = st.state;
    if (s === "unavailable") return "not reachable";
    if (s === "on" || s === "off") {
      const b = st.attributes.brightness;
      return s === "on" && b ? `on, ${Math.round((b * 100) / 255)}%` : s;
    }
    const u = st.attributes.unit_of_measurement;
    return u ? `${s} ${u}` : s.replace(/_/g, " ");
  }

  _thingHtml(id) {
    if (!id) return `<span class="ph">Choose…</span>`;
    const i = this._info(id);
    if (!i.exists) return `<span class="ph">Missing: ${esc(id)}</span>`;
    return `<span class="ic" data-icon-entity="${esc(id)}"></span><span class="tx"><b>${esc(i.name)}</b><small>${esc([i.area, i.kind].filter(Boolean).join(" · "))}</small></span>`;
  }

  _openPick(mode, ref) {
    const cur = mode === "set" ? ref.card.entity : "";
    const d = domainOf(cur);
    let group = GROUPS.findIndex(([, ds]) => ds && ds.includes(d));
    if (group < 0) group = 0;
    this._pick = { mode, v: +ref.d.v, s: +ref.d.s, c: ref.d.c === undefined ? -1 : +ref.d.c, group, q: "" };
    this._render();
  }

  _pickerHtml() {
    const p = this._pick;
    const title = p.mode === "add" ? "What should the tile control?" : p.mode === "target" ? "Which scene or routine?" : "Change what the tile controls";
    const chips =
      p.mode === "target"
        ? ""
        : `<div class="chips">${GROUPS.map(([l], i) => `<button class="chip ${i === p.group && !p.q ? "on" : ""}" data-group="${i}">${l}</button>`).join("")}</div>`;
    return `<div class="scrim" data-pick-close></div>
      <div class="dialog" role="dialog" aria-label="${esc(title)}">
        <div class="dhead"><b>${esc(title)}</b><button class="icon" data-pick-close title="Close">✕</button></div>
        <input id="pick-q" type="search" placeholder="Search by name or room" value="${esc(p.q)}" autocomplete="off">
        ${chips}
        <div id="pick-list" class="plist"></div>
      </div>`;
  }

  _fillPicker() {
    const p = this._pick;
    const box = this.shadowRoot.getElementById("pick-list");
    const q = p.q.trim().toLowerCase();
    // a search looks through everything; otherwise the chosen chip
    const domains = p.mode === "target" ? ["scene", "script"] : q ? null : GROUPS[p.group][1];
    const showHidden = !domains && !q; // "Everything" also lists hidden and diagnostic entities
    const rows = [];
    for (const id of Object.keys(this._hass.states)) {
      if (domains && !domains.includes(domainOf(id))) continue;
      const i = this._info(id);
      if (i.hidden && !showHidden) continue;
      if (q && !`${i.name} ${i.area} ${i.kind} ${id}`.toLowerCase().includes(q)) continue;
      rows.push({ id, ...i });
    }
    rows.sort((a, b) => (a.area || "￿").localeCompare(b.area || "￿") || a.name.localeCompare(b.name));
    let html = "",
      area = null;
    for (const r of rows.slice(0, 400)) {
      if (r.area !== area) {
        area = r.area;
        html += `<div class="parea">${esc(area || "Not in a room")}</div>`;
      }
      html += `<button class="prow" data-pick="${esc(r.id)}"><span class="ic" data-icon-entity="${esc(r.id)}"></span>
        <span class="tx"><b>${esc(r.name)}</b><small>${esc(r.kind)} · ${esc(this._stateText(this._hass.states[r.id]))}</small></span></button>`;
    }
    box.innerHTML = html || `<p class="muted">Nothing found${q ? ` for “${esc(p.q)}”` : ""}.</p>`;
    if (rows.length > 400) box.insertAdjacentHTML("beforeend", `<p class="muted">Showing 400 of ${rows.length}. Type to narrow it down.</p>`);
    this._icons(box);
    box.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => this._picked(b.dataset.pick)));
    this.shadowRoot.querySelectorAll(".chip[data-group]").forEach((c) => c.classList.toggle("on", !q && +c.dataset.group === p.group));
  }

  _picked(id) {
    const p = this._pick;
    const sec = this._sections(this._config.views[p.v])[p.s];
    if (p.mode === "add") sec.cards.push({ type: "tile", entity: id });
    else if (p.mode === "set") {
      const card = sec.cards[p.c];
      if (card.entity !== id) delete card.name; // the old name was for the old thing
      card.entity = id;
    } else this._setTap(sec.cards[p.c], "run", id);
    this._pick = null;
    this._changed(true);
  }

  // Real HA icons when the panel runs inside Home Assistant.
  _icons(root) {
    const stateIcon = customElements.get("ha-state-icon"),
      icon = customElements.get("ha-icon");
    root.querySelectorAll("[data-icon-entity]").forEach((el) => {
      const id = el.dataset.iconEntity;
      if (stateIcon) {
        const i = document.createElement("ha-state-icon");
        i.hass = this._hass;
        i.stateObj = this._hass.states[id];
        el.appendChild(i);
      } else if (icon) {
        const i = document.createElement("ha-icon");
        i.icon = DOMAIN_ICON[domainOf(id)] || "mdi:circle-medium";
        el.appendChild(i);
      }
    });
  }

  _updateBar() {
    const s = this.shadowRoot.getElementById("state");
    if (s) s.textContent = this._dirty ? "Unsaved changes" : "";
  }

  // ---- events -----------------------------------------------------------------

  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => this._open(b.dataset.open)));
    root.querySelectorAll("[data-act]").forEach((el) => el.addEventListener(el.type === "checkbox" ? "change" : "click", () => this._act(el)));
    root.querySelectorAll("[data-field]").forEach((el) => {
      el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => this._field(el, false));
      if (el.tagName !== "SELECT") el.addEventListener("change", () => this._field(el, true));
    });
    root.querySelectorAll("[data-pick-close]").forEach((b) =>
      b.addEventListener("click", () => {
        this._pick = null;
        this._render();
      })
    );
    root.querySelectorAll("[data-group]").forEach((b) =>
      b.addEventListener("click", () => {
        this._pick.group = +b.dataset.group;
        this._pick.q = "";
        this._render();
      })
    );
    const ta = root.getElementById("json");
    if (ta) ta.addEventListener("input", () => this._changed(false));
  }

  _ref(el) {
    const d = el.dataset;
    const view = this._config.views[+d.v];
    const sec = d.s !== undefined ? this._sections(view)[+d.s] : null;
    const card = sec && d.c !== undefined ? sec.cards[+d.c] : null;
    return { view, sec, card, d };
  }

  _field(el, committed) {
    const f = el.dataset.field;
    if (el.dataset.path) {
      const v = this._config.views[+el.dataset.path.slice(1)];
      if (el.value) v[f] = el.value;
      else delete v[f];
      return this._changed(false);
    }
    const { sec, card } = this._ref(el);
    const val = el.value.trim();
    if (f === "heading") {
      const head = sec.cards[0] && sec.cards[0].type === "heading" ? sec.cards[0] : null;
      if (val && head) head.heading = val;
      else if (val) sec.cards.unshift({ type: "heading", heading: val });
      else if (head && committed) sec.cards.shift();
      return this._changed(committed && !val && !!head);
    }
    if (f === "tap") {
      this._setTap(card, el.value, this._tapTarget(card));
      return this._changed(true);
    }
    if (f === "target") {
      this._setTap(card, "run", val);
      return this._changed(false);
    }
    if (val) card[f] = val;
    else if (f !== "entity") delete card[f];
    // the placeholder name and state line follow the entity once it is entered
    this._changed(committed && f === "entity");
  }

  _act(el) {
    const a = el.dataset.act;
    if (a === "save") return this._save();
    if (a === "revert") {
      this._dirty = false;
      return this._open(this._dash);
    }
    if (a === "json") {
      if (this._json) {
        try {
          this._config = JSON.parse(this.shadowRoot.getElementById("json").value);
        } catch (e) {
          el.checked = true;
          this._msg = `Fix the JSON first: ${e.message}`;
          return this._render();
        }
      }
      this._json = el.checked;
      return this._render();
    }
    const { view, sec, d } = this._ref(el);
    const swap = (arr, i, j) => {
      if (j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]];
    };
    const ci = +d.c,
      si = +d.s;
    switch (a) {
      case "add-section":
        view.sections = view.sections || [];
        view.sections.push({ type: "grid", cards: [{ type: "heading", heading: "New section" }] });
        break;
      case "sec-up":
        swap(view.sections, si, si - 1);
        break;
      case "sec-down":
        swap(view.sections, si, si + 1);
        break;
      case "sec-del":
        if (sec.cards.length > 1 && !confirm("Remove this section and its cards?")) return;
        view.sections.splice(si, 1);
        break;
      case "add-card":
        return this._openPick("add", this._ref(el));
      case "pick":
        return this._openPick("set", this._ref(el));
      case "pick-target":
        return this._openPick("target", this._ref(el));
      case "up":
        // never move above the section heading
        if (ci - 1 >= 0 && sec.cards[ci - 1].type !== "heading") swap(sec.cards, ci, ci - 1);
        break;
      case "down":
        swap(sec.cards, ci, ci + 1);
        break;
      case "del":
        sec.cards.splice(ci, 1);
        break;
      default:
        return;
    }
    this._changed(true);
  }
}

const CSS = `
:host { display:block; min-height:100vh; background:var(--primary-background-color); color:var(--primary-text-color);
  font-family:var(--paper-font-body1_-_font-family, Roboto, sans-serif); }
.toolbar { display:flex; align-items:center; height:56px; padding:0 12px; background:var(--app-header-background-color, var(--primary-color));
  color:var(--app-header-text-color, #fff); font-size:20px; }
.title { margin-left:8px; }
.content { max-width:900px; margin:0 auto; padding:16px; }
button { font:inherit; padding:6px 12px; border-radius:6px; border:1px solid var(--divider-color); background:var(--card-background-color);
  color:inherit; cursor:pointer; }
button:disabled { opacity:.35; cursor:default; }
button.primary { background:var(--primary-color); color:var(--text-primary-color, #fff); border-color:transparent; }
button.icon { padding:2px 8px; }
.chip.on { background:var(--primary-color); color:var(--text-primary-color, #fff); }
.picker { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
.bar { position:sticky; top:0; z-index:1; display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding:10px 0;
  background:var(--primary-background-color); }
.bar a { color:var(--primary-color); }
.adv { margin-left:auto; flex-direction:row; align-items:center; gap:6px; font-size:.9em; }
.msg { padding:10px 12px; margin:8px 0; border-radius:6px; background:var(--secondary-background-color); }
.muted { color:var(--secondary-text-color); font-size:.9em; }
.view { margin:12px 0 24px; }
.section { margin:12px 0; padding:12px; border-radius:12px; background:var(--card-background-color);
  box-shadow:var(--ha-card-box-shadow, 0 1px 3px rgba(0,0,0,.2)); }
.row { display:flex; align-items:center; gap:8px; margin-bottom:8px; }
.row input { flex:1; }
.lbl { font-weight:500; min-width:64px; }
.tools { display:flex; gap:4px; margin-left:auto; }
.card { margin:8px 0; padding:10px; border:1px solid var(--divider-color); border-radius:8px; }
.card.other { display:flex; align-items:center; }
.grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(180px, 1fr)); gap:8px; }
.foot { display:flex; align-items:center; margin-top:8px; }
label { display:flex; flex-direction:column; font-size:.85em; color:var(--secondary-text-color); gap:2px; }
input, select, textarea { font:inherit; font-size:15px; padding:6px 8px; border-radius:6px; border:1px solid var(--divider-color);
  background:var(--input-fill-color, var(--secondary-background-color)); color:var(--primary-text-color); min-width:0; }
.wide { grid-column:1 / -1; }
.pickbtn, .prow { display:flex; align-items:center; gap:10px; width:100%; text-align:left; padding:8px 10px; min-height:44px;
  background:var(--input-fill-color, var(--secondary-background-color)); }
.prow { background:none; border:none; border-radius:8px; }
.prow:hover, .prow:focus { background:var(--secondary-background-color); outline:none; }
.tx { display:flex; flex-direction:column; min-width:0; }
.tx b { font-weight:500; color:var(--primary-text-color); }
.tx small { color:var(--secondary-text-color); font-size:.85em; }
.ic { width:24px; display:flex; justify-content:center; color:var(--state-icon-color, var(--secondary-text-color)); flex:none; }
.ic:empty { display:none; }
.ph { color:var(--secondary-text-color); }
.scrim { position:fixed; inset:0; background:rgba(0,0,0,.4); z-index:10; }
.dialog { position:fixed; z-index:11; left:50%; top:5vh; transform:translateX(-50%); width:min(560px, calc(100vw - 24px)); max-height:90vh;
  display:flex; flex-direction:column; gap:10px; padding:14px; box-sizing:border-box; border-radius:14px;
  background:var(--card-background-color); box-shadow:0 8px 30px rgba(0,0,0,.35); }
.dhead { display:flex; align-items:center; justify-content:space-between; font-size:1.1em; }
.chips { display:flex; flex-wrap:wrap; gap:6px; }
.chip { padding:4px 10px; border-radius:16px; font-size:.9em; }
.plist { overflow-y:auto; min-height:120px; }
.parea { position:sticky; top:0; padding:8px 4px 4px; font-weight:500; font-size:.85em; text-transform:uppercase; letter-spacing:.04em;
  color:var(--secondary-text-color); background:var(--card-background-color); }
textarea { width:100%; box-sizing:border-box; min-height:70vh; font-family:monospace; font-size:13px; }
`;

customElements.define("dashboard-editors-panel", DashboardEditorsPanel);
