import {demo,demoRanking} from './demo.js';
import {categories} from './categories.js';
import {grade} from './quiz.js';
import {newAttempt} from './session.js';

export const demoExamId='demo-original';
export const demoProfiles=Object.freeze([
  {id:'demo-creador',login:'creador@demo.local',name:'Creador',admin:true},
  {id:'demo-usuario-02',login:'usuario02@demo.local',name:'Usuario 02',admin:false},
  {id:'demo-usuario-03',login:'usuario03@demo.local',name:'Usuario 03',admin:false},
  {id:'demo-invitado',login:'invitado',name:'Invitado',admin:false}
]);
const demoStorageKey='testgo-demo-v1';
const demoTime=()=>new Date().toISOString();
const demoRecord=(id=demoExamId,title=demo.titulo_simulacro,group='diario')=>({id,title,group,updated:demoTime()});

export function createDemoApi(storage,{audio}){
  let profile=demoProfiles[0], state;
  try{state=JSON.parse(storage?.getItem(demoStorageKey)||'null');}catch{}
  state??={exams:[demoRecord()],progress:{},profile:profile.id};
  profile=demoProfiles.find(row=>row.id===state.profile)||profile;
  const persist=()=>{
    state.profile=profile.id;
    try{storage?.setItem(demoStorageKey,JSON.stringify(state));}catch{}
  };
  const requireCreator=()=>{
    if(!profile.admin) throw new Error('Esta función está reservada al creador.');
  };
  const progressOf=id=>state.progress[profile.id+'/'+id]||{draft:null,attempts:[]};
  const validateDetails=({title,group})=>{
    if(!title?.trim()||title.length>180||!Object.hasOwn(categories,group)){
      throw new Error('Indica un título y un tipo de simulacro válidos.');
    }
  };

  return async function demoApi(path,{method='GET',data}={}){
    if(path==='/api/config') return {profile,ready:false,maxMB:600,maxDocs:80};
    if(path==='/api/demo/profile'&&method==='POST'){
      const selected=demoProfiles.find(row=>row.id===data.id);
      if(!selected) throw new Error('Selecciona un perfil de prueba.');
      profile=selected;
      persist();
      return {profile};
    }
    if(path==='/api/demo/example'&&method==='POST'){
      if(!state.exams.some(row=>row.id===demoExamId)){
        state.exams.push(demoRecord());
        persist();
      }
      return {id:demoExamId};
    }
    if(path==='/api/demo/import'&&method==='POST'){
      requireCreator();
      validateDetails(data);
      const row=demoRecord('demo-'+newAttempt(),data.title.trim(),data.group);
      state.exams.push(row);
      persist();
      return {id:row.id};
    }
    if(path==='/api/exams'&&method==='GET'){
      return {items:state.exams.map(row=>{
        const {draft,attempts}=progressOf(row.id);
        return {...row,count:demo.preguntas.length,completed:attempts.length>0,resumable:Boolean(draft),last:attempts.at(-1)?.stats};
      })};
    }
    const match=path.match(/^\/api\/exams\/([\w-]+)(\/progreso)?$/);
    const row=match&&state.exams.find(entry=>entry.id===match[1]);
    if(!row) throw new Error('No se encontró el simulacro de prueba.');
    if(method==='GET'&&!match[2]){
      return {exam:{...demo,titulo_simulacro:row.title},audio,ranking:demoRanking,state:progressOf(row.id),
        note:'Simulacro de demostración con el audio original ya preparado.'};
    }
    if(!match[2]&&method==='PATCH'){
      requireCreator();
      validateDetails(data);
      Object.assign(row,{title:data.title.trim(),group:data.group,updated:demoTime()});
      persist();
      return {ok:true};
    }
    if(!match[2]&&method==='DELETE'){
      requireCreator();
      state.exams=state.exams.filter(entry=>entry.id!==row.id);
      persist();
      return {ok:true};
    }
    if(match[2]&&method==='PUT'){
      const progress=progressOf(row.id);
      if(progress.attempts.some(entry=>entry.attempt===data.attempt)) return {state:progress};
      const entry={attempt:data.attempt,answers:data.answers,confirmed:data.confirmed||[],current:data.current,deadline:data.deadline,updated:demoTime()};
      if(data.done){
        const {items,...stats}=grade(demo.preguntas,entry.answers);
        progress.attempts.push({...entry,stats});
        if(progress.draft?.attempt===data.attempt) progress.draft=null;
      }else progress.draft=entry;
      state.progress[profile.id+'/'+row.id]=progress;
      persist();
      return {state:progress};
    }
    throw new Error('La acción no está disponible en la demostración.');
  };
}
