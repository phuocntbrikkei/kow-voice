import {
  AppRegistry,
  AppState,
  NativeEventEmitter,
  NativeModules,
  Platform,
} from "react-native";

const native =
  Platform.OS === "android" ? NativeModules.KowVoiceBackground : null;
let active = null;
// Callbacks live on an object: as bare `let`s, the iOS bundle dropped their declarations
// (all reads are Android-only) but kept the setters' assignments -> ReferenceError at launch.
const callbacks = { failure: () => {}, overlayAction: async (_on) => {} };
export function setOverlayAction(callback) {
  callbacks.overlayAction = callback;
}
export function updateOverlay(mic, ready, ack = false) {
  if (active) native?.overlayState(active.lease, mic, ready, ack);
}
export async function showOverlay(show) {
  if (!native || !active) throw Error("Kết nối voice trước khi mở bong bóng.");
  if (show && !(await native.overlayPermission())) {
    await native.openOverlayPermission();
    return false;
  }
  await native.overlayShow(active.lease, show);
  return true;
}
export function setBackgroundFailure(callback) {
  callbacks.failure = callback;
}

// Registration must precede any native service start, including headless launches.
if (Platform.OS === "android") {
  if (native)
    new NativeEventEmitter(native).addListener(
      "KowVoiceOverlay",
      async ({ lease, on }) => {
        if (!active || active.lease !== lease || typeof on !== "boolean")
          return;
        await callbacks.overlayAction(on);
      },
    );
  AppRegistry.registerHeadlessTask(
    "KowVoiceSession",
    () =>
      async ({ lease }) => {
        const owner = active;
        if (!owner || owner.lease !== lease) return;
        owner.started();
        await owner.lifetime;
      },
  );
  if (native)
    new NativeEventEmitter(native).addListener(
      "KowVoiceStopped",
      ({ lease }) => {
        if (!active || active.lease !== lease) return;
        active.finish();
        active = null;
        callbacks.failure();
      },
    );
}

export async function backgroundStatus() {
  return native
    ? { ...(await native.status()), headless: !!active?.ready }
    : { running: false };
}

export async function voiceBackground(on) {
  if (Platform.OS !== "android") return;
  if (!native) throw Error("Thiếu dịch vụ nền. Cần cài APK mới.");
  if (!on) {
    const owner = active;
    active = null;
    owner?.finish();
    await native.stop();
    return;
  }
  if (AppState.currentState !== "active")
    throw Error("Mở KOW Voice trước khi kết nối.");
  if (active) throw Error("Phiên nền cũ chưa dừng.");
  let started = () => {},
    finish = () => {};
  const ready = new Promise((resolve) => {
    started = () => resolve(undefined);
  });
  const lifetime = new Promise((resolve) => {
    finish = () => resolve(undefined);
  });
  const owner = {
    lease: `${Date.now()}-${Math.random()}`,
    ready: false,
    lifetime,
    finish,
    started: () => {
      owner.ready = true;
      started();
    },
  };
  active = owner;
  let timer;
  try {
    await native.start(owner.lease);
    await Promise.race([
      ready,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Error("Tác vụ mic nền chưa sẵn sàng.")),
          3000,
        );
      }),
    ]);
    if (active !== owner || !(await native.status()).running)
      throw Error("Dịch vụ mic nền đã dừng.");
  } catch (error) {
    if (active === owner) active = null;
    owner.finish();
    await native.stop().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
