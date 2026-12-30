import assert from "node:assert/strict";
import test from "node:test";
import {
  audioDiagnostics,
  listenerGain,
  microphoneQueue,
} from "../voice-core.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function publication(enabled, readyState = "live") {
  return {
    isMuted: !enabled,
    track: { mediaStreamTrack: { enabled, readyState } },
  };
}

function roomWithMicrophone(setMicrophoneEnabled) {
  return { localParticipant: { setMicrophoneEnabled }, disconnect: async () => {} };
}

test("gain combines proximity, listener preference and master volume", () => {
  assert.equal(listenerGain("peer", [{ id: "peer", volume: 0.8 }]), 0.8);
  assert.equal(
    listenerGain("peer", [{ id: "peer", volume: 0.8 }], { peer: 50 }, 25),
    0.1,
  );
});

test("gain fails silent for missing, invalid or deafened peers", () => {
  assert.equal(listenerGain("missing", [{ id: "peer", volume: 1 }]), 0);
  assert.equal(listenerGain("peer", [{ id: "peer", volume: NaN }]), 0);
  assert.equal(listenerGain("peer", [{ id: "peer", volume: Infinity }]), 0);
  assert.equal(
    listenerGain("peer", [{ id: "peer", volume: 1 }], { peer: "invalid" }),
    0,
  );
  assert.equal(
    listenerGain("peer", [{ id: "peer", volume: 1 }], {}, 100, true),
    0,
  );
});

test("gain is clamped to the supported range", () => {
  assert.equal(listenerGain("peer", [{ id: "peer", volume: -0.1 }]), 0);
  assert.equal(listenerGain("peer", [{ id: "peer", volume: 20 }]), 1);
  assert.equal(listenerGain("peer", [{ id: "peer", volume: 1 }], {}, -20), 0);
});

test("microphone queue does nothing without a room", async () => {
  const changed = [];
  const enqueue = microphoneQueue(() => null, () => false, (on) => changed.push(on));
  assert.equal(await enqueue(true), undefined);
  assert.deepEqual(changed, []);
});

test("microphone requests are serialized and preserve capture options", async () => {
  const first = deferred();
  const started = deferred();
  const calls = [];
  const changed = [];
  const room = roomWithMicrophone(async (enabled, options) => {
    calls.push({ enabled, options });
    if (calls.length === 1) {
      started.resolve();
      await first.promise;
    }
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  const options = { echoCancellation: true };
  const on = enqueue(true, options);
  const off = enqueue(false);
  await started.promise;
  assert.deepEqual(calls, [{ enabled: true, options }]);
  first.resolve();
  assert.equal(await on, true);
  assert.equal(await off, false);
  assert.deepEqual(calls, [
    { enabled: true, options },
    { enabled: false, options: undefined },
  ]);
  assert.deepEqual(changed, [true, false]);
});

test("blocked capture is disabled instead of being published", async () => {
  const calls = [];
  const changed = [];
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => true, (on) => changed.push(on));
  assert.equal(await enqueue(true), false);
  assert.deepEqual(calls, [false]);
  assert.deepEqual(changed, [false]);
});

test("SDK reporting an unmuted track after explicit mute fails closed", async () => {
  const calls = [];
  const changed = [];
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    return calls.length === 1 ? publication(true) : publication(false);
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  await assert.rejects(enqueue(false), /microphone_/);
  assert.deepEqual(calls, [false, false]);
  assert.deepEqual(changed, [false]);
});

test("SDK reporting an unmuted track while blocked cannot report mic active", async () => {
  const calls = [];
  const changed = [];
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    return calls.length === 1 ? publication(true) : publication(false);
  });
  const enqueue = microphoneQueue(() => room, () => true, (on) => changed.push(on));
  await assert.rejects(enqueue(true), /microphone_/);
  assert.deepEqual(calls, [false, false]);
  assert.deepEqual(changed, [false]);
});

test("an intentionally stopped microphone track is an acceptable mute result", async () => {
  const calls = [];
  const changed = [];
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    return enabled
      ? publication(true)
      : { isMuted: true, track: { mediaStreamTrack: { enabled: false, readyState: "ended" } } };
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  assert.equal(await enqueue(false), false);
  assert.deepEqual(calls, [false]);
  assert.deepEqual(changed, [false]);
});

test("moderation or position loss while enabling capture is rechecked", async () => {
  const opened = deferred();
  const started = deferred();
  const calls = [];
  const changed = [];
  let blocked = false;
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    if (enabled) {
      started.resolve();
      await opened.promise;
    }
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => blocked, (on) => changed.push(on));
  const pending = enqueue(true);
  await started.promise;
  blocked = true;
  opened.resolve();
  assert.equal(await pending, false);
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(changed, [false]);
});

test("queued request captured against an old room is discarded", async () => {
  const calls = [];
  const changed = [];
  let room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  const pending = enqueue(true);
  room = roomWithMicrophone(async () => {
    throw Error("new_room_must_not_receive_old_request");
  });
  assert.equal(await pending, undefined);
  assert.deepEqual(calls, []);
  assert.deepEqual(changed, []);
});

test("old capture completion cannot change the new room UI", async () => {
  const opened = deferred();
  const started = deferred();
  const changed = [];
  let room = roomWithMicrophone(async (enabled) => {
    started.resolve();
    await opened.promise;
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  const pending = enqueue(true);
  await started.promise;
  room = roomWithMicrophone(async () => {
    throw Error("new_room_must_not_receive_old_completion");
  });
  opened.resolve();
  assert.equal(await pending, undefined);
  assert.deepEqual(changed, []);
});

test("old corrective-mute completion cannot change the new room UI", async () => {
  const opening = deferred();
  const captureStarted = deferred();
  const muting = deferred();
  const muteStarted = deferred();
  const changed = [];
  let blocked = false;
  let room = roomWithMicrophone(async (enabled) => {
    if (enabled) {
      captureStarted.resolve();
      await opening.promise;
    } else {
      muteStarted.resolve();
      await muting.promise;
    }
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => blocked, (on) => changed.push(on));
  const pending = enqueue(true);
  await captureStarted.promise;
  blocked = true;
  opening.resolve();
  await muteStarted.promise;
  room = roomWithMicrophone(async () => {
    throw Error("new_room_must_not_receive_old_corrective_mute");
  });
  muting.resolve();
  assert.equal(await pending, undefined);
  assert.deepEqual(changed, []);
});

test("denied capture fails closed and does not poison following queue jobs", async () => {
  const denied = Error("permission_denied");
  const calls = [];
  const changed = [];
  let deny = true;
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    if (enabled && deny) throw denied;
    return publication(enabled);
  });
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  await assert.rejects(enqueue(true), (error) => error === denied);
  assert.deepEqual(calls, [true, false]);
  assert.deepEqual(changed, [false]);
  deny = false;
  assert.equal(await enqueue(true), true);
  assert.deepEqual(changed, [false, true]);
});

test("failed emergency mute disconnects the affected room", async () => {
  const calls = [];
  const changed = [];
  let disconnects = 0;
  const denied = Error("capture_error");
  const room = roomWithMicrophone(async (enabled) => {
    calls.push(enabled);
    throw enabled ? denied : Error("mute_failed");
  });
  room.disconnect = async () => { disconnects += 1; };
  const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
  await assert.rejects(enqueue(true), (error) => error === denied);
  assert.deepEqual(calls, [true, false]);
  assert.equal(disconnects, 1);
  assert.deepEqual(changed, [false]);
});

for (const [label, result] of [
  ["missing publication", undefined],
  ["muted publication", publication(false)],
  ["ended media track", publication(true, "ended")],
]) {
  test(`capture with ${label} is not reported as an active microphone`, async () => {
    const calls = [];
    const changed = [];
    const room = roomWithMicrophone(async (enabled) => {
      calls.push(enabled);
      return enabled ? result : publication(false);
    });
    const enqueue = microphoneQueue(() => room, () => false, (on) => changed.push(on));
    await assert.rejects(enqueue(true), /microphone_(not_published|track_ended)/);
    assert.deepEqual(calls, [true, false]);
    assert.deepEqual(changed, [false]);
  });
}

function diagnosticParticipant(identity, tracks = []) {
  return {
    identity,
    isSpeaking: true,
    audioLevel: 0.5,
    audioTrackPublications: new Map(tracks.map((track, i) => [String(i), track])),
  };
}

function diagnosticTrack(stats = [], extras = {}) {
  return {
    trackSid: "PRIVATE_TRACK_SID",
    isMuted: false,
    isSubscribed: true,
    track: {
      mediaStreamTrack: { enabled: true, readyState: "live" },
      getRTCStatsReport: async () => new Map(stats.map((value, i) => [i, value])),
    },
    ...extras,
  };
}

function diagnosticRoom(localTracks = [], remoteTracks = []) {
  return {
    state: "connected",
    localParticipant: diagnosticParticipant("PRIVATE_LOCAL_ID", localTracks),
    remoteParticipants: new Map([
      ["remote", diagnosticParticipant("PRIVATE_REMOTE_ID", remoteTracks)],
    ]),
  };
}

test("diagnostics have a safe disconnected result", async () => {
  assert.deepEqual(await audioDiagnostics(null), { state: "disconnected", tracks: [] });
});

test("diagnostics retain useful audio counters without identities or transport secrets", async () => {
  const outbound = diagnosticTrack([
    {
      type: "outbound-rtp", kind: "audio", bytesSent: 400, packetsSent: 20,
      ssrc: "PRIVATE_SSRC", codecId: "PRIVATE_CODEC_ID",
      token: "PRIVATE_TOKEN", sdp: "PRIVATE_SDP", address: "198.51.100.77",
    },
    { type: "outbound-rtp", kind: "video", bytesSent: 999999 },
  ]);
  const inbound = diagnosticTrack([
    {
      type: "inbound-rtp", kind: "audio", bytesReceived: 900, packetsReceived: 40,
      packetsLost: 2, jitter: 0.01, totalAudioEnergy: 3.5, audioLevel: 0.7,
      deviceId: "PRIVATE_DEVICE_ID", ip: "198.51.100.88",
    },
    { type: "candidate-pair", kind: "audio", localCandidateId: "PRIVATE_CANDIDATE" },
  ]);
  const result = await audioDiagnostics(diagnosticRoom([outbound], [inbound]));
  assert.equal(result.state, "connected");
  assert.equal(result.tracks.length, 2);
  const sent = result.tracks.find((row) => row.direction === "out");
  const received = result.tracks.find((row) => row.direction === "in");
  assert.equal(sent.bytes, 400);
  assert.equal(sent.packets, 20);
  assert.equal(received.bytes, 900);
  assert.equal(received.lost, 2);
  assert.equal(received.jitter, 0.01);
  assert.equal(received.energy, 3.5);
  assert.equal(received.level, 0.7);
  const output = JSON.stringify(result);
  assert.doesNotMatch(output, /PRIVATE_|198\.51\.100\./);
  for (const row of result.tracks) {
    assert.equal(Object.hasOwn(row, "id"), false);
    assert.equal(Object.hasOwn(row, "sid"), false);
    assert.equal(Object.hasOwn(row, "identity"), false);
  }
});

test("diagnostics limit work to sixteen audio publications", async () => {
  const tracks = Array.from({ length: 20 }, () => diagnosticTrack());
  const result = await audioDiagnostics(diagnosticRoom(tracks, tracks));
  assert.equal(result.tracks.length, 16);
});

test("missing tracks and unavailable stats do not export raw exception details", async () => {
  const missing = diagnosticTrack([], { track: undefined });
  const failing = diagnosticTrack();
  failing.track.getRTCStatsReport = async () => { throw Error("PRIVATE_TOKEN"); };
  const result = await audioDiagnostics(diagnosticRoom([missing, failing]));
  assert.equal(result.tracks.length, 2);
  assert.equal(result.tracks[1].statsError, "stats_unavailable");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_TOKEN/);
});

test("diagnostics bound a hanging native stats request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = diagnosticTrack();
  pending.track.getRTCStatsReport = () => new Promise(() => {});
  const resultPromise = audioDiagnostics(diagnosticRoom([pending]));
  t.mock.timers.tick(1501);
  const result = await resultPromise;
  assert.equal(result.tracks[0].statsError, "stats_unavailable");
});
