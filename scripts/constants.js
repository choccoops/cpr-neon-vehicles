/** Names used across the module. No Foundry here. */
export const MODULE_ID = "cpr-neon-vehicles";
export const SYSTEM_ID = "cyberpunk-red-core";
export const LANG = "NEONVEHICLES";
export const TEMPLATES = `modules/${MODULE_ID}/templates`;
export const SOCKET_NAME = `module.${MODULE_ID}`;
export const SHEET_CLASS = `${MODULE_ID}.VehicleSheet`;
export const ACTOR_TYPES = ["mook", "character"];
export const API_VERSION = 1;
export const SCHEMA_VERSION = 1;

/** The owner's other modules. */
export const NCM_ID = "cpr-neon-combat-manager";
export const HOME_ID = "cpr-neon-at-home";
export const HUB_ID = "cpr-neon-hub";

/** An answer from the GM's client is given up on after this long; a question to the GM gets longer. */
export const TIMEOUT_MS = 15000;
export const ASK_MS = 120000;

/** CONST.ACTIVE_EFFECT_MODES and CONST.DOCUMENT_OWNERSHIP_LEVELS, for the files that don't touch Foundry. */
export const MODE = { ADD: 2, UPGRADE: 4, OVERRIDE: 5 };
export const LEVEL = { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
