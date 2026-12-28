import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRepository} from '../server/repository.mjs';
import {createCloudLibrary} from '../server/nube.mjs';

const id='4198de07-9acf-495b-b1cd-e58734e3fa19';
function cloudFiles(updated='2026-12-16T18:00:00.000Z'){
  const record={id,updated,created:updated,group:'diario',meta:{},assets:['audio','markdown','questionnaire'],note:'',
    exam:{titulo_simulacro:'1) Resolucion Simulacro Penal (28-1-25)',preguntas:[{id:1,enunciado:'¿Qué?',alternativas:[{letra:'A',texto:'x'},{letra:'B',texto:'y'}],
      respuesta_correcta:'A',explicacion_detallada:'',audio_inicio_segundos:null,audio_fin_segundos:null}]},sources:{},ranking:null,history:[]};
  return {'videoteca.json':JSON.stringify([{numero:1,simulacro:id}]),['Simulacros/'+id+'/simulacro.json']:JSON.stringify(record),
    ['Simulacros/'+id+'/fuentes.md']:'# Fuentes',['Simulacros/'+id+'/cuestionario.pdf']:'%PDF',['Simulacros/'+id+'/clase.mp3']:'ID3audio'};
}
const fakeFetch=files=>async url=>{
  const path=url.replace('https://nube.test/','');
  return Object.hasOwn(files,path)?new Response(files[path]):new Response('no',{status:404});
};

test('la PC trae de la nube los simulacros que faltan, con su audio, sin pisar lo revisado en la PC', async () => {
  const root=await mkdtemp(join(tmpdir(),'nube-'));
  const repository=createRepository(root);
  let files=cloudFiles();
  const cloud=createCloudLibrary({repository,env:{TESTGO_NUBE:'https://nube.test'},fetcher:url=>fakeFetch(files)(url)});
  await cloud.run();
  let row=await repository.record(id);
  assert.equal(row.exam.titulo_simulacro,'1) Resolucion Simulacro Penal (28-1-25)');
  assert.deepEqual(row.assets.sort(),['audio','markdown','questionnaire']);
  assert.equal(await readFile(join(repository.examDir(id),'clase.mp3'),'utf8'),'ID3audio');
  assert.deepEqual(cloud.status().added,1);
  // La nube completa una clave: la PC sin cambios se actualiza.
  files=cloudFiles('2026-12-17T03:00:00.000Z');
  await cloud.run();
  assert.equal((await repository.record(id)).updated,'2026-12-17T03:00:00.000Z');
  // Una corrección de texto en la nube sin cambiar la fecha también llega a la PC.
  files=cloudFiles('2026-12-17T03:00:00.000Z');
  const fixed=JSON.parse(files['Simulacros/'+id+'/simulacro.json']);
  fixed.exam.preguntas[0].enunciado='¿Qué dice el caso?';
  files['Simulacros/'+id+'/simulacro.json']=JSON.stringify(fixed);
  await cloud.run();
  assert.equal((await repository.record(id)).exam.preguntas[0].enunciado,'¿Qué dice el caso?');
  // Clave corregida a mano en la PC: se conserva, pero el texto nuevo de la nube entra igual.
  const local=JSON.parse(await readFile(repository.examFile(id),'utf8'));
  local.updated='2026-12-17T04:00:00.000Z';local.exam.preguntas[0].respuesta_correcta='B';
  local.sources={1:{manual:{fields:['respuesta_correcta'],by:'creador',at:'2026-12-17T04:00:00.000Z'}}};
  await writeFile(repository.examFile(id),JSON.stringify(local));
  files=cloudFiles('2026-12-17T05:00:00.000Z');
  const again=JSON.parse(files['Simulacros/'+id+'/simulacro.json']);
  again.exam.preguntas[0].alternativas[1].texto='y corregida';
  files['Simulacros/'+id+'/simulacro.json']=JSON.stringify(again);
  await cloud.run();
  let merged=await repository.record(id);
  assert.equal(merged.exam.preguntas[0].respuesta_correcta,'B');
  assert.equal(merged.exam.preguntas[0].alternativas[1].texto,'y corregida');
  // Sin cambios nuevos en la nube, lo de la PC queda como está.
  await cloud.run();
  merged=await repository.record(id);
  assert.equal(merged.exam.preguntas[0].respuesta_correcta,'B');
});

test('sin conexión con la nube no se cae y lo informa', async () => {
  const root=await mkdtemp(join(tmpdir(),'nube-'));
  const cloud=createCloudLibrary({repository:createRepository(root),env:{TESTGO_NUBE:'https://nube.test'},fetcher:async()=>{throw Error('sin red');}});
  await cloud.run();
  assert.match(cloud.status().error,/Sin conexión/);
  assert.equal(createCloudLibrary({repository:createRepository(root),env:{TESTGO_NUBE:'off'}}).enabled,false);
});

test('si la nube reemplaza sus simulacros, la PC retira los viejos que nadie cambió en la PC', async () => {
  const root=await mkdtemp(join(tmpdir(),'nube-'));
  const repository=createRepository(root);
  const other='5298de07-9acf-495b-b1cd-e58734e3fa20';
  let files=cloudFiles();
  const cloud=createCloudLibrary({repository,env:{TESTGO_NUBE:'https://nube.test'},fetcher:url=>fakeFetch(files)(url)});
  await cloud.run();
  files=Object.fromEntries(Object.entries(cloudFiles()).map(([path,body])=>[path.replace(id,other),body.replaceAll(id,other)]));
  await cloud.run();
  assert.equal(JSON.parse(await readFile(repository.examFile(id),'utf8')).deleted,true);
  assert.equal((await repository.record(other)).exam.preguntas.length,1);
  assert.equal(cloud.status().removed,1);
});
