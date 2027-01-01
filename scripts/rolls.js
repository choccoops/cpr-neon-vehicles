import { MODULE_ID, SYSTEM_ID } from "./constants.js";
import { Bridge } from "./bridge.js";
import { attackSkill, fireRefusal, MODES } from "./rules/aboard.js";
import { findSkill, skillKey } from "./rules/skills.js";
import { ok } from "./rules/reasons.js";
import { seatOf } from "./rules/seats.js";
import { actorOf, esc, fail, L } from "./util.js";
import { concealed, findSeat, guns, isBroken, modeKey, read, sdpOf } from "./store.js";

const PLAIN_CLICK = { type: "click", ctrlKey: false, metaKey: false };

/** What the next card posted by this client should say about who made it. */
let posting = null;

const translate = (key) => {
  const path = `CPR.global.itemType.skill.${key}`;
  return game.i18n.has(path) ? game.i18n.localize(path) : null;
};
export const skillName = (name) => translate(skillKey(name)) ?? name;

/** Skill rolls and firing, for the person in the seat, through Cyberpunk RED's own rolls. */
export const Rolls = {
  init() {
    Hooks.on("preCreateChatMessage", (message) => {
      // Only the roll card itself, not a message someone posts in between.
      if (!posting || !message.rolls?.length) return;
      const { speaker, line, flag } = posting;
      posting = null;
      message.updateSource({ speaker, content: `${message.content}<p class="nveh-line">${esc(line)}</p>`, [`flags.${MODULE_ID}.card`]: flag });
    });
  },

  skill: (person, name) => findSkill(person.items, name, translate),

  /** STAT + Skill, as the button shows it; null when they don't have the Skill. */
  baseOf(person, name) {
    const item = this.skill(person, name);
    if (!item) return null;
    const bonus = Number(person.bonuses?.[skillKey(item.name)]) || 0;
    return (Number(person.system?.stats?.[item.system.stat]?.value) || 0) + (Number(item.system.level) || 0) + bonus;
  },

  /**
   * Dialog, the item's own confirmation (ammo, and what our other modules hook there), dice, LUCK, card.
   * @returns {Promise<{ roll, message }|null>} null when the dialog was closed: nothing is spent
   */
  async run(roll, { person, item, event, entityData, vehicle, seat }) {
    if (!(await roll.handleRollDialog(event ?? PLAIN_CLICK, person, item))) return null;
    const made = (await item.confirmRoll(roll)) ?? roll;
    await made.roll();
    const spent = Math.trunc(Number(made.luck)) || 0;
    if (spent > 0) {
      const have = Number(person.system.stats.luck.value) || 0;
      await person.update({ "system.stats.luck.value": Math.max(0, have - spent) });
    }
    made.entityData = entityData;
    // Hidden occupants stay hidden: their card is the vehicle and seat's. Otherwise it's the person's, vehicle named.
    const hide = vehicle && concealed(vehicle);
    const speaker = hide ? { alias: vehicle.name } : ChatMessage.getSpeaker({ actor: person });
    if (vehicle && !hide) speaker.alias = `${speaker.alias ?? person.name} (${vehicle.name})`;
    if (vehicle) posting = { speaker, line: L("Card.Line", { vehicle: vehicle.name, seat: seat?.name ?? "" }), flag: { vehicle: vehicle.uuid, seat: seat?.id ?? null, item: item.id } };
    try {
      const message = await Bridge.post(made, vehicle ?? person);
      return { roll: made, message };
    } finally {
      posting = null;
    }
  },

  async rollSkill(person, skill, { vehicle = null, event = null } = {}) {
    const who = actorOf(person);
    if (!who) return fail("badRequest");
    if (!who.isOwner) return fail("notYours");
    const at = findSeat(who.uuid, vehicle ? actorOf(vehicle) : null);
    if (vehicle && !at) return fail("notAboard");
    const item = this.skill(who, skill);
    if (!item) return fail("noSkill", { person: who.name, skill: skillName(skill) });
    const out = await this.run(item.createRoll("skill", who), {
      person: who, item, event, vehicle: at?.vehicle ?? null, seat: at?.seat,
      entityData: { actor: who.id, token: who.isToken ? who.token.id : null, tokens: [], item: item.id }
    });
    return out ? ok(out) : fail("cancelled");
  },

  /** Why this person can't fire this gun now, or null. */
  refusal(person, weapon, vehicle, mode) {
    const r = read(vehicle);
    const seat = r ? seatOf(r.vehicle.seats, person.uuid) : null;
    const skill = attackSkill(weapon, mode);
    const reason = fireRefusal({
      seat, gun: guns(vehicle).find((g) => g.id === weapon.id), item: weapon, mode,
      suit: r?.vehicle.kind === "suit", destroyed: sdpOf(vehicle).value <= 0, broken: isBroken(weapon),
      // Cyberpunk RED looks the Skill up by exactly this name, and throws when it isn't there.
      hasSkill: !!skill && person.items.some((i) => i.type === "skill" && i.name === skill)
    });
    return reason ? fail(reason, { person: person.name, skill: skill ? skillName(skill) : "?", weapon: weapon.name }) : null;
  },

  tokenOf(vehicle) {
    if (vehicle.isToken) return vehicle.token;
    return vehicle.getActiveTokens?.(true, true)?.[0] ?? null;
  },

  async fire(person, weapon, { vehicle = null, mode = "attack", event = null } = {}) {
    const who = actorOf(person);
    const at = who ? findSeat(who.uuid, vehicle ? actorOf(vehicle) : null) : null;
    if (!who || !MODES.includes(mode)) return fail("badRequest");
    if (!who.isOwner) return fail("notYours");
    if (!at) return fail("notAboard");
    if (!at.vehicle.isOwner) return fail("notAllowed");
    const item = at.vehicle.items.get(typeof weapon === "string" ? weapon : weapon?.id);
    if (!item) return fail("notMounted");
    const refused = this.refusal(who, item, at.vehicle, mode);
    if (refused) return refused;
    let roll;
    if (mode === "damage") {
      const kind = at.vehicle.flags?.[SYSTEM_ID]?.[modeKey(item.id)] ?? "attack";
      roll = item.createRoll("damage", who, { damageType: kind });
      if (kind === "aimed") roll.location = at.vehicle.flags?.[SYSTEM_ID]?.aimedLocation || roll.location;
    } else roll = item.createRoll(mode, who);
    const token = this.tokenOf(at.vehicle);
    const out = await this.run(roll, {
      person: who, item, event, vehicle: at.vehicle, seat: at.seat,
      entityData: { actor: at.vehicle.id, token: token?.id ?? null, tokens: [...(game.user.targets ?? [])], item: item.id }
    });
    if (!out) return fail("cancelled");
    if (mode === "aimed" && out.roll.location) await at.vehicle.update({ [`flags.${SYSTEM_ID}.aimedLocation`]: out.roll.location });
    if (mode !== "damage") Hooks.callAll(`${MODULE_ID}.fired`, at.vehicle, { person: who.uuid, seat: at.seat.id, weapon: item.id, mode, total: Number(out.roll.resultTotal) || 0 });
    return ok(out);
  },

  /** Reload, or choose other ammo, by Cyberpunk RED's own functions: from the vehicle's cargo. */
  async reload(person, weapon, { vehicle = null, change = false } = {}) {
    const who = actorOf(person);
    const at = who ? findSeat(who.uuid, vehicle ? actorOf(vehicle) : null) : null;
    if (!who) return fail("badRequest");
    if (!who.isOwner) return fail("notYours");
    if (!at) return fail("notAboard");
    if (!at.vehicle.isOwner) return fail("notAllowed");
    const item = at.vehicle.items.get(typeof weapon === "string" ? weapon : weapon?.id);
    const gun = item && guns(at.vehicle).find((g) => g.id === item.id);
    if (!gun) return fail("notMounted");
    if (gun.seat && gun.seat !== at.seat.id) return fail("wrongSeat");
    if (item.system.isRanged !== true) return ok({ loaded: 0 });
    await (change ? item.load() : item.reload());
    return ok({ loaded: Number(item.system.magazine?.value) || 0 });
  },

  /** Where Cyberpunk RED keeps a weapon's fire mode, and the token's range table by its own rule. */
  async setMode(vehicle, item, mode) {
    const was = vehicle.flags?.[SYSTEM_ID]?.[modeKey(item.id)] ?? "attack";
    if (was === mode) return;
    const token = this.tokenOf(vehicle);
    const table = item.system.dvTable || token?.flags?.[SYSTEM_ID]?.cprDvTable?.name;
    if (token && typeof table === "string" && table && (mode === "autofire" || was === "autofire")) {
      const plain = table.replace(" (Autofire)", "");
      const tables = (await this.dvTables()) ?? [];
      const auto = tables.find((t) => t.name.includes(plain) && t.name.includes("Autofire"));
      const next = mode === "autofire" ? auto : auto && tables.find((t) => t.name === plain);
      // The ruler reads the whole table from the token, so Cyberpunk RED's own function writes it.
      if (next) await Bridge.utils.SetDvTable({ document: token }, next.name);
    }
    await vehicle.update({ [`flags.${SYSTEM_ID}.${mode === "attack" ? `-=${modeKey(item.id)}` : modeKey(item.id)}`]: mode === "attack" ? null : mode });
  },

  dvTables() {
    return Bridge.utils?.GetDvTables?.().catch(() => null) ?? null;
  }
};
