import test from 'node:test';
import assert from 'node:assert/strict';
import {questionsFromPdf,splitTrailingNote,withSlideNotes} from '../server/documents.mjs';
import {predictGaps,searchGaps,crossCheck,agentReview,secondReview} from '../server/second-pass.mjs';
import {evidenceStatus} from '../server/review.mjs';

const option=(letra,texto)=>({letra,texto});
const question=(id,enunciado,texts,key='')=>({id,enunciado,alternativas:texts.map((t,i)=>option('ABCD'[i],t)),
  respuesta_correcta:key,explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null});

test('el sustento de la diapositiva no se pega a la última alternativa', ()=>{
  const pages=[
    '1. En el artículo 2 inciso 24 se establece la garantía de:\nA) Ley escrita.\nB) Ley estricta.\nC) Ley previa.\nD) Ley cierta.\nDERIVACIONES DEL PRINCIPIO DE LEGALIDAD\n• No se apliquen normas vagas\na) Ley penal en blanco\ne) Otra derivación',
    '2. NO es una característica del informe policial:\nA) Contiene los actos.\nB) Contiene la calificación.\nC) Se emiten conclusiones.\nD) Es vinculante para el fiscal.',
    'Resultado de la investigación preliminar (Art. 331.1) Debe remitirse dentro del plazo'
  ];
  const [q1,q2]=questionsFromPdf(pages);
  assert.equal(q1.alternativas.length,4);
  assert.equal(q1.alternativas[3].texto,'Ley cierta.');
  assert.match(q1.nota,/^DERIVACIONES DEL PRINCIPIO/);
  assert.match(q1.nota,/e\) Otra derivación/);
  assert.equal(q2.alternativas[3].texto,'Es vinculante para el fiscal.');
  assert.match(q2.nota,/^Resultado de la investigación/);
  // Alternativas normales no se tocan.
  assert.equal(splitTrailingNote(question(3,'x',['a','b','c','Sí, considerando un determinado porcentaje.'])),null);
  // Simulacros ya guardados se corrigen al leerlos.
  const row={exam:{preguntas:[question(1,'x',['a','b','c','Incorrecto, puesto que la actividad implica riesgos. ADECUACIÓN SOCIAL Comprende: permitida ex ante'])]},sources:{}};
  const fixed=withSlideNotes(row);
  assert.equal(fixed.exam.preguntas[0].alternativas[3].texto,'Incorrecto, puesto que la actividad implica riesgos.');
  assert.match(fixed.sources[1].pdfNote,/^ADECUACIÓN SOCIAL/);
  const manual={...row,sources:{1:{manual:{fields:['alternativas']}}}};
  assert.equal(withSlideNotes(manual),manual);
});

const transcript=[
  {start:0,end:30,text:'Pregunta uno sobre el principio de legalidad y la garantía de ley cierta.'},
  {start:30,end:90,text:'La respuesta correcta es la d, ley cierta, porque exige tipos penales precisos.'},
  {start:100,end:140,text:'Vamos con la segunda: comensales con lesiones graves por alimentos en mal estado en un restaurante.'},
  {start:140,end:200,text:'El cocinero invoca riesgo permitido. Imputación objetiva y adecuación social de la actividad.'},
  {start:200,end:260,text:'La respuesta correcta es la d, porque utilizar alimentos en mal estado no es un riesgo permitido.'},
  {start:270,end:300,text:'Tercera pregunta: informe policial y sus características según las reformas.'},
  {start:300,end:360,text:'La clave es la d, el informe policial no es vinculante para el fiscal.'}
];
const bank=()=>[
  question(1,'En el artículo 2 inciso 24 el principio de legalidad expresa la garantía de:',['Ley escrita.','Ley estricta.','Ley previa.','Ley cierta.'],'D'),
  question(2,'Comensales con lesiones graves por alimentos en mal estado en un restaurante; el cocinero alega riesgo permitido:',
    ['Correcto, toda actividad es peligrosa.','Incorrecto, la cocina siempre es desaprobada.','Correcto, la actividad es lícita.','Incorrecto, utilizar alimentos en mal estado no es riesgo permitido.']),
  question(3,'NO es una característica del informe policial según las reformas:',['Contiene los actos.','Contiene la calificación.','Se emiten conclusiones.','Es vinculante para el fiscal.'],'D')
];

test('la pasada predictiva completa una pregunta entre vecinas ya vinculadas', ()=>{
  const questions=bank();
  questions[0].audio_inicio_segundos=0;questions[0].audio_fin_segundos=95;
  questions[2].audio_inicio_segundos=265;questions[2].audio_fin_segundos=365;
  const sources={1:{transcript:'uno',audioRange:{start:0,end:95}},3:{transcript:'tres',audioRange:{start:265,end:365}}};
  const done=predictGaps({questions,sources,transcript,duration:400});
  assert.deepEqual(done,{text:[2],audio:[2],key:[2]});
  assert.equal(questions[1].respuesta_correcta,'D');
  assert.deepEqual(sources[2].audioRange,{start:95,end:265});
  assert.match(sources[2].transcript,/riesgo permitido/);
  assert.deepEqual(sources[2].estimated,['text','audio','key']);
});

test('el agente registra solo hallazgos verificables y respeta las vecinas', async()=>{
  const questions=bank();
  const sources={1:{transcript:'uno',audioRange:{start:0,end:95}},3:{transcript:'tres',audioRange:{start:265,end:365}}};
  questions[0].audio_inicio_segundos=0;questions[0].audio_fin_segundos=95;
  questions[2].audio_inicio_segundos=265;questions[2].audio_fin_segundos=365;
  const turns=[
    [{type:'tool_use',id:'t1',name:'ver_pregunta',input:{id:2}},{type:'tool_use',id:'t2',name:'buscar_en_clase',input:{consulta:'riesgo permitido alimentos'}}],
    [{type:'tool_use',id:'t3',name:'registrar_hallazgo',input:{id:2,clave:'D',inicio:100,fin:300,cita_literal:'utilizar alimentos en mal estado no es un riesgo permitido',sustento:'x',confianza:'alta'}}],
    [{type:'tool_use',id:'t4',name:'registrar_hallazgo',input:{id:2,clave:'D',inicio:100,fin:262,cita_literal:'esta frase no existe en la clase grabada',sustento:'x',confianza:'alta'}}],
    [{type:'tool_use',id:'t5',name:'registrar_hallazgo',input:{id:2,clave:'D',inicio:100,fin:262,cita_literal:'utilizar alimentos en mal estado no es un riesgo permitido',sustento:'El riesgo no está permitido.',confianza:'alta'}}],
    [{type:'text',text:'Listo.'}]
  ];
  const seen=[];
  const providers={agentReady:true,async converse({messages}){
    seen.push(messages.at(-1));
    const content=turns.shift();
    return {stop_reason:content.some(block=>block.type==='tool_use')?'tool_use':'end_turn',content};
  }};
  const {done}=await agentReview({questions,sources,transcript,missing:[2],duration:400,providers});
  const results=seen.slice(1).flatMap(message=>message.content.map(block=>block.content));
  assert.match(results[0],/"falta":\{"clave":true,"texto":true,"audio":true\}/);
  assert.match(results[1],/riesgo permitido/);
  assert.match(results[2],/se superpone con la pregunta 3/);
  assert.match(results[3],/no aparece literal/);
  assert.equal(results.length,4); // con todo registrado el agente se detiene sin más turnos
  assert.deepEqual(done,{text:[2],audio:[2],key:[2]});
  assert.equal(questions[1].respuesta_correcta,'D');
  assert.equal(sources[2].agent,'alta');
});

test('sin clave de API la segunda revisión explica cómo activar el agente', async()=>{
  const questions=bank();
  // Con la clase completa la búsqueda local basta; con una clase sin relación quedan pendientes.
  const full=await secondReview({questions,sources:{},transcript,slides:[],existing:null,recap:null,duration:400,providers:{agentReady:false},deep:true});
  assert.ok(full.notes.some(note=>/completó 1 claves, 3 textos y 3 audios/.test(note)),full.notes.join(' | '));
  const other=[{start:0,end:60,text:'Hoy hablaremos del calendario de clases y de la inscripción.'}];
  const {notes}=await secondReview({questions:bank(),sources:{},transcript:other,slides:[],existing:null,recap:null,duration:400,providers:{agentReady:false},deep:true});
  assert.ok(notes.some(note=>/ANTHROPIC_API_KEY/.test(note)));
});

test('la búsqueda minuciosa encuentra una pregunta sin vecinas vinculadas', ()=>{
  const questions=bank();
  const sources={};
  const done=searchGaps({questions,sources,transcript,duration:400});
  assert.ok(done.text.includes(2),'completa el texto de la pregunta 2');
  assert.match(sources[2].transcript,/alimentos en mal estado/);
  assert.equal(questions[1].respuesta_correcta,'D');
  assert.ok(sources[2].audioRange.start>=90&&sources[2].audioRange.start<=140);
  assert.ok(sources[2].audioRange.end<=275,'no invade la pregunta siguiente');
});

test('la verificación cruzada confirma lo que coincide y marca conflictos', ()=>{
  const questions=bank();
  questions[0].audio_inicio_segundos=0;questions[0].audio_fin_segundos=95;
  questions[2].audio_inicio_segundos=265;questions[2].audio_fin_segundos=365;questions[2].respuesta_correcta='A';
  const sources={
    1:{transcript:'Pregunta uno sobre el principio de legalidad y la garantía de ley cierta.',keySource:'pdf',estimated:['text']},
    3:{transcript:'Tercera pregunta: informe policial y sus características según las reformas.',keySource:'pdf'}
  };
  const result=crossCheck({questions,sources,transcript});
  assert.deepEqual(result.key,[1]);
  assert.deepEqual(result.conflicts,[3]);
  assert.equal(sources[1].estimated,undefined,'lo confirmado deja de ser estimado');
  const row={exam:{preguntas:questions},sources};
  assert.equal(evidenceStatus(row,questions[0]).key,'verificado');
  assert.equal(evidenceStatus(row,questions[0]).auto.key,true);
  assert.equal(evidenceStatus(row,questions[2]).key,'automatico');
  assert.deepEqual(evidenceStatus(row,questions[2]).conflict.key,['A','D']);
});

// ── TEST-GO: que no queden preguntas pendientes ──────────────────────────────────────────────
import {suggestKeys} from '../server/second-pass.mjs';
import {JobError} from '../server/schema.mjs';

test('el agente trabaja en la primera importación, por grupos, y reintenta un límite de uso pasajero', async()=>{
  const many=Array.from({length:9},(_,i)=>question(i+1,'Pregunta sobre un tema distinto número '+(i+1),['uno','dos','tres','cuatro']));
  const other=[{start:0,end:60,text:'Hoy hablaremos del calendario de clases y de la inscripción.'}];
  const batches=[];let failed=false;
  const providers={agentReady:true,retryDelay:1,async converse({messages}){
    if(messages.length===1){
      if(!failed){failed=true;throw new JobError('Anthropic alcanzó su límite de uso o de facturación. Intenta más tarde.',503);}
      batches.push(messages[0].content.match(/Pregunta \d+/g));
    }
    return {stop_reason:'end_turn',content:[{type:'text',text:'Sin hallazgos.'}]};
  }};
  const {notes}=await secondReview({questions:many,sources:{},transcript:other,slides:[],existing:null,recap:null,duration:60,providers,deep:false});
  assert.equal(batches.length,3,'9 preguntas en grupos de 4');
  assert.deepEqual(batches.map(list=>list.length),[4,4,1]);
  assert.ok(!notes.some(note=>/límite/.test(note)),'el límite pasajero no queda como error');
});

test('las claves que nadie dijo se resuelven por análisis jurídico y quedan marcadas', async()=>{
  const questions=bank();
  questions[0].respuesta_correcta='';
  const sources={};
  let asked='';
  const providers={analysisReady:true,async structure(system,text,signal,{schema}){
    asked=text;
    assert.equal(schema.required[0],'claves');
    return {claves:[{id:1,clave:'D',sustento:'Art. 2.24.d de la Constitución: ley cierta.',confianza:'alta'},
      {id:2,clave:'D',sustento:'No es riesgo permitido.',confianza:'baja'},{id:9,clave:'A',sustento:'x',confianza:'alta'}]};
  }};
  const done=await suggestKeys({questions,sources,providers});
  assert.deepEqual(done,[1]);
  assert.match(asked,/Pregunta 1/);
  assert.doesNotMatch(asked,/Pregunta 3/,'no pregunta lo que ya tiene clave');
  assert.equal(questions[0].respuesta_correcta,'D');
  assert.equal(sources[1].keySource,'analisis');
  assert.deepEqual(sources[1].estimated,['key']);
  assert.equal(questions[1].respuesta_correcta,'','la confianza baja no se usa');
  assert.equal(evidenceStatus({sources,exam:{preguntas:questions}},questions[0]).key,'automatico');
});

test('un hallazgo del agente con confianza alta queda confirmado sin pedir validación', ()=>{
  const questions=bank();
  questions[1].respuesta_correcta='D';questions[1].audio_inicio_segundos=100;questions[1].audio_fin_segundos=262;
  const sources={2:{transcript:'Texto que no repite palabras',audioRange:{start:100,end:262},keySource:'explicacion',agent:'alta',estimated:['text','audio','key']}};
  crossCheck({questions,sources,transcript});
  assert.equal(sources[2].estimated,undefined);
  assert.equal(evidenceStatus({sources,exam:{preguntas:questions}},questions[1]).key,'verificado');
});

test('sin Anthropic, Groq sugiere las claves que faltan una por una, con el extracto de la clase', async () => {
  const questions=[
    {id:1,enunciado:'¿Cuál es el plazo de prescripción de la acción penal ordinaria?',alternativas:[{letra:'A',texto:'Igual al máximo de la pena'},{letra:'B',texto:'Diez años'}],respuesta_correcta:'',explicacion_detallada:''},
    {id:2,enunciado:'Pregunta con clave',alternativas:[{letra:'A',texto:'x'},{letra:'B',texto:'y'}],respuesta_correcta:'A',explicacion_detallada:''},
    {id:3,enunciado:'Pregunta dudosa',alternativas:[{letra:'A',texto:'x'},{letra:'B',texto:'y'}],respuesta_correcta:'',explicacion_detallada:''}
  ];
  const transcript=[{start:100,end:110,text:'hablemos de la prescripción de la acción penal ordinaria, el plazo es igual al máximo de la pena'}];
  const asked=[];
  const providers={analysisReady:false,groqKeys:async(system,user)=>{
    asked.push(user);
    return user.includes('Pregunta 1')?{clave:'a',sustento:'Artículo 80 del Código Penal.',confianza:'alta'}:{clave:'B',sustento:'',confianza:'baja'};
  }};
  const sources={};
  const done=await suggestKeys({questions,sources,providers,transcript});
  assert.deepEqual(done,[1]);
  assert.equal(asked.length,2);
  assert.match(asked[0],/Extracto de la clase[\s\S]*máximo de la pena/);
  assert.equal(questions[0].respuesta_correcta,'A');
  assert.equal(sources[1].keySource,'analisis');
  assert.equal(sources[1].aiKey.proveedor,'groq');
  assert.equal(questions[2].respuesta_correcta,'');
});

test('la clave de Groq pegada con saltos de línea o texto de más queda limpia', async()=>{
  const {cleanKey}=await import('../server/providers.mjs');
  assert.equal(cleanKey('  gsk_ABC123def\n'),'gsk_ABC123def');
  assert.equal(cleanKey('GROQ_API_KEY=gsk_ABC123\r\ngsk_ABC123'),'gsk_ABC123');
  assert.equal(cleanKey('Mi clave: gsk_Xy9 '),'gsk_Xy9');
  assert.equal(cleanKey('sk-ant \u200babc\n'),'sk-antabc');
  assert.equal(cleanKey(undefined),'');
});

test('el caso va al enunciado de las preguntas que lo usan y no a la alternativa D anterior', ()=>{
  const pages=[
    'www.egacal.edu.pe\nPágina\n1\nCASO\nJuan demanda a Pedro\npor una deuda.\n1. En este caso:\na) Uno.\nb) Dos.\nc) Tres.\nd) Cuatro.\n2. En lo que concierne al monto:\na) Uno.\nb) Dos.\nESPECIALIDAD CIVIL',
    'www.egacal.edu.pe\nPágina\n2\nc) Tres.\nd) Cuatro final.\nCASO:\nAna vende un auto.\n3. Ante ello:\na) A.\nb) B.\nc) C.\nd) D.\n4. En relación a la acción pauliana. Señale:\na) A.\nb) B.\nc) C.\nd) D.\nGUIDO AGUILA GRADOS\n5. Según el caso anterior:\na) A.\nb) B.\nc) C.\nd) D.'
  ];
  const q=questionsFromPdf(pages);
  assert.equal(q[0].enunciado,'CASO: Juan demanda a Pedro por una deuda.\n\nEn este caso:');
  assert.equal(q[1].enunciado,'CASO: Juan demanda a Pedro por una deuda.\n\nEn lo que concierne al monto:');
  assert.equal(q[1].alternativas[1].texto,'Dos.');
  assert.equal(q[1].alternativas[3].texto,'Cuatro final.');
  assert.equal(q[2].enunciado,'CASO: Ana vende un auto.\n\nAnte ello:');
  assert.equal(q[3].enunciado,'En relación a la acción pauliana. Señale:');
  assert.equal(q[3].alternativas[3].texto,'D.');
  assert.equal(q[4].enunciado,'Según el caso anterior:');
});

test('en «relacione» la lista A-D va al enunciado y las alternativas son a)-d)', ()=>{
  const [q]=questionsFromPdf(['4. Relacione correctamente:\nI. Uno.\nII. Dos.\nA. Proceso de Amparo.\nB. Proceso de Cumplimiento.\nC. Habeas Data.\nD. Habeas Corpus.\na) IA – IIB.\nb) IB – IIA.\nc) IC – IID.\nd) ID – IIC.']);
  assert.equal(q.enunciado,'Relacione correctamente:\n\nI. Uno.\nII. Dos.\n\nA. Proceso de Amparo.\nB. Proceso de Cumplimiento.\nC. Habeas Data.\nD. Habeas Corpus.');
  assert.deepEqual(q.alternativas.map(a=>a.letra+') '+a.texto),['A) IA – IIB.','B) IB – IIA.','C) IC – IID.','D) ID – IIC.']);
  assert.ok(q.alternativas.every(a=>!('style' in a)));
});
