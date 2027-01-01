import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import Handlebars from "handlebars";
import { gunData, install, missing, settleDown } from "./helpers/foundry.mjs";

/** Every template compiled and drawn from the sheet's own context, for a GM, a driver, a passenger and an onlooker. */
const root = path.resolve(import.meta.dirname, "..");
const w = install();
w.answer = null;

class App {
  constructor(o = {}) {
    this.options = o;
    Object.assign(this, { actor: o.document });
  }
  async _prepareContext() {
    return {};
  }
  async _preparePartContext(id, context) {
    return { ...context };
  }
  _configureRenderOptions() {}
  _getHeaderControls() {
    return [];
  }
  changeTab() {}
  _canRender() {}
  async _onFirstRender() {}
  render() {}
}
Object.assign(foundry.applications.api, { ApplicationV2: App, HandlebarsApplicationMixin: (Base) => class extends Base {} });
foundry.applications.sheets = { ActorSheetV2: App };
const sheets = [];
foundry.applications.apps = { DocumentSheetConfig: { registerSheet: (...a) => sheets.push(a) } };
foundry.applications.handlebars = { loadTemplates() {}, renderTemplate: async (p, data) => draw(p, data) };
foundry.applications.ux.TextEditor.implementation.enrichHTML = async (html) => html;
globalThis.document = { createElement: () => ({ set innerHTML(v) { this.textContent = String(v).replace(/<[^>]+>/g, ""); } }), getElementById: () => null, querySelectorAll: () => [] };
globalThis.location = { origin: "http://localhost" };
foundry.utils.getRoute = (p) => `/${p}`;
const settings = [];
Object.assign(game.settings, { register: (m, k) => settings.push(k), registerMenu: (m, k) => settings.push(k) });
game.modules.set("cpr-neon-vehicles", { active: true });

const unlocalised = new Set();
Handlebars.registerHelper("localize", (key, o) => (Object.keys(o.hash).length ? game.i18n.format(key, o.hash) : game.i18n.localize(key)));
const files = readdirSync(path.join(root, "templates"), { recursive: true, withFileTypes: true }).filter((f) => f.name.endsWith(".hbs")).map((f) => path.join(f.parentPath, f.name));
const compiled = new Map(files.map((f) => {
  const id = `modules/cpr-neon-vehicles/${path.relative(root, f)}`;
  const src = readFileSync(f, "utf8");
  Handlebars.registerPartial(id, src);
  return [id, Handlebars.compile(src)];
}));
const drawn = new Set();
function draw(id, data) {
  drawn.add(id);
  const html = compiled.get(id)(data, { allowProtoPropertiesByDefault: true });
  for (const m of html.matchAll(/NEONVEHICLES\.[\w.]+|\[object Object\]|undefined|NaN/g)) unlocalised.add(`${id}: ${m[0]}`);
  // Tags balance, near enough: what opens closes.
  for (const tag of ["div", "section", "button", "select", "label", "span", "p", "a"]) {
    assert.equal([...html.matchAll(new RegExp(`<${tag}[\\s>]`, "g"))].length, [...html.matchAll(new RegExp(`</${tag}>`, "g"))].length, `${id}: <${tag}>`);
  }
  return html;
}

await import("../scripts/main.js");
Hooks.callAll("init");
const { VehicleSheet } = await import("../scripts/apps/sheet.js");
const { SeatEditor } = await import("../scripts/apps/seat-editor.js");
const { TemplatesApp } = await import("../scripts/apps/templates-app.js");
const { ConvertApp } = await import("../scripts/apps/convert-app.js");
const { api } = await import("../scripts/api.js");
const { newVehicleDialog } = await import("../scripts/apps/dialogs.js");
Hooks.callAll("ready");
await settleDown();

const view = async (actor, user) => {
  w.as(user);
  const sheet = new VehicleSheet({ document: actor });
  const options = {};
  sheet._configureRenderOptions(options);
  const context = await sheet._prepareContext(options);
  let html = "";
  for (const id of options.parts) html += draw(VehicleSheet.PARTS[id].template, await sheet._preparePartContext(id, context, options));
  w.as("gm");
  return html;
};

const van = w.vehicle({
  name: "Test <Van>",
  items: [
    gunData({ _id: "mg", flags: { "cpr-neon-vehicles": { seat: "gun" } } }), gunData({ _id: "spare", name: "Spare" }),
    { _id: "plate", name: "Plating", type: "armor", system: { isBodyLocation: true, isHeadLocation: false, equipped: "equipped", bodyLocation: { sp: 13, ablation: 2 }, headLocation: { sp: 0, ablation: 0 } } },
    { _id: "up", name: "Heavy Chassis", type: "itemUpgrade", system: { description: { value: "<p>+20 SDP</p>" } }, flags: { "cpr-neon-vehicles": { fitted: true } } },
    { _id: "med", name: "Speedheal", type: "drug", system: { amount: 3 } }, { _id: "inj", name: "Bent axle", type: "criticalInjury", system: {} }
  ]
});
await van.update({ "system.information": { alias: "<p>Thorton</p>", description: "<p>A van.</p>", notes: "" }, "system.derivedStats.hp.value": 20 });
await api.updateSeat(van, "wheel", { glass: { fitted: true, hp: 0, max: 15 }, stats: [{ stat: "ref", how: "atLeast", value: 3 }], links: { move: "crewFromVehicle" } });
const ann = w.person("Ann", "p1");
await api.seat(ann, van, "gun");
const outPath = process.env.NVEH_HTML;

test("our sheet is registered, for mooks and characters, and isn't forced on anyone", () => {
  assert.equal(sheets[0][1], "cpr-neon-vehicles");
  assert.deepEqual([sheets[0][3].types, sheets[0][3].makeDefault], [["mook", "character"], false]);
  for (const k of ["seatAssignment", "crewAccess", "crewChat", "reachToBoard", "templates", "convertMenu"]) assert.ok(settings.includes(k), k);
});

test("the GM sees everything and can set it up", async () => {
  const html = await view(van, "gm");
  for (const s of ["Test &lt;Van&gt;", "data-action=\"addSeat\"", "data-action=\"fire\"", "Heavy Chassis", "Bent axle", "data-field=\"crewLocked\"", "data-action=\"glass\""]) assert.ok(html.includes(s), s);
  if (outPath) {
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, html);
  }
});

test("someone in a gunner's seat can fire and get out, and set nothing up", async () => {
  const html = await view(van, "p1");
  const fire = /<button[^>]*data-action="fire"[^>]*data-mode="attack"[^>]*>/.exec(html)[0];
  assert.ok(!/ disabled/.test(fire), fire);
  assert.ok(html.includes("data-action=\"getOut\""));
  for (const s of ["addSeat", "deleteSeat", "release", "repairAll", "clearAll"]) assert.ok(!html.includes(`data-action="${s}"`), s);
  assert.ok(!html.includes("data-field=\"name\"") && !html.includes("data-field=\"sdp\""));
});

test("the sheet says so when the driver fires the weapon mount", async () => {
  const seats = [{ id: "wheel", name: "Helm", kind: "driver" }, { id: "side", name: "Side", kind: "passenger" }];
  const car = w.vehicle({ seats, items: [{ _id: "hwm", name: "Vehicle Heavy Weapon Mount", type: "itemUpgrade", system: {}, flags: { "cpr-neon-vehicles": { fitted: true } } }] });
  const note = /guns on the weapon mount go to Helm/;
  assert.match(await view(car, "gm"), note);
  await car.items.get("hwm").update({ "flags.cpr-neon-vehicles.fitted": false });
  assert.doesNotMatch(await view(car, "gm"), note);
});

test("no access: only the picture, name and description", async () => {
  await van.update({ "ownership.p2": 1 });
  const html = await view(van, "p2");
  assert.ok(html.includes("Thorton") && !html.includes("data-action"));
});

test("hidden crew aren't named to an onlooker", async () => {
  game.modules.set("cpr-neon-combat-manager", { active: true });
  await van.update({ "ownership.p2": 2, "flags.cpr-neon-combat-manager.occupantsConcealed": true });
  const html = await view(van, "p2");
  assert.ok(!html.includes("Ann"));
  assert.ok((await view(van, "p1")).includes("Ann"));
  game.modules.delete("cpr-neon-combat-manager");
});

test("a suit, a blank actor and Home's weight", async () => {
  game.modules.set("cpr-neon-at-home", { active: true, api: { weight: () => ({ current: 90, max: 80, status: "over" }) } });
  const suit = w.vehicle({ name: "ACPA", seats: [{ id: "s", name: "Pilot", kind: "suit" }], system: { derivedStats: { hp: { value: 0, max: 14 } } } });
  await suit.update({ "flags.cpr-neon-vehicles.vehicle.kind": "suit" });
  const html = await view(suit, "gm");
  assert.ok(html.includes("data-action=\"suitCritical\"") && html.includes("Over the limit"));
  const blank = w.add({ name: "Nobody", type: "mook", system: { stats: {}, derivedStats: { hp: { value: 1, max: 1 } } } });
  assert.ok((await view(blank, "gm")).includes("data-action=\"adopt\""));
  assert.ok(!(await view(blank, "p1")).includes("adopt"));
});

test("fields write one thing each, an emptied number nothing, and an effect's MOVE isn't saved", async () => {
  const sheet = new VehicleSheet({ document: van });
  await sheet.change("sdp", { value: "-5", dataset: {} });
  assert.equal(van.system.derivedStats.hp.value, 15);
  await sheet.change("sdp", { value: "", dataset: {} });
  assert.equal(van.system.derivedStats.hp.value, 15);
  van.add("ActiveEffect", { name: "slow", disabled: false, changes: [{ key: "system.stats.move.value", mode: 5, value: "3" }] });
  van.refresh();
  assert.equal(van.system.stats.move.value, 3);
  await sheet.change("sdp", { value: "20", dataset: {} });
  assert.equal(van._source.system.stats.move.value, 20);
  assert.ok((await view(van, "gm")).includes("stored 20"));
  await sheet.change("sdpMax", { value: "10", dataset: {} });
  assert.deepEqual(van.system.derivedStats.hp, { value: 10, max: 10 });
  w.as("p1");
  assert.equal((await sheet.change("name", { value: "Mine", dataset: {} })).ok, false);
  w.as("gm");
});

test("the dialogs draw", async () => {
  const seat = api.seats(van)[0];
  for (const o of [{ vehicle: van }, { vehicle: van, seat }]) draw(SeatEditor.PARTS.form.template, await new SeatEditor(o)._prepareContext());
  await game.settings.set("x", "seatTemplates", { v: 1, list: [{ id: "a", seat: { name: "Ball", kind: "gunner" } }], hidden: [] });
  draw(TemplatesApp.PARTS.list.template, await new TemplatesApp()._prepareContext());
  const app = new ConvertApp();
  app.report = { converted: [{ uuid: van.uuid, name: "Van", seats: 1, guns: 0, upgrades: 0, crew: 0, warnings: ["x"], strays: ["p1"] }], skipped: [{ name: "a", reason: "b" }], failed: [{ name: "a", error: "b" }], templates: 2, settings: ["s"] };
  draw(ConvertApp.PARTS.main.template, await app._prepareContext());
  foundry.applications.api.DialogV2.prompt = async () => null;
  await newVehicleDialog();
});

test("every template was drawn, and no text is missing", () => {
  assert.deepEqual([...compiled.keys()].filter((k) => !drawn.has(k) && !/(gun|upgrade)\.hbs$/.test(k)), []);
  assert.deepEqual([...unlocalised], []);
  assert.deepEqual([...missing], []);
});

test("crew on loan see no button to mend glass; the owner does", async () => {
  const car = w.vehicle({ seats: [{ id: "wheel", name: "Wheel", kind: "driver", glass: { fitted: true, hp: 5, max: 15 } }] });
  await car.update({ "ownership.p2": 3 });
  await api.seat(w.person("Dee", "p1"), car, "wheel");
  const mend = /data-action="glass"[^>]*data-by="repair"/;
  const [crew, owner] = [await view(car, "p1"), await view(car, "p2")];
  assert.match(crew, /data-action="glass"[^>]*data-by="damage"/);
  assert.doesNotMatch(crew, mend);
  assert.match(owner, mend);
});

test("choosing the sheet makes a vehicle for the GM, not for a player", async () => {
  const sheetClass = "cpr-neon-vehicles.VehicleSheet";
  for (const [by, made] of [["p1", false], ["gm", true]]) {
    const actor = w.person("Cy", "p1");
    Hooks.callAll("updateActor", actor, { flags: { core: { sheetClass } } }, {}, by);
    await settleDown();
    assert.equal(api.isVehicle(actor), made, by);
    if (!made) assert.match(await view(actor, "p1"), /Only the GM can do that/);
  }
});

test("a gunner can't drag the vehicle's token, a driver can", async () => {
  const car = w.vehicle();
  await api.seat(w.person("Gus", "p1"), car, "gun");
  await api.seat(w.person("Di", "p2"), car, "wheel");
  const moves = (id) => {
    w.as(id);
    const done = Hooks.call("preMoveToken", { actor: car }, {}, {});
    w.as("gm");
    return done;
  };
  assert.deepEqual([moves("p1"), moves("p2"), moves("gm")], [false, true, true]);
  assert.match(w.warned.at(-1), /aren't driving/);
});

test("only what may be taken is dragged: a picture in a row that stays isn't", async () => {
  const sheet = new VehicleSheet({ document: van });
  const on = {};
  sheet.element = { addEventListener: (type, fn) => (on[type] = fn) };
  await sheet._onFirstRender({}, {});
  const drag = (draggable) => {
    let set = null;
    let stopped = false;
    const row = { dataset: { drag: "item", itemId: "med" }, getAttribute: () => draggable };
    on.dragstart({ target: { closest: () => row }, dataTransfer: { setData: (type, text) => (set = text) }, stopPropagation() {}, preventDefault: () => (stopped = true) });
    return [set !== null, stopped];
  };
  assert.deepEqual(drag("true"), [true, false]);
  assert.deepEqual(drag(null), [false, true]);
});

test("the sheet closes when getting out takes the right to see it", () => {
  const sheet = new VehicleSheet({ document: van });
  let closed = 0;
  Object.assign(sheet, { rendered: true, isVisible: true, close: () => closed++ });
  assert.notEqual(sheet._canRender({}), false);
  sheet.isVisible = false;
  assert.equal(sheet._canRender({}), false);
  assert.equal(closed, 1);
});
