// Perfiles iniciales de la instalación de escritorio.
// El instalador puede traer un archivo semilla privado (perfiles.seed.json, nunca en GitHub).
// Se copia a <datos>/perfiles.json si falta, o si el que hay solo tiene los correos de ejemplo
// (por ejemplo, porque se instaló antes una versión sin semilla).
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {dirname,join} from 'node:path';

const placeholder=login=>login==='invitado'||/@example\.(com|test)$|^correo-.*@gmail\.com$|@demo\.local$/i.test(login);
const onlyExamples=list=>Array.isArray(list)&&list.every(profile=>placeholder(String(profile?.login||'')));

export async function applySeed(profilesFile,seedFile){
  let seed;
  try{seed=JSON.parse(await readFile(seedFile,'utf8'));}catch{return 'sin-semilla';}
  if(!Array.isArray(seed)||!seed.length||!seed[0]?.admin) return 'sin-semilla';
  let current=null;
  try{current=JSON.parse(await readFile(profilesFile,'utf8'));}
  catch(error){if(error.code!=='ENOENT') return 'se-conserva';}
  if(current&&!onlyExamples(current)) return 'se-conserva';
  await mkdir(dirname(profilesFile),{recursive:true});
  await writeFile(profilesFile+'.tmp',JSON.stringify(seed,null,2));
  await rename(profilesFile+'.tmp',profilesFile);
  // Marca la lista como la más reciente para que la sincronización con Drive no la cambie por una antigua.
  await writeFile(join(dirname(profilesFile),'perfiles-version.json'),JSON.stringify({updated:new Date().toISOString()}));
  return current?'reemplazado':'copiado';
}
