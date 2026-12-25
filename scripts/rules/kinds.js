/** Kinds of vehicle and seat, the classes offered for a new vehicle, and the Skills each goes by. */
export const KINDS = ["land", "sea", "air", "bike", "suit", "mount", "other"];
export const SEAT_KINDS = ["driver", "copilot", "gunner", "passenger", "cabin", "suit", "rider", "custom"];

const CONTROL = { land: "Drive Land Vehicle", sea: "Pilot Sea Vehicle", air: "Pilot Air Vehicle", bike: "Athletics" };
const TECH = { land: "Land Vehicle Tech", sea: "Sea Vehicle Tech", air: "Air Vehicle Tech", bike: "Basic Tech", suit: "Weaponstech" };

export const controlSkill = (kind) => CONTROL[kind] ?? null;
export const techSkill = (kind) => TECH[kind] ?? null;

/** Only these have tires, an engine and a tank to aim at. */
export const hasWeakPoints = (kind) => ["land", "sea", "air"].includes(kind);

export const SEAT_ICONS = {
  driver: "fa-solid fa-dharmachakra",
  copilot: "fa-solid fa-user-astronaut",
  gunner: "fa-solid fa-crosshairs",
  passenger: "fa-solid fa-user",
  cabin: "fa-solid fa-couch",
  suit: "fa-solid fa-robot",
  rider: "fa-solid fa-horse",
  custom: "fa-solid fa-chair"
};

export const KIND_ICONS = {
  land: "fa-solid fa-car-side",
  sea: "fa-solid fa-ship",
  air: "fa-solid fa-helicopter",
  bike: "fa-solid fa-bicycle",
  suit: "fa-solid fa-robot",
  mount: "fa-solid fa-horse",
  other: "fa-solid fa-truck-monster"
};

/** What a new seat of a kind may do, and the Skills it offers on a kind of vehicle. */
export function seatDefaults(seatKind, vehicleKind = "land") {
  const driving = [controlSkill(vehicleKind), techSkill(vehicleKind), "Evasion"].filter(Boolean);
  const table = {
    driver: { drives: true, fires: true, movesToken: true, skills: driving },
    copilot: { drives: true, fires: true, movesToken: false, skills: driving },
    gunner: { drives: false, fires: true, movesToken: false, skills: ["Heavy Weapons", "Autofire", "Evasion"] },
    passenger: { drives: false, fires: false, movesToken: false, skills: ["Evasion"] },
    cabin: { drives: false, fires: false, movesToken: false, skills: [] },
    suit: { drives: true, fires: true, movesToken: true, skills: ["Evasion", "Athletics", "Brawling", "Melee Weapon", "Heavy Weapons"] },
    rider: { drives: true, fires: false, movesToken: true, skills: ["Evasion", "Athletics"] }
  };
  const d = table[seatKind] ?? { drives: false, fires: false, movesToken: false, skills: [] };
  return { ...d, skills: [...d.skills] };
}

const s = (name, kind, places = 1) => ({ name, kind, places });
const car = (n) => [s("Driver's Seat", "driver"), ...(n > 1 ? [s("Passenger Seat", "passenger")] : []), ...(n > 2 ? [s("Back Seat", "passenger", n - 2)] : [])];
const boat = (n) => [s("Helm", "driver"), ...(n > 1 ? [s("Passenger Seat", "passenger", n - 1)] : [])];
const craft = (n) => [s("Cockpit", "driver"), ...(n > 1 ? [s("Co-Pilot", "copilot")] : []), ...(n > 2 ? [s("Back Seat", "passenger", n - 2)] : [])];
/** Rooms of so many: whoever has the helm takes one of the first room's places. */
const rooms = (lead, per, count) => [s(lead, "driver"), s("Cabin 1", "cabin", per - 1), ...Array.from({ length: count - 1 }, (_, i) => s(`Cabin ${i + 2}`, "cabin", per))];

/** The classes offered for a new vehicle (homebrew Core Rules, chapter 11). */
export const CLASSES = [
  { id: "bicycle", kind: "bike", sdp: 15, move: 10, seats: [s("Saddle", "driver")] },
  { id: "roadbike", kind: "land", sdp: 35, move: 20, seats: car(2) },
  { id: "superbike", kind: "land", sdp: 35, move: 60, seats: car(2) },
  { id: "compactGroundcar", kind: "land", sdp: 50, move: 20, seats: car(4) },
  { id: "highPerformanceGroundcar", kind: "land", sdp: 50, move: 40, seats: car(4) },
  { id: "superGroundcar", kind: "land", sdp: 50, move: 60, seats: car(2) },
  { id: "jetski", kind: "sea", sdp: 35, move: 20, seats: boat(2) },
  { id: "speedboat", kind: "sea", sdp: 50, move: 20, seats: boat(4) },
  { id: "cabinCruiser", kind: "sea", sdp: 60, move: 10, seats: rooms("Helm", 2, 2) },
  { id: "yacht", kind: "sea", sdp: 100, move: 10, seats: rooms("Helm", 4, 4) },
  { id: "gyrocopter", kind: "air", sdp: 35, move: 20, seats: craft(2) },
  { id: "helicopter", kind: "air", sdp: 60, move: 40, seats: craft(4) },
  { id: "av4", kind: "air", sdp: 100, move: 40, seats: craft(6) },
  { id: "av9", kind: "air", sdp: 60, move: 60, seats: craft(2) },
  { id: "aerozep", kind: "air", sdp: 100, move: 20, seats: rooms("Cockpit", 2, 2) },
  { id: "acpa", kind: "suit", sdp: 14, move: 0, seats: [s("Pilot", "suit")] },
  { id: "custom", kind: null, sdp: 50, move: 20, seats: car(4) }
];

export const classById = (id) => CLASSES.find((c) => c.id === id) ?? null;

/** A bicycle goes as fast as its rider's BODY allows. */
export const bicycleMove = (body) => (body <= 3 ? 8 : body <= 7 ? 10 : 15);
