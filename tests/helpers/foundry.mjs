/**
 * A stand-in for the parts of Foundry V13 and Cyberpunk RED 0.93.3 this module touches: documents
 * with dotted updates and "-=" keys, embedded items and effects, ownership, hooks, settings.
 * One client at a time: `as(user)` says which.
 */
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export const lang = JSON.parse(readFileSync(new URL("../../lang/en.json", import.meta.url), "utf8"));
const lookup = (path) => path.split(".").reduce((o, k) => o?.[k], lang);
export const missing = new Set();

function expand(flat) {
  const out = {};
  for (const [path, value] of Object.entries(flat)) {
    const keys = path.split(".");
    let o = out;
    for (const k of keys.slice(0, -1)) o = isObj(o[k]) ? o[k] : (o[k] = {});
    o[keys.at(-1)] = isObj(value) && isObj(o[keys.at(-1)]) ? { ...o[keys.at(-1)], ...expand(value) } : isObj(value) ? expand(value) : structuredClone(value);
  }
  return out;
}
function merge(target, changes) {
  for (const [k, v] of Object.entries(changes)) {
    if (k.startsWith("-=")) delete target[k.slice(2)];
    else if (isObj(v) && isObj(target[k])) merge(target[k], v);
    else target[k] = isObj(v) ? merge({}, v) : structuredClone(v);
  }
  return target;
}

class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
  find(fn) {
    return [...this].find(fn);
  }
  filter(fn) {
    return [...this].filter(fn);
  }
  map(fn) {
    return [...this].map(fn);
  }
  some(fn) {
    return [...this].some(fn);
  }
}

/** As Foundry's server does: a user without ownership writes nothing. `apply` goes around it, for setting a scene. */
function allowed(doc, what) {
  if (!doc.isOwner) throw new Error(`User ${game.user.name} lacks permission to ${what} ${doc.documentName} [${doc.id}]`);
}

let n = 0;
const nextId = () => `id${String(++n).padStart(14, "0")}`;
/** Every write made, for "the dry run writes nothing". */
export const writes = [];

class Doc {
  constructor(data, parent = null) {
    this._source = structuredClone(data);
    this._source._id ??= nextId();
    this._source.flags ??= {};
    this.parent = parent;
    this.refresh();
  }
  get id() {
    return this._source._id;
  }
  get _id() {
    return this.id;
  }
  get uuid() {
    return `${this.parent ? `${this.parent.uuid}.` : ""}${this.documentName}.${this.id}`;
  }
  refresh() {
    for (const k of ["name", "type", "img", "flags", "disabled", "changes", "ownership"]) this[k] = structuredClone(this._source[k]);
    if (this._source.system) this.system = structuredClone(this._source.system);
  }
  toObject() {
    return structuredClone(this._source);
  }
  updateSource(changes) {
    merge(this._source, expand(changes));
    this.refresh();
  }
  apply(changes, options = {}) {
    const x = expand(changes);
    writes.push({ uuid: this.uuid, changes });
    if (options.recursive === false) Object.assign(this._source, structuredClone(changes));
    else merge(this._source, x);
    this.refresh();
    this.parent?.refresh?.();
    return x;
  }
  async update(changes, options = {}) {
    await null;
    allowed(this, "update");
    const x = this.apply(changes, options);
    Hooks.callAll(`update${this.documentName}`, this, x, options, game.user.id);
    return this;
  }
}

class Item extends Doc {
  documentName = "Item";
  get isOwner() {
    return this.parent ? this.parent.isOwner : game.user.isGM;
  }
}
class Effect extends Doc {
  documentName = "ActiveEffect";
  get isOwner() {
    return this.parent ? this.parent.isOwner : game.user.isGM;
  }
  get active() {
    return !this.disabled;
  }
}

export class Actor extends Doc {
  documentName = "Actor";
  isToken = false;
  constructor(data) {
    const { items = [], effects = [], ...rest } = data;
    super({ ownership: { default: 0 }, img: "x.svg", ...rest });
    this.items = new Collection();
    this.effects = new Collection();
    for (const i of items) this.add("Item", i);
    for (const e of effects) this.add("ActiveEffect", e);
    this.refresh();
  }
  get prototypeToken() {
    return this._source.prototypeToken ?? { actorLink: true };
  }
  get isOwner() {
    return this.testUserPermission(game.user, "OWNER");
  }
  get hasPlayerOwner() {
    return game.users.some((u) => !u.isGM && this.testUserPermission(u, "OWNER"));
  }
  refresh() {
    super.refresh();
    if (!this.system) return;
    this.bonuses = {};
    const changes = [...(this.effects ?? [])].filter((e) => !e.disabled).flatMap((e) => e.changes ?? []);
    for (const c of changes.sort((a, b) => a.mode - b.mode)) {
      const keys = c.key.split(".");
      const o = keys.slice(0, -1).reduce((x, k) => (x[k] ??= {}), this);
      const k = keys.at(-1);
      const v = Number(c.value);
      o[k] = c.mode === 2 ? (Number(o[k]) || 0) + v : c.mode === 4 ? Math.max(Number(o[k]) || 0, v) : v;
    }
  }
  testUserPermission(user, level) {
    if (user.isGM) return true;
    const own = this.ownership[user.id];
    const have = own === undefined || own < 0 ? this.ownership.default ?? 0 : own;
    return have >= { LIMITED: 1, OBSERVER: 2, OWNER: 3 }[level];
  }
  *allApplicableEffects() {
    yield* this.effects;
  }
  getActiveTokens() {
    return [];
  }
  add(type, data) {
    const doc = type === "Item" ? new Item(data, this) : new Effect(data, this);
    (type === "Item" ? this.items : this.effects).set(doc.id, doc);
    return doc;
  }
  async createEmbeddedDocuments(type, list) {
    await null;
    allowed(this, "create items on");
    const made = list.map((d) => this.add(type, d));
    writes.push({ uuid: this.uuid, create: type });
    this.refresh();
    for (const m of made) Hooks.callAll(`create${type}`, m, {}, game.user.id);
    return made;
  }
  async updateEmbeddedDocuments(type, list) {
    await null;
    const all = type === "Item" ? this.items : this.effects;
    for (const { _id, ...changes } of list) await all.get(_id).update(changes);
  }
  async deleteEmbeddedDocuments(type, ids) {
    await null;
    allowed(this, "delete items from");
    const all = type === "Item" ? this.items : this.effects;
    writes.push({ uuid: this.uuid, remove: ids });
    for (const id of ids) {
      const doc = all.get(id);
      all.delete(id);
      this.refresh();
      Hooks.callAll(`delete${type}`, doc, {}, game.user.id);
    }
  }
  async automaticallyStackItems() {
    return null;
  }
  async updateTrackedArmor(location, id) {
    (this.tracked ??= []).push([location, id]);
  }
}

/**
 * An unlinked token's own actor: the world actor's data with the token's delta over it. As in Foundry,
 * an update of the actor stores only what differs from what it shows; one of the token is stored as given.
 */
class TokenActor extends Actor {
  isToken = true;
  constructor(token) {
    super(token.baseActor.toObject());
    this.token = token;
    this.parent = token;
    this.refresh();
  }
  refresh() {
    if (this.token) this._source = merge(this.token.baseActor.toObject(), this.token.delta._source);
    super.refresh();
  }
  apply(changes) {
    const x = differing(this._source, expand(changes));
    writes.push({ uuid: this.uuid, changes });
    merge(this.token.delta._source, x);
    this.refresh();
    return x;
  }
}
function differing(was, changes) {
  const out = {};
  for (const [k, v] of Object.entries(changes)) {
    if (isObj(v) && isObj(was?.[k])) {
      const inner = differing(was[k], v);
      if (Object.keys(inner).length) out[k] = inner;
    } else if (!isDeepStrictEqual(was?.[k], v)) out[k] = v;
  }
  return out;
}

export function install({ gmOnline = true, oldModule = false } = {}) {
  const hooks = new Map();
  globalThis.Hooks = {
    on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    once: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
    callAll: (name, ...args) => (hooks.get(name) ?? []).forEach((fn) => fn(...args)),
    call: (name, ...args) => (hooks.get(name) ?? []).every((fn) => fn(...args) !== false)
  };
  const users = new Collection();
  for (const [id, role] of [["gm", "GM"], ["p1", "P"], ["p2", "P"]]) {
    users.set(id, { id, name: id.toUpperCase(), isGM: role === "GM", active: true, character: null, get isSelf() {
      return game.user === this;
    } });
  }
  Object.defineProperty(users, "activeGM", { get: () => (world.gmOnline ? users.get("gm") : null) });
  const actors = new Collection();
  const stored = {};
  const world = { gmOnline, users, actors, sent: [], said: [], warned: [], told: [], hooks, stored };
  globalThis.game = {
    user: users.get("gm"), users, actors, scenes: new Collection(), system: { id: "cyberpunk-red-core" },
    modules: new Map([["mmutons-cyberpunk-red-vas", { active: oldModule }], ["cpr-neon-vehicles", { active: true }]]),
    i18n: {
      has: () => false,
      localize: (k) => {
        const v = lookup(k);
        if (typeof v !== "string") missing.add(k);
        return v ?? k;
      },
      format: (k, data) => game.i18n.localize(k).replace(/\{(\w+)\}/g, (m, key) => {
        if (data[key] === undefined) missing.add(`${k}: {${key}}`);
        return data[key];
      })
    },
    settings: {
      storage: new Map(),
      get: (m, k) => structuredClone(stored[k]),
      set: async (m, k, v) => {
        if (k !== "actAs" && !game.user.isGM) throw new Error(`User ${game.user.name} lacks permission to update Setting [${k}]`);
        writes.push({ setting: k });
        stored[k] = structuredClone(v);
      }
    },
    socket: { on: (name, fn) => (world.onSocket = fn), emit: (name, msg) => world.sent.push(structuredClone(msg)) }
  };
  Object.assign(stored, { seatAssignment: "free", crewAccess: "standard", crewChat: "off", reachToBoard: 0, seatTemplates: { v: 1, list: [], hidden: [] }, converted: {}, alwaysAllow: {}, actAs: {} });
  globalThis.ui = { notifications: { warn: (m) => world.warned.push(m), info: (m) => world.told.push(m), error: (m) => world.warned.push(m) } };
  globalThis.ChatMessage = { create: async (d) => world.said.push(d), getSpeaker: ({ actor }) => ({ alias: actor?.name, actor: actor?.id }) };
  globalThis.CONST = { TOKEN_DISPLAY_MODES: { OWNER_HOVER: 20, HOVER: 30 }, TOKEN_DISPOSITIONS: { NEUTRAL: 0 } };
  globalThis.fromUuidSync = (uuid) => (/^Actor\.\w+$/.test(uuid) ? actors.get(uuid.split(".")[1]) ?? null : [...game.scenes].flatMap((s) => s.tokens).find((t) => t.actor.uuid === uuid)?.actor ?? null);
  globalThis.Actor = { implementation: { createDocuments: async (list) => list.map((d) => {
    const a = new Actor(d);
    actors.set(a.id, a);
    return a;
  }) } };
  globalThis.foundry = {
    utils: {
      escapeHTML: (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), randomID: nextId,
      debounce: (fn) => fn, setProperty: (o, path, v) => merge(o, expand({ [path]: v })),
      getProperty: (o, path) => path.split(".").reduce((x, k) => x?.[k], o)
    },
    applications: { api: { DialogV2: { wait: async () => world.answer ?? null } }, instances: new Map(), ux: { TextEditor: { implementation: {} } } }
  };
  return Object.assign(world, {
    as: (id) => (game.user = users.get(id)),
    add(data) {
      const a = new Actor(data);
      actors.set(a.id, a);
      return a;
    },
    /** An unlinked token of a world actor, on a scene of its own. */
    token(baseActor) {
      const id = nextId();
      const token = {
        id, uuid: `Scene.${id}.Token.${id}`, documentName: "Token", actorLink: false, actorId: baseActor.id, baseActor, delta: { _source: {} },
        async update(changes) {
          await null;
          writes.push({ uuid: this.uuid, changes });
          merge(this.delta._source, changes.delta);
          this.actor.refresh();
          Hooks.callAll("updateToken", this, changes, {}, game.user.id);
          return this;
        }
      };
      token.actor = new TokenActor(token);
      game.scenes.set(id, { id, tokens: [token] });
      return token;
    },
    vehicle(data = {}) {
      return this.add({
        name: "Van", type: "mook", ...data,
        system: { stats: { move: { value: 20 }, ref: { value: 0 } }, derivedStats: { hp: { value: 50, max: 50 } }, externalData: {}, ...data.system },
        flags: { "cpr-neon-vehicles": { vehicle: { v: 1, kind: "land", seats: data.seats ?? [
          { id: "wheel", name: "Driver's Seat", kind: "driver" }, { id: "side", name: "Passenger Seat", kind: "passenger" }, { id: "gun", name: "Turret", kind: "gunner" }
        ] } }, ...data.flags }
      });
    },
    person(name, owner, data = {}) {
      return this.add({
        name, type: "character", ownership: { default: 0, ...(owner ? { [owner]: 3 } : {}) }, ...data,
        system: { stats: { ref: { value: 8 }, move: { value: 6 }, body: { value: 6 }, will: { value: 5 }, luck: { value: 5, max: 5 }, dex: { value: 7 } }, derivedStats: { hp: { value: 40, max: 40 } } },
        items: data.items ?? [
          { name: "Drive Land Vehicle", type: "skill", system: { level: 4, stat: "ref", core: true } }, { name: "Heavy Weapons", type: "skill", system: { level: 2, stat: "ref", core: true } }
        ]
      });
    }
  });
}
export const gunData = (extra = {}) => ({ name: "Machine Gun", type: "weapon", img: "g.svg", system: { isRanged: true, damage: "4d6", rof: 1, weaponType: "assaultRifle", weaponSkill: "Heavy Weapons", magazine: { value: 20, max: 25 }, fireModes: { autoFire: 4 } }, ...extra });
export const settleDown = async () => {
  for (let i = 0; i < 60; i++) await null;
  await new Promise((r) => setTimeout(r, 5));
};
