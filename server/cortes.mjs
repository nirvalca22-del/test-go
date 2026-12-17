// Cortes de audio por pregunta ajustados a las pausas de la voz, con la hora de cada palabra.
// El inicio cae en el silencio justo antes de la primera palabra de la pregunta (sin arrastrar la cola de
// la anterior) y el final, en el silencio después de la última palabra (sin cortar una palabra a la mitad).
const LEAD=.35, TAIL=.6, REACH=1.6;

export function snapClip({start,end},words,{next=Infinity,previous=-Infinity,duration=Infinity}={}){
  if(!Array.isArray(words)||!words.length||!(end>start)) return {start,end};
  const ordered=words;
  // Primera palabra que empieza cerca del inicio propuesto (un poco antes o después).
  let first=ordered.findIndex(word=>word.start>=start-REACH*.5&&word.start<=start+REACH);
  if(first<0) first=ordered.findIndex(word=>word.end>start);
  let snappedStart=start;
  if(first>=0&&ordered[first].start<end){
    // Si el inicio cae en medio de una palabra, se empieza en esa palabra.
    const inside=ordered.findLast(word=>word.start<start&&word.end>start+.05);
    if(inside&&start-inside.start<.8) first=ordered.indexOf(inside);
    const word=ordered[first],before=ordered[first-1];
    const floor=Math.max(previous,before?before.end+.05:0,0);
    snappedStart=Math.max(floor,word.start-LEAD);
    if(snappedStart>word.start) snappedStart=word.start;
  }
  // Última palabra que termina antes del final propuesto (o la que lo cruza, si casi termina).
  let last=-1;
  for(let i=ordered.length-1;i>=0;i--){
    const word=ordered[i];
    if(word.end<=end+.3&&word.start>=snappedStart){last=i;break;}
  }
  let snappedEnd=end;
  if(last>=0){
    const word=ordered[last],after=ordered[last+1];
    const ceiling=Math.min(next,after?after.start-.05:duration,duration);
    snappedEnd=Math.min(ceiling,word.end+TAIL);
    if(snappedEnd<word.end) snappedEnd=Math.min(word.end,duration);
  }
  if(!(snappedEnd-snappedStart>=2)) return {start,end};
  return {start:Number(snappedStart.toFixed(3)),end:Number(snappedEnd.toFixed(3))};
}

// Ajusta todos los cortes de un examen en orden, sin que se pisen entre sí.
export function snapClips(clips,words,duration){
  const ordered=[...words].filter(word=>Number.isFinite(word.start)&&Number.isFinite(word.end)&&word.end>=word.start)
    .sort((a,b)=>a.start-b.start);
  if(!ordered.length) return clips;
  let previous=-Infinity;
  return clips.map((clip,index)=>{
    const next=clips[index+1]?.start??Infinity;
    const snapped=snapClip(clip,ordered,{next,previous,duration});
    previous=snapped.end;
    return {...clip,...snapped};
  });
}
