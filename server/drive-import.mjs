// Importación automática desde una carpeta de Google Drive, en la nube y sin la PC del creador.
// El creador sube a «TEST-GO · PARA IMPORTAR» el video (MP4/MP3) y el PDF del cuestionario con la misma
// fecha en el nombre (y, si quiere, el PDF de las diapositivas). Cada subcarpeta con el nombre de un tipo
// de simulacro lo clasifica; lo suelto va a «Simulacro del día». Lo ya importado no se vuelve a descargar.
import {mkdtemp,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {extname,join} from 'node:path';
import {categories} from '../public/categories.js';
import {pairFiles,pairTitle} from './inbox.mjs';
import {readJson,atomicJson} from './repository.mjs';
import {normalizeMeta} from './review.mjs';
import {probe,joinAudio} from './media.mjs';
import {readPdf,questionsFromPdf} from './documents.mjs';

export const STATE_FILE='drive-importacion.json';
const ROLES=['media','questionnaire','presentation','transcript','extraAudio'];
const MAX_ATTEMPTS=3;
const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();

// Subcarpeta de Drive → tipo de simulacro (por su nombre visible o su clave). Sin subcarpeta: del día.
export function groupOf(folder){
  if(!folder) return 'diario';
  const name=fold(folder);
  return Object.entries(categories).find(([key,label])=>fold(label)===name||key===name)?.[0]||null;
}

// Clases listas para importar: excluye lo ya importado y lo que falló demasiadas veces; de la más antigua a la más reciente.
export function pendingPairs(files,state={}){
  const done=state.done||{},failed=state.failed||{};
  const byGroup=new Map();
  for(const file of files){
    if(done[file.id]) continue;
    const group=groupOf(file.folder);
    if(!group) continue;
    const list=byGroup.get(group)||new Map();
    const previous=list.get(file.name);
    if(!previous||String(file.modifiedTime)>String(previous.modifiedTime)) list.set(file.name,file);
    byGroup.set(group,list);
  }
  const pairs=[];
  for(const [group,list] of byGroup){
    for(const pair of pairFiles([...list.keys()],{unsorted:true}).pairs){
      const files=[...ROLES.filter(role=>pair[role]).map(role=>({...list.get(pair[role]),role})),
        ...(pair.documents||[]).map((name,index)=>({...list.get(name),role:'document'+index}))];
      if(files.some(file=>(failed[file.id]?.attempts||0)>=MAX_ATTEMPTS)) continue;
      pairs.push({group,date:pair.date,title:pairTitle(pair),files});
    }
  }
  return pairs.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.title.localeCompare(b.title));
}

// Dos PDF sin nombre que los distinga: el que trae más preguntas con alternativas es el cuestionario.
export async function sortDocuments(paths,{count}={}){
  const docs=Object.keys(paths).filter(role=>role.startsWith('document')).sort();
  if(!docs.length) return paths;
  const counter=count||(async file=>questionsFromPdf(await readPdf(file,null,null,null,true)).length);
  const scores=[];
  for(const role of docs) scores.push(await counter(paths[role]).catch(()=>0));
  const best=scores[1]>scores[0]?1:0;
  const {[docs[0]]:first,[docs[1]]:second,...rest}=paths;
  const pair=[first,second];
  return {...rest,questionnaire:pair[best],presentation:pair[1-best]};
}

// MP4 y MP3 adicional: si duran casi lo mismo son la misma clase y basta el video; si no, se unen en un solo audio.
export async function mainAudio(paths,dir,{duration=probe,join:joinFiles=joinAudio,signal}={}){
  if(!paths.extraAudio) return paths.media;
  const [video,extra]=await Promise.all([duration(paths.media,signal),duration(paths.extraAudio,signal)]);
  if(Math.abs(video-extra)<=Math.max(video,extra)*.03) return paths.media;
  return joinFiles([paths.media,paths.extraAudio],join(dir,'clase-completa.mp3'),signal);
}

// Una pasada: descarga y procesa hasta «limit» clases nuevas y las publica en la biblioteca.
export async function importFromDrive({drive,folder,root,repository,providers,processVideo,maxDuration=150*60,limit=4,
  log=()=>{},signal,now=()=>new Date(),tools={}}){
  const stateFile=join(root,STATE_FILE);
  const state=await readJson(stateFile,{done:{},failed:{}});
  state.done||={};state.failed||={};
  const files=await drive.list(folder);
  const pairs=pendingPairs(files,state);
  const summary={found:pairs.length,imported:[],failed:[]};
  if(!pairs.length){log('No hay clases nuevas en la carpeta de Drive.');return summary;}
  log(pairs.length+' clase(s) nueva(s) en Drive; se importan hasta '+limit+' en esta pasada.');
  for(const pair of pairs.slice(0,limit)){
    signal?.throwIfAborted();
    const staging=await mkdtemp(join(tmpdir(),'testgo-drive-'));
    try{
      let paths={};
      for(const file of pair.files){
        log('Descargando «'+file.name+'».');
        paths[file.role]=await drive.download(file.id,join(staging,file.role+extname(file.name).toLowerCase()),signal);
      }
      paths=await sortDocuments(paths,tools);
      const source=await mainAudio(paths,staging,{...tools,signal});
      if(source!==paths.media) log('  Se unió el MP3 adicional al audio de la clase.');
      else if(paths.extraAudio) log('  El MP3 adicional es la misma grabación que el video; se usa el video.');
      const {extraAudio,...kept}=paths;
      paths=kept;
      const job={id:randomUUID(),dir:staging,group:pair.group,title:pair.title,paths,
        meta:normalizeMeta({fecha:pair.date||''},true)};
      let last='';
      const report=(stage,percent,detail)=>{if(detail&&detail!==last){last=detail;log('  '+detail);}};
      const result=await processVideo({dir:staging,source,questionnaire:paths.questionnaire,
        presentation:paths.presentation,transcriptFile:paths.transcript,title:pair.title,providers,maxDuration,report,signal,
        cacheDir:join(root,'cache-transcripcion')});
      await repository.publish(job,result);
      const at=now().toISOString();
      for(const file of pair.files){state.done[file.id]={name:file.name,at,exam:job.id};delete state.failed[file.id];}
      summary.imported.push({title:pair.title,id:job.id,questions:result.exam?.preguntas?.length||0});
      log('Listo: «'+pair.title+'» ('+(result.exam?.preguntas?.length||0)+' preguntas).');
    }catch(error){
      if(signal?.aborted) throw error;
      for(const file of pair.files){
        const row=state.failed[file.id]||{attempts:0};
        state.failed[file.id]={name:file.name,attempts:row.attempts+1,error:String(error?.message||error).slice(0,300),at:now().toISOString()};
      }
      summary.failed.push({title:pair.title,error:String(error?.message||error)});
      log('No se pudo importar «'+pair.title+'»: '+(error?.message||error));
    }finally{
      await rm(staging,{recursive:true,force:true}).catch(()=>{});
      await atomicJson(stateFile,state);
    }
  }
  return summary;
}
