#!/usr/bin/env node
// Importación de alta calidad desde la carpeta de Drive, en la nube (GitHub Actions), por fases:
//   plan        lee Drive, arma los simulacros por su número y decide cuáles procesar (plan.json).
//   preparar N  baja los archivos del simulacro N, separa el audio y arma el vocabulario para Whisper.
//   tramos      reparte cada clase en tramos de 15 minutos para transcribirlos en paralelo.
//   transcribir N I  transcribe el tramo I con Whisper large-v3 (búsqueda en haz, tiempos por palabra con DTW).
//   ensamblar N une los tramos, vincula preguntas, claves y cortes de audio, lee el ranking y arma el simulacro.
//   publicar    copia los simulacros listos a biblioteca/ y actualiza la videoteca.
// Solo lee Drive; nunca cambia nada allí.
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {appendFile,cp,mkdir,readFile,readdir,rm,stat,writeFile,copyFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,extname} from 'node:path';
import {promisify} from 'node:util';
import {folderId} from '../server/drive-folder.mjs';
import {createPublicDriveFolder} from '../server/drive-publica.mjs';
import {numberedPackages,packageTitle} from '../server/drive-numerado.mjs';
import {mainAudio} from '../server/drive-import.mjs';
import {extract,probe} from '../server/media.mjs';
import {readWhisperJson} from '../server/local-speech.mjs';
import {atomicJson,createRepository,readJson} from '../server/repository.mjs';
import {createProviders} from '../server/providers.mjs';
import {processClass} from '../server/pipeline.mjs';
import {normalizeMeta} from '../server/review.mjs';

const run=promisify(execFile);
const env=process.env;
const CHUNK=900, PAD=15;
const STATE='drive-alta-calidad.json';
const work=resolve(env.TESTGO_TRABAJO||'trabajo');
const library=resolve(env.DATA_DIR||'biblioteca');
const log=text=>console.log(text);
const fail=text=>{console.error('ERROR: '+text);process.exit(1);};
const output=async(name,value)=>{if(env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT,name+'='+value+'\n');};
const summary=async lines=>{if(env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,lines.join('\n')+'\n');};

// «1», «1,3», «2-5» → [1,3,2,3,4,5].
export function parseNumbers(text){
  const out=new Set();
  for(const part of String(text||'').split(/[\s,;]+/).filter(Boolean)){
    const range=part.match(/^(\d+)\s*-\s*(\d+)$/);
    if(range) for(let n=Number(range[1]);n<=Number(range[2]);n++) out.add(n);
    else if(/^\d+$/.test(part)) out.add(Number(part));
  }
  return [...out].sort((a,b)=>a-b);
}

const yes=value=>/^(1|true|si|sí|yes)$/i.test(String(value||'').trim());

async function plan(){
  const folder=folderId(env.TESTGO_DRIVE_CARPETA);
  if(!folder) fail('Falta TESTGO_DRIVE_CARPETA.');
  const drive=createPublicDriveFolder({python:env.PYTHON||'python3'});
  const files=await drive.list(folder);
  const {packages,incomplete,loose}=numberedPackages(files);
  const state=await readJson(join(library,STATE),{hechos:{},fallas:{}});
  const restart=yes(env.REINICIAR);
  const only=parseNumbers(env.SOLO);
  const limit=Math.max(1,Math.min(20,Number(env.POR_PASADA)||13));
  const pending=packages.filter(pack=>{
    if(only.length) return only.includes(pack.number);
    if(restart) return true;
    const done=state.hechos?.[pack.number];
    const sameFiles=done&&done.video===pack.media.id&&done.preguntas===pack.questionnaire.id;
    return !sameFiles&&(state.fallas?.[pack.number]?.intentos||0)<3;
  }).slice(0,limit);
  log('Drive: '+packages.length+' simulacro(s) armado(s) por su número; se procesan '+pending.length+'.');
  for(const row of incomplete) log('  Incompleto, no se importa: '+row.number+' · '+row.reason);
  if(loose.length) log('  Sin número al inicio del nombre, no se importan: '+loose.join(', '));
  await mkdir(work,{recursive:true});
  await atomicJson(join(work,'plan.json'),{reiniciar:restart,simulacros:pending.map(pack=>({...pack,title:packageTitle(pack)}))});
  await output('sims',JSON.stringify(pending.map(pack=>pack.number)));
  await output('hay',pending.length?'true':'false');
  await summary(['## Plan de importación de alta calidad','',...pending.map(pack=>'- '+packageTitle(pack)),
    ...incomplete.map(row=>'- ⚠️ '+row.number+': '+row.reason),pending.length?'':'No hay simulacros nuevos.']);
}

const planned=async number=>{
  const data=await readJson(join(work,'plan.json'),null);
  const pack=data?.simulacros?.find(row=>row.number===number);
  if(!pack) fail('El simulacro '+number+' no está en el plan.');
  return pack;
};

// Vocabulario del cuestionario para orientar a Whisper: los términos jurídicos que más se repiten.
const STOP=new Set('aquella aquellas aquellos aunque cuando cuales cualquier desde donde durante entonces respecto mediante siguiente siguientes conforme correcta correctas incorrecta incorrectas alternativa alternativas respuesta respuestas pregunta preguntas ninguna ninguno todas todos pagina página egacal señale señala marque indique afirmacion afirmación afirmaciones incorrecto correcto considerar puesto enunciado enunciados opcion opción tiene tienen puede pueden debe deben siempre nunca establece señala indica sobre entre contra hasta otras otros parte forma caso casos dicho dicha mismo misma'.split(' '));
export function vocabulary(text,subject){
  const counts=new Map();
  for(const word of String(text||'').match(/\p{L}{6,}/gu)||[]){
    const key=word.toLowerCase();
    if(STOP.has(key)) continue;
    counts.set(key,(counts.get(key)||0)+1);
  }
  const terms=[...counts].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([word])=>word);
  let prompt='Clase de resolución del simulacro de '+(subject||'Derecho')+' para el examen de la Junta Nacional de Justicia del Perú. '+
    'El docente explica cada pregunta con la ley, la doctrina y la jurisprudencia peruana.';
  if(terms.length) prompt+=' Términos: '+terms.join(', ')+'.';
  return prompt.slice(0,700);
}

async function prepare(number){
  const pack=await planned(number);
  const dir=join(work,'sim-'+number), audioDir=join(work,'audio-'+number);
  await rm(dir,{recursive:true,force:true});await rm(audioDir,{recursive:true,force:true});
  await mkdir(dir,{recursive:true});await mkdir(audioDir,{recursive:true});
  const drive=createPublicDriveFolder({python:env.PYTHON||'python3'});
  const get=async(file,name)=>{log('Descargando «'+file.name+'».');return drive.download(file.id,join(dir,name));};
  const paths={media:await get(pack.media,'clase'+extname(pack.media.name).toLowerCase())};
  if(pack.extraAudio) paths.extraAudio=await get(pack.extraAudio,'adicional'+extname(pack.extraAudio.name).toLowerCase());
  const questionnaire=await get(pack.questionnaire,'cuestionario.pdf');
  const slides=[];
  for(const [index,file] of (pack.presentations||[]).entries()) slides.push(await get(file,'ppt-'+(index+1)+'.pdf'));
  let presentation=null;
  if(slides.length===1) presentation=slides[0];
  else if(slides.length>1){
    presentation=join(dir,'diapositivas.pdf');
    await run('pdfunite',[...slides,presentation]);
    log('Se unieron '+slides.length+' PDF de diapositivas en uno.');
  }
  for(const file of slides) if(file!==presentation) await rm(file,{force:true});
  const source=await mainAudio(paths,dir);
  if(source!==paths.media) log('Se unió el MP3 adicional al audio de la clase.');
  const duration=await probe(source.endsWith('.mp3')?source:paths.media);
  // Audio para escuchar en la app (MP3) y audio limpio para Whisper (FLAC 16 kHz, sin zumbido grave y con volumen parejo).
  const mp3=join(dir,'clase.mp3');
  if(source.endsWith('.mp3')&&source!==mp3) await copyFile(source,mp3);
  else if(!source.endsWith('.mp3')) await extract(source,mp3);
  await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-i',source,'-map','0:a:0','-vn','-ac','1','-ar','16000',
    '-af','highpass=f=60,loudnorm=I=-18:TP=-2:LRA=11','-c:a','flac','-y',join(audioDir,'audio.flac')],{maxBuffer:4*1024*1024});
  for(const file of Object.values(paths)) if(file!==mp3) await rm(file,{force:true});
  if(source!==mp3) await rm(source,{force:true});
  let text='';
  try{text=(await run('pdftotext',['-layout',questionnaire,'-'],{maxBuffer:32*1024*1024})).stdout;}catch{}
  const meta={number,title:pack.title,subject:pack.subject,date:pack.date,duration,prompt:vocabulary(text,pack.subject),
    chunks:Math.max(1,Math.ceil(duration/CHUNK)),presentation:Boolean(presentation),files:pack.files.map(file=>file.name),
    media:pack.media.id,questionnaire:pack.questionnaire.id};
  await atomicJson(join(dir,'meta.json'),meta);
  await atomicJson(join(audioDir,'meta.json'),meta);
  log('«'+pack.title+'»: '+Math.round(duration/60)+' min de clase en '+meta.chunks+' tramos.');
  log('Vocabulario para Whisper: '+meta.prompt);
}

async function chunks(){
  const include=[];
  for(const name of await readdir(work).catch(()=>[])){
    if(!name.startsWith('audio-')) continue;
    const meta=await readJson(join(work,name,'meta.json'),null);
    if(!meta) continue;
    for(let i=0;i<meta.chunks;i++) include.push({n:meta.number,i});
  }
  if(include.length>256) fail('Demasiados tramos ('+include.length+') para una pasada; procesa menos simulacros.');
  log(include.length+' tramos para transcribir.');
  await output('matriz',JSON.stringify(include));
}

// Une los tokens de Whisper en palabras; con DTW la hora de inicio de cada palabra es mucho más precisa.
export function wordsWithDtw(result){
  const base=readWhisperJson(result);
  const onsets=[];
  for(const row of result.transcription||[]){
    let current=null;
    for(const token of row.tokens||[]){
      if(!token.text?.trim()||token.text.startsWith('[_')) continue;
      if(!current||/^\s/.test(token.text)){current={dtw:Number(token.t_dtw)};onsets.push(current);}
    }
  }
  if(onsets.length!==base.words.length) return base;
  const words=base.words.map((word,index)=>{
    const dtw=onsets[index].dtw;
    return Number.isFinite(dtw)&&dtw>=0&&Math.abs(dtw/100-word.start)<1.5?{...word,start:dtw/100}:word;
  });
  for(let i=0;i<words.length;i++){
    const next=words[i+1];
    if(next&&words[i].end>next.start) words[i].end=Math.max(words[i].start+.05,next.start-.01);
    if(words[i].end<=words[i].start) words[i].end=words[i].start+.08;
  }
  return {segments:base.segments,words};
}

// Bucles de repetición (Whisper repite una frase en silencios largos).
export function hasLoop(segments){
  let same=1;
  for(let i=1;i<segments.length;i++){
    same=segments[i].text.trim().toLowerCase()===segments[i-1].text.trim().toLowerCase()?same+1:1;
    if(same>=4) return true;
  }
  return false;
}

async function transcribe(number,index){
  const meta=await readJson(join(work,'audio-'+number,'meta.json'),null);
  if(!meta) fail('Falta el audio del simulacro '+number+'.');
  const from=index*CHUNK, to=Math.min(meta.duration,(index+1)*CHUNK);
  const cutFrom=Math.max(0,from-PAD), cutTo=Math.min(meta.duration,to+PAD);
  const dir=join(work,'tx');
  await mkdir(dir,{recursive:true});
  const wav=join(dir,'tramo-'+number+'-'+index+'.wav');
  await run('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-ss',String(cutFrom),'-i',join(work,'audio-'+number,'audio.flac'),
    '-t',String(cutTo-cutFrom),'-ac','1','-ar','16000','-c:a','pcm_s16le','-y',wav]);
  const cli=env.WHISPER_CLI, model=env.WHISPER_MODEL;
  const threads=String(Math.max(1,Number(env.WHISPER_HILOS)||4));
  const base=['-m',model,'-f',wav,'-l','es','-t',threads,'-bs','5','-bo','5','-ojf','-ml','96','-sow','-sns','-np',
    '--prompt',meta.prompt,'--carry-initial-prompt'];
  const attempts=[[...base,'-nfa','-dtw','large.v3'],[...base,'-nfa','-dtw','large.v3','-mc','0'],[...base,'-mc','0']];
  let parsed=null,used='';
  for(const [k,args] of attempts.entries()){
    const out=wav+'.r'+k;
    const began=Date.now();
    try{
      await run(cli,[...args,'-of',out],{maxBuffer:16*1024*1024,timeout:5*3600*1000});
      const result=JSON.parse(await readFile(out+'.json','utf8'));
      const candidate=wordsWithDtw(result);
      log('Intento '+(k+1)+': '+candidate.segments.length+' segmentos en '+Math.round((Date.now()-began)/1000)+' s.');
      if(hasLoop(candidate.segments)&&k<attempts.length-1){log('  Whisper repitió frases; se repite sin contexto previo.');parsed=parsed||candidate;continue;}
      parsed=candidate;used=args.join(' ');break;
    }catch(error){
      log('Intento '+(k+1)+' falló: '+String(error?.stderr||error?.message||error).split('\n').slice(-3).join(' | '));
    }
  }
  if(!parsed) fail('Whisper no pudo transcribir el tramo '+index+' del simulacro '+number+'.');
  // Horas absolutas y solo lo que cae dentro del tramo propio (el margen evita cortar palabras en el borde).
  const mid=row=>(row.start+row.end)/2;
  const last=index===meta.chunks-1;
  const inside=row=>mid(row)>=from&&(last?mid(row)<=meta.duration+1:mid(row)<to);
  const shift=row=>({...row,start:Number((row.start+cutFrom).toFixed(3)),end:Number((row.end+cutFrom).toFixed(3))});
  const segments=parsed.segments.map(shift).filter(inside), words=parsed.words.map(shift).filter(inside);
  await atomicJson(join(work,'tx-'+number+'-'+index+'.json'),{number,index,from,to,segments,words,args:used.replace(/--prompt \S.*? --/,'--prompt … --')});
  log('Tramo '+index+' del simulacro '+number+': '+segments.length+' segmentos, '+words.length+' palabras.');
}

export function mergeChunks(parts){
  const sorted=[...parts].sort((a,b)=>a.index-b.index);
  const segments=sorted.flatMap(part=>part.segments).sort((a,b)=>a.start-b.start);
  const words=sorted.flatMap(part=>part.words).sort((a,b)=>a.start-b.start);
  // Sin segmentos repetidos seguidos (bucles residuales de Whisper) ni las frases que Whisper inventa en
  // los silencios (créditos de subtítulos, «gracias por ver»), con sus palabras.
  const invented=segments.filter(row=>WHISPER_FILLER.test(row.text.trim()));
  const clean=segments.filter((row,i)=>{
    if(invented.includes(row)) return false;
    const prev=segments.slice(Math.max(0,i-3),i);
    return !(prev.length===3&&prev.every(p=>p.text.trim().toLowerCase()===row.text.trim().toLowerCase()));
  });
  const kept=words.filter(word=>!invented.some(row=>word.start>=row.start-.05&&word.end<=row.end+.05));
  return {segments:clean,words:kept};
}

// Frases que Whisper escribe sobre silencio o música; nunca las dice un docente en clase.
export const WHISPER_FILLER=/^[¡¿]?\s*(?:CC por .*|Subt[íi]tulos? (?:realizados |hechos |creados )?por .*|Subtitulado por .*|.*Amara\.org.*|Gracias por ver(?: el v[íi]deo)?[.!]*|¡?Suscr[íi]bete.*|Gracias por su atenci[óo]n\.? ?Subt.*)$/i;

async function assemble(number){
  const meta=await readJson(join(work,'sim-'+number,'meta.json'),null);
  if(!meta) fail('Faltan los archivos del simulacro '+number+'.');
  const parts=[];
  for(let i=0;i<meta.chunks;i++){
    const part=await readJson(join(work,'tx-'+number+'-'+i+'.json'),null);
    if(!part) fail('Falta el tramo '+i+' del simulacro '+number+'; no se publica con huecos.');
    parts.push(part);
  }
  const {segments,words}=mergeChunks(parts);
  log('Transcripción unida: '+segments.length+' segmentos y '+words.length+' palabras.');
  const dir=join(work,'sim-'+number);
  const state=await readJson(join(library,STATE),{hechos:{}});
  const planData=await readJson(join(work,'plan.json'),{});
  const previous=planData.reiniciar?null:state.hechos?.[number]?.simulacro;
  const id=previous||randomUUID();
  const providers={...createProviders({...env,WHISPER_CLI:'/no-existe'}),pretranscribed:{segments,words,parts:parts.length},
    rankingAI:true,engine:'whisper-large-v3',failOnLimit:false};
  const controller=new AbortController();
  let lastLine='';
  const report=(stage,percent,detail)=>{if(detail&&detail!==lastLine){lastLine=detail;log('  '+detail);}};
  const paths={questionnaire:join(dir,'cuestionario.pdf'),
    presentation:meta.presentation?(existsSync(join(dir,'diapositivas.pdf'))?join(dir,'diapositivas.pdf'):join(dir,'ppt-1.pdf')):null};
  const staging=join(work,'armado-'+number);
  await mkdir(staging,{recursive:true});
  const result=await processClass({dir:staging,source:join(dir,'clase.mp3'),questionnaire:paths.questionnaire,presentation:paths.presentation,
    title:meta.title,providers,report,maxDuration:8*3600,signal:controller.signal,cacheDir:null});
  result.exam.titulo_simulacro=meta.title;
  const out=join(work,'salida-'+number);
  await rm(out,{recursive:true,force:true});
  const repository=createRepository(out);
  const job={id,dir:staging,group:'diario',title:meta.title,paths,meta:normalizeMeta({fecha:meta.date?.iso||''},true)};
  await repository.publish(job,result);
  const questions=result.exam.preguntas;
  const entry={numero:number,nombre:meta.title,fecha:meta.date?.iso||'',origen:'Drive',simulacro:id,
    archivos:Object.fromEntries(meta.files.map(name=>[name,name])),preguntas:questions.length,calidad:'whisper-large-v3'};
  await atomicJson(join(out,'videoteca-entrada.json'),{entry,hecho:{simulacro:id,video:meta.media,preguntas:meta.questionnaire,
    titulo:meta.title,at:new Date().toISOString()}});
  const withAudio=questions.filter(q=>Number.isFinite(q.audio_inicio_segundos)).length;
  const keys=questions.filter(q=>q.respuesta_correcta).length;
  const line='«'+meta.title+'»: '+questions.length+' preguntas, '+keys+' con clave, '+withAudio+' con corte de audio, ranking '+
    (result.ranking?result.ranking.entries.length+' puestos':'no encontrado')+'.';
  log(line);
  await summary(['- ✅ '+line]);
}

// Claves y cortes de audio de un simulacro, para no publicar una pasada peor que la ya publicada.
export function quality(simulacro){
  const preguntas=simulacro?.exam?.preguntas||[];
  return {keys:preguntas.filter(q=>q.respuesta_correcta).length,
    cuts:preguntas.filter(q=>simulacro.sources?.[q.id]?.audioRange).length};
}

async function publish(){
  const plan=await readJson(join(work,'plan.json'),{simulacros:[]});
  const state=await readJson(join(library,STATE),{hechos:{},fallas:{}});
  state.hechos||={};state.fallas||={};
  const indexFile=join(library,'videoteca.json');
  if(plan.reiniciar){
    log('Se empieza de cero: se retiran los simulacros anteriores de la biblioteca.');
    await rm(join(library,'Simulacros'),{recursive:true,force:true});
    await rm(join(library,'cache-transcripcion'),{recursive:true,force:true});
    await rm(join(library,'drive-importacion.json'),{force:true});
    await rm(indexFile,{force:true});
    state.hechos={};state.fallas={};
  }
  let index=await readJson(indexFile,[]);
  const lines=[];
  for(const pack of plan.simulacros){
    const out=join(work,'salida-'+pack.number);
    const done=await readJson(join(out,'videoteca-entrada.json'),null);
    if(!done){
      const row=state.fallas[pack.number]||{intentos:0};
      state.fallas[pack.number]={intentos:row.intentos+1,at:new Date().toISOString()};
      lines.push('- ⚠️ '+pack.title+': no terminó; se reintenta en la próxima pasada.');
      continue;
    }
    const old=state.hechos[pack.number]?.simulacro;
    // Si esta pasada no logró leer el ranking (p. ej. Groq gratis agotó su cupo) se conserva el ya publicado.
    const before=await readJson(join(library,'Simulacros',old||done.entry.simulacro,'simulacro.json'),null);
    // Nunca reemplazar un simulacro publicado por uno con menos claves o menos cortes de audio.
    const after=await readJson(join(out,'Simulacros',done.entry.simulacro,'simulacro.json'),null);
    const was=quality(before),now=quality(after);
    if(before&&after&&(now.keys<was.keys||now.cuts<was.cuts)){
      delete state.fallas[pack.number];
      lines.push('- ⏸️ '+pack.title+': la nueva pasada salió con menos claves ('+now.keys+' de '+was.keys+') o cortes ('+now.cuts+' de '+was.cuts+'); se conserva el publicado.');
      continue;
    }
    if(old&&old!==done.entry.simulacro) await rm(join(library,'Simulacros',old),{recursive:true,force:true});
    await rm(join(library,'Simulacros',done.entry.simulacro),{recursive:true,force:true});
    await mkdir(join(library,'Simulacros'),{recursive:true});
    await cp(join(out,'Simulacros',done.entry.simulacro),join(library,'Simulacros',done.entry.simulacro),{recursive:true});
    if(before?.ranking?.entries?.length){
      const file=join(library,'Simulacros',done.entry.simulacro,'simulacro.json');
      const fresh=await readJson(file,null);
      if(fresh&&(fresh.ranking?.entries?.length||0)<before.ranking.entries.length){
        fresh.ranking=before.ranking;
        await atomicJson(file,fresh);
        log(pack.title+': se conserva el ranking ya publicado ('+before.ranking.entries.length+' puestos).');
      }
    }
    index=index.filter(row=>row.numero!==pack.number&&row.simulacro!==done.entry.simulacro);
    index.push(done.entry);
    state.hechos[pack.number]=done.hecho;
    delete state.fallas[pack.number];
    lines.push('- ✅ '+pack.title+' ('+done.entry.preguntas+' preguntas)');
  }
  index.sort((a,b)=>a.numero-b.numero);
  await mkdir(library,{recursive:true});
  await atomicJson(indexFile,index);
  await atomicJson(join(library,STATE),state);
  log(lines.join('\n'));
  await summary(['## Publicado en la biblioteca','',...lines]);
}

const [phase,a,b]=process.argv.slice(2);
if(import.meta.url===`file://${process.argv[1]}`){
  try{
    if(phase==='plan') await plan();
    else if(phase==='preparar') await prepare(Number(a));
    else if(phase==='tramos') await chunks();
    else if(phase==='transcribir') await transcribe(Number(a),Number(b));
    else if(phase==='ensamblar') await assemble(Number(a));
    else if(phase==='publicar') await publish();
    else fail('Fase desconocida: '+phase);
  }catch(error){fail(error?.stack||error?.message||String(error));}
}
