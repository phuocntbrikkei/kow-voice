// Tests the actual JS adapter with fake RN/native methods. Not an iOS native test.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import test from "node:test";

const adapterSource = await readFile(new URL("../ios-native.js", import.meta.url), "utf8");
const exportNames = [
  "assertIOSGuard", "iosPrepare", "iosStart", "iosRenew", "iosCapture", "iosStop",
  "iosStatus", "onIOSGuardEvent", "safeNativeStatus",
];

function nativeAdapter(native, os = "ios") {
  const listeners = [];
  const context = vm.createContext({
    NativeModules: native ? { WebRTCModule: native } : {},
    Platform: { OS: os },
    NativeEventEmitter: class {
      constructor(module) { assert.equal(module, native); }
      addListener(name, callback) {
        const record = { name, callback, removed: false };
        listeners.push(record);
        return { remove: () => { record.removed = true; } };
      }
    },
  });
  assert.equal((adapterSource.match(/from "react-native";/g) || []).length, 1);
  const injectable = adapterSource
    .replace(/^import .* from "react-native";\r?\n/m, "")
    .replace(/^export /gm, "");
  new vm.Script(`${injectable}\nglobalThis.adapter = { ${exportNames.join(", ")} };`, {
    filename: "ios-native.js",
  }).runInContext(context);
  return { ...context.adapter, listeners };
}

function nativeModule(result = { accepted: true, latched: false, epoch: "epoch-1" }) {
  const calls = [];
  const native = {};
  for (const method of ["Prepare", "Start", "Renew", "SetCapture", "Stop", "Status"]) {
    native[`kowSafety${method}`] = async (...args) => {
      calls.push({ method, args });
      return result;
    };
  }
  return { native, calls };
}

test("native wrapper rejects missing and partially installed guard", async () => {
  for (const native of [undefined, {}, { kowSafetyPrepare: async () => ({ accepted: true }) }]) {
    const adapter = nativeAdapter(native);
    assert.throws(() => adapter.assertIOSGuard(), /thiếu bộ bảo vệ/);
    await assert.rejects(adapter.iosPrepare("epoch-1"), /thiếu bộ bảo vệ/);
    await assert.rejects(adapter.iosStatus(), /thiếu bộ bảo vệ/);
  }
});

test("native wrapper cannot accidentally use an Android module as the iOS guard", async () => {
  const { native, calls } = nativeModule();
  const adapter = nativeAdapter(native, "android");
  await assert.rejects(adapter.iosStart("epoch-1"), /thiếu bộ bảo vệ/);
  assert.deepEqual(calls, []);
});

test("native wrapper forwards epoch, sequence and capture without coercion", async () => {
  const { native, calls } = nativeModule();
  const adapter = nativeAdapter(native);
  adapter.assertIOSGuard();
  await adapter.iosPrepare("epoch-1");
  await adapter.iosStart("epoch-1");
  await adapter.iosRenew("epoch-1", 7, true);
  await adapter.iosCapture("epoch-1", false);
  await adapter.iosStatus();
  await adapter.iosStop("epoch-1");
  assert.deepEqual(calls, [
    { method: "Prepare", args: ["epoch-1"] },
    { method: "Start", args: ["epoch-1"] },
    { method: "Renew", args: ["epoch-1", 7, true] },
    { method: "SetCapture", args: ["epoch-1", false] },
    { method: "Status", args: [] },
    { method: "Stop", args: ["epoch-1"] },
  ]);
});

for (const result of [null, { accepted: false }, { accepted: true, latched: true }]) {
  test(`native wrapper fails closed on rejection/latch: ${JSON.stringify(result)}`, async () => {
    const { native } = nativeModule(result);
    const adapter = nativeAdapter(native);
    await assert.rejects(adapter.iosPrepare("epoch-1"), /KẾT NỐI LẠI/);
    await assert.rejects(adapter.iosStart("epoch-1"), /KẾT NỐI LẠI/);
    await assert.rejects(adapter.iosRenew("epoch-1", 1, false), /KẾT NỐI LẠI/);
    await assert.rejects(adapter.iosCapture("epoch-1", true), /KẾT NỐI LẠI/);
  });
}

test("missing native Stop does not replace the original missing-build error during cleanup", async () => {
  for (const native of [undefined, {}, { kowSafetyPrepare: async () => ({ accepted: true }) }]) {
    await nativeAdapter(native).iosStop("old-epoch");
  }
  const { native, calls } = nativeModule();
  await nativeAdapter(native).iosStop("");
  assert.deepEqual(calls, []);
});

test("native wrapper preserves method failures instead of pretending accepted", async () => {
  const { native } = nativeModule();
  const failure = Error("native_unavailable");
  native.kowSafetyRenew = async () => { throw failure; };
  const adapter = nativeAdapter(native);
  await assert.rejects(adapter.iosRenew("epoch-1", 1, false), (error) => error === failure);
});

test("guard events use the expected channel and unsubscribe", () => {
  const { native } = nativeModule();
  const adapter = nativeAdapter(native);
  const received = [];
  const unsubscribe = adapter.onIOSGuardEvent((event) => received.push(event));
  assert.equal(adapter.listeners.length, 1);
  assert.equal(adapter.listeners[0].name, "KowVoiceSafety");
  const fatal = { epoch: "epoch-1", latched: true, event: "fatal" };
  adapter.listeners[0].callback(fatal);
  assert.equal(received[0], fatal);
  unsubscribe();
  assert.equal(adapter.listeners[0].removed, true);
});

test("native diagnostics exclude epochs, identities, tokens, ports and invalid types", () => {
  const { native } = nativeModule();
  const adapter = nativeAdapter(native);
  const input = {
    apiVersion: 1, sequence: 8, leaseRemainingMs: 2000,
    accepted: true, latched: false, ready: true, isRecording: false,
    phase: "active", reason: "renewed", osVersion: "27.0", osBuild: "24A100",
    appVersion: "1.0.8", appBuild: "4", deviceModel: "iPhone",
    epoch: "PRIVATE_EPOCH", alderonId: "PRIVATE_ID", token: "PRIVATE_TOKEN",
    inputTypes: ["BuiltInMic", "PRIVATE/MIC?TOKEN=SECRET", 10, "x".repeat(41)],
    outputTypes: Array.from({ length: 20 }, () => "Speaker"),
    engineRunning: "yes", nativePeerCount: Infinity, audioMode: "bad\nvalue",
  };
  const result = JSON.parse(JSON.stringify(adapter.safeNativeStatus(input)));
  assert.equal(result.apiVersion, 1);
  assert.equal(result.sequence, 8);
  assert.equal(result.appVersion, "1.0.8");
  assert.equal(result.ready, true);
  assert.deepEqual(result.inputTypes, ["BuiltInMic"]);
  assert.equal(result.outputTypes.length, 8);
  for (const key of ["epoch", "alderonId", "token", "engineRunning", "nativePeerCount", "audioMode"]) {
    assert.equal(Object.hasOwn(result, key), false);
  }
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|SECRET/);
  assert.deepEqual(JSON.parse(JSON.stringify(adapter.safeNativeStatus(null))), {});
});
