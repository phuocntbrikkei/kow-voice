// Never persist an open microphone. A new launch starts in listen-only mode.
export const defaults = {listen:300,speak:300,mode:'nearby',hold:false,eco:false};
export function options(raw) {
  const valid=n=>Number.isInteger(n)&&n>=100&&n<=1000&&n%50===0?n:300;
  return {listen:valid(raw?.listen),speak:valid(raw?.speak),
    mode:['nearby','group','hybrid'].includes(raw?.mode)?raw.mode:'nearby',
    hold:raw?.hold===true,eco:raw?.eco===true};
}
export function sendOptions(socket,prefs) {
  if(socket?.readyState!==1)return;
  socket.send(JSON.stringify({type:'voice-settings',protocol:2,...options(prefs)}));
}
export const playerId=rtc=>String(rtc).replace(/^g(?=\d{9}$)/,'');
export const members=peers=>new Set(peers.map(p=>p.rtc||p.id));
export function statusLabel(state) {
  return ({joined:"Đã nhận diện bầy",none:"Chưa có bầy trong game",verify:"Cần xác minh bằng mã trong game",waiting:"Đang chờ vị trí"})[state]||"Chờ kết nối";
}
export function frameMatches(frame,prefs){
  if(frame?.voiceProtocol!==2||!frame.positioned||!frame.online||!Array.isArray(frame.audience))return false;
  const s=frame.settings;
  return !!s&&!s.locked&&s.mode===prefs.mode&&s.listen===prefs.listen&&s.speak===prefs.speak;
}
const previous=new WeakMap();
export function authorize(room,ids=[],force=false){
  if(!room)return;
  const list=[...new Set(ids.filter(id=>typeof id==='string'&&/^g?\d{9}$/.test(id)))].sort();
  const key=list.join(',');
  if(!force&&previous.get(room)===key)return;
  room.localParticipant.setTrackSubscriptionPermissions(false,list.map(participantIdentity=>({participantIdentity,allowAll:true})));
  previous.set(room,key);
}
export const captureOptions={noiseSuppression:true,echoCancellation:true,autoGainControl:true,channelCount:1};
export function updateSubscription(pub,on){
  if(pub.isDesired!==on)pub.setSubscribed(on);
}
