// Pure, portable policy. No native APIs, credentials or production calls.
export const POSITION_TTL_MS = 3000;
export const monotonicNow = () => performance.now();

export function parsePositionSnapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { positioned, online, nearby, forcedMuted = false, sourceStale = false } = value;
  if (
    (value.type !== undefined && value.type !== "position") ||
    typeof positioned !== "boolean" || typeof online !== "boolean" ||
    typeof forcedMuted !== "boolean" || !Array.isArray(nearby) || nearby.length > 300 ||
    typeof sourceStale !== "boolean" || (sourceStale && positioned) ||
    (positioned && (!online || typeof value.forcedMuted !== "boolean")) ||
    (!positioned && nearby.length !== 0)
  ) return null;
  const peers = [], seen = new Set();
  for (const p of nearby) {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !/^(?:\d{9}|\d{3}-\d{3}-\d{3})$/.test(p.id) ||
        seen.has(p.id) || typeof p.name !== "string" || p.name.length > 200 ||
        !Number.isFinite(p.distance) || p.distance < 0 ||
        !Number.isFinite(p.volume) || p.volume < 0 || p.volume > 1) return null;
    seen.add(p.id);
    if (p.rtc!==undefined&&p.rtc!==p.id&&p.rtc!=="g"+p.id)return null;
    peers.push({ id: p.id, name: p.name, distance: p.distance, volume: p.volume,rtc:p.rtc||p.id,group:p.group===true });
  }
  const {voiceProtocol,settings,groupState,audience}=value;
  if(voiceProtocol===2&&(!Array.isArray(audience)||audience.length>1000||audience.some(id=>typeof id!=="string"||!/^g?\d{9}$/.test(id))))return null;
  return { positioned, online, forcedMuted, sourceStale, nearby: peers,voiceProtocol,settings,groupState,audience };
}

export function retryDelay(attempt, random = Math.random) {
  return Math.round(Math.min(15000, 1000 * 2 ** Math.min(4, Math.max(0, attempt))) *
    (0.8 + Math.max(0, Math.min(1, random())) * 0.4));
}

// Fresh socket + challenge/pong fence discards queued frames from before a resume.
// Existing backend echoes ping.at unchanged, so no backend/protocol update is needed.
export function createPositionChannel({
  url, socket, snapshot, invalid, terminal, configure=(_s)=>{}, pong = (_ms) => {},
  now = monotonicNow, random = Math.random,
  schedule = setTimeout, cancel = clearTimeout,
}) {
  let current, retry, probe, stopped = true, attempt = 0, sequence = 0;
  let lastDelivery = null;
  const detach = () => {
    const old = current;
    current = undefined;
    cancel(probe);
    if (old) { old.onopen = old.onmessage = old.onclose = old.onerror = null; old.close(); }
  };
  const halt = (reason, revoke = false) => {
    if (stopped) return;
    stopped = true;
    cancel(retry);
    detach();
    if(!revoke)invalid(reason);
    terminal(reason, revoke);
  };
  const retryOrHalt = (reason) => {
    detach();
    invalid(reason);
    if (stopped) return;
    if (++attempt > 5) return halt("position_retry_exhausted");
    retry = schedule(open, retryDelay(attempt - 1, random));
  };
  function open() {
    if (stopped) return;
    cancel(retry);
    detach();
    let s;
    try { s = socket(url); } catch { retryOrHalt("position_open_failed"); return; }
    current = s;
    let ready = false, sentAt = 0;
    const challenge = `kow-${++sequence}-${random().toString(36).slice(2)}`;
    // Also bounds sockets that never fire onopen.
    probe = schedule(() => { if (current === s) retryOrHalt("position_handshake_timeout"); }, 3000);
    s.onopen = () => {
      if (stopped || current !== s) return;
      sentAt = now();
      try { configure(s);s.send(JSON.stringify({ type: "ping", at: challenge })); }
      catch { retryOrHalt("position_send_failed"); }
    };
    s.onmessage = (event) => {
      if (stopped || current !== s) return;
      let data;
      try {
        if (typeof event.data !== "string" || event.data.length > 100000) throw Error();
        data = JSON.parse(event.data);
      } catch { retryOrHalt("invalid_position"); return; }
      if (data?.type === "pong") {
        if (!ready && data.at === challenge && now() - sentAt <= POSITION_TTL_MS) {
          ready = true;
          cancel(probe);
          // A pong alone never authorizes media or renews the native deadline.
          probe = schedule(() => { if (current === s) retryOrHalt("position_snapshot_timeout"); }, 3000);
          pong(Math.max(0, now() - sentAt));
        }
        return;
      }
      if (!ready) return;
      const frame = parsePositionSnapshot(data);
      if (!frame) { retryOrHalt("invalid_position"); return; }
      const at = now();
      if (lastDelivery !== null && at - lastDelivery > POSITION_TTL_MS) {
        halt("position_delivery_gap");
        return;
      }
      lastDelivery = at;
      attempt = 0;
      cancel(probe);
      // Bound no-more-messages in JS too; native watchdog handles JS suspension.
      probe = schedule(() => { if (current === s) halt("stale_position"); }, POSITION_TTL_MS);
      snapshot(frame, at);
    };
    s.onclose = (event) => {
      if (stopped || current !== s) return;
      if (event.code >= 4000) halt("position_revoked", true);
      else retryOrHalt("position_socket_closed");
    };
    s.onerror = () => { if (!stopped && current === s) retryOrHalt("position_socket_error"); };
  }
  return {
    start() {
      if (!stopped) return;
      stopped = false; attempt = 0; lastDelivery = null;
      open();
    },
    stop() { stopped = true; cancel(retry); detach(); },
    settings(_prefs){if(!stopped&&current)configure(current);},
    isCurrent() { return !stopped; },
  };
}

export function scrubAudioReport(audio) {
  const numeric = ["bytes", "packets", "lost", "jitter", "energy", "level", "roundTripTime"];
  return {
    state: ["connected", "connecting", "reconnecting", "disconnected", "signalReconnecting"].includes(audio?.state)
      ? audio.state : "unknown",
    tracks: (Array.isArray(audio?.tracks) ? audio.tracks : []).slice(0, 16).map(t => {
      const clean = { direction: t.direction === "in" ? "in" : "out" };
      for (const k of numeric) if (Number.isFinite(t[k])) clean[k] = t[k];
      for (const k of ["muted", "subscribed", "enabled"]) if (typeof t[k] === "boolean") clean[k] = t[k];
      if (["live", "ended"].includes(t.ready)) clean.ready = t.ready;
      if (t.statsError) clean.statsError = "stats_unavailable";
      return clean;
    }),
  };
}
