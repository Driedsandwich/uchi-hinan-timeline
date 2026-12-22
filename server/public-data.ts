import {inflateSync} from 'node:zlib';
import { PNG } from 'pngjs';
import { z } from 'zod';
import { pointSchema, hazardIds, type Point, type Hazard, type Shelter, type ShelterResult } from '../src/core/schema';
import { classifyPixel,hazardUrl,layers,tilePixel } from '../src/core/hazards';
import { selectShelters } from '../src/core/rules';
import {discardBody, readLimitedBody} from './response-body';
export type Fetcher=typeof fetch;
export async function boundedFetch(
 url:string, fetcher:Fetcher=fetch, cap=4_000_000, signal=AbortSignal.timeout(9000), charge?:(bytes:number)=>void
){
 const r=await fetcher(url,{signal,redirect:'error',headers:{Accept:'application/json,image/png'}});
 if(!r.ok){discardBody(r);throw new Error(`HTTP ${r.status}`);}
 return readLimitedBody(r,cap,signal,charge);
}
export async function geocode(address:string,fetcher:Fetcher=fetch):Promise<Point[]>{
 const raw:unknown=JSON.parse((await boundedFetch(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(address)}`,fetcher,256_000)).toString());
 if(!Array.isArray(raw))throw new Error('住所検索の応答形式が不正です');
 if(raw.length>1000)throw new Error('住所検索の応答件数が多すぎます');
 const schema=z.array(z.object({geometry:z.object({type:z.literal('Point'),coordinates:z.tuple([z.number(),z.number()])}),properties:z.object({title:z.string()})}));
 return schema.parse(raw.slice(0,8)).map(f=>pointSchema.parse({label:f.properties.title,lon:f.geometry.coordinates[0],lat:f.geometry.coordinates[1]}));
}
const tileSize=256;
const tileChannels:Partial<Record<number,number>>={0:1,2:3,3:1,4:2,6:4};
function checkTile(buffer:Buffer){
 const invalid=()=>new Error('256px PNG ではありません');
 if(buffer.toString('hex',0,8)!=='89504e470d0a1a0a')throw invalid();
 let expandedSize=0;
 const imageData:Buffer[]=[];
 for(let offset=8;offset+12<=buffer.length;){
  const length=buffer.readUInt32BE(offset),type=buffer.toString('latin1',offset+4,offset+8);
  const start=offset+8,end=start+length,next=end+4;
  if(next>buffer.length||(offset===8)!==(type==='IHDR'))throw invalid();
  if(type==='IHDR'){
   if(length!==13||buffer.readUInt32BE(start)!==tileSize||buffer.readUInt32BE(start+4)!==tileSize||buffer[start+12]!==0)throw invalid();
   const depth=buffer[start+8],channels=tileChannels[buffer[start+9]];
   if(!channels||![1,2,4,8,16].includes(depth))throw invalid();
   expandedSize=(Math.ceil(tileSize*channels*depth/8)+1)*tileSize;
  }
  if(type==='IDAT')imageData.push(buffer.subarray(start,end));
  if(type==='IEND'){
   if(length!==0||next!==buffer.length||!imageData.length)throw invalid();
   if(inflateSync(Buffer.concat(imageData),{maxOutputLength:expandedSize}).length!==expandedSize)throw invalid();
   return;
  }
  offset=next;
 }
 throw invalid();
}
export function readTile(buffer:Buffer,px:number,py:number){
 checkTile(buffer);
 const png=PNG.sync.read(buffer,{checkCRC:true});const idx=(py*png.width+px)*4;return Array.from(png.data.subarray(idx,idx+4));
}
export async function hazardsAt(p:Point,fetcher:Fetcher=fetch):Promise<Hazard[]>{
 const pixel=tilePixel(p.lon,p.lat);return Promise.all(hazardIds.map(async id=>{
  const source=hazardUrl(id,pixel),base={id,name:layers[id].name,source,pixel,checkedAt:new Date().toISOString()};
  try{const data=await boundedFetch(source,fetcher,1_000_000);const rgba=readTile(data,pixel.px,pixel.py);return {...base,rgba,...classifyPixel(id,rgba)};}
  catch(e){
   // 地理院のハザードのタイルは、着色する区域が無い所の切れ端を置かない（404）。透明の切れ端と同じ「着色なし」に寄せる。それ以外の失敗は取得できずのまま。
   if(e instanceof Error&&e.message==='HTTP 404')return {...base,status:'uncolored' as const,label:'この地点の地図に着色なし（区域の指定が無いか未整備・安全の証明ではありません）'};
   return {...base,status:'unavailable' as const,label:'取得できませんでした（区域外とは判定しません）',error:e instanceof Error&&/^HTTP \d+$/.test(e.message)?e.message:'通信・画像の読み取りに失敗'};}
 }));
}
const featureSchema=z.object({geometry:z.object({type:z.literal('Point'),coordinates:z.tuple([z.number(),z.number()])}),properties:z.object({name:z.string(),address:z.string().nullish(),remarks:z.string().nullish()}).catchall(z.unknown())});
export function parseShelters(raw:unknown,source:string):Shelter[]{
 const collection=z.object({type:z.literal('FeatureCollection'),features:z.array(z.unknown()).max(20000)}).parse(raw);
 return collection.features.flatMap(f=>{const v=featureSchema.safeParse(f);if(!v.success)return [];const {geometry:g,properties:p}=v.data;
  if(!pointSchema.safeParse({lat:g.coordinates[1],lon:g.coordinates[0],label:p.name}).success)return [];
  return [{name:p.name.slice(0,160),address:(p.address||'').slice(0,200),remarks:(p.remarks||'').slice(0,500),lon:g.coordinates[0],lat:g.coordinates[1],disasters:[1,2,3,4,5,6,7,8].filter(n=>p[`disaster${n}`]===1),distanceM:0,source}];
 });
}
export function shelterFetchBudget(){
 return {signal:AbortSignal.timeout(6000),remaining:3_000_000};
}
export async function sheltersAt(p:Point,required:number[],fetcher:Fetcher=fetch,budget=shelterFetchBudget()):Promise<ShelterResult>{
 const t=tilePixel(p.lon,p.lat,10),sources:string[]=[];const type=String(required[0]??1).padStart(2,'0');
 // 隣接8枚まで。境界の近くでも隣のタイルの候補を落とさない。
 for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)sources.push(`https://cyberjapandata.gsi.go.jp/xyz/skhb${type}/10/${t.x+dx}/${t.y+dy}.geojson`);
 const charge=(bytes:number)=>{
  const remaining=budget.remaining;
  budget.remaining=Math.max(0,remaining-bytes);
  if(bytes>remaining)throw new Error('避難場所の応答が合計上限を超えました');
 };
 const result=await Promise.allSettled(sources.map(async url=>{
  const data=await boundedFetch(url,fetcher,750_000,budget.signal,charge);
  return parseShelters(JSON.parse(data.toString()),url);
 }));
 return {candidates:selectShelters(result.flatMap(r=>r.status==='fulfilled'?r.value:[]),p,required),required,sources,failed:result.filter(r=>r.status==='rejected').length,total:sources.length,checkedAt:new Date().toISOString()};
}
