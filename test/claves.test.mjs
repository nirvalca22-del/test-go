import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAccounts} from '../server/accounts.mjs';
import {applySeed} from '../server/semilla.mjs';
import {profiles} from '../server/repository.mjs';

const req=()=>({socket:{remoteAddress:'127.0.0.'+Math.floor(Math.random()*200)},headers:{}});
const res={setHeader(){}};
const owner=profiles.find(row=>row.admin);
const guest=profiles.find(row=>row.login==='invitado');

test('cada usuario entra con 1234 y puede cambiar su contraseña; se guarda solo la huella',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'claves-')),file=join(dir,'claves.json');
  const accounts=createAccounts('1234',{file});
  assert.equal(accounts.verify(req(),res,{login:owner.login,password:'1234'}).id,owner.id);
  assert.throws(()=>accounts.changePassword(owner,{current:'mala',next:'nueva-clave'}),/actual no es correcta/);
  assert.throws(()=>accounts.changePassword(owner,{current:'1234',next:'12'}),/entre 4 y 100/);
  assert.throws(()=>accounts.changePassword(guest,{current:'1234',next:'nueva-clave'}),/invitado no puede/);
  accounts.changePassword(owner,{current:'1234',next:'nueva-clave'});
  assert.throws(()=>accounts.verify(req(),res,{login:owner.login,password:'1234'}),/Revisa tu correo/);
  assert.equal(accounts.verify(req(),res,{login:owner.login,password:'nueva-clave'}).id,owner.id);
  assert.equal(accounts.verify(req(),res,{login:'invitado',password:'1234'}).id,guest.id);
  const saved=await readFile(file,'utf8');
  assert.ok(!saved.includes('nueva-clave'));
  // Se conserva al reiniciar el programa.
  const again=createAccounts('1234',{file});
  assert.equal(again.verify(req(),res,{login:owner.login.toUpperCase(),password:'nueva-clave'}).id,owner.id);
});

test('la semilla del instalador se copia si faltan perfiles o solo hay de ejemplo, nunca sobre perfiles reales',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'semilla-')),seed=join(dir,'seed.json'),file=join(dir,'datos','perfiles.json');
  const real=[{id:'creador',login:'dueno@gmail.com',name:'Creador',admin:true},{id:'invitado',login:'invitado',name:'Invitado',admin:false}];
  assert.equal(await applySeed(file,seed),'sin-semilla');
  await writeFile(seed,JSON.stringify(real));
  assert.equal(await applySeed(file,seed),'copiado');
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),real);
  assert.ok(JSON.parse(await readFile(join(dir,'datos','perfiles-version.json'),'utf8')).updated);
  await writeFile(file,JSON.stringify([{id:'creador',login:'creador@example.com',name:'Creador',admin:true},{id:'invitado',login:'invitado',name:'Invitado',admin:false}]));
  assert.equal(await applySeed(file,seed),'reemplazado');
  const mine=[...real,{id:'u4',login:'otra@gmail.com',name:'Otra',admin:false}];
  await writeFile(file,JSON.stringify(mine));
  assert.equal(await applySeed(file,seed),'se-conserva');
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),mine);
});
