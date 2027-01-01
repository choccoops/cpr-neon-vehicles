import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunData, install, missing, settleDown, writes } from "./helpers/foundry.mjs";

let w = install();
const { api } = await import("../scripts/api.js");
const { Ops } = await import("../scripts/ops.js");
const { Convert } = await import("../scripts/convert.js");
const { Socket } = await import("../scripts/socket.js");
const { Watch } = await import("../scripts/watch.js");
const { Rolls } = await import("../scripts/rolls.js");
const { Bridge } = await import("../scripts/bridge.js");
const { OLD_ID } = await import("../scripts/rules/legacy.js");
const ID = "cpr-neon-vehicles";

beforeEach(() => start());
function start(options) {
  w = install(options);
  Ops.convert = (a, o) => Convert.run(a, o);
  Ops.undo = (a) => Convert.undo(a);
  Socket.pending.clear();
  Socket.init((op, args, user, o) => Ops.handle(op, args, user, o));
  Watch.last.clear();
  Watch.trusted.clear();
  Rolls.init();
}
/** A player's request, as it reaches the GM's client. */
async function from(player, op, args) {
  w.as("gm");
  await w.onSocket({ t: "req", id: "x1", op, args }, player);
  return w.sent.at(-1).result;
}
const crewOf = (v) => v.flags[ID].vehicle.seats.map((s) => s.crew);

test("a player without access takes the wheel, owns the vehicle, gets out, and it's as it was", async () => {
  for (const before of [{ default: 0 }, { default: 0, p1: 1 }, { default: 2 }]) {
    const v = w.vehicle({ ownership: before });
    const p = w.person("Ann", "p1");
    assert.equal((await from("p1", "seat", { person: p.uuid, vehicle: v.uuid, seat: "wheel" })).ok, true);
    assert.equal(v.ownership.p1, 3);
    assert.equal(api.isOnLoan("p1", v), true);
    assert.equal(api.driver(v), p);
    assert.equal((await from("p1", "leave", { person: p.uuid })).ok, true);
    assert.deepEqual(v.ownership, before);
    assert.deepEqual(v._source.flags[ID].loans ?? {}, {});
  }
});

test("two players after the last place: one gets it, the other a reason", async () => {
  const v = w.vehicle({ seats: [{ id: "a", name: "Wheel", kind: "driver" }] });
  const [a, b] = [w.person("Ann", "p1"), w.person("Bo", "p2")];
  w.as("gm");
  const done = await Promise.all([Ops.handle("seat", { person: a.uuid, vehicle: v.uuid }, w.users.get("p1")), Ops.handle("seat", { person: b.uuid, vehicle: v.uuid }, w.users.get("p2"))]);
  assert.deepEqual(done.map((d) => d.ok), [true, false]);
  assert.equal(done[1].reason, "full");
  assert.equal(done[1].message, "There's no room. Pick another seat.");
  assert.deepEqual(crewOf(v), [[a.uuid]]);
});

test("a seat in another vehicle leaves the first, effects and access with it", async () => {
  const [v1, v2] = [w.vehicle({ seats: [{ id: "a", kind: "driver", name: "W", links: { move: "crewFromVehicle" } }] }), w.vehicle()];
  const p = w.person("Ann", "p1");
  await api.seat(p, v1, "a");
  assert.equal(p.system.stats.move.value, 20);
  const r = await api.seat(p, v2, "side");
  assert.deepEqual(r.from, { vehicle: v1.uuid, seat: "a" });
  assert.deepEqual(crewOf(v1), [[]]);
  assert.equal(p.system.stats.move.value, 6);
  assert.deepEqual(v1.ownership, { default: 0 });
  assert.equal(v2.ownership.p1, 2);
});

test("an unlinked token of a crewed vehicle takes its world actor's crew into the same seats", async () => {
  for (const actorLink of [true, false]) {
    start();
    Watch.start();
    const v = w.vehicle();
    const p = w.person("Ann", "p1", { prototypeToken: { actorLink } });
    await api.seat(p, v, "wheel");
    const t = w.token(v);
    assert.equal(api.driver(t), null);
    const r = await api.seat(p, t, "wheel");
    assert.deepEqual([r.ok, r.seat, r.from], [true, "wheel", { vehicle: v.uuid, seat: "wheel" }]);
    assert.equal(api.driver(t), p);
    assert.equal(api.driver(v), null);
    await settleDown();
    assert.deepEqual([api.driver(t), api.driver(v)], [p, null]);
  }
});

test("a generic mook keeps their seats in other vehicles when they get into a token", async () => {
  const [v, other] = [w.vehicle(), w.vehicle()];
  const p = w.person("Ganger", null, { prototypeToken: { actorLink: false } });
  await api.seat(p, other, "wheel");
  const r = await api.seat(p, w.token(v), "wheel");
  assert.deepEqual([r.ok, r.from], [true, null]);
  assert.equal(api.driver(other), p);
});

test("any write gives an unlinked token seats of its own, the same as its world actor's or not", async () => {
  for (const write of [(t) => api.updateSeat(t, "side", { name: "Passenger Seat" }), (t) => Ops.handle("record", { vehicle: t.actor.uuid, patch: { speed: "90 mph" } }, game.user)]) {
    const v = w.vehicle();
    await api.updateSeat(v, "side", { name: "Passenger Seat" }); // stored in full, as any vehicle written once is
    const t = w.token(v);
    assert.equal((await write(t)).ok, true);
    assert.equal(t.delta._source.flags[ID].vehicle.seats.length, 3);
    await api.seat(w.person("Ann", "p1"), v, "wheel");
    t.actor.refresh();
    assert.equal(api.driver(t), null);
  }
});

test("asking the GM: allow, refuse, always allow", async () => {
  w.stored.seatAssignment = "ask";
  const v = w.vehicle();
  const p = w.person("Ann", "p1");
  const args = { person: p.uuid, vehicle: v.uuid, seat: "side" };
  w.answer = "refuse";
  assert.equal((await from("p1", "seat", args)).reason, "refused");
  assert.ok(w.sent.some((m) => m.t === "wait"));
  w.answer = "always";
  assert.equal((await from("p1", "seat", args)).ok, true);
  assert.deepEqual(w.stored.alwaysAllow, { [v.uuid]: true });
  await from("p1", "leave", { person: p.uuid });
  w.answer = "refuse";
  assert.equal((await from("p1", "seat", args)).ok, true);
  w.stored.seatAssignment = "gm";
  const q = w.person("Bo", "p2");
  assert.equal((await from("p2", "seat", { person: q.uuid, vehicle: v.uuid })).reason, "notAllowed");
});

test("forged requests are refused, whatever they say about themselves", async () => {
  const v = w.vehicle();
  const p = w.person("Ann", "p1");
  const args = { person: p.uuid, vehicle: v.uuid, seat: "wheel" };
  const before = JSON.stringify(v.toObject());
  assert.equal((await from("p2", "seat", args)).reason, "notYours");
  assert.equal((await from("p2", "seat", { ...args, userId: "gm", sender: "gm" })).reason, "notYours");
  assert.equal((await from(undefined, "seat", args)).reason, "notAllowed");
  assert.equal((await from("p1", "seat", { ...args, seat: "nope" })).reason, "noSeat");
  assert.equal((await from("p1", "seat", { ...args, person: "Actor.nobody" })).reason, "badRequest");
  assert.equal((await from("p1", "setSeats", { vehicle: v.uuid, seats: [] })).reason, "notAllowed");
  assert.equal((await from("p1", "handle", {})).reason, "badRequest");
  assert.equal(JSON.stringify(v.toObject()), before);
  // A player's client doesn't act on requests, nor take an answer from another player.
  w.as("p1");
  const n = w.sent.length;
  await w.onSocket({ t: "req", id: "q", op: "seat", args }, "p1");
  assert.equal(w.sent.length, n);
  const asked = api.seat(p, v, "wheel");
  const { id } = w.sent.at(-1);
  await w.onSocket({ t: "res", id, result: { ok: true, seat: "wheel" } }, "p2");
  assert.equal(Socket.pending.size, 1);
  await w.onSocket({ t: "res", id, result: { ok: false, reason: "full" } }, "gm");
  assert.equal((await asked).reason, "full");
});

test("no GM online: a clear message, nothing changes", async () => {
  start({ gmOnline: false });
  w.as("p1");
  const r = await api.seat(w.person("Ann", "p1"), w.vehicle());
  assert.equal(r.reason, "noGM");
  assert.match(r.message, /GM/);
});

test("on loan is not the owner: the driver can't set the vehicle up or fake a record", async () => {
  Watch.start();
  await settleDown();
  const v = w.vehicle();
  Watch.learn(v);
  const p = w.person("Ann", "p1");
  await from("p1", "seat", { person: p.uuid, vehicle: v.uuid, seat: "wheel" });
  assert.equal((await from("p1", "updateSeat", { vehicle: v.uuid, seat: "gun", patch: { places: 9 } })).reason, "notAllowed");
  await settleDown();
  // Editing the actor directly, as an owner in Foundry can.
  v.apply({ "ownership.p2": 3, [`flags.${ID}.loans.-=p1`]: null });
  Hooks.callAll("updateActor", v, { ownership: { p2: 3 }, flags: { [ID]: { loans: {} } } }, {}, "p1");
  await settleDown();
  assert.equal(v.ownership.p2, undefined);
  assert.equal(api.isOnLoan("p1", v), true);
});

test("deleting a seat: its people out, loans back, effects gone, guns off", async () => {
  const v = w.vehicle({ items: [gunData({ _id: "mg", flags: { [ID]: { seat: "gun" } } })] });
  const p = w.person("Ann", "p1");
  await api.updateSeat(v, "gun", { stats: [{ stat: "ref", how: "add", value: 2 }] });
  await api.seat(p, v, "gun");
  assert.equal(p.system.stats.ref.value, 10);
  const r = await api.setSeats(v, api.seats(v).filter((s) => s.id !== "gun"));
  assert.deepEqual([r.evicted, r.unmounted], [[p.uuid], ["mg"]]);
  assert.equal(p.system.stats.ref.value, 8);
  assert.equal(p.effects.size, 0);
  assert.deepEqual(v.ownership, { default: 0 });
  assert.equal(api.guns(v, { mountedOnly: false })[0].seat, null);
});

test("someone deleted, or a vehicle deleted, leaves nothing behind", async () => {
  Watch.start();
  await settleDown();
  const v = w.vehicle({ seats: [{ id: "a", kind: "driver", name: "W", places: 2, stats: [{ stat: "ref", how: "add", value: 1 }] }] });
  Watch.learn(v);
  const [p, q] = [w.person("Ann", "p1"), w.person("Bo", "p2")];
  await api.seat(p, v);
  await api.seat(q, v);
  w.actors.delete(p.id);
  Hooks.callAll("deleteActor", p, {}, "gm");
  await settleDown();
  assert.deepEqual(crewOf(v), [[q.uuid]]);
  assert.deepEqual(v.ownership, { default: 0, p2: 3 });
  w.actors.delete(v.id);
  Hooks.callAll("deleteActor", v, {}, "gm");
  await settleDown();
  assert.equal(q.effects.size, 0);
});

test("sync puts a half-finished change right", async () => {
  const v = w.vehicle();
  const p = w.person("Ann", "p1");
  await api.seat(p, v, "wheel");
  // As if the GM's client had stopped: crew written away, access and effects not.
  v.apply({ [`flags.${ID}.vehicle.seats`]: v._source.flags[ID].vehicle.seats.map((s) => ({ ...s, crew: [] })) });
  p.add("ActiveEffect", { name: "left over", changes: [], flags: { [ID]: { crew: { vehicle: v.uuid, seat: "wheel", side: "crew" } } } });
  const r = await api.sync();
  assert.ok(r.fixed >= 2);
  assert.deepEqual(v.ownership, { default: 0 });
  assert.equal(p.effects.size, 0);
  assert.equal((await api.sync()).fixed, 0);
});

test("a copy of a vehicle has empty seats and nothing on loan", async () => {
  const v = w.vehicle();
  await api.seat(w.person("Ann", "p1"), v, "wheel");
  const patch = Ops.cleanCopy(v.toObject());
  assert.ok(patch[`flags.${ID}.vehicle.seats`].every((s) => !s.crew.length));
  assert.equal(patch["ownership.-=p1"], null);
});

test("glass and repairs", async () => {
  const v = w.vehicle();
  await api.updateSeat(v, "wheel", { glass: { fitted: true, hp: 15, max: 15 } });
  assert.deepEqual(await api.damageGlass(v, "wheel", 99), { ok: true, before: 15, after: 0, max: 15, broken: true });
  assert.equal((await api.damageGlass(v, "side", 5)).ok, false);
  await v.update({ "system.derivedStats.hp.value": 20 });
  const r = await api.repair(v);
  assert.equal(r.sdp, 30);
  assert.deepEqual(r.glass, ["wheel"]);
  assert.equal(api.condition(v).level, "ok");
});

/* Firing */
const rollOf = (o = {}) => ({ luck: 1, resultTotal: 17, handleRollDialog: async () => true, roll: async () => {}, ...o });
function armed(person, roll) {
  const v = w.vehicle({ items: [gunData({ _id: "mg", flags: { [ID]: { seat: "gun" } } })] });
  const mg = v.items.get("mg");
  mg.createRoll = (mode, actor) => Object.assign(roll, { mode, actor });
  mg.confirmRoll = async (r) => {
    mg._source.system.magazine.value--;
    mg.refresh();
    return r;
  };
  return { v, mg };
}

test("a gun is fired by the person in the seat, with their Skill and LUCK, off the vehicle's rounds", async () => {
  const p = w.person("Ann", "p1");
  const roll = rollOf();
  const { v, mg } = armed(p, roll);
  await api.seat(p, v, "gun");
  const fired = [];
  Hooks.on(`${ID}.fired`, (vehicle, d) => fired.push(d));
  let posted = null;
  Bridge.chat = { RenderRollCard: async (r) => (posted = r) };
  const r = await api.fire(p, "mg", { mode: "attack" });
  assert.equal(r.ok, true, r.message);
  assert.equal(roll.actor, p);
  assert.equal(posted.entityData.actor, v.id);
  assert.equal(p.system.stats.luck.value, 4);
  assert.equal(mg.system.magazine.value, 19);
  assert.deepEqual(fired, [{ person: p.uuid, seat: "gun", weapon: "mg", mode: "attack", total: 17 }]);
  Bridge.chat = null;
});

test("closing the dialog spends nothing; a missing Skill or an empty gun is a message", async () => {
  const p = w.person("Ann", "p1");
  const { v, mg } = armed(p, rollOf({ handleRollDialog: async () => false }));
  await api.seat(p, v, "gun");
  assert.equal((await api.fire(p, "mg")).reason, "cancelled");
  assert.equal(p.system.stats.luck.value, 5);
  assert.equal(mg.system.magazine.value, 20);
  const no = await api.fire(p, "mg", { mode: "autofire" });
  assert.equal(no.reason, "noSkill");
  assert.match(no.message, /Ann doesn't have the Skill Autofire/);
  mg._source.system.magazine.value = 0;
  mg.refresh();
  assert.equal((await api.fire(p, "mg")).reason, "noAmmo");
  await api.seat(p, v, "side");
  assert.equal((await api.fire(p, "mg")).reason, "wrongSeat");
  assert.equal((await api.rollSkill(p, "Brawling")).reason, "noSkill");
});

/* Conversion */
function oldVehicle(p) {
  return w.add({
    name: "Old Van", type: "mook", ownership: { default: 0, p2: 3 }, system: { stats: { move: { value: 20 } }, derivedStats: { hp: { value: 50, max: 50 } } },
    flags: { core: { sheetClass: `${OLD_ID}.Sheet` }, [OLD_ID]: { positions: [{ id: "a", name: "Driver's Seat", maxOccupants: 1, occupants: [p.uuid], skills: "Drive Land Vehicle", grantsTokenControl: true }] } },
    items: [gunData({ _id: "og", flags: { [OLD_ID]: { mountedPosition: "a" } } })]
  });
}

test("conversion: dry run writes nothing, then copies, then has nothing to do, then undoes", async () => {
  const p = w.person("Ann", "p1");
  const v = oldVehicle(p);
  const mark = p.add("ActiveEffect", { name: "old", disabled: false, changes: [], flags: { [OLD_ID]: { managedBy: v.id } } });
  const before = JSON.stringify([v.toObject(), v.items.get("og").toObject()]);
  const old = JSON.stringify(v._source.flags[OLD_ID]);
  writes.length = 0;
  const dry = await api.convert(null, { dryRun: true });
  assert.equal(writes.length, 0);
  assert.equal(dry.report.converted.length, 1);
  assert.deepEqual(dry.report.converted[0].strays, ["p2"]);
  assert.equal(api.get(v).legacy, true);
  const done = await api.convert();
  assert.deepEqual(done.report.failed, []);
  assert.equal(done.report.converted[0].guns, 1);
  assert.equal(JSON.stringify(v._source.flags[OLD_ID]), old);
  assert.equal(api.get(v).legacy, false);
  assert.equal(api.driver(v), p);
  assert.equal(api.guns(v)[0].seat, "a");
  assert.equal(mark.disabled, true);
  assert.equal(v.ownership.p1, 3);
  const state = JSON.stringify(v.toObject());
  assert.equal((await api.convert([v])).report.skipped.length, 1);
  assert.equal(JSON.stringify(v.toObject()), state);
  assert.equal((await api.undo([v])).ok, true);
  assert.equal(mark.disabled, false);
  const after = [v.toObject(), v.items.get("og").toObject()];
  after[0].flags.core = JSON.parse(before)[0].flags.core;
  assert.deepEqual(after, JSON.parse(before));
});

test("with the old module on, its vehicles are read but never written", async () => {
  start({ oldModule: true });
  const p = w.person("Ann", "p1");
  const v = oldVehicle(p);
  assert.equal(api.isVehicle(v), true);
  assert.equal(api.isManaged(v), false);
  assert.equal(api.driver(v), p);
  writes.length = 0;
  assert.equal((await api.leave(p)).reason, "notManaged");
  assert.equal((await api.convert([v])).reason, "oldModuleActive");
  assert.equal((await api.convert([v], { dryRun: true })).ok, true);
  assert.equal(writes.length, 0);
});

test("the API is all there, answers nothing for nothing, and gives copies", async () => {
  const names = ["isVehicle", "isManaged", "get", "kind", "isSuit", "controlSkill", "techSkill", "seats", "crew", "driver", "seatOf", "vehicleOf", "isOnLoan", "freeSeats", "guns", "upgrades", "condition", "cargo", "can",
    "create", "adopt", "seat", "leave", "clear", "swap", "mount", "unmount", "setFitted", "updateSeat", "setSeats", "damageGlass", "repairGlass", "repair", "fire", "rollSkill", "reload", "convert", "sync"];
  for (const n of names) assert.equal(typeof api[n], "function", n);
  for (const n of ["get", "kind", "controlSkill", "driver", "seatOf", "vehicleOf", "condition"]) assert.equal(api[n](null), null, n);
  for (const n of ["seats", "crew", "freeSeats", "guns", "upgrades"]) assert.deepEqual(api[n](undefined), [], n);
  assert.equal(api.isVehicle("Actor.none"), false);
  const v = w.vehicle();
  api.seats(v)[0].crew.push("x");
  api.get(v).seats[0].name = "x";
  assert.deepEqual(api.seats(v)[0].crew, []);
  assert.equal(api.seats(v)[0].name, "Driver's Seat");
  const made = await api.create({ name: "Boat", kind: "sea" });
  assert.equal(api.kind(made.actor), "sea");
  assert.equal(api.controlSkill(made.actor), "Pilot Sea Vehicle");
  assert.equal(api.can("p1", "edit", made.actor).ok, false);
});

test("every string asked for exists, with everything it names", () => assert.deepEqual([...missing], []));

/* 1.0.1 */
const { Items } = await import("../scripts/items.js");
const { headSpOf } = await import("../scripts/store.js");
const rides = new URL("../../neonredlanding/packs/_source/rides-2070/", import.meta.url);
const skip = existsSync(rides) ? false : "Neon Hub's source isn't beside this module";
const ride = (start) => JSON.parse(readFileSync(new URL(readdirSync(rides).find((f) => f.startsWith(start)), rides), "utf8"));
const plate = (_id, body, head, equipped = "equipped") => ({
  _id, name: _id, type: "armor",
  system: { equipped, isBodyLocation: !!body, isHeadLocation: !!head, bodyLocation: { sp: body?.[0] ?? 7, ablation: body?.[1] ?? 0 }, headLocation: { sp: head?.[0] ?? 7, ablation: head?.[1] ?? 0 } }
});

test("SP with nothing tracked is the best equipped armor's, body and head apart; tracked armor comes first", async () => {
  const v = w.vehicle({ items: [plate("a", [11, 1]), plate("b", [13, 4]), plate("spare", [18, 0], [18, 0], "carried"), plate("dome", null, [15, 20])] });
  assert.deepEqual(api.get(v).sp, { value: 9, max: 13 });
  assert.deepEqual(api.condition(v).sp, { value: 9, max: 13 });
  assert.deepEqual(headSpOf(v), { value: 0, max: 15 });
  await v.update({ "system.externalData.currentArmorBody": { id: "a", value: 10, max: 11 } });
  assert.deepEqual(api.get(v).sp, { value: 10, max: 11 });
  assert.deepEqual(api.get(w.vehicle()).sp, { value: 0, max: 0 });
});

test("all of Neon Hub's armored rides show the SP of their armor", { skip }, () => {
  let n = 0;
  for (const f of readdirSync(rides).filter((x) => x.startsWith("mook_"))) {
    const data = JSON.parse(readFileSync(new URL(f, rides), "utf8"));
    const armor = data.items.find((i) => i.type === "armor");
    if (!armor) continue;
    n++;
    const { sp } = armor.system.bodyLocation;
    assert.ok(sp > 0, data.name);
    assert.deepEqual(api.get(w.add(data)).sp, { value: sp, max: sp }, data.name);
  }
  assert.ok(n >= 88, `${n} armored rides`);
});

test("an upgrade loaded or converted without being mounted says so", async () => {
  const v = w.vehicle();
  const from = w.person("Ann", null, { items: [{ _id: "up", name: "NOS", type: "itemUpgrade", system: {}, flags: { [ID]: { fitted: true } } }, { _id: "food", name: "Kibble", type: "gear", system: {} }] });
  const { item } = await Items.load(v, from.items.get("up"));
  assert.equal(item._source.flags[ID].fitted, false);
  assert.deepEqual(api.upgrades(v), []);
  assert.equal(api.upgrades(v, { mountedOnly: false }).length, 1);
  assert.equal((await Items.load(v, from.items.get("food"))).item._source.flags[ID], undefined);

  const old = oldVehicle(w.person("Bo", "p1"));
  for (const [_id, type, flags] of [["on", "itemUpgrade", { mounted: true }], ["off", "itemUpgrade", { mounted: false }], ["none", "itemUpgrade", {}], ["arm", "cyberware", { installed: true }]]) old.add("Item", { _id, name: _id, type, system: {}, flags: { [OLD_ID]: flags } });
  const done = await api.convert([old]);
  assert.equal(done.report.converted[0].upgrades, 2);
  assert.deepEqual(["on", "off", "none", "arm"].map((i) => old.items.get(i)._source.flags[ID].fitted), [true, false, false, true]);
  assert.equal(old.items.get("og")._source.flags[ID].fitted, undefined);
});

test("two Hub models have a mount and only the driver fires: the gun goes to the driver's seat, and fires", { skip }, async () => {
  for (const file of ["mook_militech-basilisk-militech-internal", "mook_militech-missile-carrier"]) {
    start();
    Items.init();
    const v = w.add(ride(file));
    const [driver, passenger] = api.seats(v);
    v.add("Item", gunData({ _id: "mg" }));
    const done = await api.mount(v, "mg", passenger.id);
    assert.deepEqual([done.ok, done.seat], [true, driver.id], v.name);
    const p = w.person("Ann", "p1");
    await api.seat(p, v, driver.id);
    assert.equal(Rolls.refusal(p, v.items.get("mg"), v, "attack"), null);
    // Neon Hub creates the gun with the passenger's seat already marked.
    const made = v.add("Item", gunData({ flags: { [ID]: { seat: passenger.id } } }));
    Hooks.call("preCreateItem", made);
    assert.equal(made._source.flags[ID].seat, driver.id);
  }
});

test("the driver fires mounts only with a mount fitted, no gunner, and a driver's seat that fires", async () => {
  const mount = (fitted) => ({ _id: "hwm", name: "Vehicle Heavy Weapon Mount", type: "itemUpgrade", system: {}, flags: { [ID]: { fitted } } });
  const car = (fitted, seats) => w.vehicle({ seats, items: [gunData({ _id: "mg" }), mount(fitted)] });
  const two = [{ id: "wheel", kind: "driver" }, { id: "side", kind: "passenger" }];
  assert.equal((await api.mount(car(true, two), "mg", "side")).seat, "wheel");
  assert.equal((await api.mount(car(false, two), "mg", "side")).reason, "seatDoesNotFire");
  assert.equal((await api.mount(car(true, [...two, { id: "gun", kind: "gunner" }]), "mg", "side")).reason, "seatDoesNotFire");
  assert.equal((await api.mount(car(true, [{ ...two[0], fires: false }, two[1]]), "mg", "side")).reason, "seatDoesNotFire");
});

/* 1.0.2 */
test("autofire puts its range table on the token where RED's ruler reads it, and single fire puts the plain one back", async () => {
  const SYS = "cyberpunk-red-core";
  const before = Bridge.utils;
  const tables = ["DV Assault Rifle", "DV Assault Rifle (Autofire)", "DV Pistol"].map((name) => ({ name }));
  // As in RED 0.93.3: the token placeable's document gets { name, table } under the system's scope.
  Bridge.utils = {
    GetDvTables: async () => tables,
    SetDvTable: async ({ document }, name) => { document.flags[SYS] = { cprDvTable: tables.some((t) => t.name === name) ? { name, table: {} } : null }; }
  };
  try {
    const v = w.vehicle({ items: [{ _id: "gun", ...gunData() }] });
    const gun = v.items.get("gun");
    const token = { id: "t1", flags: {} };
    v.getActiveTokens = () => [token];
    const shown = () => token.flags[SYS]?.cprDvTable?.name ?? null;
    await Rolls.setMode(v, gun, "aimed");
    assert.equal(shown(), null);
    await Rolls.setMode(v, gun, "attack");
    gun.system.dvTable = "DV Assault Rifle";
    await Rolls.setMode(v, gun, "autofire");
    assert.equal(shown(), "DV Assault Rifle (Autofire)");
    await Rolls.setMode(v, gun, "attack");
    assert.equal(shown(), "DV Assault Rifle");
    // A gun without a table of its own uses the one on the token.
    gun.system.dvTable = "";
    await Rolls.setMode(v, gun, "autofire");
    assert.equal(shown(), "DV Assault Rifle (Autofire)");
  } finally {
    Bridge.utils = before;
  }
});

test("handlers without braces on hooks that stop at false are caught", async () => {
  const { stoppableArrows } = await import("../tools/stoppable.mjs");
  assert.deepEqual(stoppableArrows('Hooks.on("preCreateActor", (actor) => isVehicle(actor) && learn(actor));'), [{ line: 1, hook: "preCreateActor" }]);
  assert.deepEqual(stoppableArrows('Hooks.on("preCreateActor", (actor) => { learn(actor); });\nHooks.on("canvasReady", async () => false);\nHooks.on("canvasReady", () => false); // stops the hook'), []);
});
