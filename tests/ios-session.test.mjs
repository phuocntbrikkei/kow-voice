import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPositionChannel, parsePositionSnapshot, retryDelay, scrubAudioReport } from '../ios-session-core.mjs';

const frame = (changes = {}) => ({ positioned: true, online: true, forcedMuted: false,
  nearby: [{ id: '123456789', name: 'Test', distance: 12.5, volume: .9 }], ...changes });
function harness({ factoryThrows = false } = {}) {
  let time = 100, timerID = 0;
  const timers = new Map(), sockets = [], frames = [], invalid = [], ends = [], pings = [];
  const channel = createPositionChannel({ url: 'wss://example.invalid', now: () => time, random: () => .5,
    schedule: (fn, delay) => { timers.set(++timerID, { fn, at: time + delay }); return timerID; },
    cancel: id => timers.delete(id),
    socket: url => {
      if (factoryThrows) throw Error('secret must not be forwarded');
      const s = { url, sent: [], closes: 0, send(data) { this.sent.push(JSON.parse(data)); }, close() { this.closes++; } };
      sockets.push(s); return s;
    },
    snapshot: (data, at) => frames.push({ data, at }), invalid: reason => invalid.push(reason),
    terminal: (reason, revoke) => ends.push({ reason, revoke }), pong: ms => pings.push(ms),
  });
  const message = (s, data) => s.onmessage?.({ data: JSON.stringify(data) });
  return { channel, sockets, frames, invalid, ends, pings, timers, message,
    setTime: t => { time = t; },
    open: () => { const s = sockets.at(-1); s.onopen(); return s; },
    acknowledge: s => message(s, { type: 'pong', at: s.sent[0].at }),
    advance: ms => {
      time += ms;
      for (const [id, t] of [...timers]) if (t.at <= time) { timers.delete(id); t.fn(); }
    },
  };
}

test('schema accepts normalized backend IDs and sanitized whitelisted peer fields', () => {
  const data = frame(); data.nearby[0].token = 'sensitive';
  assert.equal(parsePositionSnapshot(data).nearby[0].id, '123456789');
  assert.equal(parsePositionSnapshot(data).nearby[0].token, undefined);
  assert.ok(parsePositionSnapshot(frame({ nearby: [] })));
  assert.ok(parsePositionSnapshot({ positioned: false, online: false, nearby: [] }));
});
test('schema refuses unknown messages, coerced booleans, invalid gains and duplicate identities', () => {
  for (const data of [null, [], {}, { type: 'pong' }, frame({ type: 'other' }), frame({ online: 'yes' }),
    frame({ online: false }), frame({ forcedMuted: undefined }), frame({ positioned: false }),
    frame({ nearby: [{ id: 'bad', name: '', distance: 1, volume: 1 }] }),
    frame({ nearby: [{ id: '123456789', name: '', distance: -1, volume: 1 }] }),
    frame({ nearby: [{ id: '123456789', name: '', distance: 1, volume: 4 }] }),
    frame({ nearby: [frame().nearby[0], frame().nearby[0]] })]) assert.equal(parsePositionSnapshot(data), null);
});
test('first snapshot is fenced behind the matching fresh socket pong', () => {
  const h = harness(); h.channel.start(); const s = h.open();
  h.message(s, frame()); assert.equal(h.frames.length, 0);
  h.message(s, { type: 'pong', at: 'wrong' }); h.message(s, frame()); assert.equal(h.frames.length, 0);
  h.acknowledge(s); h.message(s, frame()); assert.equal(h.frames.length, 1);
  assert.deepEqual(h.pings, [0]);
});
test('pong is never a position snapshot or lease renewal', () => {
  const h = harness(); h.channel.start(); const s = h.open(); h.acknowledge(s);
  h.advance(3001); assert.equal(h.frames.length, 0);
  assert.ok(h.invalid.includes('position_snapshot_timeout'));
});
test('a socket that never opens is bounded and retried', () => {
  const h = harness(); h.channel.start(); h.advance(3001);
  assert.ok(h.invalid.includes('position_handshake_timeout'));
  h.advance(1000); assert.equal(h.sockets.length, 2);
});
test('malformed JSON and oversized data fail closed without logging raw data', () => {
  for (const data of ['not-json secret', 'x'.repeat(100001)]) {
    const h = harness(); h.channel.start(); const s = h.open(); h.acknowledge(s);
    s.onmessage({ data }); assert.deepEqual(h.invalid, ['invalid_position']); assert.equal(h.frames.length, 0);
  }
});
test('fresh websocket after retry discards old socket callbacks', () => {
  const h = harness(); h.channel.start(); const old = h.open(); h.acknowledge(old);
  const oldHandler = old.onmessage;
  old.onclose({ code: 1006 }); h.advance(1000); const s = h.open();
  oldHandler({ data: JSON.stringify(frame()) }); assert.equal(h.frames.length, 0);
  h.acknowledge(s); h.message(s, frame()); assert.equal(h.frames.length, 1);
});
test('suspended JS cannot revive the channel with a queued late frame', () => {
  const h = harness(); h.channel.start(); const s = h.open(); h.acknowledge(s); h.message(s, frame());
  // Advance monotonic time WITHOUT running timers, as during JS suspension.
  h.setTime(10000); h.message(s, frame());
  assert.equal(h.frames.length, 1);
  assert.deepEqual(h.ends, [{ reason: 'position_delivery_gap', revoke: false }]);
  assert.equal(h.channel.isCurrent(), false);
});
test('stale cutoff is terminal, not an infinite reconnect loop', () => {
  const h = harness(); h.channel.start(); const s = h.open(); h.acknowledge(s); h.message(s, frame());
  h.advance(3001); assert.equal(h.ends[0].reason, 'stale_position');
  h.advance(30000); assert.equal(h.sockets.length, 1);
});
test('fresh invalid-position snapshot can explicitly remove proximity without schema rejection', () => {
  const h = harness(); h.channel.start(); const s = h.open(); h.acknowledge(s);
  h.message(s, { positioned: false, online: true, nearby: [] });
  assert.equal(h.frames[0].data.positioned, false);
});
test('forced mute does not remove the valid listening peer list', () => {
  assert.equal(parsePositionSnapshot(frame({ forcedMuted: true })).nearby.length, 1);
});
test('revocation is terminal and distinguished from transport failure', () => {
  const h = harness(); h.channel.start(); const s = h.open(); s.onclose({ code: 4003 });
  assert.deepEqual(h.ends, [{ reason: 'position_revoked', revoke: true }]); assert.equal(h.timers.size, 0);
});
test('user stop cancels pending reconnect and never invokes terminal callback', () => {
  const h = harness(); h.channel.start(); const s = h.open(); s.onclose({ code: 1006 });
  h.channel.stop(); h.advance(100000); assert.equal(h.sockets.length, 1); assert.equal(h.ends.length, 0);
});
test('repeated start does not create duplicate websocket', () => {
  const h = harness(); h.channel.start(); h.channel.start(); assert.equal(h.sockets.length, 1);
});
test('factory errors have finite retry budget and safe reason', () => {
  const h = harness({ factoryThrows: true }); h.channel.start();
  for (let n = 0; n < 10; n++) h.advance(20000);
  assert.equal(h.ends.length, 1); assert.equal(h.ends[0].reason, 'position_retry_exhausted');
  assert.equal(h.timers.size, 0);
});
test('retry delays use bounded backoff and jitter', () => {
  assert.equal(retryDelay(0, () => 0), 800); assert.equal(retryDelay(0, () => 1), 1200);
  assert.equal(retryDelay(50, () => 1), 18000);
});
test('audio report only exports whitelisted counters and booleans', () => {
  const report = scrubAudioReport({ state: 'connected', token: 'secret', tracks: [
    { direction: 'in', id: '123456789', sid: 'secret', enabled: true, bytes: 100, ip: '1.2.3.4', error: 'secret' },
  ] });
  assert.deepEqual(report, { state: 'connected', tracks: [{ direction: 'in', bytes: 100, enabled: true }] });
});
