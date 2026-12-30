import type {Conditions,Decision,Estimate,Family,Hazard,Point,Row,Shelter} from './schema';
export const GUIDELINE='https://www.bousai.go.jp/oukyu/hinanjouhou/r3_hinanjouhou_guideline/pdf/hinan_guideline_r8_3.pdf';
export const SPEED_SOURCE='https://www.bousai.go.jp/jishin/nankai/pdf/honbun_guideline2.pdf';
export const SHELTER_SOURCE='https://www.gsi.go.jp/bousaichiri/hinanbasho-help.html';
export const RULE_TABLE=[
 {id:'sediment',condition:'土砂の着色あり',result:'立ち退き避難を計画。屋内安全確保を選ばない',source:GUIDELINE},
 {id:'water',condition:'洪水・高潮の着色あり',result:'3条件と他の災害の確認がそろう時だけ屋内安全確保を候補にする',source:GUIDELINE},
 {id:'unknown',condition:'着色なし・取得不能・未知の色',result:'避難不要とは判定せず自治体のハザードマップを確認',source:'https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html'},
 {id:'level3',condition:'警戒レベル3 高齢者等避難',result:'危険な場所の時間を要する人と支援者が避難',source:GUIDELINE},
 {id:'level4',condition:'警戒レベル4 避難指示',result:'危険な場所から全員避難を完了',source:GUIDELINE},
 {id:'level5',condition:'警戒レベル5 緊急安全確保',result:'直ちに命を守る。ここまで待たない',source:GUIDELINE}
];
export function decide(h:Hazard[],c:Conditions):Decision{
 const hit=h.filter(x=>x.status==='colored');
 if(hit.some(x=>['debris','steep','landslide'].includes(x.id)))return {kind:'leave',title:'早めの立ち退き避難を計画',reasons:['土砂災害の区域に着色があります。上の階に留まる計画にはできません。']};
 if(hit.some(x=>['flood','surge'].includes(x.id))){
  if([c.collapseOutside,c.roomAbove,c.supplies,c.otherHazardsChecked].every(v=>v==='yes')&&c.upperRoom.trim())return {kind:'indoor',title:'屋内安全確保を候補にできます',reasons:['自治体の資料で確認した条件に基づく候補です。建物の安全をアプリが保証するものではありません。','津波の避難にはこの判断を使いません。']};
  return {kind:'leave',title:'早めの立ち退き避難を計画',reasons:['洪水・高潮の着色があります。屋内に留まる条件がそろっていません。']};
 }
 return {kind:'check',title:'自治体の地図で確認して計画',reasons:['調べた画素だけでは避難の要否を確定できません。無着色や未取得を安全とは扱いません。']};
}
export function distanceM(a:Pick<Point,'lat'|'lon'>,b:Pick<Point,'lat'|'lon'>){const r=Math.PI/180;const dlat=(b.lat-a.lat)*r,dlon=(b.lon-a.lon)*r;const t=Math.sin(dlat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dlon/2)**2;return 6371000*2*Math.atan2(Math.sqrt(t),Math.sqrt(Math.max(0,1-t)));}
export function selectShelters(all:Shelter[],point:Point,required:number[],max=10000){
 const seen=new Set<string>();return all.filter(s=>{if(!required.every(n=>s.disasters.includes(n)))return false;const k=`${s.name}:${s.lat}:${s.lon}`;if(seen.has(k))return false;seen.add(k);return true;}).map(s=>({...s,distanceM:Math.round(distanceM(point,s))})).filter(s=>s.distanceM<=max).sort((a,b)=>a.distanceM-b.distanceM||a.name.localeCompare(b.name)).slice(0,3);
}
export function estimate(family:Family,distance:number|null,ready:number):Estimate[]{return family.people.filter(p=>p.residence!=='別居').map(p=>{
 const speed=p.mobility==='杖・歩行器'?0.5:p.mobility==='自力歩行'&&p.ageBand!=='不明'?(p.ageBand==='成人'?1:0.5):null;
 return {name:p.name,speed,minutes:distance===null||speed===null?null:Math.ceil(distance*1.5/speed/60)+ready,reason:speed===null?'年代・歩行や支援の条件を確認するまで計算しません':distance===null?'避難先が未確定のため計算しません':'公的資料の歩行速度を参考にした仮の見積もり。道のりは直線×1.5、準備時間を加算。'};
});}
// ガイドラインの「高齢者等」は、妊産婦・乳幼児連れ・障害のある人と、その避難を支援する人も含む。
// 年代と歩き方だけでは拾えないので、本人の文と、確認の画面で直した欄の語も見る。迷う語は早く逃げる側に入れる。
const EARLY=/妊|産後|出産|臨月|授乳|乳児|乳幼児|赤ちゃん|新生児|ベビーカー|抱っこ|抱いて|おんぶ|おぶ|背負|子連れ|連れて|障害|障がい|認知症|酸素|人工呼吸|透析|車[い椅]す|介助|介護|付き?添|手伝|支援|世話|手を引/;
export function leavesEarly(p:Family['people'][number]){return p.ageBand!=='成人'||p.mobility!=='自力歩行'||(p.senses!==''&&p.senses!=='不明'&&p.senses!=='特になし')||EARLY.test([p.evidence,p.contactRole,...p.needs].join(' '));}
export function makeRows(f:Family,c:Conditions,d:Decision,s:Shelter|undefined):Row[]{
 const residents=f.people.filter(p=>p.residence!=='別居'),names=residents.map(p=>p.name).join('・')||'家族';
 const slow=residents.filter(leavesEarly);
 const supporter=c.supporter.trim(),helper=supporter||'支援する人（要確認）';
 const helperNames=residents.some(p=>p.name===supporter)?[supporter]:supporter.split('・').map(name=>name.trim().replace(/^同居の/,''));
 const earlyWho=`${slow.map(p=>p.name).join('・')||'避難に時間がかかる人'}・${helper}`;
 const personIndexes=f.people.flatMap((p,i)=>
  p.residence!=='別居'&&(slow.includes(p)||helperNames.includes(p.name))?[i]:[]);
 const needsIndexes=f.people.some((p,i)=>p.residence!=='別居'&&
  (`・${earlyWho}・`.includes(`・${p.name}・`)!==personIndexes.includes(i)));
 const carry=['薬・お薬手帳（必要な人）','携帯電話','水',...residents.flatMap(p=>p.needs)];
 const bag=[...new Set(carry)].join('・');
 const where=d.kind==='indoor'?(c.upperRoom||'浸水しない居室'):s?`${s.name}（開設・受入れ・経路を確認してから）。利用条件：${s.remarks||'自治体に確認'}`:'自治体に避難先を確認（未確定）';
 const prefix=d.kind==='check'?'自治体の地図・指示で危険な場所に当たる場合、':'';
 return [
  {id:'before',when:'夜になる前',who:`${names}・${helper}`,where:'自宅・電話で連絡',action:'悪天候が見込まれる日は、避難先の開設、道の安全、迎えと連絡方法を確認。暗くなる前の移動を相談する。',carry:bag},
  {id:'l3',when:'警戒レベル3 高齢者等避難',who:earlyWho,where,action:prefix+(d.kind==='indoor'?'確認した浸水しない居室へ早めに移る。':'時間がかかる人と支援者は、危険な場所から避難する。別居家族の到着を待たない。'),carry:bag,...(needsIndexes?{personIndexes}:{})},
  {id:'l4',when:'警戒レベル4 避難指示',who:names,where,action:prefix+'危険な場所から全員の避難を完了する。連絡の役は安否を確認する。',carry:'持ち出しで避難を遅らせない'},
  {id:'l5',when:'警戒レベル5 緊急安全確保',who:names,where:'その場で少しでも命が助かる場所',action:'ここまで待たない。外への移動が危険なときは上階や崖から離れた部屋などで直ちに命を守る。安全を保証する行動ではありません。',carry:'持ち物より命を優先'}
 ];
}
