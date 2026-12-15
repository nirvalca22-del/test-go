import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,rm,writeFile,copyFile,access,readdir,utimes} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeServer} from '../server/index.mjs';
import {dateKey,pairFiles,titleFrom} from '../server/inbox.mjs';
import {qualityReport,mistakeDeck,topicStats,groupRanking} from '../server/insights.mjs';

const fixture=join(dirname(fileURLToPath(import.meta.url)),'fixtures','cuestionario-mixto.pdf');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const exists=path=>access(path).then(()=>true,()=>false);
const options=['A','B','C','D'].map(letra=>({letra,texto:'Opción '+letra}));
const question=(id,key)=>({id,enunciado:'Pregunta '+id,alternativas:options,respuesta_correcta:key,audio_inicio_segundos:id*10,audio_fin_segundos:id*10+5});
const row=(id,{tema='Derecho Penal',fecha='2024-02-20',keys=['A','B','C','D'],group='diario',sources}={})=>({
  id,group,meta:{fecha,tema},created:'2024-02-20T10:00:00.000Z',updated:'2024-02-20T10:00:00.000Z',assets:['audio'],
  exam:{titulo_simulacro:'Simulacro '+id,preguntas:keys.map((key,index)=>question(index+1,key))},
  sources:sources||Object.fromEntries(keys.map((_,index)=>[index+1,{kind:'explanation',transcript:'Explicación '+(index+1),audioRange:{start:1,end:2}}]))});
const attempt=answers=>({attempt:'x',answers,updated:'2024-02-21T00:00:00.000Z'});

async function api(url,path,cookie,method='GET',data){
  return fetch(url+path,{method,headers:{...(cookie?{Cookie:cookie}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),Origin:url},
    body:data!==undefined?JSON.stringify(data):undefined});
}
async function login(url,name){
  const response=await api(url,'/api/login',null,'POST',{login:name,password:'1234'});
  return response.headers.get('set-cookie').split(';')[0];
}
async function until(check,tries=150){
  for(let i=0;i<tries;i++){const value=await check();if(value) return value;await pause(50);}
  throw new Error('Tiempo de espera agotado');
}

test('la bandeja reconoce fechas en los nombres y forma los pares',()=>{
  assert.equal(dateKey('(20.02.24) DERECHO PENAL.pdf'),'2024-02-20');
  assert.equal(dateKey('clase 20-02-2024.mp4'),'2024-02-20');
  assert.equal(dateKey('2024_02_20 clase.mp4'),'2024-02-20');
  assert.equal(dateKey('clase sin fecha.mp4'),null);
  assert.equal(dateKey('clase 45.13.24.mp4'),null);
  const {pairs,waiting}=pairFiles(['(20.02.24) PENAL.pdf','clase 20-02-2024.mp4','(21.02.24) CIVIL.pdf','clase 21.02.24.mp4','22.02.24.pdf','LEEME.txt']);
  assert.deepEqual(pairs.map(pair=>[pair.date,pair.media,pair.questionnaire]),[
    ['2024-02-20','clase 20-02-2024.mp4','(20.02.24) PENAL.pdf'],['2024-02-21','clase 21.02.24.mp4','(21.02.24) CIVIL.pdf']]);
  assert.deepEqual(waiting,['22.02.24.pdf']);
  assert.deepEqual(pairFiles(['clase.mp4','examen.pdf']).pairs.map(pair=>[pair.media,pair.questionnaire,pair.date]),[['clase.mp4','examen.pdf',null]]);
  assert.deepEqual(pairFiles(['a.mp4','b.mp4','examen.pdf']).pairs,[]);
  assert.equal(titleFrom('(20.02.24)_DERECHO_PENAL.pdf'),'(20.02.24) DERECHO PENAL');
});

test('la bandeja importa sola el MP4 y el PDF y mueve los originales a Procesados',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-bandeja-'));
  let server;const calls=[];
  try{
    server=makeServer({env:{DATA_DIR:root,TESTGO_INBOX:'on',TESTGO_INBOX_SECONDS:'3600',TESTGO_INBOX_SETTLE:'0'},providers:{ready:false},
      processVideo:async options=>{
        calls.push({title:options.title,media:options.source,questionnaire:options.questionnaire});
        return {exam:{titulo_simulacro:options.title,preguntas:[question(1,'A')]},sources:{},markdown:'',note:'',duration:0};
      }});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const creator=await login(url,'creador@example.com'),student=await login(url,'usuario02@example.com');
    const inbox=join(root,'Bandeja');
    await until(()=>exists(join(inbox,'Simulacro dominical')));
    await copyFile(fixture,join(inbox,'Simulacro dominical','(25.02.24) DERECHO CIVIL.pdf'));
    await writeFile(join(inbox,'Simulacro dominical','clase 25.02.24.mp4'),'video de prueba');
    const old=new Date(Date.now()-60000);
    for(const name of ['(25.02.24) DERECHO CIVIL.pdf','clase 25.02.24.mp4']) await utimes(join(inbox,'Simulacro dominical',name),old,old);
    assert.equal((await api(url,'/api/bandeja',student)).status,403);
    // La primera revisión que ve los archivos solo anota su tamaño; la siguiente, si no cambió, los importa.
    const status=await until(async()=>{
      const data=await api(url,'/api/bandeja',creator,'POST').then(r=>r.json());
      assert.equal(data.enabled,true);
      return data.events.length?data:null;
    },10);
    assert.match(status.events[0].text,/Importación iniciada: \(25\.02\.24\) DERECHO CIVIL \(Simulacro dominical\)/);
    const items=await until(async()=>{
      const list=(await api(url,'/api/exams',creator).then(r=>r.json())).items;
      return list.length?list:null;
    });
    assert.deepEqual(items.map(item=>[item.title,item.group,item.fecha]),[['(25.02.24) DERECHO CIVIL','dominical','2024-02-25']]);
    assert.equal(calls.length,1);
    assert.deepEqual((await readdir(join(inbox,'Procesados'))).sort(),['(25.02.24) DERECHO CIVIL.pdf','clase 25.02.24.mp4']);
    assert.deepEqual(await readdir(join(inbox,'Simulacro dominical')),[]);
  }finally{
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});

test('calidad diaria, repaso, estadísticas y ranking se calculan desde los intentos',()=>{
  const first=row('11111111-1111-4111-8111-111111111111',{tema:'Derecho Penal'});
  const second=row('22222222-2222-4222-8222-222222222222',{tema:'Derecho Civil',fecha:'2024-03-01',keys:['A',null,'C','D'],sources:{}});
  const quality=qualityReport([first,second]);
  assert.equal(quality.totals.exams,2);
  const byId=Object.fromEntries(quality.items.map(item=>[item.id,item]));
  assert.equal(byId[second.id].status,'claves');
  assert.deepEqual(byId[second.id].pendingKeys,[2]);
  assert.equal(byId[second.id].firstPending,2);

  const mine=new Map([[first.id,{attempts:[attempt({1:'A',2:'C',3:'C'})]}],[second.id,{attempts:[attempt({1:'B',2:'B',3:'C',4:'D'})]}]]);
  const deck=mistakeDeck([first,second],mine);
  // Entran las falladas y las omitidas; las de clave pendiente no.
  assert.deepEqual(deck.map(item=>[item.examId===first.id?'p':'c',item.question.id,item.chosen]),[['c',1,'B'],['p',2,'C'],['p',4,'']]);
  assert.equal(deck[1].source.transcript,'Explicación 2');
  assert.equal(deck[1].audio,'/api/exams/'+first.id+'/audio');
  assert.equal(mistakeDeck([first,second],mine,new Set([second.id+':1'])).length,2);

  const stats=topicStats([first,second],mine);
  assert.equal(stats.exams,2);
  assert.deepEqual(stats.topics.map(topic=>[topic.key,topic.correct,topic.graded,topic.percent]),[['Derecho Penal',2,4,50],['Derecho Civil',2,3,67]]);
  assert.deepEqual(stats.months.map(month=>month.key),['2024-02','2024-03']);

  const other=new Map([[first.id,{attempts:[attempt({1:'A',2:'B',3:'C',4:'D'}),attempt({})]}]]);
  const ranking=groupRanking([first,second],[
    {profile:{id:'usuario-02',name:'Usuario 02'},progress:mine},{profile:{id:'usuario-03',name:'Usuario 03'},progress:other},
    {profile:{id:'creador',name:'Creador'},progress:new Map()}]);
  assert.deepEqual(ranking.overall.map(entry=>[entry.place,entry.id,entry.percent,entry.exams]),[[1,'usuario-03',100,1],[2,'usuario-02',57,2]]);
  const exam=ranking.exams.find(item=>item.id===first.id);
  assert.deepEqual(exam.places.map(place=>[place.place,place.id,place.correct]),[[1,'usuario-03',4],[2,'usuario-02',2]]);
});

test('API: avisos de simulacros nuevos, repaso y estadísticas por usuario',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-avisos-'));
  let server;
  try{
    const base=row('11111111-1111-4111-8111-111111111111');
    await mkdir(join(root,'Simulacros',base.id),{recursive:true});
    await writeFile(join(root,'Simulacros',base.id,'simulacro.json'),JSON.stringify(base));
    server=makeServer({env:{DATA_DIR:root},providers:{ready:false}});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const url='http://127.0.0.1:'+server.address().port;
    const student=await login(url,'usuario02@example.com'),creator=await login(url,'creador@example.com');
    const list=async cookie=>(await api(url,'/api/exams',cookie).then(r=>r.json())).items;
    assert.deepEqual((await list(student)).map(item=>item.nuevo),[false],'lo que ya existía no se anuncia');
    const fresh={...row('22222222-2222-4222-8222-222222222222'),created:new Date().toISOString()};
    await mkdir(join(root,'Simulacros',fresh.id),{recursive:true});
    await writeFile(join(root,'Simulacros',fresh.id,'simulacro.json'),JSON.stringify(fresh));
    const items=await list(student);
    assert.equal(items.find(item=>item.id===fresh.id).nuevo,true);
    assert.equal((await list(creator)).some(item=>item.nuevo),false,'el creador no recibe avisos de lo que importa');
    assert.equal((await api(url,'/api/vistos',student,'POST',{ids:[fresh.id]})).status,200);
    assert.equal((await list(student)).some(item=>item.nuevo),false);

    const save=await api(url,'/api/exams/'+base.id+'/progreso',student,'PUT',{attempt:'33333333-3333-4333-8333-333333333333',answers:{1:'A',2:'C'},done:true});
    assert.equal(save.status,200);
    let deck=(await api(url,'/api/repaso',student).then(r=>r.json())).items;
    assert.deepEqual(deck.map(item=>item.question.id),[2,3,4]);
    assert.equal((await api(url,'/api/repaso',student,'POST',{examId:base.id,questionId:2,correct:true})).status,200);
    deck=(await api(url,'/api/repaso',student).then(r=>r.json())).items;
    assert.deepEqual(deck.map(item=>item.question.id),[3,4]);
    assert.equal((await api(url,'/api/repaso',creator).then(r=>r.json())).items.length,0,'el repaso es personal');
    const stats=await api(url,'/api/estadisticas',student).then(r=>r.json());
    assert.deepEqual([stats.exams,stats.correct,stats.graded],[1,1,4]);
    const ranking=await api(url,'/api/ranking-grupo',student).then(r=>r.json());
    assert.deepEqual(ranking.overall.map(entry=>entry.id),['usuario-02']);
    assert.equal((await api(url,'/api/calidad',student)).status,403);
    assert.equal((await api(url,'/api/calidad',creator)).status,200);
  }finally{
    if(server) await new Promise(resolve=>server.close(resolve));
    await rm(root,{recursive:true,force:true});
  }
});
