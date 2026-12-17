#!/usr/bin/env node
// Vuelve a procesar en la nube los simulacros ya importados que tienen tramos de audio sin texto o claves vacías,
// igual que «Volver a analizar» en la app: transcribe solo los huecos, vuelve a buscar claves y sustento en la
// clase y, si hay GROQ_ANALYSIS_KEY o ANTHROPIC_API_KEY, sugiere las claves que sigan faltando. Nunca cambia una
// clave que ya tenía el simulacro (repository.repair solo completa lo vacío). DATA_DIR: carpeta de la biblioteca.
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRepository,recordFiles} from '../server/repository.mjs';
import {createProviders} from '../server/providers.mjs';
import {processClass} from '../server/pipeline.mjs';
import {fromMarkdown,gapsIn} from '../server/transcript.mjs';
import {readFile} from 'node:fs/promises';

const env=process.env;
const root=resolve(env.DATA_DIR||'biblioteca');
const repository=createRepository(root);
const providers=createProviders(env);
const started=Date.now(),minutes=Math.max(10,Math.min(300,Number(env.TESTGO_MINUTOS_POR_PASADA)||200));
const rows=(await repository.allExams()).filter(row=>!row.deleted&&row.assets.includes('audio'))
  .sort((a,b)=>String(a.exam.titulo_simulacro).localeCompare(String(b.exam.titulo_simulacro),'es',{numeric:true}));
const lines=['## Volver a procesar la biblioteca',''];
for(const row of rows){
  const folder=repository.examDir(row.id),title=row.exam.titulo_simulacro;
  const empty=row.exam.preguntas.filter(q=>!q.respuesta_correcta).length;
  const text=row.assets.includes('markdown')?await readFile(join(folder,recordFiles.markdown),'utf8').catch(()=>''):'';
  const gaps=gapsIn(fromMarkdown(text,row.duration||Infinity),0,row.duration||0);
  if(!empty&&!gaps.length){console.log('Completo: «'+title+'».');continue;}
  if(Date.now()-started>minutes*60000){lines.push('- ⏭️ '+title+': queda para la próxima pasada.');continue;}
  console.log('Volviendo a procesar «'+title+'» · '+empty+' claves vacías · huecos de audio: '+gaps.map(g=>Math.round(g.start)+'–'+Math.round(g.end)+' s').join(', '));
  const slide=row.assets.find(key=>['pdfSlides','pptSlides','pptxSlides'].includes(key));
  const dir=await mkdtemp(join(tmpdir(),'reproceso-'));
  try{
    const result=await processClass({dir,source:join(folder,recordFiles.audio),presentation:slide?join(folder,recordFiles[slide]):null,
      title,providers,report:(stage,percent,detail)=>detail&&console.log('  '+detail),maxDuration:480*60,
      existing:{...row.exam,sources:row.sources||{}},storedMarkdown:row.assets.includes('markdown')?join(folder,recordFiles.markdown):null,
      transcriptFile:row.assets.includes('inputTranscript')?join(folder,recordFiles.inputTranscript):null});
    const saved=await repository.repair(row.id,result);
    const left=saved.exam.preguntas.filter(q=>!q.respuesta_correcta).map(q=>q.id);
    const message=title+': claves vacías '+empty+' → '+left.length+(left.length?' (preguntas '+left.join(', ')+')':'');
    console.log('Listo: '+message+'.');
    lines.push('- ✅ '+message);
  }catch(error){
    console.error('No se pudo volver a procesar «'+title+'»: '+error.message);
    lines.push('- ⚠️ '+title+': '+error.message);
  }finally{await rm(dir,{recursive:true,force:true});}
}
if(env.GITHUB_STEP_SUMMARY){
  const {appendFile}=await import('node:fs/promises');
  await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');
}
