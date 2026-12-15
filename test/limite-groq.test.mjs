import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProviders} from '../server/providers.mjs';

async function audio(){
  const dir=await mkdtemp(join(tmpdir(),'limite-'));
  const file=join(dir,'a.mp3');
  await writeFile(file,'x');
  return file;
}
const ok=()=>new Response(JSON.stringify({segments:[{start:0,end:1,text:'hola'}],words:[]}),{status:200,headers:{'content-type':'application/json'}});
const limited=()=>new Response('{}',{status:429,headers:{'retry-after':'1'}});

test('cuando Groq pide esperar, se espera y se reintenta en vez de dejar huecos',async()=>{
  let calls=0;
  const providers=createProviders({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a'},async()=>++calls===1?limited():ok());
  const started=Date.now();
  const result=await providers.speech(await audio());
  assert.equal(calls,2);
  assert.ok(Date.now()-started>=900);
  assert.equal(result.segments[0].text,'hola');
});

test('sin paciencia configurada, el límite se informa de inmediato',async()=>{
  const providers=createProviders({GROQ_API_KEY:'g',ANTHROPIC_API_KEY:'a',TESTGO_ESPERA_LIMITE_MINUTOS:'0'},async()=>limited());
  await assert.rejects(providers.speech(await audio()),/límite de uso/);
});
