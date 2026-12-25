import { KINDS, SEAT_KINDS, seatDefaults } from "./kinds.js";
import { SCHEMA_VERSION } from "../constants.js";
import { ok, no } from "./reasons.js";

/**
 * Seats as plain data: repairing what's stored, who drives, who fits where. Nothing here changes
 * its arguments; everything returned is a copy.
 */
export const STATS = ["int", "ref", "dex", "tech", "cool", "will", "luck", "move", "body", "emp"];
export const HOWS = ["add", "set", "atLeast"];
export const MOVE_LINKS = ["none", "crewFromVehicle", "vehicleFromCrew"];

const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function randomId(length = 16) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => CHARS[b % CHARS.length]).join("");
}

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const whole = (v, min, fallback) => {
  const n = typeof v === "string" && v.trim() === "" ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.trunc(n)) : fallback;
};
/** An object where an array should be (a form, or a flag written by index) reads as its values. */
const list = (v) => (Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []);

/** Seat ids are flags' values and keys in reports: nothing with a dot or a space. */
const validId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);

export function repairGlass(raw) {
  const g = isObject(raw) ? raw : {};
  const max = whole(g.max, 0, 0);
  const hp = Math.min(whole(g.hp, 0, max), max);
  return { fitted: g.fitted === true, hp, max };
}

export function repairStats(raw) {
  const out = [];
  for (const r of list(raw)) {
    const stat = typeof r?.stat === "string" ? r.stat.toLowerCase() : "";
    const value = Number(r?.value);
    if (!STATS.includes(stat) || !HOWS.includes(r?.how) || r?.value === "" || r?.value === null || !Number.isFinite(value)) continue;
    out.push({ stat, how: r.how, value: Math.trunc(value) });
  }
  return out;
}

export function repairLinks(raw) {
  const l = isObject(raw) ? raw : {};
  return { move: MOVE_LINKS.includes(l.move) ? l.move : "none", ref: l.ref === true };
}

export function repairSkills(raw) {
  const out = [];
  for (const k of list(raw)) {
    const name = text(k, 80);
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

/** One seat with every field right. `taken`: ids already used; `seated`: people already placed. */
export function repairSeat(raw, { index = 0, taken = new Set(), seated = new Set(), vehicleKind = "land" } = {}) {
  const r = isObject(raw) ? raw : {};
  const kind = SEAT_KINDS.includes(r.kind) ? r.kind : "custom";
  const def = seatDefaults(kind, vehicleKind);
  let id = validId(r.id) && !taken.has(r.id) ? r.id : null;
  // The same bad data must read the same way each time, so a missing id is made from its place in the list.
  for (let n = index; !id; n++) {
    const made = `seat${String(n).padStart(12, "0")}`;
    if (!taken.has(made)) id = made;
  }
  taken.add(id);
  const crew = [];
  for (const u of list(r.crew)) {
    if (typeof u !== "string" || !u.trim() || seated.has(u)) continue;
    seated.add(u);
    crew.push(u);
  }
  return {
    id,
    name: text(r.name, 80) || "Seat",
    kind,
    places: whole(r.places, 1, 1),
    drives: typeof r.drives === "boolean" ? r.drives : def.drives,
    fires: typeof r.fires === "boolean" ? r.fires : def.fires,
    movesToken: typeof r.movesToken === "boolean" ? r.movesToken : def.movesToken,
    skills: r.skills === undefined ? def.skills : repairSkills(r.skills),
    stats: repairStats(r.stats),
    links: repairLinks(r.links),
    glass: repairGlass(r.glass),
    crew
  };
}

/** The vehicle record with every field right, or null when there is none. */
export function repairVehicle(raw) {
  if (!isObject(raw)) return null;
  const kind = KINDS.includes(raw.kind) ? raw.kind : "land";
  const taken = new Set();
  const seated = new Set();
  return {
    v: SCHEMA_VERSION,
    kind,
    speed: text(raw.speed, 120),
    crewLocked: raw.crewLocked === true,
    seats: list(raw.seats).filter(isObject).map((r, index) => repairSeat(r, { index, taken, seated, vehicleKind: kind }))
  };
}

/** A new seat from a partial description, with its kind's defaults and an id of its own. */
export function newSeat(data = {}, vehicleKind = "land", id = randomId()) {
  return { ...repairSeat({ ...data, id }, { vehicleKind }), crew: repairSeat({ crew: data.crew }).crew };
}

export const newVehicle = ({ kind = "land", speed = "", seats = null } = {}) =>
  repairVehicle({ kind, speed, seats: (seats ?? [{ name: "Driver's Seat", kind: "driver" }]).map((x) => newSeat(x, kind)) });

/* ------------------------------------------ */
/*  Questions                                 */
/* ------------------------------------------ */

export const seatById = (seats, id) => seats.find((x) => x.id === id) ?? null;
export const seatOf = (seats, uuid) => seats.find((x) => x.crew.includes(uuid)) ?? null;
export const everyone = (seats) => seats.flatMap((x) => x.crew.map((uuid) => ({ uuid, seat: x.id })));
export const capacity = (seats) => seats.reduce((n, x) => n + x.places, 0);
export const hasRoom = (seat) => seat.crew.length < seat.places;

/**
 * Who's at the wheel: the first person in the first occupied seat that drives. A vehicle with no
 * driving seat at all goes by its first occupied seat. An empty wheel is nobody.
 */
export function driverOf(seats) {
  const wheel = seats.some((x) => x.drives) ? seats.filter((x) => x.drives) : seats;
  return wheel.find((x) => x.crew.length)?.crew[0] ?? null;
}

/** Where someone goes when no seat was named: the first with room that doesn't drive, else any with room. */
export function pickSeat(seats, uuid = null) {
  const open = seats.filter((x) => hasRoom(x) && !x.crew.includes(uuid));
  return open.find((x) => !x.drives) ?? open[0] ?? null;
}

export const freeSeats = (seats, uuid = null) => seats.filter((x) => hasRoom(x) && !(uuid && x.crew.includes(uuid)));

/** A seat as others see it, with what's worked out. */
export function viewSeat(seat, index, guns = []) {
  return {
    ...structuredClone(seat),
    index,
    free: Math.max(0, seat.places - seat.crew.length),
    over: seat.crew.length > seat.places,
    guns: [...guns]
  };
}

/* ------------------------------------------ */
/*  Getting in, out and across                */
/* ------------------------------------------ */

/**
 * Put someone in a seat of this vehicle (from another of its seats, or from outside).
 * @returns a Result with { seats, seat, from: the seat they left here or null }
 */
export function place(seats, uuid, seatId = null, { overfill = false } = {}) {
  const from = seatOf(seats, uuid);
  const target = seatId ? seatById(seats, seatId) : pickSeat(seats, uuid) ?? (overfill ? seats.find((x) => x.id !== from?.id) : null);
  if (!target) return seatId || !seats.length ? no("noSeat") : no("full");
  if (from?.id === target.id) return no("sameSeat");
  if (!hasRoom(target) && !overfill) return no("full");
  const next = seats.map((x) => {
    const crew = x.crew.filter((u) => u !== uuid);
    if (x.id === target.id) crew.push(uuid);
    return { ...structuredClone(x), crew };
  });
  return ok({ seats: next, seat: target.id, from: from?.id ?? null });
}

export function remove(seats, uuids) {
  const gone = new Set([uuids].flat());
  return seats.map((x) => ({ ...structuredClone(x), crew: x.crew.filter((u) => !gone.has(u)) }));
}

/** Two people aboard trade places. */
export function swap(seats, a, b) {
  const sa = seatOf(seats, a);
  const sb = seatOf(seats, b);
  if (!sa || !sb) return no("notAboard");
  if (sa.id === sb.id) return no("sameSeat");
  const trade = { [a]: b, [b]: a };
  return ok({ seats: seats.map((x) => ({ ...structuredClone(x), crew: x.crew.map((u) => trade[u] ?? u) })) });
}

/* ------------------------------------------ */
/*  Layout                                    */
/* ------------------------------------------ */

/** Change a seat's own settings. Its id and its crew aren't among them. */
export function patchSeat(seats, seatId, patch, vehicleKind = "land") {
  const seat = seatById(seats, seatId);
  if (!seat) return no("noSeat");
  if (!isObject(patch)) return no("badRequest");
  const { id, crew, index, free, over, guns, ...fields } = structuredClone(patch);
  const merged = { ...structuredClone(seat), ...fields };
  if (fields.links) merged.links = { ...seat.links, ...fields.links };
  if (fields.glass) merged.glass = { ...seat.glass, ...fields.glass };
  const next = repairSeat(merged, { vehicleKind });
  if (next.places < seat.places && next.places < seat.crew.length) return no("full");
  return ok({ seat: next.id, seats: seats.map((x) => (x.id === seatId ? next : structuredClone(x))) });
}

/**
 * A whole new layout. Seats keep their crew by id; people and guns whose seat is gone are listed.
 * @param {{ id: string, seat: string|null }[]} guns
 */
export function layout(before, wanted, guns = [], vehicleKind = "land") {
  if (!Array.isArray(wanted)) return no("badRequest");
  const crewOf = new Map(before.map((x) => [x.id, x.crew]));
  const seats = [];
  const taken = new Set();
  for (const w of wanted) {
    if (!isObject(w)) return no("badRequest");
    const id = validId(w.id) && !taken.has(w.id) ? w.id : randomId();
    const seat = repairSeat({ ...w, id, crew: [] }, { taken, vehicleKind });
    seat.crew = [...(crewOf.get(id) ?? [])];
    if (seat.places < seat.crew.length && seat.places < (seatById(before, id)?.places ?? 1)) return no("full");
    seats.push(seat);
  }
  const kept = new Set(seats.map((x) => x.id));
  return ok({
    seats,
    evicted: everyone(before).filter((p) => !kept.has(p.seat)).map((p) => p.uuid),
    unmounted: guns.filter((g) => g.seat && !kept.has(g.seat)).map((g) => g.id)
  });
}

/** The layout without its people: what a copy of a vehicle starts with. */
export const emptied = (seats) => seats.map((x) => ({ ...structuredClone(x), crew: [] }));
