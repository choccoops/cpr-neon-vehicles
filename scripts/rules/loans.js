import { LEVEL } from "../constants.js";

/**
 * Access lent to crew. A seat may raise a user's level on the vehicle; what they had before is
 * noted, and put back exactly when they get out. The GM's own later changes always stand.
 *
 * Kept on the vehicle: loans { userId: { given, before } }, and `standing`, the users whose level
 * the GM set by hand during a loan: they're left alone until they next get in.
 */
export const ACCESS = ["standard", "observe", "off"];

export function seatLevel(seat, access = "standard") {
  if (!seat || access === "off") return 0;
  if (access === "observe") return LEVEL.OBSERVER;
  return seat.drives || seat.fires || seat.movesToken ? LEVEL.OWNER : LEVEL.OBSERVER;
}

/** @returns {Map<string, number>} the level each user's people aboard give them, the highest of them */
export function wanted(seats, ownersOf, access = "standard") {
  const out = new Map();
  for (const seat of seats) {
    const level = seatLevel(seat, access);
    for (const uuid of seat.crew) for (const id of ownersOf(uuid)) out.set(id, Math.max(out.get(id) ?? 0, level));
  }
  return out;
}

const own = (ownership, id) => {
  const v = ownership?.[id];
  // -1 is Foundry's "go by the default".
  return Number.isInteger(v) ? v : null;
};
const effective = (entry, base) => (entry === null || entry < 0 ? base : entry);

export function repairLoans(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, l] of Object.entries(raw)) {
    if (![2, 3].includes(l?.given)) continue;
    out[id] = { given: l.given, before: Number.isInteger(l.before) && l.before >= -1 && l.before <= 3 ? l.before : null };
  }
  return out;
}

export function repairStanding(raw) {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => v === true)) : {};
}

/**
 * What to write so that everyone has what their seat gives and no more.
 * @param {object} o
 * @param {object} o.ownership - the vehicle's own ownership object
 * @param {object} o.loans
 * @param {object} o.standing
 * @param {Map<string, number>} o.want - from `wanted`: everyone with someone aboard is in it
 * @param {(id: string) => boolean} [o.exists] - is there still such a user?
 * @param {string[]} [o.fresh] - users with someone who has just got in: the GM's old word no longer holds
 * @returns {{ ownership: object, loans: object, standing: object, changed: boolean }} the new values, whole
 */
export function settle({ ownership, loans, standing = {}, want, exists = () => true, fresh = [] }) {
  const next = { ...(ownership ?? {}) };
  const notes = repairLoans(loans);
  const stand = repairStanding(standing);
  const base = Number(ownership?.default) || 0;
  for (const id of fresh) delete stand[id];

  for (const id of new Set([...Object.keys(notes), ...Object.keys(stand), ...want.keys()])) {
    if (!exists(id)) {
      delete notes[id];
      delete stand[id];
      continue;
    }
    const aboard = want.has(id);
    const level = want.get(id) ?? 0;
    if (!aboard) delete stand[id];
    const note = notes[id];
    if (note) {
      if (own(next, id) !== note.given) {
        // Someone else set it since: that's the GM's word.
        delete notes[id];
        if (aboard) stand[id] = true;
        continue;
      }
      if (level <= effective(note.before, base)) {
        if (note.before === null) delete next[id];
        else next[id] = note.before;
        delete notes[id];
      } else if (level !== note.given) {
        next[id] = level;
        notes[id] = { given: level, before: note.before };
      }
      continue;
    }
    if (stand[id] || level <= effective(own(next, id), base)) continue;
    notes[id] = { given: level, before: own(next, id) };
    next[id] = level;
  }
  const same = (a, b) => {
    const ka = Object.keys(a ?? {});
    return ka.length === Object.keys(b ?? {}).length && ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b?.[k]));
  };
  return { ownership: next, loans: notes, standing: stand, changed: !same(next, ownership ?? {}) || !same(notes, loans ?? {}) || !same(stand, standing ?? {}) };
}

/** The ownership a vehicle has with every loan returned: for a copy of it, or its last day as one. */
export function returned(ownership, loans) {
  return settle({ ownership, loans, want: new Map() }).ownership;
}

export const isOnLoan = (loans, userId) => !!repairLoans(loans)[userId];

/**
 * An object's change as a Foundry update: keys set one by one, and deletion keys for what's gone.
 * (Foundry merges objects, so writing the new one alone would leave the old entries.)
 */
export function objectPatch(path, before, after) {
  const out = {};
  for (const [k, v] of Object.entries(after ?? {})) if (JSON.stringify(before?.[k]) !== JSON.stringify(v)) out[`${path}.${k}`] = v;
  for (const k of Object.keys(before ?? {})) if (!(k in (after ?? {}))) out[`${path}.-=${k}`] = null;
  return out;
}

