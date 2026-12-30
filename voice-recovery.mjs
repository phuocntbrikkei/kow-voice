// Recovery with capped backoff only for transport/position loss, never moderation/audio interruption.
export function createVoiceRecovery({ attempt, exhausted, persistent=false, schedule = setTimeout, cancel = clearTimeout }) {
  let ticket = 0, timer, running = false, attempts = 0, intent = false, queuedReason;
  const stop = () => { ticket++; cancel(timer); timer = undefined; intent = false; attempts = 0; queuedReason = undefined; };
  function enqueue(reason) {
    if (timer || running) return;
    if (!persistent&&attempts >= 5) { intent = false; exhausted(); return; }
    const owner = ticket;
    timer = schedule(async () => {
      timer = undefined;
      if (owner !== ticket) return;
      running = true; attempts++;
      let retry = false;
      try { await attempt(reason, () => owner === ticket); }
      catch (error) {
        if (owner === ticket) {
          if ([401,403].includes(error?.status) || (!persistent&&error?.status===404) || error?.terminal) {stop(); if(persistent)exhausted();}
          else retry = true;
        }
      } finally {
        running = false;
        if (owner === ticket && (retry || queuedReason)) {
          const next = queuedReason || reason;
          queuedReason = undefined;
          enqueue(next);
        }
      }
    }, Math.min(persistent?30000:15000, 1000 * 2 ** Math.min(5,attempts)));
  }
  return {
    request(reason, wasOn) {
      intent ||= !!wasOn;
      if (running) queuedReason = reason;
      else enqueue(reason);
    },
    remember(wasOn) { intent ||= !!wasOn; },
    cancel: stop,
    userMicOff() { intent = false; },
    fresh({ online, positioned, forcedMuted }) {
      if ((!online&&!persistent) || forcedMuted) { intent = false; return false; }
      if (!online||!positioned) return false;
      const restore = intent;
      intent = false; attempts = 0; queuedReason = undefined;
      return restore;
    },
  };
}
