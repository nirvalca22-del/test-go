// Lectura de la carpeta «VIDEOTECA PARA TEST-GO» compartida como «Cualquier persona con el enlace»,
// sin cuenta de servicio ni claves. Se apoya en scripts/drive-publica.py (gdown) y ofrece lo mismo que
// createDriveFolder: folder, list y download. Solo lee; nunca cambia nada en Drive.
import {execFile} from 'node:child_process';
import {mkdir,rm,stat} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Readable} from 'node:stream';
import {parseEntries} from './zip.mjs';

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

export function createPublicDriveFolder({python='python3',run=runHelper,request=fetch}={}){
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
  // ZIP leído por partes (Range), igual que con la cuenta vinculada: solo el índice y luego cada simulacro.
  // Si Google no lo permite (por ejemplo, una página de aviso), se marca noRange y se baja el ZIP entero.
  async function zip(id){
    const url='https://drive.usercontent.google.com/download?id='+encodeURIComponent(id)+'&export=download&confirm=t';
    const noRange=text=>Object.assign(new Error(text),{noRange:true});
    async function ranged(start,end){
      const response=await request(url,{headers:{range:'bytes='+start+'-'+end}});
      if(response.status!==206){await response.body?.cancel?.();throw noRange('Drive no permitió leer el ZIP por partes ('+response.status+').');}
      return response;
    }
    const first=await ranged(0,0);
    const size=Number(String(first.headers.get('content-range')||'').split('/')[1]);
    await first.arrayBuffer();
    if(!(size>0)) throw noRange('Drive no informó el tamaño del ZIP.');
    async function read(position,length){
      if(length<=0) return Buffer.alloc(0);
      for(let attempt=1;;attempt++){
        try{return Buffer.from(await (await ranged(position,Math.min(size,position+length)-1)).arrayBuffer());}
        catch(error){if(attempt>=3||error.noRange) throw error;await new Promise(done=>setTimeout(done,2000*attempt));}
      }
    }
    const stream=async(start,end)=>Readable.fromWeb((await ranged(start,end)).body);
    let entries;
    try{entries=await parseEntries(read,size);}
    catch(error){
      // Para saber por qué: si el final del archivo no es el de un ZIP, Drive guarda un archivo cortado o distinto.
      const tail=await read(Math.max(0,size-24),24).catch(()=>Buffer.alloc(0));
      error.message+=' (Drive informa '+size+' bytes; termina en '+(tail.toString('hex')||'?')+').';
      throw error;
    }
    return {size,entries,read,stream};
  }
  return {email:'el enlace público de la carpeta',folder,list,download,zip};
}
