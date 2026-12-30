import React, {useRef,useState} from "react";
import {Text,View,Pressable,StyleSheet} from "react-native";
import {statusLabel} from "./voice-v2.mjs";

function Distance({label,value,change}){
  const [width,setWidth]=useState(1);
  const drag=useRef({x:0,value:300});
  function set(v){change(Math.min(1000,Math.max(100,Math.round(v/50)*50)));}
  const pct=(value-100)/9;
  return <View>
    <View style={s.line}><Text style={s.label}>{label}</Text><Text style={s.number}>{value} m</Text></View>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{min:100,max:1000,now:value,text:value+" mét"}}
      accessibilityActions={[{name:"increment"},{name:"decrement"}]}
      onAccessibilityAction={e=>set(value+(e.nativeEvent.actionName==="increment"?50:-50))}
      style={s.drag} onLayout={e=>setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={()=>true} onResponderTerminationRequest={()=>false}
      onResponderGrant={e=>{const n=100+900*e.nativeEvent.locationX/width;drag.current={x:e.nativeEvent.pageX,value:n};set(n);}}
      onResponderMove={e=>set(drag.current.value+900*(e.nativeEvent.pageX-drag.current.x)/width)}>
      <View pointerEvents="none" style={s.rail}><View style={[s.fill,{width:`${pct}%`}]}/><View style={[s.thumb,{left:`${pct}%`}]}/></View>
    </View>
    <View style={s.line}><Text style={s.note}>100 m</Text><Text style={s.note}>1.000 m</Text></View>
  </View>;
}
export function VoiceControls({prefs,change,state,quality}){
  const choice=(title,key,v)=><Pressable key={title} onPress={()=>change({...prefs,[key]:v})}
    accessibilityRole="button" accessibilityState={{selected:prefs[key]===v}}
    style={[s.pill,prefs[key]===v&&s.selected]}><Text style={[s.label,prefs[key]===v&&s.active]}>{title}</Text></Pressable>;
  return <View style={s.box}>
    <View style={s.line}><Text style={s.heading}>Kênh thoại</Text><Text style={s.note}>{quality}</Text></View>
    <View style={s.line}>{choice("Ở gần","mode","nearby")}{choice("Bầy","mode","group")}{choice("Cả hai","mode","hybrid")}</View>
    <Text style={s.note}>{prefs.mode==="nearby"?"Chỉ trò chuyện trong phạm vi đã chọn.":statusLabel(state)+" · "+(prefs.mode==="group"?"Chỉ nói và nghe trong bầy, không giới hạn khoảng cách.":"Cả bầy và người ở gần đều có thể nghe bạn.")}</Text>
    {prefs.mode!=="group"&&<><Distance label="Phạm vi nghe" value={prefs.listen} change={listen=>change({...prefs,listen})}/>
      <Distance label="Phạm vi nói" value={prefs.speak} change={speak=>change({...prefs,speak})}/></>}
    <View style={s.line}>{choice("Bật / tắt","hold",false)}{choice("Giữ để nói","hold",true)}</View>
    <Pressable onPress={()=>change({...prefs,eco:!prefs.eco})} style={s.pill}><Text style={s.label}>Tiết kiệm pin · {prefs.eco?"Bật":"Tắt"}</Text></Pressable>
  </View>;
}
const s=StyleSheet.create({box:{gap:14,backgroundColor:"#121923",borderWidth:1,borderColor:"#253647",padding:18,borderRadius:16},
line:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:7},label:{color:"#d6e6ed",fontWeight:"600",fontSize:14},
heading:{fontSize:18,fontWeight:"800",color:"#fff"},note:{color:"#9bb2bf",fontSize:13,lineHeight:18},number:{color:"#55d8a5",fontWeight:"800",fontSize:16},
drag:{height:42,justifyContent:"center",marginHorizontal:10},rail:{height:6,backgroundColor:"#334456",borderRadius:4},
fill:{backgroundColor:"#55d8a5",height:6,borderRadius:4},thumb:{width:20,height:20,borderRadius:10,marginLeft:-10,top:-7,position:"absolute",backgroundColor:"#d5fff1"},
pill:{backgroundColor:"#1d2c38",borderRadius:10,flexGrow:1,paddingVertical:13,paddingHorizontal:6,alignItems:"center"},selected:{backgroundColor:"#174b3b"},active:{color:"#74e7b8"}});
