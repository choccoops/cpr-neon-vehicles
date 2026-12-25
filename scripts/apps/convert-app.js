import { TEMPLATES } from "../constants.js";
import { api } from "../api.js";
import { Convert } from "../convert.js";
import { Settings } from "../settings.js";
import { Socket } from "../socket.js";
import { confirm } from "./dialogs.js";
import { oldModuleOn } from "../store.js";
import { L, tell } from "../util.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** GM: old vehicles into ours. A dry run, the conversion, its report, and undoing it. */
export class ConvertApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "nveh-convert",
    classes: ["neon-vehicles", "nveh-convert"],
    position: { width: 600, height: "auto" },
    window: { title: "NEONVEHICLES.Settings.convertMenu.Name", icon: "fa-solid fa-right-left", resizable: true },
    actions: { dryRun: ConvertApp.#dryRun, convert: ConvertApp.#convert, undo: ConvertApp.#undo, undoAll: ConvertApp.#undoAll, revoke: ConvertApp.#revoke, never: ConvertApp.#never, later: ConvertApp.#later }
  };
  static PARTS = { main: { template: `${TEMPLATES}/dialogs/convert.hbs`, scrollable: [""] } };

  report = null;
  dry = false;

  /** At the GM's start: offered while there's something to convert, until told not to. */
  static offer() {
    if (!game.user.isGM || Settings.get("converted")?.never || !Convert.waiting().length) return;
    new this().render({ force: true });
  }

  async _prepareContext() {
    const stray = (e) => (e.strays ?? []).map((id) => ({ id, vehicle: e.uuid, name: game.users.get(id)?.name ?? id }));
    return {
      waiting: Convert.waiting().length, blocked: oldModuleOn(), dry: this.dry,
      done: Convert.done().map((a) => ({ uuid: a.uuid, name: a.name })),
      report: this.report && {
        ...this.report,
        converted: this.report.converted.map((e) => ({ ...e, strays: stray(e), line: L("Convert.Line", e) })),
        hasStrays: !this.dry && this.report.converted.some((e) => e.strays?.length), nothing: !this.report.converted.length && !this.report.failed.length
      }
    };
  }

  async #run(dryRun) {
    const done = tell(await api.convert(null, { dryRun }));
    if (!done.ok) return;
    this.report = done.report;
    this.dry = dryRun;
    this.render();
  }

  static #dryRun() {
    return this.#run(true);
  }

  static #convert() {
    return this.#run(false);
  }

  async #back(uuids) {
    if (!uuids.length || !(await confirm(L("Convert.Undo"), L("Convert.UndoText", { n: uuids.length })))) return;
    if (tell(await api.undo(uuids)).ok) {
      this.report = null;
      this.render();
    }
  }

  static #undo(event, target) {
    return this.#back([target.dataset.uuid]);
  }

  static #undoAll() {
    return this.#back(Convert.done().map((a) => a.uuid));
  }

  /** Take away the access of the players ticked. */
  static async #revoke() {
    const ticked = [...this.element.querySelectorAll("[name=stray]:checked")];
    for (const uuid of new Set(ticked.map((t) => t.dataset.vehicle))) {
      tell(await Socket.request("revoke", { vehicle: uuid, users: ticked.filter((t) => t.dataset.vehicle === uuid).map((t) => t.value) }));
      const entry = this.report?.converted.find((e) => e.uuid === uuid);
      if (entry) entry.strays = entry.strays.filter((id) => !ticked.some((t) => t.dataset.vehicle === uuid && t.value === id));
    }
    this.render();
  }

  static async #never() {
    await Settings.set("converted", { ...Settings.get("converted"), never: true });
    this.close();
  }

  static #later() {
    this.close();
  }
}
