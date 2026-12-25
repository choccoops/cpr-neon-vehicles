import { randomId, repairSeat } from "./seats.js";

/** Seat templates: the built-in ones, and the world's own. */
const t = (id, name, kind, places = 1) => ({ id: `builtin-${id}`, builtIn: true, seat: withoutPeople(repairSeat({ name, kind, places })) });

function withoutPeople({ id, crew, ...seat }) {
  return seat;
}

export const BUILT_IN = [
  t("driver", "Driver's Seat", "driver"),
  t("passenger", "Passenger Seat", "passenger"),
  t("back", "Back Seat", "passenger", 2),
  t("cockpit", "Cockpit", "driver"),
  t("copilot", "Co-Pilot", "copilot"),
  t("gunner", "Gunner", "gunner"),
  t("turret", "Turret", "gunner"),
  t("helm", "Helm", "driver"),
  t("cabin", "Cabin", "cabin", 4),
  t("suit", "Pilot", "suit"),
  t("saddle", "Saddle", "rider")
];

/** What a vehicle's kind changes in a built-in seat: a helm on a boat pilots a boat. */
export function seatFrom(template, vehicleKind = "land") {
  const { skills, ...seat } = structuredClone(template.seat);
  return withoutPeople(repairSeat(template.builtIn ? seat : { ...seat, skills }, { vehicleKind }));
}

export function repairStore(raw) {
  const ids = new Set();
  const list = [];
  for (const e of Array.isArray(raw?.list) ? raw.list : []) {
    if (!e || typeof e !== "object" || !e.seat || typeof e.seat !== "object") continue;
    const id = typeof e.id === "string" && e.id && !ids.has(e.id) ? e.id : randomId();
    ids.add(id);
    list.push({ id, seat: withoutPeople(repairSeat(e.seat)) });
  }
  return { v: 1, list, hidden: (Array.isArray(raw?.hidden) ? raw.hidden : []).filter((h) => BUILT_IN.some((b) => b.id === h)) };
}

/** The templates offered: built-in ones that aren't hidden, then the world's. */
export const offered = (store) => [...BUILT_IN.filter((b) => !store.hidden.includes(b.id)), ...store.list];

/** A name no other template has: "Turret", "Turret (2)". */
export function freeName(name, used) {
  const taken = new Set([...used].map((n) => n.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`.toLowerCase())) return `${name} (${n})`;
}

export function addTemplates(store, seats) {
  const next = structuredClone(store);
  for (const seat of seats) {
    const clean = withoutPeople(repairSeat(seat));
    clean.name = freeName(clean.name, [...BUILT_IN, ...next.list].map((x) => x.seat.name));
    next.list.push({ id: randomId(), seat: clean });
  }
  return next;
}

export function renameTemplate(store, id, name) {
  const next = structuredClone(store);
  const entry = next.list.find((x) => x.id === id);
  const clean = String(name ?? "").trim().slice(0, 80);
  if (entry && clean) entry.seat.name = freeName(clean, [...BUILT_IN, ...next.list.filter((x) => x.id !== id)].map((x) => x.seat.name));
  return next;
}

export const exportTemplates = (store) => JSON.stringify({ type: "cpr-neon-vehicles.seat-templates", v: 1, seats: store.list.map((x) => x.seat) }, null, 2);

/** The seats in an exported file, or null when it isn't one. */
export function importTemplates(text) {
  try {
    const data = JSON.parse(text);
    if (data?.type !== "cpr-neon-vehicles.seat-templates" || !Array.isArray(data.seats)) return null;
    return data.seats.filter((x) => x && typeof x === "object").slice(0, 500);
  } catch {
    return null;
  }
}
