import assert from "node:assert/strict";
import test from "node:test";
import { startForegroundPolling } from "../src/utils/foregroundPolling.ts";

test("hidden tabs do not poll, and every return to foreground runs once immediately", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = Object.assign(new EventTarget(), { hidden: true });
  Object.defineProperty(globalThis, "document", { configurable: true, value: page });
  t.after(() => Reflect.deleteProperty(globalThis, "document"));
  const show = (visible: boolean) => {
    page.hidden = !visible;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  const calls: { signal: AbortSignal; complete: () => void }[] = [];
  const stop = startForegroundPolling((signal) => new Promise<void>((complete) => {
    calls.push({ signal, complete });
  }), 1000);
  t.after(stop);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 0);

  show(true);
  show(true);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 1, "slow read must not overlap");
  show(false);
  assert.equal(calls[0].signal.aborted, true);

  show(true);
  assert.equal(calls.length, 2);
  calls[0].complete();
  calls[1].complete();
  await Promise.resolve();
  t.mock.timers.tick(999);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal(calls.length, 3);

  calls[2].complete();
  await Promise.resolve();
  show(false);
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 3, "hiding clears an already scheduled read");
  show(true);
  assert.equal(calls.length, 4);
  stop();
  assert.equal(calls[3].signal.aborted, true);
  calls[3].complete();
  show(false);
  show(true);
  await Promise.resolve();
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 4, "unmounted polls never restart");
});
