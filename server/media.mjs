import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {promisify} from 'node:util';
import {extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {JobError} from './schema.mjs';

const execute=promisify(execFile);
const decodeLimit=8*60*1000;

async function tool(name,args,signal){
  const suffix=process.platform==='win32'?'.exe':'';
  const bundled=fileURLToPath(new URL('media-tools/'+name+suffix,import.meta.url));
  const executable=existsSync(bundled)?bundled:name;
  try{
    const {stdout}=await execute(executable,args,{signal,timeout:decodeLimit,maxBuffer:512*1024,windowsHide:true});
    return stdout;
  }catch(error){
    if(signal?.aborted) throw signal.reason;
    if(error.code==='ENOENT'){
      throw new JobError(process.platform==='win32'?
        'No se encontró el motor de audio. Abre TEST-GO desde el acceso directo de la instalación actualizada.':
        'Instala FFmpeg y FFprobe en el servidor para importar MP4 o MP3.',503);
    }
    throw Object.assign(new JobError('No se pudo leer el archivo. Comprueba que el MP4 o MP3 se reproduzca.'),
      {detail:[name,error.code!=null&&'código '+error.code,error.killed&&'detenido por tiempo',String(error.stderr||'').trim().slice(-300)].filter(Boolean).join(' · ')});
  }
}

export async function probe(source,signal){
  const data=JSON.parse(await tool('ffprobe',[
    '-v','error','-show_entries','format=duration,format_name:stream=codec_type,codec_name','-of','json',source
  ],signal));
  const duration=Number(data.format?.duration);
  const extension=extname(source).toLowerCase(), types=data.format?.format_name?.split(',')||[];
  const audio=data.streams?.find(stream=>stream.codec_type==='audio');
  const valid=extension==='.mp3'?types.includes('mp3')&&audio?.codec_name==='mp3':
    types.includes('mp4')&&data.streams?.some(stream=>stream.codec_type==='video')&&audio;
  if(!valid||!Number.isFinite(duration)||duration<=0){
    throw new JobError('Selecciona un MP4 con audio o un MP3 válido.');
  }
  return duration;
}

export async function extract(source,target,signal){
  await tool('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-i',source,'-map','0:a:0','-vn',
    '-ac','1','-ar','16000',...(target.endsWith('.wav')?['-c:a','pcm_s16le']:['-c:a','libmp3lame','-b:a','48k']),'-y',target],signal);
}

export async function transcriptionPart(source,target,start,end,signal){
  await tool('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-ss',String(start),'-i',source,
    '-map','0:a:0','-vn','-t',String(end-start),'-ac','1','-ar','16000',...(target.endsWith('.wav')?['-c:a','pcm_s16le']:['-c:a','libmp3lame','-b:a','48k']),'-y',target],signal);
}

// Une el audio de varias grabaciones (por ejemplo, el MP4 de la clase y un MP3 adicional) en un solo MP3.
export async function joinAudio(sources,target,signal){
  const inputs=sources.flatMap(source=>['-i',source]);
  const streams=sources.map((_,index)=>'['+index+':a:0]').join('');
  await tool('ffmpeg',['-hide_banner','-loglevel','error','-nostdin',...inputs,'-filter_complex',streams+'concat=n='+sources.length+':v=0:a=1[a]',
    '-map','[a]','-ac','1','-ar','16000','-c:a','libmp3lame','-b:a','48k','-y',target],signal);
  return target;
}
