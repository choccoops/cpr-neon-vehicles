/** Why something didn't happen, and the Result shape every change returns. */
export const REASONS = [
  "noGM", "timeout", "notAllowed", "notYours", "notVehicle", "notManaged", "noSeat", "full", "locked", "tooFar",
  "sameSeat", "notAboard", "wrongSeat", "seatDoesNotFire", "notMounted", "noAmmo", "noSkill", "destroyed",
  "cancelled", "vetoed", "oldModuleActive", "refused", "badRequest", "error", "coreItem", "installed",
  "gmLeft", "asking", "occupied"
];

export const ok = (details = {}) => ({ ok: true, ...details });

/** A refusal. The message is filled in by whoever can localise it (scripts/util.js). */
export const no = (reason, data = null) => ({ ok: false, reason: REASONS.includes(reason) ? reason : "error", ...(data ? { data } : {}) });
