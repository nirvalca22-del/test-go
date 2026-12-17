import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {enrichPdf,rankingFromClosing} from '../server/enrichment.mjs';
import {createRepository} from '../server/repository.mjs';
import {fromMarkdown} from '../server/transcript.mjs';

const questions=()=>[
  {id:1,enunciado:'La intervención en la ejecución del delito determina la coautoría.',
    alternativas:[{letra:'A',texto:'Ejecución del delito'},{letra:'B',texto:'Agotamiento material'}],respuesta_correcta:''},
  {id:2,enunciado:'La caducidad determina la conclusión del procedimiento sancionador.',
    alternativas:[{letra:'A',texto:'Prescripción de la acción'},{letra:'B',texto:'Caducidad del procedimiento'}],respuesta_correcta:''}
];
const row=(start,end,text)=>({start,end,text});
const transcript=[
  row(3,8,'Pregunta uno. La intervención en la ejecución del delito determina la coautoría.'),
  row(9,15,'La respuesta correcta es A, ejecución del delito, porque los coautores intervienen conjuntamente en la fase ejecutiva.'),
  row(16,22,'La intervención conjunta muestra el control compartido de la ejecución del delito y permite atribuir el resultado.'),
  row(30,36,'Pregunta dos. La caducidad determina la conclusión del procedimiento sancionador.'),
  row(37,46,'La respuesta correcta es B, caducidad del procedimiento, porque termina el procedimiento sancionador al concluir el plazo.'),
  row(40+10,56,'La caducidad afecta al procedimiento sancionador y determina la conclusión del trámite.'),
  row(140,151,'Repaso de claves. Pregunta uno, respuesta A. Pregunta dos, respuesta B.'),
  row(160,170,'Ranking. Primer puesto: Rosa Torres con 2 respuestas correctas. Segundo puesto: Jorge León con 1 respuesta correcta.')
];

test('las dos soluciones obtienen clave, voz de la clase y recorte desde el número sin usar el repaso como sustento',async()=>{
  const qs=questions();
  const {sources,recap}=await enrichPdf(qs,[],transcript,9000,{ready:false});
  assert.deepEqual(qs.map(q=>q.respuesta_correcta),['A','B']);
  assert.deepEqual(qs.map(q=>q.audio_inicio_segundos),[3,30]);
  assert.ok(qs[0].audio_fin_segundos<=30);
  assert.match(sources[1].transcript,/Pregunta uno.*porque/);
  assert.doesNotMatch(sources[2].transcript,/Repaso de claves/);
  assert.deepEqual(rankingFromClosing(transcript,2,9000,recap).entries.map(q=>q.score),[2,1]);
});

test('un reproceso conserva la identificación, el intento y los extremos de audio ya guardados',async()=>{
  const root=await mkdtemp(join(tmpdir(),'sgo-repair-'));
  try{
    const repo=createRepository(root),id='a4b37550-164e-4bd6-acde-d9df4d2f069c';
    const qs=questions();
    Object.assign(qs[0],{respuesta_correcta:'A',audio_inicio_segundos:3,audio_fin_segundos:20,explicacion_detallada:'Sustento revisado.'});
    await repo.publish({id,group:'diario',paths:{}},{exam:{titulo_simulacro:'Clase guardada',preguntas:qs},duration:80,markdown:'# original'});
    const profile={login:'invitado',id:'invitado'},attempt='ab17021b-80b5-46b3-a90a-eff738cdbe2e';
    await repo.saveProgress(profile,id,{attempt,answers:{1:'A'},confirmed:[1]});
    await repo.saveProgress(profile,id,{attempt,answers:{1:'B'}});
    const newer=questions();
    Object.assign(newer[0],{respuesta_correcta:'A',audio_inicio_segundos:4,audio_fin_segundos:24});
    Object.assign(newer[1],{respuesta_correcta:'B',audio_inicio_segundos:40,audio_fin_segundos:62});
    const repaired=await repo.repair(id,{exam:{preguntas:newer},markdown:'# nueva transcripción'});
    assert.equal(repaired.exam.preguntas[0].explicacion_detallada,'Sustento revisado.');
    assert.deepEqual(repaired.exam.preguntas.map(q=>[q.audio_inicio_segundos,q.audio_fin_segundos]),[[3,20],[40,62]]);
    assert.deepEqual((await repo.getProgress(profile,id)).draft.answers,{'1':'A'});
    assert.deepEqual((await repo.getProgress(profile,id)).draft.confirmed,[1]);
    assert.equal(await readFile(join(repo.examDir(id),'fuentes.md'),'utf8'),'# nueva transcripción');
  }finally{await rm(root,{recursive:true,force:true});}
});

test('reutiliza las marcas de un Markdown anterior sin incorporar otros apartados',()=>{
  assert.deepEqual(fromMarkdown('# Fuentes\n\n## Clase transcrita\n\n- **3.00–8.00 s** Pregunta uno.\n\n## Diapositiva 1\n- **9.00–10.00 s** Texto de diapositiva.',20),
    [row(3,8,'Pregunta uno.')]);
});

test('combina marcas aportadas y tramos transcritos sin volver a procesar un audio cubierto',async()=>{
  const {transcribeAudio}=await import('../server/transcript.mjs');
  const provided=fromMarkdown('[00:00] Pregunta uno.\n[00:08] La respuesta es A.',20);
  assert.deepEqual(provided,[row(0,8,'Pregunta uno.'),row(8,20,'La respuesta es A.')]);
  const result=await transcribeAudio('no-se-lee.mp3',45,'sin-directorio',{
    ready:true, speech(){assert.fail('La combinación de fuentes ya cubre la grabación');}
  },()=>{},undefined,[row(0,7,'Texto anterior descartado'),row(20,45,'Tramo final de la clase')],{provided});
  assert.deepEqual(result.segments,[...provided,row(20,45,'Tramo final de la clase')]);
  assert.deepEqual(result.gaps,[]);
});

test('conserva los recortes de todos los anuncios aunque solo uno tenga tiempo por palabra',async()=>{
  const qs=questions();
  const words=[
    row(3.5,3.7,'Pregunta'),row(3.7,4,'uno.'),
    row(4,4.3,'La'),row(4.3,4.6,'intervención'),row(4.6,4.8,'en'),
    row(4.8,4.9,'la'),row(4.9,5.3,'ejecución'),row(5.3,5.5,'del'),row(5.5,6,'delito'),
    row(6,7,'determina'),row(7,8,'la coautoría.')
  ];
  await enrichPdf(qs,[],transcript,175,{ready:false},undefined,{words});
  // El corte con tiempo por palabra empieza en la pausa justo antes de «Pregunta» (0,35 s de aire).
  assert.deepEqual(qs.map(q=>q.audio_inicio_segundos),[3.15,30]);
});

test('lee nombres y notas del cierre cuando la docente dicta puntos sin número de aciertos',()=>{
  const rank=rankingFromClosing([
    row(3370,3375,'Ranking de la docente. Primer puesto: Rosa Torres con nota diecinueve.'),
    row(3375,3381,'Puesto dos: Jorge León con nota de 18,5.'),
    row(3382,3388,'Tercer lugar fue Ana Ríos, dieciocho puntos.')
  ],20,3400);
  assert.equal(rank.basis,'nota');
  assert.deepEqual(rank.entries.map(({place,name,points,score})=>[place,name,points,score]),[
    [1,'Rosa Torres',19,null],[2,'Jorge León',18.5,null],[3,'Ana Ríos',18,null]
  ]);
});

const oralRanking='¿cuál ha sido el resultado? Bueno, no han estado muy buenas, no han estado muy buenos los puntajes. El doctor, el doctor Yune, el doctor Mesa, tiene el primer puesto con 16. El doctor Colchado tiene 15, es el segundo puesto. El doctor Tapia';

test('recupera de la voz transcrita el nombre y la nota antes o después de indicar el puesto',()=>{
  const ranking=rankingFromClosing([
    row(4580,4586,oralRanking.split('El doctor Colchado')[0]),
    row(4586,4595,'El doctor Colchado'+oralRanking.split('El doctor Colchado')[1])
  ],20,4600);
  assert.deepEqual(ranking.entries.map(({place,name,points})=>[place,name,points]),[[1,'Mesa',16],[2,'Colchado',15]]);
  assert.equal(ranking.entries.some(entry=>/Yune|Tapia/.test(entry.name)),false);
});

test('reanálisis de Markdown en prosa recupera el ranking aunque no se haya titulado ni marcado la hora',async()=>{
  const {processClass}=await import('../server/pipeline.mjs');
  const {writeFile}=await import('node:fs/promises');
  const dir=await mkdtemp(join(tmpdir(),'sgo-oral-ranking-'));
  try{
    const transcriptFile=join(dir,'transcripcion.md');
    await writeFile(transcriptFile,oralRanking);
    const result=await processClass({dir,transcriptFile,providers:{ready:false},report(){},
      existing:{preguntas:questions()},title:'Simulacro con locución natural',maxDuration:5400});
    assert.deepEqual(result.ranking.entries.map(({name,points,at})=>[name,points,at]),[['Mesa',16,null],['Colchado',15,null]]);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('recupera el razonamiento de la clase y el corte aun si se omitió el número o la letra',async()=>{
  const qs=questions();
  qs[1].enunciado='Es competente para resolver incidentes de ejecución referidos a acumulación de penas.';
  qs[1].alternativas=[{letra:'A',texto:'Juzgado Penal Colegiado'},{letra:'B',texto:'Sala Penal Superior'}];
  const chunks=[
    row(3,8,'La intervención en la ejecución del delito determina la coautoría.'),
    row(9,15,'Porque los coautores intervienen conjuntamente y comparten el control de la ejecución.'),
    row(30,37,qs[1].enunciado),
    row(38,45,'Ello se debe a que varios procesos pueden terminar con condenas juzgadas por órganos diferentes.'),
    row(46,51,'En efecto, la ejecución exige decidir cómo se aplican conjuntamente las sanciones impuestas.'),
    row(54,60,oralRanking)
  ];
  const {sources}=await enrichPdf(qs,[],chunks,63,{ready:false},undefined,{knownKeys:new Map([[1,'A']])});
  assert.equal(sources[1].kind,'explanation');
  assert.equal(qs[0].audio_inicio_segundos,3);
  assert.ok(qs[0].audio_fin_segundos<=30);
  assert.equal(qs[1].respuesta_correcta,'');
  assert.equal(sources[2].kind,'discussion');
  assert.match(sources[2].transcript,/procesos pueden terminar con condenas/);
  assert.doesNotMatch(sources[2].transcript,/primer puesto/);
  assert.deepEqual([qs[1].audio_inicio_segundos,qs[1].audio_fin_segundos],[30,51]);
});

test('adjunta el contenido de una exportación previa delimitada por el apartado Video',()=>{
  const document='# Fuentes\n\n## PDF · Cuestionario\n- **00:01–00:04** Esto pertenece al PDF.\n\n## Video · clase.mp4\n- **00:08–00:15** La docente explica la respuesta.\n\n## Apuntes\n- **00:16–00:19** Apunte.';
  assert.deepEqual(fromMarkdown(document,40),[row(8,15,'La docente explica la respuesta.')]);
});
