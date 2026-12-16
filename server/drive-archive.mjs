// Videoteca comprimida: un ZIP (por ejemplo, el que baja de OneDrive) con muchos simulacros dentro.
// Se descomprime, se agrupa por la fecha de cada archivo (o de su carpeta), se ordena del más antiguo al más
// reciente y cada simulacro recibe su número y su nombre: «1) Resolucion Simulacro Penal (29-5-25)».
import {execFile} from 'node:child_process';
import {readdir} from 'node:fs/promises';
import {basename,extname,join} from 'node:path';
import {promisify} from 'node:util';
import {dateKey} from './inbox.mjs';
import {extractZip} from './zip.mjs';

const run=promisify(execFile);
const KINDS={'.mp4':'video','.mp3':'audio','.pdf':'pdf','.md':'transcript'};
const PREG=/preg|cuestionario|sin\s*marcar|en blanco|examen/i;
const PPT=/ppt|diapositiva|presentaci|slides|power\s*point/i;

// Lo que sirve para un simulacro (MP4, MP3, PDF y Markdown); lo demás del ZIP no se saca.
export const wanted=name=>Boolean(KINDS[extname(name).toLowerCase()]);

// En Windows (y si faltan unzip y Python) se usa el descompresor propio en Node, que solo saca
// lo que sirve para un simulacro (MP4, MP3, PDF y Markdown) para no gastar disco.
export async function extractArchive(file,dir,{runner=run,platform=process.platform,signal}={}){
  const own=()=>extractZip(file,dir,{keep:wanted,signal});
  if(platform==='win32'){await own();return dir;}
  try{await runner('unzip',['-qq','-o',file,'-d',dir],{maxBuffer:8*1024*1024});}
  catch(error){
    if(error.code!=='ENOENT'&&error.code!==1) throw error;
    // unzip no está o avisó de algo menor: Python sabe abrir ZIP grandes (ZIP64).
    try{await runner('python3',['-m','zipfile','-e',file,dir],{maxBuffer:8*1024*1024});}
    catch(inner){if(inner.code!=='ENOENT') throw inner;await own();}
  }
  return dir;
}

async function walk(dir,folders=[]){
  const found=[];
  for(const entry of await readdir(dir,{withFileTypes:true})){
    if(entry.name.startsWith('.')||entry.name.startsWith('__MACOSX')) continue;
    const path=join(dir,entry.name);
    if(entry.isDirectory()) found.push(...await walk(path,[...folders,entry.name]));
    else if(KINDS[extname(entry.name).toLowerCase()]) found.push({path,name:entry.name,folder:folders.at(-1)||'',folders});
  }
  return found;
}

// Materia de un simulacro por las carpetas del ZIP (de la más interna a la de afuera) y, si no, por el nombre
// del archivo: «02 SIMULACRO CIVIL/…» → Civil. En una carpeta que nombra dos, manda la subcarpeta.
const SUBJECTS=[[/constitucional/i,'Constitucional'],[/\bcivil\b|ciivil/i,'Civil'],[/\bpenal\b|ppenal/i,'Penal'],
  [/temas\s*generales|argumentaci|razonamiento|administrativ|\badm\b|procedimientos?\s+adm/i,'Temas Generales']];
const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'');
export function subjectOf(file){
  for(const name of [...(file?.folders||[])].reverse().concat(file?.name)){
    const found=SUBJECTS.find(([pattern])=>pattern.test(fold(name)));
    if(found) return found[1];
  }
  return null;
}

// Paquetes de la videoteca: {date,files:[...],media,extraAudio,questionnaire,presentation,documents,transcript}.
export async function packagesIn(dir){
  const groups=new Map(),loose=[];
  for(const file of await walk(dir)){
    const date=dateKey(file.name)||dateKey(file.folder);
    if(!date){loose.push(file.name);continue;}
    if(!groups.has(date)) groups.set(date,[]);
    groups.get(date).push(file);
  }
  const packages=[],skipped=[];
  for(const [date,files] of [...groups].sort(([a],[b])=>a.localeCompare(b))){
    const of=kind=>files.filter(file=>KINDS[extname(file.name).toLowerCase()]===kind);
    const videos=of('video'),audios=of('audio'),pdfs=of('pdf'),transcripts=of('transcript');
    const pack={date,files};
    if(videos.length===1){pack.media=videos[0].path;if(audios.length===1) pack.extraAudio=audios[0].path;}
    const main=videos.length===1?videos[0]:!videos.length&&audios.length===1?audios[0]:null;
    if(main) pack.subject=subjectOf(main);
    else if(!videos.length&&audios.length===1) pack.media=audios[0].path;
    if(pdfs.length===1) pack.questionnaire=pdfs[0].path;
    else if(pdfs.length===2){
      const preg=pdfs.filter(file=>PREG.test(file.name)&&!PPT.test(file.name));
      const ppt=pdfs.filter(file=>PPT.test(file.name)&&!PREG.test(file.name));
      if(preg.length===1){pack.questionnaire=preg[0].path;pack.presentation=pdfs.find(file=>file!==preg[0]).path;}
      else if(ppt.length===1){pack.presentation=ppt[0].path;pack.questionnaire=pdfs.find(file=>file!==ppt[0]).path;}
      else pack.documents=pdfs.map(file=>file.path);
    }
    if(transcripts.length===1) pack.transcript=transcripts[0].path;
    if(!pack.media||!(pack.questionnaire||pack.documents)||videos.length>1||audios.length>1||pdfs.length>2){
      skipped.push({date,files:files.map(file=>file.name)});
      continue;
    }
    packages.push(pack);
  }
  return {packages,skipped,loose};
}

// «29-5-25» a partir de «2025-05-29».
export function shortDate(date){
  const [year,month,day]=String(date||'').split('-');
  return year&&month&&day?Number(day)+'-'+Number(month)+'-'+year.slice(-2):'';
}
export function simulacroName(number,date,label='Resolucion Simulacro Penal'){
  return number+') '+label+(date?' ('+shortDate(date)+')':'');
}
// «Resolucion Simulacro Penal» con la materia de cada simulacro: «Resolucion Simulacro Civil».
export function subjectLabel(label,subject){
  if(!label||!subject) return label;
  return /simulacro\s+\S+$/i.test(label)?label.replace(/(simulacro\s+)\S+$/i,'$1'+subject):label+' '+subject;
}
// Nombres que tendría cada archivo dentro de su carpeta ordenada (todos iguales; los PDF con PREG y PPT).
export function orderedNames(name,paths){
  const out={};
  for(const [role,path] of Object.entries(paths)){
    if(!path) continue;
    const ext=extname(path).toLowerCase();
    out[basename(path)]=role==='questionnaire'?name+' PREG'+ext:role==='presentation'?name+' PPT'+ext:name+ext;
  }
  return out;
}
