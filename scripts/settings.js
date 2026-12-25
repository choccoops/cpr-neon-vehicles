import { MODULE_ID, LANG } from "./constants.js";
import { ACCESS } from "./rules/loans.js";

export const ASSIGNMENT = ["ask", "free", "gm"];
export const CREW_CHAT = ["off", "gm", "all"];
const choices = (key, values) => Object.fromEntries(values.map((v) => [v, `${LANG}.Settings.${key}.${v}`]));

export const Settings = {
  get: (key) => game.settings.get(MODULE_ID, key),
  set: (key, value) => game.settings.set(MODULE_ID, key, value),

  /** @param {{ onAccess: Function, onChange: Function, menus: object }} o */
  register({ onAccess, onChange, menus }) {
    const shown = (key, values, initial, change) => game.settings.register(MODULE_ID, key, {
      name: `${LANG}.Settings.${key}.Name`, hint: `${LANG}.Settings.${key}.Hint`,
      scope: "world", config: true, type: String, choices: choices(key, values), default: initial, onChange: change
    });
    shown("seatAssignment", ASSIGNMENT, "ask", onChange);
    shown("crewAccess", ACCESS, "standard", onAccess);
    shown("crewChat", CREW_CHAT, "off", undefined);
    game.settings.register(MODULE_ID, "reachToBoard", {
      name: `${LANG}.Settings.reachToBoard.Name`, hint: `${LANG}.Settings.reachToBoard.Hint`,
      scope: "world", config: true, type: Number, default: 0
    });
    const hidden = (key, scope, initial, change) => game.settings.register(MODULE_ID, key, { scope, config: false, type: Object, default: initial, onChange: change });
    hidden("seatTemplates", "world", { v: 1, list: [], hidden: [] }, onChange);
    hidden("converted", "world", {});
    // Vehicles players may board without asking: { uuid: true }. A world setting, so a driver on loan can't write it.
    hidden("alwaysAllow", "world", {}, onChange);
    hidden("actAs", "client", {});
    for (const [key, { app, icon }] of Object.entries(menus)) {
      game.settings.registerMenu(MODULE_ID, key, { name: `${LANG}.Settings.${key}.Name`, label: `${LANG}.Settings.${key}.Label`, hint: `${LANG}.Settings.${key}.Hint`, icon, type: app, restricted: true });
    }
  }
};
