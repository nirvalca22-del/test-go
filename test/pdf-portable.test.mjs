import assert from 'node:assert/strict';
import {test} from 'node:test';
import {copyFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer,request as httpRequest} from 'node:http';
import {makeServer} from '../server/index.mjs';
import {desktopNetwork,localAddresses} from '../server/network.mjs';
import {readPdf,questionsFromPdf} from '../server/documents.mjs';

function questionnairePdf(){
  const stream=String.raw`BT /F1 12 Tf 54 720 Td
(1. Se\361ale la opci\363n correcta.) Tj
0 -22 Td (A\) La soluci\363n est\341 en el texto.) Tj
0 -20 Td (B\) La alternativa no cambia.) Tj ET`;
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>'
  ];
  let data='%PDF-1.4\n';
  const locations=objects.map((object,index)=>{
    const location=data.length;
    data+=(index+1)+' 0 obj\n'+object+'\nendobj\n';
    return String(location).padStart(10,'0')+' 00000 n \n';
  });
  return data+'xref\n0 7\n0000000000 65535 f \n'+locations.join('')+
    'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF\n';
}

test('el lector integrado importa un PDF de texto con acentos y página en blanco sin Poppler',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'prueba sin Poppler ñ '));
  const savedPath=process.env.PATH;
  try{
    process.env.PATH='';
    const file=join(folder,'examen.pdf');
    await writeFile(file,questionnairePdf());
    const pages=await readPdf(file,folder);
    assert.equal(pages.length,2);
    assert.equal(pages[1],'');
    const [question]=questionsFromPdf(pages);
    assert.equal(question.enunciado,'Señale la opción correcta.');
    assert.deepEqual(question.alternativas,[
      {letra:'A',texto:'La solución está en el texto.'},{letra:'B',texto:'La alternativa no cambia.'}
    ]);
  }finally{
    if(savedPath===undefined) delete process.env.PATH;
    else process.env.PATH=savedPath;
    await rm(folder,{recursive:true,force:true});
  }
});

test('lee el texto original y aplica OCR a la página escaneada sin programas externos',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'Cuestionario Perú # ñ '));
  const savedPath=process.env.PATH;
  try{
    process.env.PATH='';
    const file=join(folder,'Páginas mixtas.pdf');
    await copyFile(new URL('./fixtures/cuestionario-mixto.pdf',import.meta.url),file);
    const progress=[];
    const pages=await readPdf(file,folder,undefined,(...page)=>progress.push(page));
    const questions=questionsFromPdf(pages);
    assert.deepEqual(progress,[[2,2]]);
    assert.deepEqual(questions.map(question=>question.enunciado),[
      '¿Cuál es la primera alternativa?','¿Qué protege la Constitución?'
    ]);
    assert.deepEqual(questions[1].alternativas,[
      {letra:'A',texto:'La dignidad de la persona.'},{letra:'B',texto:'El interés de un particular.'}
    ]);
  }finally{
    if(savedPath===undefined) delete process.env.PATH;
    else process.env.PATH=savedPath;
    await rm(folder,{recursive:true,force:true});
  }
});

test('distingue un PDF protegido de un archivo que ninguno de los lectores puede abrir',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'test-go-pdf-err-'));
  try{
    const passwordPdf=join(folder,'protegido.pdf');
    await copyFile(new URL('./fixtures/cuestionario-protegido.pdf',import.meta.url),passwordPdf);
    await assert.rejects(readPdf(passwordPdf,folder),/PDF está protegido con contraseña/);
    const invalidPdf=join(folder,'incompleto.pdf');
    await writeFile(invalidPdf,'%PDF-1.7\n1 0 obj <</Type /Catalog>>');
    await assert.rejects(readPdf(invalidPdf,folder),/Los lectores de PDF no pudieron abrir el archivo/);
  }finally{
    await rm(folder,{recursive:true,force:true});
  }
});

test('un escaneo con una pregunta omitida se rechaza antes de publicar un simulacro parcial',()=>{
  assert.throws(()=>questionsFromPdf([
    '1. Señale la opción correcta.\nA) La primera.\nB) La segunda.\n'+
    'La siguiente pregunta perdió su número.\nA) La tercera.\nB) La cuarta.'
  ],{scanned:true}),/numeración o alternativas incompletas/);
});

test('el escaneo recupera marcadores confundidos con la numeración y las alternativas adyacentes',()=>{
  const questions=questionsFromPdf([
    '8. Primera pregunta.\nA) Una.\nB) Dos.\ne) Tres.\nD) Cuatro.\n'+
    '0. Segunda pregunta.\nA) Una.\nB) Dos.\n'+
    '1 0 1 Tercera pregunta.\nA) Una.\nB) Dos.'
  ],{scanned:true});
  assert.deepEqual(questions.map(question=>question.id),[8,9,10]);
  assert.deepEqual(questions[0].alternativas.map(choice=>choice.letra+choice.texto),[
    'AUna.','BDos.','CTres.','DCuatro.'
  ]);
});

test('una importación PDF, su edición y su borrado llegan en vivo a otro cliente y persisten al reiniciar',{timeout:8000},async()=>{
  const folder=await mkdtemp(join(tmpdir(),'test-go-live-'));
  const reservation=createServer();
  await new Promise(resolve=>reservation.listen(0,'0.0.0.0',resolve));
  const {port}=reservation.address();
  await new Promise(resolve=>reservation.close(resolve));
  const env={DATA_DIR:folder,APP_PASSWORD:'1234'};
  const network=desktopNetwork(env,port);
  const pc='http://127.0.0.1:'+port;
  const privateAddress=localAddresses()[0];
  const phone=privateAddress?'http://'+privateAddress+':'+port:pc;
  const readers=[];
  let server;
  async function start(){
    server=makeServer({env,network});
    await new Promise((resolve,reject)=>server.once('error',reject).listen(port,network.host,resolve));
  }
  async function call(base,path,cookie,method='GET',data){
    const isJson=data&&!Buffer.isBuffer(data);
    return fetch(base+path,{method,signal:AbortSignal.timeout(3000),
      headers:{Connection:'close',...(cookie?{Cookie:cookie}:{}),...(isJson?{'Content-Type':'application/json'}:{})},
      ...(data?{body:isJson?JSON.stringify(data):data}:{})}).catch(cause=>{throw new Error(method+' '+path,{cause});});
  }
  async function login(base,login){
    const res=await call(base,'/api/login',null,'POST',{login,password:'1234'});
    assert.equal(res.status,200);
    return res.headers.get('set-cookie').split(';')[0];
  }
  async function listen(base,cookie){
    const res=await call(base,'/api/events',cookie);
    assert.equal(res.status,200);
    assert.match(res.headers.get('content-type'),/^text\/event-stream/);
    const reader=res.body.getReader(), decoder=new TextDecoder();
    readers.push(reader);
    let pending='';
    return async expected=>{
      while(true){
        const end=pending.indexOf('\n\n');
        if(end!==-1){
          const frame=pending.slice(0,end);
          pending=pending.slice(end+2);
          if(frame.includes('event: '+expected+'\n')) return;
          continue;
        }
        const packet=await reader.read();
        assert.equal(packet.done,false,'Se cerró la conexión antes de recibir '+expected);
        pending+=decoder.decode(packet.value,{stream:true});
      }
    };
  }
  async function stop(){
    await Promise.all(readers.splice(0).map(reader=>reader.cancel().catch(()=>{})));
    if(server?.listening) await new Promise(resolve=>server.close(resolve));
  }
  try{
    await start();
    const user=await login(pc,'creador@example.com');
    const guest=await login(phone,'invitado');
    assert.deepEqual(await call(phone,'/api/mobile').then(r=>r.json()),{app:'test-go',protocol:1});
    assert.equal((await call(phone,'/api/events')).status,401);
    const {addresses}=await call(pc,'/api/connect',user).then(r=>r.json());
    if(privateAddress) assert.ok(addresses.includes(phone));
    const blocked=await new Promise((resolve,reject)=>{
      httpRequest(pc+'/api/mobile',{headers:{Host:'example.com:'+port}},res=>{
        res.resume();
        resolve(res.statusCode);
      }).on('error',reject).end();
    });
    assert.equal(blocked,403);
    const pcEvent=await listen(pc,user),phoneEvent=await listen(phone,guest);
    await Promise.all([pcEvent('ready'),phoneEvent('ready')]);
    const pdf=Buffer.from(questionnairePdf());
    const created=await call(pc,'/api/jobs',user,'POST',{group:'diario',title:'PDF en vivo',
      files:{questionnaire:{name:'cuestionario.pdf',size:pdf.length}}});
    assert.equal(created.status,201);
    const {id}=await created.json(), job='/api/jobs/'+id, exam='/api/exams/'+id;
    assert.equal((await call(pc,job+'/questionnaire',user,'PUT',pdf)).status,200);
    assert.equal((await call(pc,job+'/start',user,'POST')).status,202);
    await Promise.all([pcEvent('catalogue'),phoneEvent('catalogue')]);
    const items=async(base,cookie)=>call(base,'/api/exams',cookie).then(response=>response.json()).then(data=>data.items);
    assert.equal((await items(phone,guest))[0].title,'PDF en vivo');
    const content=await call(phone,exam,guest).then(r=>r.json());
    assert.equal(content.exam.preguntas[0].enunciado,'Señale la opción correcta.');

    const phoneCreator=await login(phone,'creador@example.com');
    const sameProfileEvent=await listen(phone,phoneCreator);
    await sameProfileEvent('ready');
    assert.equal((await call(phone,exam+'/progreso',guest,'PUT',{
      attempt:'e7439a47-1200-44d7-8633-0cc5ccbd85a6',answers:{1:'A'}
    })).status,200);
    await phoneEvent('catalogue');
    assert.equal((await items(phone,guest))[0].resumable,true);
    assert.equal((await items(pc,user))[0].resumable,false);

    assert.equal((await call(phone,exam,phoneCreator,'PATCH',{title:'Título editado en el celular',group:'nocturno'})).status,200);
    await Promise.all([pcEvent('catalogue'),phoneEvent('catalogue'),sameProfileEvent('catalogue')]);
    assert.equal((await items(pc,user))[0].title,'Título editado en el celular');
    assert.equal((await call(phone,exam,phoneCreator,'DELETE')).status,200);
    await Promise.all([pcEvent('catalogue'),phoneEvent('catalogue'),sameProfileEvent('catalogue')]);
    assert.deepEqual(await items(pc,user),[]);
    assert.deepEqual(await items(phone,guest),[]);
    await stop();
    await start();
    const fresh=await login(phone,'invitado');
    assert.deepEqual(await items(phone,fresh),[]);
  }finally{
    await stop();
    await rm(folder,{recursive:true,force:true});
  }
});

test('la red de escritorio admite la dirección LAN propia y rechaza orígenes ajenos',()=>{
  const port=4174;
  const lan='192.168.4.20';
  const request=(peer,host)=>({socket:{remoteAddress:peer},headers:{host}});
  const network=desktopNetwork({},port,()=>[lan]);
  assert.deepEqual(network.addresses(),['http://'+lan+':4174']);
  assert.equal(network.allows(request('192.168.4.30',lan+':4174')),true);
  assert.equal(network.allows(request('::ffff:10.0.0.2',lan+':4174')),true);
  assert.equal(network.allows(request('8.8.8.8',lan+':4174')),false);
  assert.equal(network.allows(request('192.168.4.30','example.com:4174')),false);
  const local=desktopNetwork({TESTGO_LAN:'false'},port,()=>[lan]);
  assert.deepEqual(local.addresses(),[]);
  assert.equal(local.allows(request('192.168.4.30',lan+':4174')),false);
  assert.equal(local.allows(request('127.0.0.1','localhost:4174')),true);
});
