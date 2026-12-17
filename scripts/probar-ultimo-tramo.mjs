// Diagnóstico: vuelve a transcribir, con el mismo código de la importación, los tramos sin texto de cada clase
// ya importada (sobre todo el último) y muestra por qué falla cada tramo. No cambia nada del repositorio.
import {mkdtemp,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProviders} from '../server/providers.mjs';
import {probe} from '../server/media.mjs';
import {fromMarkdown,gapsIn,transcribeAudio} from '../server/transcript.mjs';

const root='biblioteca/Simulacros';
const providers=createProviders(process.env);
for(const id of await readdir(root)){
  const folder=join(root,id),audio=join(folder,'clase.mp3');
  const exam=JSON.parse(await readFile(join(folder,'simulacro.json'),'utf8'));
  const duration=await probe(audio);
  const stored=fromMarkdown(await readFile(join(folder,'fuentes.md'),'utf8'),duration);
  const before=gapsIn(stored,0,duration);
  console.log('=== '+(exam.exam?.titulo_simulacro||id)+' · '+duration.toFixed(2)+' s · huecos: '+before.map(g=>g.start.toFixed(0)+'–'+g.end.toFixed(0)).join(', '));
  const dir=await mkdtemp(join(tmpdir(),'tramo-'));
  const started=Date.now();
  const result=await transcribeAudio(audio,duration,dir,providers,()=>{},undefined,stored);
  const added=result.segments.filter(row=>!stored.some(old=>old.start===row.start&&old.text===row.text));
  console.log('    '+JSON.stringify(result.stats)+' · '+Math.round((Date.now()-started)/1000)+' s · huecos ahora: '+result.gaps.map(g=>g.start.toFixed(0)+'–'+g.end.toFixed(0)).join(', '));
  console.log('    nuevo: '+added.slice(-2).map(row=>row.start.toFixed(0)+' s «'+row.text.slice(0,120)+'»').join(' … '));
}
