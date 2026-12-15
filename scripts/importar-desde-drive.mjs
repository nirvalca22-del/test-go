#!/usr/bin/env node
// Importa las clases nuevas de la carpeta de Drive del creador y las guarda en la biblioteca (DATA_DIR).
// Pensado para correr en la nube (GitHub Actions u otro servidor), sin la PC del creador.
// Variables: GOOGLE_SERVICE_ACCOUNT (JSON de la cuenta de servicio), TESTGO_DRIVE_CARPETA (enlace o ID),
// DATA_DIR (carpeta de la biblioteca), TESTGO_DRIVE_POR_PASADA (simulacros por pasada, 4 por omisión),
// TESTGO_NOMBRE_SIMULACRO (nombre base, «Resolucion Simulacro Penal» por omisión) y TESTGO_MINUTOS_POR_PASADA
// (tiempo máximo de una pasada antes de dejar el resto para la siguiente, 300 por omisión).
import {resolve} from 'node:path';
import {createDriveFolder,folderId} from '../server/drive-folder.mjs';
import {importFromDrive} from '../server/drive-import.mjs';
import {createRepository} from '../server/repository.mjs';
import {createProviders} from '../server/providers.mjs';
import {processClass} from '../server/pipeline.mjs';

const env=process.env;
const fail=text=>{console.error('ERROR: '+text);process.exit(1);};
const folder=folderId(env.TESTGO_DRIVE_CARPETA);
if(!folder) fail('Falta TESTGO_DRIVE_CARPETA: el enlace de la carpeta de Drive para importar.');
if(!env.GOOGLE_SERVICE_ACCOUNT) fail('Falta GOOGLE_SERVICE_ACCOUNT: el JSON de la cuenta de servicio de Google Cloud.');
const root=resolve(env.DATA_DIR||'biblioteca');
const providers=createProviders(env);
// Sin motor de transcripción, los simulacros entrarían sin claves ni audio vinculado y no se volverían a intentar.
if(!(providers.transcriptionReady??providers.ready)&&env.TESTGO_SIN_TRANSCRIPCION!=='1')
  fail('No hay motor de transcripción: falta Whisper (WHISPER_CLI y WHISPER_MODEL) o una clave GROQ_API_KEY. No se importa nada para no dejar simulacros sin claves.');
const started=Date.now();
const minutes=Math.max(10,Math.min(330,Number(env.TESTGO_MINUTOS_POR_PASADA)||300));
let drive;
try{drive=createDriveFolder({serviceAccount:env.GOOGLE_SERVICE_ACCOUNT});}catch(error){fail(error.message);}
console.log('Leyendo la carpeta de Drive como '+drive.email+'.');
let summary;
try{
  summary=await importFromDrive({drive,folder,root,repository:createRepository(root),providers,
  processVideo:processClass,limit:Math.max(1,Math.min(20,Number(env.TESTGO_DRIVE_POR_PASADA)||4)),
  maxDuration:Math.max(60,Math.min(180,Number(env.MAX_VIDEO_MINUTES)||150))*60,log:text=>console.log(text),
  label:env.TESTGO_NOMBRE_SIMULACRO??'Resolucion Simulacro Penal',deadline:started+minutes*60000});
}catch(error){fail(error.message);}
console.log('Importadas: '+summary.imported.length+' · con errores: '+summary.failed.length+' · pendientes al empezar: '+summary.found+'.');
if(env.GITHUB_STEP_SUMMARY){
  const {appendFile}=await import('node:fs/promises');
  const lines=['## Importación desde Drive','',...summary.imported.map(row=>'- ✅ '+row.title+' ('+row.questions+' preguntas)'),
    ...summary.failed.map(row=>'- ⚠️ '+row.title+': '+row.error),
    ...(summary.skipped||[]).map(row=>'- ⏭️ Fecha '+row.date+' sin importar (no forman un simulacro claro): '+row.files.join(', ')),summary.found?'':'No había clases nuevas.'];
  await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
if(summary.failed.length&&!summary.imported.length) process.exitCode=1;
