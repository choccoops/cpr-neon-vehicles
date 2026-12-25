import { MODULE_ID, SHEET_CLASS } from "./constants.js";
import { Settings } from "./settings.js";
import { Ops } from "./ops.js";
import { isUpgrade } from "./rules/aboard.js";
import { emptied, everyone } from "./rules/seats.js";
import { hasOldData, isOldCrewEffect, isOldVehicleEffect, oldCrew, oldSheet, oldTemplates, OLD_ID, readOld, strayOwners } from "./rules/legacy.js";
import { addTemplates, repairStore } from "./rules/templates.js";
import { actorOf, L, report } from "./util.js";
import { flagsOf, isGeneric, oldModuleOn, read, vehicles } from "./store.js";

/**
 * Old vehicles into ours: copies, never deletes. The one thing changed in the old data is that the
 * old module's effects on seated people are switched off, or their bonuses would count twice.
 * `run` and `undo` are called inside the queue (Ops).
 */
const nameOf = (uuid) => actorOf(uuid)?.name ?? uuid;

/** A setting of a module that may be off: from the world's stored settings, as it was saved. */
function storedSetting(key) {
  const doc = game.settings.storage?.get("world")?.find?.((s) => s.key === `${OLD_ID}.${key}`);
  const value = doc?.value ?? doc?._source?.value;
  if (typeof value !== "string") return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The old module's effects because of this vehicle: on its crew, and on itself. */
function oldEffects(actor, crew) {
  const people = new Set([...game.actors, ...crew.map(actorOf).filter(Boolean)]);
  const out = [];
  for (const p of people) for (const e of p.effects) if (isOldCrewEffect(e, actor.id)) out.push(e);
  for (const e of actor.effects) if (isOldVehicleEffect(e)) out.push(e);
  return out;
}

export const Convert = {
  /** Vehicles with old data and no record of ours. */
  waiting: () => [...vehicles()].filter((a) => hasOldData(a) && !flagsOf(a).vehicle),
  done: () => [...vehicles()].filter((a) => flagsOf(a).from?.module === OLD_ID),

  /** @returns {Promise<ConvertReport>} */
  async run(actors, { dryRun = false } = {}) {
    const out = { converted: [], skipped: [], failed: [], templates: 0, settings: [] };
    // Who already has a place, so that someone in several vehicles keeps the first.
    const placed = new Map();
    for (const v of vehicles()) if (flagsOf(v).vehicle) for (const p of everyone(read(v).vehicle.seats)) placed.set(p.uuid, v.name);
    for (const actor of actors) {
      try {
        const entry = await this.one(actor, placed, dryRun);
        if (typeof entry === "string") out.skipped.push({ uuid: actor.uuid, name: actor.name, reason: entry });
        else out.converted.push(entry);
      } catch (err) {
        report(`converting ${actor?.name}`, err);
        out.failed.push({ uuid: actor?.uuid ?? "", name: actor?.name ?? "", error: String(err?.message ?? err) });
      }
    }
    await this.world(out, dryRun);
    return out;
  },

  async one(actor, placed, dryRun) {
    if (flagsOf(actor).vehicle) return L("Convert.Already");
    const old = readOld(actor, {
      resolves: (u) => !!actorOf(u),
      elsewhere: (u) => (isGeneric(actorOf(u)) ? null : placed.get(u) ?? null)
    });
    if (!old) return L("Convert.NotOld");
    const { vehicle, items, warnings } = old;
    const crew = everyone(vehicle.seats).map((p) => p.uuid);
    for (const u of crew) if (!isGeneric(actorOf(u))) placed.set(u, actor.name);
    const aboard = new Set(crew.flatMap((u) => Ops.ownersOf(u)));
    const entry = {
      uuid: actor.uuid, name: actor.name, seats: vehicle.seats.length,
      guns: items.filter((i) => i.seat).length, upgrades: items.filter((i) => i.fitted).length, crew: crew.length,
      warnings: warnings.map((w) => L(`Convert.Warn.${w.code}`, { ...w.data, person: w.data.uuid ? nameOf(w.data.uuid) : "" })),
      strays: strayOwners(actor.ownership, [...game.users], aboard)
    };
    if (dryRun) return entry;
    if (oldModuleOn()) throw new Error(L("Reason.oldModuleActive"));
    const off = oldEffects(actor, oldCrew(actor)).filter((e) => !e.disabled);
    const had = flagsOf(actor).from;
    const from = {
      module: OLD_ID, version: String(game.modules.get(OLD_ID)?.version ?? ""), at: Date.now(),
      sheet: oldSheet(actor) ?? had?.sheet ?? "", effectsOff: [...new Set([...(had?.effectsOff ?? []), ...off.map((e) => e.uuid)])]
    };
    // Noted before it's done, so that undo knows even if this stops half way.
    await actor.update({ [`flags.${MODULE_ID}.from`]: from });
    for (const e of off) await e.update({ disabled: true });
    // Upgrades that aren't mounted are marked too: other modules may take an unmarked one for mounted.
    const known = new Set(items.map((i) => i._id));
    const marks = [...items, ...actor.items.filter((i) => isUpgrade(i) && !known.has(i.id)).map((i) => ({ _id: i.id, fitted: false }))];
    if (marks.length) {
      await actor.updateEmbeddedDocuments("Item", marks.map(({ _id, seat, fitted }) => ({
        _id, ...(seat ? { [`flags.${MODULE_ID}.seat`]: seat } : {}), ...(fitted === undefined ? {} : { [`flags.${MODULE_ID}.fitted`]: fitted })
      })));
    }
    await Ops.commit(actor, vehicle, { extra: { "flags.core.sheetClass": SHEET_CLASS } });
    return entry;
  },

  /** The world's own seat templates come along once; other settings are named. */
  async world(out, dryRun) {
    const state = Settings.get("converted") ?? {};
    const seats = state.templates ? [] : oldTemplates(storedSetting("positionTemplates"));
    out.templates = seats.length;
    if (storedSetting("rideableIntegration") === true) out.settings.push(L("Convert.Rideable"));
    if (dryRun || (!out.converted.length && !seats.length)) return;
    if (seats.length) await Settings.set("seatTemplates", addTemplates(repairStore(Settings.get("seatTemplates")), seats));
    const list = Object.fromEntries(out.converted.map((e) => [e.uuid, { name: e.name, at: Date.now(), warnings: e.warnings }]));
    await Settings.set("converted", { ...state, templates: state.templates || seats.length > 0, vehicles: { ...(state.vehicles ?? {}), ...list } });
  },

  /** Back to the old state. Changes made since are lost: whoever calls this says so first. @returns {Promise<string[]>} uuids */
  async undo(actors) {
    const undone = [];
    for (const actor of actors) {
      const { from } = flagsOf(actor);
      if (from?.module !== OLD_ID) continue;
      const r = read(actor);
      if (r && !r.legacy) await Ops.commit(actor, { ...r.vehicle, seats: emptied(r.vehicle.seats) });
      for (const uuid of from.effectsOff ?? []) {
        const [owner, id] = uuid.split(".ActiveEffect.");
        await actorOf(owner)?.effects.get(id)?.update({ disabled: false });
      }
      const items = actor.items.filter((i) => i.flags?.[MODULE_ID]).map((i) => ({ _id: i.id, [`flags.-=${MODULE_ID}`]: null }));
      if (items.length) await actor.updateEmbeddedDocuments("Item", items);
      await actor.update({ [`flags.-=${MODULE_ID}`]: null, ...(oldModuleOn() && from.sheet ? { "flags.core.sheetClass": from.sheet } : {}) });
      undone.push(actor.uuid);
    }
    if (undone.length) {
      const state = Settings.get("converted") ?? {};
      await Settings.set("converted", { ...state, vehicles: Object.fromEntries(Object.entries(state.vehicles ?? {}).filter(([u]) => !undone.includes(u))) });
    }
    return undone;
  },

  /** Converted vehicles whose crew the old module could put its effects back on, now that it's on again. */
  clashes() {
    return oldModuleOn() ? this.done().map((a) => a.name) : [];
  }
};
