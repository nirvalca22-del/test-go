import {readFile} from 'node:fs/promises';
import {examSchema,JobError} from './schema.mjs';
import {localTranscriber} from './local-speech.mjs';

const providers={
  transcription:{groq:'GROQ_API_KEY',openai:'OPENAI_API_KEY',deepgram:'DEEPGRAM_API_KEY'},
  analysis:{openai:'OPENAI_API_KEY',anthropic:'ANTHROPIC_API_KEY'}
};

export function configuration(env=process.env){
  // Sin elección expresa se usa el primer proveedor que tenga clave (Groq es el más rápido y barato).
  const keyed=(map,order)=>order.find(name=>env[map[name]]?.trim());
  const speech=env.TRANSCRIPTION_PROVIDER||keyed(providers.transcription,['groq','deepgram','openai'])||'openai';
  const analysis=env.ANALYSIS_PROVIDER||keyed(providers.analysis,['anthropic','openai'])||'anthropic';
  const settings=[[providers.transcription,speech],[providers.analysis,analysis]];
  if(settings.some(([map,provider])=>!Object.hasOwn(map,provider))){
    return {ready:false,reason:'Selecciona proveedores válidos en el archivo .env.'};
  }
  const missing=[...new Set(settings.map(([map,provider])=>map[provider]).filter(key=>!env[key]?.trim()))];
  // Sin ninguna clave, lo normal en TEST-GO es importar en la nube desde la carpeta de Drive.
  const anyKey=[...Object.values(providers.transcription),...Object.values(providers.analysis)].some(key=>env[key]?.trim());
  const onlyAnalysis=missing.length===1&&missing[0]===providers.analysis[analysis]&&!env.ANALYSIS_PROVIDER;
  const reason=!missing.length?'':onlyAnalysis?'Lista para importar con las preguntas del PDF. Para el análisis con IA (opcional), pega también la clave de Anthropic en «Claves».':
    anyKey||env.TRANSCRIPTION_PROVIDER||env.ANALYSIS_PROVIDER?'Configura '+missing.join(' y ')+' en el archivo .env.':
    'Para importar desde esta PC hace falta la clave de Groq: pégala en «Claves», arriba en esta pestaña.';
  return {speech,analysis,ready:!missing.length,reason};
}

const pause=(ms,signal)=>new Promise((done,fail)=>{
  const timer=setTimeout(done,ms);
  signal?.addEventListener('abort',()=>{clearTimeout(timer);fail(signal.reason);},{once:true});
});
// Una clave pegada con un salto de línea, espacios o texto de más rompe la cabecera Authorization:
// se toma solo la clave (gsk_…) o, si no tiene ese formato, se quitan los caracteres no válidos.
export function cleanKey(value){
  const text=String(value||'');
  const groq=text.match(/gsk_[A-Za-z0-9]+/);
  return groq?groq[0]:text.replace(/[^\x21-\x7e]/g,'');
}
// patience: cuánto se puede esperar en total cuando el proveedor pide calma (límite por minuto u hora del plan gratuito).
async function send(provider,url,options,signal,fetcher=fetch,patience=0){
  let waited=0;
  for(let attempt=0;attempt<2;attempt++){
    let response;
    try{
      response=await fetcher(url,{...options,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(240000)]):AbortSignal.timeout(240000)});
    }catch(error){
      if(signal?.aborted) throw signal.reason;
      if(attempt===0&&error.name!=='TimeoutError') continue;
      const failure=new JobError('No se pudo conectar con '+provider+'. Verifica la conexión y vuelve a intentar.',502);
      // Detalle técnico para los registros (sin datos de la solicitud): tipo de error y código de red.
      failure.detail=[error.name,error.message,error.cause?.code,error.cause?.message].filter(Boolean).join(' · ').replace(/(gsk_|sk-)[A-Za-z0-9_-]+/g,'[clave]').slice(0,300);
      throw failure;
    }
    if(response.ok){
      try{return await response.json();}
      catch{throw new JobError(provider+' devolvió una respuesta ilegible.',502);}
    }
    const body=await response.text().catch(()=>'');
    if(response.status===401||response.status===403) throw new JobError('El servidor de '+provider+' rechazó la credencial configurada.',502);
    // Cupo diario agotado (Groq gratis: «tokens per day» o «requests per day»): esperar no sirve hasta el día siguiente.
    if(response.status===429&&/per day|\(TPD\)|\(RPD\)/i.test(body)){
      const daily=new JobError(provider+' agotó el cupo diario gratuito de este modelo.',503);
      daily.daily=true;
      throw daily;
    }
    if(response.status===429){
      const after=Number(response.headers.get('retry-after'));
      const wait=Math.max(1000,Math.min(20*60000,Number.isFinite(after)&&after>0?after*1000:60000));
      if(waited+wait<=patience){waited+=wait;await pause(wait,signal);attempt--;continue;}
      throw new JobError(provider+' alcanzó su límite de uso o de facturación. Intenta más tarde.',503);
    }
    if(response.status>=500&&attempt===0) continue;
    const failure=new JobError(provider+' no pudo procesar la solicitud. Comprueba la disponibilidad del modelo configurado.',502);
    failure.status=response.status;
    // Detalle para los registros: el motivo que da el proveedor (sin la clave).
    let reason='';try{reason=JSON.parse(body)?.error?.message||'';}catch{}
    failure.detail=String(reason||body).replace(/(gsk_|sk-)[A-Za-z0-9_-]+/g,'[clave]').slice(0,300);
    throw failure;
  }
}

function timeRows(rows){
  if(!Array.isArray(rows)) return [];
  return rows.flatMap(row=>{
    const text=(row.text||row.punctuated_word||row.word||'').trim();
    return text&&Number.isFinite(row.start)&&Number.isFinite(row.end)&&row.start>=0&&row.end>row.start?
      [{text,start:row.start,end:row.end}]:[];
  });
}

function compactWords(words){
  const segments=[];
  for(const word of words){
    const previous=segments.at(-1);
    if(!previous||word.start-previous.end>.65||previous.end-previous.start>5||
      /[.?!]$/.test(previous.text)){
      segments.push({...word});
    }else{
      previous.text+=' '+word.text;
      previous.end=word.end;
    }
  }
  return segments;
}

export function createProviders(env=process.env,fetcher=fetch){
  const config=configuration(env);
  const patience=Math.max(0,Math.min(180,Number(env.TESTGO_ESPERA_LIMITE_MINUTOS??60)||0))*60000;
  const speechKey=providers.transcription[config.speech];
  const analysisKey=providers.analysis[config.analysis];
  const remoteSpeech=Boolean(speechKey&&env[speechKey]?.trim());
  const analysisReady=Boolean(analysisKey&&env[analysisKey]?.trim());
  const local=!remoteSpeech?localTranscriber(env):null;
  const transcriptionReady=Boolean(remoteSpeech||local);
  const language=env.TRANSCRIPTION_LANGUAGE||'es';
  async function speech(path,signal){
    const data=await readFile(path,{signal});
    if(config.speech==='deepgram'){
      const url=new URL('https://api.deepgram.com/v1/listen');
      url.search=new URLSearchParams({model:env.DEEPGRAM_MODEL||'nova-3',language,smart_format:'true'});
      const result=await send('Deepgram',url,{
        method:'POST',headers:{Authorization:'Token '+env.DEEPGRAM_API_KEY,'Content-Type':'audio/mpeg'},body:data
      },signal,fetcher,patience);
      const part=result.results?.channels?.[0]?.alternatives?.[0];
      if(!part) throw new JobError('Deepgram no entregó una transcripción utilizable.',502);
      return {segments:compactWords(timeRows(part.words)),words:timeRows(part.words)};
    }
    const groq=config.speech==='groq';
    const form=new FormData();
    form.append('file',new Blob([data],{type:'audio/mpeg'}),'tramo.mp3');
    form.append('model',groq?env.GROQ_TRANSCRIPTION_MODEL||'whisper-large-v3-turbo':env.OPENAI_TRANSCRIPTION_MODEL||'whisper-1');
    form.append('language',language);
    form.append('response_format','verbose_json');
    form.append('timestamp_granularities[]','segment');
    form.append('timestamp_granularities[]','word');
    const result=groq?await send('Groq','https://api.groq.com/openai/v1/audio/transcriptions',{
      method:'POST',headers:{Authorization:'Bearer '+cleanKey(env.GROQ_API_KEY)},body:form
    },signal,fetcher,patience):await send('OpenAI','https://api.openai.com/v1/audio/transcriptions',{
      method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY},body:form
    },signal,fetcher,patience);
    if(!Array.isArray(result.segments)){
      throw new JobError('El modelo de transcripción configurado no devolvió marcas por segmento.',502);
    }
    const segments=timeRows(result.segments.filter(segment=>!(segment.no_speech_prob>.8&&segment.avg_logprob<-.7)));
    return {segments,words:timeRows(result.words)};
  }
  async function structure(system,user,signal,{schema=examSchema,name='simulacro'}={}){
    let content;
    if(config.analysis==='anthropic'){
      const result=await send('Anthropic','https://api.anthropic.com/v1/messages',{
        method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01',
          'anthropic-beta':'server-side-fallback-2026-07-01','Content-Type':'application/json'},
        body:JSON.stringify({
          model:env.ANTHROPIC_ANALYSIS_MODEL||'claude-opus-5-5',max_tokens:16000,system,
          fallbacks:'default',output_config:{format:{type:'json_schema',schema}},
          messages:[{role:'user',content:user}]
        })
      },signal,fetcher,patience);
      if(result.stop_reason==='refusal') throw new JobError('El modelo de análisis declinó procesar este simulacro. Revísalo manualmente.',502);
      if(result.stop_reason==='end_turn') content=result.content?.find(block=>block.type==='text')?.text;
    }else{
      const result=await send('OpenAI','https://api.openai.com/v1/chat/completions',{
        method:'POST',headers:{Authorization:'Bearer '+env.OPENAI_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({
          model:env.OPENAI_ANALYSIS_MODEL||'gpt-4o',max_completion_tokens:14000,
          messages:[{role:'system',content:system},{role:'user',content:user}],
          response_format:{type:'json_schema',json_schema:{name,strict:true,schema}}
        })
      },signal,fetcher,patience);
      if(result.choices?.[0]?.finish_reason==='stop') content=result.choices[0].message?.content;
    }
    if(!content) throw new JobError('El análisis no terminó. Prueba con una clase más corta.',502);
    try{return JSON.parse(content);}
    catch{throw new JobError('El proveedor devolvió un examen sin formato válido.',502);}
  }
  // TEST-GO: Groq gratis solo para sugerir claves, una pregunta por consulta. El plan gratis admite unas
  // 8000 fichas por minuto y 30 consultas por minuto, así que las consultas se espacian; si Groq pide calma,
  // send() espera lo que indique. GROQ_ANALYSIS_KEY (en la nube) o GROQ_API_KEY (en la PC).
  const groqKey=cleanKey(env.GROQ_ANALYSIS_KEY||env.GROQ_API_KEY);
  const groqPace=Math.max(0,Number(env.TESTGO_GROQ_FICHAS_MINUTO)||7000);
  const sent=[];
  // Cada modelo gratuito de Groq tiene su propio cupo diario: si el principal lo agota, se sigue con el siguiente.
  const groqModels=[...new Set([env.GROQ_ANALYSIS_MODEL||'openai/gpt-oss-120b',
    ...String(env.GROQ_ANALYSIS_FALLBACKS??'openai/gpt-oss-20b,qwen/qwen3.8-27b').split(',').map(model=>model.trim()).filter(Boolean)])];
  let groqModel=0;
  async function askGroq(system,user,signal){
    for(;;){
      try{return await askGroqModel(groqModels[groqModel],system,user,signal);}
      catch(error){
        // Cupo diario agotado, o un modelo de reserva que Groq ya no ofrece o rechaza: se pasa al siguiente.
        const unusable=error.daily||[400,404,413].includes(error.status)&&(groqModel>0||/model/i.test(error.detail||''));
        if(!unusable||groqModel>=groqModels.length-1){
          if(error.detail) console.log('  Groq ('+groqModels[groqModel]+'): '+error.detail);
          throw error;
        }
        groqModel++;
        console.log('  Groq: el modelo '+groqModels[groqModel-1]+(error.daily?' agotó su cupo diario':' no está disponible ('+(error.detail||error.status)+')')+'; se sigue con '+groqModels[groqModel]+'.');
      }
    }
  }
  async function askGroqModel(model,system,user,signal){
    const estimate=Math.ceil((system.length+user.length)/3.2)+3000;
    for(;;){
      const now=Date.now();
      while(sent.length&&now-sent[0].at>60000) sent.shift();
      const used=sent.reduce((total,row)=>total+row.tokens,0),last=sent.at(-1)?.at||0;
      if((!sent.length||used+estimate<=groqPace)&&now-last>=7000) break;
      await pause(Math.max(1000,sent.length&&used+estimate>groqPace?sent[0].at+60000-now:last+7000-now),signal);
    }
    sent.push({at:Date.now(),tokens:estimate});
    const result=await send('Groq','https://api.groq.com/openai/v1/chat/completions',{
      method:'POST',headers:{Authorization:'Bearer '+groqKey,'Content-Type':'application/json'},
      body:JSON.stringify({model,max_completion_tokens:4000,
        ...(/gpt-oss/.test(model)?{reasoning_effort:env.GROQ_ANALYSIS_EFFORT||'low'}:/qwen/.test(model)?{reasoning_format:'hidden'}:{}),temperature:0.2,response_format:{type:'json_object'},
        messages:[{role:'system',content:system},{role:'user',content:user}]})
    },signal,fetcher,patience);
    const choice=result.choices?.[0],content=choice?.finish_reason==='stop'?choice.message?.content:null;
    if(!content) throw new JobError('Groq no terminó de responder esta pregunta ('+(choice?.finish_reason||'sin respuesta')+').',502);
    try{return JSON.parse(content);}
    catch{throw new JobError('Groq devolvió una respuesta sin formato válido.',502);}
  }
  // Agente de la segunda revisión: un turno de conversación con herramientas (el bucle está en second-pass.mjs).
  const agentReady=Boolean(env.ANTHROPIC_API_KEY?.trim())&&env.TESTGO_AGENT!=='off';
  async function converse({system,tools,messages},signal){
    const result=await send('Anthropic','https://api.anthropic.com/v1/messages',{
      method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2026-10-21','Content-Type':'application/json'},
      body:JSON.stringify({model:env.ANTHROPIC_REVIEW_MODEL||'claude-opus-5-5',max_tokens:16000,
        thinking:{type:'adaptive'},system,tools,messages})
    },signal,fetcher,patience);
    if(result.stop_reason==='refusal') throw new JobError('El agente de revisión declinó continuar con este simulacro.',502);
    if(!Array.isArray(result.content)) throw new JobError('El agente de revisión devolvió una respuesta ilegible.',502);
    return result;
  }
  return {...config,ready:transcriptionReady&&analysisReady,transcriptionReady,analysisReady,agentReady,converse,
    localAudio:Boolean(local),prepare:local?.prepare,speech:local?.speech||speech,structure,
    // Tramos simultáneos: en la nube varios a la vez; en la PC según los núcleos.
    agentOnImport:env.TESTGO_AGENT_ON_IMPORT!=='off',suggestKeys:env.TESTGO_CLAVE_SUGERIDA!=='off',
    groqKeys:groqKey&&env.TESTGO_CLAVE_GROQ!=='off'?askGroq:null,
    concurrency:local?local.concurrency:Math.max(1,Math.min(8,Number(env.TRANSCRIPTION_CONCURRENCY)||4))};
}
