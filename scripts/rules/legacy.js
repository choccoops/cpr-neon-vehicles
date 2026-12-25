import { HUB_ID, NCM_ID } from "../constants.js";
import { repairSeat, repairVehicle, STATS } from "./seats.js";

/**
 * Data of the older vehicle sheet module, read into ours. This is the only file that knows its
 * names (tools/check.mjs sees to it). Flags are read as plain properties: getFlag throws for a
 * module that isn't active. Nothing here writes, and nothing old is ever changed.
 */
export const OLD_ID = "mmutons-cyberpunk-red-vas";
export const OLD_WEIGHT_ID = "mmutons-cyberpunk-red-weight-system";

const old = (doc) => doc?.flags?.[OLD_ID] ?? null;
const list = (v) => (Array.isArray(v) ? v : []);

export const oldSheet = (actor) => {
  const s = actor?.flags?.core?.sheetClass;
  return typeof s === "string" && s.startsWith(`${OLD_ID}.`) ? s : null;
};
export const hasOldData = (actor) => Array.isArray(old(actor)?.positions) || !!oldSheet(actor);
/** Does an update touch old data? */
export const touchesOld = (changes) => !!changes?.flags && OLD_ID in changes.flags;

export const isHubVehicle = (actor) => !!actor?.flags?.[HUB_ID]?.vehicle2070;
export const isHubSuit = (actor) => !!actor?.flags?.[HUB_ID]?.acpa2070;

export function oldGunSeat(item) {
  const s = old(item)?.mountedPosition;
  return item?.type === "weapon" && typeof s === "string" && s ? s : null;
}
export function oldFitted(item) {
  if (item?.type === "itemUpgrade") return old(item)?.mounted === true;
  if (item?.type === "cyberware") return old(item)?.installed === true;
  return false;
}
export const oldCapacity = (actor) => {
  const n = Number(actor?.flags?.[OLD_WEIGHT_ID]?.vehicleCapacity);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** "REF:-2, DEX:+1, REF:=2" as rows, and the parts that say nothing. */
export function parseStatMods(text) {
  const rows = [];
  const bad = [];
  for (const part of String(text ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^([a-z]+)\s*:\s*(=?)\s*([+-]?\d+)$/i.exec(part);
    const stat = m?.[1].toLowerCase();
    if (!m || !STATS.includes(stat)) bad.push(part);
    else rows.push({ stat, how: m[2] ? "set" : "add", value: Number(m[3]) });
  }
  return { rows, bad };
}

const splitSkills = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map((x) => String(x).trim()).filter(Boolean);

const CONTROL = { "pilot air vehicle": "air", "pilot sea vehicle": "sea", "drive land vehicle": "land" };
const DRIVES = /driver|pilot|cockpit|helm|rider/i;
const GUNS = /gunner|turret/i;

function seatKind(name, suit) {
  if (/co[-\s]?pilot/i.test(name)) return "copilot";
  if (/driver|cockpit|helm|pilot/i.test(name)) return suit ? "suit" : "driver";
  if (GUNS.test(name)) return "gunner";
  if (/cabin/i.test(name)) return "cabin";
  if (/passenger|back|side/i.test(name)) return "passenger";
  return "custom";
}

function vehicleKind(actor, skillsBySeat) {
  if (isHubSuit(actor)) return "suit";
  const hub = actor?.flags?.[HUB_ID]?.vehicle2070?.kind;
  if (["land", "sea", "air"].includes(hub)) return hub;
  if (actor?.flags?.[NCM_ID]?.suit === true) return "suit";
  const all = skillsBySeat.flat().map((s) => s.toLowerCase());
  for (const [skill, kind] of Object.entries(CONTROL)) if (all.includes(skill)) return kind;
  return all.includes("athletics") ? "bike" : "land";
}

const seatDrives = (name, skills) => skills.some((s) => s.toLowerCase() in CONTROL) || DRIVES.test(name);

/** The drives switch of each old seat, which the old data didn't have. */
export function inferDrives(names, skillsBySeat, hubVehicle = false) {
  const out = names.map((name, i) => !(hubVehicle && GUNS.test(name)) && seatDrives(name, skillsBySeat[i]));
  if (out.length && !out.includes(true)) out[0] = true;
  return out;
}

/**
 * An actor's old data in our shapes.
 * @param {object} actor - anything with flags and items
 * @param {object} [o]
 * @param {(uuid: string) => boolean} [o.resolves] - does the UUID still lead to someone?
 * @param {(uuid: string) => string|null} [o.elsewhere] - the name of another vehicle they're already in
 * @returns {{ vehicle, items: [{ _id, seat?, fitted? }], warnings: [{ code, data }] } | null}
 */
export function readOld(actor, { resolves = () => true, elsewhere = () => null } = {}) {
  if (!hasOldData(actor)) return null;
  const warnings = [];
  const warn = (code, data) => warnings.push({ code, data });
  const rank = (p) => (Number.isFinite(Number(p.order)) ? Number(p.order) : 0);
  const positions = list(old(actor)?.positions)
    .filter((p) => p && typeof p === "object")
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map((x) => x.p);
  const skills = positions.map((p) => splitSkills(p.skills));
  const names = positions.map((p) => String(p.name ?? ""));
  const kind = vehicleKind(actor, skills);
  const drives = inferDrives(names, skills, isHubVehicle(actor));
  const seen = new Set();
  const seats = positions.map((p, i) => {
    const seat = names[i] || `#${i + 1}`;
    const { rows, bad } = parseStatMods(p.statMods);
    if (bad.length) warn("statText", { seat, text: bad.join(", ") });
    if (p.matchVehicleMove === true && p.matchOccupantMove === true) warn("bothLinks", { seat });
    const crew = [];
    for (const uuid of list(p.occupants)) {
      if (typeof uuid !== "string" || !uuid) continue;
      if (!resolves(uuid)) warn("gone", { seat, uuid });
      else if (seen.has(uuid)) warn("twice", { seat, uuid });
      else {
        const other = elsewhere(uuid);
        if (other) warn("elsewhere", { seat, uuid, vehicle: other });
        else crew.push(uuid);
      }
      seen.add(uuid);
    }
    const places = Math.max(1, Math.trunc(Number(p.maxOccupants)) || 1);
    if (crew.length > places) warn("over", { seat, crew: crew.length, places });
    const max = Number(p.glassHpMax) || 0;
    const hp = p.glassHp === undefined || p.glassHp === null || p.glassHp === "" ? max : Number(p.glassHp);
    return {
      id: p.id,
      name: p.name,
      kind: seatKind(names[i], kind === "suit"),
      places,
      drives: drives[i],
      fires: p.canControlWeapons === true,
      movesToken: p.grantsTokenControl === true,
      skills: skills[i],
      stats: rows,
      // Read these two twice: "match vehicle" changes the occupant, "match occupant" the vehicle.
      links: { move: p.matchVehicleMove === true ? "crewFromVehicle" : p.matchOccupantMove === true ? "vehicleFromCrew" : "none", ref: p.matchOccupantRef === true },
      glass: { fitted: p.bulletproofGlass === true, hp, max },
      crew
    };
  });
  const vehicle = repairVehicle({ kind, speed: old(actor)?.speed ?? "", seats });
  const ids = new Set(vehicle.seats.map((s) => s.id));
  const items = [];
  for (const item of actor.items ?? []) {
    const _id = item._id ?? item.id;
    const seat = oldGunSeat(item);
    if (seat && ids.has(seat)) items.push({ _id, seat });
    else if (seat) warn("gunSeat", { weapon: item.name });
    if (oldFitted(item)) items.push({ _id, fitted: true });
  }
  return { vehicle, items, warnings };
}

/** Everyone the old data lists, whether or not we keep them. */
export const oldCrew = (actor) => list(old(actor)?.positions).flatMap((p) => list(p?.occupants)).filter((u) => typeof u === "string");

/** Is this one of the old module's effects, put on by the vehicle with this actor id? */
export const isOldCrewEffect = (effect, vehicleId) => old(effect)?.managedBy === vehicleId;
export const isOldVehicleEffect = (effect) => !!(old(effect)?.occupantMovePos || old(effect)?.occupantRefPos);

/** The world's own seat templates, from the old setting. */
export function oldTemplates(value) {
  return list(value)
    .filter((t) => t && typeof t === "object" && t.builtIn !== true)
    .map((t) => {
      const kind = seatKind(String(t.name ?? ""), false);
      const skills = splitSkills(t.skills);
      const max = Number(t.glassHpMax) || 0;
      const { id, crew, ...seat } = repairSeat({
        name: t.name, kind, places: t.maxOccupants,
        drives: seatDrives(String(t.name ?? ""), skills),
        fires: t.canControlWeapons === true,
        movesToken: t.grantsTokenControl === true,
        skills,
        stats: parseStatMods(t.statMods).rows,
        links: { move: t.matchVehicleMove === true ? "crewFromVehicle" : t.matchOccupantMove === true ? "vehicleFromCrew" : "none", ref: t.matchOccupantRef === true },
        glass: { fitted: t.bulletproofGlass === true, hp: t.glassHp ?? max, max }
      });
      return seat;
    });
}

/** Players with full access who have no one aboard: probably left behind by the old module. */
export function strayOwners(ownership, users, aboard) {
  return users.filter((u) => !u.isGM && ownership?.[u.id] === 3 && !aboard.has(u.id)).map((u) => u.id);
}
