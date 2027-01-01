import { SOCKET_NAME, TIMEOUT_MS, ASK_MS } from "./constants.js";
import { amActiveGM, fail, L, report } from "./util.js";

/**
 * Requests to the active GM's client, and its answers.
 *
 * Who sent a message is the user id Foundry's server adds as the handler's second argument. What
 * the message says about its sender is never read, and a request without that id is refused.
 */
export const Socket = {
  pending: new Map(),
  /** (op, args, user, { wait }) => Promise<Result>; set by main.js. */
  handler: null,
  init(handler) {
    this.handler = handler;
    game.socket.on(SOCKET_NAME, (msg, senderId) => this.receive(msg, senderId).catch((err) => report("socket", err)));
    // The GM who was asked is gone, and the question with them: say so now, not when the clock runs out.
    Hooks.on("userConnected", (user, connected) => {
      if (connected) return;
      for (const waiting of [...this.pending.values()]) if (waiting.gm === user.id) waiting.done(fail("gmLeft"));
    });
  },

  /** Run an operation on the active GM's client: this one, or by asking. Never rejects. */
  async request(op, args) {
    const gm = game.users.activeGM;
    if (!gm) return fail("noGM");
    if (gm.isSelf) return this.handler(op, args, game.user, {});
    const id = foundry.utils.randomID(16);
    return new Promise((resolve) => {
      const done = (result) => {
        clearTimeout(this.pending.get(id)?.timer);
        this.pending.delete(id);
        resolve(result);
      };
      const arm = (ms) => setTimeout(() => done(fail("timeout")), ms);
      this.pending.set(id, { done, arm, op, gm: gm.id, timer: arm(TIMEOUT_MS) });
      game.socket.emit(SOCKET_NAME, { t: "req", id, op, args });
    });
  },

  async receive(msg, senderId) {
    if (!msg || typeof msg !== "object" || typeof msg.id !== "string" || msg.id.length > 32) return;
    const sender = typeof senderId === "string" ? game.users.get(senderId) : null;
    if (msg.t === "req") {
      if (!amActiveGM()) return;
      const answer = (result) => game.socket.emit(SOCKET_NAME, { t: "res", id: msg.id, result });
      if (!sender) return answer(fail("notAllowed"));
      // The GM is being asked, or the work is long: the sender's clock starts again.
      const wait = () => game.socket.emit(SOCKET_NAME, { t: "wait", id: msg.id });
      let result;
      try {
        result = await this.handler(msg.op, msg.args, sender, { wait });
      } catch (err) {
        report(`request ${String(msg.op).slice(0, 40)}`, err);
        result = fail("error");
      }
      return answer(result);
    }
    const waiting = this.pending.get(msg.id);
    // Answers come from a GM. With no sender at all, only a refusal is believed: it changes nothing.
    if (!waiting || !(sender ? sender.isGM : msg.result?.ok === false)) return;
    if (msg.t === "wait") {
      clearTimeout(waiting.timer);
      waiting.timer = waiting.arm(ASK_MS + TIMEOUT_MS);
      if (waiting.op === "seat") ui.notifications.info(L("Ask.Sent"));
    } else if (msg.t === "res") waiting.done(msg.result?.ok === true ? msg.result : fail(msg.result?.reason, msg.result?.data ?? null));
  }
};
