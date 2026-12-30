import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceRecovery} from '../voice-recovery.mjs';
import {parsePositionSnapshot} from '../ios-session-core.mjs';
import {frameMatches,defaults} from '../voice-v2.mjs';
const live={online:true,positioned:true,forcedMuted:false};
const dead={online:false,positioned:false,forcedMuted:false};
function recovery(status=404){
 const tasks=new Map();
 let n=0;
 const ctrl=createVoiceRecovery({persistent:true,exhausted:()=>{},schedule:(run,ms)=>{tasks.set(++n,{run,ms});return n;},cancel:id=>tasks.delete(id),
 attempt:async()=>{throw {status};}});
 return {ctrl,tasks,tick:async()=>{const [id,t]=tasks.entries().next().value;tasks.delete(id);await t.run();return t.ms;}};
}
test("death, relog after menu and stale source preserve a single explicit mic intent",()=>{
 const {ctrl}=recovery();
 assert.equal(ctrl.fresh(live),false);ctrl.remember(true);
 for(let i=0;i<600;i++)assert.equal(ctrl.fresh(dead),false);
 assert.equal(ctrl.fresh({...live,positioned:false}),false);assert.equal(ctrl.fresh(live),true);assert.equal(ctrl.fresh(live),false);
});
test("temporary player_not_online keeps retrying past 5 attempts with bounded frequency",async()=>{
 const {ctrl,tasks,tick}=recovery();ctrl.request("lost",true);
 for(let i=0;i<12;i++){assert.equal(tasks.size,1);assert.equal(await tick(),Math.min(30000,1000*2**i));}
 ctrl.cancel();assert.equal(tasks.size,0);assert.equal(ctrl.fresh(live),false);
});
test("moderation, manual mute and revoked sessions never reopen mic",async()=>{
 for(const status of [401,403]){
 const {ctrl,tasks,tick}=recovery(status);ctrl.request("lost",true);await tick();assert.equal(tasks.size,0);assert.equal(ctrl.fresh(live),false);
 ctrl.remember(true);ctrl.userMicOff();assert.equal(ctrl.fresh(live),false);
 ctrl.remember(true);ctrl.fresh({...dead,forcedMuted:true});assert.equal(ctrl.fresh(live),false);
 }
});
test("signed group identities survive snapshot parsing, forged peers and stale settings blocked",()=>{
 const f={...live,voiceProtocol:2,settings:defaults,audience:["g111111111"],nearby:[{id:"111111111",rtc:"g111111111",volume:1,name:"test",group:true,distance:99}]};
 const frame=parsePositionSnapshot(f);assert.ok(frameMatches(frame,defaults));assert.equal(frame.nearby[0].rtc,"g111111111");
 assert.equal(frameMatches(frame,{...defaults,mode:"group"}),false);
 assert.equal(parsePositionSnapshot({...f,audience:["bad"]}),null);
 assert.equal(parsePositionSnapshot({...f,nearby:[{...f.nearby[0],rtc:"g222222222"}]}),null);
});
