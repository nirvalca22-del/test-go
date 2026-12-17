import {join} from 'node:path';
import {rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isJunk} from './alignment.mjs';
import {createReadStream} from 'node:fs';
import {transcriptionPart} from './media.mjs';
import {readJson,atomicJson} from './repository.mjs';
import {JobError} from './schema.mjs';

const overlap=4, gapLimit=12;
const fold=text=>text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const midpoint=row=>(row.start+row.end)/2;
const clock='(?:\\d{1,3}:[0-5]\\d(?::[0-5]\\d)?(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?)';
const timing=new RegExp('^\\s*(?:[-*]\\s+)?(?:\\*\\*)?\\[?('+clock+')(?:\\s*s)?\\s*(?:-->|[–—-])\\s*('+clock+')(?:\\s*s)?\\]?(?:\\*\\*)?\\s*[:|]?\\s*(.*)$');
const singleTiming=new RegExp('^\\s*(?:[-*]\\s+)?(?:\\*\\*)?\\[('+clock+')\\](?:\\*\\*)?\\s*(.*)$');
const timeOf=token=>token.split(':').reduce((value,unit)=>value*60+Number(unit.replace(',','.')),0);

export function fromMarkdown(document,duration=Infinity){
  const section=document.match(/^#{1,6}[^\S\r\n]+(?:Clase transcrita|Transcripci[oó]n(?: autom[aá]tica)?(?: de la clase)?|Video\s*[·:–-]\s*[^\r\n]+)[^\S\r\n]*$/mi);
  const level=section?.[0].match(/^#+/)[0].length;
  const body=section?document.slice(section.index+section[0].length)
    .split(new RegExp('^#{1,'+level+'}[ \t]+','m'))[0]:document;
  const rows=[];
  let current;
  for(const line of body.split(/\r?\n/)){
    const match=line.match(timing);
    if(match){
      const start=timeOf(match[1]),end=timeOf(match[2]);
      current=start>=0&&end>start&&end<=duration+.25?{start,end:Math.min(end,duration),text:match[3].trim()}:null;
      if(current) rows.push(current);
    }else if(singleTiming.test(line)){
      const [,token,text]=line.match(singleTiming),start=timeOf(token);
      current=start>=0&&start<duration?{start,end:null,text:text.trim()}:null;
      if(current) rows.push(current);
    }else if(/^\s*$|^\s*#/.test(line)) current=null;
    else if(current&&!/^\d+$/.test(line.trim())) current.text=[current.text,line.trim()].filter(Boolean).join('\n');
  }
  rows.sort((a,b)=>a.start-b.start);
  for(const [index,row] of rows.entries()){
    if(row.end===null) row.end=rows[index+1]?.start??(Number.isFinite(duration)?duration:row.start+1);
  }
  return rows.filter(row=>row.text&&row.end>row.start);
}

export function unmarkedSections(document){
  const sections=new Map();
  let current=null;
  for(const line of document.split(/\r?\n/)){
    const match=line.match(/^\s*(?:#{1,6}\s+|\*\*)?(?:pregunta|ítem|item)\s+(\d{1,3})\s*(?:\*\*)?\s*[:.)–-]?\s*(.*)$/iu);
    if(match){current=Number(match[1]);sections.set(current,[match[2]].filter(Boolean));}
    else if(/^\s*#|^\s*(?:repaso|ranking|cuadro de mérito)\b/iu.test(line)) current=null;
    else if(current&&line.trim()) sections.get(current).push(line.trim());
  }
  return sections;
}

export function gapsIn(rows,start,end){
  const gaps=[];
  let through=start;
  for(const row of rows.filter(row=>row.end>start&&row.start<end).sort((a,b)=>a.start-b.start)){
    if(row.start-through>gapLimit) gaps.push({start:through,end:row.start});
    through=Math.max(through,Math.min(row.end,end));
  }
  if(end-through>gapLimit||through===start&&end>start) gaps.push({start:through,end});
  return gaps;
}

function merge(rows){
  const ordered=rows.sort((a,b)=>a.start-b.start),unique=[];
  for(const row of ordered){
    const prior=unique.at(-1);
    if(prior&&row.start<prior.end+.15&&fold(row.text)===fold(prior.text)) continue;
    unique.push(row);
  }
  return unique;
}

export async function transcribeAudio(audio,duration,dir,providers,report,signal,stored=[],{cacheDir,provided=[],onlySaved=false}={}){
  const priority=merge([...provided,...stored.filter(row=>
    !provided.some(source=>source.start<=midpoint(row)&&source.end>midpoint(row)))]);
  const stats={provided:provided.length,stored:stored.length,reused:0,fresh:0,failed:0,windows:0};
  if(!audio) return {segments:priority,words:[],gaps:[],stats};
  // Importación de alta calidad: la clase ya se transcribió por partes en otros equipos (Whisper large-v3)
  // y aquí solo se juntan esos tramos, con la hora de cada palabra.
  if(providers.pretranscribed){
    const heard=merge([...priority,...providers.pretranscribed.segments.filter(row=>!isJunk(row)&&
      !priority.some(source=>source.start<=midpoint(row)&&source.end>midpoint(row)))]);
    const words=merge((providers.pretranscribed.words||[]).filter(row=>heard.some(segment=>row.start<segment.end+.3&&row.end>segment.start-.3)));
    return {segments:heard,words,gaps:gapsIn(heard,0,duration),warning:'',
      stats:{...stats,windows:providers.pretranscribed.parts||0,fresh:providers.pretranscribed.parts||0}};
  }
  const missing=gapsIn(priority,0,duration);
  if(!missing.length||onlySaved&&priority.length||!(providers.transcriptionReady??providers.ready)){
    return {segments:priority,words:[],gaps:missing,stats};
  }
  report('transcribe',35,'Preparando los tramos pendientes de la grabación.');
  let cache;
  if(cacheDir){
    const hash=createHash('sha256');
    for await(const chunk of createReadStream(audio,{signal})) hash.update(chunk);
    cache=join(cacheDir,hash.digest('hex'));
  }
  // TEST-GO: tramos alineados a las ventanas de 30 s de Whisper (el tramo más el solape suma 300 s y no se
  // procesa relleno) y varios tramos a la vez. Con un proveedor remoto los tramos son de 10 min y van en paralelo.
  const span=providers.windowSeconds||(providers.localAudio?300-2*overlap:600);
  const workers=Math.max(1,Math.min(providers.concurrency||1,8));
  const windows=missing.flatMap(gap=>Array.from({length:Math.ceil((gap.end-gap.start)/span)},(_,i)=>{
    const start=gap.start+i*span;
    return {start,end:Math.min(start+span,gap.end)};
  }));
  const extension=providers.localAudio?'.wav':'.mp3';
  const parts=new Set();
  const segments=[...priority],words=[];
  let preparing=null,warning='',stop=false;
  async function read(begin,end,retry,part){
    const start=Math.max(0,begin-overlap),stop=Math.min(duration,end+overlap);
    const key=cache&&join(cache,(providers.cacheKey||'voz-v224').replace(/[^a-z0-9_-]/gi,'_')+'-'+Math.round(begin*1000)+'-'+Math.round(end*1000)+'-'+Number(retry)+'.json');
    let result=key?await readJson(key,null).catch(()=>null):null;
    if(result) stats.reused++;
    if(!result){
      signal?.throwIfAborted();
      preparing||=Promise.resolve(providers.prepare?.(report,signal));
      await preparing;
      await transcriptionPart(audio,part,start,stop,signal);
      result=await providers.speech(part,signal,{retry,seconds:stop-start});
      stats.fresh++;
      if(key&&result.segments?.length) await atomicJson(key,result).catch(()=>{});
    }
    const convert=rows=>(rows||[]).map(row=>({...row,start:start+row.start,end:Math.min(duration,start+row.end)}))
      .filter(row=>row.end>row.start&&midpoint(row)>=begin&&midpoint(row)<end);
    return {segments:convert(result.segments),words:convert(result.words)};
  }
  async function consider(start,end,retry,part){
    try{
      const result=await read(start,end,!retry,part);
      // Whisper a veces devuelve solo ruido («>>», «[Música]») para un tramo con voz:
      // ese ruido no cubre el tramo y debe reintentarse con búsqueda más amplia.
      const heard=result.segments.filter(row=>!isJunk(row));
      segments.push(...heard);
      words.push(...result.words.filter(row=>heard.some(segment=>row.start<segment.end&&row.end>segment.start)));
      if(retry){
        for(const gap of gapsIn(heard,start,end).filter(gap=>gap.end-gap.start>=25)){
          await consider(gap.start,gap.end,false,part);
        }
      }
    }catch(error){
      if(signal?.aborted||!(error instanceof JobError)) throw error;
      // Un tramo fallido se reintenta una vez antes de darlo por perdido (antes quedaba un hueco y la
      // pregunta de ese tramo terminaba «pendiente»).
      if(retry!=='again'&&!/credencial|modelo|facturaci[oó]n|l[ií]mite de uso/.test(error.message)){
        return consider(start,end,'again',part);
      }
      stats.failed++;
      warning=error.message;
      // En la nube queda en el registro por qué falló el tramo; en la app no se muestra.
      if(process.env.GITHUB_ACTIONS) console.error('  Tramo '+Math.round(start)+'–'+Math.round(end)+' s sin transcribir: '+error.message+(error.detail?' ('+error.detail+')':''));
      if(/credencial|modelo|facturaci[oó]n|l[ií]mite de uso/.test(warning)) stop=true;
    }
  }
  stats.windows=windows.length;
  let next=0,finished=0;
  report('transcribe',35,'Transcribiendo el audio · '+windows.length+' tramos'+(workers>1?', '+workers+' a la vez':'')+'.');
  async function worker(n){
    const part=join(dir,'tramo-'+n+extension);
    parts.add(part);
    while(!stop&&next<windows.length){
      const {start,end}=windows[next++];
      await consider(start,end,true,part);
      finished++;
      report('transcribe',35+Math.floor(finished*44/windows.length),'Transcribiendo el audio · '+finished+' de '+windows.length+' tramos listos.');
    }
  }
  try{
    await Promise.all(Array.from({length:Math.min(workers,windows.length)},(_,n)=>worker(n)));
  }finally{await Promise.all([...parts].map(part=>rm(part,{force:true})));}
  // Importación de la videoteca: si el proveedor llegó a su límite no se guarda un simulacro a medias;
  // lo ya transcrito queda en la caché y la próxima vez se sigue desde ahí.
  if(stop&&providers.failOnLimit&&/l[ií]mite de uso/.test(warning)) throw new JobError(warning,503);
  const combined=merge(segments);
  return {segments:combined,words:merge(words),gaps:gapsIn(combined,0,duration),warning,stats};
}
