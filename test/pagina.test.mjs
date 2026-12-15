import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSite} from '../scripts/construir-pagina.mjs';
import {createDemoApi} from '../public/demo-local.js';

const question=(id,key)=>({id,enunciado:'Pregunta '+id,alternativas:[{letra:'A',texto:'Uno'},{letra:'B',texto:'Dos'}],
  respuesta_correcta:key,audio_inicio_segundos:id*10,audio_fin_segundos:id*10+5});
async function exam(library,id,title,{audio=0,clip=false}={}){
  const dir=join(library,'Simulacros',id);
  await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'simulacro.json'),JSON.stringify({id,group:'diario',meta:{fecha:'2025-05-29'},updated:'2026-12-15',
    exam:{titulo_simulacro:title,preguntas:[question(1,'A'),question(2,'B')]},
    sources:clip?{1:{kind:'explanation',clip:{url:'/api/exams/'+id+'/extracto/1',duration:4}}}:{},assets:audio?['audio']:[]}));
  if(audio) await writeFile(join(dir,'clase.mp3'),Buffer.alloc(audio));
}

test('la página pública lista la biblioteca, abre cada simulacro y califica en el navegador',async()=>{
  const library=await mkdtemp(join(tmpdir(),'tg-pag-lib-')), out=join(await mkdtemp(join(tmpdir(),'tg-pag-')),'sitio');
  await exam(library,'bbbbbbbb-0000-4000-8000-000000000002','2) Resolucion Simulacro Penal (12-6-25)',{audio:700*1024});
  await exam(library,'aaaaaaaa-0000-4000-8000-000000000001','1) Resolucion Simulacro Penal (29-5-25)',{audio:600*1024,clip:true});
  const result=await buildSite({library,out,limitMB:1,remoteBase:'https://raw.githubusercontent.com/nirvalca22-del/test-go/main/biblioteca/'});
  assert.deepEqual(result.items.map(row=>row.title),['1) Resolucion Simulacro Penal (29-5-25)','2) Resolucion Simulacro Penal (12-6-25)']);
  assert.equal(result.items[0].audio,'audio/aaaaaaaa-0000-4000-8000-000000000001.mp3');
  assert.equal(result.items[1].audio,'https://raw.githubusercontent.com/nirvalca22-del/test-go/main/biblioteca/Simulacros/bbbbbbbb-0000-4000-8000-000000000002/clase.mp3');
  assert.equal((await stat(join(out,'biblioteca',result.items[0].audio))).size,600*1024);
  assert.match(await readFile(join(out,'index.html'),'utf8'),/data-portable data-biblioteca="biblioteca\/"/);
  assert.match(await readFile(join(out,"manifest.webmanifest"),"utf8"),/"start_url": "\.\/"/);

  const fetcher=async path=>{
    try{const text=await readFile(join(out,path),'utf8');return {ok:true,status:200,json:async()=>JSON.parse(text)};}
    catch{return {ok:false,status:404};}
  };
  const values=new Map();
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value)};
  const api=createDemoApi(storage,{audio:'demo.mp3',library:'biblioteca/',fetcher});
  const {profile}=await api('/api/config');
  assert.equal(profile.admin,false,'en la página pública nadie entra como creador');
  const {items}=await api('/api/exams');
  assert.deepEqual(items.map(row=>[row.title,row.count]),[['1) Resolucion Simulacro Penal (29-5-25)',2],['2) Resolucion Simulacro Penal (12-6-25)',2]]);
  const first=await api('/api/exams/'+items[0].id);
  assert.equal(first.audio,'biblioteca/audio/aaaaaaaa-0000-4000-8000-000000000001.mp3');
  assert.equal(first.sources[1].clip,undefined,'los extractos que solo sirve el servidor se quitan');
  assert.equal(first.exam.preguntas.length,2);
  await api('/api/exams/'+items[0].id+'/progreso',{method:'PUT',data:{attempt:'x',answers:{1:'A',2:'A'},current:1,deadline:0,done:true}});
  const after=(await api('/api/exams')).items[0];
  assert.equal(after.completed,true);
  assert.equal(after.last.correct,1);
  await assert.rejects(api('/api/exams/'+items[0].id,{method:'DELETE'}),/aplicación del creador/);
  const again=createDemoApi(storage,{audio:'demo.mp3',library:'biblioteca/',fetcher});
  assert.equal((await again('/api/exams')).items[0].completed,true,'el avance queda guardado en el navegador');
});
