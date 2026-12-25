import { MODULE_ID, SYSTEM_ID } from "./constants.js";
import { applyChanges, crewChanges, sameChanges, vehicleChanges } from "./rules/links.js";
import { seatOf } from "./rules/seats.js";
import { actorOf, L } from "./util.js";
import { isGeneric } from "./store.js";

/**
 * The one ActiveEffect a seat puts on whoever is in it, and the one a crew member lends the
 * vehicle. The active GM's client only. Every effect is made by `data`: Foundry V14 changes the
 * format, and Cyberpunk RED wants a category and a situational mark for each change.
 */
export const Effects = {
  mark: (effect) => effect?.flags?.[MODULE_ID]?.crew ?? null,

  data({ name, img, changes, mark, description }) {
    return {
      name, img, description, disabled: false, transfer: false,
      changes: changes.map(({ key, mode, value }) => ({ key, mode, value: String(value) })),
      flags: {
        [MODULE_ID]: { crew: mark },
        [SYSTEM_ID]: {
          changes: {
            cats: Object.fromEntries(changes.map((c, i) => [i, c.cat])),
            situational: Object.fromEntries(changes.map((c, i) => [i, { isSituational: false, onByDefault: false }]))
          }
        }
      }
    };
  },

  /** A stat as it would be without our effect. */
  base(actor, stat) {
    const key = `system.stats.${stat}.value`;
    const mine = actor.effects.some((e) => this.mark(e) && !e.disabled && e.changes.some((c) => c.key === key));
    if (!mine) return Number(actor.system?.stats?.[stat]?.value);
    const others = [...actor.allApplicableEffects()].filter((e) => !this.mark(e) && e.active !== false).flatMap((e) => e.changes.filter((c) => c.key === key));
    return applyChanges(actor._source.system?.stats?.[stat]?.value, others);
  },

  /** Make an actor carry exactly this effect of ours, or none. @returns {Promise<number>} 1 if anything was wrong */
  async put(actor, side, wanted) {
    const own = actor.effects.filter((e) => this.mark(e)?.side === side);
    const keep = wanted ? own.find((e) => this.mark(e).vehicle === wanted.flags[MODULE_ID].crew.vehicle) : null;
    const extra = own.filter((e) => e !== keep).map((e) => e.id);
    let fixed = 0;
    if (extra.length) {
      await actor.deleteEmbeddedDocuments("ActiveEffect", extra);
      fixed = 1;
    }
    if (!wanted) return fixed;
    if (!keep) {
      await actor.createEmbeddedDocuments("ActiveEffect", [wanted]);
      return 1;
    }
    const mark = this.mark(keep);
    if (!keep.disabled && keep.name === wanted.name && mark.seat === wanted.flags[MODULE_ID].crew.seat && sameChanges(keep.changes, wanted.changes)) return fixed;
    await keep.update(wanted);
    return 1;
  },

  /** Bring a vehicle's crew, and the vehicle itself, in line with its seats. `gone`: people who have just left. */
  async sync(vehicle, record, gone = []) {
    let fixed = 0;
    const { seats, kind } = record;
    const statsOf = (uuid) => {
      const a = actorOf(uuid);
      return a ? { move: this.base(a, "move"), ref: this.base(a, "ref"), body: this.base(a, "body") } : null;
    };
    const lent = vehicleChanges(seats, statsOf, kind);
    fixed += await this.put(vehicle, "vehicle", lent.length ? this.data({
      name: L("Effect.Lent"), img: vehicle.img, changes: lent, description: L("Effect.Hint"),
      mark: { vehicle: vehicle.uuid, seat: seats.find((s) => s.crew.length && (s.links.move === "vehicleFromCrew" || s.links.ref || s.drives))?.id ?? "", side: "vehicle" }
    }) : null);
    const vehicleMove = Number(vehicle.system?.stats?.move?.value);
    for (const uuid of new Set([...seats.flatMap((s) => s.crew), ...gone])) {
      const person = actorOf(uuid);
      if (!person || isGeneric(person)) continue;
      const seat = seatOf(seats, uuid);
      if (!seat) {
        // They may already have an effect from the vehicle they went to: only this one's goes.
        const ids = person.effects.filter((e) => this.mark(e)?.side === "crew" && this.mark(e).vehicle === vehicle.uuid).map((e) => e.id);
        if (ids.length) {
          await person.deleteEmbeddedDocuments("ActiveEffect", ids);
          fixed++;
        }
        continue;
      }
      const changes = crewChanges(seat, { vehicleMove, base: { body: this.base(person, "body"), will: this.base(person, "will") } });
      fixed += await this.put(person, "crew", changes.length ? this.data({
        name: `${vehicle.name}: ${seat.name}`, img: vehicle.img, changes, description: L("Effect.Hint"),
        mark: { vehicle: vehicle.uuid, seat: seat.id, side: "crew" }
      }) : null);
    }
    return fixed;
  },

  /** Take off every effect of ours whose vehicle no longer has them aboard. */
  async sweep(isAboard) {
    let fixed = 0;
    const actors = [...game.actors];
    for (const scene of game.scenes) for (const t of scene.tokens) if (!t.actorLink && t.delta?._source?.effects?.length) actors.push(t.actor);
    for (const actor of actors) {
      const ids = (actor?.effects ?? []).filter((e) => {
        const m = this.mark(e);
        return m && (m.side === "crew" ? !isAboard(m.vehicle, actor.uuid) : m.vehicle !== actor.uuid);
      }).map((e) => e.id);
      if (!ids.length) continue;
      await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
      fixed += ids.length;
    }
    return fixed;
  }
};
