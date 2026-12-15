// 1 · Bandeja de importación automática.
// El creador deja el MP4 (o MP3) de la clase y el PDF del cuestionario en la carpeta
// «Bandeja» de los datos de TEST-GO. Cada carpeta interna corresponde a un tipo de
// simulacro; los archivos sueltos van a «Simulacro del día». Los pares se forman por la
// fecha del nombre (20.02.24, 20-02-2024, 2024-02-20…) o, si en la carpeta hay solo un
// audio y un PDF, entre ellos. Cuando un archivo deja de crecer, se importa y el original
// pasa a «Procesados».
import {mkdir,readdir,stat,rename,writeFile} from 'node:fs/promises';
import {join,extname,basename} from 'node:path';
import {categories} from '../public/categories.js';

const MEDIA=['.mp4','.mp3'],DOCS=['.pdf'],TRANSCRIPTS=['.md'];
const QUESTIONNAIRE=/sin\s*marcar|cuestionario|preguntas|en blanco/i;
const SLIDES=/ppt|diapositiva|presentaci|slides|power\s*point/i;
export const INBOX_FOLDER='Bandeja';
const DONE='Procesados',FAILED='Con errores';

// Fecha contenida en el nombre, como «2024-02-20», o null.
export function dateKey(name){
  const text=basename(name,extname(name));
  let match=text.match(/(?:^|\D)(20\d{2})\s*[._\-/]\s*(\d{1,2})\s*[._\-/]\s*(\d{1,2})(?:\D|$)/);
  if(match) return valid(match[1],match[2],match[3]);
  match=text.match(/(?:^|\D)(\d{1,2})\s*[._\-/]\s*(\d{1,2})\s*[._\-/]\s*(\d{4}|\d{2})(?:\D|$)/);
  if(match) return valid(match[3].length===2?'20'+match[3]:match[3],match[2],match[1]);
  // «29 de mayo de 2025», «29-may-25», «29 setiembre 2025».
  match=text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .match(/(?:^|[^\d])(\d{1,2})\s*(?:de\s+|[._\-/]\s*)?(ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)[a-z]*\.?\s*(?:de(?:l)?\s+|[._\-/]\s*)?(\d{4}|\d{2})(?:\D|$)/);
  if(match) return valid(match[3].length===2?'20'+match[3]:match[3],MONTHS.indexOf(match[2]==='sep'?'set':match[2])+1,match[1]);
  // «20250529» (fecha compacta).
  match=text.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/);
  if(match) return valid(match[1],match[2],match[3]);
  return null;
}
const MONTHS=['ene','feb','mar','abr','may','jun','jul','ago','set','oct','nov','dic'];
function valid(year,month,day){
  const y=Number(year),m=Number(month),d=Number(day);
  if(m<1||m>12||d<1||d>31) return null;
  return y+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
}

// Forma los pares de una carpeta. Devuelve {pairs:[{media,questionnaire,transcript,date}],waiting:[nombres]}.
// Con unsorted, dos PDF sin nombre que los distinga se devuelven en «documents» para decidir por su contenido.
export function pairFiles(names,{unsorted=false}={}){
  const kind=name=>{
    const ext=extname(name).toLowerCase();
    return MEDIA.includes(ext)?'media':DOCS.includes(ext)?'questionnaire':TRANSCRIPTS.includes(ext)?'transcript':null;
  };
  const files=names.filter(name=>kind(name)&&!name.startsWith('.')&&!name.startsWith('~$'));
  const groups=new Map(),undated=[];
  for(const name of files){
    const key=dateKey(name);
    if(!key){undated.push(name);continue;}
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(name);
  }
  const pairs=[],waiting=[];
  const build=(list,date)=>{
    const byKind={media:[],questionnaire:[],transcript:[]};
    for(const name of list) byKind[kind(name)].push(name);
    // Dos PDF: el «sin marcar» / «cuestionario» / «preguntas» es el cuestionario y el otro, las diapositivas.
    let presentation=null,documents=null,extraAudio=null;
    if(byKind.questionnaire.length===2){
      const blank=byKind.questionnaire.filter(name=>QUESTIONNAIRE.test(name));
      const slides=byKind.questionnaire.filter(name=>SLIDES.test(name)&&!QUESTIONNAIRE.test(name));
      if(blank.length===1){presentation=byKind.questionnaire.find(name=>name!==blank[0]);byKind.questionnaire=blank;}
      else if(slides.length===1){presentation=slides[0];byKind.questionnaire=byKind.questionnaire.filter(name=>name!==slides[0]);}
      else if(unsorted){documents=byKind.questionnaire;byKind.questionnaire=[null];}
    }
    // Un MP4 y además un MP3 con la misma fecha: el video es la clase y el MP3, audio adicional.
    if(byKind.media.length===2){
      const video=byKind.media.filter(name=>extname(name).toLowerCase()==='.mp4');
      if(video.length===1){extraAudio=byKind.media.find(name=>name!==video[0]);byKind.media=video;}
    }
    if(byKind.media.length===1&&byKind.questionnaire.length===1&&byKind.transcript.length<=1){
      pairs.push({media:byKind.media[0],questionnaire:byKind.questionnaire[0],presentation,transcript:byKind.transcript[0]||null,date,
        ...(extraAudio?{extraAudio}:{}),...(documents?{documents}:{})});
    }else waiting.push(...list);
  };
  for(const [date,list] of groups) build(list,date);
  if(undated.length){
    // Sin fecha: solo se emparejan si no queda ambigüedad en la carpeta.
    if(!groups.size) build(undated,null);
    else waiting.push(...undated);
  }
  return {pairs,waiting:waiting.sort()};
}

// Título del simulacro: el nombre de las diapositivas o del cuestionario (si no es el «sin marcar»); si no, el del audio.
export const pairTitle=pair=>titleFrom(pair.presentation||(pair.questionnaire&&!QUESTIONNAIRE.test(pair.questionnaire)?pair.questionnaire:pair.media));
export function titleFrom(name){
  return basename(name,extname(name)).replace(/[_]+/g,' ').replace(/\s+/g,' ').trim().slice(0,180)||'Simulacro importado';
}

const folderGroups=()=>[[null,'diario'],...Object.entries(categories).map(([key,label])=>[label,key])];

export function createInbox({root,intake,interval=20000,settle=15000,enabled=true,now=()=>Date.now()}){
  const base=join(root,INBOX_FOLDER);
  const seen=new Map(),events=[];
  let timer=null,running=null,waiting=[],lastScan=null;
  const log=(text,level='info')=>{
    events.unshift({at:new Date(now()).toISOString(),text,level});
    events.length=Math.min(events.length,30);
  };
  async function prepare(){
    await mkdir(base,{recursive:true});
    for(const [label] of folderGroups()) if(label) await mkdir(join(base,label),{recursive:true});
    await mkdir(join(base,DONE),{recursive:true});
    const guide=join(base,'LEEME.txt');
    await stat(guide).catch(()=>writeFile(guide,'Deja aquí el MP4 (o MP3) de la clase y el PDF del cuestionario.\r\n'+
      'Archivos sueltos: Simulacro del día. Para otro tipo, usa su carpeta.\r\n'+
      'Para emparejar varios a la vez, incluye la fecha en ambos nombres (por ejemplo 20.02.24).\r\n'+
      'TEST-GO los importa solo y mueve los originales a "Procesados".\r\n'));
  }
  // Un archivo está listo cuando su tamaño no cambió desde la revisión anterior y no se modificó hace poco.
  async function ready(path){
    const info=await stat(path).catch(()=>null);
    if(!info||!info.size) return false;
    const prior=seen.get(path);
    seen.set(path,{size:info.size,mtime:info.mtimeMs});
    return Boolean(prior&&prior.size===info.size&&prior.mtime===info.mtimeMs&&now()-info.mtimeMs>=settle);
  }
  async function move(folder,name,target){
    const destination=join(base,target);
    await mkdir(destination,{recursive:true});
    let output=join(destination,name);
    if(await stat(output).then(()=>true,()=>false)) output=join(destination,basename(name,extname(name))+' ('+now()+')'+extname(name));
    await rename(join(folder,name),output);
    seen.delete(join(folder,name));
  }
  async function scanOnce(){
    await prepare();
    const pending=[];
    for(const [label,group] of folderGroups()){
      const folder=label?join(base,label):base;
      const names=(await readdir(folder,{withFileTypes:true}).catch(()=>[])).filter(entry=>entry.isFile()).map(entry=>entry.name);
      const {pairs,waiting:loose}=pairFiles(names);
      pending.push(...loose.map(name=>(label?label+'/':'')+name));
      for(const pair of pairs){
        const parts=[pair.media,pair.questionnaire,pair.presentation,pair.transcript,pair.extraAudio].filter(Boolean);
        const states=await Promise.all(parts.map(name=>ready(join(folder,name))));
        if(states.includes(false)){pending.push(...parts.map(name=>(label?label+'/':'')+name+' (copiándose)'));continue;}
        const title=pairTitle(pair);
        try{
          await intake({group,title,date:pair.date,files:{media:join(folder,pair.media),questionnaire:join(folder,pair.questionnaire),
            ...(pair.presentation?{presentation:join(folder,pair.presentation)}:{}),
            ...(pair.transcript?{transcript:join(folder,pair.transcript)}:{})}});
          for(const name of parts) await move(folder,name,DONE);
          log('Importación iniciada: '+title+' ('+categories[group]+').');
        }catch(error){
          if(error?.retry){pending.push(...parts.map(name=>(label?label+'/':'')+name+' (en espera)'));continue;}
          for(const name of parts) await move(folder,name,FAILED).catch(()=>{});
          log('No se pudo importar '+title+': '+(error?.message||'error desconocido')+' Los archivos están en «'+FAILED+'».','error');
        }
      }
    }
    waiting=pending;
    lastScan=new Date(now()).toISOString();
  }
  function scan(){
    if(!running) running=scanOnce().catch(error=>log('Error al revisar la bandeja: '+error.message,'error')).finally(()=>{running=null;});
    return running;
  }
  function start(){
    if(!enabled||timer) return;
    void scan();
    timer=setInterval(()=>void scan(),interval);
    timer.unref?.();
  }
  function stop(){clearInterval(timer);timer=null;}
  const status=()=>({enabled,folder:base,folders:folderGroups().filter(([label])=>label).map(([label,group])=>({label,group})),
    waiting,events:events.slice(0,15),lastScan});
  return {start,stop,scan,status,folder:base,log};
}
