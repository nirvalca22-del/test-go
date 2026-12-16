import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {extractZip,zipEntries,safePath} from '../server/zip.mjs';
import {extractArchive} from '../server/drive-archive.mjs';
import {createVideoteca,saveEnvKeys} from '../server/videoteca.mjs';
import {createDriveFolder} from '../server/drive-folder.mjs';
import {createRepository} from '../server/repository.mjs';

const FOLDER='application/vnd.google-apps.folder';
async function makeZip(entries,{zip64=false,stored=false}={}){
  const dir=await mkdtemp(join(tmpdir(),'tg-z-'));
  const file=join(dir,'v.zip');
  const spec=join(dir,'spec.json');
  await writeFile(spec,JSON.stringify(entries));
  execFileSync('python3',['-I','-c',`import json,sys,zipfile
entries=json.load(open(sys.argv[2],encoding='utf8'))
with zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_STORED if sys.argv[3]=='1' else zipfile.ZIP_DEFLATED) as z:
  for name,text in entries.items():
    with z.open(name,'w',force_zip64=sys.argv[4]=='1') as out: out.write(text.encode())`,file,spec,stored?'1':'0',zip64?'1':'0']);
  return file;
}

test('el descompresor propio abre ZIP normales, guardados y ZIP64 con nombres en español',async()=>{
  for(const options of [{},{stored:true},{zip64:true}]){
    const zip=await makeZip({'OneDrive/Simulacro 29-5-25/Resolución clase.mp4':'video'.repeat(1000),'OneDrive/Simulacro 29-5-25/preguntas.pdf':'q1','OneDrive/notas.txt':'x'},options);
    const out=await mkdtemp(join(tmpdir(),'tg-out-'));
    const written=await extractZip(zip,out,{keep:name=>!name.endsWith('.txt')});
    assert.equal(written,2);
    assert.equal(await readFile(join(out,'OneDrive/Simulacro 29-5-25/Resolución clase.mp4'),'utf8'),'video'.repeat(1000));
    await assert.rejects(stat(join(out,'OneDrive/notas.txt')),'lo que no sirve no se extrae');
  }
  assert.equal((await zipEntries(await makeZip({'a.pdf':'1'}))).length,1);
});

test('no extrae fuera de la carpeta de destino',()=>{
  assert.equal(safePath('/tmp/x','../malo.mp4'),null);
  assert.equal(safePath('/tmp/x','a/../../malo.mp4'),null);
  assert.equal(safePath('/tmp/x','C:/Windows/x.mp4'),null);
  assert.equal(safePath('/tmp/x','/etc/x.mp4'),null);
  assert.equal(safePath('/tmp/x','a/b.mp4'),join('/tmp/x','a/b.mp4'));
});

test('en Windows la videoteca se descomprime sin unzip ni Python',async()=>{
  const zip=await makeZip({'Resolucion 12.06.2025.mp4':'v','Resolucion 12.06.2025.pdf':'q','leeme.txt':'x'});
  const out=await mkdtemp(join(tmpdir(),'tg-win-'));
  await extractArchive(zip,out,{platform:'win32',runner:()=>{throw new Error('no debe usarse');}});
  assert.deepEqual((await readdir(out)).sort(),['Resolucion 12.06.2025.mp4','Resolucion 12.06.2025.pdf']);
});

test('guarda las claves en el .env sin tocar lo demás',async()=>{
  const file=join(await mkdtemp(join(tmpdir(),'tg-env-')),'.env');
  await writeFile(file,'PORT=4174\nGROQ_API_KEY=\n# nota\n');
  await saveEnvKeys(file,{GROQ_API_KEY:'gsk_nueva',ANTHROPIC_API_KEY:'sk-ant-x'});
  assert.equal(await readFile(file,'utf8'),'PORT=4174\nGROQ_API_KEY=gsk_nueva\n# nota\nANTHROPIC_API_KEY=sk-ant-x\n');
});

test('la descarga cortada sigue desde donde quedó',async()=>{
  const body='0123456789'.repeat(100);
  let cut=true;const ranges=[];
  const request=async(url,options={})=>{
    assert.equal(options.headers.authorization,'Bearer t');
    if(url.includes('fields=size')) return Response.json({size:String(body.length)});
    const range=options.headers.range;ranges.push(range||'');
    const start=range?Number(range.match(/bytes=(\d+)-/)[1]):0;
    if(cut){
      cut=false;
      let sent=false;
      const stream=new ReadableStream({async pull(controller){if(!sent){sent=true;controller.enqueue(new TextEncoder().encode(body.slice(0,300)));return;}await new Promise(done=>setTimeout(done,20));controller.error(new Error('red caída'));}});
      return new Response(stream);
    }
    return new Response(body.slice(start),{status:range?206:200});
  };
  const partials=await mkdtemp(join(tmpdir(),'tg-part-'));
  const reader=createDriveFolder({token:async()=>'t',email:'creador@gmail.com',partials,request});
  await assert.rejects(reader.download('zip1','/no/usado'),/red caída/);
  const path=await reader.download('zip1','/no/usado');
  assert.equal(await readFile(path,'utf8'),body);
  assert.deepEqual(ranges,['','bytes=300-']);
});

test('el botón de la PC importa la videoteca con el permiso de Drive ya dado',async()=>{
  const zip=await makeZip({'OneDrive/Simulacro 29-5-25/clase.mp4':'v1','OneDrive/Simulacro 29-5-25/preguntas.pdf':'q1','OneDrive/Simulacro 29-5-25/ppt.pdf':'s1',
    'OneDrive/Resolucion 12.06.2025.mp4':'v2','OneDrive/Resolucion 12.06.2025 preguntas.pdf':'q2'});
  const data=await readFile(zip);
  let served=0;
  const request=async(url,options={})=>{
    assert.equal(options.headers.authorization,'Bearer token-del-creador');
    const parsed=new URL(url),q=parsed.searchParams.get('q');
    if(url.includes('alt=media')){
      const match=String(options.headers.range||'').match(/bytes=(\d+)-(\d*)/);
      assert.ok(match,'el ZIP no se descarga entero');
      const start=Number(match[1]),end=match[2]?Number(match[2])+1:data.length;
      served+=end-start;
      return new Response(data.subarray(start,end),{status:206});
    }
    if(url.includes('fields=size')) return Response.json({size:String(data.length)});
    if(q) return Response.json({files:[{id:'zipA',name:'OneDrive_1_14-12-2026.zip',mimeType:'application/zip',size:String(data.length)}]});
    return Response.json({id:'carpeta',name:'VIDEOTECA PARA TEST-GO',mimeType:FOLDER});
  };
  const root=await mkdtemp(join(tmpdir(),'tg-vid-'));
  const env={GROQ_API_KEY:'gsk_x',TESTGO_DRIVE_CARPETA:'carpetaVideoteca1'};
  const titles=[];let imported=0;
  const contents=[];
  const processVideo=async args=>{titles.push(args.title);contents.push(await readFile(args.source,'utf8'));return {exam:{titulo_simulacro:'x',preguntas:[]},duration:60};};
  const drive={status:async()=>({connected:true,role:'creador',email:'creador@gmail.com'}),accessToken:async()=>'token-del-creador'};
  const videoteca=createVideoteca({env,drive,root,repository:createRepository(root),providers:()=>({transcriptionReady:true,analysisReady:false}),
    processVideo,maxDuration:9000,engine:async()=>true,request,onImported:()=>{imported++;},spaceCheck:async()=>({bavail:1e9,bsize:4096})});
  const first=await videoteca.status();
  assert.deepEqual([first.needs.drive,first.needs.transcription,first.needs.analysis,first.needs.audio],[true,true,false,true]);
  await videoteca.start();
  await videoteca.wait();
  const done=await videoteca.status();
  assert.equal(done.error,'');
  assert.deepEqual(titles,['1) Resolucion Simulacro Penal (29-5-25)','2) Resolucion Simulacro Penal (12-6-25)']);
  assert.equal(done.imported,2);
  assert.deepEqual(contents,['v1','v2'],'cada simulacro recibe su propio video completo');
  assert.ok(imported>=2);
  assert.ok(done.lines.some(line=>line.includes('Terminó: 2')));
  assert.deepEqual(JSON.parse(await readFile(join(root,'videoteca-tarea.json'),'utf8')),{running:false});
  await videoteca.start();await videoteca.wait();
  assert.equal(titles.length,2,'lo importado no se repite');
});

test('sin clave de Groq ni Drive vinculado, el botón dice qué falta',async()=>{
  const root=await mkdtemp(join(tmpdir(),'tg-vid2-'));
  const videoteca=createVideoteca({env:{},drive:{status:async()=>({connected:false})},root,repository:createRepository(root),
    providers:()=>({transcriptionReady:false}),processVideo:async()=>{},engine:async()=>true});
  await assert.rejects(videoteca.start(),/vincula Google Drive/);
  const withDrive=createVideoteca({env:{},drive:{status:async()=>({connected:true,role:'creador',email:'c@gmail.com'})},root,repository:createRepository(root),
    providers:()=>({transcriptionReady:false}),processVideo:async()=>{},engine:async()=>true});
  await assert.rejects(withDrive.start(),/clave de Groq/);
});

test('con poco disco se detiene antes del siguiente simulacro y lo dice claro',async()=>{
  const zip=await makeZip({'OneDrive/Simulacro 29-5-25/clase.mp4':'v1','OneDrive/Simulacro 29-5-25/preguntas.pdf':'q1'});
  const data=await readFile(zip);
  const request=async(url,options={})=>{
    const q=new URL(url).searchParams.get('q');
    if(url.includes('alt=media')){
      const [,a,b]=options.headers.range.match(/bytes=(\d+)-(\d+)/);
      return new Response(data.subarray(Number(a),Number(b)+1),{status:206});
    }
    if(url.includes('fields=size')) return Response.json({size:String(data.length)});
    if(q) return Response.json({files:[{id:'zipA',name:'OneDrive.zip',mimeType:'application/zip',size:String(data.length)}]});
    return Response.json({id:'carpeta',name:'VIDEOTECA PARA TEST-GO',mimeType:FOLDER});
  };
  const root=await mkdtemp(join(tmpdir(),'tg-vid3-'));
  let called=0;
  const videoteca=createVideoteca({env:{GROQ_API_KEY:'gsk_x'},drive:{status:async()=>({connected:true,role:'creador',email:'c@gmail.com'}),accessToken:async()=>'t'},
    root,repository:createRepository(root),providers:()=>({transcriptionReady:true}),processVideo:async()=>{called++;},engine:async()=>true,request,
    spaceCheck:async()=>({bavail:1024,bsize:1024**2})});
  await videoteca.start();await videoteca.wait();
  const done=await videoteca.status();
  assert.match(done.error,/espacio en el disco para el siguiente simulacro/);
  assert.equal(called,0);
  const state=JSON.parse(await readFile(join(root,'drive-importacion.json'),'utf8'));
  assert.deepEqual(state.failed,{},'la falta de espacio no cuenta como intento fallido');
});

test('en la nube, con la carpeta pública, también se baja un simulacro a la vez (y si no se puede, el ZIP entero)',async()=>{
  const {createPublicDriveFolder}=await import('../server/drive-publica.mjs');
  const {importFromDrive}=await import('../server/drive-import.mjs');
  const zip=await makeZip({'A/Simulacro 29-5-25.mp4':'v1','A/Simulacro 29-5-25 preguntas.pdf':'q1','A/Simulacro 12-6-25.mp4':'v2','A/Simulacro 12-6-25 preguntas.pdf':'q2'});
  const data=await readFile(zip);
  for(const ranges of [true,false]){
    let whole=0;
    const request=async(url,options={})=>{
      const match=String(options.headers?.range||'').match(/bytes=(\d+)-(\d+)/);
      if(!ranges||!match) return new Response('<html>aviso</html>',{status:200});
      const start=Number(match[1]),end=Number(match[2]);
      return new Response(data.subarray(start,end+1),{status:206,headers:{'content-range':`bytes ${start}-${end}/${data.length}`}});
    };
    const run=async(python,args)=>{
      if(args[0]==='listar') return JSON.stringify([{id:'zipA',name:'OneDrive.zip',folder:null,depth:0}]);
      whole++;await writeFile(args[2],data);return '';
    };
    const drive=createPublicDriveFolder({run,request});
    const root=await mkdtemp(join(tmpdir(),'tg-pub-'));
    const seen=[];
    const summary=await importFromDrive({drive,folder:'carpeta',root,repository:createRepository(root),providers:{},limit:2,
      keep:join(root,'cache'),processVideo:async args=>{seen.push(await readFile(args.source,'utf8'));return {exam:{titulo_simulacro:'x',preguntas:[]},duration:60};}});
    assert.equal(summary.imported.length,2);
    assert.deepEqual(seen,['v1','v2']);
    assert.equal(whole,ranges?0:1,ranges?'no baja el ZIP entero':'sin lectura por partes, lo baja entero');
  }
});

test('si una pasada importó pero no llegó a guardarse, la siguiente vuelve a bajar ese simulacro en vez de perderlo',async()=>{
  const {createPublicDriveFolder}=await import('../server/drive-publica.mjs');
  const {importFromDrive,STATE_FILE}=await import('../server/drive-import.mjs');
  const zip=await makeZip({'A/Simulacro 29-5-25.mp4':'v1','A/Simulacro 29-5-25 preguntas.pdf':'q1','A/Simulacro 12-6-25.mp4':'v2','A/Simulacro 12-6-25 preguntas.pdf':'q2'});
  const data=await readFile(zip);
  const request=async(url,options={})=>{
    const [,start,end]=String(options.headers?.range).match(/bytes=(\d+)-(\d+)/).map(Number);
    return new Response(data.subarray(start,end+1),{status:206,headers:{'content-range':`bytes ${start}-${end}/${data.length}`}});
  };
  const run=async()=>JSON.stringify([{id:'zipA',name:'OneDrive.zip',folder:null,depth:0}]);
  const drive=createPublicDriveFolder({run,request});
  const root=await mkdtemp(join(tmpdir(),'tg-perdida-')),keep=join(root,'cache');
  const processVideo=async args=>({exam:{titulo_simulacro:'x',preguntas:[]},duration:60,seen:await readFile(args.source,'utf8')});
  // Primera pasada: importa el primero, pero su resultado no se guarda (como un push que choca).
  await importFromDrive({drive,folder:'carpeta',root,repository:createRepository(root),providers:{},limit:1,keep,processVideo});
  const {rm:remove}=await import('node:fs/promises');
  await remove(join(root,STATE_FILE));
  const seen=[];
  const summary=await importFromDrive({drive,folder:'carpeta',root,repository:createRepository(root),providers:{},limit:2,keep,
    processVideo:async args=>{seen.push(await readFile(args.source,'utf8'));return processVideo(args);}});
  assert.equal(summary.imported.length,2);
  assert.deepEqual(seen,['v1','v2']);
});
