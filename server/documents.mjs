import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {basename,extname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker} from 'node:worker_threads';
import {readdir,rm,mkdtemp} from 'node:fs/promises';
import {JobError} from './schema.mjs';

const run=promisify(execFile);
const clean=raw=>raw.replace(/\s+/g,' ').trim();
const ignorable=/^(?:(?:página|page)(?:\s+\d+)?|\d+|www\.\S+|especialidad(?: [a-záéíóúñ.]+){1,4}|temas generales|(?:derecho )?(?:penal (?:general|especial)|procesal penal)|derecho constitucional|derecho civil(?: y procesal civil)?|argumentación\s*&\s*razonamiento jurídicos)$/i;
// Encabezados o pies de página: una línea corta solo en mayúsculas (nombre del docente o del curso) que
// queda al final de la página o justo antes de una pregunta o de un caso.
const capsBanner=new RegExp('^['+'A-ZÁÉÍÓÚÑÜ'+']{2,}(?:\\s+['+'A-ZÁÉÍÓÚÑÜ'+']{2,}){1,5}$','u');
// «CASO», «CASO:», «Caso 2:» al inicio de una línea abre el caso que sirve a las preguntas siguientes.
const caseMarker=/^(?:CASO(?:\s+(?:N[°º.]?\s*)?\d+)?|Caso(?:\s+(?:N[°º.]?\s*)?\d+)?(?=\s*:))\s*:?\s*(.*)$/u;
const questionMarker=/^(?:pregunta\s+)?(\d{1,3})(?:[.)]|\s*[–:])\s+(\S.*)$/i;
const optionMarker=/^(?:\(([A-J])\)|([A-J])[.)])\s*(\S.*)$/i;
const optionLetter=match=>(match?.[1]||match?.[2])?.toUpperCase();
// Forma del marcador: «A.», «a)», «(a)»… para distinguir dos series de letras en una misma pregunta.
const romanItem=/^(?:I|II|III|IV|V|VI|VII|VIII|IX|X)[.)]\s+\S/;
const markerStyle=line=>{const m=line.match(/^(\()?([A-J])([.)])/i);return m?(m[1]?'(':'')+(m[2]===m[2].toUpperCase()?'A':'a')+m[3]:null;};
// Sustento de diapositiva pegado tras la última alternativa: «Ley cierta. DERIVACIONES DEL PRINCIPIO…»,
// «…en mal estado. ADECUACIÓN SOCIAL Comprende…» o una viñeta «• …».
const UP='A-ZÁÉÍÓÚÑÜ';
const noteHeading=new RegExp('^(?:['+UP+']{3,}(?:\\s+['+UP+']{2,})+(?=\\s|[:.]|$)|[•●▪]\\s*\\S)','u');
const sentenceEnd=/[.!?…)"”»]$/u;
const notePattern=new RegExp('(?<=[.!?…)"”»])\\s+(?=['+UP+']{3,}(?:\\s+['+UP+']{2,})+(?:\\s|[:.]|$)|[•●▪]\\s*\\S)','u');
const startsNote=(choice,line)=>Boolean(choice&&sentenceEnd.test(choice.texto.trim())&&noteHeading.test(line));
// Separa el sustento que quedó al final de la última alternativa (también en simulacros ya guardados).
export function splitTrailingNote(question){
  const last=question?.alternativas?.at(-1);
  if(!last||question.alternativas.length<4||typeof last.texto!=='string') return null;
  const found=notePattern.exec(last.texto);
  if(!found) return null;
  const head=last.texto.slice(0,found.index).trim(),note=last.texto.slice(found.index).trim();
  if(head.length<2||note.length<25) return null;
  return {texto:head,note};
}

function nextMarker(rows,index){
  for(let i=index+1;i<rows.length;i++){
    const line=rows[i];
    if(questionMarker.test(line)) return null;
    const letter=optionLetter(line.match(optionMarker));
    if(letter) return {index:i,letter};
  }
  return null;
}

function recoveredHeading(line,match,expected,rows,index){
  const weakMarker=line.match(/^(\d(?: \d){0,2}) [1|] (\S.*)$/);
  const number=weakMarker?Number(weakMarker[1].replace(/ /g,'')):null;
  const text=match&&Number(match[1])===0?match[2]:number===expected?weakMarker[2]:null;
  if(!text) return match;
  const first=nextMarker(rows,index);
  if(first?.letter==='A'&&nextMarker(rows,first.index)?.letter==='B') return [line,String(expected),text];
  return match;
}

export function questionsFromPdf(pages,{scanned=false}={}){
  const list=[];
  let question,choice,anexos=false,note=null,pendingCase=null;
  const notes=new Map(),cases=new Map(),romanStems=new Set();
  for(const page of pages){
    const rows=page.split('\n').map(clean).filter(line=>line&&!ignorable.test(line))
      .filter((line,index,all)=>!capsBanner.test(line)||!(index===all.length-1||questionMarker.test(all[index+1])||
        caseMarker.test(all[index+1])));
    // En presentaciones (una diapositiva por página) lo que sigue en otra página tras la última
    // alternativa ya no es parte de ella.
    let pageStart=true;
    for(const [index,line] of rows.entries()){
      const first=pageStart;
      pageStart=false;
      if(/^(?:tabla de (?:claves|respuestas)|solucionario|clave de respuestas)\s*:?[ ]*$/i.test(line)){
        anexos=true;
        break;
      }
      let heading=line.match(questionMarker);
      const expected=(list.at(-1)?.id||0)+1;
      if(scanned&&question?.alternativas.length>=2&&(!heading||Number(heading[1])===0)){
        heading=recoveredHeading(line,heading,expected,rows,index);
      }
      if(heading&&(Number(heading[1])===expected||!list.length&&Number(heading[1])>0)){
        question={id:Number(heading[1]),enunciado:heading[2],alternativas:[],respuesta_correcta:'',
          explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null};
        if(pendingCase){cases.set(question,clean(pendingCase.join(' ')));pendingCase=null;}
        choice=null;note=null;
        list.push(question);
        continue;
      }
      const opening=line.match(caseMarker);
      if(opening&&(!question||question.alternativas.length>=2)){
        pendingCase=opening[1]?[opening[1]]:[];
        note=null;
        continue;
      }
      if(pendingCase){pendingCase.push(line);continue;}
      if(!question) continue;
      if(note){note.push(line);continue;}
      const match=line.match(optionMarker);
      let letter=optionLetter(match);
      const next='ABCDEFGHIJ'[question.alternativas.length];
      if(scanned&&letter==='E'&&next==='C'&&nextMarker(rows,index)?.letter==='D') letter='C';
      const lateMarker=letter&&letter===next;
      // «Relacione»: la lista A., B., C., D. es parte del enunciado y las alternativas reales son a), b), c), d).
      // Una nueva serie que empieza en «a)» con otra forma de marcador reemplaza a la anterior.
      const style=match?markerStyle(line):null;
      if(!scanned&&letter==='A'&&question.alternativas.length>=2&&style!==question.alternativas[0].style&&
        nextMarker(rows,index)?.letter==='B'){
        question.enunciado+='\n\n'+question.alternativas.map(option=>option.letra+'. '+option.texto).join('\n');
        question.alternativas=[];
        notes.delete(question);note=null;
        choice={letra:'A',texto:match[3],style};
        question.alternativas.push(choice);
        continue;
      }
      if(!lateMarker&&question.alternativas.length>=4&&(startsNote(choice,line)||first&&choice&&sentenceEnd.test(choice.texto.trim()))){
        note=[line];
        notes.set(question,note);
        continue;
      }
      if(letter&&letter===next){
        choice={letra:letter,texto:match[3],style};
        question.alternativas.push(choice);
      }else if(scanned&&letter&&((letter==='A'&&question.alternativas.length>=2)||
        (question.alternativas.length>0&&letter>next&&letter<='E'))){
        throw new JobError('El escaneo tiene numeración o alternativas incompletas. Importa una copia más nítida del cuestionario.');
      }else if(choice) choice.texto+=' '+line;
      else if(romanItem.test(line)){
        // Afirmaciones I., II., III.… cada una en su línea, separadas de la instrucción por un párrafo.
        question.enunciado+=(romanStems.has(question)?'\n':'\n\n')+line;
        romanStems.add(question);
      }else question.enunciado+=' '+line;
    }
    if(anexos) break;
  }
  if(!list.length||list.length>150||list.some(q=>q.alternativas.length<2)){
    throw new JobError('No se pudo reproducir el cuestionario. Verifica que el PDF muestre preguntas numeradas y alternativas.');
  }
  for(const q of list){
    for(const option of q.alternativas) delete option.style;
    const split=splitTrailingNote(q);
    if(split) q.alternativas.at(-1).texto=split.texto;
    const text=[split?.note,notes.get(q)?.join(' ')].filter(Boolean).join(' ').trim();
    if(text) q.nota=text;
  }
  return withCases(list,cases);
}

// Una pregunta que nombra otro tema («En relación a la acción pauliana…», «Según el II Pleno…») o que
// trae su propio relato largo ya no pertenece al caso anterior; las siguientes tampoco.
const ownTopic=/^(?:(?:en|con) relación|respecto|según|conforme|de acuerdo)\s+(?:a|al|a la|a los|a las|con|el|la|los|las)\s+(?!(?:mismo\s+)?caso\b)|^en la doctrina|^son\s|aforismo/i;
const refersToCase=/\bcaso\b|^ante ello|^(?:este|esta|estos|estas|dicho|dicha)\s/i;
export const CASE_LABEL='CASO: ';
// Antepone el caso al enunciado de la primera pregunta que lo sigue y de las que siguen dependiendo de él.
export function withCases(list,cases){
  let current=null;
  for(const q of list){
    if(cases.has(q)){current=cases.get(q);}
    else if(current){
      const stem=q.enunciado.trim();
      if(!refersToCase.test(stem)&&(ownTopic.test(stem)||stem.length>180)) current=null;
    }
    if(current) q.enunciado=CASE_LABEL+current+'\n\n'+q.enunciado;
  }
  return list;
}

async function readWith(command,args,signal,missing){
  try{
    return (await run(command,args,{signal,timeout:240000,maxBuffer:8*1024*1024,windowsHide:true})).stdout;
  }catch(error){
    if(signal?.aborted) throw signal.reason;
    if(error.code==='ENOENT') throw new JobError(missing,503);
    throw new JobError('No se pudo leer uno de los documentos. Comprueba que se abra y que no esté protegido.');
  }
}

export async function readPdf(file,_dir,signal,onPage,questionnaire=true){
  signal?.throwIfAborted();
  const worker=new Worker(new URL('./pdf-text-worker.mjs',import.meta.url),{
    workerData:{file,questionnaire},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:384}
  });
  let timer,abort;
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason);
      signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){abort();return;}
      const timeout=()=>reject(new JobError('La lectura del PDF tardó demasiado. Prueba con un archivo más pequeño.'));
      timer=setTimeout(timeout,90000);
      worker.on('message',result=>{
        if(result.progress){
          clearTimeout(timer);
          timer=setTimeout(timeout,240000);
          onPage?.(result.progress.page,result.progress.total);
          return;
        }
        if(result.error) reject(new JobError(result.error));
        else resolve(result.pages);
      });
      worker.once('error',()=>reject(new JobError('No se pudo leer el PDF con el lector integrado.')));
      worker.once('exit',code=>reject(new JobError('El lector del PDF terminó antes de completar el archivo (código '+code+').')));
    });
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
    await worker.terminate();
  }
}

export async function readSlides(file,dir,signal,onPage){
  if(extname(file)==='.pdf') return readPdf(file,dir,signal,onPage,false);
  const converted=await mkdtemp(join(dir,'slides-'));
  try{
    await readWith(process.env.SOFFICE_PATH||'soffice',[
      '-env:UserInstallation='+pathToFileURL(join(converted,'perfil')).href,'--headless','--invisible','--norestore',
      '--convert-to','pdf:impress_pdf_Export','--outdir',converted,file
    ],signal,'Instala LibreOffice Impress para leer PPT o PPTX.');
    const filename=basename(file,extname(file))+'.pdf';
    if(!(await readdir(converted)).includes(filename)) throw new JobError('La presentación no pudo convertirse en PDF.');
    return await readPdf(join(converted,filename),dir,signal,onPage,false);
  }finally{await rm(converted,{recursive:true,force:true});}
}

const keyTableTitle=/^(?:(?:tabla|cuadro) de (?:las )?(?:respuestas|claves)(?: correctas)?|claves(?: del (?:examen|simulacro)| de respuestas)?|solucionario)[.:]?$/i;
const keyPair=/(?<![\p{L}\d])(\d{1,3})\s*[-–—:.)]\s*\(?([A-J])\)?(?=$|[\s,;|])/giu;

export function explicitSlideKeys(pages,questions){
  const keys=new Map(), conflicts=new Set(), lookup=new Map(questions.map(q=>[q.id,q]));
  function remember(question,key,slide,table=false){
    if(conflicts.has(question)||!lookup.get(question)?.alternativas.some(option=>option.letra===key)) return;
    const previous=keys.get(question);
    if(previous&&previous.key!==key){
      conflicts.add(question);
      keys.delete(question);
      return;
    }
    const entry=previous||{key};
    if(table) entry.keySlide??=slide;
    else if(!entry.reason) entry.slide=slide;
    keys.set(question,entry);
  }
  let question;
  for(const [index,page] of pages.entries()){
    const slide=index+1;
    const rows=page.split('\n');
    if(rows.some(row=>keyTableTitle.test(clean(row)))){
      for(const raw of rows){
        const line=clean(raw);
        if(line.replace(keyPair,'').replace(/[\s,;|]/g,'')) continue;
        for(const pair of line.matchAll(keyPair)) remember(Number(pair[1]),pair[2].toUpperCase(),slide,true);
      }
      continue;
    }
    let continuation=null;
    for(const raw of rows){
      const bullet=/^\s*[•●▪–-]/u.test(raw);
      const line=clean(raw).replace(/^[•●▪–-]\s*/u,'');
      const header=line.match(/^pregunta\s+(?:n[uú]mero\s+)?(\d{1,3})\b/i)||line.match(/^(\d{1,3})[.) :]\s+\S/);
      if(header) question=Number(header[1]);
      const key=line.match(/^(?:clave|respuesta(?: correcta)?)\s*[:=–-]\s*\(?([A-J])\b/i)?.[1]?.toUpperCase();
      const reason=line.match(/^(?:sustento|fundamento|explicaci[oó]n|justificaci[oó]n)\s*[:=–-]\s*(.+)$/i)?.[1];
      if(header||bullet||key||!line) continuation=null;
      if(reason&&keys.get(question)?.slide===slide){
        continuation=keys.get(question);
        continuation.reason=reason;
      }else if(continuation&&/^\s{2,}\S/.test(raw)) continuation.reason+=' '+line;
      if(key) remember(question,key,slide);
    }
  }
  return {keys,conflicts};
}

// Aplica splitTrailingNote a un simulacro guardado: la alternativa queda limpia y el sustento pasa
// a sources[id].pdfNote. Respeta las alternativas que el creador corrigió a mano.
export function withSlideNotes(row){
  const questions=row?.exam?.preguntas;
  if(!Array.isArray(questions)) return row;
  let sources=row.sources||{},changed=false;
  const preguntas=questions.map(question=>{
    const source=sources[question.id]||{};
    if(source.manual?.fields?.includes('alternativas')) return question;
    const split=splitTrailingNote(question);
    if(!split) return question;
    changed=true;
    sources={...sources,[question.id]:{...source,pdfNote:source.pdfNote||split.note}};
    return {...question,alternativas:question.alternativas.map((option,index,list)=>index===list.length-1?{...option,texto:split.texto}:option)};
  });
  return changed?{...row,exam:{...row.exam,preguntas},sources}:row;
}
