// Botón «Importar desde la videoteca de Drive» en la PC del creador.
// Usa el permiso de Google que el creador ya dio al vincular Drive para leer «VIDEOTECA PARA TEST-GO»,
// baja los ZIP (cada uno por su ID, aunque se llamen igual), ordena y numera los simulacros del más antiguo
// al más reciente y los importa uno por uno. Lo hecho queda anotado: si se corta, sigue donde quedó.
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {appendFile,readFile,rm,statfs,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {createDriveFolder,folderId} from './drive-folder.mjs';
import {importFromDrive} from './drive-import.mjs';
import {readJson,atomicJson} from './repository.mjs';
import {JobError} from './schema.mjs';

export const DEFAULT_FOLDER='1ggCVhjfAXqET55W7vUTJA05Hs6WGlhpv';
const TASK='videoteca-tarea.json',LOG='videoteca-registro.txt';
const run=promisify(execFile);

// ¿Está el motor de audio (FFmpeg)? En Windows viaja dentro del instalador; en otros sistemas, instalado.
export async function audioEngine({platform=process.platform,runner=run}={}){
  const suffix=platform==='win32'?'.exe':'';
  const bundled=fileURLToPath(new URL('media-tools/ffmpeg'+suffix,import.meta.url));
  if(existsSync(bundled)) return true;
  try{await runner('ffmpeg',['-version'],{timeout:15000,windowsHide:true});return true;}catch{return false;}
}

// Escribe o reemplaza claves en el archivo .env sin tocar las demás líneas.
export async function saveEnvKeys(file,values){
  const text=await readFile(file,'utf8').catch(error=>{if(error.code==='ENOENT') return '';throw error;});
  const lines=text.split(/\r?\n/);
  for(const [key,value] of Object.entries(values)){
    const line=key+'='+value;
    const index=lines.findIndex(row=>row.replace(/^\s*export\s+/,'').startsWith(key+'='));
    if(index>=0) lines[index]=line;
    else{
      if(lines.length&&lines.at(-1)==='') lines.pop();
      lines.push(line,'');
    }
  }
  await writeFile(file,lines.join('\n'),{mode:0o600});
}

export function createVideoteca({env,drive,root,repository,providers,processVideo,maxDuration,onImported=()=>{},engine=audioEngine,
  label='Resolucion Simulacro Penal',now=()=>new Date(),spaceCheck=statfs,request=fetch,tools={}}){
  const taskFile=join(root,TASK),logFile=join(root,LOG);
  let running=null,lines=[],last=null,error='',stage='';
  const folder=folderId(env.TESTGO_DRIVE_CARPETA)||DEFAULT_FOLDER;
  function log(text){
    const line=now().toLocaleTimeString('es-PE',{hour:'2-digit',minute:'2-digit'})+'  '+text;
    lines.push(line);
    if(lines.length>300) lines=lines.slice(-300);
    void appendFile(logFile,now().toISOString()+'  '+text+'\n').catch(()=>{});
  }
  // Qué falta para importar en esta PC (se muestra en pantalla antes de pulsar el botón).
  async function requirements(){
    const current=providers();
    const linked=await drive.status?.().catch(()=>null);
    return {
      drive:Boolean(linked?.connected&&linked.role==='creador'),
      driveEmail:linked?.email||'',
      transcription:Boolean(current.transcriptionReady??current.ready),
      analysis:Boolean(current.analysisReady??current.ready),
      groq:Boolean(env.GROQ_API_KEY?.trim()),
      anthropic:Boolean(env.ANTHROPIC_API_KEY?.trim()),
      audio:await engine(),
      envFile:Boolean(env.TESTGO_ENV_FILE)
    };
  }
  async function status(){
    const state=await readJson(join(root,'drive-importacion.json'),{done:{},failed:{}});
    const index=await readJson(join(root,'videoteca.json'),[]);
    return {running:Boolean(running),stage,error,lines:lines.slice(-60),last,imported:index.length,
      failed:Object.values(state.failed||{}).filter(row=>row.attempts>=3).map(row=>({name:row.name,error:row.error})),
      folder,needs:await requirements()};
  }
  async function start({auto=false}={}){
    if(running) return status();
    const needs=await requirements();
    if(!needs.drive) throw new JobError('Primero vincula Google Drive con la cuenta del creador (sección Google Drive).',409);
    if(!needs.audio) throw new JobError('Falta el motor de audio (FFmpeg). Instala la versión nueva de TEST-GO.',409);
    if(!needs.transcription) throw new JobError('Falta la clave de Groq para transcribir las clases. Pégala en «Claves para importar en esta PC».',409);
    // Pulsar el botón otra vez da otra oportunidad a lo que falló (por ejemplo, una descarga cortada).
    if(!auto){
      const stateFile=join(root,'drive-importacion.json');
      const state=await readJson(stateFile,null);
      if(state?.failed&&Object.keys(state.failed).length){state.failed={};await atomicJson(stateFile,state);}
    }
    const controller=new AbortController();
    error='';stage='Leyendo la carpeta «VIDEOTECA PARA TEST-GO»…';
    await atomicJson(taskFile,{running:true,started:now().toISOString()});
    log(auto?'Se retoma la importación que quedó a medias.':'Empieza la importación desde la videoteca de Drive.');
    const reader=createDriveFolder({token:()=>drive.accessToken(),email:needs.driveEmail,partials:join(root,'videoteca-descargas'),request});
    running={controller,promise:(async()=>{
      try{
        // Disco libre: ya no se baja el ZIP entero, solo un simulacro a la vez (su video, sus PDF y el audio
        // que se extrae para transcribir), así que basta con unos pocos GB. Se revisa antes de cada simulacro.
        const files=await reader.list(folder);
        await rm(join(root,'videoteca-descargas'),{recursive:true,force:true}).catch(()=>{});
        const freeSpace=()=>spaceCheck(root).then(info=>info.bavail*info.bsize).catch(()=>Infinity);
        const ensureSpace=async bytes=>{
          const need=bytes+1.5*1024**3,free=await freeSpace();
          if(free<need) throw new JobError('Falta espacio en el disco para el siguiente simulacro: necesita unos '+Math.ceil(need/1024**3)+
            ' GB libres y hay '+Math.floor(free/1024**3)+' GB. Libera espacio y vuelve a pulsar Importar; sigue donde quedó.',507);
        };
        let total=0;
        // Varias pasadas cortas: cada simulacro queda guardado apenas termina.
        for(let round=0;round<200;round++){
          controller.signal.throwIfAborted();
          stage='Importando…';
          const summary=await importFromDrive({drive:{...reader,list:async()=>files},folder,root,repository,providers:{...providers(),failOnLimit:true},processVideo,
            maxDuration,limit:1,log,signal:controller.signal,now,label,keep:join(root,'videoteca-cache'),tools:{ensureSpace,...tools}});
          total+=summary.imported.length;
          const limited=summary.failed.find(row=>/l[ií]mite de uso/.test(row.error));
          if(limited){
            // No cuenta como intento fallido: se sigue igual al volver a pulsar Importar.
            const stateFile=join(root,'drive-importacion.json');
            const state=await readJson(stateFile,{done:{},failed:{}});
            for(const [key,row] of Object.entries(state.failed||{})) if(/l[ií]mite de uso/.test(row.error||'')) delete state.failed[key];
            await atomicJson(stateFile,state);
            if(summary.imported.length) onImported();
            throw new JobError('Groq llegó al límite de su plan por ahora. Lo ya transcrito quedó guardado: vuelve a pulsar «Importar» más tarde y sigue desde ahí.',503);
          }
          if(summary.imported.length) onImported();
          if(!summary.found){
            // Nada por importar, pero un ZIP no se pudo bajar o abrir: se muestra el motivo.
            if(summary.failed.length&&!total) throw new JobError(summary.failed[0].title+': '+summary.failed[0].error);
            break;
          }
          if(!summary.imported.length&&!summary.failed.length) break;
        }
        stage='';
        last={at:now().toISOString(),imported:total};
        log(total?'Terminó: '+total+' simulacro(s) nuevo(s).':'No quedan simulacros nuevos en la videoteca.');
        await atomicJson(taskFile,{running:false});
      }catch(problem){
        stage='';
        if(controller.signal.aborted){
          log('Importación en pausa. Pulsa «Importar» para seguir donde quedó.');
          if(!controller.signal.reason?.closing) await atomicJson(taskFile,{running:false}).catch(()=>{});
        }else{
          error=String(problem?.message||'No se pudo completar la importación.');
          log('Se detuvo: '+error);
          await atomicJson(taskFile,{running:false}).catch(()=>{});
        }
      }finally{running=null;onImported();}
    })()};
    return status();
  }
  function pause(){
    running?.controller.abort(Object.assign(new Error('Pausa'),{closing:false}));
  }
  // Al cerrar TEST-GO la tarea queda marcada para retomarla al abrirlo de nuevo.
  function close(){
    running?.controller.abort(Object.assign(new Error('Cierre'),{closing:true}));
  }
  async function resume(){
    const task=await readJson(taskFile,{running:false});
    if(task.running) await start({auto:true}).catch(problem=>{error=problem.message;log('No se pudo retomar: '+problem.message);});
  }
  return {status,start,pause,close,resume,requirements,running:()=>Boolean(running),wait:()=>running?.promise};
}
