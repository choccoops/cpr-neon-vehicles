import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { gunData, install, missing, settleDown } from "./helpers/foundry.mjs";

/** What happens when the one at the keyboard is a player. The stand-in refuses writes as Foundry does. */
let w = install();
const { api } = await import("../scripts/api.js");
const { mayDrive } = await import("../scripts/access.js");
const { Ops } = await import("../scripts/ops.js");
const { Socket } = await import("../scripts/socket.js");
const { Watch } = await import("../scripts/watch.js");
const ID = "cpr-neon-vehicles";

beforeEach(() => {
  w = install();
  Socket.pending.clear();
  Socket.init((op, args, user, o) => Ops.handle(op, args, user, o));
  Watch.last.clear();
  Watch.trusted.clear();
});
async function from(player, op, args) {
  w.as("gm");
  await w.onSocket({ t: "req", id: "x1", op, args }, player);
  return w.sent.at(-1).result;
}
const glass = { fitted: true, hp: 5, max: 15 };
const seat = (id, kind, extra = {}) => ({ id, name: id, kind, ...extra });
/** Put a token on the one scene, where every player is looking. */
function token(actor, hidden) {
  const scene = game.scenes.get("s") ?? { id: "s", grid: { size: 100, distance: 2 }, tokens: [] };
  game.scenes.set("s", scene);
  for (const u of game.users) u.viewedScene = "s";
  const t = { id: `t${actor.id}`, actorLink: true, actorId: actor.id, x: 0, y: 0, width: 1, height: 1, hidden };
  scene.tokens.push(t);
  return t;
}

test("the GM leaves before answering: the player hears at once", async () => {
  w.as("p1");
  const asked = api.seat(w.person("Ann", "p1"), w.vehicle(), "side");
  Hooks.callAll("userConnected", w.users.get("p2"), false);
  assert.equal(Socket.pending.size, 1);
  Hooks.callAll("userConnected", w.users.get("gm"), false);
  const r = await asked;
  assert.equal(r.reason, "gmLeft");
  assert.match(r.message, /GM left/);
  assert.equal(Socket.pending.size, 0);
});

test("while the GM is asked the player is told, and asking twice isn't a refusal", async () => {
  w.as("p1");
  const asked = api.seat(w.person("Ann", "p1"), w.vehicle(), "side");
  const { id } = w.sent.at(-1);
  await w.onSocket({ t: "wait", id }, "gm");
  assert.deepEqual(w.told, ["The GM has been asked. Wait for the answer."]);
  await w.onSocket({ t: "res", id, result: { ok: true } }, "gm");
  assert.equal((await asked).ok, true);

  w.stored.seatAssignment = "ask";
  const v = w.vehicle();
  const args = { person: w.person("Bo", "p2").uuid, vehicle: v.uuid, seat: "side" };
  let answer;
  foundry.applications.api.DialogV2.wait = () => new Promise((resolve) => (answer = resolve));
  w.as("gm");
  const first = Ops.handle("seat", args, w.users.get("p2"));
  await settleDown();
  assert.equal((await Ops.handle("seat", args, w.users.get("p2"))).reason, "asking");
  answer("allow");
  assert.equal((await first).ok, true);
});

test("crew on loan break glass but don't mend it; the owner does both", async () => {
  const v = w.vehicle({ ownership: { default: 0, p2: 3 }, seats: [seat("wheel", "driver", { glass })] });
  await api.seat(w.person("Ann", "p1"), v, "wheel");
  assert.equal((await from("p1", "glass", { vehicle: v.uuid, seat: "wheel", amount: 2 })).after, 3);
  for (const amount of [-5, "-all"]) assert.equal((await from("p1", "glass", { vehicle: v.uuid, seat: "wheel", amount })).reason, "notAllowed");
  assert.equal((await from("p2", "glass", { vehicle: v.uuid, seat: "wheel", amount: "-all" })).after, 15);
});

test("an owner can't put others out by deleting their seat, nor get past the crew lock", async () => {
  const v = w.vehicle({ ownership: { default: 0, p1: 3 } });
  const [ann, bo] = [w.person("Ann", "p1"), w.person("Bo", "p2")];
  await api.seat(ann, v, "wheel");
  await api.seat(bo, v, "side");
  const without = (id) => ({ vehicle: v.uuid, seats: api.seats(v).filter((s) => s.id !== id) });
  assert.equal((await from("p1", "setSeats", without("side"))).reason, "occupied");
  await api.setRecord(v, { crewLocked: true });
  assert.equal((await from("p1", "setSeats", without("wheel"))).reason, "locked");
  assert.equal((await from("p1", "setSeats", without("gun"))).ok, true);
  await api.setRecord(v, { crewLocked: false });
  assert.deepEqual((await from("p1", "setSeats", without("wheel"))).evicted, [ann.uuid]);
  w.as("gm");
  assert.deepEqual((await api.setSeats(v, [])).evicted, [bo.uuid]);
});

test("a vehicle hidden from a player isn't boarded, unless they know it", async () => {
  const v = w.vehicle();
  const args = { person: w.person("Ann", "p1").uuid, vehicle: v.uuid, seat: "side" };
  const t = token(v, true);
  assert.equal((await from("p1", "seat", args)).reason, "tooFar");
  assert.equal(api.can("p1", "seat", v, { person: args.person }).reason, "tooFar");
  t.hidden = false;
  assert.equal((await from("p1", "seat", args)).ok, true);
  await from("p1", "leave", { person: args.person });
  t.hidden = true;
  await v.update({ "ownership.p1": 1 });
  assert.equal((await from("p1", "seat", args)).ok, true);
});

test("the crew line: hidden NPCs and vehicles only to the GM, and NPCs by their token's name", async () => {
  w.stored.crewChat = "all";
  const v = w.vehicle();
  const npc = w.person("Agent Smith", null, { prototypeToken: { actorLink: true, name: "Man in a suit" } });
  const t = token(npc, true);
  await api.seat(npc, v, "side");
  assert.deepEqual(w.said.at(-1).whisper, ["gm"]);
  t.hidden = false;
  await api.leave(npc);
  assert.equal(w.said.at(-1).whisper, undefined);
  assert.match(w.said.at(-1).content, /Man in a suit/);
  assert.doesNotMatch(w.said.at(-1).content, /Smith/);
  // A player's own token is often hidden while they ride.
  const ann = w.person("Ann", "p1");
  token(ann, true);
  await api.seat(ann, v, "side");
  assert.equal(w.said.at(-1).whisper, undefined);
});

test("a gunner on loan doesn't drive; the one at the wheel, the owner and the GM do", async () => {
  const v = w.vehicle({ seats: [seat("wheel", "driver"), seat("co", "copilot"), seat("gun", "gunner")] });
  const [ann, bo] = [w.person("Ann", "p1"), w.person("Bo", "p2")];
  const may = (id) => mayDrive(w.users.get(id), v);
  await api.seat(ann, v, "gun");
  assert.deepEqual([may("p1"), may("gm")], [false, true]);
  // A co-pilot takes over when nobody is at the wheel.
  await api.seat(ann, v, "co");
  assert.equal(may("p1"), true);
  await api.seat(bo, v, "wheel");
  assert.deepEqual([may("p1"), may("p2")], [false, true]);
});

test("a player taking our effect off their own character gets it back", async () => {
  Watch.start();
  await settleDown();
  const v = w.vehicle({ seats: [seat("wheel", "driver", { stats: [{ stat: "ref", how: "add", value: -2 }] })] });
  const ann = w.person("Ann", "p1");
  await api.seat(ann, v, "wheel");
  assert.equal(ann.system.stats.ref.value, 6);
  // The GM's client sees a deletion made by p1.
  const [e] = ann.effects;
  ann.effects.delete(e.id);
  ann.refresh();
  Hooks.callAll("deleteActiveEffect", e, {}, "p1");
  await settleDown();
  assert.equal(ann.system.stats.ref.value, 6);
});

test("a gunner fires, reloads and sets nothing up, on their own client with what they were lent", async () => {
  const v = w.vehicle({ items: [gunData({ _id: "mg", flags: { [ID]: { seat: "gun" } } })] });
  const ann = w.person("Ann", "p1");
  await api.seat(ann, v, "gun");
  const mg = v.items.get("mg");
  mg.reload = () => mg.update({ "system.magazine.value": 25 });
  w.as("p1");
  assert.deepEqual(await api.reload(ann, "mg"), { ok: true, loaded: 25 });
  assert.equal((await api.mount(v, "mg", "wheel")).reason, "notAllowed");
  assert.equal((await api.setFitted(v, "mg", true)).reason, "notAllowed");
  w.as("gm");
  await api.seat(ann, v, "side");
  w.as("p1");
  assert.equal((await api.reload(ann, "mg")).reason, "notAllowed");
  assert.equal((await api.fire(ann, "mg")).reason, "notAllowed");
});

test("every string asked for exists", () => assert.deepEqual([...missing], []));
