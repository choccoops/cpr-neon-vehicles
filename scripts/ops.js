import { ASK_MS, HUB_ID, MODULE_ID, SHEET_CLASS } from "./constants.js";
import { Compat } from "./compat.js";
import { Settings } from "./settings.js";
import { Effects } from "./effects.js";
import { authorize, checkShape, gapBetween } from "./rules/requests.js";
import { emptied, everyone, layout, newVehicle, patchSeat, place, remove, repairVehicle, seatById, seatOf, swap } from "./rules/seats.js";
import { isOnLoan, objectPatch, repairLoans, returned, settle, wanted } from "./rules/loans.js";
import { hitGlass } from "./rules/protection.js";
import { isFittedPlating } from "./rules/aboard.js";
import { KINDS } from "./rules/kinds.js";
import { ok } from "./rules/reasons.js";
import { actorOf, amActiveGM, esc, fail, L, report, spoken } from "./util.js";
import { borrowed, concealed, crewLockedFor, findSeat, unseen, flagsOf, guns, isGeneric, isManaged, isVehicle, oldModuleOn, read, sdpOf, vehicles } from "./store.js";

/**
 * Everything that writes seats, access and effects. Runs on the active GM's client only: `handle`
 * is what the socket and the API call, for themselves or for a player whose request it checks.
 *
 * One queue takes the work in order. Moving someone between vehicles touches two of them, so a
 * queue each could wait on one another; and these jobs are short.
 */
let line = Promise.resolve();
const asking = new Set();

export const Ops = {
  /** Set by main.js: converting old data (convert.js imports this file). */
  convert: null,
  undo: null,

  queue(job) {
    const run = line.then(job);
    line = run.catch(() => null);
    return run;
  },

  /** Check a request and carry it out. Never rejects. */
  async handle(op, raw, sender, { wait = null } = {}) {
    const shape = checkShape(op, raw);
    if (!shape.ok) return spoken(shape);
    const { args } = shape;
    try {
      const first = this.allowed(op, args, sender);
      if (!first.ok) return first;
      if (first.ask) {
        wait?.();
        const answer = await this.ask(args, sender);
        if (!answer.ok) return answer;
      } else if (["convert", "undo", "sync"].includes(op)) wait?.();
      return await this.queue(async () => {
        // Things may have changed while the GM thought about it, or while others went first.
        const again = this.allowed(op, args, sender);
        return again.ok ? spoken(await this[`_${op}`](args, sender)) : again;
      });
    } catch (err) {
      report(op, err);
      return fail("error");
    }
  },

  allowed(op, args, sender) {
    const people = [args.person, args.a, args.b].filter(Boolean).map((u) => actorOf(u));
    if (people.some((p) => !p)) return fail("badRequest");
    let vehicle = args.vehicle ? actorOf(args.vehicle) : null;
    if (args.vehicle && !vehicle) return fail("notVehicle");
    const from = people.length ? findSeat(people[0].uuid) : null;
    vehicle ??= from?.vehicle ?? null;
    const r = vehicle ? read(vehicle) : null;
    const sameVehicle = !!(r && people[0] && seatOf(r.vehicle.seats, people[0].uuid));
    const locked = (v) => !!v && crewLockedFor(read(v), v);
    return spoken(authorize(op, args, {
      isGM: sender.isGM,
      ownsPerson: people.length > 0 && people.every((p) => p.testUserPermission(sender, "OWNER")),
      ownsVehicle: !!vehicle && vehicle.testUserPermission(sender, "OWNER"),
      onLoan: !!vehicle && isOnLoan(flagsOf(vehicle).loans, sender.id),
      sameVehicle,
      locked: (r && locked(vehicle)) || (op === "seat" && !sameVehicle && locked(from?.vehicle)),
      assignment: Settings.get("seatAssignment"),
      always: Settings.get("alwaysAllow")?.[vehicle?.uuid] === true,
      inReach: op !== "seat" || this.inReach(people[0], vehicle, sender)
    }));
  },

  /** Is one of the person's tokens near enough to one of the vehicle's, in any scene? Nobody reaches one that's hidden from them. */
  inReach(person, vehicle, user) {
    if (!user.isGM && !vehicle.testUserPermission(user, "LIMITED") && unseen(vehicle, user.viewedScene)) return false;
    const reach = Number(Settings.get("reachToBoard")) || 0;
    if (reach <= 0) return true;
    const isTokenOf = (t, actor) => (actor.isToken ? t.id === actor.token?.id : t.actorLink && t.actorId === actor.id);
    for (const scene of game.scenes) {
      const mine = scene.tokens.filter((t) => isTokenOf(t, person));
      const theirs = mine.length ? scene.tokens.filter((t) => isTokenOf(t, vehicle)) : [];
      if (mine.some((a) => theirs.some((b) => gapBetween(a, b, scene.grid) <= reach))) return true;
    }
    return false;
  },

  /** Ask the GM whether someone may get in. */
  async ask(args, sender) {
    const key = `${sender.id}|${args.person}`;
    if (asking.has(key)) return fail("asking");
    asking.add(key);
    const person = actorOf(args.person);
    const vehicle = actorOf(args.vehicle);
    const seat = args.seat ? seatById(read(vehicle)?.vehicle.seats ?? [], args.seat)?.name : null;
    let dialog = null;
    let timer = null;
    try {
      const button = (action, icon, isDefault = false) => ({ action, icon, label: L(`Ask.${action}`), default: isDefault, callback: () => action });
      const answer = await Promise.race([
        Compat.DialogV2.wait({
          classes: ["neon-vehicles", "nveh-dialog"],
          window: { title: L("Ask.Title"), icon: "fa-solid fa-car-side" },
          content: `<p>${esc(L(seat ? "Ask.TextSeat" : "Ask.Text", { user: sender.name, person: person.name, vehicle: vehicle.name, seat }))}</p>`,
          buttons: [button("allow", "fa-solid fa-check", true), button("always", "fa-solid fa-check-double"), button("refuse", "fa-solid fa-xmark")],
          rejectClose: false,
          render: (event, d) => (dialog = d)
        }),
        new Promise((resolve) => (timer = setTimeout(() => resolve("late"), ASK_MS)))
      ]);
      if (answer === "late") {
        dialog?.close?.();
        return fail("timeout");
      }
      if (answer === "always") await Settings.set("alwaysAllow", { ...Settings.get("alwaysAllow"), [vehicle.uuid]: true });
      return ["allow", "always"].includes(answer) ? ok() : fail("refused");
    } finally {
      clearTimeout(timer);
      asking.delete(key);
    }
  },

  /** A vehicle this module may write to, converted first if it holds old data. */
  async open(uuid) {
    const actor = actorOf(uuid);
    if (!isVehicle(actor)) return fail("notVehicle");
    if (!isManaged(actor)) return fail(oldModuleOn() ? "notManaged" : "notVehicle");
    if (read(actor).legacy) {
      const done = await this.convert([actor]);
      if (!read(actor) || read(actor).legacy) return fail("error", { error: done?.failed?.[0]?.error ?? "" });
    }
    return ok({ actor, record: read(actor).vehicle });
  },

  /* ---------------------------------------- */
  /*  Writing                                 */
  /* ---------------------------------------- */

  ownersOf(uuid) {
    const actor = actorOf(uuid);
    return actor ? game.users.filter((u) => !u.isGM && actor.testUserPermission(u, "OWNER")).map((u) => u.id) : [];
  },

  /** What access should be, for a vehicle with these seats. */
  settled(actor, seats, fresh = []) {
    const f = flagsOf(actor);
    return settle({
      ownership: actor.ownership, loans: f.loans, standing: f.standing,
      want: wanted(seats, (u) => this.ownersOf(u), Settings.get("crewAccess")),
      exists: (id) => !!game.users.get(id), fresh
    });
  },

  accessPatch(actor, s) {
    const f = flagsOf(actor);
    return {
      ...objectPatch("ownership", actor.ownership, s.ownership),
      ...objectPatch(`flags.${MODULE_ID}.loans`, f.loans, s.loans),
      ...objectPatch(`flags.${MODULE_ID}.standing`, f.standing, s.standing)
    };
  },

  /**
   * Write a vehicle's record with the access that goes with it, in one update, then the effects.
   * @param {object} record - the whole new record
   * @param {{ fresh?: string[], extra?: object }} o - fresh: people who have just got in
   */
  async commit(actor, record, { fresh = [], extra = {} } = {}) {
    const before = read(actor)?.vehicle ?? { seats: [] };
    const after = repairVehicle(record);
    const s = this.settled(actor, after.seats, fresh.flatMap((u) => this.ownersOf(u)));
    await actor.update({ ...extra, [`flags.${MODULE_ID}.vehicle`]: after, ...this.accessPatch(actor, s) });
    // Seats the same as the world actor's aren't stored by that: Foundry compares with what the token shows.
    // Written through the token they're compared with the token's own data, and kept.
    if (borrowed(actor)) await actor.token.update({ delta: { flags: { [MODULE_ID]: { vehicle: after } } } });
    await this.checkOwnership(actor, s.ownership);
    const here = new Set(everyone(after.seats).map((p) => p.uuid));
    await Effects.sync(actor, after, everyone(before.seats).map((p) => p.uuid).filter((u) => !here.has(u)));
    return after;
  },

  /** An entry that should have gone but didn't (deletion keys not taken there): write the whole object. */
  async checkOwnership(actor, want) {
    if (Object.keys(actor.ownership).some((k) => !(k in want) && k !== "default")) await actor.update({ ownership: want }, { diff: false, recursive: false });
  },

  /** One short chat line about a change of crew, by the crewChat setting. */
  async say(key, person, actor, seat) {
    const mode = Settings.get("crewChat");
    if (mode === "off") return;
    // What's hidden on the map isn't announced to the table, and NPCs go by their token's name there.
    const secret = [person, actor].some((a) => !a.hasPlayerOwner && unseen(a));
    const all = mode === "all" && !secret;
    const called = (a) => (all ? (a.isToken ? a.token?.name : a.prototypeToken?.name) || a.name : a.name);
    const name = all && concealed(actor) ? L("Someone") : called(person);
    const data = { content: `<p class="nveh-line">${esc(L(`Chat.${key}`, { person: name, vehicle: called(actor), seat: seat ?? "" }))}</p>`, speaker: { alias: called(actor) } };
    if (!all) data.whisper = game.users.filter((u) => u.isGM).map((u) => u.id);
    await ChatMessage.create(data).catch((err) => report("chat", err));
  },

  /* ---------------------------------------- */
  /*  The operations                          */
  /* ---------------------------------------- */

  async _seat({ person: uuid, vehicle, seat = null, overfill = false }, sender) {
    const person = actorOf(uuid);
    const target = actorOf(vehicle);
    if (person === target || isVehicle(person)) return fail("badRequest");
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const placed = place(v.record.seats, person.uuid, seat, { overfill });
    if (!placed.ok) return placed;
    // One seat in one vehicle, except a generic mook, who stands for many: they only leave the world actor this token is of.
    const world = v.actor.isToken ? v.actor.token.baseActor : null;
    const others = placed.from ? [] : [...vehicles()].filter((o) => o !== v.actor && (o === world || !isGeneric(person)) && seatOf(read(o).vehicle?.seats ?? [], person.uuid));
    const from = placed.from ? { vehicle: v.actor.uuid, seat: placed.from } : others.length ? { vehicle: others[0].uuid, seat: seatOf(read(others[0]).vehicle.seats, person.uuid).id } : null;
    if (Hooks.call(`${MODULE_ID}.preSeat`, v.actor, { person: person.uuid, seat: placed.seat, from, userId: sender.id }) === false) return fail("vetoed");
    for (const o of others) {
      const left = await this.open(o.uuid);
      if (!left.ok) return left;
      await this.commit(left.actor, { ...left.record, seats: remove(left.record.seats, person.uuid) });
    }
    await this.commit(v.actor, { ...v.record, seats: placed.seats }, { fresh: placed.from ? [] : [person.uuid] });
    await this.say(placed.from ? "Moved" : "In", person, v.actor, seatById(placed.seats, placed.seat).name);
    return ok({ seat: placed.seat, from });
  },

  /** `vehicle` says which, for a generic mook who is in several. */
  async _leave({ person: uuid, vehicle = null }) {
    const person = actorOf(uuid);
    const at = findSeat(person.uuid, actorOf(vehicle));
    if (!at) return fail("notAboard");
    const v = await this.open(at.vehicle.uuid);
    if (!v.ok) return v;
    await this.commit(v.actor, { ...v.record, seats: remove(v.record.seats, person.uuid) });
    await this.say("Out", person, v.actor);
    return ok({ vehicle: v.actor.uuid, seat: at.seat.id });
  },

  async _swap({ a, b, vehicle = null }) {
    const pa = actorOf(a).uuid;
    const at = findSeat(pa, actorOf(vehicle));
    if (!at) return fail("notAboard");
    const v = await this.open(at.vehicle.uuid);
    if (!v.ok) return v;
    const done = swap(v.record.seats, pa, actorOf(b).uuid);
    if (!done.ok) return done;
    await this.commit(v.actor, { ...v.record, seats: done.seats });
    return ok();
  },

  async _clear({ vehicle, seat = null }) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    if (seat && !seatById(v.record.seats, seat)) return fail("noSeat");
    const left = everyone(v.record.seats).filter((p) => !seat || p.seat === seat).map((p) => p.uuid);
    if (left.length) await this.commit(v.actor, { ...v.record, seats: remove(v.record.seats, left) });
    return ok({ left });
  },

  async _glass({ vehicle, seat, amount }) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const at = seatById(v.record.seats, seat);
    if (!at) return fail("noSeat");
    if (!at.glass.fitted) return fail("badRequest");
    const n = amount === "all" ? Infinity : amount === "-all" ? -Infinity : amount;
    const { glass, ...result } = hitGlass(at.glass, n);
    if (result.before !== result.after) await this.commit(v.actor, { ...v.record, seats: v.record.seats.map((s) => (s.id === seat ? { ...s, glass } : s)) });
    return ok(result);
  },

  async _updateSeat({ vehicle, seat, patch }) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const done = patchSeat(v.record.seats, seat, patch, v.record.kind);
    if (!done.ok) return done;
    await this.commit(v.actor, { ...v.record, seats: done.seats });
    return ok({ seat: done.seat });
  },

  async _setSeats({ vehicle, seats }, sender) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const list = guns(v.actor).map((g) => ({ id: g.id, seat: g.seat }));
    const done = layout(v.record.seats, seats, list, v.record.kind);
    if (!done.ok) return done;
    // Taking a seat away puts its people out: for a player, only their own, and not past the GM's lock.
    if (!sender.isGM && done.evicted.length) {
      if (crewLockedFor(read(v.actor), v.actor)) return fail("locked");
      if (done.evicted.some((u) => actorOf(u)?.testUserPermission(sender, "OWNER") === false)) return fail("occupied");
    }
    await this.commit(v.actor, { ...v.record, seats: done.seats });
    if (done.unmounted.length) await v.actor.updateEmbeddedDocuments("Item", done.unmounted.map((_id) => ({ _id, [`flags.${MODULE_ID}.-=seat`]: null })));
    return ok({ seats: done.seats.map((s) => s.id), evicted: done.evicted, unmounted: done.unmounted });
  },

  /** Kind, speed text and crew lock. */
  async _record({ vehicle, patch }) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const next = { ...v.record };
    if (KINDS.includes(patch.kind)) next.kind = patch.kind;
    if (typeof patch.speed === "string") next.speed = patch.speed;
    if (typeof patch.crewLocked === "boolean") next.crewLocked = patch.crewLocked;
    await this.commit(v.actor, next);
    return ok();
  },

  async _adopt({ vehicle, patch = {} }) {
    const actor = actorOf(vehicle);
    if (read(actor)) {
      const v = await this.open(vehicle);
      return v.ok ? ok() : v;
    }
    const kind = KINDS.includes(patch.kind) ? patch.kind : actor.flags?.[HUB_ID]?.acpa2070 ? "suit" : actor.flags?.[HUB_ID]?.vehicle2070?.kind ?? "land";
    const seats = Array.isArray(patch.seats) ? patch.seats : kind === "suit" ? [{ name: "Pilot", kind: "suit" }] : null;
    await this.commit(actor, newVehicle({ kind, speed: patch.speed ?? "", seats }), { extra: { "flags.core.sheetClass": SHEET_CLASS } });
    return ok();
  },

  /** Stop being a vehicle: everyone out, access returned, our record gone. Items stay. */
  async _release({ vehicle }) {
    const actor = actorOf(vehicle);
    const r = read(actor);
    if (!flagsOf(actor).vehicle) return fail("notManaged");
    await this.commit(actor, { ...r.vehicle, seats: emptied(r.vehicle.seats) });
    const items = actor.items.filter((i) => i.flags?.[MODULE_ID]).map((i) => ({ _id: i.id, [`flags.-=${MODULE_ID}`]: null }));
    if (items.length) await actor.updateEmbeddedDocuments("Item", items);
    await Effects.put(actor, "vehicle", null);
    await actor.update({ [`flags.-=${MODULE_ID}`]: null, "flags.core.-=sheetClass": null });
    return ok();
  },

  async _repair({ vehicle, parts = {} }) {
    const v = await this.open(vehicle);
    if (!v.ok) return v;
    const { sdp = true, plating = true, glass = true, injuries = false } = parts;
    const { actor } = v;
    const done = { sdp: 0, plating: [], glass: [], injuries: [] };
    if (glass) {
      done.glass = v.record.seats.filter((s) => s.glass.fitted && s.glass.hp < s.glass.max).map((s) => s.id);
      if (done.glass.length) await this.commit(actor, { ...v.record, seats: v.record.seats.map((s) => (done.glass.includes(s.id) ? { ...s, glass: { ...s.glass, hp: s.glass.max } } : s)) });
    }
    if (sdp) {
      const { value, max } = sdpOf(actor);
      done.sdp = Math.max(0, max - value);
      if (done.sdp) await actor.update({ "system.derivedStats.hp.value": max });
    }
    if (plating) {
      const worn = actor.items.filter((i) => isFittedPlating(i) && (i.system.bodyLocation?.ablation > 0 || i.system.headLocation?.ablation > 0));
      done.plating = worn.map((i) => i.id);
      if (worn.length) await actor.updateEmbeddedDocuments("Item", worn.map((i) => ({ _id: i.id, "system.bodyLocation.ablation": 0, "system.headLocation.ablation": 0 })));
    }
    if (injuries) {
      const list = actor.items.filter((i) => i.type === "criticalInjury");
      done.injuries = list.map((i) => i.name);
      if (list.length) await actor.deleteEmbeddedDocuments("Item", list.map((i) => i.id));
    }
    return ok(done);
  },

  async _sync({ vehicle = null }) {
    return ok({ fixed: vehicle ? await this.syncOne(actorOf(vehicle)) : await this.syncAll() });
  },

  async _convert({ vehicles: uuids, dryRun = false }) {
    if (!dryRun && oldModuleOn()) return fail("oldModuleActive");
    return ok({ report: await this.convert(uuids.map(actorOf).filter(Boolean), { dryRun }) });
  },

  async _undo({ vehicles: uuids }) {
    return ok({ undone: await this.undo(uuids.map(actorOf).filter(Boolean)) });
  },

  /** Take full access away from players the old module left with it (chosen in the conversion report). */
  async _revoke({ vehicle, users }) {
    const actor = actorOf(vehicle);
    const loans = repairLoans(flagsOf(actor).loans);
    const next = { ...actor.ownership };
    for (const id of users) if (!loans[id]) delete next[id];
    await actor.update(objectPatch("ownership", actor.ownership, next));
    await this.checkOwnership(actor, next);
    return ok();
  },

  /* ---------------------------------------- */
  /*  Putting things right                    */
  /* ---------------------------------------- */

  /** Check one vehicle: people who are gone, access, effects. @returns how many things were wrong */
  async syncOne(actor, seen = null) {
    if (!actor || !flagsOf(actor).vehicle) return 0;
    const record = read(actor).vehicle;
    let fixed = 0;
    const out = everyone(record.seats).map((p) => p.uuid).filter((u) => {
      const person = actorOf(u);
      if (!person) return true;
      if (!seen || isGeneric(person)) return false;
      const twice = seen.has(u);
      seen.add(u);
      return twice;
    });
    if (out.length) {
      record.seats = remove(record.seats, out);
      fixed += out.length;
    }
    const s = this.settled(actor, record.seats);
    if (out.length || s.changed) {
      if (s.changed) fixed++;
      await actor.update({ ...(out.length ? { [`flags.${MODULE_ID}.vehicle.seats`]: record.seats } : {}), ...this.accessPatch(actor, s) });
      await this.checkOwnership(actor, s.ownership);
    }
    return fixed + (await Effects.sync(actor, record, out));
  },

  /** Every vehicle, and every effect of ours whose vehicle no longer lists the person. */
  async syncAll() {
    let fixed = 0;
    const seen = new Set();
    for (const actor of [...vehicles()]) {
      try {
        fixed += await this.syncOne(actor, seen);
      } catch (err) {
        report(`checking ${actor.name}`, err);
      }
    }
    fixed += await Effects.sweep((vehicle, person) => {
      const v = actorOf(vehicle);
      return !!v && !!flagsOf(v).vehicle && !!seatOf(read(v).vehicle.seats, person);
    });
    return fixed;
  },

  syncSoon(actor) {
    if (!amActiveGM()) return;
    this._due ??= new Set();
    this._due.add(actor.uuid);
    this._later ??= foundry.utils.debounce(() => {
      const list = [...this._due];
      this._due.clear();
      this.queue(async () => {
        for (const uuid of list) await this.syncOne(actorOf(uuid));
      }).catch((err) => report("sync", err));
    }, 150);
    this._later();
  },

  /** People who no longer exist get out; no message, no permission needed. */
  evict(uuids) {
    if (!amActiveGM() || !uuids.length) return null;
    return this.queue(async () => {
      for (const actor of [...vehicles()]) {
        const r = read(actor);
        if (r.legacy || !everyone(r.vehicle.seats).some((p) => uuids.includes(p.uuid))) continue;
        await this.commit(actor, { ...r.vehicle, seats: remove(r.vehicle.seats, uuids) });
      }
    }).catch((err) => report("evicting", err));
  },

  /** What a copy of a vehicle starts with: its seats empty, nothing on loan. */
  cleanCopy(data) {
    const f = data.flags?.[MODULE_ID];
    if (!f?.vehicle) return null;
    const record = repairVehicle(f.vehicle);
    const own = returned(data.ownership, f.loans);
    return {
      [`flags.${MODULE_ID}.vehicle.seats`]: emptied(record.seats),
      [`flags.${MODULE_ID}.-=loans`]: null,
      [`flags.${MODULE_ID}.-=standing`]: null,
      [`flags.${MODULE_ID}.-=from`]: null,
      ...objectPatch("ownership", data.ownership, own)
    };
  }
};
