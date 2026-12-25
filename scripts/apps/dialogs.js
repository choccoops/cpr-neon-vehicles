import { Compat } from "../compat.js";
import { TEMPLATES } from "../constants.js";
import { api } from "../api.js";
import { can } from "../access.js";
import { createFromClass } from "../create.js";
import { CLASSES, KINDS } from "../rules/kinds.js";
import { hasRoom } from "../rules/seats.js";
import { actorOf, esc, L, tell } from "../util.js";
import { findSeat, isGeneric, isVehicle, read } from "../store.js";

/** The small windows: questions, numbers, picking someone, getting in, a new vehicle. */
const CLASSES_CSS = ["neon-vehicles", "nveh-dialog"];

export async function confirm(title, text) {
  return (await Compat.DialogV2.confirm({ classes: CLASSES_CSS, window: { title }, content: `<p>${esc(text).replaceAll("\n", "<br>")}</p>`, rejectClose: false })) === true;
}

/** Ask for a whole number. @returns {Promise<number|null>} */
export async function askNumber(title, label, { value = 1, min = 1, max = null } = {}) {
  const n = await Compat.DialogV2.prompt({
    classes: CLASSES_CSS, window: { title }, rejectClose: false,
    content: `<label class="nveh-field">${esc(label)} <input type="number" name="n" value="${value}" min="${min}"${max ? ` max="${max}"` : ""} autofocus></label>`,
    ok: { label: L("Action.Ok"), callback: (event, button) => button.form.elements.n.valueAsNumber }
  });
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export async function askText(title, label, value = "") {
  const t = await Compat.DialogV2.prompt({
    classes: CLASSES_CSS, window: { title }, rejectClose: false,
    content: `<label class="nveh-field">${esc(label)} <input type="text" name="t" value="${esc(value)}" maxlength="80" autofocus></label>`,
    ok: { label: L("Action.Ok"), callback: (event, button) => button.form.elements.t.value }
  });
  return typeof t === "string" && t.trim() ? t.trim() : null;
}

/** One of a list, as buttons. @param {{ id, label }[]} options */
export async function pick(title, text, options) {
  if (options.length === 1) return options[0].id;
  if (!options.length) return null;
  return (await Compat.DialogV2.wait({
    classes: CLASSES_CSS, window: { title }, content: text ? `<p>${esc(text)}</p>` : "", rejectClose: false,
    buttons: options.map((o, i) => ({ action: `pick${i}`, label: o.label, default: i === 0, callback: () => o.id }))
  })) ?? null;
}

/** The people this user may put in a seat: their selected tokens', then their own character, then anyone they own. */
export function myPeople(vehicle = null) {
  const out = [];
  const add = (a) => {
    if (a && a.isOwner && a !== vehicle && !isVehicle(a) && ["character", "mook"].includes(a.type) && !out.includes(a)) out.push(a);
  };
  for (const t of canvas?.tokens?.controlled ?? []) add(t.actor);
  add(game.user.character);
  if (!out.length && !game.user.isGM) for (const a of game.actors) if (!isGeneric(a)) add(a);
  return out;
}

/** Seat someone; the GM may confirm one too many. */
export async function seatWithCare(person, vehicle, seat = null) {
  let done = await api.seat(person, vehicle, seat);
  if (!done.ok && done.reason === "full" && game.user.isGM) {
    if (!(await confirm(L("Overfill.Title"), L("Overfill.Text", { person: person.name })))) return done;
    done = await api.seat(person, vehicle, seat, { overfill: true });
  }
  return tell(done);
}

/** "Get in…": a list of free seats, for one of the user's own. */
export async function getIn(vehicle) {
  const r = read(vehicle);
  if (!r) return;
  const people = myPeople(vehicle);
  if (!people.length) {
    ui.notifications.warn(L("GetIn.NoOne"));
    return;
  }
  const uuid = await pick(L("GetIn.Title", { vehicle: vehicle.name }), L("GetIn.Who"), people.map((p) => ({ id: p.uuid, label: p.name })));
  if (!uuid) return;
  const at = findSeat(uuid, vehicle);
  const free = r.vehicle.seats.filter((s) => hasRoom(s) && s.id !== at?.seat.id);
  if (!free.length && !at) {
    ui.notifications.warn(L("Reason.full"));
    return;
  }
  const options = [...free.map((s) => ({ id: s.id, label: s.name })), ...(at ? [{ id: "out", label: L("Action.GetOut") }] : [])];
  // One seat is still a question: a click on a token shouldn't board it.
  const seat = await Compat.DialogV2.wait({
    classes: CLASSES_CSS, window: { title: L("GetIn.Title", { vehicle: vehicle.name }) }, content: `<p>${esc(L("GetIn.Seat"))}</p>`, rejectClose: false,
    buttons: options.map((o, i) => ({ action: `seat${i}`, label: o.label, default: i === 0, callback: () => o.id }))
  });
  const person = actorOf(uuid);
  if (seat === "out") tell(await api.leave(person, { vehicle }));
  else if (typeof seat === "string") await seatWithCare(person, vehicle, seat);
}

/** Is there anything for this user in "Get in…" on this vehicle? */
export const mayGetIn = (vehicle) => {
  const people = myPeople(vehicle);
  return people.some((p) => ["seat", "leave"].some((a) => {
    const r = can(game.user, a, vehicle, { person: p });
    return r.ok || r.reason === "full";
  }));
};

export async function newVehicleDialog(folder = null) {
  const content = await Compat.renderTemplate(`${TEMPLATES}/dialogs/new-vehicle.hbs`, {
    classes: CLASSES.map((c) => ({ id: c.id, label: L(`Class.${c.id}`), kind: c.kind, sdp: c.sdp, move: c.move, seats: c.seats.reduce((n, s) => n + s.places, 0), selected: c.id === "compactGroundcar" })),
    kinds: KINDS.map((k) => ({ id: k, label: L(`Kind.${k}`), selected: k === "land" }))
  });
  const form = await Compat.DialogV2.prompt({
    classes: CLASSES_CSS, window: { title: L("New.Title"), icon: "fa-solid fa-car-side" }, content, rejectClose: false,
    // A class brings its own kind; picking another kind afterwards makes it a custom build of that class.
    render: (event, dialog) => {
      const el = dialog.element.querySelector("form") ?? dialog.element;
      el.querySelector("[name=class]")?.addEventListener("change", (ev) => {
        const kind = CLASSES.find((c) => c.id === ev.target.value)?.kind;
        const select = el.querySelector("[name=kind]");
        if (kind) select.value = kind;
        select.disabled = !!kind;
      });
    },
    ok: { label: L("New.Create"), icon: "fa-solid fa-plus", callback: (event, button) => ({ name: button.form.elements.name.value, id: button.form.elements.class.value, kind: button.form.elements.kind.value }) }
  });
  if (!form) return null;
  const done = tell(await createFromClass(form.id, { name: form.name.trim(), kind: form.kind, folder }));
  if (done.ok) done.actor.sheet.render(true);
  return done;
}
