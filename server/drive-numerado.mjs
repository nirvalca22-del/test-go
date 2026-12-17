// Simulacros sueltos en la carpeta de Drive, ya numerados por el creador:
// «5) SIMULACRO CIIVIL (23-01-25).mp4», «5) SIMULACRO CIIVIL PREGUNTAS (23-01-25).pdf», «9) … PPT 2 (25.1.25).pdf».
// Cada número es un simulacro: su video (o audio), el PDF de preguntas y, si hay, uno o más PDF de diapositivas.
// Se agrupa por el número y no por la fecha, porque dos simulacros pueden tener la misma fecha.
import {extname} from 'node:path';

const MEDIA=new Set(['.mp4','.m4a','.mp3','.mov','.mkv','.webm','.wav','.aac','.ogg']);
const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toUpperCase().replace(/\s+/g,' ').trim();

export function numberOf(name){
  const match=String(name||'').match(/^\s*(\d{1,3})\s*[).\-–]/);
  return match?Number(match[1]):null;
}

// «28. 01.25», «25.1.25», «25-01-25», «PREGUNTAS 11.02.25» → {iso:'2025-01-28', label:'28-01-25'}.
export function dateOf(name){
  const text=String(name||'').replace(/^\s*\d{1,3}\s*[).\-–]/,'');
  const match=text.match(/(\d{1,2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{2}|\d{4})(?!\d)/);
  if(!match) return null;
  const day=Number(match[1]),month=Number(match[2]);
  const year=match[3].length===2?2000+Number(match[3]):Number(match[3]);
  if(!(day>=1&&day<=31&&month>=1&&month<=12)) return null;
  const two=value=>String(value).padStart(2,'0');
  return {iso:year+'-'+two(month)+'-'+two(day),label:two(day)+'-'+two(month)+'-'+String(year).slice(-2)};
}

const SUBJECTS=[
  [/ESPECIALIDAD PENAL/,'Especialidad Penal'],
  [/PROCESAL PENAL/,'Procesal Penal'],
  [/TEMAS? GENERALES?/,'Temas Generales'],
  [/CONSTITUCIONAL/,'Constitucional'],
  [/CI+VIL/,'Civil'],
  [/PENAL/,'Penal'],
  [/LABORAL/,'Laboral'],
  [/ADMINISTRATIVO/,'Administrativo'],
  [/FAMILIA/,'Familia'],
];

// Materia escrita en el nombre, entre «SIMULACRO» y la fecha o el tipo de archivo.
export function subjectOf(name){
  const text=fold(String(name||'').replace(/^\s*\d{1,3}\s*[).\-–]/,'').replace(/\.[a-z0-9]{2,4}$/i,''));
  for(const [pattern,label] of SUBJECTS) if(pattern.test(text)) return label;
  const rest=text.replace(/\(.*$/,'').replace(/\b(?:RESOLUCION|SIMULACRO|PREGUNTAS?|PPT\s*\d*|DIAPOSITIVAS?)\b/g,' ').replace(/\s+/g,' ').trim();
  return rest?rest.toLowerCase().replace(/(^|\s)\p{L}/gu,letter=>letter.toUpperCase()):'';
}

export function roleOf(name){
  const extension=extname(String(name||'')).toLowerCase();
  if(MEDIA.has(extension)) return extension==='.mp3'||extension==='.m4a'||extension==='.wav'||extension==='.aac'||extension==='.ogg'?'audio':'video';
  if(extension!=='.pdf') return null;
  const text=fold(name);
  if(/\bPREG/.test(text)||/\bCUESTIONARIO\b/.test(text)) return 'questionnaire';
  if(/\bPPT\b|\bPPT\s*\d|DIAPOSITIVA|PRESENTACION/.test(text)) return 'presentation';
  return 'document';
}

export const packageTitle=pack=>pack.number+') Simulacro'+(pack.subject?' '+pack.subject:'')+(pack.date?' ('+pack.date.label+')':'');

// Paquetes completos (con grabación y preguntas), del número menor al mayor. Lo que no se puede
// armar sale en `incomplete` con el motivo, para avisar en el resumen sin detener a los demás.
export function numberedPackages(files){
  const byNumber=new Map(),loose=[];
  for(const file of files){
    const number=numberOf(file.name),role=roleOf(file.name);
    if(!role) continue;
    if(number===null){loose.push(file.name);continue;}
    const list=byNumber.get(number)||[];
    list.push({...file,role});
    byNumber.set(number,list);
  }
  const packages=[],incomplete=[];
  for(const [number,list] of [...byNumber].sort((a,b)=>a[0]-b[0])){
    const videos=list.filter(file=>file.role==='video'),audios=list.filter(file=>file.role==='audio');
    const media=videos[0]||audios[0];
    const extraAudio=videos.length?audios[0]:audios[1];
    let questionnaire=list.find(file=>file.role==='questionnaire');
    const documents=list.filter(file=>file.role==='document');
    if(!questionnaire&&documents.length===1&&!list.some(file=>file.role==='presentation')) questionnaire=documents[0];
    const presentations=list.filter(file=>file.role==='presentation'||file.role==='document'&&file!==questionnaire)
      .sort((a,b)=>a.name.localeCompare(b.name,'es',{numeric:true}));
    const named=media||questionnaire||list[0];
    const pack={number,subject:subjectOf(named.name),date:dateOf(named.name)||list.map(file=>dateOf(file.name)).find(Boolean)||null,
      media,extraAudio:extraAudio||null,questionnaire:questionnaire||null,presentations,files:list};
    pack.title=packageTitle(pack);
    if(!media) incomplete.push({number,title:pack.title,reason:'falta el video o audio de la clase'});
    else if(!questionnaire) incomplete.push({number,title:pack.title,reason:'falta el PDF de preguntas'});
    else packages.push(pack);
  }
  return {packages,incomplete,loose};
}
