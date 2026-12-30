// Pure shared logic used by Android and Windows; no credentials or network endpoints.
export function listenerGain(
  id,
  nearby,
  volumes = {},
  master = 100,
  deafened = false,
) {
  const value =
    ((((nearby.find((p) => p.id === id)?.volume ?? 0) *
      Number(volumes[id] ?? 100)) /
      100) *
      Number(master)) /
    100;
  return deafened || !Number.isFinite(value)
    ? 0
    : Math.max(0, Math.min(1, value));
}

export function microphoneQueue(getRoom, blocked, changed) {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  return (enabled, options) => {
    const target = getRoom();
    const job = tail
      .catch(() => {})
      .then(async () => {
        if (!target || target !== getRoom()) return;
        const allowed = enabled && !blocked();
        let publication;
        try {
          publication = await target.localParticipant.setMicrophoneEnabled(
            allowed,
            options,
          );
          if (target !== getRoom()) return;
          // Moderation or proximity may change while native capture is being opened.
          if (allowed && blocked()) {
            publication =
              await target.localParticipant.setMicrophoneEnabled(false);
            if (target !== getRoom()) return;
          }
          const actual = !!publication && !publication.isMuted;
          if ((!allowed || blocked()) && actual)
            throw Error("microphone_failed_to_mute");
          if (allowed && !blocked() && !actual)
            throw Error("microphone_not_published");
          if (actual && publication?.track?.mediaStreamTrack?.readyState === "ended")
            throw Error("microphone_track_ended");
          changed(actual);
          return actual;
        } catch (error) {
          // Fail closed: do not leave the native microphone on behind a disabled UI.
          try {
            const muted = await target.localParticipant.setMicrophoneEnabled(false);
            if (muted && !muted.isMuted) await target.disconnect();
          } catch {
            await target.disconnect();
          }
          if (target === getRoom()) changed(false);
          throw error;
        }
      });
    tail = job;
    return job;
  };
}

function limited(promise, milliseconds = 1500) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("stats_timeout")), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function audioDiagnostics(room) {
  if (!room) return { state: "disconnected", tracks: [] };
  const jobs = [];
  const collect = (participant, direction) => {
    for (const pub of participant.audioTrackPublications.values()) {
      if (jobs.length >= 16) break;
      jobs.push(
        (async () => {
          const track = pub.track;
          const row = {
            direction,
            muted: pub.isMuted,
            subscribed: direction === "in" ? pub.isSubscribed : undefined,
            enabled: track?.mediaStreamTrack?.enabled,
            ready: track?.mediaStreamTrack?.readyState,
            speaking: participant.isSpeaking,
            level: participant.audioLevel,
          };
          if (!track) return row;
          try {
            const report = await limited(track.getRTCStatsReport());
            // Whitelist fields: never export SDP, candidate IPs, tokens or device secrets.
            report?.forEach((s) => {
              if ((s.kind || s.mediaType) !== "audio") return;
              if (s.type === "outbound-rtp") {
                row.bytes = s.bytesSent;
                row.packets = s.packetsSent;
              }
              if (s.type === "inbound-rtp") {
                row.bytes = s.bytesReceived;
                row.packets = s.packetsReceived;
                row.lost = s.packetsLost;
                row.jitter = s.jitter;
                row.energy = s.totalAudioEnergy;
                row.level = s.audioLevel ?? row.level;
              }
              if (s.type === "media-source") {
                row.energy = s.totalAudioEnergy;
                row.level = s.audioLevel ?? row.level;
              }
            });
          } catch {
            row.statsError = "stats_unavailable";
          }
          return row;
        })(),
      );
    }
  };
  collect(room.localParticipant, "out");
  for (const participant of room.remoteParticipants.values())
    collect(participant, "in");
  return {
    state: room.state,
    at: new Date().toISOString(),
    tracks: await Promise.all(jobs),
  };
}
