/** Bulletproof glass, condition, repairs and typed-in changes. */
export const GLASS = { thin: 15, thick: 30 };

/** Fit glass of a size, or take it out (0). New glass is whole; a change of size keeps the damage taken. */
export function fitGlass(glass, max) {
  const size = Math.max(0, Math.trunc(Number(max) || 0));
  if (!size) return { fitted: false, hp: 0, max: 0 };
  const lost = glass?.fitted ? Math.max(0, glass.max - glass.hp) : 0;
  return { fitted: true, hp: Math.max(0, size - lost), max: size };
}

/** Damage (a positive amount) or repair (a negative one), held between 0 and the maximum. */
export function hitGlass(glass, amount) {
  const before = glass.hp;
  const n = Number(amount);
  const after = Number.isNaN(n) ? before : Math.min(glass.max, Math.max(0, n === -Infinity ? glass.max : n === Infinity ? 0 : before - Math.trunc(n)));
  return { glass: { ...glass, hp: after }, before, after, max: glass.max, broken: after <= 0 };
}

export function glassSize(glass) {
  if (!glass?.fitted) return "off";
  return glass.max === GLASS.thin ? "thin" : glass.max === GLASS.thick ? "thick" : "custom";
}

/** ok, minor (below full), major (below half), destroyed. */
export function wear(value, max) {
  const v = Number(value) || 0;
  const m = Number(max) || 0;
  if (v <= 0) return "destroyed";
  if (v >= m) return "ok";
  return v < m / 2 ? "major" : "minor";
}

/** What putting it right takes, or null when there's nothing to repair. A suit has no shop price. */
export function repairJob(level, kind = "land") {
  const suit = kind === "suit";
  const table = {
    minor: { dv: 9, time: suit ? "hours4" : "hours3", cost: 50 },
    major: { dv: 13, time: "day", cost: 100 },
    destroyed: { dv: 17, time: "week", cost: 500 }
  };
  const job = table[level];
  return job ? { ...job, cost: suit ? null : job.cost } : null;
}

/** A number box: "12" sets, "-12" and "+5" change, "=-2" sets below nought. Anything else is null: keep what was there. */
export function typed(input, current, { min = 0, max = Infinity } = {}) {
  const t = String(input ?? "").trim();
  if (!/^[=+-]?\s*-?\d+$/.test(t)) return null;
  const change = /^[+-]/.test(t);
  const n = Number(t.replace(/^=/, "").replace(/\s+/g, ""));
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.trunc(change ? (Number(current) || 0) + n : n)));
}

/** The 5 HP an ACPA's Critical Injury costs its pilot. A full-body conversion feels none of it. */
export const SUIT_CRITICAL = 5;
export const criticalToPilot = (fullBody) => (fullBody ? 0 : SUIT_CRITICAL);
