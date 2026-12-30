import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceRecovery } from '../voice-recovery.mjs';

function harness(attempt = async () => {}) {
  const timers = new Map(); let n=0, exhausted=0;
  const controller=createVoiceRecovery({ attempt, exhausted:()=>exhausted++,
    schedule:(fn,ms)=>{ timers.set(++n,{fn,ms});return n; }, cancel:id=>timers.delete(id) });
  return { controller, timers, exhausted:()=>exhausted,
    async tick() { const [id,t]=timers.entries().next().value;timers.delete(id);await t.fn(); } };
}
const valid={ online:true,positioned:true,forcedMuted:false };
test('recoverable loss is serialized and resumes only previously enabled mic after fresh position', async()=>{
  let calls=0;const h=harness(async()=>calls++);
  h.controller.request('stale_position',true);h.controller.request('native_expired',false);
  assert.equal(h.timers.size,1);await h.tick();assert.equal(calls,1);
  assert.equal(h.controller.fresh({...valid,positioned:false}),false);
  assert.equal(h.controller.fresh(valid),true);assert.equal(h.controller.fresh(valid),false);
});
test('mic off and moderation cancel remembered mic intent',()=>{
  const h=harness();h.controller.remember(true);h.controller.userMicOff();assert.equal(h.controller.fresh(valid),false);
  h.controller.remember(true);assert.equal(h.controller.fresh({...valid,forcedMuted:true}),false);
  assert.equal(h.controller.fresh(valid),false);
});
test('transient server source failure keeps intent without opening duplicate sessions',()=>{
  const h=harness();h.controller.remember(true);assert.equal(h.timers.size,0);
  assert.equal(h.controller.fresh({...valid,positioned:false}),false);
  assert.equal(h.controller.fresh(valid),true);
});
test('user disconnect cancels retries and never enables mic',async()=>{
  const h=harness();h.controller.request('stale',true);h.controller.cancel();
  assert.equal(h.timers.size,0);assert.equal(h.controller.fresh(valid),false);
});
test('temporary failures have finite backoff, not an infinite auth loop',async()=>{
  let calls=0;const h=harness(async()=>{calls++;throw Error('network');});
  h.controller.request('stale',true);
  while(h.timers.size)await h.tick();
  assert.equal(calls,5);assert.equal(h.exhausted(),1);assert.equal(h.controller.fresh(valid),false);
});
test('a second loss during an in-flight attempt is not silently dropped',async()=>{
  let resolve;let calls=0;
  const h=harness(()=>{calls++;return new Promise(r=>{resolve=r;});});
  h.controller.request('first',true);const pending=h.tick();
  h.controller.request('second',false);resolve();await pending;
  assert.equal(h.timers.size,1);assert.equal(calls,1);
  const second=h.tick();resolve();await second;assert.equal(calls,2);
});
test('cancel during authentication invalidates the old recovery ticket',async()=>{
  let resolve,current;
  const h=harness((_reason,isCurrent)=>{current=isCurrent;return new Promise(r=>resolve=r);});
  h.controller.request('loss',true);const pending=h.tick();assert.equal(current(),true);
  h.controller.cancel();assert.equal(current(),false);resolve();await pending;
  assert.equal(h.timers.size,0);assert.equal(h.controller.fresh(valid),false);
});
test('revoked or denied authentication is never automatically retried',async()=>{
  for(const status of [401,403,404]) {
    const h=harness(async()=>{throw {status};});h.controller.request('stale',true);await h.tick();
    assert.equal(h.timers.size,0);assert.equal(h.controller.fresh(valid),false);
  }
});
