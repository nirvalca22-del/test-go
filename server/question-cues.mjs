import {matchesQuestionOpening} from './audio-evidence.mjs';

const units='uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'.split(' ');
const ordinals='primera segunda tercera cuarta quinta sexta septima octava novena decima'.split(' ');
const numbers=new Map(units.map((word,index)=>[word,index+1]));
numbers.set('una',1);
for(const [index,word] of ordinals.entries()) numbers.set(word,index+1);
for(const [index,word] of ['treinta','cuarenta','cincuenta','sesenta','setenta','ochenta','noventa'].entries()){
  const base=(index+3)*10;
  numbers.set(word,base);
  for(const [i,unit] of units.slice(0,9).entries()) numbers.set(word+' y '+unit,base+i+1);
}

function wordsWithTimes(chunks,timed){
  return chunks.flatMap((chunk,chunkIndex)=>{
    if(!chunk.text||!Number.isFinite(chunk.start)||!Number.isFinite(chunk.end)||chunk.end<=chunk.start) return [];
    const text=chunk.text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
    const hits=[...text.matchAll(/[a-z0-9]+/g)];
    const prior=chunks[chunkIndex-1], next=chunks[chunkIndex+1];
    const begins=!timed||!prior||/[.!?:]\s*$/.test(prior.text)||chunk.start-prior.end>=.55;
    const separated=!next||next.start-chunk.end>=.55;
    return hits.map((match,index)=>({
      text:match[0],start:chunk.start,end:chunk.end,
      sentenceStart:index===0?begins:/[.!?:]/.test(text.slice(hits[index-1].index+hits[index-1][0].length,match.index)),
      punctuation:/^\s*[.):]/.test(text.slice(match.index+match[0].length)),
      only:hits.length===1&&(!timed||separated)
    }));
  });
}

function readNumber(tokens,index){
  const first=tokens[index];
  if(!first) return null;
  const parts=tokens.slice(index,index+3).map(word=>word.text);
  const compound=numbers.get(parts.join(' '));
  if(compound) return {number:compound,last:index+2};
  const number=/^\d{1,3}$/.test(first.text)?Number(first.text):numbers.get(first.text);
  return number?{number,last:index}:null;
}

function cuesFrom(chunks,timed){
  const tokens=wordsWithTimes(chunks,timed);
  const output=[];
  for(const [index,word] of tokens.entries()){
    const prior=tokens.slice(Math.max(index-5,0),index).map(w=>w.text).join(' ');
    const next=tokens[index+1];
    const nextText=next?.text;
    let spoken;
    if(word.text==='pregunta'||word.text==='ejercicio'||word.text==='numero'){
      if(/\b(?:como|respecto de|respuesta de|respuesta a|anterior|sobre|referencia a) (?:la|el)$/.test(prior)) continue;
      spoken=readNumber(tokens,index+(nextText==='numero'?2:1));
    } else if(ordinals.includes(word.text)&&nextText==='pregunta'){
      spoken={number:numbers.get(word.text),last:index+1};
    } else if(word.sentenceStart&&(word.only||word.punctuation)||
      /\b(?:(?:vamos|pasamos) (?:a|con)|ahora|en) (?:la|el)$/.test(prior)) {
      spoken=readNumber(tokens,index);
    }
    if(!spoken||spoken.number<1||spoken.number>250) continue;
    const last=tokens[spoken.last];
    if(!last||last.start-word.end>2) continue;
    // Avoid a second cue on the number in “pregunta número dos”.
    if(index>0&&output.at(-1)?.last>=index) continue;
    output.push({number:spoken.number,last:spoken.last,start:word.start,end:last.end,
      position:index,label:tokens.slice(index,spoken.last+1).map(token=>token.text).join(' ')});
  }
  return {tokens,output};
}

export function announcements(bank,chunks,recap,timed=false){
  const questions=new Map(bank.questions.map(q=>[q.number,q]));
  const {tokens,output}=cuesFrom(chunks,timed);
  const repaso=[...(recap?.keys?.values()||[])];
  return output.filter(cue=>{
    const question=questions.get(cue.number);
    if(!question||repaso.some(key=>cue.start<key.end&&cue.end>key.start)) return false;
    const following=[];
    const next=output.find(item=>item.position>cue.last&&item.number!==cue.number);
    for(let i=cue.last+1;i<Math.min(tokens.length,next?.position??Infinity)&&following.length<100;i++){
      if(tokens[i].start>cue.end+35) break;
      following.push(tokens[i].text);
    }
    const text=following.join(' ');
    return matchesQuestionOpening(question,text)||
      /^pregunta(?: numero)? /.test(cue.label)&&/^(?:la |su )?(?:respuesta|clave|alternativa|marcamos|correcta)\b/.test(text)&&
      /\b(?:porque|ya que|puesto que|en consecuencia|por ejemplo|debido a)\b/.test(text);
  });
}
