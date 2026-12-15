// Revisión de evidencia por el creador y metadatos de examen.
// Cada corrección manual guarda su procedencia (quién, cuándo, qué campos) y se conserva
// cuando el simulacro se vuelve a procesar.
import {JobError} from './schema.mjs';

const LETTERS=['A','B','C','D','E','F','G','H','I','J'];
export const KEY_SOURCES=Object.freeze({
  repaso:'Repaso de claves de la docente',explicacion:'Explicación de la docente',pdf:'PDF marcado',
  solucionario:'Solucionario',diapositiva:'Diapositiva',creador:'Criterio del creador',
  analisis:'Análisis jurídico (sugerida, no dicha en clase)'
});
export const TOPICS=Object.freeze(['Derecho Penal','Derecho Procesal Penal','Derecho Constitucional','Derecho Civil',
  'Derecho Procesal Civil','Derecho Administrativo','Derecho Laboral','Derecho Comercial','Derecho de Familia',
  'Derechos Humanos','Ética y Deontología','Razonamiento','Cultura general','Gestión pública','Varios']);

const fold=text=>String(text||'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();

function validDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y,m,d]=value.split('-').map(Number);
  const date=new Date(Date.UTC(y,m-1,d));
  return y>=2000&&y<=2100&&date.getUTCMonth()===m-1&&date.getUTCDate()===d;
}

export function inferMeta(title=''){
  const text=String(title).replace(/_+/g,' ');
  let fecha='';
  // También «(20.02.24)» o «20-02-24»: año de dos cifras → 20AA.
  const dmy=text.match(/\b(\d{1,2})\s*[\/.\-_]\s*(\d{1,2})\s*[\/.\-_]\s*(\d{4}|\d{2})\b/);
  if(dmy&&dmy[3].length===2) dmy[3]='20'+dmy[3];
  const ymd=text.match(/\b(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})\b/);
  if(ymd) fecha=ymd[1]+'-'+ymd[2].padStart(2,'0')+'-'+ymd[3].padStart(2,'0');
  else if(dmy) fecha=dmy[3]+'-'+dmy[2].padStart(2,'0')+'-'+dmy[1].padStart(2,'0');
  if(!validDate(fecha)) fecha='';
  const folded=fold(text);
  const tema=[...TOPICS].sort((a,b)=>b.length-a.length).find(topic=>folded.includes(fold(topic)))||
    (/\bprocesal penal\b/.test(folded)?'Derecho Procesal Penal':/\bpenal\b/.test(folded)?'Derecho Penal':
      /\bconstitucional\b/.test(folded)?'Derecho Constitucional':/\bcivil\b/.test(folded)?'Derecho Civil':'');
  return {fecha,tema};
}

export function normalizeMeta(meta={},strict=false){
  const fecha=typeof meta.fecha==='string'?meta.fecha.trim():'';
  const tema=typeof meta.tema==='string'?meta.tema.replace(/\s+/g,' ').trim():'';
  if(strict&&fecha&&!validDate(fecha)) throw new JobError('La fecha del examen debe tener el formato AAAA-MM-DD.');
  if(strict&&tema.length>80) throw new JobError('El tema admite hasta 80 caracteres.');
  return {fecha:validDate(fecha)?fecha:'',tema:tema.slice(0,80)};
}

const hasClip=(question,source)=>Number.isFinite(question.audio_inicio_segundos)&&Number.isFinite(question.audio_fin_segundos)||Boolean(source?.clip);

// Estado de evidencia por pregunta: clave, texto y audio se evalúan por separado.
export function evidenceStatus(row,question){
  const source=row.sources?.[question.id]||{};
  const verified=source.verified||{},cross=source.crosscheck||{};
  const state=(present,checked)=>checked?'verificado':present?'automatico':'pendiente';
  // Lo confirmado por la verificación cruzada cuenta como verificado, salvo que haya conflicto de clave.
  return {
    key:state(Boolean(question.respuesta_correcta),verified.key||cross.key&&!source.conflict),
    text:state(Boolean(source.transcript),verified.text||cross.text),
    audio:state(hasClip(question,source),verified.audio||cross.audio),
    keySource:source.keySource||'',manual:source.manual||null,
    auto:{key:Boolean(!verified.key&&cross.key&&!source.conflict),text:Boolean(!verified.text&&cross.text),audio:Boolean(!verified.audio&&cross.audio)},
    conflict:source.conflict||null
  };
}

export function reviewSummary(row){
  const questions=row.exam?.preguntas||[];
  const out={total:questions.length,key:[],text:[],audio:[],conflicts:[],verified:0};
  for(const question of questions){
    const status=evidenceStatus(row,question);
    if(status.key==='pendiente') out.key.push(question.id);
    if(status.text==='pendiente') out.text.push(question.id);
    if(status.audio==='pendiente') out.audio.push(question.id);
    if(status.conflict) out.conflicts.push(question.id);
    if(status.key==='verificado'&&status.text==='verificado'&&status.audio==='verificado') out.verified++;
  }
  out.ranking=row.ranking?.entries?.length||0;
  return out;
}

const text=(value,max,label)=>{
  if(typeof value!=='string') throw new JobError('El campo '+label+' no es válido.');
  const clean=value.replace(/\r\n/g,'\n').trim();
  if(clean.length>max) throw new JobError('El campo '+label+' admite hasta '+max+' caracteres.');
  return clean;
};

export function applyQuestionReview(row,questionId,changes,{by,at}){
  const id=Number(questionId);
  const index=row.exam.preguntas.findIndex(question=>question.id===id);
  if(index<0) throw new JobError('No se encontró la pregunta '+questionId+'.',404);
  if(!changes||typeof changes!=='object'||Array.isArray(changes)) throw new JobError('La corrección no es válida.');
  const question={...row.exam.preguntas[index]};
  const source={...(row.sources?.[id]||{})};
  const fields=[];
  if('enunciado' in changes){
    const value=text(changes.enunciado,4000,'enunciado');
    if(!value) throw new JobError('El enunciado no puede quedar vacío.');
    if(value!==question.enunciado){question.enunciado=value;fields.push('enunciado');}
  }
  if('alternativas' in changes){
    const list=changes.alternativas;
    if(!Array.isArray(list)||list.length!==question.alternativas.length) throw new JobError('Conserva la misma cantidad de alternativas.');
    const next=list.map((option,i)=>{
      const letra=question.alternativas[i].letra;
      if(option?.letra!==letra) throw new JobError('Conserva el orden y las letras de las alternativas.');
      const texto=text(option.texto,1500,'alternativa '+letra);
      if(!texto) throw new JobError('La alternativa '+letra+' no puede quedar vacía.');
      return {letra,texto};
    });
    if(JSON.stringify(next)!==JSON.stringify(question.alternativas)){question.alternativas=next;fields.push('alternativas');}
  }
  if('respuesta_correcta' in changes){
    const key=String(changes.respuesta_correcta||'').toUpperCase();
    if(key&&!question.alternativas.some(option=>option.letra===key)) throw new JobError('La clave debe ser una de las alternativas.');
    if(key!==question.respuesta_correcta){question.respuesta_correcta=key;fields.push('respuesta_correcta');}
  }
  if('keySource' in changes){
    const value=String(changes.keySource||'');
    if(value&&!Object.hasOwn(KEY_SOURCES,value)) throw new JobError('Indica una fuente de clave válida.');
    if(value!==(source.keySource||'')){source.keySource=value;fields.push('keySource');}
  }
  if('explicacion_detallada' in changes){
    const value=text(changes.explicacion_detallada,6000,'explicación');
    if(value!==(question.explicacion_detallada||'')){question.explicacion_detallada=value;fields.push('explicacion_detallada');}
  }
  if('transcript' in changes){
    const value=text(changes.transcript,30000,'pasaje literal');
    if(value!==(source.transcript||'')){
      if(value){source.transcript=value;source.origin='review';source.kind='explanation';}
      else{delete source.transcript;delete source.origin;delete source.kind;}
      fields.push('transcript');
    }
  }
  if('audio' in changes){
    const audio=changes.audio;
    if(audio===null){
      question.audio_inicio_segundos=null;question.audio_fin_segundos=null;
      delete source.audioRange;source.noClip=true;delete source.clip;
      fields.push('audio');
    }else{
      if(!row.assets?.includes('audio')) throw new JobError('Adjunta la grabación original para fijar el recorte.',409);
      const start=Number(audio?.start),end=Number(audio?.end);
      const limit=Number.isFinite(row.duration)&&row.duration>0?row.duration:Infinity;
      if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start+.5||end>limit+.05||end-start>1800){
        throw new JobError('El recorte debe tener un inicio y un fin válidos dentro de la grabación.');
      }
      const s=Math.round(start*100)/100,e=Math.round(Math.min(end,limit)*100)/100;
      if(s!==question.audio_inicio_segundos||e!==question.audio_fin_segundos){
        question.audio_inicio_segundos=s;question.audio_fin_segundos=e;
        source.audioRange={start:s,end:e};delete source.clip;delete source.noClip;
        fields.push('audio');
      }
    }
  }
  if('verified' in changes){
    const flags=changes.verified;
    if(!flags||typeof flags!=='object') throw new JobError('El estado de verificación no es válido.');
    const next={...(source.verified||{})};
    for(const key of ['key','text','audio']) if(key in flags) next[key]=flags[key]===true;
    if(JSON.stringify(next)!==JSON.stringify(source.verified||{})){source.verified=next;fields.push('verified');}
  }
  if(!fields.length) return row;
  const before=row.exam.preguntas[index];
  const contentFields=fields.filter(field=>field!=='verified');
  if(contentFields.length) source.manual={fields:[...new Set([...(source.manual?.fields||[]),...contentFields])],by,at};
  const preguntas=row.exam.preguntas.with(index,question);
  const history=[...(row.history||[]),{at,by,question:id,fields,
    before:{respuesta_correcta:before.respuesta_correcta,audio:[before.audio_inicio_segundos,before.audio_fin_segundos]}}].slice(-500);
  return {...row,exam:{...row.exam,preguntas},sources:{...row.sources,[id]:source},history};
}

export function applyRankingReview(row,ranking,{by,at}){
  if(ranking===null) return {...row,ranking:null,history:[...(row.history||[]),{at,by,ranking:'cleared'}].slice(-500)};
  if(!ranking||!Array.isArray(ranking.entries)||ranking.entries.length>5) throw new JobError('El ranking admite hasta cinco puestos.');
  const count=row.exam.preguntas.length;
  const basis=ranking.basis==='nota'?'nota':'aciertos';
  const scaleMax=[20,100].includes(Number(ranking.scaleMax))?Number(ranking.scaleMax):null;
  const number=(value,max)=>value===''||value===null||value===undefined?null:
    Number.isFinite(Number(value))&&Number(value)>=0&&Number(value)<=max?Math.round(Number(value)*100)/100:NaN;
  const entries=ranking.entries.map(entry=>{
    const place=Number(entry.place);
    const name=text(String(entry.name??''),80,'nombre');
    const score=number(entry.score,count),points=number(entry.points,100);
    if(!Number.isInteger(place)||place<1||place>5) throw new JobError('Cada puesto debe estar entre 1 y 5.');
    if(Number.isNaN(score)) throw new JobError('Los aciertos deben estar entre 0 y '+count+'.');
    if(Number.isNaN(points)) throw new JobError('La nota debe estar entre 0 y 100.');
    return {place,name,score,points,at:Number.isFinite(entry.at)?entry.at:null};
  }).sort((a,b)=>a.place-b.place||b.score-a.score);
  const start=number(ranking.start,1e6),end=number(ranking.end,1e6);
  const clean={entries,basis,max:count,scaleMax,manual:{by,at},
    at:Number.isFinite(start)?start:entries.find(row=>Number.isFinite(row.at))?.at??null,
    end:Number.isFinite(end)&&Number.isFinite(start)&&end>start?end:null};
  if(clean.at!==null&&clean.end===null) clean.end=clean.at+60;
  if(row.ranking?.clip&&clean.at===null) clean.clip=row.ranking.clip;
  return {...row,ranking:clean,history:[...(row.history||[]),{at,by,ranking:'edited'}].slice(-500)};
}

const questionFields=['enunciado','alternativas','respuesta_correcta','explicacion_detallada'];
// Al reprocesar, mantiene los campos que el creador corrigió a mano.
export function preserveManual(old,{preguntas,sources}){
  const byId=new Map(old.exam.preguntas.map(question=>[question.id,question]));
  const nextSources={...sources};
  const kept=preguntas.map(question=>{
    const prior=old.sources?.[question.id];
    const manual=prior?.manual?.fields||[];
    if(!manual.length&&!prior?.verified) return question;
    const was=byId.get(question.id)||question;
    const restored={...question};
    for(const field of questionFields) if(manual.includes(field)) restored[field]=was[field];
    const source={...(nextSources[question.id]||{})};
    if(manual.includes('audio')){
      restored.audio_inicio_segundos=was.audio_inicio_segundos;restored.audio_fin_segundos=was.audio_fin_segundos;
      if(prior.audioRange) source.audioRange=prior.audioRange;else delete source.audioRange;
      if(prior.noClip) source.noClip=true;
    }
    if(manual.includes('transcript')){
      for(const key of ['transcript','origin','kind']) if(key in prior) source[key]=prior[key];else delete source[key];
    }
    if(manual.includes('keySource')) source.keySource=prior.keySource;
    source.manual=prior.manual;
    if(prior.verified) source.verified=prior.verified;
    nextSources[question.id]=source;
    return restored;
  });
  return {preguntas:kept,sources:nextSources};
}
