import { LANG } from "./constants.js";
import { no } from "./rules/reasons.js";

/** Small shared helpers that need Foundry's globals. */
export const L = (key, data = null) => (data ? game.i18n.format(`${LANG}.${key}`, data) : game.i18n.localize(`${LANG}.${key}`));
export const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

/** A refusal with its message, ready to show. */
export const fail = (reason, data = null) => {
  const result = no(reason, data);
  return { ...result, message: L(`Reason.${result.reason}`, data ?? {}) };
};

/** A Result from the rules, given its message. */
export const spoken = (result) => (result.ok || result.message ? result : fail(result.reason, result.data));

/** Tell the user why something didn't happen. A closed dialog says nothing. */
export function tell(result) {
  if (result && !result.ok && result.reason !== "cancelled") ui.notifications.warn(result.message);
  return result;
}

/** An Actor from an Actor, Token, TokenDocument or UUID; null when there's none. */
export function actorOf(thing) {
  if (!thing) return null;
  if (typeof thing === "string") {
    try {
      return actorOf(fromUuidSync(thing));
    } catch {
      return null;
    }
  }
  if (thing.documentName === "Actor") return thing;
  const actor = thing.actor ?? thing.document?.actor;
  return actor?.documentName === "Actor" ? actor : null;
}

export const amActiveGM = () => game.users.activeGM?.isSelf === true;
export const moduleActive = (id) => game.modules.get(id)?.active === true;

/** "+3", "-2", "0". */
export const signed = (n) => (n > 0 ? `+${n}` : `${n}`);

export const report = (what, err) => console.error(`cpr-neon-vehicles | ${what}`, err);
