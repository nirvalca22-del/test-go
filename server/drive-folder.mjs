// Lectura de una carpeta de Google Drive desde la nube, sin la PC del creador.
// Usa una cuenta de servicio de Google Cloud (archivo JSON) con permiso de solo lectura:
// el creador comparte su carpeta «VIDEOTECA PARA TEST-GO» con el correo de esa cuenta y nada más.
import {createSign} from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {mkdir,rename,rm,stat} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {parseEntries} from './zip.mjs';

const FOLDER='application/vnd.google-apps.folder';
const SCOPE='https://www.googleapis.com/auth/drive.readonly';
const API='https://www.googleapis.com/drive/v3/files';
const base64url=value=>Buffer.from(value).toString('base64url');

// Acepta el ID o el enlace completo de la carpeta («…/folders/ID?usp=…»).
export function folderId(value){
  const text=String(value||'').trim();
  const match=text.match(/folders\/([\w-]{10,})/)||text.match(/[?&]id=([\w-]{10,})/)||text.match(/^([\w-]{10,})$/);
  return match?.[1]||null;
}

export function readServiceAccount(text){
  let account;
  try{account=JSON.parse(String(text||''));}catch{throw new Error('La clave de la cuenta de servicio no es un JSON válido.');}
  if(account?.installed||account?.web)
    throw new Error('Ese JSON es de un «ID de cliente OAuth», no de una cuenta de servicio. En Google Cloud ve a IAM y administración → Cuentas de servicio → Claves → Agregar clave → JSON.');
  if(account?.type!=='service_account'||!account.client_email||!account.private_key)
    throw new Error('El JSON no es de una cuenta de servicio de Google Cloud (falta client_email o private_key).');
  return account;
}

// Firma de la solicitud de acceso (JWT RS256), como pide Google para cuentas de servicio.
export function signedAssertion(account,now=Date.now()){
  const issued=Math.floor(now/1000);
  const head=base64url(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const body=base64url(JSON.stringify({iss:account.client_email,scope:SCOPE,aud:account.token_uri||'https://oauth2.googleapis.com/token',
    iat:issued,exp:issued+3600}));
  const signer=createSign('RSA-SHA256');
  signer.update(head+'.'+body);
  return head+'.'+body+'.'+signer.sign(account.private_key).toString('base64url');
}

// token: en la PC del creador se usa el permiso de Google que ya dio al vincular Drive (en vez de una cuenta de servicio).
// partials: carpeta donde quedan las descargas a medias, para seguir desde donde se cortaron.
export function createDriveFolder({serviceAccount,token:userToken,email:userEmail='',partials=null,request=fetch,now=()=>Date.now()}){
  const account=userToken?{client_email:userEmail}:readServiceAccount(serviceAccount);
  let token=null,expires=0;
  async function accessToken(){
    if(userToken) return userToken();
    if(token&&now()<expires-60000) return token;
    const response=await request(account.token_uri||'https://oauth2.googleapis.com/token',{method:'POST',
      headers:{'content-type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signedAssertion(account,now())})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.access_token) throw new Error('Google rechazó la cuenta de servicio: '+(data.error_description||data.error||response.status));
    token=data.access_token;
    expires=now()+(Number(data.expires_in)||3600)*1000;
    return token;
  }
  async function call(url,headers={}){
    const response=await request(url,{headers:{...headers,authorization:'Bearer '+await accessToken()}});
    if(response.status===404) throw new Error(userToken?'No se encontró la carpeta de Drive con la cuenta vinculada ('+account.client_email+').':
      'No se encontró la carpeta de Drive. ¿La compartiste con '+account.client_email+'?');
    if(!response.ok) throw new Error('Drive respondió '+response.status+' al leer la carpeta.');
    return response;
  }
  async function children(id){
    const files=[];
    let pageToken='';
    do{
      const params=new URLSearchParams({q:`'${id}' in parents and trashed=false`,pageSize:'1000',
        fields:'nextPageToken,files(id,name,mimeType,modifiedTime,size)',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});
      if(pageToken) params.set('pageToken',pageToken);
      const data=await (await call(API+'?'+params)).json();
      files.push(...(data.files||[]));
      pageToken=data.nextPageToken||'';
    }while(pageToken);
    return files;
  }
  // Archivos de la carpeta y de sus subcarpetas directas (cada subcarpeta = un tipo de simulacro).
  // Con una carpeta no compartida, Drive no da error al listar: devuelve una lista vacía. Por eso se lee primero la carpeta.
  async function folder(id){
    const params=new URLSearchParams({fields:'id,name,mimeType',supportsAllDrives:'true'});
    const data=await (await call(API+'/'+encodeURIComponent(id)+'?'+params)).json();
    if(data.mimeType!==FOLDER) throw new Error('El enlace de TESTGO_DRIVE_CARPETA no es de una carpeta de Drive («'+(data.name||id)+'»).');
    return data;
  }
  async function list(id){
    await folder(id);
    const files=[];
    for(const item of await children(id)){
      if(item.mimeType===FOLDER){
        for(const inner of await children(item.id)) if(inner.mimeType!==FOLDER) files.push({...inner,folder:item.name});
      }else files.push({...item,folder:null});
    }
    return files;
  }
  async function download(id,path,signal){
    if(partials) return resumable(id,signal);
    await mkdir(dirname(path),{recursive:true});
    const response=await call(API+'/'+encodeURIComponent(id)+'?alt=media&supportsAllDrives=true');
    try{await pipeline(Readable.fromWeb(response.body),createWriteStream(path),{signal});}
    catch(error){await rm(path,{force:true});throw error;}
    return path;
  }
  // Descarga que sigue donde se cortó: lo bajado queda en partials/<id>.part y, al completarse, en partials/<id>.
  async function resumable(id,signal){
    await mkdir(partials,{recursive:true});
    const done=join(partials,id),part=done+'.part';
    const info=await (await call(API+'/'+encodeURIComponent(id)+'?fields=size&supportsAllDrives=true')).json();
    const total=Number(info.size);
    const have=async file=>(await stat(file).catch(()=>null))?.size??-1;
    if(total>0&&await have(done)===total) return done;
    let start=Math.max(0,await have(part));
    if(total>0&&start>=total){await rename(part,done);return done;}
    const response=await call(API+'/'+encodeURIComponent(id)+'?alt=media&supportsAllDrives=true',start?{range:'bytes='+start+'-'}:{});
    if(start&&response.status!==206) start=0;
    await pipeline(Readable.fromWeb(response.body),createWriteStream(part,{flags:start?'a':'w'}),{signal});
    if(total>0&&await have(part)!==total) throw new Error('La descarga se cortó; vuelve a pulsar Importar para seguir donde quedó.');
    await rename(part,done);
    return done;
  }
  // ZIP leído por partes, sin bajarlo entero: el índice sale del final del archivo y cada simulacro
  // se descarga aparte, solo cuando le toca. Así basta el espacio de un simulacro, no el del ZIP completo.
  async function zip(id){
    const media=API+'/'+encodeURIComponent(id)+'?alt=media&supportsAllDrives=true';
    const info=await (await call(API+'/'+encodeURIComponent(id)+'?fields=size&supportsAllDrives=true')).json();
    const size=Number(info.size);
    if(!(size>0)) throw new Error('Drive no informó el tamaño del ZIP.');
    async function ranged(start,end){
      const response=await call(media,{range:'bytes='+start+'-'+end});
      if(response.status!==206){await response.body?.cancel?.();throw new Error('Drive no permitió leer el ZIP por partes.');}
      return response;
    }
    async function read(position,length){
      if(length<=0) return Buffer.alloc(0);
      for(let attempt=1;;attempt++){
        try{return Buffer.from(await (await ranged(position,Math.min(size,position+length)-1)).arrayBuffer());}
        catch(error){if(attempt>=3||/por partes/.test(error.message)) throw error;}
      }
    }
    const stream=async(start,end)=>Readable.fromWeb((await ranged(start,end)).body);
    return {size,entries:await parseEntries(read,size),read,stream};
  }
  return {email:account.client_email,folder,list,download,zip};
}
