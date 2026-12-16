// Descompresor de ZIP en Node, sin programas externos (Windows no trae unzip ni Python).
// Lee el directorio central (también ZIP64, para archivos de más de 4 GB) y extrae cada entrada
// con su nombre; solo «guardado» (0) y «deflate» (8), que es lo que usan OneDrive y Windows.
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,open,rename,rm,stat} from 'node:fs/promises';
import {dirname,isAbsolute,join,normalize,sep} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createInflateRaw} from 'node:zlib';

const EOCD=0x06054b50,EOCD64=0x06064b50,LOCATOR64=0x07064b50,CENTRAL=0x02014b50,LOCAL=0x04034b50;

async function readAt(handle,position,length){
  const buffer=Buffer.alloc(length);
  const {bytesRead}=await handle.read(buffer,0,length,position);
  return buffer.subarray(0,bytesRead);
}

function decodeName(raw,flags){
  if(flags&0x800) return raw.toString('utf8');
  // Sin la marca UTF-8: si los bytes forman UTF-8 válido se usa; si no, se leen como latín-1 (Windows).
  const text=raw.toString('utf8');
  return text.includes('�')?raw.toString('latin1'):text;
}

// Lista las entradas: [{name,method,compressed,size,offset,flags,directory}].
export async function zipEntries(file){
  const handle=await open(file,'r');
  try{
    const {size}=await handle.stat();
    return await parseEntries((position,length)=>readAt(handle,position,length),size);
  }finally{await handle.close();}
}

// read(posición,largo) → Buffer: sirve para un archivo en disco o para uno en Drive leído por partes,
// sin bajarlo entero (solo el final del ZIP, donde está su índice).
export async function parseEntries(read,size){
  {
    const tailLength=Math.min(size,65557);
    const tail=await read(size-tailLength,tailLength);
    let at=-1;
    for(let index=tail.length-22;index>=0;index--) if(tail.readUInt32LE(index)===EOCD){at=index;break;}
    if(at<0) throw new Error('El archivo no es un ZIP válido o está incompleto.');
    let count=tail.readUInt16LE(at+10),centralSize=tail.readUInt32LE(at+12),centralOffset=tail.readUInt32LE(at+16);
    if(count===0xffff||centralSize===0xffffffff||centralOffset===0xffffffff){
      const locator=at-20;
      if(locator<0||tail.readUInt32LE(locator)!==LOCATOR64) throw new Error('El ZIP64 no trae su localizador.');
      const record=await read(Number(tail.readBigUInt64LE(locator+8)),56);
      if(record.readUInt32LE(0)!==EOCD64) throw new Error('El ZIP64 está dañado.');
      count=Number(record.readBigUInt64LE(32));
      centralSize=Number(record.readBigUInt64LE(40));
      centralOffset=Number(record.readBigUInt64LE(48));
    }
    const central=await read(centralOffset,centralSize);
    const entries=[];
    let position=0;
    for(let index=0;index<count;index++){
      if(central.readUInt32LE(position)!==CENTRAL) throw new Error('El directorio del ZIP está dañado.');
      const flags=central.readUInt16LE(position+8),method=central.readUInt16LE(position+10);
      let compressed=central.readUInt32LE(position+20),length=central.readUInt32LE(position+24);
      const nameLength=central.readUInt16LE(position+28),extraLength=central.readUInt16LE(position+30),commentLength=central.readUInt16LE(position+32);
      let offset=central.readUInt32LE(position+42);
      const name=decodeName(central.subarray(position+46,position+46+nameLength),flags);
      // Campo extra ZIP64 (0x0001): tamaños y posición de 8 bytes, en este orden y solo los que faltan.
      let extra=position+46+nameLength;
      const extraEnd=extra+extraLength;
      while(extra+4<=extraEnd){
        const id=central.readUInt16LE(extra),dataLength=central.readUInt16LE(extra+2);
        if(id===1){
          let cursor=extra+4;
          if(length===0xffffffff){length=Number(central.readBigUInt64LE(cursor));cursor+=8;}
          if(compressed===0xffffffff){compressed=Number(central.readBigUInt64LE(cursor));cursor+=8;}
          if(offset===0xffffffff){offset=Number(central.readBigUInt64LE(cursor));}
        }
        extra+=4+dataLength;
      }
      entries.push({name,method,compressed,size:length,offset,flags,directory:name.endsWith('/')||name.endsWith('\\')});
      position=extraEnd+commentLength;
    }
    return entries;
  }
}

// Ruta segura dentro de la carpeta de destino (rechaza «..» y rutas absolutas).
export function safePath(dir,name){
  const clean=normalize(name.replace(/\\/g,'/')).replace(/^([/\\])+/,'');
  if(!clean||isAbsolute(name)||/^[a-z]:/i.test(name)||clean.split(/[\\/]/).includes('..')) return null;
  const target=join(dir,clean);
  return target.startsWith(normalize(dir)+sep)?target:null;
}

// keep(name): filtro opcional para extraer solo lo que sirve (MP4, MP3, PDF…).
export async function extractZip(file,dir,{keep=()=>true,signal}={}){
  const entries=await zipEntries(file);
  const handle=await open(file,'r');
  let written=0;
  try{
    for(const entry of entries){
      signal?.throwIfAborted();
      if(entry.directory||!keep(entry.name)) continue;
      const target=safePath(dir,entry.name);
      if(!target) continue;
      if(entry.flags&1) throw new Error('El ZIP está protegido con contraseña: «'+entry.name+'».');
      if(entry.method!==0&&entry.method!==8) throw new Error('Formato de compresión no admitido en «'+entry.name+'».');
      const local=await readAt(handle,entry.offset,30);
      if(local.readUInt32LE(0)!==LOCAL) throw new Error('El ZIP está dañado en «'+entry.name+'».');
      const start=entry.offset+30+local.readUInt16LE(26)+local.readUInt16LE(28);
      await mkdir(dirname(target),{recursive:true});
      const source=entry.compressed?createReadStream(file,{start,end:start+entry.compressed-1}):null;
      try{
        if(!source) await (await open(target,'w')).close();
        else if(entry.method===0) await pipeline(source,createWriteStream(target),{signal});
        else await pipeline(source,createInflateRaw(),createWriteStream(target),{signal});
      }catch(error){await rm(target,{force:true});throw error;}
      written++;
    }
  }finally{await handle.close();}
  return written;
}

// Saca una sola entrada de un ZIP que está en otro lado (Drive): read lee la cabecera local y
// stream(inicio,fin) entrega los bytes comprimidos de esa entrada. Solo baja lo de esa entrada.
export async function extractRemoteEntry({read,stream},entry,target,{signal}={}){
  if(entry.flags&1) throw new Error('El ZIP está protegido con contraseña: «'+entry.name+'».');
  if(entry.method!==0&&entry.method!==8) throw new Error('Formato de compresión no admitido en «'+entry.name+'».');
  const local=await read(entry.offset,30);
  if(local.length<30||local.readUInt32LE(0)!==LOCAL) throw new Error('El ZIP está dañado en «'+entry.name+'».');
  const start=entry.offset+30+local.readUInt16LE(26)+local.readUInt16LE(28);
  await mkdir(dirname(target),{recursive:true});
  const part=target+'.part';
  try{
    if(!entry.compressed) await (await open(part,'w')).close();
    else{
      const source=await stream(start,start+entry.compressed-1,signal);
      if(entry.method===0) await pipeline(source,createWriteStream(part),{signal});
      else await pipeline(source,createInflateRaw(),createWriteStream(part),{signal});
    }
    const {size}=await stat(part);
    if(size!==entry.size) throw new Error('La descarga de «'+entry.name+'» se cortó; vuelve a pulsar Importar para seguir.');
    await rename(part,target);
  }catch(error){await rm(part,{force:true});throw error;}
  return target;
}
