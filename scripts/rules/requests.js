import { ok, no } from "./reasons.js";

/**
 * What a client may ask of the active GM's. Both halves run on the GM's client, on what came over
 * the socket: first the shape of every field, then whether this sender may.
 */
const UUID = /^(Scene\.[A-Za-z0-9]{1,32}\.Token\.[A-Za-z0-9]{1,32}\.)?Actor\.[A-Za-z0-9]{1,32}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SIZE = 200000;

export const isActorUuid = (v) => typeof v === "string" && v.length <= 200 && UUID.test(v);
const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);

const is = {
  uuid: isActorUuid,
  id: (v) => typeof v === "string" && ID.test(v),
  bool: (v) => typeof v === "boolean",
  // JSON has no Infinity: "all" and "-all" stand for it.
  amount: (v) => (typeof v === "number" && Number.isFinite(v)) || v === "all" || v === "-all",
  object: plain,
  seats: (v) => Array.isArray(v) && v.length <= 200 && v.every(plain),
  uuids: (v) => Array.isArray(v) && v.length <= 5000 && v.every(isActorUuid),
  ids: (v) => Array.isArray(v) && v.length <= 200 && v.every((x) => typeof x === "string" && ID.test(x))
};

/** Each operation's fields: a trailing "?" may be left out or null. */
const OPS = {
  seat: { person: "uuid", vehicle: "uuid", seat: "id?", overfill: "bool?" },
  leave: { person: "uuid", vehicle: "uuid?" },
  swap: { a: "uuid", b: "uuid", vehicle: "uuid?" },
  glass: { vehicle: "uuid", seat: "id", amount: "amount" },
  updateSeat: { vehicle: "uuid", seat: "id", patch: "object" },
  setSeats: { vehicle: "uuid", seats: "seats" },
  record: { vehicle: "uuid", patch: "object" },
  clear: { vehicle: "uuid", seat: "id?" },
  adopt: { vehicle: "uuid", patch: "object?" },
  release: { vehicle: "uuid" },
  repair: { vehicle: "uuid", parts: "object?" },
  sync: { vehicle: "uuid?" },
  convert: { vehicles: "uuids", dryRun: "bool?" },
  undo: { vehicles: "uuids" },
  revoke: { vehicle: "uuid", users: "ids" }
};
export const OP_NAMES = Object.keys(OPS);

/** Check a request's shape. @returns a Result with { args }: only the fields the operation has */
export function checkShape(op, args) {
  if (typeof op !== "string" || !Object.hasOwn(OPS, op) || !plain(args)) return no("badRequest");
  let size = 0;
  try {
    size = JSON.stringify(args).length;
  } catch {
    return no("badRequest");
  }
  if (size > MAX_SIZE) return no("badRequest");
  const out = {};
  for (const [key, spec] of Object.entries(OPS[op])) {
    const optional = spec.endsWith("?");
    const v = args[key];
    if (v === undefined || v === null) {
      if (!optional) return no("badRequest");
      continue;
    }
    if (!is[spec.replace("?", "")](v)) return no("badRequest");
    out[key] = v;
  }
  return ok({ args: out });
}

/**
 * May the sender do this? Worked out from the GM's own copy of the world, never from the message.
 * @param {object} who
 * @param {boolean} who.isGM
 * @param {boolean} who.ownsPerson - full access to everyone the request names
 * @param {boolean} who.ownsVehicle - full access to the vehicle, on loan or not
 * @param {boolean} who.onLoan - their access comes from a seat
 * @param {boolean} who.sameVehicle - the person is already aboard this vehicle
 * @param {boolean} who.locked - the GM has locked the crew
 * @param {string} who.assignment - the seatAssignment setting
 * @param {boolean} who.always - the GM said "always allow" for this vehicle
 * @param {boolean} who.inReach
 * @returns a Result, with { ask: true } when the GM has to be asked first
 */
export function authorize(op, args, who) {
  if (who.isGM) return ok();
  switch (op) {
    case "seat":
      if (!who.ownsPerson) return no("notYours");
      if (args.overfill) return no("notAllowed");
      if (who.locked) return no("locked");
      if (who.sameVehicle) return ok();
      if (who.assignment === "gm") return no("notAllowed");
      if (!who.inReach) return no("tooFar");
      return who.assignment === "free" || who.always ? ok() : ok({ ask: true });
    case "leave":
    case "swap":
      if (!who.ownsPerson) return no("notYours");
      return who.locked ? no("locked") : ok();
    case "glass":
      // Crew on loan write down a hit. Mending is for the owner and the GM: nobody rolls or pays for it here.
      return who.ownsVehicle && !(who.onLoan && (args.amount === "-all" || args.amount < 0)) ? ok() : no("notAllowed");
    case "updateSeat":
    case "setSeats":
      return who.ownsVehicle && !who.onLoan ? ok() : no("notAllowed");
    case "record":
      // The crew lock is the GM's.
      return who.ownsVehicle && !who.onLoan && !("crewLocked" in args.patch) ? ok() : no("notAllowed");
    default:
      return no("notAllowed");
  }
}

/** The gap between two tokens in scene units, edge to edge. 0 when they touch or overlap. */
export function gapBetween(a, b, grid) {
  const size = Number(grid?.size) || 100;
  const span = (t, along) => [t[along === "x" ? "x" : "y"], t[along === "x" ? "x" : "y"] + (t[along === "x" ? "width" : "height"] ?? 1) * size];
  const gap = (axis) => {
    const [a0, a1] = span(a, axis);
    const [b0, b1] = span(b, axis);
    return Math.max(0, b0 - a1, a0 - b1);
  };
  return (Math.max(gap("x"), gap("y")) / size) * (Number(grid?.distance) || 1);
}
