// Lectura de la carpeta «VIDEOTECA PARA TEST-GO» compartida como «Cualquier persona con el enlace»,
// sin cuenta de servicio ni claves. Se apoya en scripts/drive-publica.py (gdown) y ofrece lo mismo que
// createDriveFolder: folder, list y download. Solo lee; nunca cambia nada en Drive.
import {execFile} from 'node:child_process';
import {mkdir,rm,stat} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const HELPER=fileURLToPath(new URL('../scripts/drive-publica.py',import.meta.url));

function runHelper(python,args,{signal}={}){
  return new Promise((resolve,reject)=>{
    execFile(python,['-I',HELPER,...args],{maxBuffer:64*1024*1024,signal},(error,stdout,stderr)=>{
      if(!error) return resolve(stdout);
      const line=String(stderr||'').split('\n').find(text=>text.startsWith('ERROR: '));
      reject(new Error(line?line.slice(7):'No se pudo leer Drive con el enlace público ('+(error.code??error.message)+').'));
    });
  });
}

export function createPublicDriveFolder({python='python3',run=runHelper}={}){
  async function list(id){
    const rows=JSON.parse(await run(python,['listar',id]));
    // Igual que con la cuenta de servicio: archivos de la carpeta y de sus subcarpetas directas.
    return rows.filter(row=>row.depth<=1).map(({id,name,folder})=>({id,name,folder:folder||null}));
  }
  async function folder(id){
    await list(id);
    return {id,mimeType:'application/vnd.google-apps.folder'};
  }
  async function download(id,path,signal){
    await mkdir(dirname(path),{recursive:true});
    try{await run(python,['bajar',id,path],{signal});await stat(path);}
    catch(error){await rm(path,{force:true});throw error;}
    return path;
  }
  return {email:'el enlace público de la carpeta',folder,list,download};
}
