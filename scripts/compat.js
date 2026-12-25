/** One place for the Foundry V13 paths this module uses. */
export const Compat = {
  get DialogV2() {
    return foundry.applications.api.DialogV2;
  },
  get TextEditor() {
    return foundry.applications.ux.TextEditor.implementation;
  },
  get FilePicker() {
    return foundry.applications.apps.FilePicker.implementation;
  },
  renderTemplate(path, data) {
    return foundry.applications.handlebars.renderTemplate(path, data);
  },
  dragData(event) {
    try {
      return this.TextEditor.getDragEventData(event) ?? {};
    } catch {
      return {};
    }
  },
  /** Rich text for this user: secrets go to owners only. */
  enrich(content, { doc, secrets = false } = {}) {
    return content ? this.TextEditor.enrichHTML(content, { secrets, relativeTo: doc }) : "";
  }
};
