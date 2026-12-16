#!/usr/bin/env node
// Revisa, sin importar ni cambiar nada, los ZIP de la carpeta de Drive: tamaño, si se leen por partes
// y cuántos simulacros trae cada uno. Sirve para saber por qué un ZIP no se puede abrir.
import {extname} from 'node:path';
import {createPublicDriveFolder} from '../server/drive-publica.mjs';
import {folderId} from '../server/drive-folder.mjs';
import {wanted} from '../server/drive-archive.mjs';

const folder=folderId(process.env.TESTGO_DRIVE_CARPETA);
if(!folder){console.error('ERROR: falta TESTGO_DRIVE_CARPETA.');process.exit(1);}
const drive=createPublicDriveFolder({python:process.env.PYTHON||'python3'});
const files=await drive.list(folder);
console.log('Archivos en la carpeta: '+files.length+'.');
for(const file of files.filter(row=>extname(row.name).toLowerCase()==='.zip')){
  console.log('— «'+file.name+'» ('+file.id+')');
  try{
    const zip=await drive.zip(file.id);
    const useful=zip.entries.filter(entry=>!entry.directory&&wanted(entry.name));
    console.log('  Se lee por partes: '+zip.size+' bytes, '+zip.entries.length+' entradas, '+useful.length+' útiles.');
    for(const entry of useful) console.log('   · '+entry.name+' ('+Math.round(entry.size/1024**2)+' MB)');
  }catch(error){console.log('  No se pudo abrir: '+(error?.message||error)+(error?.noRange?' [sin lectura por partes]':''));}
}
