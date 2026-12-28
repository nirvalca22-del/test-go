// TEST-GO: la app de la PC trae los simulacros que la nube (GitHub Actions) importó desde Drive.
// Lee la biblioteca pública del repositorio (videoteca.json y Simulacros/<id>/…) y copia a la biblioteca local
// los simulacros que faltan. Un simulacro que ya está en la PC solo se actualiza si nadie lo cambió en la PC
// desde la última copia (así no se pierden claves revisadas a mano ni un simulacro borrado). El audio se baja
// después, uno a la vez; mientras tanto el simulacro ya se puede practicar.
// TESTGO_NUBE: dirección base de la biblioteca (por omisión la del repositorio test-go); «off» lo apaga.
import {mkdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {randomUUID,createHash} from 'node:crypto';
import {atomicJson,readJson,recordFiles,validId} from './repository.mjs';
import {preserveManual} from './review.mjs';

export const DEFAULT_CLOUD='https://raw.githubusercontent.com/nirvalca22-del/test-go/main/biblioteca/';
const SYNC_FILE='nube.json';
const assetFiles=['markdown','questionnaire','pdfSlides','pptSlides','pptxSlides'];

const fingerprint=row=>createHash('sha256').update(JSON.stringify({exam:row.exam,sources:row.sources||{},ranking:row.ranking||null})).digest('hex').slice(0,16);

export function createCloudLibrary({repository,env=process.env,fetcher=fetch,onChange=()=>{},log=()=>{}}){
  const setting=String(env.TESTGO_NUBE??'').trim();
  const base=setting.toLowerCase()==='off'?'':(setting||DEFAULT_CLOUD).replace(/\/?$/,'/');
  const stateFile=join(repository.root,SYNC_FILE);
  let running=null,timer=null,last={state:'idle',added:0,updated:0,audio:0,error:''};

  async function get(path,{json=true,timeout=60000}={}){
    const response=await fetcher(base+path,{signal:AbortSignal.timeout(timeout)});
    if(!response.ok) throw Error('La nube respondió '+response.status+' para '+path);
    return json?response.json():response;
  }
  async function download(path,target,timeout){
    const response=await get(path,{json:false,timeout});
    if(!response.body) throw Error('Archivo vacío: '+path);
    const temporary=target+'.'+randomUUID()+'.tmp';
    try{
      await pipeline(Readable.fromWeb(response.body),createWriteStream(temporary));
      await rename(temporary,target);
    }finally{await rm(temporary,{force:true});}
  }
  async function sync(){
    if(!base) return last;
    const state=await readJson(stateFile,{copies:{}});
    state.copies||={};
    const list=await get('videoteca.json');
    const ids=[...new Set((Array.isArray(list)?list:[]).map(row=>row?.simulacro).filter(id=>typeof id==='string'&&validId(id)))];
    let added=0,updated=0,audio=0;
    const pendingAudio=[];
    for(const id of ids){
      const remote=await get('Simulacros/'+id+'/simulacro.json').catch(()=>null);
      if(!remote?.exam?.preguntas?.length||remote.id!==id||remote.deleted) continue;
      const local=await readJson(repository.examFile(id),null);
      const copy=state.copies[id];
      // Huella de lo publicado: fecha y contenido. Una corrección en la nube que no cambió la fecha también se baja.
      const mark=remote.updated+':'+fingerprint(remote);
      const untouched=local&&copy&&!copy.touched&&local.updated===copy.local;
      if(local&&!untouched){
        if(local.deleted||!copy) continue;
        if(copy.remote===mark){
          if(remote.assets?.includes('audio')&&!local.assets?.includes('audio')) pendingAudio.push(id);
          continue;
        }
        // Cambiado en la PC y también en la nube: entra el texto nuevo de la nube, pero se conservan las
        // correcciones hechas a mano en la PC (claves, textos, cortes, ranking, nombre y grupo).
        const {preguntas,sources}=preserveManual(local,{preguntas:remote.exam.preguntas,sources:remote.sources||{}});
        const merged={...remote,group:local.group??remote.group,meta:local.meta??remote.meta,
          exam:{...remote.exam,titulo_simulacro:local.exam?.titulo_simulacro||remote.exam.titulo_simulacro,preguntas},sources,
          ranking:local.ranking?.manual?local.ranking:remote.ranking,history:local.history||remote.history,
          assets:local.assets||[],updated:new Date().toISOString()};
        await repository.exclusive(id,()=>atomicJson(repository.examFile(id),merged));
        state.copies[id]={remote:mark,local:merged.updated,touched:true};
        await atomicJson(stateFile,state);
        if(remote.assets?.includes('audio')&&!merged.assets.includes('audio')) pendingAudio.push(id);
        updated++;onChange();
        continue;
      }
      if(local&&copy.remote===mark){
        if(remote.assets?.includes('audio')&&!local.assets?.includes('audio')) pendingAudio.push(id);
        continue;
      }
      const dir=repository.examDir(id);
      await mkdir(dir,{recursive:true});
      const assets=[];
      for(const key of assetFiles){
        if(!remote.assets?.includes(key)) continue;
        try{await download('Simulacros/'+id+'/'+recordFiles[key],join(dir,recordFiles[key]),120000);assets.push(key);}
        catch(error){log('No se pudo traer '+recordFiles[key]+' de «'+remote.exam.titulo_simulacro+'»: '+error.message);}
      }
      const hasAudio=await stat(join(dir,recordFiles.audio)).then(info=>info.size>0,()=>false);
      if(hasAudio) assets.push('audio');
      else if(remote.assets?.includes('audio')) pendingAudio.push(id);
      const entry={...remote,assets:remote.assets.filter(key=>assets.includes(key)),updated:remote.updated};
      await repository.exclusive(id,()=>atomicJson(repository.examFile(id),entry));
      state.copies[id]={remote:mark,local:entry.updated};
      await atomicJson(stateFile,state);
      if(local) updated++;else added++;
      onChange();
    }
    // Un simulacro que la nube retiró (por ejemplo, al volver a importar todo en alta calidad) también se retira
    // de la PC, salvo que alguien lo haya cambiado en la PC desde la última copia.
    let removed=0;
    if(ids.length) for(const [id,copy] of Object.entries(state.copies)){
      if(ids.includes(id)) continue;
      await repository.exclusive(id,async()=>{
        const row=await readJson(repository.examFile(id),null);
        if(row&&!row.deleted&&!copy.touched&&row.updated===copy.local){
          await atomicJson(repository.examFile(id),{id,deleted:true,updated:new Date().toISOString()});
          removed++;
        }
      });
      delete state.copies[id];
      await atomicJson(stateFile,state);
    }
    if(removed) onChange();
    for(const id of pendingAudio){
      const dir=repository.examDir(id),target=join(dir,recordFiles.audio);
      try{
        await download('Simulacros/'+id+'/'+recordFiles.audio,target,30*60000);
        await repository.exclusive(id,async()=>{
          const row=await readJson(repository.examFile(id),null);
          if(!row||row.deleted) return;
          const untouched=state.copies[id]?.local===row.updated;
          const entry={...row,assets:[...new Set([...(row.assets||[]),'audio'])]};
          if(untouched) state.copies[id]={...state.copies[id],local:entry.updated};
          await atomicJson(repository.examFile(id),entry);
        });
        await atomicJson(stateFile,state);
        audio++;
        onChange();
      }catch(error){log('No se pudo traer el audio de '+id+': '+error.message);}
    }
    return {added,updated,audio,removed};
  }
  function run(){
    running||=(async()=>{
      last={...last,state:'working',error:''};
      try{
        const result=await sync();
        last={state:'idle',...result,error:'',at:new Date().toISOString()};
        if(result.added||result.updated||result.audio||result.removed) log('Nube: '+result.added+' simulacros nuevos, '+result.updated+' actualizados, '+result.removed+' retirados, '+result.audio+' audios.');
      }catch(error){
        last={...last,state:'idle',error:'Sin conexión con la biblioteca de la nube.',at:new Date().toISOString()};
        log('Nube: '+error.message);
      }
    })().finally(()=>{running=null;});
    return running;
  }
  return {
    enabled:Boolean(base),
    run,
    status:()=>last,
    start(intervalMs=30*60000){
      if(!base||timer) return;
      setTimeout(()=>void run(),3000).unref?.();
      timer=setInterval(()=>void run(),intervalMs);
      timer.unref?.();
    },
    stop(){clearInterval(timer);timer=null;}
  };
}
