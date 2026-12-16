#!/usr/bin/env node
// Importa las clases nuevas de la carpeta de Drive del creador y las guarda en la biblioteca (DATA_DIR).
// Pensado para correr en la nube (GitHub Actions u otro servidor), sin la PC del creador.
// Variables: TESTGO_DRIVE_CARPETA (enlace o ID). Si la carpeta está compartida como «Cualquier persona con el enlace»
// no hace falta nada más; GOOGLE_SERVICE_ACCOUNT (JSON de una cuenta de servicio) es opcional, para una carpeta privada.
// DATA_DIR (carpeta de la biblioteca), TESTGO_DRIVE_POR_PASADA (simulacros por pasada, 4 por omisión),
// TESTGO_NOMBRE_SIMULACRO (nombre base, «Resolucion Simulacro Penal» por omisión) y TESTGO_MINUTOS_POR_PASADA
// (tiempo tras el cual una pasada ya no empieza otro simulacro, 200 por omisión, para que el último termine antes del tope de GitHub) y TESTGO_DRIVE_CACHE
// (carpeta que se conserva entre pasadas con lo extraído de los ZIP y aún no importado).
import {join,resolve} from 'node:path';
import {createDriveFolder,folderId} from '../server/drive-folder.mjs';
import {createPublicDriveFolder} from '../server/drive-publica.mjs';
import {importFromDrive,STATE_FILE} from '../server/drive-import.mjs';
import {readJson,atomicJson} from '../server/repository.mjs';
import {createRepository} from '../server/repository.mjs';
import {createProviders} from '../server/providers.mjs';
import {processClass} from '../server/pipeline.mjs';

const env=process.env;
const fail=text=>{console.error('ERROR: '+text);process.exit(1);};
const folder=folderId(env.TESTGO_DRIVE_CARPETA);
if(!folder) fail('Falta TESTGO_DRIVE_CARPETA: el enlace de la carpeta de Drive para importar.');
const root=resolve(env.DATA_DIR||'biblioteca');
const providers=createProviders(env);
// Sin motor de transcripción, los simulacros entrarían sin claves ni audio vinculado y no se volverían a intentar.
if(!(providers.transcriptionReady??providers.ready)&&env.TESTGO_SIN_TRANSCRIPCION!=='1')
  fail('No hay motor de transcripción: falta Whisper (WHISPER_CLI y WHISPER_MODEL) o una clave GROQ_API_KEY. No se importa nada para no dejar simulacros sin claves.');
const started=Date.now();
const minutes=Math.max(10,Math.min(300,Number(env.TESTGO_MINUTOS_POR_PASADA)||200));
let drive;
try{drive=env.GOOGLE_SERVICE_ACCOUNT?createDriveFolder({serviceAccount:env.GOOGLE_SERVICE_ACCOUNT}):createPublicDriveFolder({python:env.PYTHON||'python3'});}
catch(error){fail(error.message);}
console.log('Leyendo la carpeta de Drive con '+(env.GOOGLE_SERVICE_ACCOUNT?'la cuenta de servicio '+drive.email:drive.email)+'.');
let summary;
try{
  summary=await importFromDrive({drive,folder,root,repository:createRepository(root),providers:{...providers,failOnLimit:true},
  processVideo:processClass,limit:Math.max(1,Math.min(20,Number(env.TESTGO_DRIVE_POR_PASADA)||4)),
  maxDuration:Math.max(60,Math.min(480,Number(env.MAX_VIDEO_MINUTES)||360))*60,log:text=>console.log(text),
  label:env.TESTGO_NOMBRE_SIMULACRO??'Resolucion Simulacro Penal',deadline:started+minutes*60000,keep:env.TESTGO_DRIVE_CACHE?resolve(env.TESTGO_DRIVE_CACHE):null});
}catch(error){fail(error.message);}
// El límite del plan de Groq no es un error del simulacro: lo transcrito queda en la caché y la próxima pasada sigue.
const limited=summary.failed.filter(row=>/l[ií]mite de uso/.test(row.error));
if(limited.length){
  const stateFile=join(root,STATE_FILE);
  const state=await readJson(stateFile,{done:{},failed:{}});
  for(const [key,row] of Object.entries(state.failed||{})) if(/l[ií]mite de uso/.test(row.error||'')) delete state.failed[key];
  await atomicJson(stateFile,state);
  console.log('Groq llegó al límite de su plan; lo pendiente sigue en la próxima pasada.');
}
console.log('Importadas: '+summary.imported.length+' · con errores: '+summary.failed.length+' · pendientes al empezar: '+summary.found+'.');
if(env.GITHUB_STEP_SUMMARY){
  const {appendFile}=await import('node:fs/promises');
  const lines=['## Importación desde Drive','',...summary.imported.map(row=>'- ✅ '+row.title+' ('+row.questions+' preguntas)'),
    ...summary.failed.map(row=>'- ⚠️ '+row.title+': '+row.error),
    ...(summary.skipped||[]).map(row=>'- ⏭️ Fecha '+row.date+' sin importar (no forman un simulacro claro): '+row.files.join(', ')),summary.found?'':'No había clases nuevas.'];
  await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
if(summary.failed.length>limited.length&&!summary.imported.length) process.exitCode=1;
