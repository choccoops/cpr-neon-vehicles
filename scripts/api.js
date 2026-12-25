import { API_VERSION } from "./constants.js";
import { onLoan, can, trueOwner } from "./access.js";
import { Convert } from "./convert.js";
import { createVehicle } from "./create.js";
import { Items } from "./items.js";
import { Rolls } from "./rolls.js";
import { Socket } from "./socket.js";
import { controlSkill, techSkill } from "./rules/kinds.js";
import { wear } from "./rules/protection.js";
import { countItems, isUpgrade, sortItems } from "./rules/aboard.js";
import { driverOf, freeSeats } from "./rules/seats.js";
import { ok } from "./rules/reasons.js";
import { actorOf, fail, report } from "./util.js";
import { cargoWeight, findSeat, fittedOn, guns, isManaged, isVehicle, oldModuleOn, read, sdpOf, seatViews, spOf, view, vehicles } from "./store.js";

const user = (u) => (typeof u === "string" ? game.users.get(u) : u) ?? null;
/** Reading never throws for game reasons: a surprise in the data gives the empty answer. */
const safe = (empty, fn) => (...args) => {
  try {
    return fn(...args) ?? empty();
  } catch (err) {
    report("api", err);
    return empty();
  }
};
const nothing = () => null;
const list = () => [];
const no = () => false;

/** A vehicle to change from here: old data is converted by the GM's client first. */
async function ready(vehicle) {
  const actor = actorOf(vehicle);
  if (!isVehicle(actor)) return fail("notVehicle");
  if (!isManaged(actor)) return fail(oldModuleOn() ? "notManaged" : "notVehicle");
  if (read(actor)?.legacy) {
    const done = await Socket.request(game.user.isGM ? "convert" : "record", game.user.isGM ? { vehicles: [actor.uuid] } : { vehicle: actor.uuid, patch: {} });
    if (!done.ok) return done;
  }
  return ok({ actor });
}

/** Items are written by the vehicle's owners; who set them up isn't someone on loan. */
async function editing(vehicle, fn) {
  const v = await ready(vehicle);
  if (!v.ok) return v;
  if (!trueOwner(game.user, v.actor)) return fail("notAllowed");
  try {
    return await fn(v.actor);
  } catch (err) {
    report("api", err);
    return fail("error");
  }
}

const ask = (op, args) => Socket.request(op, args);
const uuidOf = (thing) => actorOf(thing)?.uuid ?? null;
const amount = (n) => (n === Infinity ? "all" : n === -Infinity ? "-all" : Number(n));

/** The public API: docs/API.md. */
export const api = {
  version: API_VERSION,

  /* Reading */
  isVehicle: safe(no, (a) => isVehicle(actorOf(a))),
  isManaged: safe(no, (a) => isManaged(actorOf(a))),
  get: safe(nothing, (v) => view(actorOf(v))),
  kind: safe(nothing, (v) => read(actorOf(v))?.vehicle.kind),
  isSuit: safe(no, (v) => read(actorOf(v))?.vehicle.kind === "suit"),
  controlSkill: safe(nothing, (v) => controlSkill(read(actorOf(v))?.vehicle.kind)),
  techSkill: safe(nothing, (v) => techSkill(read(actorOf(v))?.vehicle.kind)),
  seats: safe(list, (v) => seatViews(actorOf(v))),
  crew: safe(list, (v) => {
    const r = read(actorOf(v));
    const driver = driverOf(r?.vehicle.seats ?? []);
    return (r?.vehicle.seats ?? []).flatMap((s) => s.crew.map((uuid, index) => {
      const actor = actorOf(uuid);
      return { uuid, actor, name: actor?.name ?? "", seat: s.id, seatName: s.name, index, driver: uuid === driver };
    }));
  }),
  driver: safe(nothing, (v) => actorOf(driverOf(read(actorOf(v))?.vehicle.seats ?? []))),
  seatOf: safe(nothing, (p, { vehicle = null } = {}) => {
    const uuid = uuidOf(p);
    return uuid ? findSeat(uuid, vehicle ? actorOf(vehicle) : null) : null;
  }),
  vehicleOf: safe(nothing, (p) => (uuidOf(p) ? findSeat(uuidOf(p))?.vehicle : null)),
  isOnLoan: safe(no, (u, v) => !!user(u) && onLoan(user(u), actorOf(v))),
  freeSeats: safe(list, (v, { forPerson = null } = {}) => {
    const actor = actorOf(v);
    const free = new Set(freeSeats(read(actor)?.vehicle.seats ?? [], uuidOf(forPerson)).map((s) => s.id));
    return seatViews(actor).filter((s) => free.has(s.id));
  }),
  guns: safe(list, (v, options = {}) => guns(actorOf(v), options)),
  upgrades: safe(list, (v, { mountedOnly = true } = {}) => {
    const actor = actorOf(v);
    const r = read(actor);
    return r ? actor.items.filter((i) => isUpgrade(i) && (!mountedOnly || fittedOn(i, r.legacy))) : [];
  }),
  condition: safe(nothing, (v) => {
    const actor = actorOf(v);
    const r = read(actor);
    if (!r) return null;
    const sdp = sdpOf(actor);
    const items = [...actor.items];
    return {
      sdp, sp: spOf(actor), level: wear(sdp.value, sdp.max),
      glass: r.vehicle.seats.filter((s) => s.glass.fitted).map((s) => ({ seat: s.id, name: s.name, hp: s.glass.hp, max: s.glass.max })),
      ablated: items.filter((i) => i.type === "armor" && (i.system.bodyLocation?.ablation > 0 || i.system.headLocation?.ablation > 0)),
      injuries: items.filter((i) => i.type === "criticalInjury")
    };
  }),
  cargo: safe(() => ({ items: [], count: 0, weight: null }), (v) => {
    const actor = actorOf(v);
    const r = read(actor);
    if (!r) return null;
    const legacy = new Set(r.legacy ? guns(actor).map((g) => g.id) : []);
    const items = sortItems(actor.items, r.vehicle.seats).cargo.filter((i) => !legacy.has(i.id) && !(r.legacy && fittedOn(i, true)));
    return { items, count: countItems(items), weight: cargoWeight(actor) };
  }),
  can: (u, action, v, options = {}) => {
    try {
      return user(u) ? can(user(u), action, actorOf(v), options ?? {}) : fail("badRequest");
    } catch (err) {
      report("api", err);
      return fail("error");
    }
  },

  /* Changing */
  create: (data) => createVehicle(data).catch((err) => (report("create", err), fail("error"))),
  async adopt(actor, { kind, seats } = {}) {
    const a = actorOf(actor);
    if (!a || !["mook", "character"].includes(a.type)) return fail("badRequest");
    const done = await ask("adopt", { vehicle: a.uuid, patch: { ...(kind ? { kind } : {}), ...(seats ? { seats } : {}) } });
    return done.ok ? ok({ actor: a }) : done;
  },
  seat: (person, vehicle, seat = null, { overfill = false } = {}) => ask("seat", { person: uuidOf(person), vehicle: uuidOf(vehicle), seat, overfill }),
  leave: (person, { vehicle = null } = {}) => ask("leave", { person: uuidOf(person), vehicle: uuidOf(vehicle) }),
  clear: (vehicle, { seat = null } = {}) => ask("clear", { vehicle: uuidOf(vehicle), seat }),
  swap: (a, b) => ask("swap", { a: uuidOf(a), b: uuidOf(b) }),
  mount: (vehicle, weapon, seat) => editing(vehicle, (v) => Items.mount(v, weapon, seat)),
  unmount: (vehicle, weapon) => editing(vehicle, (v) => Items.unmount(v, weapon)),
  setFitted: (vehicle, item, on) => editing(vehicle, (v) => Items.setFitted(v, item, on)),
  async updateSeat(vehicle, seat, patch) {
    const done = await ask("updateSeat", { vehicle: uuidOf(vehicle), seat, patch });
    return done.ok ? ok({ seat: api.seats(vehicle).find((s) => s.id === done.seat) ?? null }) : done;
  },
  async setSeats(vehicle, seats) {
    const done = await ask("setSeats", { vehicle: uuidOf(vehicle), seats });
    return done.ok ? ok({ seats: api.seats(vehicle), evicted: done.evicted, unmounted: done.unmounted }) : done;
  },
  damageGlass: (vehicle, seat, n) => ask("glass", { vehicle: uuidOf(vehicle), seat, amount: amount(n) }),
  repairGlass: (vehicle, seat, n = Infinity) => ask("glass", { vehicle: uuidOf(vehicle), seat, amount: amount(-n) }),
  repair: (vehicle, parts = {}) => ask("repair", { vehicle: uuidOf(vehicle), parts }),
  fire: (person, weapon, options = {}) => Rolls.fire(person, weapon, options).catch((err) => (report("fire", err), fail("error"))),
  rollSkill: (person, skill, options = {}) => Rolls.rollSkill(person, skill, options).catch((err) => (report("skill", err), fail("error"))),
  reload: (person, weapon, options = {}) => Rolls.reload(person, weapon, options).catch((err) => (report("reload", err), fail("error"))),
  convert: (actors = null, { dryRun = false } = {}) => ask("convert", { vehicles: (actors ? [actors].flat().map(uuidOf).filter(Boolean) : Convert.waiting().map((a) => a.uuid)), dryRun }),
  sync: (vehicle = null) => ask("sync", { vehicle: uuidOf(vehicle) }),

  /** Beyond version 1 of the specification. */
  undo: (actors) => ask("undo", { vehicles: [actors].flat().map(uuidOf).filter(Boolean) }),
  release: (vehicle) => ask("release", { vehicle: uuidOf(vehicle) }),
  /** Kind, speed text, crew lock (GM). */
  setRecord: (vehicle, patch) => ask("record", { vehicle: uuidOf(vehicle), patch }),
  all: safe(list, () => [...vehicles()])
};
