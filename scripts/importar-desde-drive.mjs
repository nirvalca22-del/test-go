#!/usr/bin/env node
// Importa las clases nuevas de la carpeta de Drive del creador y las guarda en la biblioteca (DATA_DIR).
// Pensado para correr en la nube (GitHub Actions u otro servidor), sin la PC del creador.
// Variables: GOOGLE_SERVICE_ACCOUNT (JSON de la cuenta de servicio), TESTGO_DRIVE_CARPETA (enlace o ID),
// DATA_DIR (carpeta de la biblioteca), TESTGO_DRIVE_POR_PASADA (clases por pasada, 4 por omisión).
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
const drive=createDriveFolder({serviceAccount:env.GOOGLE_SERVICE_ACCOUNT});
console.log('Leyendo la carpeta de Drive como '+drive.email+'.');
const summary=await importFromDrive({drive,folder,root,repository:createRepository(root),providers:createProviders(env),
  processVideo:processClass,limit:Math.max(1,Math.min(20,Number(env.TESTGO_DRIVE_POR_PASADA)||4)),
  maxDuration:Math.max(60,Math.min(180,Number(env.MAX_VIDEO_MINUTES)||150))*60,log:text=>console.log(text)});
console.log('Importadas: '+summary.imported.length+' · con errores: '+summary.failed.length+' · pendientes al empezar: '+summary.found+'.');
if(env.GITHUB_STEP_SUMMARY){
  const {appendFile}=await import('node:fs/promises');
  const lines=['## Importación desde Drive','',...summary.imported.map(row=>'- ✅ '+row.title+' ('+row.questions+' preguntas)'),
    ...summary.failed.map(row=>'- ⚠️ '+row.title+': '+row.error),summary.found?'':'No había clases nuevas.'];
  await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
if(summary.failed.length&&!summary.imported.length) process.exitCode=1;
