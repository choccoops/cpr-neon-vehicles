import test from "node:test";
import assert from "node:assert/strict";
import { capacity, driverOf, layout, newSeat, newVehicle, patchSeat, pickSeat, place, remove, repairVehicle, swap, viewSeat } from "../scripts/rules/seats.js";
import { CLASSES, controlSkill, techSkill } from "../scripts/rules/kinds.js";
import { objectPatch, returned, settle, wanted } from "../scripts/rules/loans.js";
import { criticalToPilot, fitGlass, hitGlass, repairJob, typed, wear } from "../scripts/rules/protection.js";
import { crewChanges, statAfter, vehicleChanges } from "../scripts/rules/links.js";
import { fireRefusal, groupCargo, hasRounds, isFullBody, modesOf, sortItems } from "../scripts/rules/aboard.js";
import { addTemplates, BUILT_IN, exportTemplates, importTemplates, offered, renameTemplate, repairStore } from "../scripts/rules/templates.js";
import { authorize, checkShape, gapBetween } from "../scripts/rules/requests.js";
import { diffVehicle } from "../scripts/rules/diff.js";
import { findSkill, skillKey } from "../scripts/rules/skills.js";

const S = (id, kind, extra = {}) => newSeat({ name: id, kind, ...extra }, "land", id);
const van = () => [S("wheel", "driver"), S("side", "passenger", { places: 2 })];

test("a broken record is repaired, and reads the same each time", () => {
  const raw = { kind: "boat", seats: { 0: { crew: ["Actor.a", "Actor.a", 4], places: "0", stats: [{ stat: "REF", how: "add", value: "2" }, { stat: "x" }] }, 1: { id: "a.b", crew: ["Actor.a"] } } };
  const v = repairVehicle(raw);
  assert.equal(v.kind, "land");
  assert.deepEqual(v.seats[0].crew, ["Actor.a"]);
  assert.deepEqual(v.seats[1].crew, []);
  assert.equal(v.seats[0].places, 1);
  assert.deepEqual(v.seats[0].stats, [{ stat: "ref", how: "add", value: 2 }]);
  assert.deepEqual(repairVehicle(raw), v);
  assert.equal(repairVehicle(null), null);
});

test("driver: an empty wheel is nobody; with no driving seat, the first aboard", () => {
  const seats = van();
  seats[1].crew = ["p"];
  assert.equal(driverOf(seats), null);
  seats[0].crew = ["d"];
  assert.equal(driverOf(seats), "d");
  assert.equal(driverOf([S("a", "passenger"), S("b", "passenger", { crew: ["x"] })]), "x");
});

test("places: exactly as many as there are, unless overfilled; no seat named prefers one that doesn't drive", () => {
  let seats = van();
  assert.equal(pickSeat(seats).id, "side");
  for (const u of ["a", "b"]) seats = place(seats, u, "side").seats;
  assert.equal(place(seats, "c", "side").reason, "full");
  assert.equal(place(seats, "c", "none").reason, "noSeat");
  assert.equal(place(seats, "a", "side").reason, "sameSeat");
  assert.equal(place(seats, "c").seat, "wheel");
  const over = place(seats, "c", "side", { overfill: true }).seats;
  assert.equal(viewSeat(over[1], 1).over, true);
  const moved = place(seats, "a", "wheel");
  assert.equal(moved.from, "side");
  assert.deepEqual(moved.seats.map((x) => x.crew), [["a"], ["b"]]);
  assert.deepEqual(remove(moved.seats, "a")[0].crew, []);
  assert.deepEqual(swap(moved.seats, "a", "b").seats.map((x) => x.crew), [["b"], ["a"]]);
  assert.deepEqual(seats.map((x) => x.crew), [[], ["a", "b"]], "arguments aren't changed");
});

test("layout: crew stay by id, the rest are listed; places can't drop below the people", () => {
  const seats = place(place(van(), "a", "side").seats, "b", "side").seats;
  const done = layout(seats, [seats[0]], [{ id: "g", seat: "side" }]);
  assert.deepEqual(done.evicted, ["a", "b"]);
  assert.deepEqual(done.unmounted, ["g"]);
  assert.equal(layout(seats, [{ ...seats[1], places: 1 }]).reason, "full");
  assert.equal(patchSeat(seats, "side", { places: 1 }).reason, "full");
  const p = patchSeat(seats, "side", { id: "x", crew: [], name: "Bench" });
  assert.equal(p.seats[1].id, "side");
  assert.deepEqual(p.seats[1].crew, ["a", "b"]);
  assert.deepEqual(layout(seats, [{ ...seats[1], crew: ["z"] }]).seats[0].crew, ["a", "b"], "crew can't be written through the layout");
});

test("every class makes a valid vehicle", () => {
  for (const c of CLASSES) {
    const v = newVehicle({ kind: c.kind ?? "land", seats: c.seats });
    assert.ok(capacity(v.seats) >= 1, c.id);
    assert.ok(v.seats[0].drives, c.id);
  }
  assert.equal(capacity(newVehicle({ seats: CLASSES.find((c) => c.id === "compactGroundcar").seats }).seats), 4);
  assert.equal(controlSkill("air"), "Pilot Air Vehicle");
  assert.equal(techSkill("suit"), "Weaponstech");
});

/* Access */
const ride = (ownership, { mid = (o) => o, level = "wheel" } = {}) => {
  const seats = place(van(), "a", level).seats;
  const owners = (u) => (u === "a" ? ["p1"] : []);
  const inn = settle({ ownership, loans: {}, standing: {}, want: wanted(seats, owners), fresh: ["p1"] });
  const during = mid({ ...inn.ownership });
  const check = settle({ ...inn, ownership: during, want: wanted(seats, owners) });
  const out = settle({ ...check, want: new Map() });
  return { inn, during, check, out };
};

test("access comes back exactly: none, LIMITED, by default, already owner", () => {
  for (const before of [{ default: 0 }, { default: 0, p1: 1 }, { default: 2 }, { default: 0, p1: -1 }, { default: 0, p1: 3 }, { default: 3 }, { default: 0, p2: 2 }]) {
    const { inn, out } = ride(before);
    assert.ok((inn.ownership.p1 ?? inn.ownership.default) === 3, JSON.stringify(before));
    assert.deepEqual(out.ownership, before);
    assert.deepEqual(out.loans, {});
    assert.deepEqual(out.standing, {});
  }
});

test("the GM's change mid-ride stands, during and after", () => {
  const set = ride({ default: 0 }, { mid: (o) => ({ ...o, p1: 2 }) });
  assert.equal(set.check.ownership.p1, 2);
  assert.equal(set.out.ownership.p1, 2);
  const taken = ride({ default: 0 }, { mid: ({ p1, ...o }) => o });
  assert.deepEqual(taken.check.ownership, { default: 0 });
  assert.deepEqual(taken.out.ownership, { default: 0 });
});

test("a passenger gets Observer, moving to the wheel raises it, and it all goes back", () => {
  const owners = () => ["p1"];
  const a = settle({ ownership: { default: 0 }, loans: {}, want: wanted(place(van(), "a", "side").seats, owners) });
  assert.equal(a.ownership.p1, 2);
  const b = settle({ ...a, want: wanted(place(van(), "a", "wheel").seats, owners) });
  assert.equal(b.ownership.p1, 3);
  assert.equal(b.loans.p1.before, null);
  assert.deepEqual(returned(b.ownership, b.loans), { default: 0 });
  assert.equal(wanted(place(van(), "a", "wheel").seats, owners, "off").get("p1"), 0);
  assert.deepEqual(settle({ ...b, want: new Map(), exists: () => false }).loans, {});
  assert.deepEqual(objectPatch("ownership", { default: 0, p1: 3 }, { default: 0 }), { "ownership.-=p1": null });
});

/* Glass, condition */
test("glass holds between 0 and its maximum", () => {
  const g = fitGlass(null, 15);
  assert.deepEqual(hitGlass(g, 100), { glass: { fitted: true, hp: 0, max: 15 }, before: 15, after: 0, max: 15, broken: true });
  assert.equal(hitGlass({ ...g, hp: 3 }, -Infinity).after, 15);
  assert.equal(hitGlass({ ...g, hp: 3 }, -4).after, 7);
  assert.equal(hitGlass(g, NaN).after, 15);
  assert.equal(fitGlass({ fitted: true, hp: 10, max: 15 }, 30).hp, 25);
  assert.equal(fitGlass(g, 0).fitted, false);
});

test("condition, repairs, typed changes, suit criticals", () => {
  assert.deepEqual([50, 49, 25, 24, 0].map((v) => wear(v, 50)), ["ok", "minor", "minor", "major", "destroyed"]);
  assert.deepEqual(repairJob("major"), { dv: 13, time: "day", cost: 100 });
  assert.equal(repairJob("minor", "suit").cost, null);
  assert.equal(repairJob("ok"), null);
  assert.equal(typed("-12", 50), 38);
  assert.equal(typed("+5", 48, { max: 50 }), 50);
  assert.equal(typed("", 50), null);
  assert.equal(typed("abc", 50), null);
  assert.equal(typed("7", 50), 7);
  assert.equal(criticalToPilot(false), 5);
  assert.equal(criticalToPilot(true), 0);
  assert.equal(isFullBody({ flags: {}, items: [{ type: "cyberware", name: "FBC Gemini", system: { isInstalled: true } }] }), true);
  assert.equal(isFullBody({ flags: {}, items: [{ type: "cyberware", name: "Cyberarm", system: { isInstalled: true } }] }), false);
});

/* Links */
test("the two MOVE links go opposite ways", () => {
  const crew = S("a", "driver", { links: { move: "crewFromVehicle" }, crew: ["x"] });
  assert.deepEqual(crewChanges(crew, { vehicleMove: 20 }).map((c) => [c.key, c.value]), [["system.stats.move.value", "20"]]);
  assert.deepEqual(vehicleChanges([crew], () => ({ move: 6 })), []);
  const back = S("a", "driver", { links: { move: "vehicleFromCrew", ref: true }, crew: ["x"] });
  assert.deepEqual(crewChanges(back, { vehicleMove: 20 }), []);
  assert.deepEqual(vehicleChanges([back], () => ({ move: 6, ref: 8 })).map((c) => c.value), ["6", "8"]);
});

test("a BODY change never touches Death Saves or the HP maximum", () => {
  const seat = S("suit", "suit", { stats: [{ stat: "body", how: "set", value: 14 }] });
  const c = Object.fromEntries(crewChanges(seat, { base: { body: 6, will: 5 } }).map((x) => [x.key, Number(x.value)]));
  assert.equal(c["bonuses.deathSavePenalty"], 8);
  assert.equal(c["bonuses.maxHp"], 5 * Math.ceil(11 / 2) - 5 * Math.ceil(19 / 2));
  assert.equal(statAfter([{ stat: "ref", how: "atLeast", value: 8 }, { stat: "ref", how: "add", value: 1 }], "ref", 5), 8);
});

/* Items */
const item = (id, type, system = {}, ours = {}) => ({ id, name: id, type, system, flags: { "cpr-neon-vehicles": ours } });
test("items are sorted into guns, upgrades, plating, cargo", () => {
  const list = [
    item("gun", "weapon", {}, { seat: "a" }), item("lost", "weapon", {}, { seat: "gone" }), item("plate", "armor", { equipped: "equipped" }), item("chassis", "itemUpgrade", {}, { fitted: true }),
    item("arm", "cyberware", { isWeapon: true }, { fitted: true }), item("scope", "itemUpgrade", { isInstalled: true }), item("skill", "skill"), item("ammo", "ammo", { isInstalled: true, amount: 5 }), item("food", "gear")
  ];
  const s = sortItems(list, [{ id: "a" }]);
  const ids = (k) => s[k].map((i) => i.id);
  assert.deepEqual(ids("guns"), ["gun", "arm"]);
  assert.deepEqual(ids("upgrades"), ["chassis", "arm"]);
  assert.deepEqual(ids("cargo"), ["lost", "ammo", "food"]);
  assert.deepEqual(ids("plating"), ["plate"]);
  assert.deepEqual(groupCargo(s.cargo, "FOO").map((g) => g.type), ["gear"]);
});

test("firing is refused for a reason, before any dialog", () => {
  const seat = S("a", "gunner");
  const gun = { seat: "a", builtIn: false };
  const it = { system: { isRanged: true, magazine: { value: 3 }, weaponType: "smg" } };
  const why = (o) => fireRefusal({ seat, gun, item: it, ...o });
  assert.equal(why({}), null);
  assert.equal(why({ seat: null }), "notAboard");
  assert.equal(why({ gun: null }), "notMounted");
  assert.equal(why({ gun: { seat: "b" } }), "wrongSeat");
  assert.equal(why({ seat: S("a", "passenger") }), "seatDoesNotFire");
  assert.equal(why({ mode: "autofire" }), "noAmmo");
  assert.equal(why({ hasSkill: false }), "noSkill");
  assert.equal(why({ mode: "damage", hasSkill: false }), null);
  assert.equal(why({ destroyed: true }), null);
  assert.equal(why({ destroyed: true, suit: true }), "destroyed");
  assert.deepEqual(modesOf(it), ["attack", "aimed", "autofire"]);
  assert.equal(hasRounds({ system: { isRanged: false } }, "attack"), true);
});

test("templates: names stay distinct; export and import round-trip without people", () => {
  let s = repairStore(null);
  s = addTemplates(s, [{ name: "Turret", kind: "gunner", crew: ["Actor.x"], id: "zz" }]);
  assert.equal(s.list[0].seat.name, "Turret (2)");
  assert.equal("crew" in s.list[0].seat, false);
  s = renameTemplate(s, s.list[0].id, "Ball");
  assert.deepEqual(importTemplates(exportTemplates(s)).map((x) => x.name), ["Ball"]);
  assert.equal(importTemplates("{}"), null);
  assert.equal(importTemplates("nope"), null);
  s.hidden = [BUILT_IN[0].id];
  assert.equal(offered(s).length, BUILT_IN.length);
});

/* Requests */
test("requests: shape first", () => {
  assert.equal(checkShape("seat", { person: "Actor.a", vehicle: "Actor.b", userId: "gm" }).ok, true);
  assert.equal("userId" in checkShape("seat", { person: "Actor.a", vehicle: "Actor.b", userId: "gm" }).args, false);
  for (const [op, args] of [["constructor", {}], ["seat", null], ["seat", { person: "Item.a", vehicle: "Actor.b" }], ["seat", { person: "Actor.a", vehicle: "Actor.b", seat: "a.b" }], ["glass", { vehicle: "Actor.b", seat: "a", amount: "9" }], ["setSeats", { vehicle: "Actor.b", seats: {} }]]) {
    assert.equal(checkShape(op, args).reason, "badRequest", op);
  }
});

test("requests: who may do what", () => {
  const who = { isGM: false, ownsPerson: true, ownsVehicle: false, onLoan: false, sameVehicle: false, locked: false, assignment: "ask", always: false, inReach: true };
  const go = (op, patch = {}, args = {}) => {
    const r = authorize(op, args, { ...who, ...patch });
    return r.ok ? (r.ask ? "ask" : "ok") : r.reason;
  };
  assert.equal(go("seat"), "ask");
  assert.equal(go("seat", { assignment: "free" }), "ok");
  assert.equal(go("seat", { always: true }), "ok");
  assert.equal(go("seat", { assignment: "gm" }), "notAllowed");
  assert.equal(go("seat", { assignment: "gm", sameVehicle: true }), "ok");
  assert.equal(go("seat", { ownsPerson: false }), "notYours");
  assert.equal(go("seat", { locked: true }), "locked");
  assert.equal(go("seat", { inReach: false }), "tooFar");
  assert.equal(go("seat", { assignment: "free" }, { overfill: true }), "notAllowed");
  assert.equal(go("leave"), "ok");
  assert.equal(go("leave", { ownsPerson: false }), "notYours");
  assert.equal(go("updateSeat", { ownsVehicle: true, onLoan: true }), "notAllowed");
  assert.equal(go("updateSeat", { ownsVehicle: true }), "ok");
  assert.equal(go("record", { ownsVehicle: true }, { patch: { crewLocked: false } }), "notAllowed");
  for (const op of ["clear", "adopt", "release", "repair", "sync", "convert", "undo", "revoke"]) assert.equal(go(op, { ownsVehicle: true }), "notAllowed", op);
  assert.equal(go("convert", { isGM: true }), "ok");
});

test("the gap between tokens is edge to edge", () => {
  const grid = { size: 100, distance: 2 };
  assert.equal(gapBetween({ x: 0, y: 0, width: 1, height: 1 }, { x: 100, y: 0, width: 2, height: 1 }, grid), 0);
  assert.equal(gapBetween({ x: 0, y: 0, width: 1, height: 1 }, { x: 400, y: 0, width: 2, height: 1 }, grid), 6);
});

test("what changed, whoever changed it", () => {
  const snap = (seats, extra = {}) => ({ seats, guns: {}, fitted: {}, sdp: { value: 50, max: 50 }, ...extra });
  const a = van();
  assert.deepEqual(diffVehicle(snap(a), snap(structuredClone(a))), []);
  const b = place(a, "x", "wheel").seats;
  const crew = diffVehicle(snap(a), snap(b));
  assert.deepEqual(crew.map((h) => h.hook), ["crewChanged"]);
  assert.deepEqual(crew[0].data, { joined: [{ uuid: "x", seat: "wheel" }], left: [], moved: [], driver: { before: null, after: "x" } });
  const hooks = diffVehicle(snap(a), snap(a.slice(0, 1), { guns: { g: "wheel" }, fitted: { u: true }, sdp: { value: 20, max: 50 } }));
  assert.deepEqual(hooks.map((h) => h.hook), ["seatsChanged", "gunsChanged", "fittedChanged", "damaged"]);
  assert.equal(hooks[3].data.level, "major");
});

test("Skills are found by English name, key or translation", () => {
  const items = [{ type: "skill", name: "Electronics/Security Tech" }, { type: "skill", name: "Fahren" }];
  assert.equal(skillKey("Electronics/Security Tech"), "electronicsAndSecurityTech");
  assert.equal(findSkill(items, "electronicsAndSecurityTech"), items[0]);
  assert.equal(findSkill(items, "Drive Land Vehicle", (k) => (k === "driveLandVehicle" ? "Fahren" : null)), items[1]);
  assert.equal(findSkill(items, "Brawling"), null);
});
