import {Fragment,useState} from 'react';
import type {Family,Person,Conditions} from '../core/schema';
import {FAMILY_LIMIT,unreadSentences} from '../core/reading-limit';
export function FamilyReview({text,family,onChange,conditions,onConditions}:{text:string;family:Family;onChange:(f:Family)=>void;conditions:Conditions;onConditions:(c:Conditions)=>void}){
 const set=(i:number,key:keyof Person,value:unknown)=>onChange({...family,people:family.people.map((p,j)=>i===j?{...p,[key]:value}:p)});
 // 読み取った直後の人数で決め、後から人を減らしても知らせを消さない。
 const [unread]=useState(()=>unreadSentences(text,family));
 const [removed,setRemoved]=useState<{person:Person;index:number}|null>(null);
 const [needsDraft,setNeedsDraft]=useState<{index:number;value:string}|null>(null);
 function changeNeeds(index:number,value:string){
  const needs=value.split(/[、,]/).map(s=>s.trim()).filter(Boolean);
  setNeedsDraft({index,value});
  set(index,'needs',needs);
 }
 const mark=(v:unknown)=>v==='不明'?<span className="check-badge">要確認</span>:null,unknowns=(p:Person)=>[p.ageBand,p.mobility,p.residence,p.senses,p.night,p.contactRole].filter(v=>v==='不明').length;
 const undo=removed&&<div className="undo" role="status"><span>「{removed.person.name||'家族'}」を削除しました</span><button type="button" disabled={family.people.length>=8} onClick={()=>{onChange({...family,people:[...family.people.slice(0,removed.index),removed.person,...family.people.slice(removed.index)]});setRemoved(null);}}>元に戻す</button></div>;
 const options={ageBand:['不明','子ども','成人','高齢'],mobility:['不明','自力歩行','杖・歩行器','車いす','歩行困難'],residence:['不明','同居','別居']};
 return <>
 {unread&&<div className="error reading-limit" role="alert"><strong>一度に読み取れる家族は{FAMILY_LIMIT}人までです</strong>{unread.length>0?<><p>次の文は読み取っていません。ここに書いた人は、この計画に入りません。</p><ul>{unread.map((s,i)=><li key={i}>{s}</li>)}</ul></>:<p>9人以上を書いた場合、下にいない人はこの計画に入りません。</p>}<p>下の一覧にいない家族がいるときは、その人たちの分をもう1枚作ってください。</p></div>}
 <div className="notice"><strong>家族のことを確かめてください</strong><p>読み取りに違いがあれば、その場で直せます。不明なことは不明のまま進められます。</p>{family.questions.length>0&&<div className="question-list">{family.questions.map((q,i)=><div className="question-card" key={i}><span aria-hidden="true">{i+1}</span><p>{q}</p></div>)}</div>}</div>
 <div className="people">{family.people.map((p,i)=><Fragment key={i}>{removed?.index===i&&undo}<fieldset className="person"><legend>{p.name||`家族 ${i+1}`}{unknowns(p)>0&&<span className="unknown-count">要確認 {unknowns(p)}</span>}</legend>
 <label>呼び名<input value={p.name} maxLength={24} onChange={e=>set(i,'name',e.target.value)}/></label>
 {Object.entries(options).map(([key,values])=><label key={key}>{{ageBand:'年代',mobility:'歩くときの様子',residence:'住まい'}[key]}{mark(p[key as keyof Person])}<select className={p[key as keyof Person]==='不明'?'unknown':undefined} value={p[key as keyof Person] as string} onChange={e=>set(i,key as keyof Person,e.target.value)}>{values.map(v=><option key={v}>{v}</option>)}</select></label>)}
 {([['senses','聞こえ・見え'],['night','夜の様子'],['contactRole','連絡・支援の役']] as const).map(([key,label])=><label key={key}>{label}{mark(p[key])}<input className={p[key]==='不明'?'unknown':undefined} value={p[key]} maxLength={80} onChange={e=>set(i,key,e.target.value)}/></label>)}
 <label>必要な薬・機器（「、」で区切る）<input value={needsDraft?.index===i?needsDraft.value:p.needs.join('、')} maxLength={200} onChange={e=>changeNeeds(i,e.target.value)} onBlur={()=>setNeedsDraft(null)}/></label>
 <small>入力された文：{p.evidence}</small>{family.people.length>1&&<button type="button" className="remove-person" onClick={()=>{setRemoved({person:p,index:i});onChange({...family,people:family.people.filter((_,j)=>j!==i)});}}>この人を削除</button>}
 </fieldset></Fragment>)}{removed&&removed.index>=family.people.length&&undo}</div><button type="button" disabled={family.people.length>=8} onClick={()=>onChange({...family,people:[...family.people,{name:"家族",ageBand:"不明",mobility:"不明",senses:"不明",night:"不明",needs:[],contactRole:"不明",residence:"不明",evidence:"確認画面で追加"}]})}>読み取れなかった家族を追加（最大8人）</button>
 <fieldset className="home"><legend>家と、手伝う人の確認</legend>
 <label>近くで一緒に避難を手伝う人<input placeholder="例：同居の娘。未定なら空欄" value={conditions.supporter} maxLength={40} onChange={e=>onConditions({...conditions,supporter:e.target.value})}/></label>
 <label>準備に必要な時間（分・目安）<input type="number" min={0} max={180} value={Number.isNaN(conditions.readyMinutes)?'':conditions.readyMinutes} onChange={e=>onConditions({...conditions,readyMinutes:e.target.valueAsNumber})}/></label>
 <details><summary>上の階に留まれるか検討する場合</summary><p>階数だけでは決められません。自治体のハザードマップで次の条件を確認した場合に限り「確認した」を選んでください。</p>
 {([['collapseOutside','洪水で家が倒れたり流されたりするおそれのある区域（家屋倒壊等氾濫想定区域）の外である'],['roomAbove','洪水・高潮で予想される水の深さより高い部屋があり、全員が移れる'],['supplies','水がひくまでの期間、水・食料・薬と停電・断水・トイレへの備えが足りる'],['otherHazardsChecked','土砂など、雨による他の災害のおそれがないことを自治体の資料で確認した']] as const).map(([key,label])=><label key={key}>{label}<select value={conditions[key]} onChange={e=>onConditions({...conditions,[key]:e.target.value})}><option value="unknown">わからない・未確認</option><option value="yes">確認した（条件を満たす）</option><option value="no">条件を満たさない</option></select></label>)}
 <label>その部屋の呼び名<input placeholder="例：3階の寝室" maxLength={40} value={conditions.upperRoom} onChange={e=>onConditions({...conditions,upperRoom:e.target.value})}/></label>
 </details></fieldset>
 </>;
}
