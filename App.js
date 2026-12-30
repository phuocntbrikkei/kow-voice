import {VoiceControls} from "./VoiceControls";
import {defaults,options,frameMatches,playerId,sendOptions,authorize,members,updateSubscription,captureOptions} from "./voice-v2.mjs";
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  PermissionsAndroid,
  Platform,
  SafeAreaView,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import {
  request as requestPermission,
  PERMISSIONS,
  RESULTS,
} from "react-native-permissions";
import {
  AndroidAudioTypePresets,
  AudioSession,
  registerGlobals,
} from "@livekit/react-native";
import { Room, RoomEvent, DisconnectReason } from "livekit-client";
import buildInfo from "./build-info.json";
import { createVoiceRecovery } from "./voice-recovery.mjs";
import { createPositionChannel, monotonicNow, POSITION_TTL_MS, scrubAudioReport } from "./ios-session-core.mjs";
import { iosPrepare, iosStart, iosRenew, iosCapture, iosStop, iosStatus, onIOSGuardEvent, safeNativeStatus } from "./ios-native";
import {
  audioDiagnostics,
  listenerGain,
  microphoneQueue,
} from "./voice-core.mjs";
import {
  voiceBackground,
  setBackgroundFailure,
  setOverlayAction,
  updateOverlay,
  showOverlay,
} from "./background";
registerGlobals();
const URL = "https://voice.mugiaitri.biz";
const fmt = (v) =>
  String(v || "")
    .replace(/\D/g, "")
    .slice(0, 9)
    .replace(/^(\d{3})(\d{0,3})(\d{0,3}).*/, (_m, a, b, c) =>
      [a, b, c].filter(Boolean).join("-"),
    );
async function permission() {
  if (Platform.OS === "ios")
    return (
      (await requestPermission(PERMISSIONS.IOS.MICROPHONE)) === RESULTS.GRANTED
    );
  if (Platform.OS !== "android") return true;
  const p = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  if (Platform.Version >= 33)
    p.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  const r = await PermissionsAndroid.requestMultiple(p);
  return (
    r[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] ===
    PermissionsAndroid.RESULTS.GRANTED
  );
}
function setServiceFailure(callback) {
  setBackgroundFailure(callback);
}
async function service(on) {
  await voiceBackground(on);
}
async function getDeviceKey() {
  let key = await AsyncStorage.getItem("kow-device-key");
  if (!key) {
    const bytes = await Crypto.getRandomBytesAsync(32);
    key = Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("");
    await AsyncStorage.setItem("kow-device-key", key);
  }
  return key;
}
async function step(name, fn) {
  try {
    return await fn();
  } catch (e) {
    throw Error(`${name}: ${e?.message || String(e)}`);
  }
}
export default function App() {
  const prefsRef=useRef(defaults), held=useRef(false), sendTimer=useRef(undefined), storeTail=useRef(Promise.resolve());
  const [prefs,setPrefs]=useState(defaults),[groupState,setGroupState]=useState("waiting"),[quality,setQuality]=useState(""),[wanted,setWanted]=useState(false);
  const interrupted=useRef("");
  const desired=useRef(false);
  const [recovering,setRecovering]=useState(false);
  function want(on){desired.current=on;setWanted(on);}
  function changePrefs(next){
    const old=prefsRef.current;
    if(old.hold!==next.hold || old.mode!==next.mode){
      held.current=false;
      want(false);
      void toggle(false,"user");
    }
    prefsRef.current=next;
    setPrefs(next);
    if(old.mode!==next.mode||old.listen!==next.listen||old.speak!==next.speak){
      snapshotRevision.current++;
      authorize(room.current,[]);
      last.current=[];subs([]);setNearby([]);
    }
    clearTimeout(sendTimer.current);
    sendTimer.current=setTimeout(()=>{
      ws.current?.settings(next);
      storeTail.current=storeTail.current.catch(()=>{}).then(()=>AsyncStorage.setItem("kow-voice-v2",JSON.stringify(next))).catch(()=>setMsg("Không lưu được tùy chọn."));
    },100);
  }
  const room = useRef(undefined),
    ws = useRef(undefined),
    session = useRef(""),
    device = useRef(""),
    last = useRef([]);
  const [id, setId] = useState(""),
    [code, setCode] = useState(""),
    [sent, setSent] = useState(false),
    [connected, setConnected] = useState(false),
    [positioned, setPositioned] = useState(false),
    [mic, setMic] = useState(false),
    [msg, setMsg] = useState("Vào server KOW rồi nhập Alderon ID."),
    [nearby, setNearby] = useState([]),
    [talking, setTalking] = useState(new Set()),
    [volumes, setVolumes] = useState({}),
    [master, setMaster] = useState(100),
    [ping, setPing] = useState("--"),
    [admin, setAdmin] = useState(false),
    [target, setTarget] = useState(""),
    [minutes, setMinutes] = useState("10"),
    [busy, setBusy] = useState(true),
    [resendSeconds, setResendSeconds] = useState(0);
  const authBusy = useRef(true),
    verifiedIdentity = useRef(""),
    resendUntil = useRef(0),
    timeline = useRef([]),
    appState = useRef(AppState.currentState),
    sampling = useRef(false);
  const live = useRef({
      volumes: {},
      master: 100,
      forced: false,
      lastPosition: 0,
      positioned: false,
      mic: false,
      offline: 0,
    }),
    epoch = useRef(""),
    nativeReady = useRef(false),
    nativeSequence = useRef(0),
    micIntent = useRef(false),
    micRevision = useRef(0),
    toggleTail = useRef(Promise.resolve(false)),
    snapshotTail = useRef(Promise.resolve()),
    snapshotRevision = useRef(0),
    connectionBusy = useRef(false),
    micQueue = useRef(undefined),
    mounted = useRef(true),
    generation = useRef(0),
    cleanupFault = useRef(false),
    recovery = useRef(null),
    cleanup = useRef(Promise.resolve());
  const [micBusy, setMicBusy] = useState(false),
    [background, setBackground] = useState("Chưa chạy"),
    [diagnostic, setDiagnostic] = useState("Chưa đo"),
    [diagnosticBusy, setDiagnosticBusy] = useState(false),
    [selfIdentity, setSelfIdentity] = useState("");
  function trace(event, details = {}) {
    timeline.current.push({
      at: new Date().toISOString(),
      event,
      app: appState.current,
      mic: live.current.mic,
      ...details,
    });
    if (timeline.current.length > 100) timeline.current.shift();
  }
  function beginAuth() {
    if (authBusy.current || connectionBusy.current) return false;
    interrupted.current="";recovery.current?.cancel();want(false);
    authBusy.current = true;
    setBusy(true);
    return true;
  }
  function endAuth() {
    authBusy.current = false;
    if (mounted.current) setBusy(false);
  }
  function authError(e) {
    if (e.status === 429 || e.message === "try_later")
      return "Máy chủ đang giới hạn yêu cầu. Đừng xin mã liên tục; nếu đã xác minh, dùng KẾT NỐI LẠI. Giới hạn hiện tại có thể cần chờ tới 10 phút.";
    if (
      e.message === "player_not_online" ||
      e.message === "session_expired_or_offline"
    )
      return "Hãy vào server KOW rồi bấm KẾT NỐI LẠI.";
    if (e.message === "device_not_trusted")
      return "Thiết bị này cần xác minh mã một lần.";
    return e.message;
  }
  async function api(path, body = {}, auth = false) {
    const h = { "Content-Type": "application/json" };
    if (auth) h.Authorization = `Bearer ${session.current}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch(URL + path, {
          method: "POST",
          headers: h,
          signal: controller.signal,
          body: JSON.stringify({...body,voiceProtocol:2}),
        }),
        d = await r.json().catch(() => ({}));
      trace("auth_response", { path, status: r.status });
      if (!r.ok)
        throw Object.assign(Error(d.error || `HTTP ${r.status}`), {
          status: r.status,
        });
      return d;
    } finally {
      clearTimeout(timeout);
    }
  }
  function syncOverlay(ack = false) {
    updateOverlay(
      live.current.mic,
      room.current?.state === "connected" &&
        live.current.positioned &&
        !live.current.forced &&
        monotonicNow() - live.current.lastPosition <= POSITION_TTL_MS,
      ack,
    );
  }
  function bootstrap() {
    mounted.current = true;
    let removeGuard = () => {};
    try {
      removeGuard = onIOSGuardEvent((event) => {
        if(interrupted.current&&event.epoch===interrupted.current&&["cancel_resume","resume_allowed","resume_denied"].includes(event.event)){
          interrupted.current="";
          if(event.event==="resume_allowed"&&mounted.current&&session.current&&!cleanupFault.current){
            recoverVoice("ios_audio_available");
          }else{want(false);setRecovering(false);setMsg("iOS chưa cho tiếp tục hoặc thiết bị mic đã đổi. Hãy kết nối lại.");}
          return;
        }
        if (!epoch.current || event.epoch !== epoch.current) return;
        trace("native_audio", safeNativeStatus(event));
        if (event.latched) {
          if(event.reason==="audio_interruption"){
            interrupted.current=event.epoch;
            recovery.current?.cancel();setRecovering(true);
            setMsg("Cuộc gọi tạm dừng Voice. Chờ iOS cho phép kết nối lại.");
            void requestDisconnect(false);
            return;
          }
          if (event.reason === "position_lease_expired") {
            recoverVoice(event.reason);
            return;
          }
          recovery.current?.cancel();want(false);
          nativeReady.current = false;
          micIntent.current = false;
          setMsg("iOS đã ngắt voice an toàn do gián đoạn âm thanh/vị trí. Bấm KẾT NỐI LẠI; mic sẽ giữ tắt.");
          void requestDisconnect(false);
        } else if (event.event === "capture_blocked") {
          recovery.current?.userMicOff();
          micIntent.current = false;
          void toggle(false, "audio_input_removed");
          setMsg("Thiết bị mic đã thay đổi. Mic giữ tắt; bấm để nói sau khi kiểm tra tai nghe.");
        }
      });
    } catch {
      // connect() fails with an actionable native-build error; do not pretend ready.
      queueMicrotask(() => { if (mounted.current) setBackground("Chưa có bộ bảo vệ native"); });
    }
    setOverlayAction(async (on) => {
      try {
        await toggle(on, "bubble");
      } finally {
        syncOverlay(true);
      }
    });
    setServiceFailure(() => {
      trace("native_service_stopped");
      setMsg("Dịch vụ mic chạy nền bị lỗi. Voice đã ngắt an toàn.");
      void requestDisconnect(false);
    });
    (async () => {
      try {
        try {prefsRef.current=options(JSON.parse(await AsyncStorage.getItem("kow-voice-v2")||"{}")); setPrefs(prefsRef.current);} catch { /* defaults */ }
        const i = await AsyncStorage.getItem("kow-id"),
          v = await AsyncStorage.getItem("kow-volumes"),
          t = await AsyncStorage.getItem("kow-session");
        device.current = await getDeviceKey();
        if (i) setId(i);
        if (v)
          try {
            const parsed = JSON.parse(v);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
              throw Error("invalid");
            live.current.volumes = parsed;
            setVolumes(parsed);
          } catch {
            await AsyncStorage.removeItem("kow-volumes");
          }
        if (t) {
          session.current = t;
          verifiedIdentity.current = i || "";
          try {
            setMsg("Đang khôi phục phiên...");
            await connect(await api("/api/auth/resume", {}, true), i);
            return;
          } catch (e) {
            if (!e.status) {
              setMsg("Khôi phục kết nối lỗi: " + e.message);
              return;
            }
            session.current = "";
            await AsyncStorage.removeItem("kow-session");
          }
        }
        if (i)
          try {
            setMsg("Đang kết nối để nghe...");
            await connect(
              await api("/api/auth/join", {
                alderonId: i,
              }),
              i,
            );
          } catch (e) {
            setMsg(
              e.message === "player_not_online"
                ? "Hãy vào server KOW rồi bấm KẾT NỐI LẠI."
                : e.message === "device_not_trusted"
                  ? "Thiết bị này cần xác minh mã một lần."
                  : "Tự kết nối lỗi: " + e.message,
            );
          }
      } catch (e) {
        setMsg("Khởi tạo ứng dụng lỗi: " + e.message);
      } finally {
        endAuth();
      }
    })();
    return () => {
      recovery.current?.cancel();
      clearTimeout(sendTimer.current);
      mounted.current = false;
      removeGuard();
      setServiceFailure(() => {});
      void requestDisconnect(false);
    };
  }
  async function request() {
    if (!beginAuth()) return;
    try {
      setSent(false);
      await connect(await api("/api/auth/join", { alderonId: id }), id);
    } catch (e) {
      setMsg("Kết nối: " + authError(e));
    } finally {
      endAuth();
    }
  }
  async function requestAdmin() {
    // Button callback, never invoked during render.
    // eslint-disable-next-line react-hooks/purity
    if (Date.now() < resendUntil.current || !beginAuth()) return;
    try {
      await api("/api/auth/request", { alderonId: id });
      // eslint-disable-next-line react-hooks/purity -- async button callback, not render
      resendUntil.current = Date.now() + 60000;
      setResendSeconds(60);
      setSent(true);
      setMsg("Đã gửi mã trong game.");
    } catch (e) {
      setMsg(
        e.message === "player_not_online"
          ? "ID chưa ở trong server KOW."
          : authError(e),
      );
    } finally {
      endAuth();
    }
  }
  async function verify() {
    if (!beginAuth()) return;
    try {
      device.current = device.current || (await getDeviceKey());
      const auth = await api("/api/auth/verify", {
        alderonId: id,
        code,
        deviceKey: device.current,
      });
      setSent(false);
      setCode("");
      await connect(auth, id);
    } catch (e) {
      setMsg("Kết nối lỗi: " + authError(e));
    } finally {
      endAuth();
    }
  }
  async function connect(a, identity = id) {
    if (connectionBusy.current || !mounted.current) return;
    connectionBusy.current = true;
    try {
      // Authentication succeeded independently of capture/transport setup. Retain it
      // even if permission, native service, or LiveKit subsequently fails.
      await Promise.all([
        AsyncStorage.setItem("kow-session", a.session),
        AsyncStorage.setItem("kow-id", identity || id),
      ]);
      session.current = a.session;
      verifiedIdentity.current = identity || id;
      // Listen-only never requests microphone permission or opens capture.
      await disconnect(false);
      const ticket = ++generation.current;
      const ownerEpoch = Crypto.randomUUID();
      epoch.current = ownerEpoch;
      nativeSequence.current = 0;
      nativeReady.current = false;
      const ensureCurrent = () => {
        if (!mounted.current || ticket !== generation.current)
          throw Error("Kết nối đã bị hủy");
      };
      let r;
      try {
        await step("Dịch vụ mic chạy nền", () => service(true));
        ensureCurrent();
        setBackground("Đang chuẩn bị âm thanh iOS");
        await step("Cấu hình âm thanh", () =>
          AudioSession.configureAudio({
            android: {
              preferredOutputList: [
                "bluetooth",
                "headset",
                "speaker",
                "earpiece",
              ],
              audioTypeOptions: AndroidAudioTypePresets.communication,
            },
            ios: { defaultOutput: "speaker" },
          }),
        );
        // registerGlobals owns iOS AVAudioSession through the native audio engine.
        // Do not introduce a competing manual start/stop activation owner.
        await step("Bảo vệ âm thanh iOS", () => iosPrepare(ownerEpoch));
        ensureCurrent();
        r = new Room({ adaptiveStream: true, dynacast: true,
          audioCaptureDefaults:captureOptions,publishDefaults: { dtx:true,red:true,stopMicTrackOnMute: true } });
        room.current = r;
        r.on(RoomEvent.ConnectionQualityChanged,(q,p)=>{if(room.current===r&&p?.isLocal)setQuality(String(q));});
        r.on(RoomEvent.TrackPublished, () => subs(last.current));
        r.on(RoomEvent.TrackSubscribed, () => subs(last.current));
        r.on(RoomEvent.TrackSubscriptionFailed, () =>
          setMsg("Không nhận được luồng âm thanh. Bấm CHẨN ĐOÁN ÂM THANH."),
        );
        r.on(RoomEvent.ActiveSpeakersChanged, (s) =>
          setTalking(new Set(s.map((x) => playerId(x.identity)))),
        );
        r.on(RoomEvent.Reconnecting, () => {
          if (room.current === r) {
            trace("room_reconnecting");
            setConnected(false);
            setMsg("Voice đang kết nối lại...");
            clearPosition();
            recoverVoice("room_reconnecting");
          }
        });
        r.on(RoomEvent.Reconnected, () => {
          if (room.current === r) {
            trace("room_reconnected");
            setConnected(true);
            proximity(session.current);
            setMsg("Đã nối lại · chờ vị trí mới.");
          }
        });
        r.on(RoomEvent.Disconnected, (reason) => {
          if (room.current === r) {
            trace("room_disconnected");
            if ([DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.DUPLICATE_IDENTITY,
                 DisconnectReason.ROOM_DELETED, DisconnectReason.JOIN_FAILURE].includes(reason)) {
              recovery.current?.cancel();want(false);
              setMsg("Phiên voice đã bị ngắt hoặc thay thế. Không tự kết nối lại.");
              void requestDisconnect(false);
            } else recoverVoice("room_disconnected");
          }
        });
        await step("Kết nối phòng voice", () =>
          r.connect(a.livekitUrl, a.livekitToken, { autoSubscribe: false }),
        );
        ensureCurrent();
        await iosStart(ownerEpoch);
        ensureCurrent();
        // Never publish live microphone audio before the user's first explicit toggle.
        authorize(r,[],true);
        setMic(false);
        live.current.mic = false;
        await step("Lưu phiên thiết bị", () =>
          Promise.all([
            AsyncStorage.setItem("kow-session", a.session),
            AsyncStorage.setItem("kow-id", identity || id),
          ]),
        );
        ensureCurrent();
        session.current = a.session;
        setSelfIdentity(playerId(r.localParticipant.identity));
        setRecovering(false);
        setAdmin(!!a.admin);
        setConnected(true);
        setBackground("Chờ vị trí mới · mic tắt");
        if (!mounted.current) {
          await disconnect(false);
          return;
        }
        proximity(a.session);
        trace("room_connected");
        setMsg("Đã kết nối · chờ vị trí nhân vật.");
      } catch (e) {
        await disconnect(false);
        throw e;
      }
    } finally {
      connectionBusy.current = false;
    }
  }
  function proximity(token) {
    ws.current?.stop();
    const ownerEpoch = epoch.current;
    const channel = createPositionChannel({
      url: `${URL.replace(/^http/, "ws")}/api/proximity?v=2&token=${encodeURIComponent(token)}`,
      socket: url => new WebSocket(url),
      configure:s=>sendOptions(s,prefsRef.current),
      pong: ms => { if (ws.current === channel) setPing(`${Math.round(ms)} ms`); },
      invalid: reason => {
        if (ws.current !== channel) return;
        trace(reason);
        clearPosition();
        if(desired.current)recovery.current?.remember(true);
        if(micIntent.current||live.current.mic)void toggle(false,"channel_gap");
      },
      terminal: (reason, revoke) => {
        if (ws.current !== channel) return;
        setMsg(revoke ? "Phiên voice đã bị thu hồi. Cần xác minh/kết nối lại." : "Mất dữ liệu vị trí mới. Voice đã ngắt an toàn; bấm KẾT NỐI LẠI.");
        if (revoke) {
          recovery.current?.cancel();
          void requestDisconnect(true);
        } else recoverVoice(reason);
      },
      snapshot: (d, at) => {
        if (ws.current !== channel || epoch.current !== ownerEpoch) return;
        const ready=frameMatches(d,prefsRef.current);
        setGroupState(d.groupState||"waiting");
        if(!ready)authorize(room.current,[]);
        if(!ready)d={...d,positioned:false,nearby:[]};
        live.current.forced = d.forcedMuted;
        if (!d.positioned) clearPosition();
        const frameRevision = ++snapshotRevision.current;
        if (d.forcedMuted || !d.positioned) {
          if(d.forcedMuted){want(false);recovery.current?.userMicOff();}
          else if(desired.current)recovery.current?.remember(true);
          const wasEnabled = micIntent.current || live.current.mic;
          micIntent.current = false;
          if (wasEnabled) void toggle(false, d.forcedMuted ? "moderation" : "no_position");
        }
        snapshotTail.current = snapshotTail.current.catch(() => {}).then(async () => {
          if (ws.current !== channel || epoch.current !== ownerEpoch || frameRevision !== snapshotRevision.current) return;
          if (monotonicNow() - at > POSITION_TTL_MS) throw Error("stale_delivery");
          await iosRenew(ownerEpoch, ++nativeSequence.current, micIntent.current && d.positioned && !d.forcedMuted);
          if (ws.current !== channel || epoch.current !== ownerEpoch || frameRevision !== snapshotRevision.current) return;
          if (monotonicNow() - at > POSITION_TTL_MS) throw Error("stale_native_ack");
          if(d.positioned&&!frameMatches(d,prefsRef.current))return;
          authorize(room.current,d.positioned?d.audience:[]);
          nativeReady.current = true;
          live.current.lastPosition = at;
          live.current.positioned = d.positioned;
          live.current.forced = d.forcedMuted;
          setPositioned(d.positioned);
          last.current = d.positioned ? d.nearby : [];
          setNearby(last.current);
          subs(last.current);
          if (recovery.current?.fresh(d)&&desired.current) void toggle(true, "transport_recovered");
          setBackground(live.current.mic ? "Native iOS · mic bật" : "Native iOS · mic tắt");
          if(!d.positioned)setMsg(d.voiceProtocol!==2?"Máy chủ chưa hỗ trợ Voice 2.0.":d.groupState==="verify"?"Ngắt Voice và xác minh bằng mã trong game để vào bầy.":"Chờ nhân vật · tạm dừng truyền âm thanh.");
          else if(d.forcedMuted)setMsg("Quản trị viên đã tắt mic.");
          else if(!desired.current&&!live.current.mic)setMsg("Đã kết nối · mic đang tắt.");
        }).catch(() => {
          if (epoch.current === ownerEpoch) {
            setMsg("Bảo vệ âm thanh đã ngắt phiên cũ. Bấm KẾT NỐI LẠI.");
            recoverVoice("position_native_ack_failed");
          }
        });
      },
    });
    ws.current = channel;
    channel.start();
  }
  function clearPosition() {
      authorize(room.current,[]);
      snapshotRevision.current++;
      nativeReady.current = false;
      live.current.lastPosition = 0;
      live.current.positioned = false;
      last.current = [];
      subs([]);
      setNearby([]);
      setPositioned(false);
  }
  function subs(list) {
    const active = members(list);
    for (const person of room.current?.remoteParticipants.values() || [])
      for (const pub of person.audioTrackPublications.values()) {
        pub.track?.setVolume(
          listenerGain(
            playerId(person.identity),
            list,
            live.current.volumes,
            live.current.master,
          ),
        );
        updateSubscription(pub,active.has(person.identity));
      }
  }
  async function toggle(on, reason = "user") {
    if(reason==="bubble"&&prefsRef.current.hold&&on)return;
    if(reason==="user"||reason==="bubble"||reason==="moderation"||reason==="audio_input_removed")want(on&&!prefsRef.current.hold);
    if(on&&prefsRef.current.hold&&!held.current)return;
    if (!on && (reason === "user" || reason === "bubble")) recovery.current?.userMicOff();
    if (!room.current) return;
    const ownerEpoch = epoch.current, ownerRoom = room.current;
    const revision = ++micRevision.current;
    micIntent.current = on;
    trace("mic_request", { on, reason });
    setMicBusy(true);
    try {
      const job = toggleTail.current.catch(() => {}).then(async () => {
        if (epoch.current !== ownerEpoch || room.current !== ownerRoom) return false;
        const wanted = on && micIntent.current && revision === micRevision.current;
        const allowed = wanted && nativeReady.current && live.current.positioned && !live.current.forced &&
          monotonicNow() - live.current.lastPosition <= POSITION_TTL_MS;
        if (allowed && !(await permission())) {
          want(false);
          setMsg("Chưa cấp quyền mic. Bạn vẫn nghe được voice.");
          return false;
        }
        if (epoch.current !== ownerEpoch || room.current !== ownerRoom) return false;
        const stillAllowed = allowed && micIntent.current && revision === micRevision.current &&
          nativeReady.current && live.current.positioned && !live.current.forced &&
          monotonicNow() - live.current.lastPosition <= POSITION_TTL_MS;
        await iosCapture(ownerEpoch, stillAllowed);
        if (epoch.current !== ownerEpoch || room.current !== ownerRoom) return false;
        return !!(await micQueue.current(stillAllowed,captureOptions));
      });
      toggleTail.current = job;
      const actual = await job;
      if (epoch.current !== ownerEpoch || revision !== micRevision.current) return;
      if (!actual) micIntent.current = false;
      trace("mic_result", { on: !!actual, reason });
      setMsg(
        actual
          ? "Mic đã bật. Hãy nói để kiểm tra tín hiệu."
          : on
            ? "Chưa thể bật mic: kiểm tra vị trí hoặc quyền voice."
            : "Mic đã tắt.",
      );
    } catch {
      if (epoch.current !== ownerEpoch) return;
      micIntent.current = false;
      if (await requestDisconnect(false)) {
        setMsg(
          "Không mở được microphone. Hãy kết nối lại và kiểm tra quyền mic.",
        );
      }
    } finally {
      if (mounted.current && revision === micRevision.current) setMicBusy(false);
    }
  }
  async function disconnect(clear = true) {
    held.current=false;
    if(clear){interrupted.current="";want(false);setRecovering(false);}
    generation.current++;
    snapshotRevision.current++;
    const oldEpoch = epoch.current;
    epoch.current = "";
    nativeReady.current = false;
    micIntent.current = false;
    micRevision.current++;
    const oldWs = ws.current,
      oldRoom = room.current;
    ws.current = null;
    room.current = null;
    last.current = [];
    live.current.mic = false;
    live.current.lastPosition = 0;
    live.current.positioned = false;
    try { oldWs?.stop(); } catch { cleanupFault.current = true; }
    try { oldRoom?.removeAllListeners(); } catch { cleanupFault.current = true; }
    if (mounted.current) {
      setConnected(false);
      setMic(false);
      setMicBusy(false);
      setNearby([]);
      setPositioned(false);
      setTalking(new Set());
      setAdmin(false);
      setBackground("Đã dừng");
      setPing("--");
    }
    cleanup.current = cleanup.current
      .catch(() => {})
      .then(async () => {
        try {
          try {
            await iosStop(oldEpoch);
          } finally {
            try {
              await oldRoom?.disconnect();
            } finally {
              await service(false);
            }
          }
        } catch {
          // Do not open a new epoch after an uncertain media teardown. A later
          // disconnect with empty refs cannot prove the old native media stopped.
          cleanupFault.current = true;
          throw Error("Chưa xác nhận đã dừng âm thanh. Hãy đóng hẳn app rồi mở lại.");
        }
      });
    if (clear) session.current = "";
    // Observe both promises immediately, even if storage fails before native stop.
    await Promise.all([
      cleanup.current,
      clear ? Promise.resolve().then(() => AsyncStorage.removeItem("kow-session")) : Promise.resolve(),
    ]);
    if (cleanupFault.current)
      throw Error("Chưa xác nhận đã dừng âm thanh. Hãy đóng hẳn app rồi mở lại.");
  }
  function requestDisconnect(clear = true) {
    if (clear) recovery.current?.cancel();
    const pending = disconnect(clear);
    const ticket = generation.current;
    // Event/UI callbacks must not leave an unhandled cleanup rejection. connect()
    // still awaits disconnect() directly and refuses uncertain native cleanup.
    return pending.then(() => mounted.current && ticket === generation.current, () => {
      if (mounted.current && ticket === generation.current)
        setMsg("Chưa hoàn tất ngắt voice. Hãy đóng hẳn app rồi mở lại trước khi kết nối.");
      return false;
    });
  }
  function recoverVoice(reason) {
    if (!mounted.current || cleanupFault.current || interrupted.current || !session.current) return;
    trace("auto_recovery_requested", { reason });
    setRecovering(true);
    recovery.current?.request(reason, desired.current);
    setMsg("Voice bị gián đoạn. Đang tự nối lại; mic chờ vị trí mới.");
    // Native stop closes capture and receive before any new authenticated epoch.
    if (room.current || epoch.current) void requestDisconnect(false);
  }
  async function volume(pid, val) {
    const n = { ...live.current.volumes, [pid]: val };
    live.current.volumes = n;
    setVolumes(n);
    subs(last.current);
    try {
      await AsyncStorage.setItem("kow-volumes", JSON.stringify(n));
    } catch {
      setMsg("Chưa lưu được âm lượng vào thiết bị.");
    }
  }
  async function reconnect() {
    recovery.current?.cancel();
    if (!beginAuth()) return;
    try {
      device.current = device.current || (await getDeviceKey());
      if (session.current && verifiedIdentity.current === id) {
        let auth;
        try {
          auth = await api("/api/auth/resume", {}, true);
        } catch (e) {
          if (e.status !== 401) throw e;
        }
        if (auth) {
          await connect(auth, id);
          return;
        }
      }
      await connect(
        await api("/api/auth/join", {
          alderonId: id,
        }),
        id,
      );
    } catch (e) {
      setMsg("Kết nối lại: " + authError(e));
    } finally {
      endAuth();
    }
  }
  async function diagnose() {
    setDiagnosticBusy(true);
    try {
      const data = scrubAudioReport(await audioDiagnostics(room.current));
      const report = JSON.stringify(
        {
          ...buildInfo,
          ...data,
          background,
          positioned,
          nearby: last.current.length,
          master: live.current.master,
          native: await iosStatus().then(safeNativeStatus).catch(() => ({
            error: "native_status_failed",
          })),
          appState: appState.current,
          positionAgeMs: live.current.lastPosition ? monotonicNow() - live.current.lastPosition : null,
          timeline: timeline.current.slice(),
        },
        null,
        2,
      );
      setDiagnostic(report);
      await Share.share({ message: report, title: "Chẩn đoán KOW Voice" });
    } catch {
      setDiagnostic("Không lấy được chẩn đoán.");
    } finally {
      setDiagnosticBusy(false);
    }
  }
  async function moderate(action) {
    try {
      await api(
        "/api/admin/moderate",
        { alderonId: target, action, minutes: Number(minutes || 10) },
        true,
      );
      Alert.alert("KOW Voice", "Đã thực hiện thao tác.");
    } catch (e) {
      Alert.alert("Lỗi", e.message);
    }
  }
  useEffect(() => {
    recovery.current = createVoiceRecovery({
      persistent:true,
      exhausted: () => {setRecovering(false);want(false);setMsg("Phiên đã hết hạn hoặc bị thu hồi. Hãy kết nối lại.");},
      attempt: async (_reason, current) => {
        if (cleanupFault.current) throw Object.assign(Error("cleanup_failed"), { terminal: true });
        if (authBusy.current || connectionBusy.current) throw Error("connection_busy");
        await cleanup.current;
        if(!current())return;
        if (!mounted.current || !session.current || !verifiedIdentity.current) {
          throw Object.assign(Error("no_verified_session"), { terminal: true });
        }
        authBusy.current = true;
        setBusy(true);
        try {
          const auth = await api("/api/auth/resume", {}, true);
          if (!current() || !mounted.current) return;
          await connect(auth, verifiedIdentity.current);
          if (!current()) await requestDisconnect(false);
        } finally { endAuth(); }
      },
    });
    micQueue.current = microphoneQueue(
      () => room.current,
      () =>
        room.current?.state !== "connected" ||
        !nativeReady.current || !micIntent.current ||
        live.current.forced ||
        !live.current.positioned ||
        monotonicNow() - live.current.lastPosition > POSITION_TTL_MS,
      (on) => {
        live.current.mic = on;
        if (mounted.current) setMic(on);
      },
    );
    return bootstrap();
    // One lifecycle owner. Async callbacks use refs; restored ID is passed explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const appEvents = AppState.addEventListener("change", (state) => {
      appState.current = state;
      trace("app_state");
      // Never re-arm a native latch automatically. Probe it before foreground use;
      // a paused JS thread cannot make an old lease fresh by replaying callbacks.
      const ownerEpoch = epoch.current;
      if (state === "active" && ownerEpoch) {
        void iosStatus().then(status => {
          if (epoch.current !== ownerEpoch) return;
          if (status.epoch !== ownerEpoch || status.latched || !status.ready ||
              monotonicNow() - live.current.lastPosition > POSITION_TTL_MS) {
            if (status.reason === "position_lease_expired" || !status.latched) recoverVoice("foreground_stale_position");
            else {
              recovery.current?.cancel();
              void requestDisconnect(false);
            }
          }
        }).catch(() => { if (epoch.current === ownerEpoch) void requestDisconnect(false); });
      }
    });
    let previousTick = monotonicNow(),
      nextSample = 0;
    const t = setInterval(() => {
      const now = monotonicNow(),
        gap = now - previousTick;
      previousTick = now;
      syncOverlay();
      setResendSeconds(
        Math.max(0, Math.ceil((resendUntil.current - Date.now()) / 1000)),
      );
      if (room.current && gap > 2500) trace("timer_gap", { gapMs: gap });
      if (now - live.current.lastPosition > POSITION_TTL_MS) {
        last.current = [];
        subs([]);
        setNearby([]);
        setPositioned(false);
        live.current.positioned = false;
        if (live.current.mic) recoverVoice("stale_position");
      }
      if (room.current && now >= nextSample && !sampling.current) {
        nextSample = now + (prefsRef.current.eco ? 60000 : 10000);
        sampling.current = true;
        const current = room.current;
        void Promise.all([audioDiagnostics(current), iosStatus()])
          .then(([audio, native]) => {
            if (current !== room.current) return;
            trace("audio_sample", {
              native: safeNativeStatus(native),
              state: audio.state,
              positionAgeMs: live.current.lastPosition ? monotonicNow() - live.current.lastPosition : null,
              // Outgoing counters suffice for background regression; no other users' IDs.
              outgoing: audio.tracks
                .filter((t) => t.direction === "out")
                .map(({ bytes, packets, energy, muted, enabled, ready }) => ({
                  bytes,
                  packets,
                  energy,
                  muted,
                  enabled,
                  ready,
                })),
            });
          })
          .catch(() => trace("sample_failed"))
          .finally(() => {
            sampling.current = false;
          });
      }
    }, 1000);
    return () => {
      clearInterval(t);
      appEvents.remove();
    };
    // Lifecycle owner uses refs for changing mic/room/position values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function bubble(show) {
    try {
      syncOverlay();
      const done = await showOverlay(show);
      setMsg(
        done
          ? show
            ? "Đã mở bong bóng. Kéo MIC để di chuyển; + để mở menu."
            : "Đã ẩn bong bóng; voice vẫn hoạt động."
          : "Cho phép KOW Voice hiển thị trên ứng dụng khác, quay lại rồi bấm HIỆN BONG BÓNG.",
      );
    } catch (e) {
      setMsg(e.message);
    }
  }
  return (
    <SafeAreaView style={st.safe}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={st.page}>
        <Text style={st.logo}>
          KOW <Text style={st.green}>VOICE</Text>
        </Text>
        <Text style={st.sub}>Mic khoảng cách · Android + iOS + PC</Text>
        <Card title="Kết nối máy chủ">
          <Label t="Alderon ID" />
          <TextInput
            style={st.input}
            value={id}
            editable={!connected && !busy}
            onChangeText={(v) => setId(fmt(v))}
            placeholder="000-000-000"
            placeholderTextColor="#647386"
            keyboardType="number-pad"
          />
          <Button
            t="KẾT NỐI ĐỂ NGHE"
            disabled={busy || connected}
            onPress={request}
          />
          <Button
            t={
              resendSeconds
                ? `GỬI LẠI MÃ SAU ${resendSeconds}s`
                : "XÁC MINH BẦY / QUẢN TRỊ"
            }
            disabled={busy || connected || resendSeconds > 0}
            onPress={requestAdmin}
          />
          <Button
            t="KẾT NỐI LẠI"
            disabled={busy || connected}
            onPress={reconnect}
          />
          {sent && !connected && (
            <>
              <Label t="Mã xác nhận" />
              <TextInput
                style={st.input}
                value={code}
                onChangeText={setCode}
                maxLength={6}
                keyboardType="number-pad"
                placeholder="6 chữ số"
                placeholderTextColor="#647386"
              />
              <Button t="KẾT NỐI MIC" disabled={busy} onPress={verify} />
            </>
          )}
          <Text style={st.message}>{msg}</Text>
          {(connected||wanted||recovering) && (
            <Button
              t="NGẮT VOICE"
              onPress={() => {
                void requestDisconnect(true);
              }}
            />
          )}
        </Card>
        <VoiceControls prefs={prefs} change={changePrefs} state={groupState} quality={quality}/>
        <Card title="Trạng thái mic">
          {Platform.OS === "ios" && (
            <Text style={st.muted}>
              Bật mic một lần để tự nói lại khi vào nhân vật mới. Chờ vị trí sẽ tạm ngừng truyền âm thanh. Sau cuộc gọi, mic chỉ tự nối khi iOS cho phép. Đổi tai nghe có thể cần bật lại mic.
            </Text>
          )}
          {Platform.OS === "android" && (
            <>
              <Button
                t="HIỆN BONG BÓNG MIC"
                disabled={!connected}
                onPress={() => bubble(true)}
              />
              <Button
                t="ẨN BONG BÓNG (VẪN GIỮ VOICE)"
                disabled={!connected}
                onPress={() => bubble(false)}
              />
              <Text style={st.muted}>
                Xanh: mic bật · Xám: mic tắt · Vàng: chờ kết nối/vị trí. Bong
                bóng không ngăn game bị mất kết nối.
              </Text>
            </>
          )}
          <TouchableOpacity
            disabled={(!connected||!positioned)&&!wanted}
            onPress={prefs.hold?undefined:()=>toggle(!wanted&&!mic)}
            onPressIn={prefs.hold?()=>{held.current=true;void toggle(true);}:undefined}
            onPressOut={prefs.hold?()=>{held.current=false;void toggle(false);}:undefined}
            style={[st.mic, mic && st.micOn]}
          >
            <Text style={st.micIcon}>🎙️</Text>
            <Text style={st.micText}>
              {micBusy
                ? "ĐANG XỬ LÝ"
                : connected && !positioned
                  ? (wanted?"CHỜ NHÂN VẬT · BẤM ĐỂ TẮT":"ĐANG CHỜ VỊ TRÍ")
                  : mic
                    ? "MIC ĐANG BẬT"
                    : prefs.hold?"GIỮ ĐỂ NÓI":wanted?"ĐANG CHỜ · BẤM ĐỂ TẮT":"BẤM ĐỂ BẬT MIC"}
            </Text>
          </TouchableOpacity>
          <Info
            l="Tín hiệu giọng nói"
            v={
              !mic
                ? "Mic đang tắt"
                : talking.has(selfIdentity)
                  ? "Phát hiện đang nói"
                  : "Chưa nhận thấy tiếng"
            }
          />
          <Info
            l="Vị trí"
            v={
              positioned
                ? "Đã xác định"
                : connected
                  ? "Đang chờ"
                  : "Chưa kết nối"
            }
          />
          <Info l="Mic chạy nền" v={background} />
          <Info l="Ping kênh vị trí" v={ping} />
          <Info l="Người nghe được" v={String(nearby.length)} />
          <Label t={`Âm lượng tổng: ${master}%`} />
          <Volume
            value={master}
            change={(v) => {
              live.current.master = v;
              setMaster(v);
              subs(last.current);
            }}
          />
          <Button
            t="CHẨN ĐOÁN ÂM THANH"
            disabled={diagnosticBusy}
            onPress={diagnose}
          />
          <Text selectable style={st.muted}>
            {diagnostic}
          </Text>
        </Card>
        <Card title="Người trong kênh">
          {!nearby.length ? (
            <Text style={st.muted}>Chưa có người chơi ở gần</Text>
          ) : (
            nearby.map((p) => (
              <View
                key={p.id}
                style={[st.person, talking.has(p.id) && st.speaking]}
              >
                <View style={st.row}>
                  <Text style={st.name}>
                    {talking.has(p.id) ? "🔊 " : "🔈 "}
                    {p.name || "Người chơi"}
                    {`\n`}
                    <Text style={st.pid}>{fmt(p.id)}</Text>
                  </Text>
                  <Text style={st.dist}>{p.group?"Bầy · ":""}{p.distance.toFixed(1)} m</Text>
                </View>
                <Button t={volumes[p.id]===0?"MỞ TIẾNG":"TẮT TIẾNG"} disabled={false} onPress={()=>volume(p.id,volumes[p.id]===0?100:0)}/>
                <Label t={`Âm lượng: ${volumes[p.id] ?? 100}%`} />
                <Volume
                  value={volumes[p.id] ?? 100}
                  change={(v) => volume(p.id, v)}
                />
              </View>
            ))
          )}
        </Card>
        {admin && (
          <Card title="Quản lý Voice">
            <TextInput
              style={st.input}
              value={target}
              onChangeText={(v) => setTarget(fmt(v))}
              placeholder="Alderon ID cần xử lý"
              placeholderTextColor="#647386"
            />
            <TextInput
              style={st.input}
              value={minutes}
              onChangeText={setMinutes}
              keyboardType="number-pad"
              placeholder="Số phút"
              placeholderTextColor="#647386"
            />
            <View style={st.actions}>
              {[
                ["Tắt mic", "mute"],
                ["Ngắt", "disconnect"],
                ["Cấm voice", "ban"],
                ["Gỡ phạt", "clear"],
                ["Thu hồi thiết bị", "revoke"],
              ].map((x) => (
                <Button
                  key={x[1]}
                  small
                  t={x[0]}
                  onPress={() => moderate(x[1])}
                />
              ))}
            </View>
          </Card>
        )}
        <Text style={st.footer}>
          KOW Voice {buildInfo.version} · 100–1.000 m · Tự lưu phạm vi và kênh
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}
function Card({ title, children }) {
  return (
    <View style={st.card}>
      <Text style={st.heading}>{title}</Text>
      {children}
    </View>
  );
}
function Label({ t }) {
  return <Text style={st.label}>{t}</Text>;
}
function Info({ l, v }) {
  return (
    <View style={st.info}>
      <Text style={st.muted}>{l}</Text>
      <Text style={st.infoV}>{v}</Text>
    </View>
  );
}
function Button({ t, onPress, disabled = false, small = false }) {
  return (
    <TouchableOpacity
      disabled={disabled}
      onPress={onPress}
      style={[st.button, small && st.small, disabled && st.disabled]}
    >
      <Text style={st.buttonT}>{t}</Text>
    </TouchableOpacity>
  );
}
function Volume({ value, change }) {
  return (
    <View style={st.volume}>
      {[0, 25, 50, 75, 100].map((v) => (
        <TouchableOpacity
          key={v}
          onPress={() => change(v)}
          style={[st.dot, value >= v && st.active]}
        >
          <Text style={st.dotT}>{v}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
const st = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#071019" },
  page: { padding: 18, gap: 14 },
  logo: { color: "#fff", fontSize: 31, fontWeight: "900" },
  green: { color: "#55d8a5" },
  sub: { color: "#91a0b3", marginTop: -10 },
  card: {
    backgroundColor: "#121923",
    borderColor: "#253647",
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
  },
  heading: { color: "#fff", fontWeight: "800", fontSize: 18, marginBottom: 14 },
  label: {
    color: "#91a0b3",
    fontSize: 12,
    fontWeight: "700",
    marginTop: 10,
    marginBottom: 6,
  },
  input: {
    backgroundColor: "#0c121a",
    borderColor: "#304154",
    borderWidth: 1,
    borderRadius: 10,
    padding: 13,
    color: "#fff",
    fontSize: 16,
    marginBottom: 8,
  },
  button: {
    backgroundColor: "#42b989",
    borderRadius: 10,
    padding: 14,
    alignItems: "center",
    marginTop: 10,
  },
  small: { width: "48%" },
  disabled: { opacity: 0.4 },
  buttonT: { color: "#fff", fontWeight: "800" },
  message: { color: "#aeb9c6", marginTop: 12 },
  mic: {
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: "#1d2936",
    borderColor: "#314253",
    borderWidth: 2,
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  micOn: { backgroundColor: "#238c68", borderColor: "#55d8a5" },
  micIcon: { fontSize: 45 },
  micText: { color: "#fff", fontWeight: "800" },
  info: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 11,
    borderBottomColor: "#25313e",
    borderBottomWidth: 1,
  },
  muted: { color: "#8493a6" },
  infoV: { color: "#fff", fontWeight: "800" },
  person: {
    paddingVertical: 12,
    borderBottomColor: "#25313e",
    borderBottomWidth: 1,
  },
  speaking: {
    backgroundColor: "#15372e",
    paddingHorizontal: 8,
    borderRadius: 9,
  },
  row: { flexDirection: "row", justifyContent: "space-between" },
  name: { color: "#fff", fontWeight: "700" },
  pid: { color: "#8493a6", fontSize: 11 },
  dist: { color: "#55d8a5", fontWeight: "800" },
  volume: { flexDirection: "row", justifyContent: "space-between" },
  dot: {
    width: 48,
    height: 34,
    borderRadius: 8,
    backgroundColor: "#263646",
    alignItems: "center",
    justifyContent: "center",
  },
  active: { backgroundColor: "#238c68" },
  dotT: { color: "#fff", fontSize: 11 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  footer: { textAlign: "center", color: "#8493a6", margin: 12, fontSize: 12 },
});
