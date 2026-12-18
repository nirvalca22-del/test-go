import test from 'node:test';
import assert from 'node:assert/strict';
import {snapClip,snapClips} from '../server/cortes.mjs';
import {numberedPackages} from '../server/drive-numerado.mjs';
import {createProviders} from '../server/providers.mjs';

const w=(start,end,text)=>({start,end,text});

test('el corte empieza en la pausa antes de la primera palabra y termina tras la última, sin pisar la siguiente pregunta',()=>{
  const words=[w(8,8.4,'cierre'),w(8.4,9,'anterior.'),w(10.2,10.6,'Pregunta'),w(10.6,11,'cinco.'),
    w(11,30,'explicación'),w(30,30.5,'final.'),w(30.9,31.3,'Pregunta'),w(31.3,31.8,'seis.'),w(31.8,50,'otra')];
  const [first,second]=snapClips([{start:10.5,end:30.7},{start:31,end:50}],words,60);
  assert.equal(first.start,9.85);
  assert.ok(first.end>30.5&&first.end<30.9,'termina en la pausa, antes de «Pregunta seis»: '+first.end);
  assert.ok(second.start>=first.end);
});

test('sin tiempos por palabra el corte queda como estaba',()=>{
  assert.deepEqual(snapClip({start:5,end:20},[]),{start:5,end:20});
});

test('agrupa los archivos sueltos de Drive por su número, aunque dos simulacros compartan fecha',()=>{
  const files=[
    {id:'a',name:'1) RESOLUCIÓN SIMULACRO ESPECIALIDAD PENAL (25-01-25).mp4'},
    {id:'b',name:'1) RESOLUCIÓN SIMULACRO ESPECIALIDAD PENAL (25-01-25) PREG.pdf'},
    {id:'c',name:'9) RESOLUCIÓN SIMULACRO TEMAS GENERALES (25-01-25).mp4'},
    {id:'d',name:'9) RESOLUCIÓN SIMULACRO TEMAS GENERALES (25-01-25) PREG.pdf'},
    {id:'e',name:'9) RESOLUCIÓN SIMULACRO TEMAS GENERALES (25-01-25) PPT 2.pdf'},
    {id:'f',name:'9) RESOLUCIÓN SIMULACRO TEMAS GENERALES (25-01-25) PPT 1.pdf'}
  ];
  const {packages,incomplete,loose}=numberedPackages(files);
  assert.deepEqual(packages.map(p=>p.number),[1,9]);
  assert.equal(packages[1].media.id,'c');
  assert.equal(packages[1].questionnaire.id,'d');
  assert.deepEqual(packages[1].presentations.map(p=>p.id),['f','e']);
  assert.deepEqual([incomplete.length,loose.length],[0,0]);
});

test('el ranking leído con IA solo acepta nombres que se oyen en el cierre',async()=>{
  const {rankingWithAI}=await import('../server/ranking-ia.mjs');
  const transcript=[w(0,600,'clase'),w(3000,3005,'Vamos con el ranking del simulacro.'),
    w(3005,3010,'En primer lugar la doctora Rosa Quispe con diecisiete aciertos.'),
    w(3010,3015,'Segundo lugar, Jorge Huamán, dieciséis.'),w(3015,3030,'Gracias a todos.')];
  const ask=async()=>({puestos:[{puesto:1,nombre:'Rosa Quispe',aciertos:17,nota:null,inicio:3005},
    {puesto:2,nombre:'Jorge Huamán',aciertos:16,nota:null,inicio:3010},{puesto:3,nombre:'Pedro Inventado',aciertos:15,nota:null,inicio:3012}]});
  const rank=await rankingWithAI({transcript,words:[],duration:3030,questionCount:20,current:null,ask});
  assert.deepEqual(rank.entries.map(e=>[e.place,e.name,e.score]),[[1,'Rosa Quispe',17],[2,'Jorge Huamán',16]]);
  assert.equal(rank.at,3000);
  assert.equal(rank.end,3015);
});

test('une los tramos de Whisper, usa la hora DTW de cada palabra y quita bucles de repetición',async()=>{
  const {wordsWithDtw,mergeChunks,hasLoop,parseNumbers,vocabulary}=await import('../scripts/alta-calidad.mjs');
  const result={transcription:[{offsets:{from:1000,to:3000},text:' Pregunta uno',tokens:[
    {text:' Pregunta',offsets:{from:1000,to:1600},t_dtw:120},{text:' uno',offsets:{from:1600,to:3000},t_dtw:190}]}]};
  const {words}=wordsWithDtw(result);
  assert.deepEqual(words.map(x=>[x.text,x.start]),[['Pregunta',1.2],['uno',1.9]]);
  assert.ok(words[0].end<=1.9);
  const loop=[1,2,3,4].map(i=>({start:i,end:i+1,text:'Gracias.'}));
  assert.equal(hasLoop(loop),true);
  const merged=mergeChunks([{index:1,segments:[w(905,910,'b')],words:[]},{index:0,segments:[...loop,w(10,12,'a')],words:[]}]);
  assert.deepEqual(merged.segments.map(s=>s.text),['Gracias.','Gracias.','Gracias.','a','b']);
  assert.deepEqual(parseNumbers('1, 3-5'),[1,3,4,5]);
  assert.match(vocabulary('prescripción prescripción tentativa tentativa','Especialidad Penal'),/Especialidad Penal.*prescripción/);
});

test('el ranking acepta empates y apellidos que la IA corrigió en una letra, pero no nombres que no se oyen',async()=>{
  const {validRanking}=await import('../server/ranking-ia.mjs');
  const rows=[
    {start:100,end:110,text:'hay una persona que se ha sacado 20, que es la doctora Jessica Yabunake.'},
    {start:110,end:118,text:'el segundo puesto está la doctora Esmeralda Aguirre, con 15. En tercer puesto está la'},
    {start:118,end:125,text:'doctora flor herrera y gina arcana con 14'}];
  const answer={puestos:[
    {puesto:1,nombre:'Jessica Yabunaka',nota:20,inicio:100},
    {puesto:2,nombre:'Esmeralda Aguirre',nota:15,inicio:110},
    {puesto:3,nombre:'Flor Herrera',nota:14,inicio:118},
    {puesto:3,nombre:'Gina Arcana',nota:14,inicio:118},
    {puesto:4,nombre:'Pedro Inventado',nota:13,inicio:120}]};
  const entries=validRanking(answer,rows,20);
  assert.deepEqual(entries.map(e=>[e.place,e.name]),[[1,'Jessica Yabunaka'],[2,'Esmeralda Aguirre'],[3,'Flor Herrera'],[3,'Gina Arcana']]);
});

test('la clave escrita en la diapositiva y el repaso final ganan a una letra suelta dicha al descartar',async()=>{
  const {crossCheck}=await import('../server/second-pass.mjs');
  const questions=[{id:8,enunciado:'Establezca qué afirmación no corresponde',respuesta_correcta:'A',
    alternativas:['A','B','C','D'].map(letra=>({letra,texto:'Afirmación '+letra}))}];
  const sources={8:{keySlide:49}};
  const transcript=[{start:0,end:20,text:'Pregunta 8. La D sería incorrecta, la respuesta es la D.'}];
  const out=crossCheck({questions,sources,transcript,recap:{keys:new Map([[8,{answer:'a'}]])}});
  assert.deepEqual(out.conflicts,[]);
  assert.deepEqual(out.key,[8]);
});

test('el ranking se busca donde se leen los resultados, aunque sea a mitad de clase, y no en «en primer lugar»',async()=>{
  const {closingWindows,validRanking}=await import('../server/ranking-ia.mjs');
  const filler=Array.from({length:400},(_,i)=>({start:i*20,end:i*20+19,text:'explicación del caso número '+i}));
  filler[250]={start:5000,end:5019,text:'en primer lugar, le corresponde al Ministerio Público, en segundo lugar al juez'};
  filler[150]={start:3000,end:3019,text:'Vamos a ver los resultados. La doctora Melina Miguel tiene 20, el doctor Ronnie Chamorro tiene 19.'};
  filler[151]={start:3020,end:3039,text:'Ellos ocupan el primer puesto la doctora Melina con 20. El segundo puesto el doctor Ronnie con 19.'};
  filler[152]={start:3040,end:3059,text:'En tercer puesto tenemos al doctor Alex Mesa y Néstor Zúñiga con 18. Felicitaciones.'};
  const windows=closingWindows(filler,8000);
  assert.ok(windows[0][0].start<=3000&&windows[0].at(-1).end>=3059);
  const rows=windows[0];
  const answer={puestos:[
    {puesto:1,nombre:'Melina',nota:20,inicio:3020},
    {puesto:1,nombre:'Melina Miguel',nota:20,inicio:3000},
    {puesto:2,nombre:'Ronnie',nota:19,inicio:3020},
    {puesto:3,nombre:'Alex Mesa y Néstor Zúñiga',nota:18,inicio:3040},
    {puesto:4,nombre:'tenía',aciertos:17,inicio:3000}]};
  assert.deepEqual(validRanking(answer,rows,20).map(e=>[e.place,e.name]),
    [[1,'Melina Miguel'],[2,'Ronnie Chamorro'],[3,'Alex Mesa'],[3,'Néstor Zúñiga']]);
});

test('se quitan las frases que Whisper inventa en los silencios',async()=>{
  const {mergeChunks}=await import('../scripts/alta-calidad.mjs');
  const merged=mergeChunks([{index:0,segments:[{start:0,end:5,text:'Gracias, doctores.'},{start:30,end:40,text:' CC por Antarctica Films Argentina'}],
    words:[{start:1,end:2,word:'Gracias'},{start:31,end:32,word:'CC'}]}]);
  assert.deepEqual(merged.segments.map(s=>s.text),['Gracias, doctores.']);
  assert.equal(merged.words.length,1);
});

test('la IA ubica las preguntas que el docente no numera, solo en líneas que existen y en orden',async()=>{
  const {locateWithAI}=await import('../server/second-pass.mjs');
  const alt=letters=>letters.map(letra=>({letra,texto:'opción '+letra}));
  const questions=[
    {id:1,enunciado:'Sobre la prescripción adquisitiva de dominio',alternativas:alt(['A','B']),respuesta_correcta:'A',audio_inicio_segundos:0,audio_fin_segundos:100},
    {id:2,enunciado:'Sobre el contrato de arrendamiento y la cesión de posición contractual',alternativas:alt(['A','B']),respuesta_correcta:''},
    {id:3,enunciado:'Sobre la nulidad del acto jurídico por simulación absoluta',alternativas:alt(['A','B']),respuesta_correcta:''},
    {id:4,enunciado:'Sobre la rebeldía procesal',alternativas:alt(['A','B']),respuesta_correcta:'B',audio_inicio_segundos:400,audio_fin_segundos:500}];
  const transcript=[
    {start:100,end:110,text:'Siguiente. Arrendamiento y cesión de posición contractual, el arrendatario sale.'},
    {start:110,end:200,text:'En la cesión de posición contractual ingresa otro arrendamiento, la respuesta es la B.'},
    {start:200,end:210,text:'Siguiente caso, simulación absoluta y nulidad del acto jurídico.'},
    {start:210,end:390,text:'La simulación absoluta es causal de nulidad del acto jurídico.'}];
  const sources={1:{transcript:'x'},4:{transcript:'y'}};
  const ask=async()=>({preguntas:[
    {id:2,inicio:100,cita:'Siguiente. Arrendamiento y cesión de posición',clave:'B'},
    {id:3,inicio:999,cita:'inventada',clave:'A'}]});
  const done=await locateWithAI({questions,sources,transcript,duration:600,providers:{groqKeys:ask}});
  assert.deepEqual(done.audio,[2]);
  assert.deepEqual([questions[1].audio_inicio_segundos,questions[1].audio_fin_segundos],[100,390]);
  assert.equal(questions[1].respuesta_correcta,'B');
  assert.equal(questions[2].audio_inicio_segundos,undefined);
});

test('si la pregunta anterior se tragó la explicación, la IA busca dentro de ella y la recorta',async()=>{
  const {locateWithAI}=await import('../server/second-pass.mjs');
  const alt=letters=>letters.map(letra=>({letra,texto:'opción '+letra}));
  const questions=[
    {id:1,enunciado:'Sobre la prescripción adquisitiva de dominio',alternativas:alt(['A','B']),respuesta_correcta:'A',audio_inicio_segundos:0,audio_fin_segundos:395},
    {id:2,enunciado:'Sobre el contrato de arrendamiento y la cesión de posición contractual',alternativas:alt(['A','B']),respuesta_correcta:'',audio_inicio_segundos:395,audio_fin_segundos:400},
    {id:3,enunciado:'Sobre la rebeldía procesal',alternativas:alt(['A','B']),respuesta_correcta:'B',audio_inicio_segundos:400,audio_fin_segundos:500}];
  const transcript=[
    {start:0,end:100,text:'La prescripción adquisitiva de dominio exige posesión continua.'},
    {start:100,end:110,text:'Siguiente. Arrendamiento y cesión de posición contractual, el arrendatario sale.'},
    {start:110,end:390,text:'En la cesión de posición contractual ingresa otro arrendamiento, la respuesta es la B.'},
    {start:390,end:400,text:'Pregunta dos, ya la vimos.'}];
  const sources={1:{transcript:'x',origin:'recording',audioRange:{start:0,end:395}},2:{transcript:'z',audioRange:{start:395,end:400}},3:{transcript:'y'}};
  const ask=async()=>({preguntas:[{id:2,inicio:100,cita:'Siguiente. Arrendamiento y cesión de posición',clave:'B'}]});
  await locateWithAI({questions,sources,transcript,duration:600,providers:{groqKeys:ask}});
  assert.deepEqual([questions[1].audio_inicio_segundos,questions[1].audio_fin_segundos],[100,400]);
  assert.equal(questions[0].audio_fin_segundos,100);
  assert.equal(sources[1].transcript,'La prescripción adquisitiva de dominio exige posesión continua.');
  assert.match(sources[2].transcript,/cesión de posición/);
});

test('si Groq agota el cupo diario de un modelo, sigue con el siguiente modelo gratuito sin esperar', async()=>{
  const models=[];
  const fetcher=async(url,options)=>{
    const body=JSON.parse(options.body);models.push(body);
    if(body.model==='openai/gpt-oss-120b') return new Response(JSON.stringify({error:{message:'Rate limit reached for model `openai/gpt-oss-120b` on tokens per day (TPD): Limit 200000, Used 199000'}}),{status:429,headers:{'retry-after':'900'}});
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]}),{status:200});
  };
  const providers=createProviders({GROQ_API_KEY:'gsk_prueba',TESTGO_GROQ_FICHAS_MINUTO:'1000000'},fetcher);
  const started=Date.now();
  assert.deepEqual(await providers.groqKeys('s','u'),{ok:true});
  assert.ok(Date.now()-started<9000); // solo la pausa normal de 7 s entre consultas, no la espera del cupo
  assert.deepEqual(models.map(m=>m.model),['openai/gpt-oss-120b','openai/gpt-oss-20b']);
  assert.equal(models[1].reasoning_effort,'low');
  // Las consultas siguientes van directo al modelo de reserva.
  assert.deepEqual(await providers.groqKeys('s','u'),{ok:true});
  assert.equal(models.at(-1).model,'openai/gpt-oss-20b');
});

test('un modelo de reserva que Groq rechaza se salta y se usa el siguiente', async()=>{
  const models=[];
  const fetcher=async(url,options)=>{
    const body=JSON.parse(options.body);models.push(body);
    if(body.model==='openai/gpt-oss-120b') return new Response(JSON.stringify({error:{message:'Rate limit reached on requests per day (RPD)'}}),{status:429});
    if(body.model==='openai/gpt-oss-20b') return new Response(JSON.stringify({error:{message:'The model has been decommissioned'}}),{status:400});
    return new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:'{"ok":2}'}}]}),{status:200});
  };
  const providers=createProviders({GROQ_API_KEY:'gsk_prueba',TESTGO_GROQ_FICHAS_MINUTO:'1000000'},fetcher);
  assert.deepEqual(await providers.groqKeys('s','u'),{ok:2});
  assert.deepEqual(models.map(m=>m.model),['openai/gpt-oss-120b','openai/gpt-oss-20b','qwen/qwen3.8-27b']);
  assert.equal(models[2].reasoning_format,'hidden');
  assert.equal('reasoning_effort' in models[2],false);
});

test('la publicación no reemplaza un simulacro por otro con menos claves o cortes', async()=>{
  const {quality}=await import('../scripts/alta-calidad.mjs');
  const sim=(keys,cuts)=>({exam:{preguntas:[1,2,3].map(id=>({id,respuesta_correcta:id<=keys?'A':null}))},
    sources:Object.fromEntries([1,2,3].map(id=>[id,id<=cuts?{audioRange:{start:0,end:40}}:{}]))});
  assert.deepEqual(quality(sim(3,2)),{keys:3,cuts:2});
  assert.deepEqual(quality(null),{keys:0,cuts:0});
});
