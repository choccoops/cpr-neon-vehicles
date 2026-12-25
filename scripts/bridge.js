import { SYSTEM_ID } from "./constants.js";
import { Compat } from "./compat.js";

/**
 * Cyberpunk RED's own classes for posting a roll card and reading its range tables. The system
 * doesn't expose them, so they're imported from the files it loaded itself from (as Neon Combat
 * Manager does). When they can't be reached, cards are drawn from the roll's own template.
 */
export const Bridge = {
  chat: null,
  utils: null,

  async load() {
    const bases = [];
    const tag = [...document.querySelectorAll("script[src]")].find((s) => /\/cpr\.js(\?|$)/.test(s.src) && s.src.includes(SYSTEM_ID));
    if (tag) bases.push(new URL(".", tag.src).href);
    bases.push(new URL(foundry.utils.getRoute(`systems/${SYSTEM_ID}/`), location.origin).href);
    for (const base of new Set(bases)) {
      try {
        const effect = await import(`${base}modules/cpr-active-effect.js`);
        // Another copy of the files would be other classes.
        if (effect.default !== CONFIG.ActiveEffect.documentClass) continue;
        this.chat = (await import(`${base}modules/chat/cpr-chat.js`)).default;
        this.utils = (await import(`${base}modules/utils/cpr-systemUtils.js`)).default;
        return true;
      } catch {
        /* try the next place */
      }
    }
    return false;
  },

  /** Post a made roll as Cyberpunk RED's card. @returns {Promise<ChatMessage>} */
  async post(roll, actor) {
    if (typeof this.chat?.RenderRollCard === "function") return this.chat.RenderRollCard(roll);
    roll.criticalCard = roll.wasCritical?.() ?? false;
    roll.diceHTML = await roll.render();
    return ChatMessage.create({ content: await Compat.renderTemplate(roll.rollCard, roll), rolls: [roll], speaker: ChatMessage.getSpeaker({ actor }) });
  }
};
