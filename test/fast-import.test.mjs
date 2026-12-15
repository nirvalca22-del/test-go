// TEST-GO: importación rápida (tramos en paralelo, reintento de tramos fallidos y proveedor Groq).
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {transcribeAudio} from '../server/transcript.mjs';
import {configuration,createProviders} from '../server/providers.mjs';
import {JobError} from '../server/schema.mjs';

function silentMp3(seconds){
  const dir=mkdtempSync(join(tmpdir(),'testgo-')),file=join(dir,'clase.mp3');
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t',String(seconds),
    '-c:a','libmp3lame','-b:a','16k','-y',file]);
  return {dir,file};
}

test('los tramos se transcriben varios a la vez y en orden, sin superponer texto',async()=>{
  const {dir,file}=silentMp3(1500);
  try{
    let inFlight=0,peak=0,calls=0;
    const providers={transcriptionReady:true,concurrency:3,windowSeconds:300,
      async speech(path,signal,{seconds}){
        calls++;inFlight++;peak=Math.max(peak,inFlight);
        await new Promise(done=>setTimeout(done,700));
        inFlight--;
        // Una frase cada 20 s del tramo recibido.
        const segments=Array.from({length:Math.floor(seconds/20)},(_,i)=>({start:i*20+1,end:i*20+15,text:'frase '+i}));
        return {segments,words:[]};
      }};
    const out=await transcribeAudio(file,1500,dir,providers,()=>{},undefined,[]);
    assert.equal(out.stats.windows,5);
    assert.equal(peak,3,'tres tramos simultáneos');
    assert.equal(calls,5);
    const starts=out.segments.map(row=>row.start);
    assert.deepEqual(starts,[...starts].sort((a,b)=>a-b));
    assert.equal(out.gaps.length,0);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('un tramo que falla una vez se reintenta y no deja hueco',async()=>{
  const {dir,file}=silentMp3(600);
  try{
    let failures=0;
    const providers={transcriptionReady:true,concurrency:2,windowSeconds:300,
      async speech(path,signal,{seconds}){
        if(failures++===0) throw new JobError('El motor local no pudo transcribir este tramo de la grabación.',502);
        return {segments:Array.from({length:Math.floor(seconds/20)},(_,i)=>({start:i*20+1,end:i*20+15,text:'frase '+i})),words:[]};
      }};
    const out=await transcribeAudio(file,600,dir,providers,()=>{},undefined,[]);
    assert.equal(out.stats.failed,0);
    assert.equal(out.gaps.length,0);
    assert.equal(out.warning,'');
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('Groq se elige solo cuando hay su clave y recibe el modelo turbo con marcas por palabra',async()=>{
  assert.equal(configuration({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a'}).speech,'groq');
  assert.equal(configuration({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a'}).analysis,'anthropic');
  assert.equal(configuration({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a'}).ready,true);
  let seen;
  const providers=createProviders({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a'},async(url,options)=>{
    seen={url:String(url),model:options.body.get('model'),auth:options.headers.Authorization,
      granularity:options.body.getAll('timestamp_granularities[]')};
    return Response.json({segments:[{start:0,end:2,text:'Hola'}],words:[{start:0,end:1,word:'Hola'}]});
  });
  assert.equal(providers.localAudio,false);
  assert.equal(providers.concurrency,4);
  const out=await providers.speech('public/demo.mp3');
  assert.equal(seen.url,'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(seen.model,'whisper-large-v3-turbo');
  assert.equal(seen.auth,'Bearer g');
  assert.deepEqual(seen.granularity,['segment','word']);
  assert.equal(out.segments[0].text,'Hola');
});
