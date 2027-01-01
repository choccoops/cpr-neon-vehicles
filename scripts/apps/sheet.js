import { LANG, MODULE_ID, TEMPLATES } from "../constants.js";
import { api } from "../api.js";
import { trueOwner } from "../access.js";
import { Compat } from "../compat.js";
import { Items } from "../items.js";
import { Rolls } from "../rolls.js";
import { Settings } from "../settings.js";
import { gunSeatFor, isFullBody, isUpgrade, mountedSeat } from "../rules/aboard.js";
import { criticalToPilot, fitGlass, GLASS, typed } from "../rules/protection.js";
import { addTemplates, repairStore } from "../rules/templates.js";
import { driverOf, everyone, seatById } from "../rules/seats.js";
import { actorOf, esc, L, report, tell } from "../util.js";
import { read, seatViews } from "../store.js";
import { acting, buildContext } from "./context.js";
import { askNumber, confirm, myPeople, pick, seatWithCare } from "./dialogs.js";
import { SeatEditor } from "./seat-editor.js";
import { ConvertApp } from "./convert-app.js";
import { TemplatesApp } from "./templates-app.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const TABS = [
  ["crew", "fa-solid fa-people-group"], ["weapons", "fa-solid fa-gun"], ["cargo", "fa-solid fa-box-open"],
  ["upgrades", "fa-solid fa-microchip"], ["condition", "fa-solid fa-screwdriver-wrench"], ["about", "fa-solid fa-circle-info"]
];
const part = (name) => ({ template: `${TEMPLATES}/sheet/${name}.hbs`, scrollable: [""] });

/**
 * The vehicle sheet. It draws from context.js and writes one field at a time: there's no form to
 * submit, so a number an effect changed can't be saved as the base by editing something else.
 *
 * Buttons aren't switched off wholesale for people without ownership (Foundry's default): someone
 * aboard can roll and get out with OBSERVER. Each template leaves out what its viewer may not do.
 */
export class VehicleSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["neon-vehicles", "nveh-sheet"],
    position: { width: 720, height: 780 },
    window: { resizable: true, contentClasses: ["nveh-content"] },
    form: { submitOnChange: false, closeOnSubmit: false },
    actions: {
      portrait: act((s) => s.pickPortrait()),
      adopt: act((s) => api.adopt(s.actor)),
      center: act((s) => s.center()),
      convert: act(() => new ConvertApp().render({ force: true })),
      addSeat: act((s) => new SeatEditor({ vehicle: s.actor }).render({ force: true })),
      editSeat: act((s, t) => new SeatEditor({ vehicle: s.actor, seat: s.seat(t.dataset.seat) }).render({ force: true })),
      copySeat: act((s, t) => s.copySeat(t.dataset.seat)),
      deleteSeat: act((s, t) => s.deleteSeat(t.dataset.seat)),
      moveSeat: act((s, t) => s.shiftSeat(t.dataset.seat, Number(t.dataset.by))),
      saveTemplate: act((s, t) => s.saveTemplate(t.dataset.seat)),
      clearSeat: act((s, t) => s.clear(t.dataset.seat)),
      clearAll: act((s) => s.clear()),
      takeSeat: act((s, t) => s.takeSeat(t.dataset.seat)),
      seatSelected: act((s, t) => s.seatSelected(t.dataset.seat)),
      getOut: act((s, t) => api.leave(t.dataset.uuid, { vehicle: s.actor })),
      openPerson: act((s, t) => { actorOf(t.dataset.uuid)?.sheet.render(true); }),
      skill: act((s, t, ev) => api.rollSkill(t.dataset.person, t.dataset.skill, { vehicle: s.actor, event: ev })),
      fire: act((s, t, ev) => api.fire(t.dataset.person, t.dataset.itemId, { vehicle: s.actor, mode: t.dataset.mode, event: ev })),
      setMode: act((s, t) => Rolls.setMode(s.actor, s.item(t), t.dataset.mode)),
      reload: act((s, t) => api.reload(t.dataset.person, t.dataset.itemId, { vehicle: s.actor })),
      changeAmmo: act((s, t) => api.reload(t.dataset.person, t.dataset.itemId, { vehicle: s.actor, change: true })),
      glass: act((s, t) => s.changeGlass(t.dataset.seat, t.dataset.by)),
      openItem: act((s, t) => { s.item(t)?.sheet.render(true); }),
      openEffect: act((s, t) => { s.actor.effects.get(t.dataset.effectId)?.sheet.render(true); }),
      deleteItem: act((s, t) => s.deleteItem(s.item(t))),
      splitItem: act((s, t) => s.splitItem(s.item(t))),
      useItem: act((s, t) => s.item(t)?.snort?.()),
      plating: act((s, t) => Items.setPlating(s.actor, t.dataset.itemId, t.dataset.on === "1")),
      ablate: act((s, t) => Items.ablate(s.item(t), Number(t.dataset.by))),
      repairRoll: act((s, t, ev) => s.repairRoll(ev)),
      repairAll: act((s) => s.repairAll()),
      suitCritical: act((s) => s.suitCritical()),
      release: act((s) => s.release())
    }
  };

  static PARTS = {
    header: part("header"),
    tabs: { template: `${TEMPLATES}/sheet/tabs.hbs` },
    crew: part("crew"), weapons: part("weapons"), cargo: part("cargo"), upgrades: part("upgrades"), condition: part("condition"), about: part("about"),
    limited: part("limited")
  };

  tabGroups = { primary: "crew" };
  search = "";

  /* ---------------------------------------- */
  /*  Drawing                                 */
  /* ---------------------------------------- */

  get onlyLimited() {
    return !game.user.isGM && !this.actor.testUserPermission(game.user, "OBSERVER");
  }

  /** Getting out can take the right to see the sheet along: it closes, instead of staying as it was with a warning at every change. */
  _canRender(options) {
    if (this.rendered && !this.isVisible) {
      this.close();
      return false;
    }
    return super._canRender(options);
  }

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    const all = Object.keys(this.constructor.PARTS);
    const wanted = this.onlyLimited ? ["limited"] : all.filter((p) => p !== "limited");
    options.parts = (options.parts ?? all).filter((p) => wanted.includes(p));
    if (this._limitedBefore !== undefined && this._limitedBefore !== this.onlyLimited) options.parts = wanted;
    this._limitedBefore = this.onlyLimited;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const info = this.actor.system.information ?? {};
    const enrich = (html) => Compat.enrich(html, { doc: this.actor, secrets: this.actor.isOwner });
    const div = document.createElement("div");
    div.innerHTML = info.alias ?? "";
    const text = { model: div.textContent.trim(), description: await enrich(info.description) };
    if (this.onlyLimited) return Object.assign(context, { name: this.actor.name, img: this.actor.img, ...text });
    const shared = buildContext(this.actor, { chosen: Settings.get("actAs")?.[this.actor.uuid] ?? null, search: this.search });
    const tabs = Object.fromEntries(TABS.map(([id, icon]) => {
      const active = this.tabGroups.primary === id;
      return [id, { id, icon, group: "primary", active, cssClass: active ? "active" : "", label: id === "crew" && shared.suit ? L("Tab.Pilot") : L(`Tab.${id}`) }];
    }));
    return Object.assign(context, shared, text, { tabs, notes: await enrich(info.notes) });
  }

  async _preparePartContext(partId, context, options) {
    const c = await super._preparePartContext(partId, context, options);
    c.tab = context.tabs?.[partId];
    return c;
  }

  /** Foundry switches every control off for people who don't own the document; see the class comment. */
  _toggleDisabled() {}
  _canDragStart() {
    return false;
  }
  _canDragDrop() {
    return false;
  }

  /** The frame lives from opening to closing, so it's listened to once; the parts inside come and go. */
  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const el = this.element;
    el.addEventListener("submit", (ev) => {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    }, { capture: true });
    el.addEventListener("change", (ev) => this.#onChange(ev));
    el.addEventListener("dragstart", (ev) => this.#onDrag(ev));
    el.addEventListener("dragover", (ev) => this.#onOver(ev));
    el.addEventListener("dragleave", (ev) => ev.target.closest?.(".nveh-target")?.classList.remove("nveh-target"));
    el.addEventListener("drop", (ev) => this.#onDropped(ev).catch((err) => report("drop", err)));
    el.addEventListener("keydown", (ev) => {
      // Links that act as buttons answer the keyboard as buttons do; arrows go along the tabs.
      if (["Enter", " "].includes(ev.key) && ev.target.matches?.("a[data-action], img[data-action]")) {
        ev.preventDefault();
        ev.target.click();
      }
      if (["ArrowLeft", "ArrowRight"].includes(ev.key) && ev.target.matches?.("[role=tab]")) {
        const all = [...el.querySelectorAll("[role=tab]")];
        const next = all[(all.indexOf(ev.target) + (ev.key === "ArrowRight" ? 1 : -1) + all.length) % all.length];
        next.click();
        next.focus();
      }
    });
    let typing = null;
    el.addEventListener("input", (ev) => {
      if (ev.target.dataset.field !== "search") return;
      clearTimeout(typing);
      typing = setTimeout(() => {
        const { value, selectionStart } = ev.target;
        this.search = value;
        this.render({ parts: ["cargo"] }).then(() => {
          const box = el.querySelector("[data-field=search]");
          box?.focus();
          box?.setSelectionRange(selectionStart, selectionStart);
        });
      }, 200);
    });
  }

  /** Someone's access may change while the sheet is open: the other view's parts go. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    for (const el of this.element.querySelectorAll("[data-application-part]")) if ((el.dataset.applicationPart === "limited") !== this.onlyLimited) el.remove();
  }

  changeTab(tab, group, options) {
    super.changeTab(tab, group, options);
    for (const t of this.element.querySelectorAll("[role=tab]")) t.setAttribute("aria-selected", String(t.dataset.tab === tab));
  }

  _getHeaderControls() {
    const out = super._getHeaderControls();
    const extra = [];
    if (game.user.isGM) extra.push({ id: "templates", label: L("Settings.templates.Name"), icon: "fa-solid fa-bookmark", onClick: () => new TemplatesApp().render({ force: true }) });
    Hooks.callAll(`${MODULE_ID}.sheetControls`, this, this.actor, extra);
    for (const c of extra) if (c?.label && typeof c.onClick === "function") out.push({ action: `nveh-${c.id}`, icon: c.icon, label: c.label, onClick: c.onClick });
    return out;
  }

  /* ---------------------------------------- */
  /*  One field at a time                     */
  /* ---------------------------------------- */

  async #onChange(event) {
    // Only the field itself: a text editor holds menus of its own.
    const el = event.target;
    if (!el.dataset?.field) return;
    event.stopPropagation();
    try {
      const done = await this.change(el.dataset.field, el);
      if (done?.ok === false) {
        tell(done);
        this.render();
      }
    } catch (err) {
      report(`field ${el.dataset.field}`, err);
    }
  }

  /** Write one field. An emptied or unreadable number changes nothing. */
  async change(field, el) {
    const { actor } = this;
    const { value } = el;
    const item = actor.items.get(el.dataset.itemId);
    const number = async (path, options) => {
      const n = typed(value, foundry.utils.getProperty(actor._source, path), options);
      if (n === null) return this.render();
      return actor.update({ [path]: n });
    };
    switch (field) {
      case "act":
        await Settings.set("actAs", { ...Settings.get("actAs"), [actor.uuid]: value });
        return this.render();
      case "search":
        return null;
      case "amount": {
        const n = typed(value, item?.system.amount);
        return n === null || !item ? this.render() : item.update({ "system.amount": n });
      }
      default:
    }
    if (!trueOwner(game.user, actor)) return { ok: false, message: L("Reason.notAllowed") };
    switch (field) {
      case "name":
        return value.trim() ? actor.update({ name: value.trim() }) : this.render();
      case "sdp":
        return number("system.derivedStats.hp.value", { max: Number(actor.system.derivedStats.hp.max) || 0 });
      case "sdpMax": {
        const { hp } = actor._source.system.derivedStats;
        const max = typed(value, hp.max, { min: 1 });
        return max === null ? this.render() : actor.update({ "system.derivedStats.hp.max": max, "system.derivedStats.hp.value": Math.min(hp.value, max) });
      }
      case "move":
        return number("system.stats.move.value");
      case "alias":
      case "description":
      case "notes":
        return actor.update({ [`system.information.${field}`]: value });
      case "kind":
      case "speed":
        return api.setRecord(actor, { [field]: value });
      case "crewLocked":
        return api.setRecord(actor, { crewLocked: el.checked });
      case "always": {
        const all = { ...Settings.get("alwaysAllow") };
        if (el.checked) all[actor.uuid] = true;
        else delete all[actor.uuid];
        return Settings.set("alwaysAllow", all);
      }
      case "mount":
        return value ? api.mount(actor, item, value) : api.unmount(actor, item);
      case "fitted":
        return api.setFitted(actor, item, el.checked);
      case "glassSize": {
        const { glass } = this.seat(el.dataset.seat);
        return api.updateSeat(actor, el.dataset.seat, { glass: fitGlass(glass, value === "off" ? 0 : GLASS[value] ?? (glass.max || GLASS.thin)) });
      }
      case "glassMax": {
        const n = typed(value, 0, { min: 1 });
        return n === null ? this.render() : api.updateSeat(actor, el.dataset.seat, { glass: fitGlass(this.seat(el.dataset.seat).glass, n) });
      }
      case "capacity": {
        const n = typed(value, 0);
        if (n === null) return this.render();
        await Items.setCapacity(actor, n);
        return this.render();
      }
      default:
        return null;
    }
  }

  /* ---------------------------------------- */
  /*  Drag and drop                           */
  /* ---------------------------------------- */

  #onDrag(event) {
    const el = event.target.closest?.("[data-drag]");
    if (!el || !event.dataTransfer) return;
    event.stopPropagation();
    // Browsers let any picture be dragged, and a person's sheet would take a copy of an item that stays here.
    if (el.getAttribute("draggable") !== "true") {
      event.preventDefault();
      return;
    }
    let data = null;
    if (el.dataset.drag === "seat") data = { type: "NeonVehicleSeat", vehicle: this.actor.uuid, seat: el.dataset.seat };
    else if (el.dataset.drag === "crew") data = { type: "Actor", uuid: el.dataset.uuid, neonVehicle: this.actor.uuid };
    else {
      const item = this.actor.items.get(el.dataset.itemId);
      if (item) data = Items.dragData(this.actor, item);
    }
    if (data) event.dataTransfer.setData("text/plain", JSON.stringify(data));
  }

  #onOver(event) {
    event.preventDefault();
    const zone = event.target.closest?.("[data-drop=seat], [data-drop=mounted]");
    for (const el of this.element.querySelectorAll(".nveh-target")) if (el !== zone) el.classList.remove("nveh-target");
    zone?.classList.add("nveh-target");
  }

  async #onDropped(event) {
    event.preventDefault();
    event.stopPropagation();
    for (const el of this.element.querySelectorAll(".nveh-target")) el.classList.remove("nveh-target");
    const data = Compat.dragData(event);
    const zone = event.target.closest?.("[data-drop]");
    const seat = zone?.dataset.drop === "seat" ? zone.dataset.seat : null;
    if (data.type === "NeonVehicleSeat") return data.vehicle === this.actor.uuid && seat ? this.reorder(data.seat, seat) : null;
    if (data.type === "Actor" || data.type === "Token") return this.dropPerson(data, seat);
    if (data.type === "Item") return this.dropItem(data, zone?.dataset.drop, seat);
    return null;
  }

  async dropPerson(data, seat) {
    let person = actorOf(data.uuid);
    if (!person) return null;
    if (person.pack) return ui.notifications.warn(L("Why.Compendium"));
    if (seat) return seatWithCare(person, this.actor, seat);
    if (data.neonVehicle !== this.actor.uuid) return null;
    person = actorOf(data.uuid);
    return (await confirm(L("Action.GetOut"), L("Crew.OutText", { person: person.name }))) ? tell(await api.leave(person, { vehicle: this.actor })) : null;
  }

  async dropItem(data, zone, seat) {
    const source = data.uuid ? await fromUuid(data.uuid) : null;
    if (!source) return null;
    const { actor } = this;
    const setup = trueOwner(game.user, actor);
    // Said before anything moves: a gun can't go to a seat that doesn't fire.
    const seats = read(actor)?.vehicle.seats ?? [];
    if (seat && source.type === "weapon" && !gunSeatFor(actor.items, seats, seatById(seats, seat))) return tell({ ok: false, reason: "seatDoesNotFire", message: L("Reason.seatDoesNotFire") });
    const loaded = tell(await Items.load(actor, source));
    if (!loaded.ok) return null;
    const { item } = loaded;
    if (!setup) return null;
    if (seat && item.type === "weapon") return tell(await api.mount(actor, item, seat));
    if (zone === "mounted" && isUpgrade(item)) return tell(await api.setFitted(actor, item, true));
    if (zone === "stow" && source.parent === actor && mountedSeat(item)) return tell(await api.unmount(actor, item));
    return null;
  }

  /* ---------------------------------------- */
  /*  Seats and people                        */
  /* ---------------------------------------- */

  seat(id) {
    return seatViews(this.actor).find((s) => s.id === id) ?? null;
  }

  async pickPortrait() {
    if (!trueOwner(game.user, this.actor)) return;
    await new Compat.FilePicker({ type: "image", current: this.actor.img, callback: (img) => this.actor.update({ img }) }).browse();
  }

  item(target) {
    return this.actor.items.get(target.dataset.itemId ?? target.closest("[data-item-id]")?.dataset.itemId) ?? null;
  }

  async setOrder(ids) {
    const seats = seatViews(this.actor);
    return api.setSeats(this.actor, ids.map((id) => seats.find((s) => s.id === id)));
  }

  shiftSeat(id, by) {
    const ids = seatViews(this.actor).map((s) => s.id);
    const i = ids.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return null;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    return this.setOrder(ids);
  }

  async reorder(id, before) {
    if (id === before) return null;
    const all = seatViews(this.actor).map((s) => s.id);
    if (!all.includes(id) || !trueOwner(game.user, this.actor)) return null;
    const down = all.indexOf(id) < all.indexOf(before);
    const ids = all.filter((x) => x !== id);
    ids.splice(ids.indexOf(before) + (down ? 1 : 0), 0, id);
    return tell(await this.setOrder(ids));
  }

  copySeat(id) {
    const seats = seatViews(this.actor);
    const i = seats.findIndex((s) => s.id === id);
    const { id: _id, crew, guns, ...copy } = seats[i];
    return api.setSeats(this.actor, seats.toSpliced(i + 1, 0, { ...copy, name: L("Seat.Copy", { name: copy.name }).slice(0, 80) }));
  }

  async deleteSeat(id) {
    const seat = this.seat(id);
    const names = seat.crew.map((u) => actorOf(u)?.name ?? "?");
    const guns = seat.guns.map((g) => this.actor.items.get(g)?.name);
    const text = [L("Seat.DeleteText", { name: seat.name }), names.length ? L("Seat.DeletePeople", { names: names.join(", ") }) : "", guns.length ? L("Seat.DeleteGuns", { names: guns.join(", ") }) : ""].filter(Boolean).join("\n");
    if (!(await confirm(L("Action.DeleteSeat", { seat: seat.name }), text))) return null;
    return api.setSeats(this.actor, seatViews(this.actor).filter((s) => s.id !== id));
  }

  async saveTemplate(id) {
    const { id: _id, crew, guns, ...seat } = this.seat(id);
    await Settings.set("seatTemplates", addTemplates(repairStore(Settings.get("seatTemplates")), [seat]));
    ui.notifications.info(L("Templates.Saved", { name: seat.name }));
  }

  async clear(seat = null) {
    return (await confirm(L("Action.ClearAll"), L("Crew.ClearText"))) ? api.clear(this.actor, { seat }) : null;
  }

  async takeSeat(seat) {
    // Someone of theirs already aboard moves; else their own character, or whoever they pick.
    const { mine, current } = acting(this.actor, read(this.actor), game.user, Settings.get("actAs")?.[this.actor.uuid]);
    let person = !game.user.isGM ? (current ?? mine[0])?.actor : null;
    if (!person) {
      const people = myPeople(this.actor);
      if (!people.length) return ui.notifications.warn(L("GetIn.NoOne"));
      person = actorOf(await pick(L("Action.TakeSeat"), L("GetIn.Who"), people.map((p) => ({ id: p.uuid, label: p.name }))));
    }
    if (person) await seatWithCare(person, this.actor, seat);
    return null;
  }

  async seatSelected(seat) {
    const people = (canvas?.tokens?.controlled ?? []).map((t) => t.actor).filter((a) => a && a !== this.actor);
    if (!people.length) return ui.notifications.warn(L("GetIn.Select"));
    for (const person of new Set(people)) if (!(await seatWithCare(person, this.actor, seat)).ok) break;
    return null;
  }

  center() {
    const token = this.actor.isToken ? this.actor.token.object : this.actor.getActiveTokens()[0];
    if (!token) return ui.notifications.warn(L("Why.NoToken"));
    canvas.animatePan({ x: token.center.x, y: token.center.y });
    if (token.isOwner) token.control({ releaseOthers: true });
    return null;
  }

  /* ---------------------------------------- */
  /*  Items, glass, repairs                   */
  /* ---------------------------------------- */

  async changeGlass(seat, by) {
    const s = this.seat(seat);
    const damage = by === "damage";
    const n = await askNumber(L(damage ? "Action.GlassDamage" : "Action.GlassRepair"), L("Glass.Amount", { seat: s.name, hp: s.glass.hp, max: s.glass.max }), { value: damage ? 1 : Math.max(1, s.glass.max - s.glass.hp) });
    if (!n || n < 0) return null;
    return damage ? api.damageGlass(this.actor, seat, n) : api.repairGlass(this.actor, seat, n);
  }

  async deleteItem(item) {
    if (!item || !(await confirm(L("Action.DeleteItem", { item: item.name }), L("Cargo.DeleteText", { item: item.name })))) return;
    await this.actor.deleteEmbeddedDocuments("Item", [item.id]);
  }

  async splitItem(item) {
    const have = Number(item?.system.amount) || 0;
    if (have < 2) return null;
    const n = await askNumber(L("Action.Split", { item: item.name }), L("Cargo.SplitText", { n: have }), { value: Math.floor(have / 2), max: have - 1 });
    return n ? Items.split(this.actor, item, n) : null;
  }

  async repairRoll(event) {
    const c = buildContext(this.actor, { chosen: Settings.get("actAs")?.[this.actor.uuid] ?? null });
    const { current } = acting(this.actor, read(this.actor), game.user, Settings.get("actAs")?.[this.actor.uuid]);
    if (!current || !c.repair.skillId) return null;
    const done = await api.rollSkill(current.actor, c.repair.skillId, { vehicle: this.actor, event });
    if (!done.ok) return done;
    const total = Number(done.roll.resultTotal) || 0;
    const success = total > c.repair.dv;
    const text = L(success ? "Repair.Success" : "Repair.Failure", { person: current.actor.name, vehicle: this.actor.name, total, dv: c.repair.dv, time: c.repair.time });
    // The button is drawn for everyone and answers only the GM (main.js).
    const button = success ? `<button type="button" class="nveh-btn" data-nveh-repair="${esc(this.actor.uuid)}">${esc(L("Action.RepairAll"))}</button>` : "";
    await ChatMessage.create({
      content: `<div class="nveh-card"><p>${esc(text)}</p>${button}</div>`, speaker: { alias: this.actor.name },
      whisper: [...new Set([...game.users.filter((u) => u.isGM).map((u) => u.id), game.user.id])]
    });
    return null;
  }

  async repairAll() {
    return (await confirm(L("Action.RepairAll"), L("Repair.AllText", { vehicle: this.actor.name }))) ? api.repair(this.actor) : null;
  }

  async suitCritical() {
    const r = read(this.actor);
    const pilot = actorOf(driverOf(r.vehicle.seats) ?? everyone(r.vehicle.seats)[0]?.uuid);
    if (!pilot) return ui.notifications.warn(L("Why.NoOne"));
    if (!pilot.isOwner) return { ok: false, reason: "notYours", message: L("Reason.notYours") };
    const lost = criticalToPilot(isFullBody(pilot));
    if (!lost) return ui.notifications.info(L("Suit.NoDamage", { person: pilot.name }));
    const hp = Number(pilot.system.derivedStats.hp.value) || 0;
    await pilot.update({ "system.derivedStats.hp.value": Math.max(0, hp - lost) });
    return ui.notifications.info(L("Suit.Damage", { person: pilot.name, n: lost }));
  }

  async release() {
    return (await confirm(L("Action.Release"), L("About.ReleaseText", { vehicle: this.actor.name }))) ? api.release(this.actor) : null;
  }
}

/** An action: does the thing, says why not, and never leaves an error unhandled. */
function act(fn) {
  return async function (event, target) {
    try {
      const done = await fn(this, target, event);
      if (done && done.ok === false) tell(done);
    } catch (err) {
      report(target?.dataset?.action ?? "action", err);
      ui.notifications.error(L("Reason.error"));
    }
  };
}

/** Its name in Foundry's sheet picker. */
export const SHEET_LABEL = `${LANG}.Sheet`;
