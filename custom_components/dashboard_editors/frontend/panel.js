// Dashboard Editors panel: edit the dashboards an administrator shared with you.
// Plain web component, no build step. Talks to the dashboard_editors/* websocket commands.

const TAP = [
  ["", "Default"],
  ["toggle", "Toggle"],
  ["more-info", "Show details"],
  ["none", "Do nothing"],
  ["run", "Run a script or scene"],
];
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
    this._entityCount = -1;
    this._onBeforeUnload = (e) => {
      if (this._dirty) e.preventDefault();
    };
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._loadList();
    const n = Object.keys(hass.states).length;
    if (n !== this._entityCount && this._list) {
      this._entityCount = n;
      this._fillEntities();
    }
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
      <datalist id="entities"></datalist>`;
    if (customElements.get("ha-menu-button")) {
      this._menu = document.createElement("ha-menu-button");
      this._menu.hass = this._hass;
      this._menu.narrow = this._narrow;
      root.getElementById("menu").appendChild(this._menu);
    }
    this._fillEntities();
    this._bind();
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
      <button data-act="add-card" ${at}>+ Add tile</button>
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
        <label>Entity<input list="entities" ${at} data-field="entity" value="${esc(card.entity)}" placeholder="light.kitchen"></label>
        <label>Name<input ${at} data-field="name" value="${esc(card.name)}" placeholder="${esc(st ? st.attributes.friendly_name : "")}"></label>
        <label>Icon<input ${at} data-field="icon" value="${esc(card.icon)}" placeholder="Automatic"></label>
        <label>When tapped<select ${at} data-field="tap">${custom}${tapOpts}</select></label>
        ${kind === "run" ? `<label>Script or scene<input list="entities" ${at} data-field="target" value="${esc(this._tapTarget(card))}" placeholder="script.goodnight"></label>` : ""}
      </div>
      <div class="foot"><span class="muted">${st ? `${esc(card.type)} · now ${esc(st.state)}` : card.entity ? "Unknown entity" : ""}</span>${tools}</div>
    </div>`;
  }

  _fillEntities() {
    const dl = this.shadowRoot.getElementById("entities");
    if (!dl || !this._hass) return;
    dl.innerHTML = Object.values(this._hass.states)
      .sort((a, b) => a.entity_id.localeCompare(b.entity_id))
      .map((s) => `<option value="${esc(s.entity_id)}">${esc(s.attributes.friendly_name || "")}</option>`)
      .join("");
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
        sec.cards.push({ type: "tile", entity: "" });
        break;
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
textarea { width:100%; box-sizing:border-box; min-height:70vh; font-family:monospace; font-size:13px; }
`;

customElements.define("dashboard-editors-panel", DashboardEditorsPanel);
