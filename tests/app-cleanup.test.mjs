// Execute the actual App.js cleanup controller with injected native/storage refs.
// This does not substitute for a native teardown or an iPhone lifecycle test.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const appSource = await readFile(new URL("../App.js", import.meta.url), "utf8");
const begin = appSource.indexOf("  async function disconnect(clear");
const end = appSource.indexOf("  async function volume(pid", begin);
assert.ok(begin >= 0 && end > begin, "cleanup controller boundaries changed");
const cleanupSource = appSource.slice(begin, end);
const ref = (current) => ({ current });
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function harness(options = {}) {
  const calls = { media: [], storage: [], messages: [], ui: [] };
  const state = {
    generation: ref(1), snapshotRevision: ref(1), epoch: ref("epoch-one"),
    nativeReady: ref(true), micIntent: ref(true), micRevision: ref(1),
    ws: ref({ stop() { options.stopSocket?.(); } }),
    room: ref({
      removeAllListeners() { options.removeListeners?.(); },
      async disconnect() { calls.media.push("room"); await options.stopRoom?.(); },
    }),
    last: ref([{ id: "synthetic" }]),
    live: ref({ mic: true, lastPosition: 100, positioned: true }),
    mounted: ref(true), session: ref("synthetic-session"),
    cleanupFault: ref(false), cleanup: ref(Promise.resolve()),
    recovery: ref({ cancel() {} }),
  };
  const context = vm.createContext({
    ...state,interrupted:ref(""),held:ref(false),want(){},setRecovering(){},
    iosStop: async (owner) => { calls.media.push(["native", owner]); await options.stopNative?.(); },
    service: async (enabled) => { calls.media.push(["service", enabled]); await options.stopService?.(); },
    AsyncStorage: { async removeItem(key) { calls.storage.push(key); await options.removeStorage?.(); } },
    setMsg: (value) => calls.messages.push(value),
    ...Object.fromEntries([
      "setConnected", "setMic", "setMicBusy", "setNearby", "setPositioned",
      "setTalking", "setAdmin", "setBackground", "setPing",
    ].map((name) => [name, (value) => calls.ui.push([name, value])])),
  });
  new vm.Script(`${cleanupSource}\nglobalThis.runDisconnect = disconnect; globalThis.requestDisconnect = requestDisconnect;`, {
    filename: "App.js:cleanup-controller",
  }).runInContext(context);
  return { state, calls, disconnect: context.runDisconnect, request: context.requestDisconnect };
}

test("disconnect revokes refs immediately and awaits native, room and service cleanup", async () => {
  const native = deferred();
  const h = harness({ stopNative: () => native.promise });
  const pending = h.disconnect(false);
  assert.equal(h.state.epoch.current, "");
  assert.equal(h.state.room.current, null);
  assert.equal(h.state.ws.current, null);
  assert.equal(h.state.micIntent.current, false);
  assert.equal(h.state.live.current.mic, false);
  assert.equal(h.state.live.current.positioned, false);
  native.resolve();
  await pending;
  assert.deepEqual(h.calls.media, [["native", "epoch-one"], "room", ["service", false]]);
  assert.deepEqual(h.calls.storage, []);
  assert.equal(h.state.session.current, "synthetic-session");
});

test("explicit disconnect clears saved session without skipping media cleanup", async () => {
  const h = harness();
  assert.equal(await h.request(true), true);
  assert.equal(h.state.session.current, "");
  assert.deepEqual(h.calls.storage, ["kow-session"]);
  assert.equal(h.calls.media.length, 3);
});

test("native stop rejection still closes room and service, then latches future connections", async () => {
  let attempts = 0;
  const h = harness({ stopNative: async () => { if (++attempts === 1) throw Error("private-native-detail"); } });
  await assert.rejects(h.disconnect(false), /Hãy đóng hẳn app/);
  assert.deepEqual(h.calls.media, [["native", "epoch-one"], "room", ["service", false]]);
  assert.equal(h.state.cleanupFault.current, true);
  // A subsequent disconnect with empty refs must not clear the uncertainty.
  await assert.rejects(h.disconnect(false), /Hãy đóng hẳn app/);
  assert.equal(h.state.cleanupFault.current, true);
});

test("room cleanup failure still stops the service and a callback handles it safely", async () => {
  const h = harness({ stopRoom: async () => { throw Error("private-room-detail"); } });
  assert.equal(await h.request(false), false);
  assert.equal(h.state.cleanupFault.current, true);
  assert.deepEqual(h.calls.media.at(-1), ["service", false]);
  assert.equal(h.calls.messages.length, 1);
  assert.equal(h.calls.messages.join().includes("private-room-detail"), false);
});

test("service stop failure is not mistaken for a successful teardown", async () => {
  const h = harness({ stopService: async () => { throw Error("service-failed"); } });
  assert.equal(await h.request(false), false);
  assert.equal(h.state.cleanupFault.current, true);
});

test("synchronous socket/listener cleanup errors cannot skip native media shutdown", async () => {
  const h = harness({
    stopSocket: () => { throw Error("socket-stop"); },
    removeListeners: () => { throw Error("listener-stop"); },
  });
  assert.equal(await h.request(false), false);
  assert.deepEqual(h.calls.media, [["native", "epoch-one"], "room", ["service", false]]);
  assert.equal(h.state.cleanupFault.current, true);
});

test("early storage failure observes a later native rejection without orphaning its promise", async () => {
  const native = deferred();
  const h = harness({
    stopNative: () => native.promise,
    removeStorage: async () => { throw Error("storage-failed"); },
  });
  assert.equal(await h.request(true), false);
  native.reject(Error("later-native-failure"));
  await assert.rejects(h.state.cleanup.current, /Hãy đóng hẳn app/);
  assert.deepEqual(h.calls.media.at(-1), ["service", false]);
  assert.equal(h.state.cleanupFault.current, true);
});

test("an old cleanup failure cannot replace the message of a newer generation", async () => {
  const native = deferred();
  const h = harness({ stopNative: () => native.promise });
  const pending = h.request(false);
  h.state.generation.current++;
  native.reject(Error("late-failure"));
  assert.equal(await pending, false);
  assert.deepEqual(h.calls.messages, []);
});

test("an old cleanup success cannot authorize follow-up UI for a newer generation", async () => {
  const native = deferred();
  const h = harness({ stopNative: () => native.promise });
  const pending = h.request(false);
  h.state.generation.current++;
  native.resolve();
  assert.equal(await pending, false);
  assert.deepEqual(h.calls.messages, []);
});

test("unmounted cleanup still shuts down media without displaying an error", async () => {
  const h = harness({ stopNative: async () => { throw Error("native-stop"); } });
  h.state.mounted.current = false;
  assert.equal(await h.request(false), false);
  assert.equal(h.calls.media.length, 3);
  assert.deepEqual(h.calls.messages, []);
  assert.deepEqual(h.calls.ui, []);
});
