import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { oldTemplates, OLD_ID, parseStatMods, readOld } from "../scripts/rules/legacy.js";

const dir = new URL("../../neonredlanding/packs/_source/rides-2070/", import.meta.url);
const skip = existsSync(dir) ? false : "Neon Hub's source isn't beside this module";

test("all 197 of Neon Hub's rides convert without a warning, and leave the data alone", { skip }, () => {
  const rides = readdirSync(dir).filter((f) => /^mook_.*\.json$/.test(f)).map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"))).filter((r) => Array.isArray(r.flags?.[OLD_ID]?.positions));
  assert.equal(rides.length, 197);
  for (const r of rides) {
    const before = JSON.stringify(r);
    const { vehicle, items, warnings } = readOld(r);
    assert.deepEqual(warnings, [], r.name);
    assert.equal(JSON.stringify(r), before);
    const old = r.flags[OLD_ID].positions;
    assert.equal(vehicle.seats.length, old.length, r.name);
    assert.deepEqual(new Set(vehicle.seats.map((s) => s.id)), new Set(old.map((p) => p.id)), r.name);
    assert.ok(vehicle.seats.some((s) => s.drives), r.name);
    assert.equal(vehicle.seats.reduce((n, s) => n + s.places, 0), old.reduce((n, p) => n + Math.max(1, Number(p.maxOccupants) || 1), 0), r.name);
    assert.equal(items.filter((i) => i.seat).length, r.items.filter((i) => i.type === "weapon" && i.flags?.[OLD_ID]?.mountedPosition).length, r.name);
  }
});

const legacy = (positions, extra = {}) => ({ flags: { [OLD_ID]: { positions } }, items: [], ...extra });
test("both MOVE links, seat order, glass and stat text", () => {
  const { vehicle, warnings } = readOld(legacy([
    { id: "b", name: "Back Seat", order: 2, maxOccupants: 2, matchOccupantMove: true, occupants: ["Actor.a", "Actor.a", "Actor.gone"] },
    { id: "a", name: "Driver's Seat", order: 1, maxOccupants: 1, matchVehicleMove: true, bulletproofGlass: true, glassHpMax: 15, glassHp: 4, statMods: "REF:-2, DEX:=3, junk" },
    { id: "c", name: "Side", order: 3, matchVehicleMove: true, matchOccupantMove: true }
  ]), { resolves: (u) => u !== "Actor.gone" });
  assert.deepEqual(vehicle.seats.map((s) => [s.id, s.links.move]), [["a", "crewFromVehicle"], ["b", "vehicleFromCrew"], ["c", "crewFromVehicle"]]);
  assert.deepEqual(vehicle.seats[0].glass, { fitted: true, hp: 4, max: 15 });
  assert.deepEqual(vehicle.seats[0].stats, [{ stat: "ref", how: "add", value: -2 }, { stat: "dex", how: "set", value: 3 }]);
  assert.deepEqual(vehicle.seats[1].crew, ["Actor.a"]);
  assert.deepEqual(warnings.map((w) => w.code).sort(), ["bothLinks", "gone", "statText", "twice"]);
});

test("nothing old, nothing read; stat text and templates", () => {
  assert.equal(readOld({ flags: {} }), null);
  assert.deepEqual(parseStatMods("REF:+1,,X:2"), { rows: [{ stat: "ref", how: "add", value: 1 }], bad: ["X:2"] });
  const t = oldTemplates([{ name: "Turret", canControlWeapons: true }, { name: "Seat", builtIn: true }]);
  assert.equal(t.length, 1);
  assert.equal(t[0].fires, true);
});
