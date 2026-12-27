// Calificación de TEST-GO.
// Escalas:
//  - 'vigesimal': nota /20 sobre las preguntas con clave (prácticas diarias, dominicales, nocturnas, intensivo).
//  - 'jnj': puntaje /100 sobre el total de preguntas (examen real y simulacro real JNJ). Con 50 preguntas cada acierto vale 2.
export const JNJ_GROUPS=Object.freeze(['examen-jnj','simulacro-jnj']);

// Regla solicitada por el propietario:
//  más de 80 → «Aprobaste sobresaliente»; 68 a 78 → «Aprobaste»; hasta 66 → «Desaprobaste».
//  El puntaje exacto de 80 queda en JNJ_RULE.at80 hasta que el propietario confirme la decisión.
export const JNJ_RULE=Object.freeze({excellentAbove:80,passFrom:68,at80:'Aprobaste'});

export function scaleFor(group,count){
  return JNJ_GROUPS.includes(group)&&count>0?'jnj':'vigesimal';
}

export function jnjVerdict(points,rule=JNJ_RULE){
  if(!Number.isFinite(points)) return null;
  if(points>rule.excellentAbove) return {label:'Aprobaste sobresaliente',level:'excellent'};
  if(points===rule.excellentAbove) return {label:rule.at80,level:rule.at80==='Desaprobaste'?'fail':rule.at80==='Aprobaste sobresaliente'?'excellent':'pass'};
  if(points>=rule.passFrom) return {label:'Aprobaste',level:'pass'};
  return {label:'Desaprobaste',level:'fail'};
}

const round1=value=>Math.round(value*10)/10;

export function grade(questions,answers,{scale='vigesimal'}={}){
  const items=questions.map(question=>{
    const chosen=answers?.[question.id]||'';
    return {question,chosen,correct:question.respuesta_correcta?chosen===question.respuesta_correcta:null};
  });
  const total=items.length;
  const correct=items.filter(item=>item.correct).length;
  const unanswered=items.filter(item=>!item.chosen).length;
  const graded=items.filter(item=>item.correct!==null).length;
  const incorrect=items.filter(item=>item.chosen&&item.correct===false).length;
  const provisional=graded<total;
  const percent=graded?Math.round(correct/graded*100):null;
  if(scale==='jnj'){
    const perCorrect=total?100/total:0;
    const points=graded?round1(correct*perCorrect):null;
    return {items,correct,graded,unanswered,incorrect,percent,points,max:100,scale,perCorrect:round1(perCorrect),
      provisional,verdict:provisional?null:jnjVerdict(points)};
  }
  return {items,correct,graded,unanswered,incorrect,percent,scale,max:20,provisional,
    points:graded?Math.round(correct/graded*200)/10:null};
}

export function scoreLabel(report){
  if(report.points===null||report.points===undefined) return 'Nota pendiente';
  const value=report.points.toLocaleString('es-PE');
  return (report.scale==='jnj'?'Puntaje '+value+' / 100':'Nota '+value+' / 20')+(report.provisional?' · provisional':'');
}

export function timeLabel(seconds){
  const whole=Math.max(0,Math.floor(seconds||0));
  const padded=n=>String(n).padStart(2,'0');
  const hours=Math.floor(whole/3600);
  const minutes=padded(Math.floor(whole/60)%60),tail=padded(whole%60);
  return hours?hours+':'+minutes+':'+tail:minutes+':'+tail;
}

// Ubica al usuario dentro del ranking anunciado. Solo compara unidades compatibles:
// aciertos con aciertos (mismo número de preguntas) o nota con nota cuando la escala del ranking
// coincide con la del simulacro (ranking.scaleMax = 20 o 100). Conserva los empates.
export function placement(ranking,report,legacyTotal,legacyGraded){
  // Compatibilidad con la firma anterior placement(ranking,aciertos,total,calificadas).
  if(typeof report==='number') report={correct:report,items:{length:legacyTotal},graded:legacyGraded,points:null,max:20};
  const total=report?.items?.length??0;
  if(!ranking?.entries?.length||!total||report.graded!==total) return null;
  let mine,field;
  if(ranking.basis==='aciertos'&&ranking.max===total){mine=report.correct;field='score';}
  else if(ranking.basis==='nota'&&Number.isFinite(report.points)&&ranking.scaleMax===report.max){mine=report.points;field='points';}
  else return null;
  const known=ranking.entries.filter(row=>Number.isFinite(row[field])).sort((a,b)=>a.place-b.place);
  if(!known.length||known.some((row,index)=>index>0&&row[field]>known[index-1][field])) return null;
  const next=known.find(row=>row[field]<=mine);
  if(!next) return null;
  const previous=known.filter(row=>row.place<next.place).at(-1);
  const first=(previous?.place||0)+1;
  const tie=next[field]===mine;
  return {first,last:next.place,tie};
}

// Ranking de la clase con el usuario dentro, en el lugar que le da su resultado (hasta `limit` filas).
// Compara en la unidad del ranking: aciertos si la docente anunció aciertos, nota (escala de 20) si anunció notas.
// Los puestos se vuelven a numerar: resultados iguales comparten puesto.
export function rankingWithUser(ranking,report,label,{limit=6}={}){
  const entries=(ranking?.entries||[]).map(row=>({...row}));
  const total=report?.items?.length??0;
  if(!entries.length) return {rows:[],me:null};
  const complete=total>0&&report.graded===total&&!report.provisional;
  if(!complete) return {rows:entries.slice(0,limit),me:null};
  const points=report.scale!=='jnj'&&Number.isFinite(report.points)?report.points:Math.round(report.correct/total*200)/10;
  const byScore=ranking.basis==='aciertos'&&(!ranking.max||ranking.max===total);
  const unit=row=>byScore?(Number.isFinite(row.score)?row.score:Number.isFinite(row.points)?row.points*total/20:null):
    (Number.isFinite(row.points)?row.points:Number.isFinite(row.score)?row.score/total*20:null);
  const me={name:label,points,score:report.correct,me:true};
  const mine=unit(me);
  let at=entries.findIndex(row=>{const v=unit(row);return v!==null&&v<mine;});
  if(at<0) at=entries.length;
  const merged=[...entries.slice(0,at),me,...entries.slice(at)];
  let place=0,previous;
  for(const row of merged){
    const v=unit(row);
    if(place===0||v===null||v!==previous) place++;
    row.place=place;previous=v;
  }
  const position=merged.indexOf(me);
  const rows=position<limit?merged.slice(0,limit):[...merged.slice(0,limit-1),me];
  return {rows,me};
}
