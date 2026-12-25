import { HOME_ID, MODULE_ID, SYSTEM_ID } from "./constants.js";
import { ok } from "./rules/reasons.js";
import { gunSeatFor, isUpgrade, mountedSeat } from "./rules/aboard.js";
import { seatById } from "./rules/seats.js";
import { fail } from "./util.js";
import { isVehicle, read } from "./store.js";

const TREE = "cprInstallTree";

/** Items aboard: loading, mounting, fitting, plating. Written by whoever owns the vehicle. */
export const Items = {
  init() {
    // Our marks say nothing outside a vehicle, or about another vehicle's seats.
    Hooks.on("preCreateItem", (item) => {
      const f = item.flags?.[MODULE_ID];
      if (!f) return;
      const actor = item.parent;
      const seats = actor?.documentName === "Actor" && isVehicle(actor) ? read(actor)?.vehicle.seats : null;
      if (!seats) item.updateSource({ [`flags.-=${MODULE_ID}`]: null });
      else if (f.seat) {
        const seat = seatById(seats, f.seat);
        // Another module may pick a seat that doesn't fire: with no gunner's seat, the driver has the gun.
        const at = seat && item.type === "weapon" ? gunSeatFor(actor.items, seats, seat) ?? seat : seat;
        if (!at) item.updateSource({ [`flags.${MODULE_ID}.-=seat`]: null });
        else if (at !== seat) item.updateSource({ [`flags.${MODULE_ID}.seat`]: at.id });
      }
    });
  },

  /**
   * Bring an item aboard: moved from the actor it was on, copied from a compendium or the sidebar.
   * The copy is made first, with everything installed in it; the original goes only once it exists.
   */
  async load(vehicle, source) {
    if (!source || source.documentName !== "Item") return fail("badRequest");
    if (!vehicle.isOwner) return fail("notAllowed");
    const from = source.parent?.documentName === "Actor" ? source.parent : null;
    if (from === vehicle) return ok({ item: source });
    if (source.system?.core === true || ["skill", "role"].includes(source.type)) return fail("coreItem");
    if (source.type === "cyberware" && source.system?.isInstalled) return fail("installed");
    if (from && (!from.isOwner || (from.type === "container" && !game.user.isGM))) return fail("notYours");

    const data = source.toObject();
    const inside = source.system?.hasInstalled === true;
    // In a pack the tree is already on the item. Anywhere else it has to be made, or attachments stay behind.
    if (inside && !source.pack && typeof source.createInstalledObjectData === "function") {
      foundry.utils.setProperty(data, `flags.${SYSTEM_ID}.${TREE}`, source.createInstalledObjectData());
    }
    delete data.flags?.[MODULE_ID];
    // It comes aboard loose, and says so: other modules may take an unmarked upgrade for a mounted one.
    if (isUpgrade(data)) data.flags = { ...data.flags, [MODULE_ID]: { fitted: false } };
    if (data.type === "armor" && data.system.equipped === "equipped") data.system.equipped = "carried";
    let item = null;
    if (data.type !== "weapon" && !inside) {
      const merged = await vehicle.automaticallyStackItems(data);
      item = merged?.[0] ? vehicle.items.get(merged[0].id ?? merged[0]._id) : null;
    }
    item ??= (await vehicle.createEmbeddedDocuments("Item", [data], {
      keepId: !vehicle.items.has(source.id), createInstalled: true, cprSkipMookAutoInstall: true, CPRsplitStack: true
    }))?.[0] ?? null;
    if (!item) return fail("error");
    if (from) {
      const ids = [source.id];
      // The rounds in the magazine came along; what's left of the stack stays with its owner.
      if (inside) for (const i of source.recursiveGetAllInstalledItems()) if (i.type !== "ammo" || i.system.amount === 0) ids.push(i.id);
      await from.deleteEmbeddedDocuments("Item", [...new Set(ids)], { unloadAmmo: false, deleteInstalled: true });
    }
    return ok({ item });
  },

  /** What Cyberpunk RED's sheets read from a dragged item, so that dropping it on a person moves it. */
  dragData: (vehicle, item) => ({
    type: "Item", uuid: item.uuid,
    system: { actorId: vehicle.id, tokenId: vehicle.isToken ? vehicle.token.id : null, data: item.toObject() }
  }),

  async mount(vehicle, weapon, seatId) {
    const item = vehicle.items.get(typeof weapon === "string" ? weapon : weapon?.id);
    const seats = read(vehicle)?.vehicle.seats ?? [];
    const wanted = seatById(seats, seatId);
    if (item?.type !== "weapon") return fail("notMounted");
    if (!wanted) return fail("noSeat");
    const seat = gunSeatFor(vehicle.items, seats, wanted);
    if (!seat) return fail("seatDoesNotFire");
    await item.update({ [`flags.${MODULE_ID}.seat`]: seat.id });
    return ok({ weapon: item.id, seat: seat.id });
  },

  async unmount(vehicle, weapon) {
    const item = vehicle.items.get(typeof weapon === "string" ? weapon : weapon?.id);
    const seat = mountedSeat(item);
    if (!seat) return fail("notMounted");
    await item.update({ [`flags.${MODULE_ID}.-=seat`]: null });
    return ok({ weapon: item.id, seat });
  },

  async setFitted(vehicle, thing, on) {
    const item = vehicle.items.get(typeof thing === "string" ? thing : thing?.id);
    if (!isUpgrade(item)) return fail("badRequest");
    await item.update({ [`flags.${MODULE_ID}.fitted`]: !!on });
    return ok({ item, on: !!on });
  },

  /* ---------------------------------------- */
  /*  Plating                                 */
  /* ---------------------------------------- */

  /**
   * Fit armor, stowing whatever covered the same place, or stow it. Worn or not is written on the
   * items first: Cyberpunk RED ablates equipped armor when the tracked numbers change under it.
   */
  async setPlating(vehicle, itemId, on) {
    const item = vehicle.items.get(itemId);
    if (item?.type !== "armor") return fail("badRequest");
    const covers = (i, loc) => (loc === "body" ? i.system.isBodyLocation : i.system.isHeadLocation) === true;
    const locations = ["body", "head"].filter((l) => covers(item, l));
    const others = on ? vehicle.items.filter((i) => i !== item && i.type === "armor" && i.system.equipped === "equipped" && locations.some((l) => covers(i, l))) : [];
    await vehicle.updateEmbeddedDocuments("Item", [
      { _id: item.id, "system.equipped": on ? "equipped" : "carried" }, ...others.map((i) => ({ _id: i.id, "system.equipped": "carried" }))
    ]);
    for (const l of ["body", "head"]) {
      const key = l === "body" ? "currentArmorBody" : "currentArmorHead";
      const tracked = vehicle.system.externalData?.[key]?.id || null;
      if (on && locations.includes(l)) await vehicle.updateTrackedArmor(l, item.id);
      else if (tracked && (tracked === item.id || others.some((o) => o.id === tracked))) await vehicle.updateTrackedArmor(l, null);
    }
    return ok({ item });
  },

  /** Wear plating down by 1, or restore 1. Cyberpunk RED follows the item with the tracked number. */
  async ablate(item, by) {
    const update = {};
    for (const l of ["bodyLocation", "headLocation"]) {
      if (item.system[l === "bodyLocation" ? "isBodyLocation" : "isHeadLocation"] !== true) continue;
      const { sp, ablation } = item.system[l];
      update[`system.${l}.ablation`] = Math.min(Number(sp) || 0, Math.max(0, (Number(ablation) || 0) + by));
    }
    if (Object.keys(update).length) await item.update(update);
  },

  /** Split a stack in two. */
  async split(vehicle, item, amount) {
    const have = Math.trunc(Number(item.system.amount)) || 0;
    const n = Math.trunc(Number(amount)) || 0;
    if (n < 1 || n >= have || item.system.hasInstalled) return fail("badRequest");
    const data = item.toObject();
    delete data._id;
    data.system.amount = n;
    const made = await vehicle.createEmbeddedDocuments("Item", [data], { createInstalled: true, cprSkipMookAutoInstall: true, CPRsplitStack: true });
    if (!made?.length) return fail("error");
    await item.update({ "system.amount": have - n });
    return ok({ item: made[0] });
  },

  /** Neon At Home keeps vehicles' capacity; we write its number so both agree. */
  setCapacity: (vehicle, n) => vehicle.update(n > 0 ? { [`flags.${HOME_ID}.cargo`]: n } : { [`flags.${HOME_ID}.-=cargo`]: null })
};
