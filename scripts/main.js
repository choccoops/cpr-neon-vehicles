import { ACTOR_TYPES, MODULE_ID, SHEET_CLASS, TEMPLATES } from "./constants.js";
import { api } from "./api.js";
import { Bridge } from "./bridge.js";
import { Convert } from "./convert.js";
import { Items } from "./items.js";
import { Ops } from "./ops.js";
import { Rolls } from "./rolls.js";
import { Settings } from "./settings.js";
import { Socket } from "./socket.js";
import { Watch } from "./watch.js";
import { isVehicle, read } from "./store.js";
import { mayDrive } from "./access.js";
import { amActiveGM, L, report, tell } from "./util.js";
import { ConvertApp } from "./apps/convert-app.js";
import { TemplatesApp } from "./apps/templates-app.js";
import { SHEET_LABEL, VehicleSheet } from "./apps/sheet.js";
import { getIn, mayGetIn, newVehicleDialog } from "./apps/dialogs.js";

/** Draw open vehicle sheets again when something other than their own actor changed. */
function redraw(test = () => true) {
  for (const app of foundry.applications.instances.values()) if (app instanceof VehicleSheet && test(app)) app.render();
}

Hooks.once("init", () => {
  game.modules.get(MODULE_ID).api = api;
  Ops.convert = (actors, options) => Convert.run(actors, options);
  Ops.undo = (actors) => Convert.undo(actors);
  Settings.register({
    onAccess: () => {
      Watch.check();
      redraw();
    },
    onChange: () => redraw(),
    menus: {
      templates: { app: TemplatesApp, icon: "fa-solid fa-bookmark" },
      convertMenu: { app: ConvertApp, icon: "fa-solid fa-right-left" }
    }
  });
  foundry.applications.apps.DocumentSheetConfig.registerSheet(Actor, MODULE_ID, VehicleSheet, { types: ACTOR_TYPES, makeDefault: false, label: SHEET_LABEL });
  foundry.applications.handlebars.loadTemplates([`${TEMPLATES}/gun.hbs`, `${TEMPLATES}/upgrade.hbs`]);
  Rolls.init();
  Items.init();
});

Hooks.once("ready", async () => {
  Socket.init((op, args, user, options) => Ops.handle(op, args, user, options));
  await Bridge.load().catch((err) => report("Cyberpunk RED's card classes", err));
  Watch.start();
  if (game.user.isGM) {
    const clashes = Convert.clashes();
    if (clashes.length) ui.notifications.warn(L("Convert.Clash", { names: clashes.join(", ") }), { permanent: true });
    if (amActiveGM()) ConvertApp.offer();
  }
  boarding();
  Hooks.callAll(`${MODULE_ID}.ready`, api);
});

/* ------------------------------------------ */
/*  Drawing again                             */
/* ------------------------------------------ */

// A person aboard changed: their name, HP, Skills and LUCK are on the vehicle's sheet.
const aboardChanged = (actor) => redraw((app) => app.actor !== actor && read(app.actor)?.vehicle.seats.some((s) => s.crew.includes(actor.uuid)));
Hooks.on("updateActor", aboardChanged);
for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, (item) => item.type === "skill" && item.parent && aboardChanged(item.parent));

// A gunner owns the vehicle while seated, as far as Foundry knows, but isn't the one driving it.
Hooks.on("preMoveToken", (token) => {
  if (!isVehicle(token.actor) || mayDrive(game.user, token.actor)) return true;
  ui.notifications.warn(L("Why.NotDriving"));
  return false;
});

/* ------------------------------------------ */
/*  Ways in                                   */
/* ------------------------------------------ */

// Choosing our sheet for an actor makes it a vehicle: with one Driver's Seat, or its old seats.
Hooks.on("updateActor", (actor, changes, options, userId) => {
  // Making a vehicle is the GM's: a player trying the sheet on their own character changes only the sheet.
  if (!amActiveGM() || !game.users.get(userId)?.isGM || changes?.flags?.core?.sheetClass !== SHEET_CLASS || read(actor)) return;
  Ops.handle("adopt", { vehicle: actor.uuid }, game.user).then(tell);
});

const button = (icon, label, onClick) => {
  const b = document.createElement("button");
  b.type = "button";
  b.innerHTML = `<i class="${icon}" aria-hidden="true"></i> <span></span>`;
  b.querySelector("span").textContent = label;
  b.addEventListener("click", onClick);
  return b;
};

Hooks.on("renderActorDirectory", (app, html) => {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!game.user.isGM || !root || root.querySelector(".nveh-new")) return;
  const b = button("fa-solid fa-car-side", L("New.Button"), () => newVehicleDialog().catch((err) => report("new vehicle", err)));
  b.classList.add("nveh-new");
  root.querySelector(".header-actions")?.append(b);
});

// Right-clicking a vehicle you own or run opens Foundry's token HUD: one more button on it.
Hooks.on("renderTokenHUD", (hud, html) => {
  const actor = hud.object?.actor;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || !actor || !isVehicle(actor) || !mayGetIn(actor) || root.querySelector(".nveh-hud")) return;
  const b = button("fa-solid fa-person-walking-arrow-right", "", () => getIn(actor).catch((err) => report("get in", err)));
  b.className = "control-icon nveh-hud";
  b.setAttribute("aria-label", L("GetIn.Button"));
  b.dataset.tooltip = L("GetIn.Button");
  root.querySelector(".col.left")?.append(b);
});

/**
 * Foundry opens no HUD on a token a player doesn't own, so a right-click there is caught on the
 * board itself: pressed and let go in one place, over a vehicle they may get in.
 */
function boarding() {
  let down = null;
  const board = document.getElementById("board");
  board?.addEventListener("pointerdown", (ev) => (down = ev.button === 2 ? { x: ev.clientX, y: ev.clientY } : null));
  board?.addEventListener("pointerup", (ev) => {
    const at = down;
    down = null;
    if (!at || ev.button !== 2 || Math.hypot(ev.clientX - at.x, ev.clientY - at.y) > 5 || !canvas?.ready) return;
    const p = canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
    const token = canvas.tokens.placeables.filter((t) => t.visible && t.bounds.contains(p.x, p.y) && isVehicle(t.actor)).sort((a, b) => b.document.sort - a.document.sort)[0];
    if (!token || token.isOwner || !mayGetIn(token.actor)) return;
    getIn(token.actor).catch((err) => report("get in", err));
  });
}

// The GM's Repair button, on the card of a repair roll that worked.
Hooks.on("renderChatMessageHTML", (message, html) => {
  const b = html.querySelector?.("[data-nveh-repair]");
  if (!b) return;
  if (!game.user.isGM) {
    b.remove();
    return;
  }
  b.addEventListener("click", async () => {
    b.disabled = true;
    if (!tell(await api.repair(b.dataset.nvehRepair)).ok) b.disabled = false;
  });
});
