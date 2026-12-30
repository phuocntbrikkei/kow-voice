import { NativeEventEmitter, NativeModules, Platform } from "react-native";

const native = Platform.OS === "ios" ? NativeModules.WebRTCModule : null;
const methods = ["Prepare", "Start", "Renew", "SetCapture", "Stop", "Status"];
export function assertIOSGuard() {
  if (!native || methods.some(m => typeof native[`kowSafety${m}`] !== "function"))
    throw Error("Bản iOS thiếu bộ bảo vệ âm thanh. Cần build native từ source mới, không dùng Expo Go.");
}
async function call(name, ...args) {
  assertIOSGuard();
  const status = await native[`kowSafety${name}`](...args);
  if (!status || status.accepted === false || status.latched)
    throw Error("Phiên âm thanh đã dừng an toàn; bấm KẾT NỐI LẠI.");
  return status;
}
export const iosPrepare = epoch => call("Prepare", epoch);
export const iosStart = epoch => call("Start", epoch);
export const iosRenew = (epoch, sequence, capture) => call("Renew", epoch, sequence, capture);
export const iosCapture = (epoch, capture) => call("SetCapture", epoch, capture);
export async function iosStop(epoch) {
  if (native && epoch && typeof native.kowSafetyStop === "function") await native.kowSafetyStop(epoch);
}
export async function iosStatus() {
  assertIOSGuard();
  return native.kowSafetyStatus();
}
export function onIOSGuardEvent(callback) {
  assertIOSGuard();
  const subscription = new NativeEventEmitter(native).addListener("KowVoiceSafety", callback);
  return () => subscription.remove();
}
export function safeNativeStatus(status) {
  const out = {};
  for (const key of ["apiVersion", "sequence", "leaseRemainingMs", "nativePeerCount", "nativeLocalTrackCount"])
    if (Number.isFinite(status?.[key])) out[key] = status[key];
  for (const key of ["accepted", "latched", "ready", "captureAllowed", "isRecording", "isPlaying", "engineRunning"])
    if (typeof status?.[key] === "boolean") out[key] = status[key];
  for (const key of ["phase", "reason", "osVersion", "osBuild", "deviceModel", "appVersion", "appBuild", "audioCategory", "audioMode"])
    if (typeof status?.[key] === "string" && /^[\w .:-]{0,100}$/.test(status[key])) out[key] = status[key];
  for (const key of ["inputTypes", "outputTypes"])
    if (Array.isArray(status?.[key])) out[key] = status[key].filter(v => typeof v === "string" && /^[a-zA-Z0-9_]{1,40}$/.test(v)).slice(0,8);
  return out;
}
