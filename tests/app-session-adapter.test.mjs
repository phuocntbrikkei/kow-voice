// Executes actual App.js controller functions with injected refs/native stubs.
// This covers async JS races, NOT React rendering or real iOS lifecycle/audio.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

import {frameMatches,defaults} from "../voice-v2.mjs";
const appSource = await readFile(new URL("../App.js", import.meta.url), "utf8");
function controller(start, end) {
  const from = appSource.indexOf(start);
  const to = appSource.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `controller boundaries changed: ${start}`);
  return appSource.slice(from, to);
}
const proximitySource = controller("  function proximity(token)", "  function subs(list)");
const toggleSource = controller("  async function toggle(on, reason", "  async function disconnect(clear");
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const ref = (current) => ({ current });
const frame = (extra = {}) => ({
  positioned: true, online: true, forcedMuted: false,voiceProtocol:2,settings:defaults,audience:[],
  nearby: [{ id: "123-456-789", name: "Test peer", distance: 2, volume: 1 }],
  ...extra,
});

function proximityHarness() {
  const renewStarted = deferred();
  const renewResponse = deferred();
  const calls = { renew: [], subscriptions: [], toggles: [], disconnects: [], messages: [] };
  const state = {
    epoch: ref("epoch-one"), ws: ref(null), nativeSequence: ref(0),
    recovery: ref({ userMicOff() {}, remember(){}, fresh() { return false; } }),
    nativeReady: ref(false), snapshotRevision: ref(0),
    snapshotTail: ref(Promise.resolve()), micIntent: ref(false), last: ref([]),
    live: ref({ forced: false, positioned: false, lastPosition: 0, mic: false, offline: 0 }),
    clock: 100,
  };
  let callbacks;
  const context = vm.createContext({
    ...state,frameMatches,prefsRef:ref(defaults),room:ref(null),authorize(){},desired:ref(true),want(){},setGroupState(){},
    URL: "https://example.invalid",
    POSITION_TTL_MS: 3000,
    monotonicNow: () => state.clock,
    createPositionChannel: (options) => {
      callbacks = options;
      return { start() {}, stop() {} };
    },
    iosRenew: (...args) => {
      calls.renew.push(args);
      renewStarted.resolve();
      return renewResponse.promise;
    },
    trace: () => {}, setPing: () => {}, setPositioned: () => {},
    setNearby: () => {}, setBackground: () => {},
    setMsg: (msg) => calls.messages.push(msg),
    subs: (list) => calls.subscriptions.push(list),
    toggle: (...args) => { calls.toggles.push(args); },
    disconnect: (...args) => { calls.disconnects.push(args); },
    requestDisconnect: (...args) => { calls.disconnects.push(args); return Promise.resolve(true); },
    recoverVoice: () => { calls.disconnects.push([false]); },
  });
  new vm.Script(`${proximitySource}\nglobalThis.proximity = proximity;`, {
    filename: "App.js:proximity-controller",
  }).runInContext(context);
  context.proximity("test-session-only");
  return { state, calls, callbacks, renewStarted, renewResponse };
}

test("pending native renewal cannot restore media after position-channel invalidation", async () => {
  const h = proximityHarness();
  h.callbacks.snapshot(frame(), 100);
  await h.renewStarted.promise;
  h.callbacks.invalid("position_socket_closed");
  assert.equal(h.state.live.current.positioned, false);
  h.renewResponse.resolve({ accepted: true });
  await h.state.snapshotTail.current;
  assert.equal(h.state.live.current.positioned, false);
  assert.equal(h.state.nativeReady.current, false);
  assert.equal(h.state.live.current.lastPosition, 0);
  assert.equal(h.state.last.current.length, 0);
  assert.equal(h.calls.subscriptions.some((list) => list.length > 0), false);
});

test("native renewal from an old epoch cannot update a new connection", async () => {
  const h = proximityHarness();
  h.callbacks.snapshot(frame(), 100);
  await h.renewStarted.promise;
  h.state.epoch.current = "epoch-two";
  h.state.live.current.lastPosition = 200;
  h.state.live.current.positioned = true;
  const freshPeers = [{ id: "987-654-321" }];
  h.state.last.current = freshPeers;
  h.renewResponse.resolve({ accepted: true });
  await h.state.snapshotTail.current;
  assert.equal(h.state.last.current, freshPeers);
  assert.equal(h.state.live.current.lastPosition, 200);
  assert.deepEqual(h.calls.disconnects, []);
  assert.deepEqual(h.calls.subscriptions, []);
});

test("unpositioned snapshot clears media and is still accepted by its own revision fence", async () => {
  const h = proximityHarness();
  h.state.live.current.positioned = true;
  h.state.micIntent.current = true;
  h.callbacks.snapshot(frame({ positioned: false, nearby: [] }), 100);
  await h.renewStarted.promise;
  assert.equal(h.state.live.current.positioned, false);
  assert.equal(h.state.micIntent.current, false);
  assert.deepEqual(h.calls.renew, [["epoch-one", 1, false]]);
  h.renewResponse.resolve({ accepted: true });
  await h.state.snapshotTail.current;
  assert.equal(h.state.live.current.positioned, false);
  assert.equal(h.state.live.current.lastPosition, 100);
  assert.equal(h.state.last.current.length, 0);
  assert.deepEqual(h.calls.disconnects, []);
});

test("moderation revokes capture intent before awaiting a native renewal", async () => {
  const h = proximityHarness();
  h.state.micIntent.current = true;
  h.state.live.current.mic = true;
  h.callbacks.snapshot(frame({ forcedMuted: true }), 100);
  assert.equal(h.state.live.current.forced, true);
  assert.equal(h.state.micIntent.current, false);
  assert.deepEqual(h.calls.toggles, [[false, "moderation"]]);
  await h.renewStarted.promise;
  assert.deepEqual(h.calls.renew, [["epoch-one", 1, false]]);
  h.renewResponse.resolve({ accepted: true });
  await h.state.snapshotTail.current;
});

test("recovered mic waits for native acknowledgement and a fresh valid position", async () => {
  const h = proximityHarness();
  h.state.recovery.current.fresh = () => true;
  h.callbacks.snapshot(frame(),100);
  await h.renewStarted.promise;
  assert.deepEqual(h.calls.toggles,[]);
  h.renewResponse.resolve({accepted:true});
  await h.state.snapshotTail.current;
  assert.equal(h.state.nativeReady.current,true);
  assert.equal(h.state.live.current.positioned,true);
  assert.deepEqual(h.calls.toggles,[[true,"transport_recovered"]]);
});

test("backend source loss retains intent without treating it as moderation", async () => {
  const h = proximityHarness();let remembered;
  h.state.micIntent.current=true;
  h.state.recovery.current.remember = enabled => { remembered=enabled; };
  h.callbacks.snapshot(frame({sourceStale:true,positioned:false,nearby:[]}),100);
  await h.renewStarted.promise;
  assert.equal(remembered,true);
  assert.deepEqual(h.calls.renew,[["epoch-one",1,false]]);
  h.renewResponse.resolve({accepted:true});await h.state.snapshotTail.current;
  assert.equal(h.state.live.current.positioned,false);
});

test("a source snapshot already older than the policy TTL never renews native media", async () => {
  const h = proximityHarness();
  h.state.clock = 4001;
  h.callbacks.snapshot(frame(), 100);
  await h.state.snapshotTail.current;
  assert.deepEqual(h.calls.renew, []);
  assert.deepEqual(h.calls.disconnects, [[false]]);
  assert.equal(h.state.nativeReady.current, false);
});

test("a native acknowledgement delivered after the TTL cannot restore subscriptions", async () => {
  const h = proximityHarness();
  h.callbacks.snapshot(frame(), 100);
  await h.renewStarted.promise;
  h.state.clock = 4001;
  h.renewResponse.resolve({ accepted: true });
  await h.state.snapshotTail.current;
  assert.deepEqual(h.calls.disconnects, [[false]]);
  assert.equal(h.state.nativeReady.current, false);
  assert.deepEqual(h.calls.subscriptions, []);
});

function toggleHarness(permission = async () => true) {
  const captureStarted = deferred();
  const captureResponse = deferred();
  const calls = { capture: [], microphone: [], busy: [], messages: [], disconnects: [] };
  const state = {
    epoch: ref("epoch-one"), room: ref({}), micRevision: ref(0), micIntent: ref(false),
    recovery: ref({ userMicOff() {} }),
    nativeReady: ref(true), toggleTail: ref(Promise.resolve()), mounted: ref(true),
    live: ref({ positioned: true, forced: false, lastPosition: 100 }),
    micQueue: ref(async (allowed) => { calls.microphone.push(allowed); return allowed; }),
  };
  const context = vm.createContext({
    ...state, prefsRef:ref(defaults),held:ref(false),want(){},captureOptions:{}, POSITION_TTL_MS: 3000, monotonicNow: () => 100,
    permission,
    trace: () => {}, setMicBusy: (busy) => calls.busy.push(busy),
    setMsg: (msg) => calls.messages.push(msg),
    disconnect: (...args) => { calls.disconnects.push(args); },
    requestDisconnect: (...args) => { calls.disconnects.push(args); return Promise.resolve(true); },
    iosCapture: (...args) => {
      calls.capture.push(args);
      captureStarted.resolve();
      return captureResponse.promise;
    },
  });
  new vm.Script(`${toggleSource}\nglobalThis.toggle = toggle;`, {
    filename: "App.js:toggle-controller",
  }).runInContext(context);
  return { state, calls, toggle: context.toggle, captureStarted, captureResponse };
}

test("old native capture failure cannot clear a newer connection's mic intent", async () => {
  const h = toggleHarness();
  const pending = h.toggle(true);
  await h.captureStarted.promise;
  h.state.epoch.current = "epoch-two";
  h.state.room.current = {};
  h.state.micRevision.current++;
  h.state.micIntent.current = true;
  h.captureResponse.reject(Error("old_native_failure"));
  await pending;
  assert.equal(h.state.micIntent.current, true);
  assert.deepEqual(h.calls.disconnects, []);
  assert.deepEqual(h.calls.messages, []);
  assert.deepEqual(h.calls.busy, [true]);
});

test("old native capture success cannot start a microphone in a new room", async () => {
  const h = toggleHarness();
  const pending = h.toggle(true);
  await h.captureStarted.promise;
  h.state.epoch.current = "epoch-two";
  h.state.room.current = {};
  h.state.micRevision.current++;
  h.captureResponse.resolve({ accepted: true });
  await pending;
  assert.deepEqual(h.calls.microphone, []);
  assert.deepEqual(h.calls.messages, []);
});

test("forced mute never grants native capture even when a user requests mic", async () => {
  const h = toggleHarness();
  h.state.live.current.forced = true;
  const pending = h.toggle(true);
  await h.captureStarted.promise;
  assert.deepEqual(h.calls.capture, [["epoch-one", false]]);
  h.captureResponse.resolve({ accepted: true });
  await pending;
  assert.deepEqual(h.calls.microphone, [false]);
  assert.equal(h.state.micIntent.current, false);
});

test("denied microphone permission keeps listening connection and never opens native capture", async () => {
  const h = toggleHarness(async () => false);
  const listeningRoom = h.state.room.current;
  await h.toggle(true);
  assert.equal(h.state.room.current, listeningRoom);
  assert.deepEqual(h.calls.capture, []);
  assert.deepEqual(h.calls.microphone, []);
  assert.deepEqual(h.calls.disconnects, []);
  assert.equal(h.state.micIntent.current, false);
});

test("moderation arriving during the permission prompt prevents capture", async () => {
  const prompt = deferred(), started = deferred();
  const h = toggleHarness(() => { started.resolve(); return prompt.promise; });
  const pending = h.toggle(true);
  await started.promise;
  h.state.live.current.forced = true;
  h.state.micIntent.current = false;
  prompt.resolve(true);
  await h.captureStarted.promise;
  assert.deepEqual(h.calls.capture, [["epoch-one", false]]);
  h.captureResponse.resolve({accepted:true});
  await pending;
  assert.deepEqual(h.calls.microphone, [false]);
});
