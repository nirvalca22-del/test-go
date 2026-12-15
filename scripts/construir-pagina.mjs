#!/usr/bin/env node
// Construye la página pública de práctica (GitHub Pages) con los simulacros de la biblioteca.
// Uso: node scripts/construir-pagina.mjs [biblioteca] [sitio]
// Copia la interfaz de public/, marca la página como biblioteca estática y publica cada simulacro como JSON con su audio.
// Si el audio no cabe en el límite de la página (TESTGO_PAGINA_MB, 900 por omisión), se enlaza el archivo del repositorio.
import {cp,mkdir,readdir,readFile,rm,stat,writeFile,copyFile} from 'node:fs/promises';
import {join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=fileURLToPath(new URL('..',import.meta.url));

const cleanSources=sources=>Object.fromEntries(Object.entries(sources||{}).map(([id,source])=>{
  if(!source||typeof source!=='object') return [id,source];
  const {clip,...rest}=source;
  return [id,clip?.url&&!/^https?:\/\//.test(clip.url)?rest:source];
}));
const cleanRanking=ranking=>{
  if(!ranking?.clip?.url||/^https?:\/\//.test(ranking.clip.url)) return ranking||null;
  const {clip,...rest}=ranking;return rest;
};
const numberOf=title=>Number(/^(\d+)\)/.exec(title||'')?.[1])||Infinity;

export async function buildSite({library,out,publicDir=join(here,'public'),limitMB=900,remoteBase=null,log=()=>{}}){
  await rm(out,{recursive:true,force:true});
  await cp(publicDir,out,{recursive:true});
  const html=join(out,'index.html');
  await writeFile(html,(await readFile(html,'utf8')).replace('<html lang="es"','<html lang="es" data-portable data-biblioteca="biblioteca/"'));
  // La página vive en /test-go/ de GitHub Pages: la app instalada debe abrir esa carpeta, no la raíz del dominio.
  const manifest=join(out,'manifest.webmanifest');
  await writeFile(manifest,(await readFile(manifest,'utf8')).replace('"id": "/"','"id": "./"').replace('"start_url": "/"','"start_url": "./"'));
  const target=join(out,'biblioteca');
  await mkdir(join(target,'Simulacros'),{recursive:true});
  await mkdir(join(target,'audio'),{recursive:true});
  const dirs=await readdir(join(library,'Simulacros'),{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT') return [];throw error;});
  const rows=[];
  for(const entry of dirs){
    if(!entry.isDirectory()) continue;
    const record=JSON.parse(await readFile(join(library,'Simulacros',entry.name,'simulacro.json'),'utf8').catch(()=>'null'));
    if(!record?.exam?.preguntas?.length) continue;
    rows.push({dir:join(library,'Simulacros',entry.name),record});
  }
  rows.sort((a,b)=>numberOf(a.record.exam.titulo_simulacro)-numberOf(b.record.exam.titulo_simulacro)||
    String(a.record.meta?.fecha||a.record.created||'').localeCompare(String(b.record.meta?.fecha||b.record.created||'')));
  let used=0,linked=0;
  const items=[];
  for(const {dir,record} of rows){
    const id=record.id;
    const file='Simulacros/'+id+'.json';
    await writeFile(join(target,file),JSON.stringify({exam:record.exam,ranking:cleanRanking(record.ranking),sources:cleanSources(record.sources)}));
    let audio=null;
    const source=join(dir,'clase.mp3');
    const size=(record.assets||[]).includes('audio')?await stat(source).then(info=>info.size).catch(()=>0):0;
    if(size&&used+size<=limitMB*1024*1024){
      await copyFile(source,join(target,'audio',id+'.mp3'));
      used+=size;audio='audio/'+id+'.mp3';
    }else if(size&&remoteBase){
      audio=remoteBase+relative(library,source).split('\\').join('/');linked++;
    }
    items.push({id,title:record.exam.titulo_simulacro,group:record.group||'diario',meta:record.meta||null,updated:record.updated||'',
      count:record.exam.preguntas.length,file,audio,note:record.note||''});
  }
  await writeFile(join(target,'indice.json'),JSON.stringify({generated:new Date().toISOString(),items},null,1));
  await writeFile(join(out,'.nojekyll'),'');
  log('Página lista: '+items.length+' simulacros, '+Math.round(used/1048576)+' MB de audio dentro de la página'+(linked?', '+linked+' audios enlazados al repositorio':'')+'.');
  return {items,used,linked};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const env=process.env;
  const library=resolve(process.argv[2]||env.DATA_DIR||'biblioteca');
  const out=resolve(process.argv[3]||'sitio');
  const repo=env.GITHUB_REPOSITORY, ref='main';
  // Ruta de la biblioteca dentro del repositorio, para enlazar audios que no caben en la página.
  const inRepo=relative(process.cwd(),library).split('\\').join('/');
  const remoteBase=repo&&!inRepo.startsWith('..')?'https://raw.githubusercontent.com/'+repo+'/'+ref+'/'+(inRepo?inRepo+'/':''):null;
  await buildSite({library,out,limitMB:Number(env.TESTGO_PAGINA_MB)||900,remoteBase,log:text=>console.log(text)});
}
