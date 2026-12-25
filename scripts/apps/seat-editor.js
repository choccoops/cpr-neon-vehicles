import { TEMPLATES } from "../constants.js";
import { api } from "../api.js";
import { Settings } from "../settings.js";
import { HOWS, MOVE_LINKS, newSeat, repairSeat, STATS } from "../rules/seats.js";
import { SEAT_KINDS, seatDefaults } from "../rules/kinds.js";
import { fitGlass, GLASS, glassSize } from "../rules/protection.js";
import { offered, repairStore, seatFrom } from "../rules/templates.js";
import { L, tell } from "../util.js";
import { read } from "../store.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** One seat's settings, for a new seat or an existing one. Nothing is written until it's saved, then all at once. */
export class SeatEditor extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["neon-vehicles", "nveh-editor"],
    position: { width: 520, height: "auto" },
    window: { icon: "fa-solid fa-chair", resizable: true, contentClasses: ["standard-form"] },
    form: { handler: SeatEditor.#save, closeOnSubmit: false, submitOnChange: false },
    actions: { addRow: SeatEditor.#addRow, removeRow: SeatEditor.#removeRow, cancel: SeatEditor.#cancel }
  };
  static PARTS = { form: { template: `${TEMPLATES}/dialogs/seat-editor.hbs`, scrollable: [""] } };

  constructor({ vehicle, seat = null }) {
    super({ id: `nveh-seat-${vehicle.id}-${seat?.id ?? "new"}` });
    this.vehicle = vehicle;
    this.isNew = !seat;
    this.kind = read(vehicle)?.vehicle.kind ?? "land";
    this.draft = structuredClone(seat ?? newSeat({ name: L("SeatKind.passenger"), kind: "passenger" }, this.kind));
  }

  get title() {
    return L(this.isNew ? "Editor.New" : "Editor.Title", { seat: this.draft.name, vehicle: this.vehicle.name });
  }

  async _prepareContext() {
    const d = this.draft;
    const size = glassSize(d.glass);
    const option = (id, label, selected) => ({ id, label, selected });
    return {
      d, isNew: this.isNew, skills: d.skills.join(", "),
      templates: this.isNew ? offered(repairStore(Settings.get("seatTemplates"))).map((t) => ({ id: t.id, name: t.seat.name })) : null,
      kinds: SEAT_KINDS.map((k) => option(k, L(`SeatKind.${k}`), k === d.kind)),
      rows: d.stats.map((r, i) => ({ i, value: r.value, stats: STATS.map((s) => option(s, s.toUpperCase(), s === r.stat)), hows: HOWS.map((h) => option(h, L(`How.${h}`), h === r.how)) })),
      moves: MOVE_LINKS.map((m) => option(m, L(`Link.${m}`), m === d.links.move)),
      sizes: ["off", "thin", "thick", "custom"].map((s) => option(s, L(`Glass.${s}`), s === size))
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.element.querySelector("[name=template]")?.addEventListener("change", (ev) => {
      const t = offered(repairStore(Settings.get("seatTemplates"))).find((x) => x.id === ev.target.value);
      if (!t) return;
      this.draft = { ...newSeat(seatFrom(t, this.kind), this.kind, this.draft.id), crew: this.draft.crew };
      this.render();
    });
    // Another kind brings its own switches and Skills.
    this.element.querySelector("[name=kind]")?.addEventListener("change", (ev) => {
      this.read();
      Object.assign(this.draft, seatDefaults(ev.target.value, this.kind));
      this.render();
    });
  }

  /** The form into the draft. */
  read() {
    const f = this.element.elements;
    const d = this.draft;
    const glass = f.glass.value === "off" ? fitGlass(d.glass, 0) : fitGlass(d.glass, GLASS[f.glass.value] ?? (Number(f.glassMax.value) || d.glass.max || GLASS.thin));
    const { crew } = d;
    this.draft = {
      ...repairSeat({
        ...d, name: f.name.value, kind: f.kind.value, places: f.places.value,
        drives: f.drives.checked, fires: f.fires.checked, movesToken: f.movesToken.checked,
        skills: f.skills.value.split(","), glass, links: { move: f.move.value, ref: f.ref.checked },
        stats: d.stats.map((r, i) => ({ stat: f[`stat${i}`]?.value ?? r.stat, how: f[`how${i}`]?.value ?? r.how, value: f[`value${i}`]?.value || r.value }))
      }),
      crew
    };
    return this.draft;
  }

  static #addRow() {
    this.read().stats.push({ stat: "ref", how: "add", value: 1 });
    this.render();
  }

  static #removeRow(event, target) {
    this.read().stats.splice(Number(target.dataset.row), 1);
    this.render();
  }

  static #cancel() {
    this.close();
  }

  static async #save() {
    const { id, crew, ...fields } = this.read();
    const seats = api.seats(this.vehicle);
    const done = this.isNew ? await api.setSeats(this.vehicle, [...seats, { id, ...fields }]) : await api.updateSeat(this.vehicle, id, fields);
    if (tell(done).ok) this.close();
  }
}
