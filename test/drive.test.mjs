import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,writeFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDrive,encodeInvitation,decodeInvitation,clientFromJson} from '../server/drive.mjs';
import {createRepository,profiles} from '../server/repository.mjs';
import {demo} from '../public/demo.js';

const folderMime='application/vnd.google-apps.folder';
const creatorProfile=profiles[0], studentProfile=profiles[1], otherStudent=profiles[2];
const googleJson=JSON.stringify({installed:{client_id:'123-abc.apps.googleusercontent.com',client_secret:'GOCSPX-abcdefghijkl'}});
const examId='27b25e81-274d-48ea-adc2-c129a22f92af';
const attemptA='ae7866c5-24b1-4f3f-9b44-e35b9836c196';
const attemptB='0b7c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4';

// Google Drive simulado y compartido por varias instalaciones.
function createStore(){
  const files=new Map(), sessions=new Map(), permissions=new Map(), log=[];
  let number=0;
  const reachable=(file,email)=>{
    for(let item=file;item;item=files.get(item.parents?.[0])){
      if(item.owners.includes(email)||(permissions.get(item.id)||[]).some(entry=>entry.emailAddress===email)) return true;
    }
    return false;
  };
  const matches=(file,q,email)=>{
    for(const [,parent] of q.matchAll(/'([^']+)' in parents/g)) if(!file.parents.includes(parent)) return false;
    for(const [,key,value] of q.matchAll(/properties has \{ key='([^']+)' and value='([^']+)' \}/g)) if(file.properties?.[key]!==value) return false;
    for(const [,owner] of q.matchAll(/'([^']+)' in owners/g)) if(!file.owners.includes(owner)) return false;
    if(/trashed = false/.test(q)&&file.trashed) return false;
    return reachable(file,email);
  };
  const clientFor=who=>async(input,options={})=>{
    const url=new URL(input), method=options.method||'GET', path=url.pathname;
    if(url.hostname==='oauth2.googleapis.com') return Response.json({access_token:'mock-access',refresh_token:'mock-refresh',expires_in:3600});
    if(url.hostname==='openidconnect.googleapis.com') return Response.json({email:who.identity,email_verified:true});
    const parts=path.replace(/^\/(upload\/)?drive\/v3\/files\/?/,'').split('/').filter(Boolean);
    const file=parts[0]?files.get(decodeURIComponent(parts[0])):null;
    if(path.startsWith('/receive/')){
      const session=sessions.get(url.href);
      const bytes=Buffer.isBuffer(options.body)?options.body:await new Response(options.body).bytes();
      const previous=files.get(session.id);
      const stored={...previous,...session,bytes};
      files.set(session.id,stored);
      log.push({kind:'upload',method:previous?'PATCH':'POST',name:stored.name,by:who.email});
      return Response.json({id:session.id});
    }
    if(path.startsWith('/upload/drive/')&&url.searchParams.get('uploadType')==='resumable'){
      const info=JSON.parse(options.body);
      const id=file?.id||'file'+(++number);
      const address='https://www.googleapis.com/receive/'+id;
      sessions.set(address,file?{id,name:info.name||file.name,appProperties:{...file.appProperties,...info.appProperties}}
        :{id,name:info.name,parents:info.parents,mimeType:'application/octet-stream',appProperties:info.appProperties,properties:{},owners:[who.email]});
      return new Response(null,{headers:{Location:address}});
    }
    if(parts[1]==='permissions'){
      if(!file||!reachable(file,who.email)) return new Response(null,{status:404});
      const list=permissions.get(file.id)||[];
      if(method==='POST'){
        const body=JSON.parse(options.body);
        assert.equal(url.searchParams.get('sendNotificationEmail'),'false');
        list.push({id:'perm'+(++number),type:body.type,role:body.role,emailAddress:body.emailAddress});
        permissions.set(file.id,list);
        log.push({kind:'permission',folder:file.id,name:file.name,role:body.role,emailAddress:body.emailAddress,by:who.email});
        return Response.json({id:list.at(-1).id});
      }
      return Response.json({permissions:list});
    }
    if(parts.length===0&&method==='GET'){
      const q=url.searchParams.get('q');
      return Response.json({files:[...files.values()].filter(entry=>matches(entry,q,who.email)).map(({bytes,...entry})=>entry)});
    }
    if(parts.length===0&&method==='POST'){
      const body=JSON.parse(options.body);
      const created={...body,id:'file'+(++number),properties:body.properties||{},appProperties:{},owners:[who.email]};
      files.set(created.id,created);
      return Response.json(created);
    }
    if(file&&method==='PATCH'){
      const body=JSON.parse(options.body);
      file.properties={...file.properties,...body.properties};
      log.push({kind:'patch',name:file.name,by:who.email});
      return Response.json({id:file.id});
    }
    if(file&&url.searchParams.get('alt')==='media'){
      if(!reachable(file,who.email)) return new Response(null,{status:403});
      return new Response(file.bytes);
    }
    assert.fail('Petición no prevista '+method+' '+url);
  };
  return {files,permissions,log,clientFor,
    byName:(name,parent)=>[...files.values()].find(entry=>entry.name===name&&(!parent||entry.parents.includes(parent))),
    posts:()=>log.filter(entry=>entry.kind==='permission')};
}

async function installation(store,email,env={}){
  const root=await mkdtemp(join(tmpdir(),'saa-drive-'));
  const repo=createRepository(join(root,'data'));
  const who={email,identity:email};
  const client=createDrive(env,repo,{request:store.clientFor(who),interval:0});
  async function authorize(viewer){
    const url=new URL(await client.authorize(viewer));
    assert.equal(url.searchParams.get('access_type'),'offline');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.equal(url.searchParams.get('login_hint'),viewer.login);
    return client.finish(new URLSearchParams({code:'mock-grant',state:url.searchParams.get('state')}));
  }
  return {root,repo,who,client,authorize,close:async()=>{client.close();await rm(root,{recursive:true,force:true});}};
}

test('el creador publica en Drive, comparte carpetas y guarda el avance',async()=>{
  const store=createStore();
  const creator=await installation(store,creatorProfile.login);
  try{
    await creator.client.configure({json:googleJson});
    creator.who.identity='otra@example.test';
    await assert.rejects(()=>creator.authorize(creatorProfile),/creador@example\.com/);
    await assert.rejects(()=>creator.client.authorize(),/Ingresa/);
    creator.who.identity=creatorProfile.login;
    await creator.authorize(creatorProfile);
    const audio=join(creator.root,'clase.mp3');
    await writeFile(audio,Buffer.from('audio-test'));
    await creator.repo.publish({id:examId,group:'diario',paths:{}},{exam:demo,audio,duration:450,markdown:'Fuentes'});
    await creator.repo.saveProgress(studentProfile,examId,{attempt:attemptA,answers:{[demo.preguntas[0].id]:demo.preguntas[0].respuesta_correcta},done:true});
    await creator.client.sync();

    const root=store.byName('TEST-GO');
    assert.deepEqual(root.properties,{testgo:'raiz'});
    assert.deepEqual(root.parents,['root']);
    const exams=store.byName('Simulacros',root.id), users=store.byName('Usuarios',root.id);
    assert.equal(exams.properties.testgo,'simulacros');
    assert.equal(users.properties.testgo,'usuarios');
    const examFolder=store.byName(examId,exams.id);
    assert.ok(examFolder);
    for(const name of ['simulacro.json','clase.mp3','fuentes.md']){
      const entry=store.byName(name,examFolder.id);
      assert.ok(entry,name);
      assert.ok(entry.appProperties.revision,name);
    }
    for(const profile of profiles){
      const folder=store.byName(profile.login==='invitado'?'Invitado':profile.login,users.id);
      assert.deepEqual(folder.properties,{testgo:'usuario',login:profile.login});
    }
    const grants=store.posts().map(entry=>entry.name+'|'+entry.role+'|'+entry.emailAddress).sort();
    const expected=[
      ...[studentProfile,otherStudent].map(profile=>'Simulacros|reader|'+profile.login),
      ...[studentProfile,otherStudent].map(profile=>profile.login+'|writer|'+profile.login)
    ].sort();
    assert.deepEqual(grants,expected);
    assert.ok(!store.posts().some(entry=>entry.emailAddress==='invitado'||entry.emailAddress===creatorProfile.login));
    const folder=store.byName(studentProfile.login,users.id);
    const progress=store.byName(examId+'.json',folder.id);
    assert.equal(JSON.parse(progress.bytes.toString()).attempts[0].stats.correct,1);
    assert.equal(store.byName(examId+'.json',store.byName(otherStudent.login,users.id).id),undefined);

    const before=store.posts().length;
    await creator.client.sync();
    assert.equal(store.posts().length,before);
    assert.equal((await creator.client.status()).role,'creador');
    assert.equal(await creator.client.readOnly(),false);
  }finally{await creator.close();}
});

test('el alumno descarga simulacros y sube solo su avance propio; el creador lo combina',async()=>{
  const store=createStore();
  const creator=await installation(store,creatorProfile.login);
  const student=await installation(store,studentProfile.login);
  try{
    await creator.client.configure({json:googleJson});
    await creator.authorize(creatorProfile);
    const code=(await creator.client.status(creatorProfile)).invitation;
    assert.match(code,/^SGO1-/);
    assert.equal((await creator.client.status(studentProfile)).invitation,undefined);
    const audio=join(creator.root,'clase.mp3');
    await writeFile(audio,Buffer.from('audio-test'));
    await creator.repo.publish({id:examId,group:'diario',paths:{}},{exam:demo,audio,duration:450,markdown:'Fuentes'});
    await creator.repo.saveProgress(studentProfile,examId,{attempt:attemptA,answers:{[demo.preguntas[0].id]:demo.preguntas[0].respuesta_correcta},done:true});
    await creator.client.sync();

    await student.client.configure({code});
    await student.authorize(studentProfile);
    assert.equal(await student.client.readOnly(),true);
    const status=await student.client.status(studentProfile);
    assert.equal(status.role,'alumno');
    assert.equal(status.email,studentProfile.login);
    assert.equal(status.invitation,undefined);

    await student.client.sync();
    assert.ok(await student.repo.record(examId));
    await access(join(student.repo.examDir(examId),'clase.mp3'));
    assert.equal((await student.repo.getProgress(studentProfile,examId)).attempts.length,1);

    await student.repo.saveProgress(studentProfile,examId,{attempt:attemptB,answers:{},done:true});
    store.log.length=0;
    await student.client.sync();
    const uploads=store.log.filter(entry=>entry.kind!=='permission');
    assert.ok(uploads.length>0);
    assert.ok(uploads.every(entry=>entry.name===examId+'.propio.json'&&entry.by===studentProfile.login),JSON.stringify(uploads));
    assert.ok(!store.log.some(entry=>entry.name==='simulacro.json'));
    const folder=store.byName(studentProfile.login);
    const own=store.byName(examId+'.propio.json',folder.id);
    assert.deepEqual(JSON.parse(own.bytes.toString()).attempts.map(row=>row.attempt).sort(),[attemptA,attemptB].sort());

    await creator.client.sync();
    const merged=await creator.repo.getProgress(studentProfile,examId);
    assert.deepEqual(merged.attempts.map(row=>row.attempt).sort(),[attemptA,attemptB].sort());
  }finally{await student.close();await creator.close();}
});

test('el alumno no puede sincronizar antes de que el creador comparta',async()=>{
  const store=createStore();
  const student=await installation(store,studentProfile.login);
  try{
    await student.client.configure({code:encodeInvitation(clientFromJson(googleJson))});
    await student.authorize(studentProfile);
    await assert.rejects(()=>student.client.sync(),error=>/compartió/.test(error.message)&&error.status===409);
  }finally{await student.close();}
});

test('invitaciones y cliente OAuth inválidos se rechazan',()=>{
  const client=clientFromJson(googleJson);
  assert.deepEqual(client,{clientId:'123-abc.apps.googleusercontent.com',clientSecret:'GOCSPX-abcdefghijkl'});
  assert.deepEqual(decodeInvitation(encodeInvitation(client)),client);
  assert.throws(()=>decodeInvitation('basura'),/no es válido/);
  assert.throws(()=>decodeInvitation('SGO1-@@@'),/Revisa|incompleto|no corresponde/);
  const foreign='SGO1-'+Buffer.from(JSON.stringify({c:client.clientId,s:client.clientSecret,o:'otro@example.test'})).toString('base64url');
  assert.throws(()=>decodeInvitation(foreign),/no corresponde/);
  assert.throws(()=>clientFromJson('{no json'),/JSON/);
  assert.throws(()=>clientFromJson('{"installed":{"client_id":"x","client_secret":"y"}}'),/Revisa/);
});

test('dos PC del creador comparten simulacros y alumnos por Drive; el cliente OAuth se detecta en Descargas',async()=>{
  const store=createStore();
  const original=profiles.map(profile=>({...profile}));
  const home=await mkdtemp(join(tmpdir(),'saa-home-'));
  const {mkdir}=await import('node:fs/promises');
  await mkdir(join(home,'Downloads'));
  await writeFile(join(home,'Downloads','client_secret_123-abc.apps.googleusercontent.com.json'),googleJson);
  const pcA=await installation(store,creatorProfile.login,{HOME:home});
  const pcB=await installation(store,creatorProfile.login,{HOME:home});
  const {saveProfiles,newStudent}=await import('../server/repository.mjs');
  try{
    // Sin elegir archivos: ambas PC encuentran el cliente OAuth en Descargas.
    assert.equal((await pcA.client.status()).configured,true);
    assert.equal((await pcB.client.status()).configured,true);
    await pcA.authorize(creatorProfile);
    await pcA.repo.publish({id:examId,group:'diario',paths:{}},{exam:demo,audio:null,duration:0,markdown:'Fuentes'});
    const added=newStudent(profiles,{name:'Alumna Nueva',login:'nueva@example.test'});
    await saveProfiles(pcA.repo.root,[...profiles,added]);
    await pcA.client.sync();
    assert.ok(store.byName('perfiles.json'),'la lista de alumnos queda en Drive');

    // La otra PC aún tiene la lista inicial; al sincronizar trae simulacro y alumna.
    await saveProfiles(pcB.repo.root,original,'');
    await pcB.authorize(creatorProfile);
    await pcB.client.sync();
    assert.ok(await pcB.repo.record(examId),'el simulacro importado en la PC A aparece en la PC B');
    assert.ok(profiles.some(profile=>profile.login==='nueva@example.test'),'la alumna dada de alta en la PC A aparece en la PC B');
  }finally{
    await saveProfiles(pcA.repo.root,original);
    await pcA.close();await pcB.close();
    await rm(home,{recursive:true,force:true});
  }
});
