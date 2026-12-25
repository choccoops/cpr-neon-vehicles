import { MODULE_ID, SHEET_CLASS } from "./constants.js";
import { newVehicle } from "./rules/seats.js";
import { classById, KINDS } from "./rules/kinds.js";
import { ok } from "./rules/reasons.js";
import { fail } from "./util.js";

/** A new vehicle: a mook with seats, SDP, MOVE and a token that shows its SDP. GM only. */
export async function createVehicle({ name, kind = "land", sdp = 50, move = 20, speed = "", seats = null, img = null, folder = null } = {}) {
  if (!game.user.isGM) return fail("notAllowed");
  if (!KINDS.includes(kind)) return fail("badRequest");
  const hp = Math.max(1, Math.trunc(Number(sdp)) || 1);
  const picture = img ?? `modules/${MODULE_ID}/img/${kind}.svg`;
  const label = String(name ?? "").trim() || game.i18n.localize("NEONVEHICLES.New.Name");
  const data = {
    name: label, type: "mook", img: picture, folder: folder?.id ?? folder ?? null,
    system: { derivedStats: { hp: { value: hp, max: hp } }, stats: { move: { value: Math.max(0, Math.trunc(Number(move)) || 0) } } },
    prototypeToken: {
      name: label, actorLink: true, texture: { src: picture },
      bar1: { attribute: "derivedStats.hp" }, displayBars: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER, displayName: CONST.TOKEN_DISPLAY_MODES.HOVER,
      disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL
    },
    flags: { core: { sheetClass: SHEET_CLASS }, [MODULE_ID]: { vehicle: newVehicle({ kind, speed, seats }) } }
  };
  // Cyberpunk RED's Actor.create gives nothing back for mooks; the base method does.
  const [actor] = await Actor.implementation.createDocuments([data]);
  return actor ? ok({ actor }) : fail("error");
}

/** The same, from one of the classes in the book. */
export function createFromClass(classId, { name, kind, ...rest } = {}) {
  const c = classById(classId);
  if (!c) return Promise.resolve(fail("badRequest"));
  return createVehicle({ name, kind: c.kind ?? kind ?? "land", sdp: c.sdp, move: c.move, seats: c.seats, ...rest });
}
