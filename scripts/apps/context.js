import { HOME_ID } from "../constants.js";
import { onLoan, trueOwner, hubManaged } from "../access.js";
import { Settings } from "../settings.js";
import { Rolls, skillName } from "../rolls.js";
import { KINDS, KIND_ICONS, SEAT_ICONS, controlSkill, hasWeakPoints, techSkill } from "../rules/kinds.js";
import { countItems, coversWeakPoints, driverFiresMounts, groupCargo, modesOf, sortItems, SUIT_LIMITS } from "../rules/aboard.js";
import { glassSize, repairJob, wear } from "../rules/protection.js";
import { driverOf, everyone, seatOf } from "../rules/seats.js";
import { actorOf, L, moduleActive, signed } from "../util.js";
import { cargoWeight, crewLockedFor, headSpOf, isManaged, knowsCrew, concealed, oldModuleOn, read, sdpOf, seatViews, spOf, isBroken, fittedOn, guns } from "../store.js";

/** Everything the sheet's templates draw, for one user. Reads only. */
const pct = (v, max) => (max > 0 ? Math.max(0, Math.min(100, Math.round((v / max) * 100))) : 0);
const typeLabel = (type) => {
  const key = `TYPES.Item.${type}`;
  return game.i18n.has?.(key) ? game.i18n.localize(key) : type;
};

/** The user's own people aboard (the GM: everyone), and who they act as. */
export function acting(actor, r, user, chosen = null) {
  const aboard = everyone(r.vehicle.seats).map((p) => ({ ...p, actor: actorOf(p.uuid) })).filter((p) => p.actor);
  const mine = aboard.filter((p) => user.isGM || p.actor.testUserPermission(user, "OWNER"));
  const current = mine.find((p) => p.uuid === chosen) ?? (mine.length === 1 || !user.isGM ? mine[0] : null) ?? null;
  return { mine, current };
}

/** Who acts from a seat: the person chosen when they're in it, else the user's first person there. */
export const actorFor = (who, seatId) => (who.current?.seat === seatId ? who.current : who.mine.find((p) => p.seat === seatId)) ?? null;

function gunRow(actor, g, person, seatFires, destroyed, setup, seats) {
  const { item } = g;
  const why = !person ? L("Why.NoOne") : !seatFires ? L("Reason.seatDoesNotFire") : destroyed ? L("Reason.destroyed") : isBroken(item) ? L("Why.Broken") : !actor.isOwner ? L("Why.NotOwner") : null;
  const ammo = item.system.loadedAmmo?.name ?? item.getInstalledItems?.("ammo")?.[0]?.name ?? null;
  return {
    id: g.id, name: item.name, img: item.img, damage: item.system.damage, rof: item.system.rof, seat: g.seat, builtIn: g.builtIn,
    ranged: g.rounds !== null, rounds: g.rounds, magazine: g.magazine, empty: g.rounds === 0, ammo,
    modes: modesOf(item).map((m) => ({ id: m, label: L(`Mode.${m}`), on: g.mode === m })), mode: g.mode,
    person: person?.uuid ?? null, off: !!why, why, setup,
    seats: seats.filter((s) => s.fires).map((s) => ({ id: s.id, name: s.name, selected: s.id === g.seat }))
  };
}

function platingRow(item) {
  const loc = item.system.isBodyLocation === false && item.system.isHeadLocation ? item.system.headLocation : item.system.bodyLocation;
  const sp = Number(loc?.sp) || 0;
  const ablation = Number(loc?.ablation) || 0;
  return { id: item.id, name: item.name, img: item.img, sp, now: Math.max(0, sp - ablation), ablation, fitted: item.system.equipped === "equipped", head: item.system.isHeadLocation === true };
}

export function buildContext(actor, { user = game.user, chosen = null, search = "" } = {}) {
  const r = read(actor);
  const base = { actor, uuid: actor.uuid, name: actor.name, img: actor.img, isGM: user.isGM, legacy: r?.legacy ?? false, info: actor.system?.information ?? {} };
  if (!r) return { ...base, blank: true, canAdopt: user.isGM };
  const { vehicle } = r;
  const { kind } = vehicle;
  const suit = kind === "suit";
  const managed = isManaged(actor);
  const setup = managed && trueOwner(user, actor);
  const owner = actor.testUserPermission(user, "OWNER");
  const loan = onLoan(user, actor);
  const knows = knowsCrew(user, actor, r);
  const hidden = concealed(actor) && !knows;
  const who = acting(actor, r, user, chosen);
  const seats = seatViews(actor, r);
  const sdp = sdpOf(actor);
  const level = wear(sdp.value, sdp.max);
  const down = suit && level === "destroyed";
  const items = [...actor.items];
  const sorted = sortItems(items, vehicle.seats);
  if (r.legacy) {
    // Old data keeps its marks elsewhere.
    const mounted = new Set(guns(actor).map((g) => g.id));
    sorted.cargo = sorted.cargo.filter((i) => !mounted.has(i.id) && !fittedOn(i, true));
    sorted.upgrades = items.filter((i) => fittedOn(i, true));
  }
  const allGuns = guns(actor);
  const assignment = Settings.get("seatAssignment");
  const locked = crewLockedFor(r, actor);
  const mayTake = managed && (user.isGM || (!locked && (assignment !== "gm" || who.mine.length > 0)));
  const mayLeave = managed && (user.isGM || !locked);
  const driver = driverOf(vehicle.seats);

  const crewCard = (uuid) => {
    const person = actorOf(uuid);
    const sees = knows || (!hidden && !!person?.testUserPermission(user, "LIMITED"));
    const hp = person?.system?.derivedStats?.hp;
    const own = !!person && (user.isGM || person.testUserPermission(user, "OWNER"));
    return {
      uuid: sees ? uuid : "", gone: !person && knows,
      name: !person ? (knows ? L("Crew.Gone") : L("Someone")) : sees ? person.name : L("Someone"),
      img: sees && person ? person.img : "icons/svg/mystery-man.svg",
      hp: person?.testUserPermission(user, "OBSERVER") && hp ? { value: hp.value, max: hp.max, pct: pct(hp.value, hp.max) } : null,
      driver: uuid === driver, acting: uuid === who.current?.uuid, own, open: sees && !!person?.testUserPermission(user, "LIMITED"),
      canLeave: mayLeave && own, canDrag: mayLeave && own
    };
  };

  const seatRows = seats.map((s, i) => {
    const person = actorFor(who, s.id);
    return {
      ...s, icon: SEAT_ICONS[s.kind], first: i === 0, last: i === seats.length - 1,
      people: s.crew.map(crewCard), count: hidden ? null : `${s.crew.length}/${s.places}`, hidden: hidden && s.crew.length > 0,
      emptyPlaces: hidden ? [] : Array.from({ length: Math.min(12, s.free) }),
      canTake: mayTake && (s.free > 0 || user.isGM), setup, mine: !!person,
      skillsRow: s.skills.map((name) => {
        const value = person ? Rolls.baseOf(person.actor, name) : null;
        return { name, label: skillName(name), base: value, off: !person || value === null, why: !person ? L("Why.NoOne") : value === null ? L("Why.NoSkill", { person: person.actor.name, skill: skillName(name) }) : null, person: person?.uuid };
      }),
      gunRows: allGuns.filter((g) => g.seat === s.id || (g.builtIn && s.id === (seats.find((x) => x.fires)?.id))).map((g) => gunRow(actor, g, person?.actor ?? null, s.fires, down, setup, seats)),
      glassText: s.glass.fitted ? `${s.glass.hp}/${s.glass.max}` : null, glassBroken: s.glass.fitted && s.glass.hp <= 0, glassPct: pct(s.glass.hp, s.glass.max),
      canGlass: managed && s.glass.fitted && (user.isGM || owner), canMend: !loan,
      changes: [
        ...s.stats.map((x) => `${x.stat.toUpperCase()} ${x.how === "add" ? signed(x.value) : L(`How.${x.how}Short`, { value: x.value })}`),
        ...(s.links.move !== "none" ? [L(`Link.${s.links.move}`)] : []), ...(s.links.ref ? [L("Link.ref")] : [])
      ]
    };
  });

  const weight = cargoWeight(actor);
  const uses = moduleActive(HOME_ID) && weight;
  const job = repairJob(level, kind);
  const tech = techSkill(kind);
  const mechanic = who.current?.actor ?? null;
  const move = Number(actor.system?.stats?.move?.value) || 0;
  const storedMove = Number(actor._source?.system?.stats?.move?.value ?? move) || 0;
  const covers = coversWeakPoints(sorted.upgrades.map((i) => i.name));
  const slots = (i) => (Number(i.system?.installedItems?.slots) > 0 ? { used: Number(i.system.installedItems.usedSlots) || 0, max: Number(i.system.installedItems.slots) } : null);
  const upgradeRow = (i) => ({ id: i.id, name: i.name, img: i.img, type: typeLabel(i.type), chrome: i.type === "cyberware", on: fittedOn(i, r.legacy), slots: slots(i), text: plainText(i.system?.description?.value ?? i.system?.description) });
  const upgrades = items.filter((i) => i.type === "itemUpgrade" || i.type === "cyberware").filter((i) => i.system?.isInstalled !== true || i.type === "cyberware").map(upgradeRow);
  const chrome = upgrades.filter((u) => u.chrome && u.on).length;
  const loose = groupCargo(sorted.cargo, search);
  const people = who.mine.map((p) => ({ uuid: p.uuid, name: p.actor.name, selected: p.uuid === who.current?.uuid }));

  return {
    ...base, blank: false, managed, setup, owner, loan, crewView: loan, suit, destroyed: level === "destroyed",
    blocked: r.legacy && oldModuleOn(), canConvert: r.legacy && !oldModuleOn() && user.isGM,
    kind, kindLabel: L(`Kind.${kind}`), kindIcon: KIND_ICONS[kind], kinds: KINDS.map((k) => ({ id: k, label: L(`Kind.${k}`), selected: k === kind })),
    speed: vehicle.speed, crewLocked: vehicle.crewLocked, always: Settings.get("alwaysAllow")?.[actor.uuid] === true, asks: assignment === "ask",
    sdp: { ...sdp, pct: pct(sdp.value, sdp.max) }, level, levelLabel: L(suit && level === "major" ? "Level.majorSuit" : `Level.${level}`), pool: L(suit ? "Hp" : "Sdp"),
    sp: spOf(actor), headSp: items.some((i) => i.type === "armor" && i.system?.isHeadLocation && i.system.equipped === "equipped") ? headSpOf(actor) : null,
    move, storedMove, moveChanged: move !== storedMove,
    driver: driver ? crewCard(driver).name : null, crewLabel: L(suit ? "Tab.Pilot" : "Tab.Crew"),
    people, many: people.length > 1 || (user.isGM && people.length > 0), acting: who.current?.actor.name ?? null, aboard: who.mine.length > 0,
    seats: seatRows, canCenter: seats.some((s) => s.movesToken && actorFor(who, s.id)) || user.isGM, anyone: everyone(vehicle.seats).length > 0,
    canSeat: mayTake, isEmptyLayout: !seats.length,
    guns: allGuns.map((g) => {
      const seat = g.builtIn ? seats.find((s) => s.fires) : seats.find((s) => s.id === g.seat);
      return { ...gunRow(actor, g, seat ? actorFor(who, seat.id)?.actor ?? null : null, !!seat?.fires, down, setup, seats), seatName: seat?.name };
    }),
    stowed: guns(actor, { mountedOnly: false }).filter((g) => !g.seat && !g.builtIn).map((g) => gunRow(actor, g, null, false, false, setup, seats)),
    driverFires: driverFiresMounts(items, seats)?.name ?? null,
    gunCount: suit ? { n: allGuns.length, max: SUIT_LIMITS.guns, over: allGuns.length > SUIT_LIMITS.guns } : null,
    chromeCount: suit ? { n: chrome, max: SUIT_LIMITS.chrome, over: chrome > SUIT_LIMITS.chrome } : null,
    plating: items.filter((i) => i.type === "armor").map(platingRow),
    fitted: upgrades.filter((u) => u.on), looseUpgrades: upgrades.filter((u) => !u.on), hub: hubManaged(actor),
    canLoad: managed && actor.isOwner, search,
    cargo: loose.map((g) => ({ label: typeLabel(g.type), items: g.items.map((i) => ({ id: i.id, name: i.name, img: i.img, amount: i.system?.amount ?? null, counted: Number.isFinite(i.system?.amount), stack: Number(i.system?.amount) > 1, use: i.type === "drug" })) })),
    cargoCount: countItems(sorted.cargo), noMatch: !!search && !loose.length,
    weight: uses ? { ...weight, pct: pct(weight.current, weight.max), label: L(`Weight.${["ok", "heavy", "over"].includes(weight.status) ? weight.status : "ok"}`) } : null,
    glass: seats.map((s) => ({ id: s.id, name: s.name, ...s.glass, size: glassSize(s.glass), pct: pct(s.glass.hp, s.glass.max), broken: s.glass.fitted && s.glass.hp <= 0, can: managed && s.glass.fitted && (user.isGM || owner), canMend: !loan, options: ["off", "thin", "thick", "custom"].map((o) => ({ id: o, label: L(`Glass.${o}`), selected: glassSize(s.glass) === o })) })),
    weak: hasWeakPoints(kind), covers, control: controlSkill(kind) ? skillName(controlSkill(kind)) : null,
    repair: { ...(job ?? {}), needed: !!job, time: job ? L(`Repair.Time.${job.time}`) : null, skill: tech ? skillName(tech) : null, skillId: tech, person: mechanic?.name ?? null, off: !mechanic || !tech || Rolls.baseOf(mechanic, tech) === null, base: mechanic && tech ? Rolls.baseOf(mechanic, tech) : null },
    injuries: sorted.injuries.map((i) => ({ id: i.id, name: i.name, img: i.img })),
    effects: [...(actor.effects ?? [])].map((e) => ({ id: e.id, name: e.name, img: e.img, disabled: e.disabled })),
    seatedHere: !!(who.current && seatOf(vehicle.seats, who.current.uuid))
  };
}

const plainText = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
