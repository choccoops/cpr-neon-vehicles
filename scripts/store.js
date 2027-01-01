import { MODULE_ID, NCM_ID, HOME_ID } from "./constants.js";
import { emptied, repairVehicle, seatById, seatOf, viewSeat, capacity, everyone, driverOf } from "./rules/seats.js";
import { hasOldData, isHubSuit, isHubVehicle, oldFitted, oldGunSeat, readOld, OLD_ID } from "./rules/legacy.js";
import { isBuiltIn, isFitted, isUpgrade, mountedSeat } from "./rules/aboard.js";
import { moduleActive } from "./util.js";

/** Reading vehicles: our record, or old data on the fly. Never writes, never throws. */
export const flagsOf = (doc) => doc?.flags?.[MODULE_ID] ?? {};
export const oldModuleOn = () => moduleActive(OLD_ID);

/**
 * An unlinked token shows its world actor's data until its own differs, and the world actor's crew
 * aren't sitting in the token too: they only count once the token has seats of its own. (Foundry keeps
 * only what differs, so a token can have, say, its own speed and still show its world actor's seats.)
 */
export const borrowed = (actor) => actor.isToken === true && !actor.token?.delta?._source?.flags?.[MODULE_ID]?.vehicle?.seats;

/** @returns {{ vehicle: object, legacy: boolean, items?: object[] }|null} */
export function read(actor) {
  if (!actor) return null;
  const raw = flagsOf(actor).vehicle;
  if (raw) {
    const vehicle = repairVehicle(raw);
    if (vehicle && borrowed(actor)) vehicle.seats = emptied(vehicle.seats);
    if (vehicle) return { vehicle, legacy: false };
  }
  const old = readOld(actor);
  return old ? { vehicle: old.vehicle, legacy: true } : null;
}

export const isVehicle = (actor) => !!actor && (!!flagsOf(actor).vehicle || hasOldData(actor) || isHubVehicle(actor) || isHubSuit(actor));
export const isManaged = (actor) => !!actor && (!!flagsOf(actor).vehicle || (hasOldData(actor) && !oldModuleOn()));

/** Where a weapon is mounted and whether a fitting is on, by whichever data the vehicle has. */
export const seatOfGun = (item, legacy) => (legacy ? oldGunSeat(item) : mountedSeat(item));
export const fittedOn = (item, legacy) => (legacy ? isUpgrade(item) && oldFitted(item) : isFitted(item));

export const modeKey = (weaponId) => `firetype-${weaponId}`;
export const fireMode = (actor, weaponId) => {
  const m = actor.flags?.[game.system.id]?.[modeKey(weaponId)];
  return ["aimed", "autofire", "suppressive"].includes(m) ? m : "attack";
};

export function guns(actor, { seat = null, mountedOnly = true } = {}) {
  const r = read(actor);
  if (!r) return [];
  const ids = new Set(r.vehicle.seats.map((s) => s.id));
  const out = [];
  for (const item of actor.items) {
    const chrome = item.type === "cyberware" && item.system?.isWeapon === true && fittedOn(item, r.legacy);
    if (item.type !== "weapon" && !chrome) continue;
    const at = item.type === "weapon" ? seatOfGun(item, r.legacy) : null;
    const place = at && ids.has(at) ? at : null;
    if (mountedOnly && !place && !chrome) continue;
    if (seat && place !== seat && !(chrome && r.vehicle.seats.find((s) => s.fires)?.id === seat)) continue;
    const ranged = item.system?.isRanged === true;
    out.push({
      id: item.id, item, seat: place, builtIn: chrome, mode: fireMode(actor, item.id),
      rounds: ranged ? Number(item.system.magazine?.value) || 0 : null,
      magazine: ranged ? Number(item.getMagazineCapacity?.() ?? item.system.magazine?.max) || 0 : null
    });
  }
  return out;
}

export function seatViews(actor, r = read(actor)) {
  if (!r) return [];
  const list = guns(actor);
  return r.vehicle.seats.map((s, i) => viewSeat(s, i, list.filter((g) => g.seat === s.id).map((g) => g.id)));
}

const pair = (o) => ({ value: Number(o?.value) || 0, max: Number(o?.max) || 0 });
export const sdpOf = (actor) => pair(actor.system?.derivedStats?.hp);

/**
 * SP at a location: the armor Cyberpunk RED tracks, which it only does when armor was fitted from a
 * sheet. With none tracked, the equipped armor with the highest SP there, which is what RED soaks with.
 */
function armorSp(actor, tracked, covers, location) {
  const t = actor.system?.externalData?.[tracked];
  if (t?.id) return pair(t);
  let best = { value: 0, max: 0 };
  for (const { type, system } of actor.items ?? []) {
    if (type !== "armor" || system?.equipped !== "equipped" || system[covers] !== true) continue;
    const max = Number(system[location]?.sp) || 0;
    const value = Math.max(0, max - (Number(system[location]?.ablation) || 0));
    if (max > best.max || (max === best.max && value > best.value)) best = { value, max };
  }
  return best;
}
export const spOf = (actor) => armorSp(actor, "currentArmorBody", "isBodyLocation", "bodyLocation");
export const headSpOf = (actor) => armorSp(actor, "currentArmorHead", "isHeadLocation", "headLocation");

export function view(actor) {
  const r = read(actor);
  if (!r) return null;
  const { seats } = r.vehicle;
  return {
    uuid: actor.uuid, id: actor.id, name: actor.name, kind: r.vehicle.kind, speed: r.vehicle.speed, legacy: r.legacy,
    sdp: sdpOf(actor), sp: spOf(actor), move: Number(actor.system?.stats?.move?.value) || 0,
    capacity: capacity(seats), aboard: everyone(seats).length, driver: driverOf(seats), crewLocked: r.vehicle.crewLocked,
    seats: seatViews(actor, r)
  };
}

/** Every vehicle there is: world actors, and unlinked tokens in every scene. */
export function* vehicles() {
  for (const actor of game.actors) if (isVehicle(actor)) yield actor;
  for (const scene of game.scenes) {
    for (const token of scene.tokens) {
      if (token.actorLink) continue;
      if (!isVehicle(token.baseActor ?? game.actors.get(token.actorId)) && !isVehicle(token.delta?._source)) continue;
      if (isVehicle(token.actor)) yield token.actor;
    }
  }
}

/** Has this actor tokens on the map (on one scene, when it's named), every one of them hidden? */
export function unseen(actor, sceneId = null) {
  const isTheirs = (t) => (actor.isToken ? t.id === actor.token?.id : t.actorLink && t.actorId === actor.id);
  const tokens = [...game.scenes].filter((s) => !sceneId || s.id === sceneId).flatMap((s) => [...s.tokens].filter(isTheirs));
  return tokens.length > 0 && tokens.every((t) => t.hidden);
}

/** Someone's place: the first vehicle they're found in. */
export function findSeat(uuid, vehicle = null) {
  for (const v of vehicle ? [vehicle] : vehicles()) {
    const r = read(v);
    const seat = r && seatOf(r.vehicle.seats, uuid);
    if (seat) return { vehicle: v, seat: seatViews(v, r).find((s) => s.id === seat.id) };
  }
  return null;
}

/** An unlinked actor in the sidebar stands for any number of people: seated anywhere, given nothing. */
export const isGeneric = (actor) => !!actor && !actor.isToken && actor.prototypeToken?.actorLink !== true;

export const crewLockedFor = (r, actor) => r.vehicle.crewLocked && !(r.vehicle.kind === "suit" && sdpOf(actor).value <= 0);

/** What comparing before and after needs (rules/diff.js). */
export function snapshot(actor) {
  const r = read(actor);
  if (!r) return null;
  const mounted = {};
  const fitted = {};
  for (const item of actor.items ?? []) {
    if (item.type === "weapon") {
      const s = seatOfGun(item, r.legacy);
      if (s && seatById(r.vehicle.seats, s)) mounted[item.id] = s;
    } else if (isUpgrade(item)) fitted[item.id] = fittedOn(item, r.legacy);
  }
  return { seats: r.vehicle.seats, guns: mounted, fitted, sdp: sdpOf(actor), legacy: r.legacy };
}

/* ------------------------------------------ */
/*  Neighbours                                */
/* ------------------------------------------ */

/** Neon Combat Manager hides who's aboard: from this vehicle's own setting, else the world's. */
export function concealed(actor) {
  if (!moduleActive(NCM_ID)) return false;
  const own = actor.flags?.[NCM_ID]?.occupantsConcealed;
  if (typeof own === "boolean") return own;
  try {
    return game.settings.get(NCM_ID, "occupantsShown") !== "shown";
  } catch {
    return false;
  }
}

/** Does this user know everyone aboard: the GM, the vehicle's owner, or someone in it? */
export function knowsCrew(user, actor, r = read(actor)) {
  if (user.isGM || actor.testUserPermission(user, "OWNER")) return true;
  return everyone(r?.vehicle.seats ?? []).some((p) => fromUuidSync(p.uuid)?.testUserPermission?.(user, "OWNER"));
}

export function cargoWeight(actor) {
  if (!moduleActive(HOME_ID)) return null;
  try {
    const w = game.modules.get(HOME_ID).api?.weight?.(actor);
    return w && Number.isFinite(Number(w.max)) ? { current: Number(w.current) || 0, max: Number(w.max), status: w.status ?? "ok" } : null;
  } catch {
    return null;
  }
}

/** Neon At Home keeps an item's condition: gear that's Destroyed or knocked out by EMP doesn't work. */
export function isBroken(item) {
  if (!moduleActive(HOME_ID)) return false;
  const f = item.flags?.[HOME_ID]?.item ?? {};
  return ["destroyed", "dbr"].includes(f.condition) || !!f.emp;
}
export { isBuiltIn };
