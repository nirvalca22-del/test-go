import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {makeServer} from '../server/index.mjs';
import {configuration,createProviders} from '../server/providers.mjs';
import {validateExam} from '../server/schema.mjs';
import {clipAudio} from '../public/audio.js';
import {grade,timeLabel,placement} from '../public/quiz.js';
import {questionsFromPdf} from '../server/documents.mjs';
import {mergeProgress} from '../server/drive.mjs';
import {rankingFromClosing} from '../server/enrichment.mjs';
import {demo,demoRanking} from '../public/demo.js';

const realQuestion={...demo.preguntas[0],audio_inicio_segundos:2,audio_fin_segundos:7};
const exam={titulo_simulacro:'Examen de prueba de integración',preguntas:[realQuestion]};
let dir,media,mp3,demoDuration,serverNumber=0;
const servers=[];
const pause=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
async function serve(options){
  const server=makeServer({...options,env:{DATA_DIR:join(dir,'db-'+(++serverNumber)),...options.env}});
  servers.push(server);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return 'http://127.0.0.1:'+server.address().port;
}

before(async()=>{
  dir=await mkdtemp(join(tmpdir(),'saa-tests-'));
  const path=join(dir,'fixture.mp4');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=black:s=64x64:r=10',
    '-i','public/demo.mp3','-t','9','-c:v','mpeg4','-c:a','aac','-y',path]);
  media=await readFile(path);
  const audioPath=join(dir,'clase.mp3');
  execFileSync('ffmpeg',['-v','error','-i',path,'-vn','-c:a','libmp3lame','-y',audioPath]);
  mp3=await readFile(audioPath);
  demoDuration=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0','public/demo.mp3'],
    {encoding:'utf8'}).trim());
});
after(async()=>{
  await Promise.all(servers.map(server=>new Promise(resolve=>server.close(resolve))));
  await rm(dir,{recursive:true,force:true});
});

test('el examen de prueba tiene voz, claves y tiempos en el archivo real',()=>{
  validateExam(demo,demoDuration);
  const [a,b]=demo.preguntas;
  const result=grade(demo.preguntas,{[a.id]:a.respuesta_correcta,[b.id]:b.respuesta_correcta==='D'?'A':'D'});
  assert.deepEqual([result.correct,result.incorrect,result.unanswered,result.percent,result.points],[1,1,1,33,6.7]);
  assert.equal(timeLabel(3685.9),'1:01:25');
  assert.deepEqual(placement(demoRanking,2,3,3),{first:2,last:2,tie:true});
  assert.equal(placement(demoRanking,2,3,2),null);
  assert.throws(()=>validateExam({titulo_simulacro:'Inválido',preguntas:[{...realQuestion,respuesta_correcta:'E'}]},10));
});

test('modo de prueba y audio por rangos disponibles sin credenciales',async()=>{
  const url=await serve({env:{}});
  const config=await fetch(url+'/api/config').then(response=>response.json());
  assert.equal(config.ready,false);
  assert.match(config.reason,/OPENAI_API_KEY/);
  const html=await fetch(url).then(response=>response.text());
  assert.match(html,/<title>TEST-GO<\/title>/);
  const ranged=await fetch(url+'/demo.mp3',{headers:{Range:'bytes=0-127'}});
  assert.equal(ranged.status,206);
  assert.equal((await ranged.arrayBuffer()).byteLength,128);
  assert.equal(config.maxMB,600);
  assert.equal((await fetch(url+'/api/jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
});

test('carga MP4, extracción real, transcripción simulada, validación y audio servido',async()=>{
  const seen=[];
  const providers={ready:true,
    async speech(path){
      assert.ok((await readFile(path)).length>6000);
      return {segments:[{start:.5,end:8,text:'Fundamento oral de la respuesta correcta.'}],
        words:[{start:2,end:2.3,text:'Porque'},{start:6.7,end:7,text:'causa'}]};
    },
    async structure(system,input,signal,options){
      if(options?.name==='recortes'){
        assert.match(input,/\[2\.00 - 2\.30\] Porque/);
        seen.push('refinement');
        return {recortes:[{id:realQuestion.id,audio_inicio_segundos:2,audio_fin_segundos:7}]};
      }
      assert.match(system,/No inventes/);
      assert.match(input,/\[0\.50 - 8\.00\]/);
      seen.push('exam');
      return structuredClone(exam);
    }
  };
  const url=await serve({providers});
  const creator=await login(url,'creador@example.com');
  const learner=await login(url,'usuario02@example.com');
  const other=await login(url,'usuario03@example.com');
  const guest=await login(url,'Invitado');
  assert.equal((await request(url,'/api/jobs',guest,'POST',{})).status,403);
  const tooLarge=await request(url,'/api/jobs',creator,'POST',{group:'diario',title:'Prueba',
    files:{media:{name:'grande.mp4',size:600*1024*1024+1}}});
  assert.equal(tooLarge.status,413);
  const mp4Job=await upload(url,creator,{media:{name:'clase.mp4',data:media}},'diario');
  const mp3Job=await upload(url,creator,{media:{name:'clase.mp3',data:mp3}},'nocturno');
  assert.equal(mp3Job.state,'done',mp3Job.detail);
  assert.equal(mp4Job.state,'done',mp4Job.detail);
  assert.deepEqual(seen,['exam','refinement','exam','refinement']);
  const {id}=mp4Job;
  const status=await request(url,'/api/exams/'+id,learner).then(r=>r.json());
  assert.equal(status.exam.preguntas[0].audio_inicio_segundos,2);
  assert.equal(status.exam.preguntas[0].audio_fin_segundos,7);
  const audio=await fetch(url+status.audio,{headers:{Range:'bytes=100-499',Cookie:learner}});
  assert.equal(audio.status,206);
  assert.equal((await audio.arrayBuffer()).byteLength,400);
  assert.match(await fetch(url+status.markdown,{headers:{Cookie:learner}}).then(r=>r.text()),/Fundamento oral/);
  assert.equal((await request(url,'/api/exams/'+id,learner,'DELETE')).status,403);
  // Un alumno puede sincronizar (en su propia PC); aquí Drive no está vinculado.
  assert.equal((await request(url,'/api/drive/sync',learner,'POST')).status,409);
  const attempt='e7439a47-1200-44d7-8633-0cc5ccbd85a6';
  await request(url,'/api/exams/'+id+'/progreso',learner,'PUT',{attempt,answers:{[realQuestion.id]:realQuestion.respuesta_correcta}});
  const before=await request(url,'/api/exams',learner).then(r=>r.json());
  assert.equal(before.items.find(row=>row.id===id).resumable,true);
  await request(url,'/api/exams/'+id+'/progreso',learner,'PUT',{attempt,answers:{[realQuestion.id]:realQuestion.respuesta_correcta},done:true});
  const after=await request(url,'/api/exams',learner).then(r=>r.json());
  const otherRows=await request(url,'/api/exams',other).then(r=>r.json());
  assert.equal(after.items.find(row=>row.id===id).completed,true);
  assert.equal(otherRows.items.find(row=>row.id===id).completed,false);
  assert.equal((await request(url,'/api/exams/'+id,creator,'PATCH',{title:'Nombre nuevo',group:'simulacro-jnj'})).status,200);
  assert.equal((await request(url,'/api/exams/'+id,creator,'DELETE')).status,200);
  assert.equal((await request(url,'/api/exams/'+id,learner)).status,404);
});

async function request(url,path,cookie,method='GET',data){
  return fetch(url+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data?{'Content-Type':'application/json'}:{})},
    ...(data?{body:JSON.stringify(data)}:{})});
}
async function login(url,login){
  const response=await request(url,'/api/login',null,'POST',{login,password:'1234'});
  assert.equal(response.status,200);
  return response.headers.get('set-cookie').split(';')[0];
}
async function upload(url,cookie,files,group){
  const entry=await request(url,'/api/jobs',cookie,'POST',{title:'Prueba',group,files:Object.fromEntries(
    Object.entries(files).map(([role,{name,data}])=>[role,{name,size:data.length}]))});
  assert.equal(entry.status,201);
  const {id}=await entry.json(),base='/api/jobs/'+id;
  for(const [role,{data}] of Object.entries(files)){
    const transfer=await fetch(url+base+'/'+role,{method:'PUT',headers:{Cookie:cookie},body:data});
    assert.equal(transfer.status,200);
  }
  assert.equal((await request(url,base+'/start',cookie,'POST')).status,202);
  for(let i=0;i<120;i++){
    const status=await request(url,base,cookie).then(r=>r.json());
    if(status.state==='done'||status.state==='failed') return status;
    await pause(55);
  }
  assert.fail('El servidor no terminó el proceso');
}

test('preserva enunciados y alternativas del cuestionario',()=>{
  const q=questionsFromPdf(['1.  ¿Qué palabra permanece: resolución o resúmen?\n a) Resolución.\n b) Resúmen.\n c) No responde.\n2. La línea se\n cierra aquí.\n A) Sí.\n B) No.']);
  assert.equal(q[0].enunciado,'¿Qué palabra permanece: resolución o resúmen?');
  assert.equal(q[0].alternativas[1].texto,'Resúmen.');
  assert.equal(q[1].enunciado,'La línea se cierra aquí.');
  assert.equal(q[0].respuesta_correcta,'');
  assert.equal(grade(q,{1:'A'}).points,null);
});

test('ranking al cierre, comparación de puestos y combinación de historial de Drive',()=>{
  const rows=[
    {start:490,end:495,text:'Ranking del simulacro. Primer puesto: Rosa Torres con 18 preguntas correctas.'},
    {start:496,end:501,text:'Segundo puesto: Jorge León con 16 preguntas correctas.'},
    {start:502,end:508,text:'Tercer puesto: Ana Ríos con 15 preguntas correctas.'}
  ];
  const rank=rankingFromClosing(rows,20,550);
  assert.equal(rank.entries[0].score,18);
  assert.deepEqual(placement(rank,16,20,20),{first:2,last:2,tie:true});
  const left={updated:'2026-12-01',attempts:[{attempt:'a',updated:'2026-12-01'}],draft:{attempt:'b'}};
  const right={updated:'2026-12-02',attempts:[{attempt:'b',updated:'2026-12-02'}],draft:null};
  assert.deepEqual(mergeProgress(left,right).attempts.map(row=>row.attempt),['a','b']);
});

test('los adaptadores envían las marcas y esquemas exigidos sin exponer las claves al cliente',async()=>{
  assert.equal(configuration({TRANSCRIPTION_PROVIDER:'deepgram',ANALYSIS_PROVIDER:'anthropic',DEEPGRAM_API_KEY:'test',ANTHROPIC_API_KEY:'test'}).ready,true);
  const request=async(url,options)=>{
    if(String(url).endsWith('/transcriptions')){
      assert.deepEqual(options.body.getAll('timestamp_granularities[]'),['segment','word']);
      assert.equal(options.body.get('response_format'),'verbose_json');
      return Response.json({segments:[{start:0,end:2,text:'Explicación'}],words:[{start:0,end:1,word:'Explicación'}]});
    }
    const body=JSON.parse(options.body);
    assert.equal(body.response_format.json_schema.strict,true);
    assert.equal(body.response_format.json_schema.schema.additionalProperties,false);
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(exam)}}]});
  };
  const providers=createProviders({OPENAI_API_KEY:'test'},request);
  const speech=await providers.speech('public/demo.mp3');
  assert.equal(speech.words.length,1);
  assert.deepEqual(await providers.structure('Contexto','contenido'),exam);
});

test('el reproductor inicia en el segundo asignado, aplica velocidad y se detiene al llegar al límite',async()=>{
  const oldRequest=globalThis.requestAnimationFrame, oldCancel=globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame=()=>1;
  globalThis.cancelAnimationFrame=()=>{};
  class FakeAudio extends EventTarget{
    currentTime=0; paused=true; readyState=2; duration=60; playbackRate=1;
    async play(){this.paused=false;this.dispatchEvent(new Event('play'));}
    pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
  }
  try{
    const audio=new FakeAudio(),updates=[];
    const player=clipAudio(audio,{update:value=>updates.push(value),onError:assert.fail});
    await player.play({id:1,start:10.1,end:12.5},1.25);
    assert.equal(audio.currentTime,10.1);
    assert.equal(audio.playbackRate,1.25);
    player.seek(1,-5);
    assert.equal(audio.currentTime,10.1);
    audio.currentTime=12.7;
    audio.dispatchEvent(new Event('timeupdate'));
    assert.equal(audio.paused,true);
    assert.equal(audio.currentTime,12.5);
    assert.equal(updates.at(-1).time,12.5);
    await player.play({id:2,start:20,end:25},1.5);
    assert.equal(audio.currentTime,20);
    player.stop();
  }finally{
    globalThis.requestAnimationFrame=oldRequest;
    globalThis.cancelAnimationFrame=oldCancel;
  }
});

test('un simulacro permanece disponible mientras se agrega su grabación y luego su Markdown',async()=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const url=await serve({providers:{ready:false,transcriptionReady:true,analysisReady:false,localAudio:true,
    async speech(){entered.resolve();await release.promise;return {segments:[{
      start:0,end:8,text:'Introducción a la clase de derecho penal.'
    }]};}
  }});
  const creator=await login(url,'creador@example.com'), guest=await login(url,'invitado');
  const questionnaire=await readFile('test/fixtures/cuestionario-mixto.pdf');
  const original=await upload(url,creator,{questionnaire:{name:'examen.pdf',data:questionnaire}},'diario');
  assert.equal(original.state,'done',original.detail);
  const id=original.id, examPath='/api/exams/'+id;
  const startRepair=async(role,name,data)=>{
    const repair=await request(url,examPath+'/reprocesar',creator,'POST',{[role]:{name,size:data.length}});
    assert.equal(repair.status,201);
    const {id:job}=await repair.json();
    const path='/api/jobs/'+job;
    assert.equal((await fetch(url+path+'/'+role,{method:'PUT',headers:{Cookie:creator},body:data})).status,200);
    assert.equal((await request(url,path+'/start',creator,'POST')).status,202);
    return {job,path};
  };
  const poll=async path=>{
    for(let i=0;i<50;i++){
      const state=await request(url,path,creator).then(res=>res.json());
      if(['done','failed'].includes(state.state)) return state;
      await pause(30);
    }
    assert.fail('La actualización no terminó');
  };
  const repair=await startRepair('media','clase.mp3',mp3);
  let current;
  try{
    await entered.promise;
    const {jobs}=await request(url,'/api/jobs',creator).then(res=>res.json());
    assert.equal(jobs.find(job=>job.id===repair.job).state,'working');
    assert.ok(jobs.find(job=>job.id===repair.job).percent>=20);
    const before=await request(url,examPath,guest).then(res=>res.json());
    assert.equal(before.audio,null);
    const attempt='e7439a47-1200-44d7-8633-0cc5ccbd85a6';
    assert.equal((await request(url,examPath+'/progreso',guest,'PUT',{attempt,answers:{1:'A'},done:true})).status,200);
  }finally{release.resolve();}
  current=await poll(repair.path);
  assert.equal(current.state,'done',current.detail);
  const md=Buffer.from('## Pregunta 1\nLa respuesta correcta es A, porque termina el plazo.\n\n## Ranking\n| Puesto | Nombre | Nota |\n| --- | --- | --- |\n| 1 | Rosa Torres | 20 |\n| 2 | Jorge León | 18 |');
  const supplement=await startRepair('transcript','transcripcion.md',md);
  current=await poll(supplement.path);
  assert.equal(current.state,'done',current.detail);
  const saved=await request(url,examPath,guest).then(res=>res.json());
  assert.equal(saved.exam.preguntas[0].respuesta_correcta,'A');
  assert.match(saved.sources['1'].transcript,/porque termina el plazo/);
  assert.equal(saved.sources['1'].origin,'imported');
  assert.equal(saved.exam.preguntas[0].audio_inicio_segundos,null);
  assert.deepEqual(saved.ranking.entries.map(({name,points})=>[name,points]),[['Rosa Torres',20],['Jorge León',18]]);
  assert.equal(saved.state.attempts.length,1);
  assert.ok(saved.audio);
});
