import { HUB_ID } from "./constants.js";
import { flagsOf, isManaged, isVehicle, read, crewLockedFor } from "./store.js";
import { isOnLoan } from "./rules/loans.js";
import { driverOf, everyone, hasRoom, seatById, seatOf } from "./rules/seats.js";
import { authorize } from "./rules/requests.js";
import { ok } from "./rules/reasons.js";
import { Settings } from "./settings.js";
import { Ops } from "./ops.js";
import { actorOf, fail, spoken } from "./util.js";

export const onLoan = (user, vehicle) => !!vehicle && isOnLoan(flagsOf(vehicle).loans, user.id);
/** May this user set the vehicle up: the GM, or an owner whose access isn't lent? */
export const trueOwner = (user, vehicle) => user.isGM || (vehicle.testUserPermission(user, "OWNER") && !onLoan(user, vehicle));
/** Lent access is a whole ownership, token and all: only those whose seat moves the vehicle, or who are at its wheel, drive it. */
export function mayDrive(user, vehicle) {
  if (!vehicle || !onLoan(user, vehicle)) return true;
  const { seats } = read(vehicle)?.vehicle ?? { seats: [] };
  const driver = driverOf(seats);
  return everyone(seats).some((p) => (p.uuid === driver || seatById(seats, p.seat).movesToken) && actorOf(p.uuid)?.testUserPermission(user, "OWNER"));
}
export const hubManaged = (actor) => !!(actor.flags?.[HUB_ID]?.vehicle2070 || actor.flags?.[HUB_ID]?.acpa2070);

/** Would this be allowed? Nothing is done, and nobody is asked. */
export function can(user, action, vehicle, { person = null, seat = null } = {}) {
  if (!isVehicle(vehicle)) return fail("notVehicle");
  if (!isManaged(vehicle)) return fail("notManaged");
  const r = read(vehicle);
  if (!r) return fail("notVehicle");
  const who = actorOf(person);
  const own = vehicle.testUserPermission(user, "OWNER");
  if (action === "edit") return trueOwner(user, vehicle) ? ok() : fail("notAllowed");
  if (action === "glass") return user.isGM || own ? ok() : fail("notAllowed");
  if (!["seat", "move", "leave", "fire"].includes(action) || !who) return fail("badRequest");
  const at = seatOf(r.vehicle.seats, who.uuid);
  const ownsPerson = who.testUserPermission(user, "OWNER");
  if (action === "fire") {
    if (!ownsPerson) return fail("notYours");
    if (!at) return fail("notAboard");
    if (seat && at.id !== seat) return fail("wrongSeat");
    if (!at.fires) return fail("seatDoesNotFire");
    return own ? ok() : fail("notAllowed");
  }
  if (action !== "seat" && !at) return fail("notAboard");
  const allowed = authorize(action === "leave" ? "leave" : "seat", {}, {
    isGM: user.isGM, ownsPerson, ownsVehicle: own, onLoan: onLoan(user, vehicle), sameVehicle: !!at,
    locked: crewLockedFor(r, vehicle), assignment: Settings.get("seatAssignment"), always: Settings.get("alwaysAllow")?.[vehicle.uuid] === true,
    inReach: Ops.inReach(who, vehicle, user)
  });
  if (!allowed.ok || action === "leave") return allowed.ok ? ok() : spoken(allowed);
  if (seat) {
    const target = seatById(r.vehicle.seats, seat);
    if (!target) return fail("noSeat");
    if (target === at) return fail("sameSeat");
    if (!hasRoom(target)) return fail("full");
  } else if (!r.vehicle.seats.some((s) => hasRoom(s) && s !== at)) return fail("full");
  return ok(allowed.ask ? { ask: true } : {});
}
