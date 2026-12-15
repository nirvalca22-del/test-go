import {createHash} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root=new URL('./vendor/verified/',import.meta.url);
// El catálogo verificado es privado (no va al repositorio). Sin él, la app arranca igual.
const catalogue=new URL('catalogue.json',root);
const verified=existsSync(catalogue)?JSON.parse(readFileSync(catalogue,'utf8')):[];
const normalize=text=>String(text||'').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function fingerprint(question){
  return createHash('sha256').update(JSON.stringify([
    normalize(question.enunciado),
    ...question.alternativas.map(option=>[option.letra.toUpperCase(),normalize(option.texto)])
  ])).digest('hex');
}

export function restoreVerified(row){
  const questions=row?.exam?.preguntas;
  if(!questions?.length) return row;
  const fingerprints=questions.map(question=>fingerprint(question));
  const bank=verified.find(item=>item.questions.length===questions.length&&
    item.questions.filter((question,index)=>question.hash===fingerprints[index]).length>=Math.ceil(questions.length*.8));
  if(!bank) return row;
  const sources={...row.sources};
  const enriched=questions.map((question,index)=>{
    const reference=bank.questions[index];
    if(reference.hash!==fingerprints[index]||!reference.key||
      question.respuesta_correcta&&question.respuesta_correcta!==reference.key) return question;
    const source={...sources[question.id]};
    if(reference.clip&&!Number.isFinite(question.audio_inicio_segundos)&&!source.noClip){
      source.clip={...reference.clip,url:'/api/exams/'+row.id+'/extracto/'+question.id};
    }
    if(reference.transcript&&!source.transcript){
      source.transcript=reference.transcript;
      source.origin='recording';
      source.kind=reference.kind||'explanation';
    }
    if(reference.explanation&&!question.explicacion_detallada) source.archive=true;
    sources[question.id]=source;
    return {...question,respuesta_correcta:question.respuesta_correcta||reference.key,
      explicacion_detallada:question.explicacion_detallada||reference.explanation||''};
  });
  const ranking=bank.ranking?.entries?.length>((row.ranking?.entries?.length)||0)?bank.ranking:row.ranking;
  return {...row,exam:{...row.exam,preguntas:enriched},sources,ranking:ranking||null,
    ...(bank.ranking&&ranking===bank.ranking&&bank.ranking.clip?{ranking:{...ranking,
      clip:{...bank.ranking.clip,url:'/api/exams/'+row.id+'/extracto/ranking'}}}:{})};
}

export function verifiedFile(row,key){
  const name=key==='ranking'?row.ranking?.clip?.file:row.sources?.[key]?.clip?.file;
  if(typeof name!=='string'||!/^diario-[a-f\d]+\/(?:p\d+|ranking)\.m4a$/.test(name)) return null;
  return fileURLToPath(new URL(name,root));
}
