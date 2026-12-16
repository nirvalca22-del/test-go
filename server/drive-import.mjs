// Importación automática desde una carpeta de Google Drive, en la nube y sin la PC del creador.
// El creador sube a «TEST-GO · PARA IMPORTAR» el video (MP4/MP3) y el PDF del cuestionario con la misma
// fecha en el nombre (y, si quiere, el PDF de las diapositivas). Cada subcarpeta con el nombre de un tipo
// de simulacro lo clasifica; lo suelto va a «Simulacro del día». Lo ya importado no se vuelve a descargar.
import {mkdir,mkdtemp,readdir,rm,stat,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname,extname,join} from 'node:path';
import {categories} from '../public/categories.js';
import {pairFiles,pairTitle} from './inbox.mjs';
import {readJson,atomicJson} from './repository.mjs';
import {normalizeMeta} from './review.mjs';
import {probe,joinAudio} from './media.mjs';
import {readPdf,questionsFromPdf} from './documents.mjs';
import {extractArchive,packagesIn,simulacroName,subjectLabel,orderedNames,wanted} from './drive-archive.mjs';
import {extractRemoteEntry,safePath} from './zip.mjs';

export const STATE_FILE='drive-importacion.json';
const ROLES=['media','questionnaire','presentation','transcript','extraAudio'];
const MAX_ATTEMPTS=3;
const exists=path=>stat(path).then(()=>true,()=>false);

// Deja en la carpeta solo los archivos que se van a importar: lo demás del ZIP ocupa disco sin servir.
async function keepOnly(dir,paths){
  for(const entry of await readdir(dir,{recursive:true,withFileTypes:true})){
    if(!entry.isFile()) continue;
    const path=join(entry.parentPath??entry.path,entry.name);
    if(!paths.has(path)) await rm(path,{force:true});
  }
}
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

// Una pasada: descarga y procesa las clases nuevas (sueltas o dentro de un ZIP) y las publica en la biblioteca.
// Cada simulacro recibe su número (1 = el más antiguo) y su nombre: «1) Resolucion Simulacro Penal (29-5-25)».
// keep: carpeta que se conserva entre pasadas (la acción de GitHub la guarda) con lo ya extraído y aún sin importar,
// para no volver a bajar un ZIP grande en cada pasada. Lo importado se borra de ahí enseguida.
export async function importFromDrive({drive,folder,root,repository,providers,processVideo,maxDuration=360*60,limit=4,
  log=()=>{},signal,now=()=>new Date(),tools={},label='Resolucion Simulacro Penal',deadline=Infinity,keep=null}){
  const stateFile=join(root,STATE_FILE),indexFile=join(root,'videoteca.json');
  const state=await readJson(stateFile,{done:{},failed:{}});
  state.done||={};state.failed||={};state.numbers||={};state.lastNumber||=0;
  const save=()=>atomicJson(stateFile,state);
  const files=await drive.list(folder);
  const archives=files.filter(file=>extname(file.name).toLowerCase()==='.zip'&&!state.done[file.id]);
  const summary={found:0,imported:[],failed:[],skipped:[]};
  const work=await mkdtemp(join(tmpdir(),'testgo-drive-'));
  try{
    // 1 · Unidades: paquetes de cada ZIP pendiente y clases sueltas.
    const units=[];
    const remote=new Map();
    // Fechas ya tomadas (importadas o en cola) por cada ZIP: el mismo simulacro en dos ZIP se importa una sola vez,
    // aunque los dos ZIP se llamen igual (cada uno se reconoce por su ID de Drive, no por su nombre).
    const claimed=new Map();
    for(const key of new Set([...Object.keys(state.done),...Object.keys(state.numbers)])){
      const cut=key.lastIndexOf(':');
      if(cut>0&&!claimed.has(key.slice(cut+1))) claimed.set(key.slice(cut+1),key.slice(0,cut));
    }
    for(const archive of archives){
      const attempts=state.failed[archive.id]?.attempts||0;
      if(attempts>=MAX_ATTEMPTS) continue;
      try{
        const dir=keep?join(keep,archive.id):join(work,archive.id);
        const marker=keep?join(keep,archive.id+'.extraido'):null;
        const indexPath=join(keep||work,archive.id+'.indice.json');
        let zipOpened=null;
        if(marker&&await exists(marker)){
          log('Se usa lo ya extraído de «'+archive.name+'» en una pasada anterior.');
          if(await exists(indexPath)){
            const index=await readJson(indexPath,{});
            // Si un archivo se borró sin quedar importado (por ejemplo, una pasada que no llegó a guardarse),
            // vuelve su marca vacía: así el simulacro se reconoce otra vez y se baja de nuevo cuando le toca.
            for(const target of Object.keys(index)){
              if(await exists(target)) continue;
              await mkdir(dirname(target),{recursive:true});
              await writeFile(target,'');
            }
            remote.set(archive.id,{index,open:null});
          }
        }else if(drive.zip&&await drive.zip(archive.id).then(opened=>{zipOpened=opened;return true;},error=>{
          if(!error?.noRange) throw error;
          log('No se pudo leer «'+archive.name+'» por partes ('+error.message+'); se descarga entero.');
          return false;
        })){
          // Sin bajar el ZIP entero: se lee su índice y se deja una marca vacía por archivo; cada simulacro
          // se descarga recién cuando le toca y se borra al terminar.
          await rm(dir,{recursive:true,force:true});
          await mkdir(dir,{recursive:true});
          log('Leyendo el índice de «'+archive.name+'» sin descargarlo entero.');
          const opened=zipOpened;
          const index={};
          for(const entry of opened.entries){
            if(entry.directory||!wanted(entry.name)) continue;
            const target=safePath(dir,entry.name);
            if(!target) continue;
            await mkdir(dirname(target),{recursive:true});
            await writeFile(target,'');
            index[target]={name:entry.name,method:entry.method,compressed:entry.compressed,size:entry.size,offset:entry.offset,flags:entry.flags};
          }
          await atomicJson(indexPath,index);
          remote.set(archive.id,{index,open:opened});
        }else{
          await rm(dir,{recursive:true,force:true});
          await mkdir(dir,{recursive:true});
          log('Descargando el archivo comprimido «'+archive.name+'».');
          const zip=await drive.download(archive.id,join(work,archive.id+'.zip'),signal);
          await (tools.extract||extractArchive)(zip,dir,{signal});
          await rm(zip,{force:true});
        }
        const {packages,skipped,loose}=await packagesIn(dir);
        log('«'+archive.name+'»: '+packages.length+' simulacro(s) reconocido(s) por su fecha.');
        for(const row of skipped){summary.skipped.push(row);log('  Sin importar (archivos de la fecha '+row.date+' no forman un simulacro claro): '+row.files.join(', '));}
        if(loose.length) log('  Sin fecha en el nombre, no se importan: '+loose.join(', '));
        for(const pack of packages){
          const owner=claimed.get(pack.date);
          if(owner&&owner!==archive.id) log('  Ya está en otro archivo, se salta: simulacro del '+pack.date+'.');
        }
        const pending=packages.filter(pack=>(claimed.get(pack.date)??archive.id)===archive.id&&!state.done[archive.id+':'+pack.date]
          &&(state.failed[archive.id+':'+pack.date]?.attempts||0)<MAX_ATTEMPTS);
        for(const pack of pending) claimed.set(pack.date,archive.id);
        if(keep){
          await keepOnly(dir,new Set(pending.flatMap(pack=>pack.files.map(file=>file.path))));
          if(pending.length) await writeFile(marker,archive.name);
        }
        if(!pending.length){
          state.done[archive.id]={name:archive.name,at:now().toISOString()};
          if(keep){await rm(dir,{recursive:true,force:true});await rm(marker,{force:true});await rm(indexPath,{force:true});}
          continue;
        }
        for(const pack of pending){
          const {date,files:inside,documents,subject,...paths}=pack;
          (documents||[]).forEach((path,index)=>{paths['document'+index]=path;});
          units.push({key:archive.id+':'+date,date,subject,group:'diario',origin:archive.name,local:paths,
            originals:inside.map(file=>file.name),archive:archive.id,localFiles:inside.map(file=>file.path)});
        }
      }catch(error){
        if(signal?.aborted) throw error;
        state.failed[archive.id]={name:archive.name,attempts:attempts+1,error:String(error?.message||error).slice(0,300),at:now().toISOString()};
        summary.failed.push({title:archive.name,error:String(error?.message||error)});
        log('No se pudo abrir «'+archive.name+'»: '+(error?.message||error));
      }
    }
    for(const pair of pendingPairs(files.filter(file=>extname(file.name).toLowerCase()!=='.zip'),state))
      units.push({key:pair.files.find(file=>file.role==='media').id,date:pair.date,group:pair.group,origin:'Drive',remote:pair.files,
        originals:pair.files.map(file=>file.name),fallbackTitle:pair.title});
    // 2 · Números en orden de fecha, del más antiguo al más reciente; los ya asignados se conservan.
    units.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999')||a.key.localeCompare(b.key));
    for(const unit of units) state.numbers[unit.key]||=++state.lastNumber;
    await save();
    summary.found=units.length;
    if(!units.length){log('No hay clases nuevas en la carpeta de Drive.');return summary;}
    log(units.length+' simulacro(s) nuevo(s); se importan hasta '+limit+' en esta pasada.');
    const index=await readJson(indexFile,[]);
    // 3 · Importación de cada simulacro, con todos sus archivos juntos.
    for(const unit of units.slice(0,limit)){
      signal?.throwIfAborted();
      if(now().getTime()>deadline){log('Se acabó el tiempo de esta pasada; lo demás sigue en la próxima.');break;}
      const title=label?simulacroName(state.numbers[unit.key],unit.date,subjectLabel(label,unit.subject)):unit.fallbackTitle;
      const staging=await mkdtemp(join(work,'clase-'));
      try{
        let paths={...unit.local};
        const zipped=remote.get(unit.archive);
        if(zipped){
          // Solo los archivos de este simulacro, y solo si no se bajaron completos en una pasada anterior.
          const missing=[];
          for(const path of unit.localFiles||[]){
            const entry=zipped.index[path]??Object.entries(zipped.index).find(([key])=>key.toLowerCase()===path.toLowerCase())?.[1];
            if(entry&&(await stat(path).catch(()=>null))?.size!==entry.size) missing.push([path,entry]);
          }
          if(missing.length){
            await tools.ensureSpace?.(missing.reduce((sum,[,entry])=>sum+entry.size,0));
            zipped.open||=await drive.zip(unit.archive);
            for(const [path,entry] of missing){
              log('Descargando «'+entry.name+'» ('+Math.max(1,Math.round(entry.size/1024**2))+' MB).');
              await extractRemoteEntry(zipped.open,entry,path,{signal});
            }
          }
        }
        for(const file of unit.remote||[]){
          log('Descargando «'+file.name+'».');
          paths[file.role]=await drive.download(file.id,join(staging,file.role+extname(file.name).toLowerCase()),signal);
        }
        paths=await sortDocuments(paths,tools);
        const source=await mainAudio(paths,staging,{...tools,signal});
        if(source!==paths.media) log('  Se unió el MP3 adicional al audio de la clase.');
        else if(paths.extraAudio) log('  El MP3 adicional es la misma grabación que el video; se usa el video.');
        const {extraAudio,...kept}=paths;
        const names=orderedNames(title,{...kept,extraAudio});
        paths=kept;
        log('Importando «'+title+'».');
        const job={id:randomUUID(),dir:staging,group:unit.group,title,paths,meta:normalizeMeta({fecha:unit.date||''},true)};
        let last='';
        const report=(stage,percent,detail)=>{if(detail&&detail!==last){last=detail;log('  '+detail);}};
        const result=await processVideo({dir:staging,source,questionnaire:paths.questionnaire,
          presentation:paths.presentation,transcriptFile:paths.transcript,title,providers,maxDuration,report,signal,
          cacheDir:join(root,'cache-transcripcion')});
        if(result?.exam) result.exam.titulo_simulacro=title;
        await repository.publish(job,result);
        const at=now().toISOString();
        state.done[unit.key]={name:title,at,exam:job.id};
        for(const file of unit.remote||[]){state.done[file.id]={name:file.name,at,exam:job.id};delete state.failed[file.id];}
        delete state.failed[unit.key];
        index.push({numero:state.numbers[unit.key],nombre:title,fecha:unit.date,origen:unit.origin,simulacro:job.id,
          archivos:Object.fromEntries(unit.originals.map(name=>[name,names[name]||null]).filter(([,value])=>value)),
          preguntas:result.exam?.preguntas?.length||0});
        index.sort((a,b)=>a.numero-b.numero);
        await atomicJson(indexFile,index);
        summary.imported.push({title,id:job.id,questions:result.exam?.preguntas?.length||0});
        if(keep) for(const path of unit.localFiles||[]) await rm(path,{force:true});
        log('Listo: «'+title+'» ('+(result.exam?.preguntas?.length||0)+' preguntas).');
      }catch(error){
        if(signal?.aborted||error?.status===507) throw error;
        const keys=new Set([unit.key,...(unit.remote||[]).map(file=>file.id)]);
        for(const key of keys){
          const row=state.failed[key]||{attempts:0};
          state.failed[key]={name:title,attempts:row.attempts+1,error:String(error?.message||error).slice(0,300),at:now().toISOString()};
        }
        summary.failed.push({title,error:String(error?.message||error)});
        log('No se pudo importar «'+title+'»: '+(error?.message||error));
      }finally{
        await rm(staging,{recursive:true,force:true}).catch(()=>{});
        await save();
      }
    }
    // Un ZIP queda terminado cuando ya no le quedan simulacros por intentar.
    for(const archive of archives){
      if(state.done[archive.id]) continue;
      const left=units.some(unit=>unit.archive===archive.id&&!state.done[unit.key]&&(state.failed[unit.key]?.attempts||0)<MAX_ATTEMPTS);
      if(!left&&units.some(unit=>unit.archive===archive.id)){
        state.done[archive.id]={name:archive.name,at:now().toISOString()};
        if(keep){
          await rm(join(keep,archive.id),{recursive:true,force:true});
          await rm(join(keep,archive.id+'.extraido'),{force:true});
          await rm(join(keep,archive.id+'.indice.json'),{force:true});
        }
      }
    }
    await save();
    return summary;
  }finally{
    await rm(work,{recursive:true,force:true}).catch(()=>{});
  }
}
