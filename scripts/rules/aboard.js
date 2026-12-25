import { MODULE_ID } from "../constants.js";

/** Items aboard: which are guns, fittings, plating and cargo. Works on RED items or plain data. */
const flag = (item, key) => item?.flags?.[MODULE_ID]?.[key];

/** Rules items, not things: never listed as cargo. */
export const CORE_TYPES = ["skill", "role", "criticalInjury"];

export const mountedSeat = (item) => {
  const s = flag(item, "seat");
  return typeof s === "string" && s ? s : null;
};
export const isUpgrade = (item) => item?.type === "itemUpgrade" || item?.type === "cyberware";
/** Only an explicit `true` is fitted. No mark means not fitted; what we write always says which. */
export const isFitted = (item) => isUpgrade(item) && flag(item, "fitted") === true;
export const isPlating = (item) => item?.type === "armor" && item.system?.isBodyLocation !== false && !item.system?.isShield;
export const isFittedPlating = (item) => item?.type === "armor" && item.system?.equipped === "equipped";
export const isInstalledInside = (item) => item?.system?.isInstalled === true;

/** Installed chrome that is a weapon fires as one of a suit's guns. */
export const isBuiltIn = (item) => item?.type === "cyberware" && isFitted(item) && item.system?.isWeapon === true;

/** Upgrades that carry a gun: Neon Hub's names, from the Core Rules' Heavy Weapon Mount. */
const WEAPON_MOUNT = /^(vehicle heavy weapons? mount|dual weapon mount)\b/i;

/**
 * House rule: who fires a weapon mount when there's no gunner. With a mount fitted and no seat but
 * the driver's that fires, the driver does. Returns the driver's seat, or null when the rule
 * doesn't apply (nor does it when that seat's own "can fire" switch is off).
 * This is the only place that decides it: return null here to have such guns refused instead.
 */
export function driverFiresMounts(items, seats) {
  const driver = seats.find((s) => s.drives);
  if (!driver?.fires || seats.some((s) => s !== driver && s.fires)) return null;
  return [...items].some((i) => i.type === "itemUpgrade" && isFitted(i) && WEAPON_MOUNT.test(i.name ?? "")) ? driver : null;
}

/** The seat a gun meant for `seat` goes on: that one if it fires, else by the rule above, else null. */
export const gunSeatFor = (items, seats, seat) => (seat?.fires ? seat : driverFiresMounts(items, seats));

/** Everything aboard sorted into what the sheet shows. A gun whose seat is gone counts as loose. */
export function sortItems(items, seats = []) {
  const ids = new Set(seats.map((s) => s.id));
  const out = { guns: [], loose: [], plating: [], upgrades: [], cargo: [], injuries: [] };
  for (const item of items) {
    if (item.type === "criticalInjury") out.injuries.push(item);
    if (CORE_TYPES.includes(item.type) || item.system?.core === true) continue;
    // An attachment travels with what it's in. Loaded ammo is the stack reloads draw from: shown while any is left.
    if (isInstalledInside(item) && item.type !== "cyberware" && !(item.type === "ammo" && Number(item.system.amount) > 0)) continue;
    if (item.type === "weapon" && ids.has(mountedSeat(item))) out.guns.push(item);
    else if (isBuiltIn(item)) {
      out.guns.push(item);
      out.upgrades.push(item);
    } else if (isFitted(item)) out.upgrades.push(item);
    else if (isInstalledInside(item) && item.type !== "ammo") continue;
    else {
      if (item.type === "weapon") out.loose.push(item);
      if (isFittedPlating(item)) {
        out.plating.push(item);
        continue;
      }
      if (item.type === "armor") out.plating.push(item);
      out.cargo.push(item);
    }
  }
  return out;
}

export function groupCargo(items, search = "") {
  const q = String(search).trim().toLowerCase();
  const groups = new Map();
  for (const item of items) {
    if (q && !item.name.toLowerCase().includes(q)) continue;
    if (!groups.has(item.type)) groups.set(item.type, []);
    groups.get(item.type).push(item);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([type, list]) => ({ type, items: list.sort((a, b) => a.name.localeCompare(b.name)) }));
}

export const countItems = (items) => items.reduce((n, i) => n + Math.max(1, Math.trunc(Number(i.system?.amount ?? 1)) || 1), 0);

/** An ACPA carries six guns and six pieces of chrome: more is warned about, not refused. */
export const SUIT_LIMITS = { guns: 6, chrome: 6 };

/** Does something fitted cover the weak points? */
export const coversWeakPoints = (names) => names.filter((n) => /reinforced\s+(hull|tires?|tyres?)|self[- ]?sealing/i.test(n));

/* ------------------------------------------ */
/*  Firing                                    */
/* ------------------------------------------ */

export const MODES = ["attack", "aimed", "autofire", "suppressive", "damage"];
const AUTO_TYPES = ["smg", "heavySmg", "assaultRifle"];

/** How a weapon can be fired. */
export function modesOf(item) {
  const s = item?.system ?? {};
  const out = ["attack", "aimed"];
  if (s.isRanged !== true) return out;
  if (Number(s.fireModes?.autoFire) > 0 || AUTO_TYPES.includes(s.weaponType)) out.push("autofire");
  if (s.fireModes?.suppressiveFire === true) out.push("suppressive");
  return out;
}

export const roundsFor = (mode) => (["autofire", "suppressive"].includes(mode) ? 10 : 1);

/** Rounds enough for one more attack? A melee weapon always has. */
export function hasRounds(item, mode) {
  if (mode === "damage" || item?.system?.isRanged !== true) return true;
  return (Number(item.system.magazine?.value) || 0) >= roundsFor(mode);
}

/** The Skill an attack goes by. */
export const attackSkill = (item, mode) => (["autofire", "suppressive"].includes(mode) ? "Autofire" : item?.system?.weaponSkill || null);

/**
 * May this person fire this gun? Everything that can be known before a dialog opens.
 * @param {object} o - { seat: the person's SeatData, gun: { seat, builtIn }, item, mode, destroyed, suit, hasSkill, broken }
 * @returns {string|null} a Reason, or null when they may
 */
export function fireRefusal({ seat, gun, item, mode = "attack", destroyed = false, suit = false, hasSkill = true, broken = false }) {
  if (!seat) return "notAboard";
  if (!gun) return "notMounted";
  if (!gun.builtIn && !gun.seat) return "notMounted";
  if (gun.seat && gun.seat !== seat.id) return "wrongSeat";
  if (!seat.fires) return "seatDoesNotFire";
  if ((destroyed && suit) || broken) return "destroyed";
  if (mode !== "damage" && !hasSkill) return "noSkill";
  if (!hasRounds(item, mode)) return "noAmmo";
  return null;
}

/** A full-body conversion: Neon Hub's mark, else chrome or an upgrade that says so by name. */
export function isFullBody(actor) {
  const hub = actor?.flags?.["cpr-neon-hub"];
  if (hub?.fbc?.body || hub?.fbcBody) return true;
  return [...(actor?.items ?? [])].some((i) => i.type === "cyberware" && i.system?.isInstalled === true && /\bfbc\b|full[- ]body (conversion|cyborg|replacement)/i.test(i.name ?? ""));
}
