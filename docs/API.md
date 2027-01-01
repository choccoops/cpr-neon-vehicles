# Neon Vehicles API

```js
const vehicles = game.modules.get("cpr-neon-vehicles")?.api;
```

Present from `init`, complete at `ready`. `api.version` is `1`. Members may be added within a version; changed or removed ones raise it.

`vehicle` and `person` take an Actor, Token, TokenDocument or UUID. `seat` is a seat id. `weapon` and `item` are an Item or its id on the vehicle.

## Reading

Synchronous. Never throws for game reasons, and returns copies.

| Function | Returns |
|---|---|
| `isVehicle(actor)` | Has our record or older data, or is a Neon Hub vehicle or suit |
| `isManaged(actor)` | This module is the one to write to |
| `get(vehicle)` | `VehicleView` or null |
| `kind(vehicle)` | `land`, `sea`, `air`, `bike`, `suit`, `mount`, `other`, or null |
| `isSuit(vehicle)` | boolean |
| `controlSkill(vehicle)`, `techSkill(vehicle)` | Skill name in English, or null |
| `seats(vehicle)` | `SeatView[]` in order |
| `crew(vehicle)` | `CrewView[]` |
| `driver(vehicle)` | Actor or null. An empty wheel is null, even with passengers. |
| `seatOf(person, { vehicle })` | `{ vehicle, seat }` or null |
| `vehicleOf(person)` | Actor or null |
| `isOnLoan(user, vehicle)` | Their access comes from a seat |
| `freeSeats(vehicle, { forPerson })` | `SeatView[]` |
| `guns(vehicle, { seat, mountedOnly = true })` | `GunView[]` |
| `upgrades(vehicle, { mountedOnly = true })` | `Item[]` |
| `condition(vehicle)` | `{ sdp, sp, level, glass, ablated, injuries }`; level is `ok`, `minor`, `major` or `destroyed` |
| `cargo(vehicle)` | `{ items, count, weight }` |
| `can(user, action, vehicle, { person, seat })` | Result. Actions: `seat`, `move`, `leave`, `fire`, `glass`, `edit`. `{ ask: true }` when the GM would be asked. |
| `all()` | Every vehicle, unlinked tokens included |

## Changing

Asynchronous, from any client: what the user can't write goes to the active GM, who checks it. Every call gives a Result:

```js
{ ok: true, ...details }
{ ok: false, reason, message } // message is localised
```

| Function | Details on success |
|---|---|
| `create({ name, kind, sdp, move, speed, seats, img, folder })` | `actor`. GM only. |
| `adopt(actor, { kind, seats })` | `actor`. GM only. |
| `seat(person, vehicle, seat = null, { overfill })` | `seat`, `from`. No seat named: the first free one that doesn't drive. |
| `leave(person, { vehicle })` | `vehicle`, `seat` |
| `clear(vehicle, { seat })` | `left`. GM only. |
| `swap(personA, personB)` | |
| `mount(vehicle, weapon, seat)`, `unmount(vehicle, weapon)` | `weapon`, `seat` |
| `setFitted(vehicle, item, on)` | `item`, `on` |
| `updateSeat(vehicle, seat, patch)` | `seat` |
| `setSeats(vehicle, seats)` | `seats`, `evicted`, `unmounted`. Crew stay by seat id. A player can't take away a seat someone else's character is in, or any occupied one while the crew is locked. |
| `damageGlass(vehicle, seat, amount)`, `repairGlass(vehicle, seat, amount = Infinity)` | `before`, `after`, `max`, `broken`. Repairing: the owner or the GM, not crew on loan. |
| `repair(vehicle, { sdp, plating, glass, injuries })` | What was restored. GM only. Injuries only when asked. |
| `fire(person, weapon, { vehicle, mode, event })` | `roll`, `message`. Modes: `attack`, `aimed`, `autofire`, `suppressive`, `damage`. |
| `rollSkill(person, skill, { vehicle, event })` | `roll`, `message` |
| `reload(person, weapon, { vehicle, change })` | `loaded` |
| `convert(actors = null, { dryRun })`, `undo(actors)` | `report`; `undone`. GM only. |
| `sync(vehicle = null)` | `fixed`. GM only. |
| `setRecord(vehicle, { kind, speed, crewLocked })` | The crew lock is the GM's |
| `release(vehicle)` | Stops being a vehicle. GM only. |

`mount` puts the gun on the driver's seat when the seat named doesn't fire, a weapon mount is fitted, and the driver's is the only seat that fires. `seat` in the Result says where it went. A weapon created on a vehicle with a seat already marked follows the same rule.

## Item marks

An upgrade or cyberware is fitted only when `flags["cpr-neon-vehicles"].fitted` is `true`. **A missing mark means not fitted**, the same as `false`. Loading an item, converting and `setFitted` always write `true` or `false`. Use `upgrades()` rather than reading the flag: it also reads older data.

## Shapes

```
VehicleView { uuid, id, name, kind, speed, legacy, sdp: { value, max }, sp: { value, max }, move,
              capacity, aboard, driver: uuid | null, crewLocked, seats: SeatView[] }
SeatView    { id, name, kind, index, places, free, over, drives, fires, movesToken, skills: string[],
              stats: [{ stat, how: "add" | "set" | "atLeast", value }],
              links: { move: "none" | "crewFromVehicle" | "vehicleFromCrew", ref },
              glass: { fitted, hp, max }, crew: uuid[], guns: itemId[] }
CrewView    { uuid, actor: Actor | null, name, seat, seatName, index, driver }
GunView     { id, item, seat: seatId | null, builtIn, mode, rounds: number | null, magazine: number | null }
```

`sp` is the body armor Cyberpunk RED tracks, or with none tracked the equipped body armor with the highest SP.

Seat kinds: `driver`, `copilot`, `gunner`, `passenger`, `cabin`, `suit`, `rider`, `custom`.

## Hooks

On every client after the change, unless noted. The first argument is the vehicle, except for `ready` and `sheetControls`.

| Hook | Data |
|---|---|
| `cpr-neon-vehicles.ready` | `(api)` |
| `cpr-neon-vehicles.preSeat` | `{ person, seat, from, userId }`. GM's client; return false to refuse. |
| `cpr-neon-vehicles.crewChanged` | `{ joined, left, moved, driver: { before, after } }` |
| `cpr-neon-vehicles.seatsChanged` | `{ added, removed, changed }`: seat ids |
| `cpr-neon-vehicles.gunsChanged` | `{ weapon, before, after }` |
| `cpr-neon-vehicles.fittedChanged` | `{ item, on }` |
| `cpr-neon-vehicles.glassChanged` | `{ seat, before, after, max, broken }` |
| `cpr-neon-vehicles.damaged` | `{ before, after, max, level, was }`, either way |
| `cpr-neon-vehicles.fired` | `{ person, seat, weapon, mode, total }`. The client that rolled. |
| `cpr-neon-vehicles.converted` | none |
| `cpr-neon-vehicles.sheetControls` | `(sheet, actor, controls)`: push `{ id, label, icon, onClick }` for the sheet's menu |

## Reasons

`noGM`, `timeout`, `notAllowed`, `notYours`, `notVehicle`, `notManaged`, `noSeat`, `full`, `locked`, `tooFar`, `sameSeat`, `notAboard`, `wrongSeat`, `seatDoesNotFire`, `notMounted`, `noAmmo`, `noSkill`, `destroyed`, `cancelled`, `vetoed`, `oldModuleActive`, `refused`, `badRequest`, `error`, `gmLeft` (the GM went offline before answering), `asking` (the GM hasn't answered about this person yet), `occupied` (someone else's character is in that seat), and for loading cargo `coreItem` and `installed`.
