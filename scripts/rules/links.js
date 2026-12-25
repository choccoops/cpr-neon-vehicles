import { MODE } from "../constants.js";
import { bicycleMove } from "./kinds.js";

/** What a seat does to whoever is in it, and what its first occupant lends the vehicle, as ActiveEffect changes. */
const path = (stat) => `system.stats.${stat}.value`;
const MODES = { add: MODE.ADD, set: MODE.OVERRIDE, atLeast: MODE.UPGRADE };

/** A stat after the seat's rows, in Foundry's own order (by priority: ten times the mode). */
export function statAfter(rows, stat, base) {
  let v = base;
  for (const how of ["add", "atLeast", "set"]) {
    for (const r of rows) {
      if (r.stat !== stat || r.how !== how) continue;
      if (how === "add") v += r.value;
      else if (how === "set") v = r.value;
      else v = Math.max(v, r.value);
    }
  }
  return v;
}

/**
 * The changes on a crew member.
 *
 * A Death Save is rolled under BODY, and the HP maximum is worked out from BODY and WILL. A seat
 * mustn't touch either, so when it moves those stats the same effect takes the difference back,
 * through the two bonuses Cyberpunk RED has for it.
 * @param {object} seat
 * @param {{ vehicleMove: number, base: { body: number, will: number } }} ctx - base: the person's stats without the seat
 */
export function crewChanges(seat, { vehicleMove = null, base = {} } = {}) {
  const out = seat.stats.map((r) => ({ key: path(r.stat), mode: MODES[r.how], value: String(r.value), cat: "stat" }));
  if (seat.links.move === "crewFromVehicle" && Number.isFinite(vehicleMove)) out.push({ key: path("move"), mode: MODE.OVERRIDE, value: String(vehicleMove), cat: "stat" });
  const body = Number(base.body);
  const will = Number(base.will);
  if (Number.isFinite(body)) {
    const nb = statAfter(seat.stats, "body", body);
    if (nb !== body) out.push({ key: "bonuses.deathSavePenalty", mode: MODE.ADD, value: String(nb - body), cat: "combat" });
    if (Number.isFinite(will)) {
      const nw = statAfter(seat.stats, "will", will);
      const hp = (b, w) => 5 * Math.ceil((b + w) / 2);
      const diff = hp(body, will) - hp(nb, nw);
      if (diff) out.push({ key: "bonuses.maxHp", mode: MODE.ADD, value: String(diff), cat: "combat" });
    }
  }
  return merged(out);
}

/**
 * The changes on the vehicle, from the first occupant of each linked seat; the first seat that says so wins.
 * @param {(uuid: string) => { move: number, ref: number, body: number }|null} statsOf - without our own effects
 */
export function vehicleChanges(seats, statsOf, kind = "land") {
  const out = [];
  const lead = (test) => {
    for (const s of seats) if (test(s) && s.crew.length) return statsOf(s.crew[0]);
    return null;
  };
  const mover = lead((s) => s.links.move === "vehicleFromCrew");
  if (Number.isFinite(mover?.move)) out.push({ key: path("move"), mode: MODE.OVERRIDE, value: String(mover.move), cat: "stat" });
  else if (kind === "bike") {
    // A bicycle's MOVE goes by its rider's BODY.
    const rider = lead((s) => s.drives);
    if (Number.isFinite(rider?.body)) out.push({ key: path("move"), mode: MODE.OVERRIDE, value: String(bicycleMove(rider.body)), cat: "stat" });
  }
  const quick = lead((s) => s.links.ref);
  if (Number.isFinite(quick?.ref)) out.push({ key: path("ref"), mode: MODE.OVERRIDE, value: String(quick.ref), cat: "stat" });
  return out;
}

/** Cyberpunk RED allows one change per key in an effect: additions are summed, and a later "set" replaces an earlier one. */
function merged(changes) {
  const out = [];
  for (const c of changes) {
    const same = out.find((o) => o.key === c.key && o.mode === c.mode);
    if (!same) out.push({ ...c });
    else if (c.mode === MODE.ADD) same.value = String(Number(same.value) + Number(c.value));
    else if (c.mode === MODE.UPGRADE) same.value = String(Math.max(Number(same.value), Number(c.value)));
    else same.value = c.value;
  }
  return out;
}

/** Do two lists of changes say the same? */
export const sameChanges = (a, b) => {
  const flat = (l) => JSON.stringify((l ?? []).map((c) => [c.key, Number(c.mode), String(c.value)]));
  return flat(a) === flat(b);
};

/** A stat as other effects leave it: for reading someone's MOVE without ours (or a link would feed itself). */
export function applyChanges(base, changes) {
  let v = Number(base) || 0;
  const sorted = [...changes].sort((a, b) => (a.priority ?? a.mode * 10) - (b.priority ?? b.mode * 10));
  for (const c of sorted) {
    const n = Number(c.value);
    if (!Number.isFinite(n)) continue;
    if (c.mode === 1) v *= n;
    else if (c.mode === 2) v += n;
    else if (c.mode === 3) v = Math.min(v, n);
    else if (c.mode === 4) v = Math.max(v, n);
    else if (c.mode === 5) v = n;
  }
  return v;
}
