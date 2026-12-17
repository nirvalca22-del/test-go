import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdtemp,mkdir,rm,stat,readdir,copyFile} from 'node:fs/promises';
import {dirname,join,resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createProviders} from './providers.mjs';
import {JobError} from './schema.mjs';
import {processClass} from './pipeline.mjs';
import {createRepository,validId,recordFiles,readJson,atomicJson,profiles,useProfiles,saveProfiles,newStudent} from './repository.mjs';
import {qualityReport,mistakeDeck,topicStats,groupRanking} from './insights.mjs';
import {createInbox} from './inbox.mjs';
import {createVideoteca,saveEnvKeys} from './videoteca.mjs';
import {createAccounts} from './accounts.mjs';
import {createDrive,readInvitation} from './drive.mjs';
import {categories} from '../public/categories.js';
import {createFolderSync,findDriveFolder} from './folder-sync.mjs';
import {createCloudLibrary} from './nube.mjs';
import {createLive} from './live.mjs';
import {verifiedFile} from './verified.mjs';
import {evidenceStatus,reviewSummary,KEY_SOURCES,TOPICS,normalizeMeta} from './review.mjs';
import {fromMarkdown} from './transcript.mjs';
import {readFile} from 'node:fs/promises';

const publicDir=resolve(dirname(fileURLToPath(import.meta.url)),'../public');
const mime={html:'text/html; charset=utf-8',css:'text/css; charset=utf-8',js:'text/javascript; charset=utf-8',
  mp3:'audio/mpeg',svg:'image/svg+xml',json:'application/json; charset=utf-8',png:'image/png',webmanifest:'application/manifest+json',woff2:'font/woff2'};
const assets=new Set(['index.html','style.css','app.js','audio.js','quiz.js','demo.js','demo.mp3','icon.svg','categories.js','insights.js','session.js','demo-local.js','test-go-192.png','test-go-512.png','test-go-180.png','manifest.webmanifest','review.js']);
const jobPath=/^\/api\/jobs\/([\da-f-]{36})(?:\/(media|questionnaire|presentation|transcript|start))?$/i;
const examPath=/^\/api\/exams\/([\da-f-]{36})(?:\/(audio|transcripcion|progreso|reprocesar|extracto|revision)(?:\/(ranking|\d{1,3}))?)?$/i;
const formats={media:['.mp4','.mp3'],questionnaire:['.pdf'],presentation:['.ppt','.pptx','.pdf'],transcript:['.md']};
const appVersion='1.0.4';
const dataFolder=fileURLToPath(new URL('../data',import.meta.url));

async function payload(req){
  let length=0;
  const chunks=[];
  for await(const chunk of req){
    length+=chunk.length;
    if(length>128*1024) throw new JobError('El formulario excede el límite.',413);
    chunks.push(chunk);
  }
  try{
    const result=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(!result||typeof result!=='object'||Array.isArray(result)) throw Error();
    return result;
  }catch{throw new JobError('El formulario no es válido.',400);}
}

function redirectTo(res,url){
  res.writeHead(302,{Location:url,'Cache-Control':'no-store'});
  res.end();
}

function json(res,status,value){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
}

async function streamFile(req,res,path,type,{cache='no-store'}={}){
  const {size}=await stat(path);
  res.setHeader('Content-Type',type);
  res.setHeader('Accept-Ranges','bytes');
  res.setHeader('Cache-Control',cache);
  const range=req.headers.range;
  let first=0,last=size-1;
  if(range){
    const m=range.match(/^bytes=(\d*)-(\d*)$/);
    if(m&&(m[1]||m[2])){
      first=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
      last=m[1]&&m[2]?Math.min(last,Number(m[2])):last;
    }else first=size;
    if(first>=size||last<first){
      res.writeHead(416,{'Content-Range':'bytes */'+size});
      return res.end();
    }
    res.setHeader('Content-Range','bytes '+first+'-'+last+'/'+size);
  }
  res.writeHead(range?206:200,{'Content-Length':last-first+1});
  if(req.method==='HEAD') return res.end();
  try{await pipeline(createReadStream(path,{start:first,end:last}),res);}
  catch{res.destroy();}
}

const countBytes=max=>{
  let size=0;
  return new Transform({transform(buffer,_,next){
    size+=buffer.length;
    next(size>max?new JobError('El archivo supera el máximo permitido.',413):null,buffer);
  }});
};

function limits(value,fallback,min,max){
  const number=Number(value);
  return Number.isFinite(number)&&number>=min&&number<=max?Math.floor(number):fallback;
}

export function makeServer({env=process.env,providers=createProviders(env),processVideo=processClass,
  repository=createRepository(resolve(env.DATA_DIR||dataFolder)),drive=createDrive(env,repository),network,
  // Google Drive para escritorio: solo en la app de escritorio (o con TESTGO_SYNC_DIR).
  folder=createFolderSync({repo:repository,env,locate:()=>env.SAA_INSTANCE||env.TESTGO_SYNC_DIR?findDriveFolder(env):'',
    interval:limits(env.TESTGO_SYNC_SECONDS,120,10,3600)*1000})}={}){
  const maxMB=limits(env.MAX_UPLOAD_MB,600,1,1024),maxDocs=80;
  const maxDuration=limits(env.MAX_VIDEO_MINUTES,360,1,480)*60;
  function fileSpec(role,description){
        const extension=typeof description?.name==='string'?extname(description.name).toLowerCase():'';
        if(!Object.hasOwn(formats,role)||!formats[role].includes(extension)) throw new JobError('Formato no admitido para '+role+'.',415);
        const limit=(role==='media'?maxMB:maxDocs)*1024*1024;
        if(!Number.isSafeInteger(description.size)||description.size<=0) throw new JobError('Uno de los archivos está vacío.');
        if(description.size>limit) throw new JobError('El archivo supera el máximo de '+(role==='media'?maxMB:maxDocs)+' MB.',413);
        return {extension,size:description.size};
  }
  useProfiles(repository.root);
  const accounts=createAccounts(env.APP_PASSWORD||'1234',{file:join(repository.root,'claves.json')});
  const live=createLive();
  // Simulacros importados en la nube: la app de escritorio los trae al abrirse y cada 30 minutos.
  const cloud=createCloudLibrary({repository,env,onChange:()=>{live.change();drive.schedule?.();folder.schedule?.();},
    log:text=>console.log(text)});
  drive.onSynced?.(()=>live.change());
  folder.onPulled?.(()=>live.change());
  // Con la carpeta de Drive para escritorio activa, la PC del creador no usa además la API (evita duplicados).
  drive.pauseCreator?.(()=>folder.active());
  const jobs=new Map();
  let active=0;
  const limit=providers.localAudio?1:2;
  const jobsRoot=join(repository.root,'trabajos');
  async function jobDir(){
    await mkdir(jobsRoot,{recursive:true});
    return mkdtemp(join(jobsRoot,'trabajo-'));
  }
  function discard(job){
    jobs.delete(job.id);
    return rm(job.dir,{recursive:true,force:true}).catch(()=>{});
  }
  // El manifiesto permite reanudar el trabajo si el servidor se reinicia antes de terminar.
  const persist=job=>atomicJson(join(job.dir,'trabajo.json'),{id:job.id,title:job.title,group:job.group,meta:job.meta||null,
    repairId:job.repairId||null,onlySaved:Boolean(job.onlySaved),paths:job.paths,state:job.state,created:job.created||Date.now()}).catch(()=>{});
  function repairJob(row,{jobId,dir,onlySaved=false,supplied=null,suppliedMedia=null,paths={}}){
    const folder=repository.examDir(row.id);
    const slide=row.assets.find(key=>['pdfSlides','pptSlides','pptxSlides'].includes(key));
    return {id:jobId,dir,repairId:row.id,existing:{...row.exam,sources:row.sources||{}},onlySaved,title:row.exam.titulo_simulacro,
      paths:{media:row.assets.includes('audio')?join(folder,recordFiles.audio):null,presentation:slide?join(folder,recordFiles[slide]):null,
        transcript:!supplied&&row.assets.includes('inputTranscript')?join(folder,recordFiles.inputTranscript):null,...paths},
      accepted:{...(supplied?{transcript:supplied}:{}),...(suppliedMedia?{media:suppliedMedia}:{})},
      group:row.group,state:'pending',percent:0,changed:Date.now(),created:Date.now(),
      storedMarkdown:row.assets.includes('markdown')?join(folder,recordFiles.markdown):null,
      uploading:new Set(),controller:new AbortController()};
  }
  async function resumeJobs(){
    let names=[];
    try{names=await readdir(jobsRoot);}catch{return;}
    for(const name of names){
      const dir=join(jobsRoot,name);
      const manifest=await readJson(join(dir,'trabajo.json'),null).catch(()=>null);
      if(!manifest||!['queued','working'].includes(manifest.state)||jobs.has(manifest.id)){
        if(!manifest||!jobs.has(manifest.id)) await rm(dir,{recursive:true,force:true}).catch(()=>{});
        continue;
      }
      let job;
      if(manifest.repairId){
        const row=await repository.record(manifest.repairId).catch(()=>null);
        if(!row||row.deleted){await rm(dir,{recursive:true,force:true}).catch(()=>{});continue;}
        const own=Object.fromEntries(Object.entries(manifest.paths||{}).filter(([,path])=>typeof path==='string'&&resolve(path).startsWith(resolve(dir)+sep)));
        job=repairJob(row,{jobId:manifest.id,dir,onlySaved:manifest.onlySaved,paths:own});
      }else{
        const inside=Object.entries(manifest.paths||{}).filter(([role,path])=>Object.hasOwn(formats,role)&&typeof path==='string'&&
          resolve(path).startsWith(resolve(dir)+sep));
        if(!validId(manifest.id)||!Object.hasOwn(categories,manifest.group)||inside.length!==Object.keys(manifest.paths||{}).length||!inside.length){
          await rm(dir,{recursive:true,force:true}).catch(()=>{});continue;
        }
        job={id:manifest.id,dir,group:manifest.group,meta:normalizeMeta(manifest.meta||{}),title:String(manifest.title||'Simulacro importado').slice(0,180),accepted:{},paths:Object.fromEntries(inside),
          uploading:new Set(),percent:0,changed:Date.now(),created:manifest.created,controller:new AbortController()};
      }
      const present=await Promise.all(Object.values(job.paths).filter(Boolean).map(path=>stat(path).then(()=>true,()=>false)));
      if(present.includes(false)){await rm(dir,{recursive:true,force:true}).catch(()=>{});continue;}
      Object.assign(job,{state:'queued',resumed:true,detail:'Reanudado tras reiniciar. Se reutilizan los tramos ya transcritos.'});
      jobs.set(job.id,job);
    }
    advanceJobs();
  }
  const statusOf=({id,title,group,repairId,state,stage,percent,detail,resumed})=>({id,title,group,examId:repairId||id,state,stage,percent,detail,resumed:Boolean(resumed)});
  function queueJob(job){
    job.state='queued';
    job.detail='En espera de procesamiento.';
    job.changed=Date.now();
    void persist(job);
  }
  function startJob(job,res){
    queueJob(job);
    json(res,202,{id:job.id});
    advanceJobs();
  }
  const openJobs=()=>[...jobs.values()].filter(job=>['pending','queued','working'].includes(job.state)).length;
  // 1 · Importación desde la bandeja: copia los archivos a un trabajo nuevo y lo pone en cola.
  async function intakeInbox({group,title,date,files}){
    if(await drive.readOnly?.().catch(()=>false)) throw new JobError('Esta PC está vinculada a Drive como alumno: la bandeja solo funciona en la PC del creador.');
    if(openJobs()>=5) throw Object.assign(new JobError('Hay otras importaciones abiertas.',429),{retry:true});
    if(!files.questionnaire&&!(providers.analysisReady??providers.ready)) throw new JobError('Falta el PDF del cuestionario.');
    const paths={};
    for(const [role,source] of Object.entries(files)){
      const extension=extname(source).toLowerCase();
      if(!formats[role]?.includes(extension)) throw new JobError('Formato no admitido: '+source);
      const {size}=await stat(source);
      if(role==='media'&&size>maxMB*1024*1024) throw new JobError('La grabación supera el máximo de '+maxMB+' MB.');
    }
    const id=randomUUID(),dir=await jobDir();
    try{
      for(const [role,source] of Object.entries(files)){
        const target=join(dir,role+extname(source).toLowerCase());
        await copyFile(source,target);
        paths[role]=target;
      }
    }catch(error){await rm(dir,{recursive:true,force:true});throw error;}
    const meta=normalizeMeta({fecha:date||''},true);
    const job={id,dir,group,meta,title,accepted:{},paths,uploading:new Set(),state:'pending',stage:'',percent:0,
      detail:'',changed:Date.now(),created:Date.now(),controller:new AbortController(),origin:'bandeja'};
    jobs.set(id,job);
    queueJob(job);
    advanceJobs();
    live.change();
    return id;
  }
  const inbox=createInbox({root:repository.root,intake:intakeInbox,
    enabled:env.TESTGO_INBOX==='on',
    interval:limits(env.TESTGO_INBOX_SECONDS,20,1,3600)*1000,settle:limits(env.TESTGO_INBOX_SETTLE,15,0,600)*1000});
  async function membersProgress(rows){
    const people=profiles.filter(person=>person.login!=='invitado');
    return Promise.all(people.map(async person=>({profile:person,progress:await repository.progressMap(person,rows)})));
  }
  // Importación de la videoteca de Drive desde la PC del creador (botón en la pantalla de inicio).
  const videoteca=createVideoteca({env,drive,root:repository.root,repository,providers:()=>providers,processVideo,maxDuration,
    label:env.TESTGO_NOMBRE_SIMULACRO??'Resolucion Simulacro Penal',onImported:()=>{live.change();drive.schedule?.();folder.schedule?.();}});
  const liveRows=async()=>(await repository.allExams()).filter(row=>!row.deleted);
  function advanceJobs(){
    const job=[...jobs.values()].find(item=>item.state==='queued');
    if(!server.listening||!job||active>=limit) return;
    active++;
    job.state='working';
    void persist(job);
    const report=(stage,percent,detail)=>Object.assign(job,{stage,percent:Math.max(job.percent||0,percent),detail,changed:Date.now()});
    report('extract',20,'Leyendo las fuentes.');
    const signal=job.controller.signal;
    void (async()=>{
      try{
        const result=await processVideo({dir:job.dir,source:job.paths.media,
          questionnaire:job.paths.questionnaire,presentation:job.paths.presentation,title:job.title,
          providers,maxDuration,report,signal,existing:job.existing,storedMarkdown:job.storedMarkdown,
          transcriptFile:job.paths.transcript,onlySaved:job.onlySaved,cacheDir:join(repository.root,'cache-transcripcion')});
        signal.throwIfAborted();
        if(job.repairId) await repository.repair(job.repairId,result);
        else await repository.publish(job,result);
        live.change();
        Object.assign(job,{state:'done',percent:100,detail:result.note||'Simulacro guardado.',changed:Date.now()});
        drive.schedule();folder.schedule();
      }catch(error){
        if(!job.keep) void persist(Object.assign(job,{state:signal.aborted?'cancelled':'failed'}));
        Object.assign(job,{state:signal.aborted?'cancelled':'failed',changed:Date.now(),
          detail:error instanceof JobError?error.message:signal.aborted?'Cancelaste el procesamiento.':'El servidor no pudo completar el procesamiento.'});
      }finally{
        active--;
        if(!job.keep) await rm(job.dir,{recursive:true,force:true}).catch(()=>{});
        advanceJobs();
      }
    })();
  }
  const sweep=setInterval(()=>{
    for(const job of jobs.values()) if(!['queued','working'].includes(job.state)&&job.uploading.size===0&&Date.now()-job.changed>2*60*60*1000) void discard(job);
  },60000);
  sweep.unref();

  async function handle(req,res){
    if(network&&!network.allows(req)) throw new JobError('Dirección de red no habilitada.',403);
    const url=new URL(req.url,'http://localhost');
    const sameOrigin=!req.headers.origin||[req.headers.host,env.PUBLIC_HOST].filter(Boolean).some(host=>
      req.headers.origin==='http://'+host||req.headers.origin==='https://'+host);
    const secure=env.SECURE_COOKIE==='true';
    const verifyOrigin=()=>{
      if(!sameOrigin||req.headers['sec-fetch-site']==='cross-site') throw new JobError('La solicitud debe iniciarse desde la aplicación.',403);
    };
    // La sesión solo vale mientras el perfil siga registrado (el creador puede dar de baja a un alumno).
    const session=accounts.active(req);
    const profile=session&&profiles.find(item=>item.id===session.id&&item.login===session.login)||null;
    const studentPC=await drive.readOnly?.().catch(()=>false);
    const authenticated=(creator=false)=>{
      if(!profile) throw new JobError('Ingresa a tu cuenta para continuar.',401);
      if(creator&&!profile.admin) throw new JobError('Esta función está reservada al creador.',403);
      if(creator&&studentPC&&req.method!=='GET') throw new JobError('Esta PC está vinculada a Drive como alumno: los simulacros se importan y se editan desde la PC del creador.',403);
      return profile;
    };
    const member=()=>{
      const user=authenticated();
      if(user.login==='invitado') throw new JobError('El invitado no puede vincular Drive.',403);
      return user;
    };
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if(url.pathname.startsWith('/api/')&&!['GET','HEAD'].includes(req.method)) verifyOrigin();
    if(url.pathname==='/api/health'&&req.method==='GET'&&env.SAA_INSTANCE){
      return json(res,200,{instance:env.SAA_INSTANCE});
    }
    if(url.pathname==='/api/mobile'&&req.method==='GET') return json(res,200,{app:'test-go',protocol:1});
    if(url.pathname==='/api/connect'&&req.method==='GET'){
      authenticated();
      return json(res,200,{addresses:network?.addresses()||[]});
    }
    if(url.pathname==='/api/events'&&req.method==='GET'){
      const user=authenticated();
      return live.open(res,user.id,()=>accounts.active(req)?.id===user.id);
    }
    if(url.pathname==='/api/config'&&req.method==='GET'){
      return json(res,200,{ready:providers.ready,transcriptionReady:providers.transcriptionReady??providers.ready,
        localAudio:providers.localAudio||false,reason:providers.reason||'',maxMB,maxDocs,maxMinutes:maxDuration/60,profile,
        version:appVersion,topics:TOPICS});
    }
    if(url.pathname==='/api/login'&&req.method==='POST'){
      return json(res,200,{profile:accounts.verify(req,res,await payload(req),secure)});
    }
    if(url.pathname==='/api/clave'&&req.method==='POST'){
      const body=await payload(req);
      accounts.changePassword(authenticated(),{current:body.current,next:body.next});
      return json(res,200,{ok:true});
    }
    if(url.pathname==='/api/logout'&&req.method==='POST'){
      accounts.logout(req,res,secure);
      if(profile) live.change(profile.id);
      return json(res,200,{ok:true});
    }
    if(url.pathname==='/api/drive'&&req.method==='GET'){
      return json(res,200,{...await drive.status(member()),folder:folder.status()});
    }
    if(url.pathname==='/api/drive/config'&&req.method==='POST'){
      const user=member();
      const linked=await drive.status(user);
      if(linked.connected) throw new JobError('Desvincula Drive antes de cambiar el cliente OAuth.',409);
      await drive.configure(await payload(req));
      return json(res,200,await drive.status(user));
    }
    if(url.pathname==='/api/drive/disconnect'&&req.method==='POST'){
      const user=member();
      const linked=await drive.status(user);
      if(linked.connected&&linked.email!==user.login&&!user.admin) throw new JobError('Solo quien vinculó Drive en esta PC puede desvincularlo.',403);
      await drive.disconnect();
      return json(res,200,await drive.status(user));
    }
    if(url.pathname==='/api/drive/connect'&&req.method==='GET'){
      const user=member();
      verifyOrigin();
      return redirectTo(res,await drive.authorize(user));
    }
    if(url.pathname==='/api/drive/callback'&&req.method==='GET'){
      member();
      try{await drive.finish(url.searchParams);}
      catch(error){return redirectTo(res,'/?drive='+encodeURIComponent(error instanceof JobError?error.message:'No se pudo vincular Drive.'));}
      return redirectTo(res,'/?drive='+encodeURIComponent('Vinculación autorizada. El respaldo se está sincronizando.'));
    }
    if(url.pathname==='/api/drive/sync'&&req.method==='POST'){
      const user=member();
      const linked=await drive.status(user);
      if(folder.active()){
        await folder.sync();
        if(linked.connected&&linked.role==='alumno') await drive.sync();
      }else await drive.sync();
      return json(res,200,{...await drive.status(user),folder:folder.status()});
    }
    // 2 · Gestión de alumnos (creador) ---------------------------------------------
    const studentView=async person=>({id:person.id,login:person.login,name:person.name,
      invitation:await drive.invitationFor?.(person).catch(()=>null)||null});
    if(url.pathname==='/api/alumnos'&&req.method==='GET'){
      authenticated(true);
      const shared=await drive.sharedLogins?.().catch(()=>null)??null;
      const items=await Promise.all(profiles.filter(person=>!person.admin&&person.login!=='invitado').map(async person=>({
        ...await studentView(person),drive:shared?shared.includes(person.login):null})));
      return json(res,200,{items,driveLinked:Array.isArray(shared)});
    }
    if(url.pathname==='/api/alumnos'&&req.method==='POST'){
      authenticated(true);
      const list=profiles.map(person=>({...person}));
      const student=newStudent(list,await payload(req));
      const guest=list.findIndex(person=>person.login==='invitado');
      list.splice(guest<0?list.length:guest,0,student);
      await saveProfiles(repository.root,list);
      drive.schedule();folder.schedule();
      return json(res,201,await studentView(student));
    }
    const studentMatch=url.pathname.match(/^\/api\/alumnos\/([a-z0-9-]{1,40})$/);
    if(studentMatch&&['PATCH','DELETE'].includes(req.method)){
      authenticated(true);
      const list=profiles.map(person=>({...person}));
      const index=list.findIndex(person=>person.id===studentMatch[1]);
      if(index<0||list[index].admin||list[index].login==='invitado') throw new JobError('No se encontró el alumno.',404);
      if(req.method==='PATCH'){
        const name=String((await payload(req)).name||'').trim();
        list[index]={...list[index],name};
        await saveProfiles(repository.root,list);
        return json(res,200,await studentView(list[index]));
      }
      const [removed]=list.splice(index,1);
      let warning='';
      try{await drive.revoke?.(removed.login);}
      catch{warning=' No se pudo retirar el acceso en Drive: hazlo desde la carpeta TEST-GO de tu Drive.';}
      await saveProfiles(repository.root,list);
      return json(res,200,{ok:true,message:removed.name+' ya no puede ingresar. Su avance se conserva.'+warning});
    }
    // Alta del alumno en su propia PC con el código personal (solo desde esa PC).
    if(url.pathname==='/api/alta'&&req.method==='POST'){
      if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) throw new JobError('El alta con código se hace desde la propia PC.',403);
      if(await drive.role?.()==='creador') throw new JobError('Esta PC es la del creador: los alumnos se agregan en «Alumnos».',409);
      const {code}=await payload(req);
      const {user}=readInvitation(code);
      if(!user?.login) throw new JobError('Este código no es personal. Pide al creador tu código desde «Alumnos».',422);
      const list=profiles.map(person=>({...person}));
      const existing=list.find(person=>person.login===user.login);
      if(existing) existing.name=user.name||existing.name;
      else{
        const fresh=newStudent(list,{name:user.name||user.login,login:user.login});
        if(/^[a-z0-9-]{1,40}$/.test(user.id)&&!list.some(person=>person.id===user.id)) fresh.id=user.id;
        const guest=list.findIndex(person=>person.login==='invitado');
        list.splice(guest<0?list.length:guest,0,fresh);
      }
      await saveProfiles(repository.root,list);
      if(!(await drive.status()).connected) await drive.configure({code}).catch(()=>{});
      return json(res,200,{login:user.login,name:user.name});
    }
    if(url.pathname==='/api/calidad'&&req.method==='GET'){
      authenticated(true);
      return json(res,200,qualityReport(await liveRows()));
    }
    if(url.pathname==='/api/videoteca'&&req.method==='GET'){
      authenticated(true);
      return json(res,200,await videoteca.status());
    }
    if(url.pathname==='/api/videoteca'&&req.method==='POST'){
      authenticated(true);
      return json(res,200,await videoteca.start());
    }
    if(url.pathname==='/api/videoteca/pausa'&&req.method==='POST'){
      authenticated(true);
      videoteca.pause();
      return json(res,200,{ok:true});
    }
    // Claves de los proveedores, pegadas por el creador en pantalla: se guardan en el .env de esta PC y nunca salen de ella.
    if(url.pathname==='/api/claves-ia'&&req.method==='POST'){
      authenticated(true);
      if(!env.TESTGO_ENV_FILE) throw new JobError('Las claves se guardan en el archivo .env del servidor.',409);
      const body=await payload(req),values={};
      const clean=value=>String(value||'').trim();
      const groq=clean(body.groq),anthropic=clean(body.anthropic);
      if(groq&&!/^gsk_[A-Za-z0-9]{20,200}$/.test(groq)) throw new JobError('La clave de Groq empieza con «gsk_». Cópiala completa desde console.groq.com.',422);
      if(anthropic&&!/^sk-ant-[A-Za-z0-9_-]{20,300}$/.test(anthropic)) throw new JobError('La clave de Anthropic empieza con «sk-ant-». Cópiala completa desde console.anthropic.com.',422);
      if(!groq&&!anthropic) throw new JobError('Pega al menos una clave.',422);
      if(groq) values.GROQ_API_KEY=groq;
      if(anthropic) values.ANTHROPIC_API_KEY=anthropic;
      await saveEnvKeys(env.TESTGO_ENV_FILE,values);
      Object.assign(env,values);
      providers=createProviders(env);
      return json(res,200,await videoteca.status());
    }
    if(url.pathname==='/api/bandeja'&&req.method==='GET'){
      authenticated(true);
      return json(res,200,inbox.status());
    }
    // Avance de las importaciones en segundo plano (aviso flotante).
    if(url.pathname==='/api/importacion'&&req.method==='GET'){
      authenticated(true);
      return json(res,200,{jobs:[...jobs.values()].filter(job=>['queued','working'].includes(job.state)).map(statusOf)});
    }
    if(url.pathname==='/api/bandeja'&&req.method==='POST'){
      authenticated(true);
      if(!inbox.status().enabled) throw new JobError('La bandeja automática solo está activa en la aplicación de escritorio.',409);
      await inbox.scan();
      return json(res,200,inbox.status());
    }
    if(url.pathname==='/api/repaso'&&req.method==='GET'){
      const user=authenticated();
      const rows=await liveRows();
      const mastered=new Set((await repository.userData(user,'repaso',{dominadas:[]})).dominadas||[]);
      return json(res,200,{items:mistakeDeck(rows,await repository.progressMap(user,rows),mastered),mastered:mastered.size});
    }
    if(url.pathname==='/api/repaso'&&req.method==='POST'){
      const user=authenticated();
      const {examId,questionId,correct}=await payload(req);
      if(!validId(examId)||!Number.isSafeInteger(questionId)||typeof correct!=='boolean') throw new JobError('La respuesta de repaso no es válida.');
      const state=await repository.userData(user,'repaso',{dominadas:[]});
      const key=examId+':'+questionId,set=new Set(state.dominadas||[]);
      if(correct) set.add(key); else set.delete(key);
      await repository.saveUserData(user,'repaso',{dominadas:[...set]});
      return json(res,200,{mastered:set.size});
    }
    if(url.pathname==='/api/repaso/reiniciar'&&req.method==='POST'){
      const user=authenticated();
      await repository.saveUserData(user,'repaso',{dominadas:[]});
      return json(res,200,{mastered:0});
    }
    if(url.pathname==='/api/estadisticas'&&req.method==='GET'){
      const user=authenticated();
      const rows=await liveRows();
      return json(res,200,topicStats(rows,await repository.progressMap(user,rows)));
    }
    if(url.pathname==='/api/ranking-grupo'&&req.method==='GET'){
      const user=authenticated();
      const rows=await liveRows();
      const report=groupRanking(rows,await membersProgress(rows));
      return json(res,200,{...report,me:user.id,complete:Boolean(user.admin)});
    }
    if(url.pathname==='/api/vistos'&&req.method==='POST'){
      const user=authenticated();
      const {ids}=await payload(req);
      if(!Array.isArray(ids)||ids.length>500) throw new JobError('La lista de simulacros no es válida.');
      return json(res,200,{seen:await repository.markSeen(user,ids)});
    }
    if(url.pathname==='/api/exams'&&req.method==='GET'){
      return json(res,200,{items:await repository.catalogue(authenticated())});
    }
    const found=url.pathname.match(examPath);
    if(found&&validId(found[1])){
      const [,id,resource,fragment]=found;
      if(fragment&&!['extracto','revision'].includes(resource)) throw new JobError('No se encontró el recurso solicitado.',404);
      const user=authenticated();
      const row=await repository.record(id);
      if(!row||row.deleted) throw new JobError('No se encontró el simulacro.',404);
      if(resource==='extracto'&&fragment&&['GET','HEAD'].includes(req.method)){
        const file=verifiedFile(row,fragment);
        if(!file) throw new JobError('No se encontró el extracto verificado.',404);
        return streamFile(req,res,file,'audio/mp4');
      }
      if(resource==='reprocesar'&&req.method==='POST'){
        authenticated(true);
        const {transcript,media,onlySaved}=Number(req.headers['content-length'])>0||req.headers['transfer-encoding']?await payload(req):{};
        const suppliedMedia=media?fileSpec('media',media):null;
        if(suppliedMedia&&row.assets.includes('audio')) throw new JobError('Este simulacro ya conserva su grabación original.',409);
        const supplied=transcript?fileSpec('transcript',transcript):null;
        if(!row.assets.includes('audio')&&!supplied&&!suppliedMedia&&!row.assets.includes('inputTranscript')&&!row.assets.includes('markdown')){
          throw new JobError('Adjunta la grabación o una transcripción Markdown para actualizar este simulacro.');
        }
        const busy=()=>[...jobs.values()].some(job=>job.repairId===id&&['pending','queued','working'].includes(job.state));
        if(busy()) throw new JobError('Ya se está actualizando este simulacro.',429);
        const jobId=randomUUID(),dir=await jobDir();
        if(busy()){
          await rm(dir,{recursive:true,force:true});
          throw new JobError('Ya hay clases en proceso. Intenta al terminar.',429);
        }
        const job=repairJob(row,{jobId,dir,onlySaved:onlySaved===true,supplied,suppliedMedia});
        jobs.set(jobId,job);
        if(supplied||suppliedMedia) return json(res,201,{id:jobId});
        startJob(job,res);
        return;
      }
      if(resource==='revision'&&req.method==='GET'&&!fragment){
        authenticated(true);
        const text=row.assets.includes('markdown')?await readFile(join(repository.examDir(id),recordFiles.markdown),'utf8').catch(()=>''):'';
        const segments=fromMarkdown(text,row.duration||Infinity).map(({start,end,text})=>({start,end,text}));
        return json(res,200,{id,title:row.exam.titulo_simulacro,group:row.group,meta:row.meta||null,duration:row.duration||0,
          audio:row.assets.includes('audio')?'/api/exams/'+id+'/audio':null,exam:row.exam,ranking:row.ranking,
          sources:row.sources,status:Object.fromEntries(row.exam.preguntas.map(q=>[q.id,evidenceStatus(row,q)])),
          summary:reviewSummary(row),segments,history:(row.history||[]).slice(-100),processing:row.processing||null,
          keySources:KEY_SOURCES});
      }
      if(resource==='revision'&&req.method==='PATCH'&&fragment&&fragment!=='ranking'){
        const creator=authenticated(true);
        const updated=await repository.review(id,Number(fragment),await payload(req),creator);
        live.change();
        drive.schedule();folder.schedule();
        const question=updated.exam.preguntas.find(q=>q.id===Number(fragment));
        return json(res,200,{question,source:updated.sources?.[question.id]||null,status:evidenceStatus(updated,question),summary:reviewSummary(updated)});
      }
      if(resource==='revision'&&req.method==='PUT'&&fragment==='ranking'){
        const creator=authenticated(true);
        const body=await payload(req);
        const updated=await repository.reviewRanking(id,body.ranking??null,creator);
        live.change();
        drive.schedule();folder.schedule();
        return json(res,200,{ranking:updated.ranking});
      }
      if(req.method==='DELETE'&&!resource){
        authenticated(true);
        await repository.edit(id,{delete:true});
        live.change();
        drive.schedule();folder.schedule();
        return json(res,200,{ok:true});
      }
      if(req.method==='PATCH'&&!resource){
        authenticated(true);
        await repository.edit(id,await payload(req));
        live.change();
        drive.schedule();folder.schedule();
        return json(res,200,{ok:true});
      }
      if(req.method==='PUT'&&resource==='progreso'){
        const state=await repository.saveProgress(user,id,await payload(req));
        live.change(user.id);
        drive.schedule();folder.schedule();
        return json(res,200,{state});
      }
      if(req.method==='GET'&&!resource){
        const state=await repository.getProgress(user,id);
        const source='/api/exams/'+id+'/';
        return json(res,200,{...row,state,audio:row.assets.includes('audio')?source+'audio':null,
          markdown:row.assets.includes('markdown')?source+'transcripcion':null});
      }
      if(resource==='audio'&&row.assets.includes('audio')&&['GET','HEAD'].includes(req.method)){
        return streamFile(req,res,join(repository.examDir(id),recordFiles.audio),'audio/mpeg');
      }
      if(resource==='transcripcion'&&row.assets.includes('markdown')&&req.method==='GET'){
        res.setHeader('Content-Disposition','attachment; filename="fuentes.md"');
        return streamFile(req,res,join(repository.examDir(id),recordFiles.markdown),'text/markdown; charset=utf-8');
      }
    }
    if(url.pathname==='/api/jobs'&&req.method==='GET'){
      authenticated(true);
      return json(res,200,{jobs:[...jobs.values()].filter(job=>job.state!=='pending').map(statusOf)});
    }
    if(url.pathname==='/api/jobs'&&req.method==='POST'){
      authenticated(true);
      const {title,group,files,fecha,tema}=await payload(req);
      const meta=normalizeMeta({fecha,tema},true);
      if(!Object.hasOwn(categories,group)||typeof title!=='string'||title.length>180||!files||
        typeof files!=='object'||Array.isArray(files)||(!files.questionnaire&&!files.media)){
        throw new JobError('Selecciona un tipo y adjunta un PDF del examen, un MP4 o un MP3.');
      }
      if(!files.questionnaire&&!(providers.analysisReady??providers.ready)) throw new JobError('Adjunta el PDF del cuestionario para extraer las preguntas sin un proveedor de análisis.',422);
      if(!files.questionnaire&&!files.transcript&&!providers.ready) throw new JobError('Adjunta el PDF o un Markdown con marcas de tiempo de la clase.',422);
      const accepted={};
      for(const [role,description] of Object.entries(files)){
        accepted[role]=fileSpec(role,description);
      }
      if([...jobs.values()].filter(job=>['pending','queued','working'].includes(job.state)).length>=5){
        throw new JobError('Hay otras importaciones abiertas. Espera o cancela una.',429);
      }
      const id=randomUUID(),dir=await jobDir();
      jobs.set(id,{id,dir,group,meta,title:title.trim(),accepted,paths:{},uploading:new Set(),state:'pending',
        stage:'',percent:0,detail:'Esperando archivos.',changed:Date.now(),controller:new AbortController()});
      return json(res,201,{id});
    }
    const match=url.pathname.match(jobPath);
    if(match&&validId(match[1])){
      authenticated(true);
      const [,id,resource]=match,job=jobs.get(id);
      if(!job) throw new JobError('La importación expiró. Selecciona los archivos nuevamente.',404);
      if(req.method==='PUT'&&Object.hasOwn(formats,resource)){
        const descriptor=job.accepted[resource];
        if(job.state!=='pending'||job.uploading.has(resource)||!descriptor) throw new JobError('El archivo no corresponde a esta importación.',409);
        const length=req.headers['content-length'];
        if(length!==undefined&&Number(length)!==descriptor.size) throw new JobError('El tamaño del archivo cambió.',400);
        const path=join(job.dir,resource+descriptor.extension);
        job.uploading.add(resource);
        delete job.paths[resource];
        try{
          await pipeline(req,countBytes(descriptor.size),createWriteStream(path),{signal:job.controller.signal});
          if((await stat(path)).size!==descriptor.size) throw new JobError('El archivo llegó incompleto. Vuelve a seleccionarlo.',400);
          job.paths[resource]=path;
          job.changed=Date.now();
        }catch(error){
          await rm(path,{force:true});
          throw error;
        }finally{
          job.uploading.delete(resource);
          if(job.controller.signal.aborted&&!job.uploading.size) await discard(job);
        }
        return json(res,200,{ok:true});
      }
      if(req.method==='POST'&&resource==='start'){
        if(job.state!=='pending'||job.uploading.size||Object.keys(job.accepted).some(role=>!job.paths[role])){
          throw new JobError('Espera a que terminen de subir todos los archivos.',409);
        }
        startJob(job,res);
        return;
      }
      if(req.method==='DELETE'&&!resource){
        if(job.state==='done') throw new JobError('El simulacro ya fue guardado. Elimínalo desde el repositorio.',409);
        job.controller.abort(new Error('Cancelado'));
        if(job.state!=='working'&&!job.uploading.size) await discard(job);
        return json(res,200,{cancelled:true});
      }
      if(req.method==='GET'&&!resource){
        return json(res,200,statusOf(job));
      }
    }
    const asset=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(['GET','HEAD'].includes(req.method)&&assets.has(asset)){
      return streamFile(req,res,join(publicDir,asset),mime[asset.split('.').at(-1)]);
    }
    throw new JobError('No se encontró el recurso solicitado.',404);
  }

  const server=createServer((req,res)=>void handle(req,res).catch(error=>{
    if(res.writableEnded||res.destroyed) return;
    if(res.headersSent){res.destroy();return;}
    json(res,error.status||500,{error:error instanceof JobError?error.message:'No se pudo completar la solicitud.'});
  }));
  server.requestTimeout=20*60*1000;
  server.on('listening',()=>{void resumeJobs();inbox.start();folder.start();if(env.SAA_INSTANCE||env.TESTGO_NUBE) cloud.start();setTimeout(()=>void videoteca.resume(),15000).unref?.();});
  server.inbox=inbox;
  server.videoteca=videoteca;
  const close=server.close.bind(server);
  server.close=(callback)=>{live.close();return close(callback);};
  server.on('close',()=>{
    clearInterval(sweep);cloud.stop();
    inbox.stop();
    videoteca.close();
    live.close();
    drive.close();
    folder.stop();
    for(const job of jobs.values()){
      // Los trabajos en cola o en curso se conservan para reanudarlos al volver a abrir TEST-GO.
      if(['queued','working'].includes(job.state)) job.keep=true;
      job.controller.abort(new Error('Servidor cerrado'));
      if(!job.keep) void discard(job);
    }
  });
  return server;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const host=process.env.HOST||'127.0.0.1',port=limits(process.env.PORT,4174,1,65535);
  const server=makeServer();
  server.listen(port,host,()=>{
    const address='http://localhost:'+port;
    console.log('TEST-GO · '+address);
    if(process.argv.includes('--open')){
      const commands={win32:['rundll32.exe','url.dll,FileProtocolHandler'],darwin:['open'],linux:['xdg-open']};
      const [command,...args]=commands[process.platform]||[];
      if(command) execFile(command,[...args,address],{windowsHide:true},()=>{});
    }
  });
}
