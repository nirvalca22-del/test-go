import {demo,demoRanking} from './demo.js';
import {clipAudio} from './audio.js';
import {grade,timeLabel,placement,scaleFor,scoreLabel,rankingWithUser} from './quiz.js';
import {showReview} from './review.js';
import {categories} from './categories.js';
import {api as serverApi,newAttempt,readPending,writePending} from './session.js';
import {createDemoApi,demoProfiles,libraryProfiles} from './demo-local.js';
import {setupInsights,toolsNav,bindTools,setupBackgroundStatus,newBanner,markSeen,resetAnnouncements,enrollSection,setupEnroll} from './insights.js';

const app=document.querySelector('#app');
const dialog=document.querySelector('#confirm');
const $=(selector,root=app)=>root.querySelector(selector);
const icons={
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon:'<path d="M20.9 14.3A9 9 0 0 1 9.7 3.1 9 9 0 1 0 20.9 14.3Z"/>',
  upload:'<path d="M12 16V4m-4 4 4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  audio:'<path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4"/>',
  file:'<path d="M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9Zm0 0v6h6M8 14h8m-8 3h6"/>',
  list:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m8 9 1 1 2-2m2 1h3m-8 5h8m-8 3h6"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back:'<path d="M20 12H5m6-6-6 6 6 6"/>',
  play:'<path d="M8 5v14l11-7-11-7Z"/>',
  pause:'<path d="M9 5v14m6-14v14"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  x:'<path d="m6 6 12 12M6 18 18 6"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
  refresh:'<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4"/>',
  download:'<path d="M12 4v12m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>'
};
const icon=(name,size=20)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const escapeText=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
// Un enunciado «CASO: …\n\nPregunta» muestra el caso en un recuadro aparte y la pregunta como título.
const splitCase=text=>{const m=/^CASO:\s*([\s\S]*?)\n\n([\s\S]*)$/.exec(String(text??''));return m?{caso:m[1],stem:m[2]}:{caso:'',stem:String(text??'')};};
const caseBlock=text=>{const {caso}=splitCase(text);return caso?`<div class="case-text"><span class="case-label">Caso</span><p>${escapeText(caso)}</p></div>`:'';};
const stemText=text=>splitCase(text).stem;
const portable=document.documentElement.hasAttribute('data-portable')||location.protocol==='file:';
// Página pública: lee los simulacros de una biblioteca estática (GitHub Pages) y guarda el avance en este navegador.
const library=portable&&document.documentElement.dataset.biblioteca||null;
const pickerProfiles=library?libraryProfiles:demoProfiles;
const demoAudio='./demo.mp3';
let browserStorage;
if(portable){try{browserStorage=localStorage;}catch{}}
const request=portable?createDemoApi(browserStorage,{audio:demoAudio,library}):serverApi;
let config={ready:false,reason:'',maxMB:600,maxDocs:80},timer,releaseAudio;
const imports=new Map(), dismissedImports=new Set();
let pollingImports=false;
let profile=null,category='diario',catalogueRows=[],catalogueVersion=0;
let quiz=null,answers={},questionIndex=0,deadline=0,screen='home',attemptId;
let progressQueue=Promise.resolve(),finalizing=false,confirmed=new Set(),mode='practica';
const filters={year:'',month:'',tema:'',order:'asc'};
const openGroups={pendientes:false,realizadas:false};
const monthNames=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const examDate=value=>value?new Date(value+'T12:00:00').toLocaleDateString('es-PE',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
let liveFeed;
const hostPC=!portable&&['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const options=(value)=>Object.entries(categories).map(([id,label])=>
  `<option value="${id}" ${id===value?'selected':''}>${label}</option>`).join('');

function theme(value){
  document.documentElement.dataset.theme=value;
  try{localStorage.setItem('saa-theme',value);}catch{}
  const button=document.querySelector('#theme');
  button.innerHTML=icon(value==='dark'?'sun':'moon',19);
  button.setAttribute('aria-label',value==='dark'?'Cambiar a modo claro':'Cambiar a modo oscuro');
}
let storedTheme;
try{storedTheme=localStorage.getItem('saa-theme');}catch{}
theme(storedTheme==='light'?'light':'dark');
document.querySelector('#theme').onclick=()=>theme(document.documentElement.dataset.theme==='dark'?'light':'dark');

function display(next){
  clearInterval(timer);
  releaseAudio?.();
  releaseAudio=null;
  screen=next;
  window.scrollTo({top:0,behavior:'instant'});
}
function notice(text){
  const alert=$('[data-notice]');
  if(alert){alert.hidden=!text;alert.textContent=text;}
}
function showLogin(message=''){
  display('login');
  app.innerHTML=`<div class="workspace">
    <section class="surface import-panel"><h1>Ingresa a TEST-GO</h1><p class="muted">Abre tu repositorio y retoma tus simulacros.</p>
      <form id="login-form" class="fields">
        <label>Correo o Invitado<input name="login" autocomplete="username" placeholder="correo@example.com" required></label>
        <label>Contraseña<input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit">Ingresar</button>
      </form><p class="notice" role="alert" data-notice hidden></p>
      ${hostPC?enrollSection():''}
    </section>
    <section class="surface flow"><h2>Tipos de simulacro</h2><ul class="plain-list">${Object.values(categories).map(label=>`<li>${label}</li>`).join('')}</ul></section></div>`;
  setupEnroll(app,(login,name)=>{
    $('#login-form').elements.login.value=login;
    $('#login-form').elements.password.focus();
    notice('Listo, '+name+'. Ingresa con tu correo y la contraseña de TEST-GO que te dio el creador.');
  });
  $('#login-form').onsubmit=async event=>{
    event.preventDefault();
    const button=event.submitter;
    if(button) button.disabled=true;
    try{
      const data=Object.fromEntries(new FormData(event.currentTarget));
      ({profile}=await request('/api/login',{method:'POST',data}));
      showHome();
    }catch(error){notice(error.message);}
    finally{if(button) button.disabled=false;}
  };
  if(message) notice(message);
}

let homeTab='simulacros';
function showHome(error=''){
  if(!profile){showLogin(error);return;}
  display('home');
  const showDrive=!portable&&profile.login!=='invitado'||portable&&profile.admin;
  // La pantalla principal es el repositorio; importar va en su propia pestaña.
  const importTab=Boolean(profile.admin||showDrive);
  if(!importTab) homeTab='simulacros';
  app.innerHTML=`<div class="question-top home-heading"><div><p class="muted">${library?'Biblioteca de TEST-GO · tu avance se guarda en este navegador':portable?'Demostración local':escapeText(profile.name)+' · '+escapeText(profile.login)}</p>
    <h1>Repositorio de simulacros</h1>
    ${portable?'':'<p id="live-status" class="live-status muted">Conectando actualizaciones…</p>'}</div>${portable?`<label class="demo-profile">${library?'Perfil':'Perfil de prueba'}
      <select id="demo-profile">${pickerProfiles.map(row=>`<option value="${row.id}" ${row.id===profile.id?'selected':''}>${row.name}</option>`).join('')}</select></label>`:
      '<div class="heading-actions">'+(profile.login!=='invitado'?'<button class="secondary" id="password-toggle" aria-expanded="false">Cambiar contraseña</button>':'')+'<button class="secondary" id="logout">Cerrar sesión</button></div>'}</div>
    ${!portable&&profile.login!=='invitado'?`<form id="password-form" class="surface password-form" hidden>
      <label>Contraseña actual<input type="password" name="current" autocomplete="current-password" required maxlength="100"></label>
      <label>Nueva contraseña<input type="password" name="next" autocomplete="new-password" required minlength="4" maxlength="100"></label>
      <label>Repite la nueva<input type="password" name="again" autocomplete="new-password" required minlength="4" maxlength="100"></label>
      <button type="submit">Guardar contraseña</button><p class="muted" id="password-status" role="status"></p></form>`:''}
    ${importTab?`<nav class="home-tabs" role="tablist" aria-label="Secciones">
      <button type="button" role="tab" id="tab-btn-simulacros" data-tab="simulacros" aria-selected="${homeTab==='simulacros'}">${icon('list',17)} Simulacros</button>
      <button type="button" role="tab" id="tab-btn-importar" data-tab="importar" aria-selected="${homeTab==='importar'}">${icon('upload',17)} Importar</button></nav>`:''}
    <div id="tab-simulacros" role="tabpanel" ${importTab&&homeTab!=='simulacros'?'hidden':''}>
    <nav class="categories" aria-label="Tipos de simulacro">${Object.entries(categories).map(([key,label])=>
      `<button class="secondary" type="button" data-category="${key}" aria-pressed="${category===key}">${label}</button>`).join('')}</nav>
    ${portable?'':toolsNav(profile)}
    ${portable?'':'<div id="new-banner" class="new-banner" role="status" hidden></div>'}
    ${hostPC?'<details id="phone-link" class="surface phone-link"><summary>Conectar celular</summary><p id="phone-address" class="muted">Buscando la dirección de la PC…</p></details>':''}
    <div class="catalogue-filters" id="filters"></div>
    <section id="catalogue" class="catalogue" aria-live="polite" aria-label="Simulacros disponibles"></section>
    </div>
    <p class="notice" role="alert" data-notice hidden></p>
    <div id="tab-importar" role="tabpanel" ${importTab&&homeTab==='importar'?'':'hidden'}>
    <section id="import-progress" class="import-jobs" aria-label="Importaciones en segundo plano" hidden></section>
    ${profile.admin&&hostPC?videotecaSection():''}
    ${profile.admin?`<div class="workspace workspace-admin">
      <section class="surface import-panel" aria-labelledby="upload-title">
        <h2 id="upload-title">Importar simulacro</h2>
        <form id="import-form" class="fields">
          <div class="import-fields"><label>Título <input name="title" maxlength="180" placeholder="Título del simulacro"></label>
          <label>Tipo <select name="group">${options(category)}</select></label>
          <label>Fecha del examen <input type="date" name="fecha"></label>
          <label>Tema <input name="tema" list="topics" maxlength="80" placeholder="Derecho Penal"></label></div>
          <datalist id="topics">${(config.topics||[]).map(topic=>`<option value="${escapeText(topic)}">`).join('')}</datalist>
          <button id="drop" type="button" class="drop"><span class="upload-mark">${icon('upload',24)}</span>
            <strong>Arrastra el MP4, MP3, PDF, PPT o MD</strong><span>o selecciona los archivos</span>
            <small>MP4 o MP3 · Hasta ${config.maxMB} MB</small></button>
          <input type="file" id="source" accept=".mp4,.mp3,.pdf,.ppt,.pptx,.md" multiple hidden>
          <ul id="selected-files" class="plain-list" aria-label="Archivos seleccionados"></ul>
          <button type="submit">${portable?'Simular importación':'Procesar y guardar'}</button>
        </form><p class="configuration" id="config-copy"></p>
      </section>
      </div>`:''}
    ${showDrive?driveSection():''}
    </div>`;
  for(const button of app.querySelectorAll('[data-tab]')) button.onclick=()=>{
    homeTab=button.dataset.tab;
    for(const tab of app.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected',String(tab===button));
    $('#tab-simulacros').hidden=homeTab!=='simulacros';
    $('#tab-importar').hidden=homeTab!=='importar';
  };
  if(portable) $('#demo-profile').onchange=async event=>{
    const id=event.currentTarget.value;
    try{
      await progressQueue;
      ({profile}=await request('/api/demo/profile',{method:'POST',data:{id}}));
      catalogueRows=[];
      showHome();
    }catch(reason){notice(reason.message);}
  };
  if($('#password-toggle')){
    const form=$('#password-form'),toggle=$('#password-toggle');
    toggle.onclick=()=>{form.hidden=!form.hidden;toggle.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden) form.elements.current.focus();};
    form.onsubmit=async event=>{
      event.preventDefault();
      const {current,next,again}=form.elements,status=$('#password-status');
      if(next.value!==again.value){status.textContent='Las dos contraseñas nuevas no coinciden.';return;}
      try{
        await request('/api/clave',{method:'POST',data:{current:current.value,next:next.value}});
        form.reset();status.textContent='Contraseña cambiada. Úsala la próxima vez que ingreses.';
      }catch(reason){status.textContent=reason.message;}
    };
  }
  if(!portable) $('#logout').onclick=async()=>{
    try{await progressQueue;await request('/api/logout',{method:'POST'});liveFeed?.close();liveFeed=null;profile=null;resetAnnouncements();showLogin();}
    catch(reason){notice(reason.message);}
  };
  for(const button of app.querySelectorAll('[data-category]')) button.onclick=()=>{
    category=button.dataset.category;
    for(const tab of app.querySelectorAll('[data-category]')) tab.setAttribute('aria-pressed',String(tab===button));
    if($('#import-form')) $('#import-form').elements.group.value=category;
    renderCatalogue();
  };
  if(profile.admin){
    setupImport();
    renderImportJobs();
    if(!portable){
      void pollImports();
      setupBackgroundStatus(()=>{void pollImports();void loadCatalogue();});
    }
  }
  if(!portable) bindTools(app);
  setupDrive();
  setupVideoteca();
  if(!portable){
    watchCatalogue();
    if(hostPC) void showPhoneAddress();
  }
  void loadCatalogue();
  if(error) notice(error);
}

async function showPhoneAddress(){
  const output=$('#phone-address');
  if(!output) return;
  try{
    const {addresses}=await request('/api/connect');
    if(!output.isConnected) return;
    if(!addresses.length){
      output.textContent='Conecta la PC a la misma red que el celular para mostrar su dirección.';
      return;
    }
    output.replaceChildren();
    const guide=document.createElement('span');
    guide.textContent='En Android abre TEST-GO y escribe esta dirección. En iPhone ábrela en Safari.';
    output.append(guide);
    for(const address of addresses){
      const line=document.createElement('span');
      line.className='phone-url';
      const value=document.createElement('code');
      value.textContent=address;
      const copy=document.createElement('button');
      copy.className='secondary';
      copy.type='button';
      copy.textContent='Copiar';
      copy.onclick=async()=>{
        try{await navigator.clipboard.writeText(address);copy.textContent='Copiado';}
        catch{notice('Puedes seleccionar y copiar la dirección manualmente.');}
      };
      line.append(value,copy);
      output.append(line);
    }
  }catch(error){if(output.isConnected) output.textContent=error.message;}
}

function watchCatalogue(){
  const status=label=>{const element=$('#live-status'); if(element) element.textContent=label;};
  if(liveFeed){
    status(liveFeed.readyState===EventSource.OPEN?'Repositorio en vivo':'Reconectando actualizaciones…');
    return;
  }
  if(typeof EventSource!=='function') {status('Actualizaciones al volver al repositorio');return;}
  liveFeed=new EventSource('/api/events');
  liveFeed.addEventListener('ready',()=>{
    status('Repositorio en vivo');
    if(screen==='home') void loadCatalogue();
  });
  liveFeed.addEventListener('catalogue',()=>{if(screen==='home'){void loadCatalogue();if(profile?.admin) void pollImports();}});
  liveFeed.onerror=()=>status('Reconectando actualizaciones…');
}

if(!portable){
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&screen==='home'&&profile){
      if(liveFeed&&liveFeed.readyState===EventSource.CLOSED){liveFeed.close();liveFeed=null;watchCatalogue();}
      void loadCatalogue();
      if(hostPC) void showPhoneAddress();
    }
  });
}

// Importación de la carpeta «VIDEOTECA PARA TEST-GO» desde esta PC (solo el creador).
function videotecaSection(){
  return `<section class="surface flow videoteca" id="videoteca-panel" aria-labelledby="videoteca-title">
    <h2 id="videoteca-title">Importar desde la videoteca de Drive</h2>
    <ul id="videoteca-needs" class="videoteca-needs"></ul>
    <form id="keys-form" class="fields keys-form" hidden>
      <label>Clave de Groq<input name="groq" autocomplete="off" spellcheck="false" placeholder="gsk_…"></label>
      <label>Clave de Anthropic (opcional)<input name="anthropic" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"></label>
      <button type="submit" class="secondary">Guardar claves</button></form>
    <div class="actions"><button type="button" id="videoteca-start">${icon('upload',17)} Importar</button>
      <button type="button" class="secondary" id="videoteca-pause" hidden>Pausar</button>
      <button type="button" class="text-button" id="keys-toggle">Claves</button></div>
    <p id="videoteca-stage" class="configuration" role="status"></p>
    <details id="videoteca-details"><summary>Detalle</summary><pre id="videoteca-log" class="videoteca-log"></pre></details>
  </section>`;
}

let videotecaTimer=null,videotecaCount=-1;
function setupVideoteca(){
  if(!$('#videoteca-panel')) return;
  clearTimeout(videotecaTimer);
  $('#keys-toggle').onclick=()=>{const form=$('#keys-form');form.hidden=!form.hidden;if(!form.hidden) form.elements.groq.focus();};
  $('#keys-form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    try{
      const state=await request('/api/claves-ia',{method:'POST',data:{groq:form.elements.groq.value,anthropic:form.elements.anthropic.value}});
      form.reset();form.hidden=true;
      notice('Claves guardadas en esta PC.');
      renderVideoteca(state);
    }catch(reason){notice(reason.message);}
  };
  $('#videoteca-start').onclick=async event=>{
    event.currentTarget.disabled=true;
    try{renderVideoteca(await request('/api/videoteca',{method:'POST'}));$('#videoteca-details').open=true;}
    catch(reason){notice(reason.message);void updateVideoteca();}
  };
  $('#videoteca-pause').onclick=async()=>{
    try{await request('/api/videoteca/pausa',{method:'POST'});}catch(reason){notice(reason.message);}
    void updateVideoteca();
  };
  void updateVideoteca();
}

function renderVideoteca(state){
  if(!$('#videoteca-panel')) return;
  const needs=state.needs||{};
  const rows=[
    [needs.drive,'Falta vincular Google Drive (más abajo).'],
    [needs.audio,'Falta el motor de audio: instala la versión nueva.'],
    [needs.transcription,'Falta la clave de Groq: pulsa «Claves».']
  ];
  // Solo se muestra lo que falta; lo que está listo no ocupa espacio.
  const missing=rows.filter(([ok])=>!ok);
  $('#videoteca-needs').hidden=!missing.length;
  $('#videoteca-needs').innerHTML=missing.map(([,text])=>`<li class="missing">✖ ${escapeText(text)}</li>`).join('');
  const ready=needs.drive&&needs.audio&&needs.transcription;
  if(!needs.transcription&&needs.envFile) $('#keys-form').hidden=false;
  $('#keys-toggle').hidden=!needs.envFile;
  $('#videoteca-start').disabled=state.running||!ready;
  $('#videoteca-pause').hidden=!state.running;
  $('#videoteca-stage').textContent=state.running?(state.stage||'Importando…')+' Ya hay '+state.imported+' simulacro(s) de la videoteca.':
    state.error?'Se detuvo: '+state.error:
    state.failed?.length?'No se pudieron importar: '+state.failed.map(row=>row.name).join(', ')+'.':'';
  const log=$('#videoteca-log');
  log.textContent=(state.lines||[]).join('\n')||'Aún no hay avance.';
  log.scrollTop=log.scrollHeight;
  if(videotecaCount>=0&&state.imported!==videotecaCount) void loadCatalogue();
  videotecaCount=state.imported;
  clearTimeout(videotecaTimer);
  videotecaTimer=setTimeout(()=>void updateVideoteca(),state.running?4000:30000);
}

async function updateVideoteca(){
  if(!$('#videoteca-panel')) return;
  try{renderVideoteca(await request('/api/videoteca'));}
  catch(reason){if($('#videoteca-stage')) $('#videoteca-stage').textContent=reason.message;}
}

function driveSection(){
  return `<section class="surface flow drive-tools" id="drive-panel"><h2>Google Drive</h2>
    <p class="configuration" id="drive-status">Comprobando conexión…</p>
    <div id="drive-setup" hidden>
      ${profile.admin?`<ol class="drive-steps"><li>Instala <a href="https://www.google.com/drive/download/" target="_blank" rel="noopener">Google Drive para escritorio</a> en esta PC.</li>
        <li>Inicia sesión en Drive con la cuenta del creador.</li>
        <li>Listo: TEST-GO detecta la unidad (por ejemplo <code>G:\\Mi unidad</code>) y sincroniza solo en <code>Mi unidad\\TEST-GO</code>. Repite en cada PC.</li></ol>
      <div class="actions"><button type="button" class="secondary" id="drive-find">Buscar de nuevo</button></div>
      <details><summary>Otra opción (avanzada): cliente OAuth de Google Cloud</summary><p class="muted">Guarda el archivo <code>client_secret….json</code> en Descargas; TEST-GO lo detecta solo y aparece <strong>Conectar con Google</strong>. Es necesaria para que los alumnos sincronicen desde sus propias PC.</p></details>`:''}
      <details ${profile.admin?'':'open'}><summary>${profile.admin?'¿Ya configuraste Drive en otra PC? Usa su código':'Código de invitación del creador'}</summary>
        <form id="drive-config" class="fields">
          <label>Código de invitación<input name="code" autocomplete="off" spellcheck="false" placeholder="SGO1-…"></label>
          <button type="submit" class="secondary">Guardar código</button>
        </form></details>
    </div>
    <div class="actions"><a class="button" id="drive-connect" href="/api/drive/connect" hidden>Conectar con Google</a>
      <button id="sync" hidden>${icon('refresh',17)} ${profile.admin?'Guardar y actualizar en Drive':'Actualizar desde Drive'}</button>
      <a id="drive-link" target="_blank" rel="noopener" hidden>Abrir carpeta TEST-GO</a>
      <button class="text-button" id="drive-disconnect" hidden>Desvincular</button></div>
    <details id="drive-invite" hidden><summary>Invitar a los alumnos</summary>
      <p class="muted">Cada alumno instala TEST-GO en su PC, ingresa con su correo, pega este código en <strong>Google Drive</strong> y pulsa <strong>Conectar con Google</strong> con su propia cuenta. Verá los simulacros y guardará su avance en su subcarpeta; no podrá modificar los simulacros. Este mismo código sirve para configurar otra PC tuya.</p>
      <textarea id="invite-code" rows="3" readonly></textarea>
      <div class="actions"><button type="button" class="secondary" id="copy-invite">Copiar código</button></div>
      <p class="muted" id="drive-shared"></p></details>
  </section>`;
}

function setupDrive(){
  if(!$('#drive-panel')) return;
  void updateDrive();
  $('#sync').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    button.classList.add('spinning');
    $('#drive-status').textContent=profile.admin?'Guardando en Drive y trayendo los cambios de tus otras PC…':'Trayendo los simulacros y guardando tu avance…';
    try{
      await request('/api/drive/sync',{method:'POST'});
      await loadCatalogue();
      notice(profile.admin?'Listo: los cambios quedaron guardados en el Drive y se verán al ingresar desde otra PC o el celular.':'Listo: simulacros y avance actualizados.');
    }catch(reason){notice(reason.message);}
    finally{button.classList.remove('spinning');if(screen==='home'){button.disabled=false;void updateDrive();}}
  };
  $('#drive-config').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget, code=form.elements.code.value.trim();
    if(!code) return notice('Pega el código de invitación.');
    try{
      await request('/api/drive/config',{method:'POST',data:{code}});
      notice('');
      void updateDrive();
    }catch(reason){notice(reason.message);}
  };
  if($('#drive-find')) $('#drive-find').onclick=()=>void updateDrive();
  $('#drive-disconnect').onclick=async()=>{
    if(!confirm('¿Desvincular Google Drive en esta PC? Los datos locales se conservan.')) return;
    try{await request('/api/drive/disconnect',{method:'POST'});void updateDrive();}
    catch(reason){notice(reason.message);}
  };
  $('#copy-invite').onclick=async()=>{
    const field=$('#invite-code');
    try{await navigator.clipboard.writeText(field.value);notice('Código copiado. Envíalo a cada alumno.');}
    catch{field.select();document.execCommand?.('copy');}
  };
}

async function updateDrive(){
  const panel=$('#drive-status');
  if(!panel) return;
  if(portable){
    panel.textContent='Vista de demostración. El vínculo con Google Drive se autoriza desde la aplicación completa. Aquí el avance se guarda en este navegador.';
    return;
  }
  try{
    const drive=await request('/api/drive');
    if(!panel.isConnected) return;
    const when=drive.last?' · Última sincronización '+new Date(drive.last).toLocaleString('es-PE'):' · Sincronización en curso.';
    const role=drive.role==='creador'?'Conectado con '+drive.owner+'. Simulacros, avances, estadísticas y alumnos se guardan en la carpeta TEST-GO y se comparten con tus otras PC y el celular':
      'PC de alumno ('+drive.email+'): recibe los simulacros del Drive de '+drive.owner+' y guarda tu avance en tu subcarpeta';
    panel.textContent=drive.error||(drive.connected?role+when:
      drive.configured?(profile.admin?'Pulsa «Conectar con Google» e ingresa con '+drive.owner+' (solo la primera vez en esta PC).':
        'Conecta tu cuenta de Google ('+profile.login+') para recibir los simulacros y guardar tu avance.'):
      profile.admin?'Guardado solo en esta PC. Falta configurar Google Drive una vez.':
        'Guardado local activo. Pega el código de invitación que te envió el creador.');
    const local=drive.folder?.active&&!(drive.connected&&drive.role==='alumno');
    if(local){
      panel.textContent=(drive.folder.error||'Sincronización automática activa con Google Drive para escritorio en '+drive.folder.path+
        '. Simulacros, avances, estadísticas y alumnos se comparten con tus otras PC y el celular')+
        (drive.folder.last?' · Última sincronización '+new Date(drive.folder.last).toLocaleString('es-PE'):' · Sincronizando…');
    }
    const canConnect=hostPC||location.protocol==='https:';
    if(!local&&!canConnect&&!drive.connected) panel.textContent=drive.configured?'Vincula Google Drive desde TEST-GO en la PC.':'Guardado en la PC. Configura Google Drive desde TEST-GO en la PC.';
    $('#drive-setup').hidden=local||drive.configured||!canConnect;
    $('#drive-connect').hidden=local||!canConnect||!drive.configured||drive.connected&&!drive.error;
    $('#sync').hidden=!drive.connected&&!local;
    $('#drive-disconnect').hidden=!drive.connected||!canConnect;
    $('#drive-link').hidden=!drive.url;
    if(drive.url) $('#drive-link').href=drive.url;
    $('#drive-invite').hidden=!drive.invitation;
    if(drive.invitation) $('#invite-code').value=drive.invitation;
    const sharedWith=[...new Set((drive.shared||[]).map(key=>key.split(':')[0]))];
    $('#drive-shared').textContent=sharedWith.length?'Carpetas compartidas con: '+sharedWith.join(', ')+'.':'';
    // Una PC de alumno no importa ni edita simulacros: eso se hace en la PC del creador.
    const importPanel=$('.import-panel');
    if(importPanel) importPanel.hidden=drive.role==='alumno';
  }catch(error){if(panel.isConnected) panel.textContent=error.message;}
}

async function loadCatalogue(){
  const sequence=++catalogueVersion;
  try{
    await progressQueue;
    const {items}=await request('/api/exams');
    if(sequence!==catalogueVersion||screen!=='home') return;
    catalogueRows=items;
    renderCatalogue();
  }catch(error){if(screen==='home') notice(error.message);}
}

function renderFilters(rows){
  const box=$('#filters');
  if(!box) return;
  const years=[...new Set(rows.map(row=>row.fecha?.slice(0,4)).filter(Boolean))].sort();
  const months=[...new Set(rows.filter(row=>!filters.year||row.fecha?.startsWith(filters.year)).map(row=>row.fecha?.slice(5,7)).filter(Boolean))].sort();
  const topics=[...new Set(rows.map(row=>row.tema).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'es'));
  if(filters.month&&!months.includes(filters.month)) filters.month='';
  const select=(name,label,values,text=value=>value)=>`<label>${label}<select data-filter="${name}"><option value="">Todos</option>
    ${values.map(value=>`<option value="${escapeText(value)}" ${filters[name]===value?'selected':''}>${escapeText(text(value))}</option>`).join('')}</select></label>`;
  box.innerHTML=rows.length?select('year','Año',years)+select('month','Mes',months,value=>monthNames[Number(value)-1])+select('tema','Tema',topics)+
    `<label>Orden<select data-filter="order"><option value="asc" ${filters.order==='asc'?'selected':''}>Número ascendente</option>
      <option value="desc" ${filters.order==='desc'?'selected':''}>Número descendente</option></select></label>`:'';
  box.querySelectorAll('[data-filter]').forEach(element=>element.onchange=()=>{filters[element.dataset.filter]=element.value;renderCatalogue();});
}

function renderCatalogue(){
  const section=$('#catalogue');
  if(!section) return;
  const counts=new Map();
  for(const row of catalogueRows) counts.set(row.group,(counts.get(row.group)||0)+1);
  for(const button of app.querySelectorAll('[data-category]')){
    const {category:group}=button.dataset;
    button.textContent=categories[group]+(counts.has(group)?' · '+counts.get(group):'');
  }
  if(!portable) newBanner(catalogueRows);
  const inGroup=catalogueRows.filter(row=>row.group===category);
  renderFilters(inGroup);
  const key=row=>row.fecha||row.updated.slice(0,10);
  // Orden por el número del nombre: «1) …», «2) …»; los que no tienen número van al final, por fecha.
  const number=row=>{const m=/^\s*(\d+)\s*\)/.exec(row.title||'');return m?Number(m[1]):Infinity;};
  const items=inGroup.filter(row=>(!filters.year||row.fecha?.startsWith(filters.year))&&(!filters.month||row.fecha?.slice(5,7)===filters.month)&&
    (!filters.tema||row.tema===filters.tema))
    .sort((a,b)=>{const na=number(a),nb=number(b);
      if(na!==nb) return na===Infinity?1:nb===Infinity?-1:(filters.order==='desc'?nb-na:na-nb);
      return (filters.order==='desc'?-1:1)*(key(a).localeCompare(key(b))||a.title.localeCompare(b.title,'es'));});
  const timesDone=row=>Number.isFinite(row.attempts)?row.attempts:row.completed?1:0;
  const reviewLine=row=>{
    const r=row.review;
    if(!r) return '';
    const parts=[r.key.length?'claves '+r.key.length:'',r.text.length?'texto '+r.text.length:'',r.audio.length?'audio '+r.audio.length:''].filter(Boolean);
    return `<p class="muted review-line-mini">${parts.length?'Pendientes · '+parts.join(' · '):'Evidencia completa'} · Verificadas ${r.verified}/${r.total}</p>`;
  };
  // Un solo botón «Ir»: naranja si está pendiente, verde si ya se hizo, con el número de veces encima.
  const card=row=>{const times=timesDone(row);
    return `<article class="surface catalogue-card"><div>
    <h2>${escapeText(row.title)} ${row.nuevo?'<span class="badge-new">Nuevo</span>':''}</h2>
    <p class="muted">${[row.fecha?'Examen '+examDate(row.fecha):'',row.tema?escapeText(row.tema):'',row.count+' preguntas',
      row.last?.graded?'Último resultado · '+scoreLabel(row.last):''].filter(Boolean).join(' · ')}</p>${profile.admin?reviewLine(row):''}</div>
    <div class="actions"><button class="go-button ${times?'done':'pending'}" data-open="${row.id}" title="${times?'Realizado '+times+(times===1?' vez':' veces'):'Pendiente'}${row.resumable?' · intento en curso':''}">Ir${times?`<span class="go-count" aria-label="${times} ${times===1?'vez':'veces'}">${times}</span>`:''}</button>
      ${profile.admin?`<button class="secondary" data-review="${row.id}">Revisar</button><button class="secondary" data-edit="${row.id}">Organizar</button><button class="secondary danger" data-delete="${row.id}">Eliminar</button>`:''}</div></article>`;};
  const pending=items.filter(row=>!timesDone(row)),done=items.filter(row=>timesDone(row));
  const group=(key,label,rows)=>`<details class="catalogue-group ${key}" data-group="${key}" ${openGroups[key]?'open':''}>
    <summary><span>${label}</span><span class="group-count">${rows.length}</span></summary>
    <div class="catalogue-group-list">${rows.map(card).join('')||`<p class="muted catalogue-empty">${key==='pendientes'?'No tienes simulacros pendientes.':'Aún no terminas ningún simulacro.'}</p>`}</div></details>`;
  section.innerHTML=items.length?group('pendientes','Pendientes',pending)+group('realizadas','Realizadas',done):
    `<p class="muted catalogue-empty">${inGroup.length?'Ningún simulacro coincide con los filtros.':'Todavía no hay simulacros en '+categories[category]+'.'}</p>`;
  section.querySelectorAll('[data-group]').forEach(box=>box.ontoggle=()=>{openGroups[box.dataset.group]=box.open;});
  section.querySelectorAll('[data-open]').forEach(button=>button.onclick=()=>void openBank(button.dataset.open));
  section.querySelectorAll('[data-review]').forEach(button=>button.onclick=()=>void openReview(button.dataset.review));
  section.querySelectorAll('[data-edit]').forEach(button=>button.onclick=()=>editBank(items.find(row=>row.id===button.dataset.edit)));
  section.querySelectorAll('[data-delete]').forEach(button=>button.onclick=async()=>{
    const row=items.find(item=>item.id===button.dataset.delete);
    if(!window.confirm('¿Eliminar del repositorio «'+row.title+'»?')) return;
    try{await request('/api/exams/'+row.id,{method:'DELETE'});await loadCatalogue();}
    catch(error){notice(error.message);}
  });
}

function openReview(id,focus){
  if(portable) return notice('La revisión de evidencia se usa en la aplicación con servidor.');
  return showReview({app,request,icon,notice,display,setRelease:fn=>{releaseAudio=fn;},
    onBack:message=>showHome(message||''),openBank,deepReview:title=>reprocessClass(id,title,{},true)},id,{focus});
}

function editBank(row){
  display('edit');
  app.innerHTML=`<section class="surface setup"><h1>Organizar simulacro</h1><form id="edit" class="fields">
    <label>Título<input name="title" value="${escapeText(row.title)}" maxlength="180" required></label>
    <label>Tipo<select name="group">${options(row.group)}</select></label>
    <label>Fecha del examen<input type="date" name="fecha" value="${escapeText(row.fecha||'')}"></label>
    <label>Tema<input name="tema" list="topics-edit" maxlength="80" value="${escapeText(row.tema||'')}"></label>
    <datalist id="topics-edit">${(config.topics||[]).map(topic=>`<option value="${escapeText(topic)}">`).join('')}</datalist>
    <div class="actions"><button>Guardar cambios</button><button id="back" class="secondary" type="button">Volver</button></div></form>
    <p class="notice" role="alert" data-notice hidden></p></section>`;
  $('#back').onclick=()=>showHome();
  $('#edit').onsubmit=async event=>{
    event.preventDefault();
    try{
      const data=Object.fromEntries(new FormData(event.currentTarget));
      await request('/api/exams/'+row.id,{method:'PATCH',data});
      category=data.group;
      showHome();
    }catch(error){notice(error.message);}
  };
}

function setupImport(){
  const selected={},form=$('#import-form'),drop=$('#drop'),input=$('#source');
  const labels={media:'Grabación',questionnaire:'Cuestionario',presentation:'Diapositivas',transcript:'Transcripción'};
  $('#config-copy').textContent=portable?
    'Prueba el formulario y el guardado con un simulacro de ejemplo. Los archivos que selecciones no salen de tu equipo ni se procesan aquí.':
    config.localAudio?'El audio se transcribe en esta PC. El primer uso descarga el modelo de español.':
    config.transcriptionReady?'El audio se transcribe con el proveedor configurado.':
    (config.reason?config.reason+' Puedes importar un PDF y practicar con claves pendientes.':'');
  const showFiles=()=>{
    $('#selected-files').innerHTML=Object.entries(selected).map(([role,file])=>`<li>${labels[role]} · ${escapeText(file.name)} <button type="button" class="text-button" data-clear="${role}">Quitar</button></li>`).join('');
    form.querySelectorAll('[data-clear]').forEach(button=>button.onclick=()=>{
      delete selected[button.dataset.clear];
      showFiles();
    });
  };
  const collect=files=>{
    for(const file of files){
      const ext=file.name.toLowerCase().split('.').at(-1);
      // Un PDF cuyo nombre dice «diapositivas», «ppt» o «presentación» va como presentación.
      const slides=ext==='pdf'&&/diapo|ppt|presentaci/i.test(file.name);
      const role=['mp4','mp3'].includes(ext)?'media':ext==='pdf'&&!slides&&!selected.questionnaire?'questionnaire':
        ['pdf','ppt','pptx'].includes(ext)?'presentation':ext==='md'?'transcript':'';
      if(!role){notice('Elige MP4, MP3, PDF, PPT, PPTX o MD.');continue;}
      selected[role]=file;
    }
    showFiles();
  };
  drop.onclick=()=>input.click();
  input.onchange=()=>{collect(input.files);input.value='';};
  for(const event of ['dragenter','dragover','dragleave','drop']) drop.addEventListener(event,e=>{
    e.preventDefault();
    drop.classList.toggle('dragging',event==='dragenter'||event==='dragover');
    if(event==='drop') collect(e.dataTransfer.files);
  });
  form.onsubmit=event=>{
    event.preventDefault();
    const {title,group,fecha,tema}=form.elements;
    void importFiles(selected,{title:title.value.trim(),group:group.value,fecha:fecha.value,tema:tema.value.trim()});
  };
}

function updateImport(key,patch){
  const job=imports.get(key);
  if(job) Object.assign(job,patch);
  renderImportJobs();
}

function renderImportJobs(){
  const panel=$('#import-progress');
  if(!panel||!profile?.admin) return;
  const jobs=[...imports.values()].filter(job=>!dismissedImports.has(job.id));
  panel.hidden=!jobs.length;
  panel.innerHTML=jobs.map(job=>{
    const finished=['done','failed','cancelled'].includes(job.state);
    return `<article class="surface import-job" data-import="${escapeText(job.id)}">
      <div><strong>${escapeText(job.title||'Importación de simulacro')}</strong>
        <p class="muted">${escapeText(job.detail||'Preparando la importación…')}</p></div>
      ${!finished?`<div class="job-meter"><progress max="100" value="${Number(job.percent)||0}" aria-label="Avance de importación"></progress>
        <span>${Number(job.percent)||0}%</span></div>`:''}
      <div class="actions">
        ${job.state==='done'?`<button class="secondary" data-import-open="${job.id}">Abrir simulacro</button>`:''}
        <button class="secondary" data-import-action="${job.id}">${finished?'Ocultar':'Cancelar'}</button>
      </div>
    </article>`;
  }).join('');
  for(const button of panel.querySelectorAll('[data-import-open]')){
    button.onclick=()=>{
      const job=imports.get(button.dataset.importOpen);
      if(job?.group) category=job.group;
      if(job?.examId) void openBank(job.examId);
    };
  }
  for(const button of panel.querySelectorAll('[data-import-action]')){
    button.onclick=async()=>{
      const key=button.dataset.importAction,job=imports.get(key);
      if(!job) return;
      if(['done','failed','cancelled'].includes(job.state)){
        dismissedImports.add(job.id);
        renderImportJobs();
        return;
      }
      if(job.state==='uploading'){
        job.cancelled=true;
        job.xhr?.abort();
      }
      if(job.serverId) await request('/api/jobs/'+job.serverId,{method:'DELETE'}).catch(error=>notice(error.message));
      updateImport(key,{state:'cancelled',detail:'Importación cancelada.'});
    };
  }
}

async function pollImports(){
  if(pollingImports||!profile?.admin) return;
  pollingImports=true;
  try{
    let active=true;
    while(active&&profile?.admin){
      try{
        const {jobs}=await request('/api/jobs');
        active=jobs.some(job=>['queued','working'].includes(job.state))||
          [...imports.values()].some(job=>job.state==='uploading');
        for(const job of jobs){
          const before=imports.get(job.id);
          imports.set(job.id,{...before,...job,serverId:job.id});
          if(job.state==='done'&&before?.state!=='done'&&screen==='home') void loadCatalogue();
        }
        renderImportJobs();
      }catch{
        active=[...imports.values()].some(job=>['uploading','queued','working'].includes(job.state));
      }
      if(active) await wait(1600);
    }
  }finally{pollingImports=false;}
}

function upload(job,role,file,loaded,total){
  return new Promise((resolve,reject)=>{
    if(job.cancelled){reject(new Error('Importación cancelada.'));return;}
    const xhr=job.xhr=new XMLHttpRequest();
    xhr.open('PUT','/api/jobs/'+job.serverId+'/'+role);
    xhr.responseType='json';
    xhr.timeout=20*60*1000;
    xhr.setRequestHeader('Content-Type','application/octet-stream');
    xhr.upload.onprogress=event=>updateImport(job.id,{
      percent:Math.min(19,Math.round((loaded+event.loaded)/total*19)),detail:'Cargando '+file.name+'…'});
    xhr.onload=()=>xhr.status===200?resolve():reject(new Error(xhr.response?.error||'El servidor rechazó '+file.name+'.'));
    xhr.onerror=xhr.ontimeout=()=>reject(new Error('Se interrumpió la carga. Comprueba la conexión y vuelve a intentar.'));
    xhr.onabort=()=>reject(new Error('Importación cancelada.'));
    xhr.send(file);
  });
}
const wait=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));

async function queueImport({title,group,fecha='',tema='',files={},repairId,onlySaved}){
  const temporary={id:newAttempt(),title,group,state:'uploading',percent:0,detail:'Preparando la carga…'};
  imports.set(temporary.id,temporary);
  renderImportJobs();
  try{
    const entries=Object.entries(files);
    const descriptions=Object.fromEntries(entries.map(([role,file])=>[role,{name:file.name,size:file.size}]));
    const endpoint=repairId?'/api/exams/'+repairId+'/reprocesar':'/api/jobs';
    const data=repairId?{...descriptions,onlySaved}:{title,group,fecha,tema,files:descriptions};
    const {id}=await request(endpoint,{method:'POST',data});
    temporary.serverId=id;
    const track=imports.get(temporary.id);
    if(track.cancelled){await request('/api/jobs/'+id,{method:'DELETE'}).catch(()=>{});return;}
    const total=entries.reduce((sum,[,file])=>sum+file.size,0);
    let loaded=0;
    for(const [role,file] of entries){
      await upload(track,role,file,loaded,total);
      if(track.cancelled||imports.get(temporary.id)?.cancelled) return;
      loaded+=file.size;
    }
    if(!repairId||entries.length) await request('/api/jobs/'+id+'/start',{method:'POST'});
    const serverState=imports.get(id);
    imports.delete(temporary.id);
    if(!serverState) imports.set(id,{id,serverId:id,title,group,state:'queued',percent:20,detail:'Preparando el procesamiento…'});
    renderImportJobs();
    void pollImports();
  }catch(error){
    if(temporary.serverId&&imports.get(temporary.id)?.state!=='cancelled'){
      await request('/api/jobs/'+temporary.serverId,{method:'DELETE'}).catch(()=>{});
    }
    updateImport(temporary.id,{state:imports.get(temporary.id)?.cancelled?'cancelled':'failed',detail:error.message});
  }
}

async function importFiles(files,{title,group,fecha='',tema=''}){
  if(screen!=='home'||!profile?.admin) return;
  const entries=Object.entries(files);
  if(!portable&&!files.media&&!files.questionnaire) return notice('Adjunta el cuestionario PDF o una grabación.');
  for(const [role,file] of entries){
    const formats={media:/\.(mp4|mp3)$/i,questionnaire:/\.pdf$/i,presentation:/\.(pptx?|pdf)$/i,transcript:/\.md$/i};
    const max=role==='media'?config.maxMB:config.maxDocs;
    if(!formats[role].test(file.name)) return notice(file.name+' tiene un formato no admitido para este campo.');
    if(!file.size||file.size>max*1024*1024) return notice(file.name+' debe pesar entre 1 byte y '+max+' MB.');
  }
  if(portable){
    const button=$('#import-form button[type=submit]');
    button.disabled=true;
    try{
      const {id}=await request('/api/demo/import',{method:'POST',data:{title:title||'Simulacro importado de prueba',group}});
      category=group;
      await openBank(id);
    }catch(error){notice(error.message);}
    finally{button.disabled=false;}
    return;
  }
  if(!files.questionnaire&&!config.ready&&!files.transcript) return notice('Adjunta el PDF del cuestionario junto a la grabación.');
  notice('');
  const inferredTitle=(files.questionnaire||files.media||files.transcript).name.replace(/\.[^.]+$/,'').replace(/_+/g,' ').trim().slice(0,180);
  void queueImport({title:title||inferredTitle,group,fecha,tema,files:{...files}});
  showHome();
}

function reprocessClass(id,title,files={},onlySaved=false){
  showHome();
  void queueImport({title,repairId:id,files,onlySaved});
}

async function openBank(id){
  const viewer=profile;
  try{
    await progressQueue;
    if(profile!==viewer) return;
    let data=await request('/api/exams/'+id);
    if(profile!==viewer) return;
    const pending=readPending(viewer,id);
    if(pending){
      try{
        const {state}=await request('/api/exams/'+id+'/progreso',{method:'PUT',data:pending});
        writePending(viewer,id,null);
        data={...data,state};
      }catch{}
    }
    if(profile!==viewer) return;
    if(!portable) void markSeen(id);
    const {exam,audio,markdown,sources,ranking,state,note,group,meta}=data;
    startQuiz(exam,audio,{id,markdown,sources,ranking,state,note,group,meta,isDemo:portable});
  }catch(error){showHome(error.message);}
}

function saveAttempt(done=false){
  if(!quiz?.id||!profile||!attemptId) return Promise.resolve();
  const id=quiz.id, user=profile;
  const data={attempt:attemptId,answers:{...answers},confirmed:[...confirmed],current:questionIndex,deadline,done,mode};
  writePending(user,id,data);
  progressQueue=progressQueue.catch(()=>{}).then(async()=>{
    try{
      await request('/api/exams/'+id+'/progreso',{method:'PUT',data,keepalive:true});
      const latest=readPending(user,id);
      if(latest&&JSON.stringify(latest)===JSON.stringify(data)) writePending(user,id,null);
    }catch(error){if(done) notice('Avance guardado en este navegador. '+error.message);}
  });
  return progressQueue;
}

function startQuiz(data,audio,{id,isDemo=false,markdown,sources,ranking,state,note,group='diario',meta=null}={}){
  const scale=scaleFor(group,data.preguntas.length);
  quiz={...data,audio,isDemo,markdown,id,sources,ranking,group,meta,scale};
  mode=group==='examen-jnj'?'examen':'practica';
  answers={};
  confirmed=new Set();
  questionIndex=0;
  deadline=0;
  finalizing=false;
  attemptId=null;
  display('setup');
  const resume=state?.draft, last=state?.attempts?.at(-1);
  app.innerHTML=`<section class="surface setup"><button class="text-button" id="back">${icon('back',17)} Volver al inicio</button>
    <div class="ready-icon">${icon('check',25)}</div><h1>${escapeText(quiz.titulo_simulacro)}</h1>
    <p>${quiz.preguntas.length} preguntas · ${isDemo&&!library?'Examen de prueba':escapeText(categories[group]||'Simulacro guardado')}${meta?.fecha?' · Examen '+examDate(meta.fecha):''}${meta?.tema?' · '+escapeText(meta.tema):''}</p>
    <p class="muted">${scale==='jnj'?'Calificación JNJ sobre 100 · '+(Math.round(1000/quiz.preguntas.length)/10).toLocaleString('es-PE')+' puntos por acierto':'Nota vigesimal sobre 20'}${quiz.preguntas.some(q=>!q.respuesta_correcta)?' · Hay claves pendientes: el resultado será provisional':''}</p>
    <label for="mode-select">Modalidad</label><select id="mode-select">
      <option value="practica" ${mode==='practica'?'selected':''}>Práctica · comprobar cada respuesta</option>
      <option value="examen" ${mode==='examen'?'selected':''}>Examen · claves y explicaciones al finalizar</option></select>
    ${note?`<p class="configuration">${escapeText(note)}</p>`:''}
    <label for="timer-select">Temporizador opcional</label><select id="timer-select">
      <option value="0">Sin límite de tiempo</option><option value="10">10 minutos</option>
      <option value="20">20 minutos</option><option value="40">40 minutos</option><option value="60">60 minutos</option>
    </select><div class="actions">
    ${resume?'<button id="resume">Continuar simulacro</button>':''}
    <button id="start">${resume||last?'Iniciar nuevo intento':'Empezar simulacro'} ${icon('arrow',18)}</button>
    ${last?'<button class="secondary" id="last-result">Revisar último resultado</button>':''}
    ${!isDemo&&profile?.admin?`
      ${audio||markdown?'<button class="secondary" id="reprocess">Volver a analizar las fuentes</button>':''}
      ${audio?'<button class="secondary" id="retry-transcript">Completar la transcripción</button>':
        '<button class="secondary" id="repair-media-open">Adjuntar MP4 o MP3 original</button><input id="repair-media" type="file" accept=".mp4,.mp3" hidden>'}
      <button class="secondary" id="add-md">Complementar con transcripción MD</button>
      <button class="secondary" id="open-review">Revisar evidencia</button>
      <input type="file" id="add-md-file" accept=".md,text/markdown" hidden>`:''}</div>
    <p class="notice" data-notice role="alert" hidden></p></section>`;
  if($('#reprocess')) $('#reprocess').onclick=()=>reprocessClass(id,quiz.titulo_simulacro,{},true);
  if($('#retry-transcript')) $('#retry-transcript').onclick=()=>reprocessClass(id,quiz.titulo_simulacro);
  const repairMedia=$('#repair-media');
  if(repairMedia) $('#repair-media-open').onclick=()=>repairMedia.click();
  if(repairMedia) repairMedia.onchange=()=>{
    const [file]=repairMedia.files;
    if(file&&/\.(mp4|mp3)$/i.test(file.name)) reprocessClass(id,quiz.titulo_simulacro,{media:file});
  };
  if($('#add-md')){
    const input=$('#add-md-file');
    $('#add-md').onclick=()=>input.click();
    input.onchange=()=>{
      const file=input.files[0];
      if(file&&/\.md$/i.test(file.name)) reprocessClass(id,quiz.titulo_simulacro,{transcript:file});
    };
  }
  $('#back').onclick=()=>showHome();
  if($('#open-review')) $('#open-review').onclick=()=>void openReview(id);
  $('#mode-select').onchange=event=>{mode=event.target.value;};
  $('#start').onclick=()=>{
    const minutes=Number($('#timer-select').value);
    deadline=minutes?Date.now()+minutes*60000:0;
    attemptId=id?newAttempt():null;
    void saveAttempt();
    renderQuestion(true);
  };
  if(resume) $('#resume').onclick=()=>{
    answers={...resume.answers};confirmed=new Set(resume.confirmed||[]);questionIndex=resume.current;deadline=resume.deadline;attemptId=resume.attempt;
    mode=resume.mode==='examen'?'examen':'practica';
    renderQuestion(true);
  };
  if(last) $('#last-result').onclick=()=>{answers={...last.answers};results();};
}

function finishAttempt(expired=false){
  if(finalizing||screen!=='quiz') return;
  finalizing=true;
  results(expired);
  void saveAttempt(true);
}

function renderQuestion(focus=false){
  if(screen!=='quiz') display('quiz');
  releaseAudio?.();
  releaseAudio=null;
  clearInterval(timer);
  const total=quiz.preguntas.length, q=quiz.preguntas[questionIndex], current=questionIndex+1;
  const answered=Object.keys(answers).length;
  app.innerHTML=`<div class="question-top"><div><p class="muted">${escapeText(quiz.titulo_simulacro)}</p><h1>Pregunta ${current} de ${total}</h1>${mode==='examen'?'<p class="mode-tag">Modalidad examen</p>':''}</div>
      ${deadline?`<span class="timer">${icon('clock',18)} <span id="clock" class="mono"></span></span>`:''}</div>
    <div class="quiz-layout">
    <section class="surface question-card">${caseBlock(q.enunciado)}<h2 id="stem" tabindex="-1">${escapeText(stemText(q.enunciado))}</h2>
    <fieldset ${confirmed.has(q.id)?'disabled':''}><legend class="sr-only">Alternativas</legend>
      ${q.alternativas.map(({letra,texto})=>`<label class="option"><input type="radio" name="answer" value="${letra}" ${answers[q.id]===letra?'checked':''}>
      <span class="letter">${letra}</span><span>${escapeText(texto)}</span><span class="radio-dot" aria-hidden="true"></span></label>`).join('')}
    </fieldset>
    ${confirmed.has(q.id)?`<section class="question-feedback" id="question-feedback" tabindex="-1">
      <h3>${q.respuesta_correcta?'Respuesta correcta':'Clave pendiente de verificar'}</h3>
      ${q.respuesta_correcta?`<p><strong>${escapeText(formatOption(q,q.respuesta_correcta))}</strong></p>`:''}
      <p>${q.respuesta_correcta?(answers[q.id]===q.respuesta_correcta?'Tu respuesta es correcta.':'Tu respuesta es '+escapeText(formatOption(q,answers[q.id]))+'.'):'Tu respuesta es '+escapeText(formatOption(q,answers[q.id]))+'.'}</p>
      ${keyControl(q)}${evidencePanel(q)}<p class="notice" data-notice role="alert" hidden></p>
    </section>`:mode==='examen'?'<p class="muted">Modalidad examen · las claves y explicaciones se muestran al finalizar.</p>':`<button id="check-question" ${answers[q.id]?'':'disabled'}>Comprobar respuesta</button>`}
    <div class="question-controls"><button id="previous" class="secondary" ${current===1?'disabled':''}>${icon('back',17)} Anterior</button>
      <button id="next" class="secondary" ${current===total?'disabled':''}>Siguiente ${icon('arrow',17)}</button></div></section>
    <aside class="surface question-nav"><h2>Hoja de respuestas</h2><p class="muted" id="answer-count">${answered} de ${total} respondidas</p>
      <progress id="exam-progress" value="${answered}" max="${total}" aria-labelledby="answer-count"></progress>
      <div class="question-positions">${quiz.preguntas.map((item,index)=>`<button class="position ${answers[item.id]?'answered':''}" data-position="${index}" aria-current="${index===questionIndex?'step':'false'}" aria-label="Pregunta ${index+1}${answers[item.id]?', respondida':''}">${index+1}</button>`).join('')}</div>
      <button id="finish">Finalizar y calificar simulacro</button></aside></div>`;
  const move=index=>{questionIndex=index;void saveAttempt();renderQuestion(true);};
  $('#previous').onclick=()=>move(questionIndex-1);
  $('#next').onclick=()=>move(questionIndex+1);
  const check=$('#check-question');
  if(check) check.onclick=()=>{
    if(!answers[q.id]) return;
    confirmed.add(q.id);
    void saveAttempt();
    renderQuestion();
    $('#question-feedback')?.focus();
  };
  else bindPlayers([[String(q.id),audioSource(q)]]);
  bindKeyControls(()=>renderQuestion());
  app.querySelectorAll('[data-position]').forEach(button=>button.onclick=()=>move(Number(button.dataset.position)));
  app.querySelectorAll('input[name=answer]').forEach(radio=>radio.onchange=()=>{
    if(confirmed.has(q.id)) return;
    answers[q.id]=radio.value;
    if(check) check.disabled=false;
    void saveAttempt();
    const count=Object.keys(answers).length;
    $('#answer-count').textContent=count+' de '+total+' respondidas';
    $('#exam-progress').value=count;
    const button=$('[data-position="'+questionIndex+'"]');
    button.classList.add('answered');
    button.setAttribute('aria-label','Pregunta '+current+', respondida');
  });
  $('#finish').onclick=()=>{
    const unanswered=total-Object.keys(answers).length;
    if(!unanswered){finishAttempt();return;}
    dialog.returnValue='';
    document.querySelector('#dialog-detail').textContent=unanswered===1?'Queda una pregunta sin responder. ¿Deseas terminar?':
      'Quedan '+unanswered+' preguntas sin responder. ¿Deseas terminar?';
    dialog.showModal();
  };
  if(focus) $('#stem').focus();
  if(deadline){
    function tick(){
      const left=Math.max(0,Math.ceil((deadline-Date.now())/1000));
      if(!left){if(dialog.open) dialog.close();finishAttempt(true);return;}
      $('#clock').textContent=timeLabel(left);
    }
    timer=setInterval(tick,500);
    tick();
  }
}
dialog.addEventListener('close',()=>{if(dialog.returnValue==='finish'&&screen==='quiz') finishAttempt();});

// 4 · Clave consignada a mano: el creador la fija desde la revisión y la nota se recalcula
// (también para los alumnos, porque la calificación se hace siempre con la clave vigente).
function keyControl(q){
  if(quiz.isDemo||!quiz.id) return '';
  if(!profile?.admin) return q.respuesta_correcta?'':'<p class="muted">La clave aún no está confirmada. Cuando el creador la consigne, tu nota se recalculará sola.</p>';
  return `<div class="set-key" data-key-for="${q.id}"><span>${q.respuesta_correcta?'¿La clave es otra? Consigna la correcta:':'Consigna la respuesta correcta:'}</span>
    ${q.alternativas.map(({letra})=>`<button type="button" class="secondary ${letra===q.respuesta_correcta?'current':''}" data-setkey="${letra}" aria-pressed="${letra===q.respuesta_correcta}">${letra}</button>`).join('')}</div>`;
}
function bindKeyControls(rerender){
  app.querySelectorAll('[data-setkey]').forEach(button=>button.onclick=async()=>{
    const id=Number(button.closest('[data-key-for]').dataset.keyFor),letter=button.dataset.setkey;
    const q=quiz.preguntas.find(item=>item.id===id);
    if(!q||letter===q.respuesta_correcta) return;
    if(q.respuesta_correcta&&!confirm('La clave registrada es '+q.respuesta_correcta+'. ¿Cambiarla a '+letter+' para todos los usuarios?')) return;
    button.disabled=true;
    try{
      const {question,source}=await request('/api/exams/'+quiz.id+'/revision/'+id,{method:'PATCH',
        data:{respuesta_correcta:letter,keySource:'creador',verified:{key:true}}});
      q.respuesta_correcta=question.respuesta_correcta;
      quiz.sources={...quiz.sources,[id]:source||quiz.sources?.[id]};
      rerender(id);
      notice('Clave '+letter+' consignada en la pregunta '+id+'. La nota se recalculó.');
    }catch(error){button.disabled=false;notice(error.message,true);}
  });
}
function formatOption(question,key){
  if(!key) return 'Sin responder';
  const option=question.alternativas.find(item=>item.letra===key);
  return key+' · '+(option?.texto||'');
}
function audioSource(q){
  const clip=quiz.sources?.[q.id]?.clip;
  if(clip?.url) return {...clip,path:clip.url,from:0,to:clip.duration};
  const from=q.audio_inicio_segundos,to=q.audio_fin_segundos;
  if(quiz.audio&&Number.isFinite(from)&&Number.isFinite(to)) return {path:quiz.audio,from,to,start:from,end:to};
  return null;
}
function audioPanel(id,clip,label){
  if(!clip) return '';
  return `<div class="player" data-player="${id}">
    <button class="play-button secondary" data-play type="button">${icon('play',17)} <span>${label} (${timeLabel(clip.start)}–${timeLabel(clip.end)})</span></button>
    <label class="speed">Velocidad<select data-speed>
      ${[1,1.25,1.5,2,2.5].map(rate=>`<option value="${rate}">${rate}×</option>`).join('')}</select></label>
    <div class="seek-row"><span class="mono" data-offset>00:00</span><input data-seek type="range" min="0" max="${clip.to-clip.from}" step=".05" value="0" disabled aria-label="Progreso del extracto"><span class="mono">${timeLabel(clip.to-clip.from)}</span></div>
  </div>`;
}
function evidencePanel(q){
  const source=quiz.sources?.[q.id];
  const text=source?.transcript;
  const summary=quiz.isDemo?q.explicacion_detallada:'';
  const clip=audioSource(q);
  const heading=source?.kind==='discussion'?'Leer el tramo de la clase':
    source?.origin==='imported'||source?.origin==='mixed'?'Leer transcripción de la clase aportada':'Leer transcripción de la clase';
  return `<div class="solution-evidence">
    ${text||summary?`<details><summary>${text?heading:'Leer justificación de prueba'}</summary>
      ${!text&&summary?`<p class="explanation">${escapeText(summary)}</p>`:''}
      ${text?`<blockquote>${escapeText(text)}</blockquote>`:source?.quote?`<blockquote>${escapeText(source.quote)}</blockquote>`:''}
    </details>`:'<p class="muted">Texto de la clase pendiente de vincular.</p>'}
    ${source?.keySource==='analisis'?'<p class="notice">Clave sugerida por análisis jurídico'+(source.aiKey?.proveedor==='groq'?' (IA gratuita Groq, confianza '+(source.aiKey.confianza||'media')+')':'')+': la docente no la dijo con claridad en la clase. Revísala.</p>':''}
    ${source?.estimated?.filter(part=>!(part==='key'&&source.keySource==='analisis')).length?`<p class="muted">Completado automáticamente por la segunda revisión (${source.estimated.filter(part=>!(part==='key'&&source.keySource==='analisis')).map(part=>({key:'clave',text:'texto',audio:'audio'})[part]).join(', ')}).</p>`:''}
    ${source?.pdfNote?`<details><summary>Leer sustento de la diapositiva</summary><blockquote>${escapeText(source.pdfNote)}</blockquote></details>`:''}
    ${source?.keySlide?`<p class="muted">Tabla de claves · Diapositiva ${source.keySlide}</p>`:''}
    ${audioPanel(q.id,clip,'Escuchar extracto de la clase')}
    ${!clip&&!quiz.isDemo?'<p class="muted">Audio de esta pregunta pendiente de vincular.</p>':''}</div>`;
}
function rankAudio(ranking){
  const clip=ranking?.clip;
  return clip?.url?{...clip,path:clip.url,from:0,to:clip.duration}:null;
}
function bindPlayers(entries){
  let active,player,audio;
  function stop(){
    if(!active) return;
    player.stop();
    active.button.innerHTML=active.label;
    active.range.disabled=true;
    audio.removeAttribute('src');
    audio.load();
    audio.remove();
    active=null;
  }
  releaseAudio=stop;
  for(const [key,clip] of entries){
    const row=$('[data-player="'+key+'"]');
    if(!row||!clip) continue;
    const button=$('[data-play]',row),range=$('[data-seek]',row),speed=$('[data-speed]',row),offset=$('[data-offset]',row);
    const label=button.innerHTML;
    button.onclick=()=>{
      notice('');
      if(active?.key!==key){
        stop();
        active={key,button,range,label};
        audio=document.createElement('audio');
        audio.hidden=true;
        audio.preload='metadata';
        audio.src=clip.path;
        row.append(audio);
        player=clipAudio(audio,{update:({time,start,playing})=>{
          if(active?.key!==key) return;
          button.innerHTML=playing?icon('pause',17)+' <span>Pausar extracto</span>':label;
          range.disabled=false;
          range.value=time-start;
          offset.textContent=timeLabel(time-start);
        },onError:notice});
      }
      void player.play({id:key,start:clip.from,end:clip.to},Number(speed.value));
    };
    speed.onchange=()=>{if(active?.key===key) player.speed(key,Number(speed.value));};
    range.oninput=()=>{if(active?.key===key) player.seek(key,Number(range.value));};
  }
}
function rankingPanel(ranking,report){
  if(!ranking?.entries?.length) return '<section class="surface rank"><h2>Ranking de la docente</h2><p class="muted">No se identificó un ranking anunciado al cierre.</p></section>';
  const login=String(profile?.login||'');
  const label=login.includes('@')&&!/@demo\.local$/i.test(login)?login:(profile?.name||'Tú');
  const {rows,me}=rankingWithUser(ranking,report,label);
  const title=quiz.isDemo&&!library?'Ranking de demostración':'Ranking del simulacro';
  const top=me&&me.place<=3;
  return `<section class="surface rank ${top?'rank-win':''}"><h2>${title}</h2>
    ${me?`${top?'<p class="stars" aria-hidden="true">✦ ★ ✦</p>':''}<p class="rank-celebrate">${top?'¡Quedas en el puesto '+me.place+'!':'Quedas en el puesto '+me.place+'.'}</p>`:''}
    <ol>${rows.map(row=>`<li class="${row.me?'me':''}"><strong>Puesto ${row.place}</strong><span>${escapeText(row.name||'Nombre por confirmar')}${row.me?' (tú)':''}</span>
      <span>${[Number.isFinite(row.points)?'Nota '+row.points.toLocaleString('es-PE'):null,Number.isFinite(row.score)?row.score+' aciertos':null].filter(Boolean).join(' · ')||'Puntaje no confirmado'}</span></li>`).join('')}</ol>
    <p class="muted">Ranking anunciado por la docente en la clase${me?', con tu nota en su lugar':''}.</p>
    ${audioPanel('ranking',rankAudio(ranking),'Escuchar ranking de la clase')}</section>`;
}

function results(expired=false){
  display('results');
  const report=grade(quiz.preguntas,answers,{scale:quiz.scale});
  const verdict=report.verdict;
  app.innerHTML=`<section class="surface result-hero"><div><p class="muted">${escapeText(quiz.titulo_simulacro)}</p>
    <h1 id="result-title" tabindex="-1">Resultado del simulacro</h1>${expired?'<p>El tiempo del simulacro terminó.</p>':''}
    <div class="result-counts"><span><b>${report.correct}</b> Aciertos</span><span><b>${report.incorrect}</b> Errores</span>
      <span><b>${report.unanswered}</b> Omitidas</span>
      ${report.graded<report.items.length?`<span><b>${report.items.length-report.graded}</b> Claves pendientes</span>`:''}</div></div>
    <div class="score ${verdict?'verdict-'+verdict.level:''}"><strong>${report.scale==='jnj'?(report.points===null?'—':report.points.toLocaleString('es-PE')):report.percent===null?'—':report.percent+'%'}</strong>
      <span>${scoreLabel(report)}</span>${verdict?`<span class="verdict-label">${verdict.label}</span>`:''}
      ${report.provisional&&report.points!==null?'<span class="muted">Resultado provisional: faltan claves por confirmar.</span>':''}</div></section>
    ${rankingPanel(quiz.ranking,report)}
    <div class="review-heading"><h2>Revisa tus respuestas</h2><div class="actions">
      ${quiz.markdown?`<a class="secondary button" href="${escapeText(quiz.markdown)}" download>${icon('download',17)} Fuentes (.md)</a>`:''}
      <button class="secondary" id="new-quiz">Volver al inicio</button></div></div>
    <p class="notice" data-notice role="alert" hidden></p>
    <div class="review-list">${report.items.map(({question:q,chosen,correct})=>{
      const verdict=correct===null?'Clave pendiente':correct?'Correcta':chosen?'Incorrecta':'Omitida';
      return `<article class="surface review-card ${correct?'correct':chosen&&correct===false?'wrong':'omitted'}" data-review="${q.id}">
        <div class="review-line"><span>Pregunta ${q.id}</span><span class="verdict">${icon(correct?'check':chosen&&correct===false?'x':'list',16)} ${verdict}</span></div>
        ${caseBlock(q.enunciado)}<h3>${escapeText(stemText(q.enunciado))}</h3>
        <ul class="review-options">${q.alternativas.map(({letra,texto})=>{
          const right=letra===q.respuesta_correcta,mine=letra===chosen;
          const tags=[right?'Correcta':'',mine?'Tu respuesta':''].filter(Boolean);
          return `<li class="${right?'is-correct':''} ${mine&&!right?'is-wrong':''} ${mine?'is-chosen':''}"><span class="letter">${letra}</span><span>${escapeText(texto)}</span>${tags.length?`<span class="review-tag">${tags.join(' · ')}</span>`:''}</li>`;
        }).join('')}</ul>
        ${!chosen?'<p class="muted">No marcaste esta pregunta.</p>':''}${!q.respuesta_correcta?'<p class="muted">Clave pendiente de verificar.</p>':''}
        ${keyControl(q)}${evidencePanel(q)}</article>`;
    }).join('')}</div>
    <div class="actions review-end"><button id="to-top"><span aria-hidden="true">↑</span> Ir al inicio</button>
      <button class="secondary" id="to-list">Volver a la lista de simulacros</button></div>`;
  $('#new-quiz').onclick=()=>showHome();
  $('#to-list').onclick=()=>showHome();
  $('#to-top').onclick=()=>{window.scrollTo({top:0,behavior:'smooth'});$('#result-title').focus({preventScroll:true});};
  bindKeyControls(id=>{results(expired);document.querySelector('[data-review="'+id+'"]')?.scrollIntoView({block:'center'});});
  $('#result-title').focus();
  bindPlayers([...quiz.preguntas.map(q=>[String(q.id),audioSource(q)]),['ranking',rankAudio(quiz.ranking)]]);
}

setupInsights({app,request,icon,escapeText,notice,display,examDate,audioPanel,bindPlayers,
  showHome:()=>showHome(),openBank,openReview,refresh:()=>renderCatalogue()});
{
  app.innerHTML='<p class="muted">Abriendo TEST-GO…</p>';
  request('/api/config').then(data=>{
    config=data;profile=data.profile;if(data.version&&document.querySelector('#app-version')) document.querySelector('#app-version').textContent='TEST-GO '+data.version;
    const driveMessage=portable?null:new URLSearchParams(location.search).get('drive');
    if(driveMessage) history.replaceState(null,'',location.pathname);
    showHome(driveMessage||'');
  }).catch(error=>showLogin(error.message));
}
