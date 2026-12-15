import {randomBytes,timingSafeEqual,createHash,scryptSync} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {profiles} from './repository.mjs';
import {JobError} from './schema.mjs';

const hash=value=>createHash('sha256').update(value).digest();
const lifetime=24*60*60*1000;
const cookie='saa_session';

// Cada usuario entra con su correo y la contraseña inicial común (1234 por omisión) hasta que la cambia.
// Las contraseñas cambiadas se guardan solo como huella (scrypt con sal) en <datos>/claves.json, nunca en Drive ni en GitHub.
const derive=(value,salt)=>scryptSync(value,Buffer.from(salt,'hex'),32);
export function createAccounts(password='1234',{file=null}={}){
  const sessions=new Map(),failures=new Map();
  const verifier=hash(password);
  let own={};
  if(file){try{own=JSON.parse(readFileSync(file,'utf8'))||{};}catch{own={};}}
  const matches=(account,provided)=>{
    if(typeof provided!=='string'||provided.length>100) return false;
    const saved=own[account.id];
    if(saved?.salt&&saved?.hash) return timingSafeEqual(derive(provided,saved.salt),Buffer.from(saved.hash,'hex'));
    return timingSafeEqual(hash(provided),verifier);
  };
  function changePassword(account,{current,next}){
    if(!file) throw new JobError('Esta instalación no permite cambiar la contraseña.',400);
    if(account.login==='invitado') throw new JobError('El invitado no puede cambiar la contraseña.',403);
    if(!matches(account,current)) throw new JobError('La contraseña actual no es correcta.',401);
    if(typeof next!=='string'||next.length<4||next.length>100) throw new JobError('La nueva contraseña debe tener entre 4 y 100 caracteres.');
    const salt=randomBytes(16).toString('hex');
    own={...own,[account.id]:{salt,hash:derive(next,salt).toString('hex'),changed:new Date().toISOString()}};
    mkdirSync(dirname(file),{recursive:true});
    writeFileSync(file+'.tmp',JSON.stringify(own,null,2),{mode:0o600});
    renameSync(file+'.tmp',file);
    return true;
  }
  const key=req=>/(?:^|;\s*)saa_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
  function verify(req,res,{login,password:provided},secure){
    const peer=req.socket.remoteAddress;
    const prior=failures.get(peer)||{count:0,until:0};
    if(prior.count>=12&&prior.until>Date.now()) throw new JobError('Demasiados intentos. Espera un minuto.',429);
    const account=typeof login==='string'&&profiles.find(profile=>profile.login===login.trim().toLowerCase());
    const authorized=Boolean(account)&&matches(account,provided);
    if(!account||!authorized){
      const count=prior.until>Date.now()?prior.count+1:1;
      failures.set(peer,{count,until:Date.now()+60000});
      throw new JobError('Revisa tu correo y contraseña.',401);
    }
    failures.delete(peer);
    sessions.delete(key(req));
    const token=randomBytes(32).toString('hex');
    sessions.set(token,{account,expires:Date.now()+lifetime});
    res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400'+(secure?'; Secure':''));
    return account;
  }
  function active(req){
    const token=key(req),session=sessions.get(token);
    if(session&&session.expires>Date.now()) return session.account;
    sessions.delete(token);
    return null;
  }
  function logout(req,res,secure){
    sessions.delete(key(req));
    res.setHeader('Set-Cookie',cookie+'=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'+(secure?'; Secure':''));
  }
  return {verify,active,logout,changePassword};
}
