import { TEMPLATES } from "../constants.js";
import { Settings } from "../settings.js";
import { addTemplates, BUILT_IN, exportTemplates, importTemplates, renameTemplate, repairStore } from "../rules/templates.js";
import { askText, confirm } from "./dialogs.js";
import { L } from "../util.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const store = () => repairStore(Settings.get("seatTemplates"));
const row = (t) => ({ id: t.id, name: t.seat.name, places: t.seat.places, kind: L(`SeatKind.${t.seat.kind}`) });

/** GM: the world's seat templates. */
export class TemplatesApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "nveh-templates",
    classes: ["neon-vehicles", "nveh-templates"],
    position: { width: 480, height: "auto" },
    window: { title: "NEONVEHICLES.Settings.templates.Name", icon: "fa-solid fa-bookmark", resizable: true },
    actions: {
      toggle: TemplatesApp.#toggle, rename: TemplatesApp.#rename, remove: TemplatesApp.#remove,
      exportAll: TemplatesApp.#export, importFile: TemplatesApp.#import
    }
  };
  static PARTS = { list: { template: `${TEMPLATES}/dialogs/templates.hbs`, scrollable: [""] } };

  async _prepareContext() {
    const s = store();
    return { builtIn: BUILT_IN.map((b) => ({ ...row(b), hidden: s.hidden.includes(b.id) })), own: s.list.map(row) };
  }

  async #write(next) {
    await Settings.set("seatTemplates", next);
    this.render();
  }

  static #toggle(event, target) {
    const s = store();
    const { id } = target.dataset;
    s.hidden = s.hidden.includes(id) ? s.hidden.filter((h) => h !== id) : [...s.hidden, id];
    return this.#write(s);
  }

  static async #rename(event, target) {
    const s = store();
    const { id } = target.dataset;
    const name = await askText(L("Templates.Rename"), L("Field.Name"), s.list.find((t) => t.id === id)?.seat.name);
    if (name) await this.#write(renameTemplate(store(), id, name));
  }

  static async #remove(event, target) {
    const { id } = target.dataset;
    const name = store().list.find((t) => t.id === id)?.seat.name;
    if (!(await confirm(L("Templates.Delete"), L("Templates.DeleteText", { name })))) return;
    const s = store();
    s.list = s.list.filter((t) => t.id !== id);
    await this.#write(s);
  }

  static #export() {
    foundry.utils.saveDataToFile(exportTemplates(store()), "application/json", "neon-vehicles-seats.json");
  }

  static #import() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      const seats = importTemplates(await foundry.utils.readTextFromFile(file));
      if (!seats) {
        ui.notifications.error(L("Templates.BadFile"));
        return;
      }
      await this.#write(addTemplates(store(), seats));
      ui.notifications.info(L("Templates.Imported", { n: seats.length }));
    });
    input.click();
  }
}
