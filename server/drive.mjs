// Google Drive como depósito central de TEST-GO.
//
// Carpeta «TEST-GO» en el Drive del creador:
//   Simulacros/<id>/…        lo publica solo la PC del creador; los alumnos lo leen.
//   Usuarios/<correo>/…      avance de cada alumno; solo ese alumno (y el creador) puede escribir.
//
// Los permisos los impone Google Drive: la PC del creador comparte «Simulacros» como lector
// con cada alumno y la subcarpeta de cada alumno como editor solo con ese alumno.
// Cada instalación escribe únicamente sus propios archivos de avance:
//   <id>.json         lo escribe la PC del creador (alumnos que usan esa PC por la red local)
//   <id>.propio.json  lo escribe la PC del propio alumno
// y al leer se combinan los dos.
import {randomBytes,createHash} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,readdir,readFile,rename,rm,stat} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {profiles,validId,userFile,recordFiles,readJson,atomicJson,version,saveProfiles,profilesStamp,PROFILES_STAMP} from './repository.mjs';
import {JobError} from './schema.mjs';

const account=profiles[0].login;
const folderMime='application/vnd.google-apps.folder';
const tokenEndpoint='https://oauth2.googleapis.com/token';
const base='https://www.googleapis.com/drive/v3';
const uploads='https://www.googleapis.com/upload/drive/v3';
const ROOT='TEST-GO';
const SCOPES='openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly';
const quote=value=>"'"+String(value).replaceAll('\\','\\\\').replaceAll("'","\\'")+"'";
const properties=entry=>entry?.appProperties||{};
const students=()=>profiles.filter(profile=>!profile.admin&&profile.login.includes('@'));
const OWN='.propio.json';

export function mergeProgress(local,remote){
  const attempts=[...new Map([...local.attempts,...remote.attempts].map(row=>[row.attempt,row])).values()]
    .sort((a,b)=>a.updated.localeCompare(b.updated)||a.attempt.localeCompare(b.attempt));
  const winner=(local.updated||'')>=(remote.updated||'')?local:remote;
  const draft=winner.draft&&!attempts.some(row=>row.attempt===winner.draft.attempt)?winner.draft:null;
  const changed=JSON.stringify(attempts)!==JSON.stringify(winner.attempts)||draft!==winner.draft;
  return {...winner,attempts,draft,...(changed?{updated:version()}:{})};
}

// Código que el creador envía a los alumnos para que su PC use el mismo cliente OAuth.
// El secreto de un cliente OAuth «de escritorio» no es confidencial según Google.
// El código personal incluye además el perfil del alumno, para darlo de alta en su PC.
export function encodeInvitation({clientId,clientSecret},user=null){
  return 'SGO1-'+Buffer.from(JSON.stringify({c:clientId,s:clientSecret,o:account,
    ...(user?{u:{i:user.id,l:user.login,n:user.name}}:{})})).toString('base64url');
}
export function decodeInvitation(code){
  return readInvitation(code).client;
}
export function readInvitation(code){
  const text=String(code||'').trim().replace(/\s+/g,'');
  if(!text.startsWith('SGO1-')) throw new JobError('El código de invitación no es válido.',422);
  let data;
  try{data=JSON.parse(Buffer.from(text.slice(5),'base64url').toString('utf8'));}
  catch{throw new JobError('El código de invitación está incompleto.',422);}
  if(data?.o!==account) throw new JobError('El código no corresponde al Drive de '+account+'.',422);
  const client=validClient({clientId:data.c,clientSecret:data.s});
  const user=data.u&&typeof data.u==='object'?{id:String(data.u.i||''),login:String(data.u.l||'').toLowerCase(),name:String(data.u.n||'')}:null;
  return {client,user};
}
function validClient({clientId,clientSecret}){
  const id=String(clientId||'').trim(), secret=String(clientSecret||'').trim();
  if(!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)||!/^[\w-]{10,}$/.test(secret)){
    throw new JobError('Revisa el ID y el secreto del cliente OAuth de Google.',422);
  }
  return {clientId:id,clientSecret:secret};
}
// Acepta el JSON que descarga Google Cloud («client_secret_….json»).
export function clientFromJson(text){
  let data;
  try{data=JSON.parse(String(text));}catch{throw new JobError('El archivo del cliente OAuth no es un JSON válido.',422);}
  const block=data.installed||data.web||data;
  return validClient({clientId:block.client_id,clientSecret:block.client_secret});
}

export function createDrive(env,repo,{request=fetch,interval=10*60*1000}={}){
  const file=join(repo.root,'drive-private.json');
  const configFile=join(repo.root,'drive-config.json');
  const redirect=env.GOOGLE_REDIRECT_URI||'http://localhost:'+(Number(env.PORT)||4174)+'/api/drive/callback';
  const states=new Map();
  let cachedToken,work,last='',error='',scheduled,folderId='',notify,timer,client;
  const stateTime=10*60*1000;

  // Sin selector de archivos: el cliente OAuth se toma, en este orden, de .env, de la configuración guardada,
  // del instalador privado (drive-client.seed.json) o del archivo «client_secret….json» que Google Cloud
  // descarga en Descargas, Escritorio o Documentos.
  let lookedUp=0;
  async function discover(){
    const seed=join(dirname(fileURLToPath(import.meta.url)),'drive-client.seed.json');
    const home=env.USERPROFILE||env.HOME||'';
    const folders=[repo.root,...(home?['Downloads','Descargas','Desktop','Escritorio','Documents','Documentos',
      join('OneDrive','Desktop'),join('OneDrive','Escritorio'),join('OneDrive','Documents'),join('OneDrive','Documentos')].map(name=>join(home,name)):[])];
    const files=[{path:seed,time:Infinity}];
    for(const folder of folders){
      let names=[];
      try{names=await readdir(folder);}catch{continue;}
      for(const name of names) if(/^client_secret.*\.json$/i.test(name)){
        try{files.push({path:join(folder,name),time:(await stat(join(folder,name))).mtimeMs});}catch{}
      }
    }
    for(const {path} of files.sort((a,b)=>b.time-a.time)){
      try{return clientFromJson(await readFile(path,'utf8'));}catch{}
    }
    return null;
  }
  async function credentials(){
    if(env.GOOGLE_CLIENT_ID&&env.GOOGLE_CLIENT_SECRET) return {clientId:env.GOOGLE_CLIENT_ID,clientSecret:env.GOOGLE_CLIENT_SECRET,fixed:true};
    if(client===undefined) client=await readJson(configFile,null);
    if(!client?.clientId&&Date.now()-lookedUp>15000){
      lookedUp=Date.now();
      const found=await discover();
      if(found){await atomicJson(configFile,found);client=found;}
    }
    return client?.clientId&&client?.clientSecret?client:null;
  }
  async function configure({json,code,clientId,clientSecret}){
    if((await credentials())?.fixed) throw new JobError('El cliente OAuth está fijado en .env.',409);
    const value=code?decodeInvitation(code):json?clientFromJson(json):validClient({clientId,clientSecret});
    await atomicJson(configFile,value);
    client=value;
    cachedToken=null;
  }

  async function safeFetch(url,options={},timeout=180000){
    try{return await request(url,{...options,redirect:'error',signal:AbortSignal.timeout(timeout)});}
    catch{throw new JobError('No se pudo conectar con Google Drive. Se conserva la copia local.',503);}
  }
  async function requestToken(values){
    const keys=await credentials();
    if(!keys) throw new JobError('Configura el cliente OAuth de Google para vincular Drive.',503);
    const res=await safeFetch(tokenEndpoint,{method:'POST',body:new URLSearchParams({
      client_id:keys.clientId,client_secret:keys.clientSecret,...values
    })});
    if(!res.ok) throw new JobError('Google rechazó la autorización. Revisa el cliente OAuth y vuelve a conectar Drive.',503);
    return res.json();
  }

  async function link(){
    const stored=await readJson(file,null);
    if(!stored?.refresh||!profiles.some(profile=>profile.login===stored.email&&profile.login!=='invitado')) return null;
    // Las vinculaciones anteriores a 2.5.0 eran siempre del creador.
    return {...stored,role:stored.email===account?'creador':'alumno'};
  }

  async function status(viewer){
    const keys=await credentials(), linked=await link();
    const connected=Boolean(keys&&linked);
    return {configured:Boolean(keys),connected,role:connected?linked.role:'',email:connected?linked.email:'',
      last,error,owner:account,url:folderId?'https://drive.google.com/drive/folders/'+folderId:'',
      ...(viewer?.admin&&connected&&linked.role==='creador'&&keys&&!keys.fixed?{invitation:encodeInvitation(keys)}:{}),
      ...(connected&&linked.role==='creador'?{shared:linked.shared||[]}:{})};
  }
  async function readOnly(){
    return (await link())?.role==='alumno';
  }
  async function role(){
    return (await link())?.role||'';
  }
  // Código personal para un alumno (solo en la PC del creador vinculada).
  async function invitationFor(profile){
    const keys=await credentials(),linked=await link();
    if(!keys||keys.fixed||linked?.role!=='creador') return null;
    return encodeInvitation(keys,profile);
  }
  async function sharedLogins(){
    const linked=await link();
    if(linked?.role!=='creador') return null;
    return [...new Set((linked.shared||[]).map(key=>key.split(':')[0]))];
  }
  // Retira los permisos de Drive de un alumno dado de baja. Sus archivos de avance se conservan.
  async function revoke(login){
    const linked=await link();
    if(linked?.role!=='creador') return false;
    const keys=(linked.shared||[]).filter(key=>key.startsWith(login+':'));
    const folders=new Set(keys.flatMap(key=>key.split(':').slice(1)));
    for(const folder of folders){
      const result=await (await call(base+'/files/'+encodeURIComponent(folder)+'/permissions?fields=permissions(id,emailAddress,role)')).json();
      for(const item of result.permissions||[]){
        if(item.emailAddress?.toLowerCase()===login&&item.role!=='owner'){
          await call(base+'/files/'+encodeURIComponent(folder)+'/permissions/'+encodeURIComponent(item.id),{method:'DELETE'});
        }
      }
    }
    await atomicJson(file,{...await readJson(file,{}),shared:(linked.shared||[]).filter(key=>!key.startsWith(login+':'))});
    return true;
  }

  async function authorize(viewer){
    const keys=await credentials();
    if(!keys) throw new JobError('Configura el cliente OAuth de Google para vincular Drive.',503);
    if(!viewer||viewer.login==='invitado') throw new JobError('Ingresa con tu cuenta para vincular Drive.',403);
    for(const [state,value] of states) if(value.expires<Date.now()) states.delete(state);
    const state=randomBytes(32).toString('base64url'), verifier=randomBytes(32).toString('base64url');
    states.set(state,{verifier,login:viewer.login,expires:Date.now()+stateTime});
    const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search=new URLSearchParams({client_id:keys.clientId,redirect_uri:redirect,response_type:'code',state,
      code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',
      scope:SCOPES,access_type:'offline',prompt:'consent',login_hint:viewer.login});
    return url.href;
  }

  async function finish(parameters){
    const state=parameters.get('state'), found=states.get(state);
    states.delete(state);
    if(!found||found.expires<Date.now()||!parameters.get('code')) throw new JobError('La autorización de Drive expiró o fue cancelada.',403);
    const token=await requestToken({grant_type:'authorization_code',code:parameters.get('code'),
      redirect_uri:redirect,code_verifier:found.verifier});
    const response=await safeFetch('https://openidconnect.googleapis.com/v1/userinfo',{
      headers:{Authorization:'Bearer '+token.access_token}
    });
    const identity=response.ok?await response.json():null;
    if(identity?.email?.toLowerCase()!==found.login||identity.email_verified!==true){
      throw new JobError('Autoriza Drive con '+found.login+'.',403);
    }
    const previous=await readJson(file,null);
    const refresh=token.refresh_token||(previous?.email===found.login?previous.refresh:null);
    if(!refresh) throw new JobError('Google no otorgó acceso para sincronizar en segundo plano. Vuelve a conectar y acepta el permiso.',503);
    await atomicJson(file,{email:found.login,refresh,shared:previous?.email===found.login?previous.shared||[]:[]});
    cachedToken={value:token.access_token,expires:Date.now()+Number(token.expires_in||3600)*1000};
    error='';
    schedule();
  }
  async function disconnect(){
    await rm(file,{force:true});
    cachedToken=null;folderId='';last='';error='';
  }

  async function apiToken(){
    if(cachedToken?.expires>Date.now()+90000) return cachedToken.value;
    const linked=await link();
    if(!linked) throw new JobError('Vincula Google Drive para sincronizar.',409);
    const data=await requestToken({grant_type:'refresh_token',refresh_token:linked.refresh});
    cachedToken={value:data.access_token,expires:Date.now()+Number(data.expires_in||3600)*1000};
    return cachedToken.value;
  }

  async function call(url,options={},timeout){
    const token=await apiToken();
    const response=await safeFetch(url,{...options,headers:{...options.headers,Authorization:'Bearer '+token}},timeout);
    if(!response.ok){
      if(response.status===401) cachedToken=null;
      await response.body?.cancel().catch(()=>{});
      if(response.status===403) throw new JobError('Drive negó el permiso para esta operación. Pide al creador que sincronice desde su PC para compartir las carpetas.',403);
      throw new JobError('Drive no pudo guardar o leer los datos ('+response.status+'). Se conserva la copia local.',503);
    }
    return response;
  }

  async function search(q){
    const entries=[];
    let page;
    do{
      const parameters=new URLSearchParams({q,pageSize:'100',fields:'nextPageToken,files(id,name,mimeType,appProperties,properties)',
        includeItemsFromAllDrives:'true',supportsAllDrives:'true'});
      if(page) parameters.set('pageToken',page);
      const result=await (await call(base+'/files?'+parameters)).json();
      entries.push(...result.files||[]);
      page=result.nextPageToken;
    }while(page);
    return entries;
  }
  const listing=parent=>search(quote(parent)+' in parents and trashed = false');

  async function ensureFolder(parent,name,entries,marks){
    const existing=entries.find(item=>item.mimeType===folderMime&&item.name===name);
    if(existing){
      if(marks&&Object.entries(marks).some(([key,value])=>existing.properties?.[key]!==value)){
        await call(base+'/files/'+encodeURIComponent(existing.id)+'?fields=id',{method:'PATCH',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({properties:marks})});
        existing.properties={...existing.properties,...marks};
      }
      return existing.id;
    }
    const response=await call(base+'/files?fields=id,name,mimeType,properties',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name,mimeType:folderMime,parents:[parent],...(marks?{properties:marks}:{})})});
    const created=await response.json();
    entries.push(created);
    return created.id;
  }

  async function share(folder,email,role){
    const result=await (await call(base+'/files/'+encodeURIComponent(folder)+'/permissions?fields=permissions(id,emailAddress,role)')).json();
    if((result.permissions||[]).some(item=>item.emailAddress?.toLowerCase()===email&&(item.role===role||item.role==='owner'||role==='reader'&&item.role==='writer'))) return;
    await call(base+'/files/'+encodeURIComponent(folder)+'/permissions?sendNotificationEmail=false&fields=id',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({type:'user',role,emailAddress:email})});
  }

  async function put(parent,name,path,value,stamp,entry){
    const kind=name.endsWith('.json')?'application/json':name.endsWith('.mp3')?'audio/mpeg':
      name.endsWith('.pdf')?'application/pdf':name.endsWith('.md')?'text/markdown':'application/octet-stream';
    const data=path?null:Buffer.from(JSON.stringify(value));
    const length=path?(await stat(path)).size:data.length;
    const target=uploads+'/files'+(entry?'/'+encodeURIComponent(entry.id):'')+'?uploadType=resumable&fields=id,name';
    const session=await call(target,{method:entry?'PATCH':'POST',headers:{'Content-Type':'application/json',
      'X-Upload-Content-Type':kind,'X-Upload-Content-Length':String(length)},
      body:JSON.stringify({name,...(entry?{}:{parents:[parent]}),appProperties:{revision:stamp}})});
    const raw=session.headers.get('location');
    const endpoint=raw?new URL(raw):null;
    if(!endpoint||endpoint.protocol!=='https:'||!['www.googleapis.com','content.googleapis.com'].includes(endpoint.hostname)||endpoint.username||endpoint.password){
      throw new JobError('Google Drive no devolvió una sesión de almacenamiento válida.',503);
    }
    const res=await call(endpoint,{method:'PUT',duplex:'half',headers:{'Content-Type':kind,'Content-Length':String(length)},
      body:path?createReadStream(path):data});
    await res.body?.cancel().catch(()=>{});
  }

  async function read(entry){
    return (await call(base+'/files/'+encodeURIComponent(entry.id)+'?alt=media')).json();
  }
  async function download(entry,path,timeout){
    const response=await call(base+'/files/'+encodeURIComponent(entry.id)+'?alt=media',{},timeout);
    const temporary=path+'.pull-'+randomBytes(8).toString('hex');
    try{
      await pipeline(Readable.fromWeb(response.body),createWriteStream(temporary,{mode:0o600}));
      await rename(temporary,path);
    }finally{await rm(temporary,{force:true});}
  }

  // Trae de Drive los simulacros más nuevos. Solo el creador sube los suyos.
  async function syncExams(exams,{publish}){
    const remoteExams=await listing(exams);
    const localExams=new Map((await repo.allExams()).map(row=>[row.id,row]));
    const remoteIds=remoteExams.filter(item=>item.mimeType===folderMime&&validId(item.name)).map(item=>item.name);
    const ids=new Set([...(publish?localExams.keys():[]),...remoteIds]);
    let pulled=0;
    for(const examId of ids){
      const folder=publish?await ensureFolder(exams,examId,remoteExams):remoteExams.find(item=>item.name===examId).id;
      const children=await listing(folder);
      const entry=children.find(item=>item.name==='simulacro.json');
      await repo.exclusive(examId,async()=>{
        const local=await repo.record(examId), cloud=properties(entry).revision||'';
        if(entry&&(!local||cloud>local.updated)){
          const remote=await read(entry);
          if(remote.id!==examId||remote.updated!==cloud||!remote.deleted&&(!Array.isArray(remote.assets)||
            !Array.isArray(remote.exam?.preguntas)||typeof remote.exam?.titulo_simulacro!=='string')) return;
          if(!remote.deleted){
            await mkdir(repo.examDir(examId),{recursive:true});
            for(const key of remote.assets){
              if(!Object.hasOwn(recordFiles,key)) throw new JobError('Drive contiene un archivo incompatible.',422);
              const asset=children.find(item=>item.name===recordFiles[key]);
              if(!asset) throw new JobError('Falta un archivo del simulacro en Drive.',503);
              await download(asset,join(repo.examDir(examId),recordFiles[key]));
            }
          }
          await atomicJson(repo.examFile(examId),remote);
          pulled++;
        }else if(publish&&local&&(!entry||cloud!==local.updated)){
          if(!local.deleted){
            for(const key of local.assets){
              const asset=children.find(item=>item.name===recordFiles[key]);
              if(!asset||['markdown','inputTranscript'].includes(key)&&properties(asset).revision!==local.updated){
                await put(folder,recordFiles[key],join(repo.examDir(examId),recordFiles[key]),null,local.updated,asset);
              }
            }
          }
          await put(folder,'simulacro.json',null,local,local.updated,entry);
        }
      });
    }
    return pulled;
  }

  // Combina el avance de Drive (archivo del creador y del alumno) y sube solo el propio.
  async function syncProgress(folder,profile,ownName){
    const children=await listing(folder);
    const files=new Map();
    for(const item of children){
      const match=item.name.match(/^(.+?)(\.propio)?\.json$/);
      if(!match||!validId(match[1])) continue;
      const slot=files.get(match[1])||{};
      slot[match[2]?'student':'creator']=item;
      files.set(match[1],slot);
    }
    const ids=new Set([...await repo.progressList(profile),...files.keys()]);
    for(const examId of ids){
      await repo.exclusive(profile.id+examId,async()=>{
        const local=await repo.getProgress(profile,examId), slot=files.get(examId)||{};
        const mine=ownName(examId)===examId+OWN?slot.student:slot.creator;
        const theirs=mine===slot.student?slot.creator:slot.student;
        let combined=local;
        for(const entry of [mine,theirs]){
          if(!entry||properties(entry).revision===combined.updated) continue;
          const pulled=await read(entry);
          if(!Array.isArray(pulled.attempts)) throw new JobError('El avance guardado en Drive es incompatible.',422);
          combined=mergeProgress(combined,pulled);
        }
        if(combined.updated!==local.updated) await atomicJson(repo.progressFile(profile,examId),combined);
        if(combined.updated&&combined.updated!==properties(mine).revision){
          await put(folder,ownName(examId),null,combined,combined.updated,mine);
        }
      });
    }
  }

  // Lista de alumnos del creador: se guarda en Usuarios/perfiles.json y gana la versión más reciente,
  // así los alumnos dados de alta en una PC aparecen en las demás PC del creador.
  async function syncProfiles(users,entries){
    const entry=entries.find(item=>item.name==='perfiles.json'&&item.mimeType!==folderMime);
    const local=await profilesStamp(repo.root),cloud=properties(entry).revision||'';
    if(entry&&cloud>local){
      const remote=await read(entry);
      if(Array.isArray(remote?.list)&&remote.list[0]?.login===account&&remote.updated===cloud){
        try{await saveProfiles(repo.root,remote.list.map(({id,login,name,admin})=>({id:String(id),login:String(login),name:String(name),admin:Boolean(admin)})),cloud);}
        catch{}
      }
      return;
    }
    if(entry&&cloud===local) return;
    const stamp=local||version();
    if(!local) await atomicJson(join(repo.root,PROFILES_STAMP),{updated:stamp});
    await put(users,'perfiles.json',null,{updated:stamp,list:profiles.map(({id,login,name,admin})=>({id,login,name,admin}))},stamp,entry);
  }

  async function creatorSync(linked){
    const root=await ensureFolder('root',ROOT,await listing('root'),{testgo:'raiz'});
    folderId=root;
    const rootChildren=await listing(root);
    const exams=await ensureFolder(root,'Simulacros',rootChildren,{testgo:'simulacros'});
    const users=await ensureFolder(root,'Usuarios',rootChildren,{testgo:'usuarios'});
    await syncExams(exams,{publish:true});
    const subfolders=await listing(users);
    await syncProfiles(users,subfolders);
    const shared=new Set(linked.shared||[]);
    for(const profile of profiles){
      const folder=await ensureFolder(users,userFile(profile),subfolders,
        {testgo:'usuario',login:profile.login});
      if(!profile.admin&&profile.login.includes('@')){
        const key=profile.login+':'+folder+':'+exams;
        if(!shared.has(key)){
          await share(exams,profile.login,'reader');
          await share(folder,profile.login,'writer');
          shared.add(key);
        }
      }
      await syncProgress(folder,profile,examId=>examId+'.json');
    }
    const kept=[...shared].filter(key=>students().some(profile=>key.startsWith(profile.login+':')));
    if(JSON.stringify(kept)!==JSON.stringify(linked.shared||[])) await atomicJson(file,{...await readJson(file,{}),shared:kept});
  }

  async function studentSync(linked){
    const profile=profiles.find(item=>item.login===linked.email);
    const marked=value=>`properties has { key='testgo' and value='${value}' } and trashed = false`;
    const exams=(await search(marked('simulacros')+' and '+quote(account)+' in owners'))[0];
    const mine=(await search(marked('usuario')+` and properties has { key='login' and value=${quote(profile.login)} } and `+quote(account)+' in owners'))[0];
    if(!exams||!mine) throw new JobError('El creador aún no compartió las carpetas. Pide que abra TEST-GO en su PC y pulse «Sincronizar ahora».',409);
    folderId=exams.id;
    await syncExams(exams.id,{publish:false});
    await syncProgress(mine.id,profile,examId=>examId+OWN);
  }

  let pausedCreator=null;
  async function syncAll(){
    const linked=await link();
    if(linked.role==='creador'&&pausedCreator?.()){last=version();return;}
    if(linked.role==='creador') await creatorSync(linked);
    else await studentSync(linked);
    last=version();
  }

  async function sync(){
    if(work) return work;
    if(!(await status()).connected) throw new JobError('Vincula Google Drive para sincronizar.',409);
    if(work) return work;
    work=syncAll().then(()=>{error='';notify?.();}).catch(reason=>{error=reason.message;throw reason;}).finally(()=>{work=null;});
    return work;
  }
  function schedule(){
    clearTimeout(scheduled);
    scheduled=setTimeout(()=>void credentials().then(keys=>keys&&sync()).catch(()=>{}),2500);
    scheduled.unref?.();
  }
  // Sincronización periódica: los alumnos reciben los simulacros nuevos y el creador los avances.
  // Al abrir TEST-GO se sincroniza enseguida (y crea la carpeta TEST-GO en el Drive del creador).
  let first;
  if(interval>0){
    first=setTimeout(()=>void link().then(linked=>linked&&sync()).catch(()=>{}),4000);
    first.unref?.();
    timer=setInterval(()=>void link().then(linked=>linked&&sync()).catch(()=>{}),interval);
    timer.unref?.();
  }
  function close(){clearTimeout(scheduled);clearTimeout(first);clearInterval(timer);}
  return {authorize,finish,status,accessToken:apiToken,sync,schedule,close,configure,disconnect,readOnly,role,invitationFor,sharedLogins,revoke,pauseCreator:check=>{pausedCreator=check;},onSynced:callback=>{notify=callback;}};
}
