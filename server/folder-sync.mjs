// Sincronización sin configuración mediante Google Drive para escritorio.
//
// Si en la PC está instalado Google Drive para escritorio (unidad «G:\Mi unidad» o similar),
// TEST-GO guarda y lee sus datos en «Mi unidad\TEST-GO» y Google se encarga de subirlos y
// bajarlos. No hace falta cliente OAuth, archivo JSON ni código: basta con iniciar sesión en
// Drive para escritorio con la cuenta del creador en cada PC.
//
//   TEST-GO/Simulacros/<id>/simulacro.json + archivos   (gana la versión con «updated» más reciente)
//   TEST-GO/Usuarios/<correo>/<id>.json                 (avance: se combinan los intentos de todas las PC)
//   TEST-GO/Usuarios/perfiles.json                      (alumnos: gana la versión más reciente)
import {existsSync} from 'node:fs';
import {copyFile,mkdir,readdir,rename,rm,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {profiles,validId,userFile,recordFiles,readJson,atomicJson,version,saveProfiles,profilesStamp,PROFILES_STAMP} from './repository.mjs';
import {mergeProgress} from './drive.mjs';

const ROOT='TEST-GO';
const NAMES=['Mi unidad','My Drive'];

// Busca la carpeta raíz de Drive para escritorio. TESTGO_SYNC_DIR la fija a mano.
export function findDriveFolder(env=process.env,{exists=existsSync,platform=process.platform}={}){
  if(env.TESTGO_SYNC_DIR) return exists(env.TESTGO_SYNC_DIR)?env.TESTGO_SYNC_DIR:'';
  if(env.TESTGO_SYNC==='off') return '';
  const candidates=[];
  if(platform==='win32') for(const letter of 'GDEFHIJKLMNOPQRSTUVWXYZ') for(const name of NAMES) candidates.push(letter+':\\'+name);
  const home=env.USERPROFILE||env.HOME||'';
  if(home) for(const name of NAMES) candidates.push(join(home,'Google Drive',name),join(home,name));
  for(const path of candidates) if(exists(path)) return path;
  return '';
}

async function place(source,target){
  const temporary=target+'.sg-'+randomBytes(6).toString('hex');
  try{await copyFile(source,temporary);await rename(temporary,target);}
  finally{await rm(temporary,{force:true});}
}
const sizeOf=async path=>{try{return (await stat(path)).size;}catch{return -1;}};
const list=async path=>{try{return await readdir(path);}catch{return [];}};

export function createFolderSync({repo,env=process.env,locate=()=>findDriveFolder(env),interval=2*60*1000,onSynced}={}){
  let notify=onSynced,work=null,timer,soon,first,last='',error='',path='',counts=null;

  async function syncExams(base){
    const folder=join(base,'Simulacros');
    await mkdir(folder,{recursive:true});
    const local=new Map((await repo.allExams()).map(row=>[row.id,row]));
    const ids=new Set([...local.keys(),...(await list(folder)).filter(validId)]);
    let pulled=0,pushed=0;
    for(const id of ids){
      const dir=join(folder,id),remoteFile=join(dir,'simulacro.json');
      await repo.exclusive(id,async()=>{
        const mine=await readJson(repo.examFile(id),null);
        let theirs=null;
        try{theirs=await readJson(remoteFile,null);}catch{return;}  // archivo a medio sincronizar: se reintenta luego
        if(theirs&&theirs.id===id&&(!mine||(theirs.updated||'')>(mine.updated||''))){
          if(!theirs.deleted&&(!Array.isArray(theirs.assets)||!Array.isArray(theirs.exam?.preguntas))) return;
          await mkdir(repo.examDir(id),{recursive:true});
          for(const key of theirs.deleted?[]:theirs.assets){
            if(!Object.hasOwn(recordFiles,key)) return;
            const source=join(dir,recordFiles[key]);
            if(await sizeOf(source)<0) return;             // Drive aún no bajó el archivo: se reintenta
            await place(source,join(repo.examDir(id),recordFiles[key]));
          }
          await place(remoteFile,repo.examFile(id));
          pulled++;
        }else if(mine&&(!theirs||(mine.updated||'')>(theirs.updated||''))){
          await mkdir(dir,{recursive:true});
          for(const key of mine.deleted?[]:mine.assets||[]){
            const source=join(repo.examDir(id),recordFiles[key]);
            if(await sizeOf(source)>=0) await place(source,join(dir,recordFiles[key]));
          }
          await place(repo.examFile(id),remoteFile);       // el JSON va al final: marca el simulacro como completo
          pushed++;
        }
      });
    }
    return {pulled,pushed};
  }

  async function syncProgress(base){
    for(const profile of profiles){
      const folder=join(base,'Usuarios',userFile(profile));
      await mkdir(folder,{recursive:true});
      const ids=new Set([...await repo.progressList(profile),...(await list(folder)).map(name=>name.match(/^(.+)\.json$/)?.[1]).filter(validId)]);
      for(const id of ids){
        await repo.exclusive(profile.id+id,async()=>{
          const local=await repo.getProgress(profile,id),file=join(folder,id+'.json');
          let remote=null;
          try{remote=await readJson(file,null);}catch{return;}
          const combined=remote&&Array.isArray(remote.attempts)?mergeProgress(local,remote):local;
          if(combined.updated!==local.updated) await atomicJson(repo.progressFile(profile,id),combined);
          if(combined.updated&&combined.updated!==remote?.updated) await atomicJson(file,combined);
        });
      }
    }
  }

  async function syncProfiles(base){
    const file=join(base,'Usuarios','perfiles.json');
    let remote=null;
    try{remote=await readJson(file,null);}catch{return;}
    const local=await profilesStamp(repo.root),cloud=remote?.updated||'';
    if(remote&&cloud>local){
      if(Array.isArray(remote.list)&&remote.list[0]?.admin){
        try{await saveProfiles(repo.root,remote.list.map(({id,login,name,admin})=>({id:String(id),login:String(login),name:String(name),admin:Boolean(admin)})),cloud);}catch{}
      }
      return;
    }
    if(remote&&cloud===local) return;
    const stamp=local||version();
    if(!local) await atomicJson(join(repo.root,PROFILES_STAMP),{updated:stamp});
    await mkdir(join(base,'Usuarios'),{recursive:true});
    await atomicJson(file,{updated:stamp,list:profiles.map(({id,login,name,admin})=>({id,login,name,admin}))});
  }

  async function run(){
    path=locate();
    if(!path){counts=null;return null;}
    const base=join(path,ROOT);
    await mkdir(base,{recursive:true});
    await syncProfiles(base);
    counts=await syncExams(base);
    await syncProgress(base);
    last=version();
    if(counts.pulled) notify?.();
    return counts;
  }
  function sync(){
    if(work) return work;
    work=run().then(result=>{error='';return result;})
      .catch(reason=>{error='No se pudo sincronizar con la carpeta de Google Drive: '+reason.message;throw reason;})
      .finally(()=>{work=null;});
    return work;
  }
  const quiet=()=>void sync().catch(()=>{});
  function schedule(){clearTimeout(soon);soon=setTimeout(quiet,3000);soon.unref?.();}
  function start(){
    first=setTimeout(quiet,3000);first.unref?.();
    if(interval>0){timer=setInterval(quiet,interval);timer.unref?.();}
  }
  function stop(){clearTimeout(first);clearTimeout(soon);clearInterval(timer);}
  function status(){
    if(!path) path=locate();
    return {active:Boolean(path),path:path?join(path,ROOT):'',last,error,working:Boolean(work)};
  }
  return {sync,schedule,start,stop,status,onPulled:callback=>{notify=callback;},active:()=>Boolean(path||(path=locate()))};
}
