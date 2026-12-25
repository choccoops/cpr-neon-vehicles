import { driverOf } from "./seats.js";
import { wear } from "./protection.js";

/**
 * What changed on a vehicle, worked out by comparing it before and after, so that a change made by
 * any means (undo, another module, the console) is told the same way.
 *
 * A snapshot: { seats, guns: { itemId: seatId }, fitted: { itemId: boolean }, sdp: { value, max } }.
 */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function diffCrew(before, after) {
  const where = (seats) => new Map(seats.flatMap((s) => s.crew.map((u) => [u, s.id])));
  const was = where(before);
  const is = where(after);
  const joined = [];
  const left = [];
  const moved = [];
  for (const [uuid, seat] of is) {
    if (!was.has(uuid)) joined.push({ uuid, seat });
    else if (was.get(uuid) !== seat) moved.push({ uuid, from: was.get(uuid), to: seat });
  }
  for (const [uuid, seat] of was) if (!is.has(uuid)) left.push({ uuid, seat });
  return { joined, left, moved, driver: { before: driverOf(before), after: driverOf(after) } };
}

/** The seats without who's in them and how the glass holds: what "layout" means. */
const shape = (s) => {
  const { crew, glass, ...rest } = s;
  return { ...rest, glass: { fitted: glass.fitted, max: glass.max } };
};

export function diffSeats(before, after) {
  const was = new Map(before.map((s) => [s.id, s]));
  const is = new Map(after.map((s) => [s.id, s]));
  const added = after.filter((s) => !was.has(s.id)).map((s) => s.id);
  const removed = before.filter((s) => !is.has(s.id)).map((s) => s.id);
  // Order, among the seats there before and after.
  const oldOrder = before.filter((s) => is.has(s.id)).map((s) => s.id);
  const newOrder = after.filter((s) => was.has(s.id)).map((s) => s.id);
  const changed = newOrder.filter((id, i) => !same(shape(was.get(id)), shape(is.get(id))) || oldOrder[i] !== id);
  return { added, removed, changed };
}

/** @returns {{ hook: string, data: object }[]} */
export function diffVehicle(before, after) {
  const out = [];
  if (!before || !after) return out;
  const seats = diffSeats(before.seats, after.seats);
  if (seats.added.length || seats.removed.length || seats.changed.length) out.push({ hook: "seatsChanged", data: seats });
  const crew = diffCrew(before.seats, after.seats);
  if (crew.joined.length || crew.left.length || crew.moved.length) out.push({ hook: "crewChanged", data: crew });
  for (const s of after.seats) {
    const b = before.seats.find((x) => x.id === s.id);
    if (!b || (b.glass.hp === s.glass.hp && b.glass.fitted === s.glass.fitted)) continue;
    out.push({ hook: "glassChanged", data: { seat: s.id, before: b.glass.hp, after: s.glass.hp, max: s.glass.max, broken: s.glass.fitted && s.glass.max > 0 && s.glass.hp <= 0 } });
  }
  for (const id of new Set([...Object.keys(before.guns), ...Object.keys(after.guns)])) {
    const a = before.guns[id] ?? null;
    const b = after.guns[id] ?? null;
    if (a !== b) out.push({ hook: "gunsChanged", data: { weapon: id, before: a, after: b } });
  }
  for (const id of new Set([...Object.keys(before.fitted), ...Object.keys(after.fitted)])) {
    const a = !!before.fitted[id];
    const b = !!after.fitted[id];
    if (a !== b) out.push({ hook: "fittedChanged", data: { item: id, on: b } });
  }
  if (before.sdp.value !== after.sdp.value) {
    out.push({ hook: "damaged", data: { before: before.sdp.value, after: after.sdp.value, max: after.sdp.max, level: wear(after.sdp.value, after.sdp.max), was: wear(before.sdp.value, before.sdp.max) } });
  }
  return out;
}
