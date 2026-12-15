import {writeFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const [root,statePath,instance,version]=process.argv.slice(2);
if(!root||!statePath||!/^[a-f0-9]{32}$/.test(instance||'')){
  console.error('El lanzador no pudo identificar la instalación.');
  process.exit(1);
}
// Los perfiles se leen de <instalación>/data/perfiles.json. Si falta, o solo tiene los correos de
// ejemplo, y el instalador trae un archivo semilla privado (perfiles.seed.json), se copia la semilla.
const dataDir=process.env.DATA_DIR||join(root,'data');
process.env.DATA_DIR=dataDir;
const {applySeed}=await import('./semilla.mjs');
await applySeed(join(dataDir,'perfiles.json'),join(dirname(fileURLToPath(import.meta.url)),'perfiles.seed.json')).catch(()=>{});
const {makeServer}=await import('./index.mjs');
const {desktopNetwork}=await import('./network.mjs');
const port=Number(process.env.PORT||4174);
if(!Number.isInteger(port)||port<1||port>65535){
  console.error('El puerto configurado en .env no es válido.');
  process.exit(1);
}
const network=desktopNetwork(process.env,port);
const server=makeServer({env:{...process.env,DATA_DIR:dataDir,SAA_INSTANCE:instance,TESTGO_ENV_FILE:join(root,'.env')},network});
server.once('error',error=>{
  if(error.code==='EADDRINUSE'){
    console.error('El puerto '+port+' está ocupado. Si la versión anterior está abierta, ciérrala y vuelve a abrir TEST-GO.');
  }else{
    console.error('Servidor local: '+(error.code||error.message));
  }
  process.exitCode=1;
});
server.listen(port,network.host,async()=>{
  try{
    await writeFile(statePath,JSON.stringify({port,instance,version}),{mode:0o600});
    console.log('Servidor disponible en http://localhost:'+port);
  }catch{
    console.error('No se pudo guardar el estado de inicio.');
    server.close(()=>{process.exitCode=1;});
  }
});
