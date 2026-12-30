import type {Family} from './schema';
export const FAMILY_LIMIT=8;
// 上限に届いた読み取りでは、続きの人が落ちていることがある。
// 誰の根拠にも使われなかった文を返す。上限に届いていなければ null。
export function unreadSentences(text:string,family:Family):string[]|null{
 if(family.people.length<FAMILY_LIMIT)return null;
 return text.split(/[。\n；;]/).map(s=>s.trim()).filter(Boolean)
  .filter(s=>!family.people.some(p=>p.evidence.trim()&&(p.evidence.includes(s)||s.includes(p.evidence.trim()))));
}
