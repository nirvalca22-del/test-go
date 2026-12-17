import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,createWriteStream} from 'node:fs';
import {mkdir,readFile,rename,rm,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {availableParallelism} from 'node:os';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {JobError} from './schema.mjs';

const run=promisify(execFile);
const bytes=190085487;
const checksum='ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb';
const url='https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin';

// Motivo técnico de un fallo de Whisper (código de salida, señal o el final de su salida de error), para el registro.
function why(error){
  const tail=String(error?.stderr||'').trim().split('\n').slice(-3).join(' | ');
  return [error?.code!=null&&'código '+error.code,error?.signal&&'señal '+error.signal,error?.killed&&'detenido por tiempo',
    tail||error?.message].filter(Boolean).join(' · ').slice(0,400);
}

export function readWhisperJson(result){
  const segments=[],words=[];
  for(const row of result.transcription||[]){
    const start=row.offsets?.from/1000,end=row.offsets?.to/1000,text=row.text?.trim();
    if(!text||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||/^\s*\[.*\]\s*$/.test(text)) continue;
    segments.push({text,start,end});
    let word;
    for(const token of row.tokens||[]){
      if(!token.text?.trim()||token.text.startsWith('[_')) continue;
      const a=token.offsets?.from/1000,b=token.offsets?.to/1000;
      if(!Number.isFinite(a)||!Number.isFinite(b)||b<a||a<start-.4||b>end+.5) continue;
      if(!word||/^\s/.test(token.text)){
        word={text:token.text.trim(),start:a,end:b};
        words.push(word);
      }else{
        word.text+=token.text;
        word.end=Math.max(word.end,b);
      }
    }
  }
  return {segments,words:words.filter(row=>row.end>row.start)};
}

export function localTranscriber(env){
  const defaultCli=fileURLToPath(new URL('./media-tools/whisper-cli'+(process.platform==='win32'?'.exe':''),import.meta.url));
  const optimized=join(dirname(defaultCli),'whisper-cli-avx2.exe');
  const cli=env.WHISPER_CLI||(env.TESTGO_CPU_AVX2==='1'&&existsSync(optimized)?optimized:defaultCli);
  if(!existsSync(cli)) return null;
  const model=env.WHISPER_MODEL||join(env.DATA_DIR||fileURLToPath(new URL('../data',import.meta.url)),'modelos','ggml-small-q5_1.bin');
  // Varios procesos de Whisper a la vez solo si hay núcleos de sobra; cada uno usa su parte de los núcleos.
  const cores=Math.max(1,availableParallelism()-1);
  const workers=Math.max(1,Math.min(4,Number(env.TESTGO_WHISPER_WORKERS)||(cores>=7?2:1)));
  const threads=Math.max(1,Math.min(8,Math.floor(cores/workers)));
  let download;
  async function prepare(report,signal){
    signal?.throwIfAborted();
    if((await stat(model).catch(()=>null))?.size===bytes) return;
    if(env.WHISPER_MODEL) throw new JobError('Selecciona el modelo Whisper Small multilingüe para continuar.',503);
    report?.('transcribe',35,'Descargando el modelo local de español · 190 MB en el primer uso.');
    download||=(async()=>{
      await mkdir(dirname(model),{recursive:true});
      const temporary=model+'.'+randomUUID()+'.tmp';
      try{
        const response=await fetch(url,{signal:AbortSignal.timeout(15*60*1000)});
        if(!response.ok||!response.body) throw Error('Descarga no disponible');
        const hash=createHash('sha256');
        let received=0;
        const verify=new Transform({transform(chunk,encoding,callback){
          received+=chunk.length;
          hash.update(chunk);
          if(received>bytes) callback(Error('Tamaño de modelo incorrecto'));
          else callback(null,chunk);
        }});
        await pipeline(Readable.fromWeb(response.body),verify,createWriteStream(temporary));
        if(received!==bytes||hash.digest('hex')!==checksum) throw Error('Modelo incompleto');
        await rename(temporary,model);
      }catch{
        throw new JobError('No se pudo preparar el modelo de voz local. Comprueba internet y vuelve a procesar la clase.',503);
      }finally{await rm(temporary,{force:true});}
    })().finally(()=>{download=null;});
    await download;
    signal?.throwIfAborted();
  }
  // El tiempo límite debe ser un número entero de milisegundos: con decimales Node rechazaba el tramo final de
  // cada clase (más corto que los demás) sin llegar a abrir Whisper.
  async function speech(path,signal,{retry=false,seconds=90}={}){
    const output=path+'.whisper';
    try{
      await run(cli,['-m',model,'-f',path,'-l',env.TRANSCRIPTION_LANGUAGE||'es','-t',
        String(threads),'-ng','-np','-ojf','-ml','96','-sow',
        ...(retry?['-bo','2','-bs','2']:['-bo','1','-bs','1','-nf']),'-of',output],
        {signal,windowsHide:true,timeout:Math.ceil(Math.max(6*60,seconds*4))*1000,maxBuffer:8*1024*1024});
      return readWhisperJson(JSON.parse(await readFile(output+'.json','utf8')));
    }catch(error){
      if(signal?.aborted) throw signal.reason;
      throw Object.assign(new JobError('El motor local no pudo transcribir este tramo de la grabación.',502),{detail:why(error)});
    }finally{await rm(output+'.json',{force:true});}
  }
  return {prepare,speech,concurrency:workers};
}
