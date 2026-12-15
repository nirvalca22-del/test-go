import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFolderSync,findDriveFolder} from '../server/folder-sync.mjs';
import {createRepository,profiles,saveProfiles,newStudent} from '../server/repository.mjs';
import {demo} from '../public/demo.js';

const examId='27b25e81-274d-48ea-adc2-c129a22f92af';
const attemptA='ae7866c5-24b1-4f3f-9b44-e35b9836c196';
const attemptB='0b7c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4';

test('detecta la carpeta de Google Drive para escritorio',()=>{
  const seen=new Set(['G:\\Mi unidad']);
  assert.equal(findDriveFolder({},{exists:path=>seen.has(path),platform:'win32'}),'G:\\Mi unidad');
  assert.equal(findDriveFolder({USERPROFILE:'C:\\Users\\x'},{exists:path=>path===join('C:\\Users\\x','My Drive'),platform:'win32'}),join('C:\\Users\\x','My Drive'));
  assert.equal(findDriveFolder({},{exists:()=>false,platform:'win32'}),'');
  assert.equal(findDriveFolder({TESTGO_SYNC:'off'},{exists:()=>true,platform:'win32'}),'');
});

test('lo importado en una PC aparece en la otra, con avance combinado y alumnos',async()=>{
  const original=profiles.map(profile=>({...profile}));
  const base=await mkdtemp(join(tmpdir(),'saa-fs-'));
  const drive=join(base,'Mi unidad');
  await mkdir(drive);
  const repoA=createRepository(join(base,'a')),repoB=createRepository(join(base,'b'));
  const pcA=createFolderSync({repo:repoA,locate:()=>drive,interval:0});
  let pulled=0;
  const pcB=createFolderSync({repo:repoB,locate:()=>drive,interval:0,onSynced:()=>pulled++});
  const student=profiles[1];
  try{
    const audio=join(base,'clase.mp3');
    await writeFile(audio,Buffer.from('audio-test'));
    await repoA.publish({id:examId,group:'diario',paths:{}},{exam:demo,audio,duration:450,markdown:'Fuentes'});
    await repoA.saveProgress(student,examId,{attempt:attemptA,answers:{[demo.preguntas[0].id]:demo.preguntas[0].respuesta_correcta},done:true});
    await saveProfiles(repoA.root,[...profiles,newStudent(profiles,{name:'Alumna Nueva',login:'nueva@example.test'})]);
    assert.deepEqual(await pcA.sync(),{pulled:0,pushed:1});
    assert.equal((await readFile(join(drive,'TEST-GO','Simulacros',examId,'clase.mp3'))).toString(),'audio-test');

    await saveProfiles(repoB.root,original,'');
    assert.deepEqual(await pcB.sync(),{pulled:1,pushed:0});
    assert.equal(pulled,1);
    const row=await repoB.record(examId);
    assert.equal(row.exam.titulo_simulacro,demo.titulo_simulacro);
    assert.equal((await readFile(join(repoB.examDir(examId),'clase.mp3'))).toString(),'audio-test');
    assert.ok(profiles.some(profile=>profile.login==='nueva@example.test'));
    assert.equal((await repoB.getProgress(student,examId)).attempts.length,1);

    // Cada PC agrega un intento: al sincronizar ambas quedan con los dos.
    await repoB.saveProgress(student,examId,{attempt:attemptB,answers:{},done:true});
    await pcB.sync();await pcA.sync();
    assert.equal((await repoA.getProgress(student,examId)).attempts.length,2);
    assert.equal(pcA.status().active,true);
  }finally{
    await saveProfiles(repoA.root,original);
    await rm(base,{recursive:true,force:true});
  }
});
