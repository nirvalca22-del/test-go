export async function api(path,{method='GET',data,keepalive=false}={}){
  let response;
  try{
    response=await fetch(path,{method,cache:'no-store',keepalive,signal:AbortSignal.timeout(45000),
      ...(data?{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
  }catch{throw new Error('No se pudo conectar con el servidor de TEST-GO.');}
  let result;
  try{result=await response.json();}
  catch{throw new Error('El servidor devolvió una respuesta inesperada.');}
  if(!response.ok) throw new Error(result.error||'El servidor no pudo guardar el cambio.');
  return result;
}

export function newAttempt(){
  if(crypto.randomUUID) return crypto.randomUUID();
  const bits=crypto.getRandomValues(new Uint8Array(16));
  bits[6]=(bits[6]&15)|64;
  bits[8]=(bits[8]&63)|128;
  return [...bits].map((part,index)=>([4,6,8,10].includes(index)?'-':'')+part.toString(16).padStart(2,'0')).join('');
}

export const pendingKey=(profile,id)=>'saa-pending/'+profile.id+'/'+id;
export function readPending(profile,id){
  try{return JSON.parse(localStorage.getItem(pendingKey(profile,id))||'null');}
  catch{return null;}
}

export function writePending(profile,id,value){
  try {
    const key=pendingKey(profile,id);
    if(value) localStorage.setItem(key,JSON.stringify(value));else localStorage.removeItem(key);
  }catch{}
}
