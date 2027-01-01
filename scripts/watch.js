import { MODULE_ID } from "./constants.js";
import { diffVehicle } from "./rules/diff.js";
import { objectPatch } from "./rules/loans.js";
import { everyone } from "./rules/seats.js";
import { Ops } from "./ops.js";
import { Effects } from "./effects.js";
import { actorOf, amActiveGM, report } from "./util.js";
import { findSeat, flagsOf, isVehicle, read, snapshot, vehicles } from "./store.js";

/**
 * Watching documents: telling others what changed on a vehicle (every client), and keeping
 * access and effects right (the active GM's client).
 */
export const Watch = {
  /** Vehicle uuid -> what it looked like last. */
  last: new Map(),
  /** Vehicle uuid -> its record, loans and ownership as a GM last left them. */
  trusted: new Map(),

  start() {
    for (const actor of vehicles()) this.learn(actor);
    Hooks.on("updateActor", (actor, changes, options, userId) => this.onActor(actor, changes, userId));
    Hooks.on("createActor", (actor) => isVehicle(actor) && this.learn(actor));
    Hooks.on("deleteActor", (actor) => this.onGone(actor));
    Hooks.on("preCreateActor", (doc, data) => {
      const clean = Ops.cleanCopy(doc.toObject());
      if (clean) doc.updateSource(clean);
    });
    Hooks.on("createToken", (token) => !token.actorLink && isVehicle(token.actor) && this.learn(token.actor));
    // A token's own actor is written through the token.
    Hooks.on("updateToken", (token, changes, options, userId) => {
      if (!token.actorLink && (changes.delta || changes.actorId) && token.actor) this.onActor(token.actor, changes.delta ?? {}, userId);
    });
    Hooks.on("deleteToken", (token) => {
      if (!token.actorLink) this.onGone(token.actor, `${token.uuid}.`);
    });
    Hooks.on("deleteScene", () => this.check());
    for (const hook of ["createItem", "updateItem", "deleteItem"]) {
      Hooks.on(hook, (item) => {
        const actor = item.parent;
        if (actor?.documentName === "Actor" && isVehicle(actor)) this.tell(actor);
      });
    }
    for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hook, (effect, ...rest) => {
        // Ours, written from here. Edited or deleted by someone else, it's put back.
        if (Effects.mark(effect) && rest.at(-1) === game.user.id) return;
        const parent = effect.parent?.documentName === "Item" ? effect.parent.parent : effect.parent;
        if (parent?.documentName === "Actor") this.refresh(parent);
      });
    }
    Hooks.on("deleteUser", () => this.check());
    this.leading = amActiveGM();
    if (this.leading) this.check();
    // A new GM takes over: anything the last one left half done is put right.
    Hooks.on("userConnected", () => {
      const now = amActiveGM();
      if (now && !this.leading) {
        for (const actor of vehicles()) this.trust(actor);
        this.check();
      }
      this.leading = now;
    });
  },

  learn(actor) {
    this.last.set(actor.uuid, snapshot(actor));
    this.trust(actor);
  },

  trust(actor) {
    const f = flagsOf(actor);
    if (f.vehicle) this.trusted.set(actor.uuid, structuredClone({ ownership: actor.ownership, vehicle: f.vehicle, loans: f.loans ?? {}, standing: f.standing ?? {} }));
    else this.trusted.delete(actor.uuid);
  },

  check() {
    if (amActiveGM()) Ops.queue(() => Ops.syncAll()).catch((err) => report("check", err));
  },

  /** Compare a vehicle with what it was, and call our hooks. */
  tell(actor) {
    const before = this.last.get(actor.uuid);
    const after = snapshot(actor);
    this.last.set(actor.uuid, after);
    for (const { hook, data } of diffVehicle(before, after)) {
      const payload = hook === "fittedChanged" ? { ...data, item: actor.items.get(data.item) ?? null } : data;
      if (hook !== "fittedChanged" || payload.item) Hooks.callAll(`${MODULE_ID}.${hook}`, actor, payload);
    }
    if (before?.legacy && after && !after.legacy) Hooks.callAll(`${MODULE_ID}.converted`, actor);
  },

  onActor(actor, changes, userId) {
    const ours = !!changes?.flags && Object.keys(changes.flags).some((k) => k === MODULE_ID || k === `-=${MODULE_ID}`);
    const vehicle = isVehicle(actor) || this.last.has(actor.uuid);
    if (vehicle && (ours || "ownership" in (changes ?? {})) && this.guard(actor, userId)) return;
    if (vehicle) this.tell(actor);
    if (!amActiveGM()) return;
    if (vehicle) this.trust(actor);
    if (changes?.ownership !== undefined || changes?.system?.stats || (vehicle && (changes?.name || ours))) this.refresh(actor);
  },

  /**
   * Seats, loans and access are written by GMs. A driver on loan could edit the actor by other
   * means, their own loan's record with it: the active GM's client puts back what was there.
   */
  guard(actor, userId) {
    if (!amActiveGM() || game.users.get(userId)?.isGM !== false) return false;
    const was = this.trusted.get(actor.uuid);
    if (!was) return false;
    const f = flagsOf(actor);
    const patch = objectPatch("ownership", actor.ownership, was.ownership);
    for (const key of ["vehicle", "loans", "standing"]) Object.assign(patch, objectPatch(`flags.${MODULE_ID}.${key}`, f[key], was[key]));
    if (!Object.keys(patch).length) return false;
    Ops.queue(() => actor.update(patch)).catch((err) => report("guard", err));
    return true;
  },

  /** An actor's stats, access or effects changed: the vehicle they're in, or that they are, may need an update. */
  refresh(actor) {
    if (!amActiveGM()) return;
    if (flagsOf(actor).vehicle) Ops.syncSoon(actor);
    else {
      const at = findSeat(actor.uuid)?.vehicle;
      if (at && flagsOf(at).vehicle) Ops.syncSoon(at);
    }
  },

  /** A person, or a vehicle, was deleted. */
  onGone(actor, tokenPrefix = null) {
    if (!actor) return;
    const uuid = actor.uuid;
    const record = this.last.get(uuid);
    this.last.delete(uuid);
    this.trusted.delete(uuid);
    if (!amActiveGM()) return;
    if (record && !record.legacy) {
      Ops.queue(async () => {
        for (const p of everyone(record.seats)) {
          const person = actorOf(p.uuid);
          const ids = person?.effects.filter((e) => Effects.mark(e)?.vehicle === uuid).map((e) => e.id) ?? [];
          if (ids.length) await person.deleteEmbeddedDocuments("ActiveEffect", ids);
        }
      }).catch((err) => report("clearing effects", err));
    }
    const aboard = [...vehicles()].flatMap((v) => everyone(read(v)?.vehicle.seats ?? [])).map((p) => p.uuid);
    Ops.evict(aboard.filter((u) => u === uuid || (tokenPrefix && u.startsWith(tokenPrefix))));
  }
};
