import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createVerify} from 'node:crypto';
import {mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {folderId,signedAssertion,createDriveFolder} from '../server/drive-folder.mjs';
import {pendingPairs,importFromDrive,groupOf} from '../server/drive-import.mjs';
import {createRepository} from '../server/repository.mjs';

const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const account=JSON.stringify({type:'service_account',client_email:'testgo@proyecto.iam.gserviceaccount.com',
  private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://oauth2.googleapis.com/token'});

test('acepta el enlace o el ID de la carpeta de Drive',()=>{
  assert.equal(folderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing'),'1AbCdEfGhIjKlMnOp');
  assert.equal(folderId('1AbCdEfGhIjKlMnOp'),'1AbCdEfGhIjKlMnOp');
  assert.equal(folderId('no es carpeta'),null);
});

test('firma la solicitud de la cuenta de servicio con su clave',()=>{
  const jwt=signedAssertion(JSON.parse(account),Date.UTC(2026,11,15));
  const [head,body,signature]=jwt.split('.');
  const verifier=createVerify('RSA-SHA256');verifier.update(head+'.'+body);
  assert.ok(verifier.verify(publicKey,Buffer.from(signature,'base64url')));
  const claims=JSON.parse(Buffer.from(body,'base64url'));
  assert.equal(claims.scope,'https://www.googleapis.com/auth/drive.readonly');
  assert.equal(claims.exp-claims.iat,3600);
});

test('lista la carpeta y sus subcarpetas y descarga un archivo',async()=>{
  const calls=[];
  const request=async(url,options={})=>{
    calls.push(url);
    if(url.includes('oauth2')) return Response.json({access_token:'tok',expires_in:3600});
    assert.equal(options.headers.authorization,'Bearer tok');
    if(url.includes('alt=media')) return new Response('contenido');
    const q=new URL(url).searchParams.get('q');
    if(!q) return url.includes('/files/raiz?')?Response.json({id:'raiz',name:'VIDEOTECA PARA TEST-GO',mimeType:'application/vnd.google-apps.folder'}):
      new Response('{}',{status:404});
    if(q.includes("'raiz'")) return Response.json({files:[
      {id:'a',name:'Clase 10.12.2026.mp4',mimeType:'video/mp4'},
      {id:'sub',name:'Simulacro dominical',mimeType:'application/vnd.google-apps.folder'}]});
    return Response.json({files:[{id:'b',name:'Cuestionario 14.12.2026.pdf',mimeType:'application/pdf'}]});
  };
  const drive=createDriveFolder({serviceAccount:account,request});
  const files=await drive.list('raiz');
  assert.deepEqual(files.map(file=>[file.id,file.folder]),[['a',null],['b','Simulacro dominical']]);
  const dir=await mkdtemp(join(tmpdir(),'tg-'));
  await drive.download('a',join(dir,'x.mp4'));
  assert.equal(await readFile(join(dir,'x.mp4'),'utf8'),'contenido');
  assert.equal(calls.filter(url=>url.includes('oauth2')).length,1,'el permiso se reutiliza');
  await assert.rejects(drive.list('ajena'),/compartiste/,'una carpeta no compartida avisa en vez de quedar vacía');
});

test('forma las clases nuevas por fecha y tipo, y salta lo ya importado',()=>{
  assert.equal(groupOf('Simulacro Dominical'),'dominical');
  assert.equal(groupOf('otra cosa'),null);
  const files=[
    {id:'1',name:'Penal 10.12.2026.mp4',folder:null},{id:'2',name:'Penal 10.12.2026.pdf',folder:null},
    {id:'3',name:'Procesal 12.12.2026.mp4',folder:'Simulacro dominical'},{id:'4',name:'Procesal 12.12.2026.pdf',folder:'Simulacro dominical'},
    {id:'5',name:'suelto.mp4',folder:'Carpeta rara'}];
  const all=pendingPairs(files);
  assert.deepEqual(all.map(pair=>[pair.group,pair.date]),[['diario','2026-12-10'],['dominical','2026-12-12']]);
  assert.equal(pendingPairs(files,{done:{'1':{},'2':{}}}).length,1);
  assert.equal(pendingPairs(files,{failed:{'3':{attempts:3}}}).length,1);
});

test('importa desde Drive a la biblioteca una sola vez y anota los fallos',async()=>{
  const root=await mkdtemp(join(tmpdir(),'tg-biblio-'));
  const files=[{id:'m1',name:'Penal 10.12.2026.mp4',folder:null},{id:'q1',name:'Penal 10.12.2026.pdf',folder:null},
    {id:'m2',name:'Civil 11.12.2026.mp4',folder:null},{id:'q2',name:'Civil 11.12.2026.pdf',folder:null}];
  const drive={list:async()=>files,download:async(id,path)=>{await writeFile(path,id);return path;}};
  const processVideo=async({title,source,questionnaire})=>{
    assert.ok(source.endsWith('media.mp4')&&questionnaire.endsWith('questionnaire.pdf'));
    if(await readFile(questionnaire,'utf8')==='q2') throw new Error('audio ilegible');
    assert.match(title,/^\d\) Resolucion Simulacro Penal \(10-12-26\)$/);
    return {exam:{titulo_simulacro:title,preguntas:[]},duration:60};
  };
  const options={drive,folder:'raiz',root,repository:createRepository(root),providers:{},processVideo,log:text=>{if(process.env.VER) console.log(text);}};
  const first=await importFromDrive(options);
  assert.deepEqual([first.imported.length,first.failed.length],[1,1]);
  const saved=await readdir(join(root,'Simulacros'));
  assert.equal(saved.length,1);
  const exam=JSON.parse(await readFile(join(root,'Simulacros',saved[0],'simulacro.json'),'utf8'));
  assert.equal(exam.group,'diario');
  assert.equal(exam.meta.fecha,'2026-12-10');
  const second=await importFromDrive(options);
  assert.deepEqual([second.imported.length,second.failed.length],[0,1],'no repite lo importado; reintenta lo fallido');
  await importFromDrive(options);
  const third=await importFromDrive(options);
  assert.equal(third.found,0,'tras 3 fallos deja de reintentar');
  const state=JSON.parse(await readFile(join(root,'drive-importacion.json'),'utf8'));
  assert.equal(state.failed.m2.attempts,3);
});

test('reconoce el paquete de un simulacro: MP4, uno o dos PDF y a veces un MP3 adicional, por la misma fecha',async()=>{
  const {pairFiles}=await import('../server/inbox.mjs');
  const names=['Clase 14.12.2026.mp4','Audio 14.12.2026.mp3','Penal 14.12.2026.pdf','Material 14.12.2026.pdf'];
  assert.equal(pairFiles(names).pairs.length,0,'la bandeja local no decide entre dos PDF iguales');
  const [pair]=pairFiles(names,{unsorted:true}).pairs;
  assert.equal(pair.media,'Clase 14.12.2026.mp4');
  assert.equal(pair.extraAudio,'Audio 14.12.2026.mp3');
  assert.deepEqual(pair.documents,['Penal 14.12.2026.pdf','Material 14.12.2026.pdf']);
  const [named]=pairFiles(['C 14.12.2026.mp4','PPT 14.12.2026.pdf','Penal 14.12.2026.pdf']).pairs;
  assert.deepEqual([named.questionnaire,named.presentation],['Penal 14.12.2026.pdf','PPT 14.12.2026.pdf']);
  const [single]=pairFiles(['C 14.12.2026.mp4','Penal 14.12.2026.pdf']).pairs;
  assert.equal(single.questionnaire,'Penal 14.12.2026.pdf');
});

test('elige el cuestionario por su contenido y decide qué hacer con el MP3 adicional',async()=>{
  const {sortDocuments,mainAudio}=await import('../server/drive-import.mjs');
  const sorted=await sortDocuments({media:'v.mp4',document0:'a.pdf',document1:'b.pdf'},{count:async file=>file==='b.pdf'?40:0});
  assert.deepEqual([sorted.questionnaire,sorted.presentation,sorted.document0],['b.pdf','a.pdf',undefined]);
  const joined=[];
  const tools={duration:async file=>file.endsWith('.mp4')?3600:file==='igual.mp3'?3590:900,join:async(files,target)=>{joined.push(files);return target;}};
  assert.equal(await mainAudio({media:'v.mp4',extraAudio:'igual.mp3'},'/tmp',tools),'v.mp4');
  assert.equal(await mainAudio({media:'v.mp4',extraAudio:'resto.mp3'},'/tmp',tools),'/tmp/clase-completa.mp3');
  assert.deepEqual(joined,[['v.mp4','resto.mp3']]);
  assert.equal(await mainAudio({media:'v.mp4'},'/tmp',tools),'v.mp4');
});

test('importa desde Drive el paquete completo con dos PDF y MP3 adicional',async()=>{
  const root=await mkdtemp(join(tmpdir(),'tg-paquete-'));
  const files=[{id:'v',name:'Clase 14.12.2026.mp4',folder:null},{id:'x',name:'Audio 14.12.2026.mp3',folder:null},
    {id:'p',name:'Penal 14.12.2026.pdf',folder:null},{id:'d',name:'Material 14.12.2026.pdf',folder:null}];
  const drive={list:async()=>files,download:async(id,path)=>{await writeFile(path,id);return path;}};
  let seen;
  const processVideo=async args=>{seen={...args,q:await readFile(args.questionnaire,'utf8'),s:await readFile(args.presentation,'utf8')};return {exam:{titulo_simulacro:'P',preguntas:[]},duration:60};};
  const tools={count:async file=>(await readFile(file,'utf8'))==='p'?30:1,duration:async file=>file.endsWith('.mp4')?3600:600,
    join:async(list,target)=>{await writeFile(target,'unido');return target;}};
  const result=await importFromDrive({drive,folder:'raiz',root,repository:createRepository(root),providers:{},processVideo,tools});
  assert.equal(result.imported.length,1);
  assert.equal(seen.q,'p');
  assert.equal(seen.s,'d');
  assert.ok(seen.source.endsWith('clase-completa.mp3'));
  const state=JSON.parse(await readFile(join(root,'drive-importacion.json'),'utf8'));
  assert.deepEqual(Object.keys(state.done).sort(),['d','p','v','x']);
});

test('descomprime la videoteca, ordena por fecha, numera y nombra cada simulacro',async()=>{
  const {execFileSync}=await import('node:child_process');
  const {mkdir}=await import('node:fs/promises');
  const src=await mkdtemp(join(tmpdir(),'tg-zip-src-'));
  const put=async(path,text)=>{await mkdir(join(src,path,'..'),{recursive:true});await writeFile(join(src,path),text);};
  await put('OneDrive/Simulacro 29-5-25/clase.mp4','v1');
  await put('OneDrive/Simulacro 29-5-25/preguntas.pdf','q1');
  await put('OneDrive/Simulacro 29-5-25/ppt.pdf','s1');
  await put('OneDrive/Resolucion 12.06.2025.mp4','v2');
  await put('OneDrive/Resolucion 12.06.2025.mp3','a2');
  await put('OneDrive/Resolucion 12.06.2025 A.pdf','s2');
  await put('OneDrive/Resolucion 12.06.2025 B.pdf','q2');
  await put('OneDrive/notas.txt','x');
  await put('OneDrive/sin fecha.mp4','x');
  const zip=join(tmpdir(),'videoteca-'+Date.now()+'.zip');
  execFileSync('python3',['-c','import shutil,sys;shutil.make_archive(sys.argv[1][:-4],"zip",sys.argv[2])',zip,src]);
  const root=await mkdtemp(join(tmpdir(),'tg-zip-'));
  const files=[{id:'zip1',name:'OneDrive_1_14-12-2026.zip',folder:null}];
  const drive={list:async()=>files,download:async(id,path)=>{const {copyFile}=await import('node:fs/promises');await copyFile(zip,path);return path;}};
  const seen=[];
  const processVideo=async args=>{seen.push({title:args.title,q:await readFile(args.questionnaire,'utf8'),s:await readFile(args.presentation,'utf8'),
    source:args.source});return {exam:{titulo_simulacro:'otro',preguntas:[]},duration:60};};
  const tools={count:async file=>(await readFile(file,'utf8')).startsWith('q')?20:0,duration:async file=>file.endsWith('.mp4')?3600:3590,join:async()=>{throw new Error('no');}};
  const result=await importFromDrive({drive,folder:'raiz',root,repository:createRepository(root),providers:{},processVideo,tools});
  assert.equal(result.imported.length,2);
  assert.deepEqual(seen.map(row=>[row.title,row.q,row.s]),[
    ['1) Resolucion Simulacro Penal (29-5-25)','q1','s1'],['2) Resolucion Simulacro Penal (12-6-25)','q2','s2']]);
  assert.ok(seen[1].source.endsWith('.mp4'),'el MP3 de igual duración no se suma');
  const index=JSON.parse(await readFile(join(root,'videoteca.json'),'utf8'));
  assert.deepEqual(index.map(row=>row.numero),[1,2]);
  assert.equal(index[1].archivos['Resolucion 12.06.2025 B.pdf'],'2) Resolucion Simulacro Penal (12-6-25) PREG.pdf');
  assert.equal(index[1].archivos['Resolucion 12.06.2025.mp3'],'2) Resolucion Simulacro Penal (12-6-25).mp3');
  const exam=JSON.parse(await readFile(join(root,'Simulacros',index[0].simulacro,'simulacro.json'),'utf8'));
  assert.equal(exam.exam.titulo_simulacro,'1) Resolucion Simulacro Penal (29-5-25)');
  const again=await importFromDrive({drive,folder:'raiz',root,repository:createRepository(root),providers:{},processVideo,tools});
  assert.equal(again.found,0,'el ZIP ya terminado no se vuelve a descargar');
  files.push({id:'zip2',name:'OneDrive_1_14-12-2026 (1).zip',folder:null});
  const copy=await importFromDrive({drive,folder:'raiz',root,repository:createRepository(root),providers:{},processVideo,tools});
  assert.equal(copy.found,0,'el mismo ZIP subido otra vez no duplica simulacros');
});
