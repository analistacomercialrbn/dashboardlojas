const $ = (s, root=document) => root.querySelector(s);
const $$ = (s, root=document) => [...root.querySelectorAll(s)];

const PAGE_META = {
  history:['Histórico comercial','Evolução e comparação de indicadores'],
  teams:['Visão equipes','Ranking por indicador · resultados reais, metas e ritmo de fechamento'],
  overview: ['Visão Geral','Resumo executivo • faturamento, meta, ritmo e pontos de atenção'],
  carteira: ['Carteira','Saúde da carteira • novos, inativos, recuperação e oportunidades'],
  produtos: ['Mix e Produtos','Produtos • mix, concentração, desempenho e venda cruzada'],
  cidades: ['Cidades','Cobertura comercial • evolução, pontos críticos, produtos e clientes'],
  metas: ['Gestão de Metas','Planejamento • histórico, distribuição e acompanhamento'],
  pedidos: ['Pedidos & Previsão','Pedidos em carteira • situação, valor e relação com o faturamento'],
  planejamento: ['Fechamento da semana','Programação, atendimentos e pedidos dos vendedores na plataforma de atendimento']
};

const state = {
  user:null,
  dimensions:null,
  worker:null,
  loadingData:false,
  serverUpdatedAt:null,
  updateCheckTimer:null,
  checkingForUpdates:false,
  page:'overview',
  filters:{uf:[],region:'Todos',city:'Todos',year:'Todos',month:'Todos',supervisor:[],rca:[],department:[]},
  dailyMode:'yesterday',
  dailyDate:'',
  historyYear:null,
  historySource:null,
  historyGeo:null,
  historyScene:0,
  historyMode:'year',
  historyUf:'CE',
  historyPlaying:true,
  historyTimer:null,
  historyObserver:null,
  historyEpoch:0,
  historyMapEpoch:0,
  selectedCity:'Todos',
  requestId:0,
  charts:[],
  map:null,
  mapLayers:[],
  coverageDrawId:0,
  lastPayload:null,
  cityView:'sales',
  areaPayload:null,
  areaCity:'',
  areaScope:'nutrition',
  coverage:null,
  coverageGeo:{},
  coverageSelection:null,
  selectedOrderClient:'',
  selectedOrderKey:'',
  selectedOrderStatus:'',
  orderClientQuery:'',
  orderPayload:null,
  coverageFilters:{department:'Nutrição',uf:[],rca:'Todos',status:'Todas'}
};

function money(v, compact=false){
  const n=Number(v||0);
  if(compact){
    if(Math.abs(n)>=1e6) return `R$ ${(n/1e6).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})} mi`;
    if(Math.abs(n)>=1e3) return `R$ ${(n/1e3).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})} mil`;
  }
  return n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
}
function pct(v){
  if(v===null||v===undefined||Number.isNaN(Number(v))) return '—';
  return Number(v).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
}
function integer(v){return Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:0})}
function dec(v){return Number(v||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}
function fmtDate(v){if(!v)return '—'; return new Date(v).toLocaleDateString('pt-BR')}
function initials(name){return String(name||'RB').trim().split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()}
function esc(v){return String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function normalize(v){return String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toUpperCase()}
function aliasCity(v){
  const n=normalize(v);
  const aliases={ITAPAGE:'ITAPAJE',PINRETAMA:'PINDORETAMA'};
  return aliases[n]||n;
}

function api(url, opts={}){
  let action=String(url||'').replace(/^\/api\//,'').split(/[/?]/)[0];
  const body=opts.body ? JSON.parse(opts.body) : {};
  if(action==='session') action='session';
  if(action==='login') action='login';
  if(action==='logout') action='logout';
  return new Promise((resolve,reject)=>{
    google.script.run.withSuccessHandler(result=>{
      if (!result || result.ok===false) {
        const error = new Error(result?.message || 'Falha na comunicação com o Apps Script.');
        error.code = result?.code;
        reject(error);
        return;
      }
      if(action==='login' && result.token) sessionStorage.setItem('dashboardSession',result.token);
      if(action==='logout'||action==='changeTemporaryPassword') sessionStorage.removeItem('dashboardSession');
      resolve(result);
    }).withFailureHandler(error=>reject(new Error(error?.message||String(error))))
      .dashboardApi(action,body,sessionStorage.getItem('dashboardSession')||'');
  });
}

async function bootstrap(){
  bindLogin();
  if (!sessionStorage.getItem('dashboardSession')) { showLogin(); return; }
  try{
    const s=await api('/api/session');
    if(s?.authenticated){state.user=s.user; enterApp();}
    else showLogin(s?.passwordChangeRequired===true);
  }catch{showLogin();}
}

function showLogin(changeRequired=false){
  try{if(sessionStorage.getItem('dashboardIdleOut')){sessionStorage.removeItem('dashboardIdleOut');const n=$('#loginNotice');if(n)n.textContent='Você saiu automaticamente depois de 30 minutos sem uso. Entre novamente.';}}catch{}
  $('#loginView').classList.remove('hidden');
  $('#appView').classList.add('hidden');
  $('#loginForm').classList.toggle('hidden',changeRequired);
  $('#temporaryPasswordForm').classList.toggle('hidden',!changeRequired);
  if(changeRequired){
    $('#temporaryPasswordError').textContent='';
    $('#newDashboardPassword').focus();
  }
}
let dashboardActivityTimer;
let dashboardActivityPending = false;

async function sendDashboardActivity() {
  if (document.hidden || dashboardActivityPending || !state.user ||
      !sessionStorage.getItem('dashboardSession')) return;
  dashboardActivityPending = true;
  const module = state.module;
  try {
    await api('/api/activity', {body:JSON.stringify({module})});
  } catch (error) {
    if (error.message === 'Sua sessão expirou. Entre novamente.') {
      clearInterval(dashboardActivityTimer);
      dashboardActivityTimer = null;
    }
  } finally {
    dashboardActivityPending = false;
    if (state.module !== module) sendDashboardActivity();
  }
}

function startDashboardActivity() {
  if (dashboardActivityTimer) return;
  dashboardActivityTimer = setInterval(sendDashboardActivity, 120000);
  document.addEventListener('visibilitychange', sendDashboardActivity);
}

// Saída automática: 30 minutos sem mexer no mouse, teclado ou tela encerram a sessão (o rascunho do BI é salvo antes).
const IDLE_LIMIT_MS=30*60*1000;let idleLast=Date.now(),idleTimer=null,idleLeaving=false;
function idleTouch(){idleLast=Date.now();}
function startIdleWatch(){idleLast=Date.now();if(idleTimer)return;['pointerdown','pointermove','keydown','wheel','touchstart','scroll'].forEach(ev=>window.addEventListener(ev,idleTouch,{passive:true,capture:true}));idleTimer=setInterval(idleCheck,30000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)idleCheck();});}
async function idleCheck(){if(idleLeaving||!state.user||!sessionStorage.getItem('dashboardSession')||Date.now()-idleLast<IDLE_LIMIT_MS)return;idleLeaving=true;try{if(typeof BI!=='undefined'&&BI.dirty)await biSaveDraft();}catch{}try{await api('/api/logout');}catch{sessionStorage.removeItem('dashboardSession');}try{sessionStorage.setItem('dashboardIdleOut','1');}catch{}leaveToLogin({idle:true});}
async function enterApp(){
 startIdleWatch();
 startDashboardActivity();
 if(logOverviewArea()&&logPageAllowed('overview')){
  $('#loginView').classList.add('hidden');
  LOG.page='overview';
  await openModule('logistics');
 }else showModules();
}
// Sair: dentro do Apps Script, recarregar a página deixa a tela em branco. Então a tela volta sozinha para a entrada,
// limpando os dados do usuário anterior; quando o navegador deixa, também abre o endereço da Central do zero.
let leavingNow=false;
async function logoutAndLeave(){
  if(leavingNow)return;leavingNow=true;
  try{if(typeof BI!=='undefined'&&BI.dirty)await biSaveDraft();}catch{}
  try{await Promise.race([api('/api/logout',{method:'POST'}),new Promise(r=>setTimeout(r,4000))]);}catch{}
  try{sessionStorage.removeItem('dashboardSession');}catch{}
  leaveToLogin();
}
function leaveToLogin({idle=false}={}){
  leavingNow=false;idleLeaving=false;
  try{sessionStorage.removeItem('dashboardSession');}catch{}
  ++state.requestId;try{++LOG.epoch;}catch{}
  try{destroyCharts();}catch{}
  if(state.map){try{state.map.remove()}catch{}state.map=null;}
  for(const w of [state.worker,state.backgroundWorker]){try{w?.terminate();}catch{}}
  Object.assign(state,{worker:null,backgroundWorker:null,dimensions:null,loadingData:false,updatingInBackground:false,serverUpdatedAt:null,user:null,module:null,page:'overview',commercialPage:'overview',lastPayload:null,coverage:null,selectedCity:'Todos',filters:{uf:[],region:'Todos',city:'Todos',year:'Todos',month:'Todos',supervisor:[],rca:[],department:[]}});
  if(state.updateCheckTimer){clearInterval(state.updateCheckTimer);state.updateCheckTimer=null;}
  try{if(LOG.timer){clearInterval(LOG.timer);LOG.timer=null;}LOG.cache={};LOG.pending={};}catch{}
  try{if(FEXP.timer){clearInterval(FEXP.timer);FEXP.timer=null;}FEXP.data=null;FEXP.pending=null;}catch{}
  try{Object.assign(COMPANY,{payload:null,key:'',loadedAt:0,pending:null,pendingKey:''});Object.assign(TEAMS,{payload:null,key:'',loadedAt:0});OV.p=null;OV_EARLY.promise=null;}catch{}
  try{MT.ctx.clear();MT.p=null;MT.loading=null;CD.context=null;CD.loading=null;PD_CONV.data=null;PD_CONV.loading=null;PL.data=null;}catch{}
  try{Object.assign(BI,{published:null,draft:null,ready:null,editing:false,dirty:false});}catch{}
  $('#biEditBar')?.remove();$('#biPanel')?.remove();
  $('#moduleHub')?.classList.add('hidden');
  const content=$('#content');if(content)content.innerHTML='';
  document.body.dataset.module='';
  try{if(idle)sessionStorage.setItem('dashboardIdleOut','1');}catch{}
  setStatus('',false);
  $('#loginForm')?.reset();
  showLogin();
  // Quando o navegador permite, reabre a Central do zero (fica igual a entrar de novo pelo link).
  const url=typeof window.CENTRAL_APP_URL==='string'?window.CENTRAL_APP_URL:'';
  if(!idle&&/^https:\/\/script\.google\.com\//.test(url)){try{window.top.location.href=url;}catch{}}
}
function renderUser(){
  $('#historyNav')?.classList.toggle('hidden',!['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil));
  $('#usersNav')?.classList.add('hidden');
  const u=state.user||{};
  $('#userCard').innerHTML=`<div class="avatar">${esc(initials(u.nome))}</div><div><div class="user-name">${esc(u.nome||u.login)}</div><div class="user-role">${esc(u.formationOnly?'Formação de Carga':(u.perfil||'').toLowerCase())}</div></div>`;
}
function bindLogin(){
  const loginPassword=$('#loginPassword'),toggle=$('#loginPasswordToggle');
  const setPasswordVisible=visible=>{
    loginPassword.type=visible?'text':'password';
    const label=visible?'Ocultar senha':'Mostrar senha';
    toggle.setAttribute('aria-label',label);
    toggle.title=label;
  };
  toggle.addEventListener('click',()=>setPasswordVisible(loginPassword.type==='password'));
  $('#loginForm').addEventListener('submit',async e=>{
    e.preventDefault(); $('#loginError').textContent='';$('#loginNotice').textContent='';
    setPasswordVisible(false);
    toggle.disabled=true;
    const btn=e.currentTarget.querySelector('[type=submit]'); btn.disabled=true; btn.textContent='Entrando…';
    try{
      const data=await api('/api/login',{method:'POST',body:JSON.stringify({login:$('#loginUser').value,password:loginPassword.value})});
      loginPassword.value='';
      if(data.passwordChangeRequired){
        state.user=null;
        showLogin(true);
      }else{
        state.user=data.user;
        enterApp();
      }
    }catch(err){$('#loginError').textContent=err.message||'Usuário ou senha inválidos.'}
    finally{toggle.disabled=false;btn.disabled=false;btn.textContent='Entrar'}
  });
  $('#temporaryPasswordForm').addEventListener('submit',async e=>{
    e.preventDefault();
    const form=e.currentTarget, error=$('#temporaryPasswordError'), button=form.querySelector('[type=submit]');
    const password=$('#newDashboardPassword').value;
    error.textContent='';
    if(password!==$('#confirmDashboardPassword').value){
      error.textContent='As senhas precisam ser iguais.';
      return;
    }
    button.disabled=true;
    $('#cancelTemporaryPassword').disabled=true;
    try{
      await api('/api/changeTemporaryPassword',{body:JSON.stringify({password})});
      form.reset();
      showLogin();
      $('#loginNotice').textContent='Senha criada. Entre com sua nova senha.';
      $('#loginPassword').focus();
    }catch(err){
      error.textContent=err.message;
    }finally{
      button.disabled=false;
      $('#cancelTemporaryPassword').disabled=false;
    }
  });
  $('#cancelTemporaryPassword').addEventListener('click',async ()=>{
    try{await api('/api/logout');}catch{sessionStorage.removeItem('dashboardSession');}
    $('#temporaryPasswordForm').reset();
    showLogin();
  });
}
function bindShell(){
  installTableSorting();
  const drawer=$('#appMenu'),toggle=$('#menuToggle'),backdrop=$('#menuBackdrop');
  const closeMenu=()=>{drawer.hidden=true;drawer.inert=true;backdrop.hidden=true;toggle.setAttribute('aria-expanded','false');document.body.classList.remove('menu-is-open');toggle.focus();};
  toggle.addEventListener('click',()=>{drawer.hidden=false;drawer.inert=false;backdrop.hidden=false;toggle.setAttribute('aria-expanded','true');document.body.classList.add('menu-is-open');$('#menuClose').focus();});
  $('#menuClose').addEventListener('click',closeMenu);backdrop.addEventListener('click',closeMenu);
  drawer.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();closeMenu();}if(e.key==='Tab'){const items=Array.from(drawer.querySelectorAll('button:not(.hidden)')).filter(el=>!el.disabled),first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});

  $$('.nav-item').forEach(btn=>btn.addEventListener('click',()=>{
    closeMenu();
    $('#activeMenuLabel').textContent=btn.textContent.trim();
    state.page=btn.dataset.page;
    state.selectedCity='Todos';
    $$('.nav-item').forEach(b=>b.classList.toggle('active',b===btn));
    queryPage();
  }));
  ['filterRegion','filterCity'].forEach(id=>{
    $('#'+id).addEventListener('change',()=>{
      syncFiltersFromUi();
      if(id==='filterRegion')state.filters.city='Todos';
      updateGeoFilterUi();
      state.selectedCity='Todos';
      queryPage();
    });
  });
  ['filterYear'].forEach(id=>{
    $('#'+id).addEventListener('change',()=>{
      syncFiltersFromUi();
      state.selectedCity='Todos';
      queryPage();
    });
  });
  document.addEventListener('click',e=>{
    if(!e.target.closest('.multi-select')) $$('.multi-select.open').forEach(x=>x.classList.remove('open'));
  });
  $('#clearFilters').addEventListener('click',()=>{
    const latest=latestYearMonth(state.dimensions?.latest);
    state.filters={uf:[],region:'Todos',city:'Todos',year:String(latest.year),month:String(latest.month),months:[],supervisor:[],rca:[],department:[],supplier:[]};
    state.selectedOrderStatus='';state.selectedOrderClient='';state.selectedOrderKey='';state.orderClientQuery='';XF.prev={};
    syncUiFromFilters(); queryPage();
  });
  $('#toggleAdvancedFilters').addEventListener('click',e=>{
    const button=e.currentTarget, panel=$('#advancedFilters'), opening=panel.classList.contains('hidden');
    panel.classList.toggle('hidden',!opening);
    button.setAttribute('aria-expanded',String(opening));
    button.classList.toggle('is-open',opening);
    button.querySelector('span').textContent=opening?'−':'＋';
  });
  $('#refreshData').addEventListener('click',()=>state.module==='logistics'?logLoad(LOG.kind,true):canRefreshBases()&&initData(true));
  $('#logoutBtn').addEventListener('click',()=>logoutAndLeave());
}

function setStatus(text,show=true){
  if(show&&state.module&&state.module!=='commercial')return;
  $('#dataStatusText').textContent=text;
  $('#dataStatus').classList.toggle('hidden',!show);
}
function createInlineDataEngine(source){
  const script=document.createElement('script');
  const nonce=document.querySelector('script[nonce]')?.nonce;
  if(nonce)script.nonce=nonce;
  const engine={
    onmessage:null,
    onerror:null,
    postMessage(message){
      if(typeof window.__rebanhoEngineReceive!=='function')throw new Error('O processador alternativo não foi inicializado.');
      window.__rebanhoEngineReceive({data:message});
    },
    terminate(){
      script.remove();
      delete window.__rebanhoEngineReceive;
      delete window.__rebanhoEngineSend;
    }
  };
  window.__rebanhoEngineSend=message=>Promise.resolve().then(()=>engine.onmessage?.({data:message}));
  script.textContent=`(function(){let onmessage;const postMessage=message=>window.__rebanhoEngineSend(message);${source}\nwindow.__rebanhoEngineReceive=onmessage;})();`;
  document.head.appendChild(script);
  if(typeof window.__rebanhoEngineReceive!=='function'){
    script.remove();delete window.__rebanhoEngineSend;
    throw new Error('O navegador bloqueou o processador alternativo do Apps Script.');
  }
  return engine;
}
// Só ADMIN e GERENTE podem refazer as bases comerciais (o Apps Script recusa os demais); para eles o botão nem aparece.
function canRefreshBases(){return ['ADMIN','GERENTE'].includes(state.user?.perfil);}
function initData(force=false,{preserveFilters=false,background=false,preferFresh=false}={}){
  // Em segundo plano, o processador atual continua respondendo às páginas; o novo só assume quando terminar.
  if(!background){state.loadingData=true;destroyCharts();if(state.worker)state.worker.terminate();}
  else{if(state.backgroundWorker)try{state.backgroundWorker.terminate();}catch{}state.updatingInBackground=true;renderBaseUpdate({updatedAt:state.serverUpdatedAt,background:true});}
  let myWorker=null;
  if(!background)setStatus(force?'Atualizando bases no Apps Script…':'Carregando bases comerciais…',true);
  const workerSource=document.getElementById('workerSource')?.textContent||'';
  if(!workerSource.trim()) throw new Error('O processador local não foi carregado.');
  let workerUrl=null,usingFallback=false,firstWorkerMessage=false,fallbackTimer=null;
  const handleMessage=e=>{
    const m=e.data||{};
    if(m.type==='serverRequest'){
      const activeWorker=myWorker||state.worker;
      let settled=false;
      const warningTimer=setTimeout(()=>{
        if(settled||background)return;
        setStatus(m.action==='refresh'
          ?'A atualização ainda está em andamento. Pode levar alguns minutos; mantenha esta tela aberta e evite clicar novamente.'
          :'O Apps Script ainda está processando a solicitação. Mantenha esta tela aberta.',true);
      },120000);
      const timeout=setTimeout(()=>{
        if(settled)return;settled=true;clearTimeout(warningTimer);
        activeWorker?.postMessage({type:'serverResponse',requestId:m.requestId,error:'O Apps Script não concluiu a solicitação em 5 minutos e 30 segundos. A atualização pode ainda estar em execução; aguarde antes de tentar novamente.'});
      },330000);
      api('/api/'+m.action,{method:'POST',body:JSON.stringify(m.payload||{})})
        .then(data=>{if(settled)return;settled=true;clearTimeout(timeout);clearTimeout(warningTimer);activeWorker?.postMessage({type:'serverResponse',requestId:m.requestId,data});})
        .catch(error=>{if(settled)return;settled=true;clearTimeout(timeout);clearTimeout(warningTimer);activeWorker?.postMessage({type:'serverResponse',requestId:m.requestId,error:error?.message||String(error)});});
      return;
    }
    if(m.type==='stage'){if(!background)setStatus(m.text,true);}
    else if(m.type==='serverDataReady'){if(myWorker===state.worker&&state.module==='commercial'&&state.page===m.page)queryPage();}
    else if(m.type==='ready'){
      if(background){const old=state.worker;state.worker=myWorker;state.backgroundWorker=null;state.updatingInBackground=false;if(old&&old!==myWorker)try{old.terminate();}catch{}}
      const retainedFilters=preserveFilters?{...state.filters}:null;
      state.dimensions=m.dimensions;
      setupFilters();
      loadSuppliers();
      if(retainedFilters){state.filters=retainedFilters;syncUiFromFilters();}
      state.loadingData=false;
      state.serverUpdatedAt=m.serverUpdatedAt||null;
      renderBaseUpdate(m.updateInfo||{updatedAt:state.serverUpdatedAt});
      beginAutomaticUpdates();
      if(!background)setStatus('',false);
      if(state.page==='overview'&&state.module==='commercial'&&teamsPeriodReady())ovCompanyPayload().catch(()=>{});
      if(BI.ready&&!BI.published){if(!background)setStatus('Atualizando indicadores…',true);Promise.resolve(BI.ready).then(()=>{if(myWorker===state.worker)queryPage();});}else queryPage();
      if(m.fromLocal)setTimeout(checkAutomaticUpdate,0);
      setTimeout(prefetchPages,background?0:1500);
    }else if(m.type==='historyStudy'){
      state.historyStudyReceive?.(m);
    }else if(m.type==='openTotals'){
      const done=PROJ.pending.get(m.requestId);if(done){PROJ.pending.delete(m.requestId);done({byRca:new Map(m.byRca||[]),byRcaDep:new Map(m.byRcaDep||[]),total:Number(m.total)||0});}
    }else if(m.type==='result'){
      if((state.module&&state.module!=='commercial')||m.requestId!==state.requestId)return;
      // Visão Geral: espera os indicadores das equipes (no máximo 25 s) para a tela aparecer inteira, sem "…".
      if(m.page==='overview'&&!m.ovHeld&&teamsPeriodReady()){
        Promise.race([ovCompanyPayload().catch(()=>null),new Promise(r=>setTimeout(r,25000))]).then(()=>handleMessage({data:{...m,ovHeld:true}}));
        return;
      }
      setStatus('',false);
      if(m.page==='overview')destroyCharts();
      state.lastPayload=m.payload;
      try{renderPage(m.page,m.payload)}catch(error){
        console.error('Falha ao renderizar a tela do dashboard:',error);
        $('#content').innerHTML=`<div class="empty"><strong>Não foi possível exibir esta tela.</strong><br><br>${esc(error?.message||'Ocorreu uma falha ao montar os gráficos e informações.')}</div>`;
      }
    }else if(m.type==='error'||m.type==='queryError'){
      if(background&&m.type==='error'){state.updatingInBackground=false;state.backgroundWorker=null;try{myWorker?.terminate();}catch{}renderBaseUpdate({updatedAt:state.serverUpdatedAt});console.warn('Atualização em segundo plano falhou; a tela continua com a base anterior.',m.message);return;}
      if(state.module&&state.module!=='commercial')return;
      state.loadingData=false;
      setStatus('',false);
      $('#content').innerHTML=`<div class="empty"><strong>Não foi possível carregar os dados.</strong><br><br>${esc(m.message||'Erro desconhecido')}</div>`;
    }
  };
  const startFallback=error=>{
    if(usingFallback)return;
    usingFallback=true;clearTimeout(fallbackTimer);
    try{(background?myWorker:state.worker)?.terminate();}catch{}
    if(workerUrl){URL.revokeObjectURL(workerUrl);workerUrl=null;}
    try{
      const fallback=createInlineDataEngine(workerSource);
      myWorker=fallback;if(background)state.backgroundWorker=fallback;else state.worker=fallback;fallback.onmessage=handleMessage;
      if(!background)setStatus('Iniciando processador compatível com o Apps Script…',true);
      fallback.postMessage({type:'init',force,preferFresh,userScope:state.user?.login+'|'+(state.user?.accessVersion||'')});
    }catch(fallbackError){
      setStatus('',false);
      $('#content').innerHTML=`<div class="empty"><strong>Falha ao iniciar o processamento das bases.</strong><br><br>${esc(fallbackError?.message||error?.message||'Erro no processador de dados.')}</div>`;
    }
  };
  try{
    workerUrl=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
    const worker=new Worker(workerUrl);
    myWorker=worker;if(background)state.backgroundWorker=worker;else state.worker=worker;
    worker.addEventListener('error',e=>{
      if(!firstWorkerMessage){startFallback(e);return;}
      setStatus('',false);
      $('#content').innerHTML=`<div class="empty"><strong>Falha no processamento das bases.</strong><br><br>${esc(e.message||'Erro no processador de dados.')}</div>`;
    },{once:true});
    worker.onmessage=e=>{
      if(!firstWorkerMessage){firstWorkerMessage=true;clearTimeout(fallbackTimer);if(workerUrl){URL.revokeObjectURL(workerUrl);workerUrl=null;}}
      handleMessage(e);
    };
    fallbackTimer=setTimeout(()=>{if(!firstWorkerMessage)startFallback(new Error('O processador em segundo plano não respondeu.'));},3000);
    worker.postMessage({type:'init',force,preferFresh,userScope:state.user?.login+'|'+(state.user?.accessVersion||'')});
  }catch(error){startFallback(error);}
}
function prefetchPages(){
  if(state.module!=='commercial'||!state.worker)return;
  try{
    const {current}=mtMonthKey();
    state.worker.postMessage({type:'prefetch',productsMonth:current});
    mtEnsureContext().catch(()=>{});
    cdEnsureContext().catch(()=>{});
    if(typeof teamsFilters==='function'&&teamsPeriodReady()&&!(TEAMS.payload&&TEAMS.key===teamsKey())){
      const key=teamsKey();api('/api/teamsView',{body:JSON.stringify({filters:teamsFilters()})}).then(p=>projAdjustTeams(p,teamsFilters())).then(p=>{if(!TEAMS.payload||TEAMS.key!==key){TEAMS.payload=p;TEAMS.key=key;TEAMS.loadedAt=Date.now();}}).catch(()=>{});
    }
  }catch(err){console.warn('Pré-carregamento indisponível:',err?.message||err);}
}
function renderBaseUpdate(info={}){
 if(state.module&&state.module!=='commercial')return;
  const node=$('#lastBaseUpdate');if(!node)return;
  const date=info.updatedAt||state.serverUpdatedAt;
  const stamp=date?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(date)):'';
  const status=info.background||state.updatingInBackground?' · atualizando em segundo plano…':info.updateError?' · Atualização com pendência':info.updating?' · Atualizando automaticamente…':'';
  node.textContent=(stamp?'Última atualização: '+stamp:'')+status;node.dateTime=date||'';node.title=info.updateError||info.updateStage||'';
  state.baseInfo={stamp,busy:!!(info.background||state.updatingInBackground||info.updating),error:info.updateError||'',stage:info.updateStage||''};
  renderBaseBadge();
}
// Selo discreto no topo das páginas novas: horário da última atualização e se há uma em andamento.
function renderBaseBadge(){
  const el=$('#ovBaseStatus'),b=state.baseInfo;if(!el||!b)return;
  el.classList.toggle('busy',b.busy);el.classList.toggle('warn',!b.busy&&!!b.error);
  el.innerHTML='<i></i>'+(b.busy?'Atualizando…':b.error?'Atualização com pendência':'Atualizado')+(b.stamp?' · '+esc(b.stamp):'');
  el.title=b.busy?'Há uma atualização automática das bases em andamento. A tela continua com os dados anteriores até terminar.':b.error?b.error:'Horário da última atualização das bases comerciais'+(b.stage?' · '+b.stage:'');
}
async function checkAutomaticUpdate(){
 if(state.module&&state.module!=='commercial')return;
  if(document.hidden||state.loadingData||state.updatingInBackground||state.checkingForUpdates||!state.user||!state.serverUpdatedAt)return;
  state.checkingForUpdates=true;
  try{
    const info=await api('/api/info');
    renderBaseUpdate(info);
    if(info.exists&&info.updatedAt&&info.updatedAt!==state.serverUpdatedAt)initData(false,{preserveFilters:true,background:true,preferFresh:true});
  }catch(error){console.warn('Não foi possível conferir a atualização automática:',error?.message||String(error));}
  finally{state.checkingForUpdates=false;}
}
function beginAutomaticUpdates(){
  if(state.updateCheckTimer)return;
  state.updateCheckTimer=setInterval(checkAutomaticUpdate,60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkAutomaticUpdate();});
}
function normalizeMulti(v){
  if(Array.isArray(v)) return v.map(String).filter(x=>x&&x!=='Todos');
  if(v===null||v===undefined||v===''||v==='Todos') return [];
  return [String(v)];
}
function selectedMulti(id){
  return $$('#'+id+' input[type="checkbox"][data-value]:checked').map(x=>x.dataset.value);
}
function multiSummary(values, options){
  const picked=normalizeMulti(values);
  if(!picked.length)return 'Todos';
  if(picked.length===1){
    const hit=options.find(x=>String(x.value)===String(picked[0]));
    return hit?.label||picked[0];
  }
  return picked.length+' selecionados';
}
function fillMultiSelect(el,options,selected,onChange){
  const picked=new Set(normalizeMulti(selected));
  const emptyLabel=el.id==='filterUf'?'Todos os estados':'Todos';
  el.innerHTML=`
    <button type="button" class="multi-select-trigger">
      <span class="multi-select-text">${esc(picked.size?multiSummary([...picked],options):emptyLabel)}</span>
      <span class="multi-select-arrow">⌄</span>
    </button>
    <div class="multi-select-menu">
      <input type="search" class="multi-select-search" aria-label="Pesquisar opções" placeholder="Pesquisar…" autocomplete="off">
      <button type="button" class="multi-select-all">${esc(emptyLabel)}</button>
      <div class="multi-select-options">
        ${options.map(o=>`<label class="multi-select-option"><input type="checkbox" data-value="${esc(o.value)}" ${picked.has(String(o.value))?'checked':''}><span>${esc(o.label)}</span></label>`).join('')}
      </div>
    </div>`;
  const trigger=$('.multi-select-trigger',el);
  trigger.addEventListener('click',e=>{
    e.stopPropagation();
    $$('.multi-select.open').filter(x=>x!==el).forEach(x=>x.classList.remove('open'));
    el.classList.toggle('open');
  });
  $('.multi-select-menu',el).addEventListener('click',e=>e.stopPropagation());
  $('.multi-select-search',el).addEventListener('input',e=>{
    const needle=normalize(e.currentTarget.value);
    $$('.multi-select-option',el).forEach(option=>option.classList.toggle('filtered-out',needle&&!normalize(option.textContent).includes(needle)));
  });
  $('.multi-select-all',el).addEventListener('click',()=>{
    $$('input[type="checkbox"][data-value]',el).forEach(x=>x.checked=false);
    $('.multi-select-text',el).textContent=emptyLabel;
    $('.multi-select-search',el).value='';
    $$('.multi-select-option',el).forEach(option=>option.classList.remove('filtered-out'));
    onChange?.();
  });
  $$('input[type="checkbox"][data-value]',el).forEach(ch=>ch.addEventListener('change',()=>{
    const selectedValues=selectedMulti(el.id);
    $('.multi-select-text',el).textContent=selectedValues.length?(el.id==='filterMonth'&&selectedValues.length<=4?options.filter(o=>selectedValues.includes(String(o.value))).map(o=>o.label).join(', '):multiSummary(selectedValues,options)):emptyLabel;
    onChange?.();
  }));
}
function handleMultiChange(id){
  syncFiltersFromUi();
  if(id==='filterSupervisor')refreshRcaOptions();
  state.selectedCity='Todos';
  queryPage();
}
// A data da última venda vem em UTC (meia-noite); ler em UTC evita cair no mês anterior no dia 1º.
function latestYearMonth(value){
  if(value){const x=new Date(value);if(!isNaN(x))return {year:x.getUTCFullYear(),month:x.getUTCMonth()+1};}
  const now=new Date();return {year:now.getFullYear(),month:now.getMonth()+1};
}
function setupFilters(){
  const d=state.dimensions||{};
  const latest=latestYearMonth(d.latest);
  const defaultYear=d.years?.includes(latest.year)?latest.year:(d.years?.[0]||'Todos');
  state.filters.year=String(defaultYear);
  state.filters.month=String(latest.month);
  state.filters.supervisor=normalizeMulti(state.filters.supervisor);
  state.filters.rca=normalizeMulti(state.filters.rca);
  state.filters.department=normalizeMulti(state.filters.department);
  state.filters.uf=normalizeMulti(state.filters.uf);state.filters.region=state.filters.region||'Todos';state.filters.city=state.filters.city||'Todos';
  updateGeoFilterUi();
  fillSelect($('#filterYear'),['Todos',...(d.years||[]).map(String)],state.filters.year,x=>x==='Todos'?'Todos':x);
  state.filters.months=[];
  fillMonthFilter();
  fillMultiSelect($('#filterSupervisor'),(d.supervisors||[]).map(x=>({value:String(x),label:String(x)})),state.filters.supervisor,()=>handleMultiChange('filterSupervisor'));
  fillMultiSelect($('#filterDepartment'),(d.departments||[]).map(x=>({value:String(x),label:String(x)})),state.filters.department,()=>handleMultiChange('filterDepartment'));
  refreshRcaOptions();
  syncUiFromFilters();
}
// Mês do filtro: dá para marcar um, vários ou nenhum (nenhum = todos os meses).
// Um mês: filters.month='3' (como sempre). Vários: filters.month='Todos' e filters.months=['1','2','3'].
const FILTER_MONTH_SHORT=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
function filterMonthsPicked(f=state.filters){const l=normalizeMulti(f?.months).map(Number).filter(n=>n>=1&&n<=12);if(l.length>1)return [...new Set(l)].sort((a,b)=>a-b);return f?.month&&f.month!=='Todos'?[Number(f.month)]:[];}
function filterMonthsLabel(f=state.filters){const l=filterMonthsPicked(f);if(!l.length)return 'Todos os meses';if(l.length>4)return l.length+' meses';return l.map(m=>FILTER_MONTH_SHORT[m-1]).join(', ');}
function filterSeveralMonths(f=state.filters){return filterMonthsPicked(f).length>1;}
function fillMonthFilter(){
  const el=$('#filterMonth');if(!el)return;
  fillMultiSelect(el,FILTER_MONTH_SHORT.map((x,i)=>({value:String(i+1),label:x})),filterMonthsPicked().map(String),()=>handleMultiChange('filterMonth'));
  const text=$('.multi-select-text',el);if(text&&filterSeveralMonths())text.textContent=filterMonthsLabel();
}
function fillSelect(el,values,selected,labeller=x=>x){
  el.innerHTML=values.map(v=>`<option value="${esc(v)}" ${String(v)===String(selected)?'selected':''}>${esc(labeller(v))}</option>`).join('');
}
function updateGeoFilterUi(preserveUf=false){
  const rows=state.dimensions?.geography||[];
  const ufs=normalizeMulti(state.filters.uf),region=state.filters.region||'Todos';
  const allUfs=[...new Set(rows.map(x=>x.uf))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const regionRows=rows.filter(x=>!ufs.length||ufs.includes(x.uf));
  const regions=[...new Set(regionRows.map(x=>x.region))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  if(region!=='Todos'&&!regions.includes(region))state.filters.region='Todos';
  const activeRegion=state.filters.region||'Todos';
  const cityRows=rows.filter(x=>(!ufs.length||ufs.includes(x.uf))&&(activeRegion==='Todos'||x.region===activeRegion));
  const cities=[...new Set(cityRows.map(x=>x.city))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  if(state.filters.city!=='Todos'&&!cities.includes(state.filters.city))state.filters.city='Todos';
  if(!preserveUf){
    fillMultiSelect($('#filterUf'),allUfs.map(x=>({value:x,label:x})),ufs,()=>{
      state.filters.uf=selectedMulti('filterUf');
      state.filters.region='Todos';state.filters.city='Todos';
      updateGeoFilterUi(true);
      state.selectedCity='Todos';
      queryPage();
    });
  }
  fillSelect($('#filterRegion'),['Todos',...regions],state.filters.region,x=>x==='Todos'?'Todas':x);
  fillSelect($('#filterCity'),['Todos',...cities],state.filters.city,x=>x==='Todos'?'Todas':x);
}
function refreshRcaOptions(){
  const supervisors=normalizeMulti(state.filters.supervisor);
  const rcas=(state.dimensions?.rcas||[]).filter(r=>!supervisors.length||supervisors.includes(String(r.supervisor)));
  const allowed=new Set(rcas.map(r=>String(r.code)));
  state.filters.rca=normalizeMulti(state.filters.rca).filter(x=>allowed.has(String(x)));
  fillMultiSelect(
    $('#filterRca'),
    rcas.map(r=>({value:String(r.code),label:r.name||String(r.code)})),
    state.filters.rca,
    ()=>handleMultiChange('filterRca')
  );
}
function syncFiltersFromUi(){
  XF.prev={};
  state.filters={
    uf:selectedMulti('filterUf'),
    region:$('#filterRegion').value,
    city:$('#filterCity').value,
    year:$('#filterYear').value,
    ...(()=>{const l=selectedMulti('filterMonth').map(Number).filter(n=>n>=1&&n<=12).sort((a,b)=>a-b).map(String);return {month:l.length===1?l[0]:'Todos',months:l.length>1?l:[]};})(),
    supervisor:selectedMulti('filterSupervisor'),
    rca:selectedMulti('filterRca'),
    department:selectedMulti('filterDepartment'),
    supplier:selectedMulti('filterSupplier')
  };
  updateAdvancedFilterCount();
}
function syncUiFromFilters(){
  updateGeoFilterUi();
  $('#filterYear').value=state.filters.year;
  fillMonthFilter();
  const d=state.dimensions||{};
  fillMultiSelect($('#filterSupervisor'),(d.supervisors||[]).map(x=>({value:String(x),label:String(x)})),state.filters.supervisor,()=>handleMultiChange('filterSupervisor'));
  fillMultiSelect($('#filterDepartment'),(d.departments||[]).map(x=>({value:String(x),label:String(x)})),state.filters.department,()=>handleMultiChange('filterDepartment'));
  fillSupplierFilter();
  refreshRcaOptions();
  updateAdvancedFilterCount();
}
// Fornecedores: o Apps Script devolve produto → fornecedor; a lista do filtro sai daí e o processamento usa o mesmo catálogo.
function fillSupplierFilter(){const el=$('#filterSupplier');if(!el)return;state.filters.supplier=normalizeMulti(state.filters.supplier);const opts=(state.supplierOptions||[]).map(x=>({value:x,label:x}));if(!opts.length&&state.filters.supplier.length)opts.push(...state.filters.supplier.map(x=>({value:x,label:x})));fillMultiSelect(el,opts,state.filters.supplier,()=>handleMultiChange('filterSupplier'));}
async function loadSuppliers(){if(state.supplierCatalog){state.worker?.postMessage({type:'suppliers',catalog:state.supplierCatalog});return;}if(state.supplierLoading)return;state.supplierLoading=true;try{const r=await api('/api/productSuppliers');state.supplierCatalog=r.catalog||[];state.supplierOptions=[...new Set(state.supplierCatalog.map(x=>String(x[1]||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));state.worker?.postMessage({type:'suppliers',catalog:state.supplierCatalog});fillSupplierFilter();if(normalizeMulti(state.filters.supplier).length)queryPage();}catch(e){console.warn('Fornecedores indisponíveis:',e?.message||e);}finally{state.supplierLoading=false;}}
function updateAdvancedFilterCount(){
  const total=normalizeMulti(state.filters.supervisor).length+normalizeMulti(state.filters.rca).length+normalizeMulti(state.filters.department).length+normalizeMulti(state.filters.supplier).length;
  const badge=$('#advancedFilterCount');
  if(!badge)return;
  badge.textContent=total?String(total):'';
  badge.classList.toggle('hidden',!total);
}

function queryPage(){
  // A marca da Visão Geral acompanha a tela atual (a Visão equipes não passa por renderPage).
  document.body.classList.toggle('ov-page',state.module==='commercial'&&(state.page==='overview'||state.page==='teams'||state.page==='pedidos'||state.page==='carteira'||state.page==='produtos'||state.page==='cidades'||state.page==='metas'));
  document.body.classList.toggle('mt-page',state.module==='commercial'&&state.page==='metas');
  document.body.classList.toggle('cd-page',state.module==='commercial'&&state.page==='cidades');
  document.body.classList.toggle('mp-page',state.module==='commercial'&&state.page==='produtos');
  document.body.classList.toggle('ct-page',state.module==='commercial'&&state.page==='carteira');
  document.body.classList.toggle('tv-page',state.module==='commercial'&&state.page==='teams');
  document.body.classList.toggle('pd-page',state.module==='commercial'&&state.page==='pedidos');
  if(state.module!=='commercial'){$('#biEditBar')?.remove();$('#biPanel')?.remove();$('#biEditBtn')?.setAttribute('hidden','');}
  if(state.module!=='commercial')$('#xfBar')?.remove();
  if(state.module==='hub')return;
  if(state.module==='administration'){renderUsers();return;}
  if(state.module==='logistics'){logShow();return;}
  state.commercialPage=state.page;
  $('#logFilters')?.classList.add('hidden');
  state.cityView='sales';mountCoverageFilters(false);if(state.module!=='commercial'||state.page!=='cidades')cdUnmountFilters();
  $('.filterbar')?.classList.toggle('hidden',['history','bi_settings','planejamento'].includes(state.page));
  xfInstall();xfRenderBar();
  if(state.page==='bi_settings'){if(state.user?.perfil!=='ADMIN')return;++state.requestId;destroyCharts();biEnsureEditButton();biSettings();return;}
  if(state.page==='planejamento'){++state.requestId;destroyCharts();setStatus('',false);renderPlanning();return;}
  if(state.page==='users'){++state.requestId;destroyCharts();$('#pageTitle').textContent='Configurações · Usuários';$('#pageSubtitle').textContent='Perfis, áreas e recortes de informação';setStatus('',false);renderUsers();return;}
  if(!state.worker||!state.dimensions||state.loadingData){$('#content').innerHTML='';if($('#dataStatus').classList.contains('hidden')||!$('#dataStatusText').textContent)setStatus('Carregando bases comerciais…',true);return;}
  // Na Visão Geral, a tela anterior fica parada até a nova chegar inteira (os gráficos só saem na hora de trocar).
  if(state.page!=='overview')destroyCharts();
  updateHeader();
  setStatus('Atualizando indicadores…',true);
  const requestId=++state.requestId;
  if(state.page==='teams'){queryTeams(requestId);return;}
  if(state.page==='metas'){const ready=(()=>{const {selected,current}=mtMonthKey();return MT.ctx.has(selected)&&MT.ctx.has(current);})();if(!ready){MT.pending=true;mtEnsureContext().then(()=>{MT.pending=false;if(state.page==='metas')queryPage();});}else MT.pending=false;}
  if(state.page==='cidades'&&!(state.coverage&&CD.context)){renderCidades({});cdEnsureContext().then(()=>{if(state.page==='cidades'&&requestId===state.requestId)queryPage();});return;}
  state.worker.postMessage({type:'query',requestId,page:state.page,biWidgets:biConfig()?.widgets.filter(w=>w.page===state.page)||[],filters:{...state.filters,...((state.page==='pedidos'||state.page==='carteira')&&!normalizeMulti(state.filters.supervisor).length?{excludeSupervisors:TV_SUPERVISOES_FORA_POR_PADRAO}:{}),...(state.page==='carteira'?{fallPct:CARTEIRA_QUEDA_PERCENTUAL}:{}),...(state.page==='produtos'?mpFilters():{}),...(state.page==='cidades'?cdFilters():{}),...(state.page==='metas'?mtFilters():{}),projOpen:PROJ.open,dailyMode:state.dailyMode,dailyDate:state.dailyDate},selectedCity:state.selectedCity,cityContext:state.page==='cidades'?cdContext():null,metasContext:state.page==='metas'?mtContext():null,coverageContext:state.page==='cidades'&&state.cityView==='coverage'&&state.coverage?{cities:coverageFilteredRows().map(row=>({...row,areaKey:aliasCity(row.city)+'|'+row.uf,confirmed:!coveragePending(row,state.coverageFilters.department)})),scope:state.areaScope,city:state.areaCity}:null});
}
function updateHeader(){
  if(state.page==='history'){$('#pageTitle').textContent='Histórico comercial';$('#pageSubtitle').textContent='Evolução e comparação de indicadores';$('#periodChip').textContent='Desde jun/2017';return;}
  const [title,sub]=PAGE_META[state.page]||PAGE_META.overview;
  $('#pageTitle').textContent=title;$('#pageSubtitle').textContent=sub;
  const m=filterMonthsLabel();
  $('#periodChip').textContent=`${m} • ${state.filters.year}`;
}
function destroyCharts(){
  stopHistoryMotion();++state.historyEpoch;
  document.querySelectorAll('.chart-motion-controls').forEach(el=>el.remove());
  for(const c of state.charts){try{c.$motionCleanup?.();c.destroy()}catch{}}
  state.charts=[];
}
function chart(canvas,type,data,options={},plugins=[]){
  const xf=options&&options.xf;if(xf){options={...options};delete options.xf;if(!options.onClick)options.onClick=xfChartClick(xf.key,xf.values);const hover=options.onHover;options.onHover=(e,hits,ch)=>{const t=e?.native?.target;if(t)t.style.cursor=hits?.length?'pointer':'';hover?.(e,hits,ch);};}
  {const t=typeof biChartOverride==='function'?biChartOverride(canvas):'';if(t)({type,data,options}=biRetype(t,type,data,options));}
  const horizontal=options.indexAxis==='y';
  const moneyTick=value=>money(value,true);
  const c=new Chart(canvas,{type,data,plugins,options:{responsive:true,maintainAspectRatio:false,animation:chartMotionOptions(),plugins:{legend:{display:false,labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:{backgroundColor:'#fff',titleColor:'#1E285F',bodyColor:'#4D556B',borderColor:'#D9DDEA',borderWidth:1,padding:10,displayColors:false,callbacks:{label:ctx=>money(ctx.raw,true)}}},scales:{x:{grid:{display:horizontal,color:'#EEF0F5'},border:{display:false},ticks:{color:'#7A8294',font:{size:10},...(horizontal?{callback:moneyTick}:{})}},y:{grid:{color:'#EEF0F5'},border:{display:false},ticks:{color:'#7A8294',font:{size:10},...(!horizontal?{callback:moneyTick}:{})}}},...options}});
  state.charts.push(c);installChartMotion(c);if(xf){c.$xf=xf;try{xfDimChart(c,xf);}catch{}}return c;
}
function toggleCrossFilter(key,value,add=false){xfToggle(key,value,add);}
// ===== Filtro cruzado (como no Power BI) =====
// Clicar num item (barra, linha de tabela, cartão) filtra a tela toda por ele. Clicar de novo desfaz.
// Ctrl ou Shift + clique soma mais itens. Os filtros ficam visíveis na faixa "Filtrado por" com um X para tirar.
const XF={prev:{},observer:null,raf:0};
const XF_LABEL={uf:'Estado',region:'Região',city:'Cidade',month:'Mês',supervisor:'Supervisão',rca:'RCA',department:'Departamento',supplier:'Fornecedor'};
function xfMonthParts(raw){
  const s=String(raw??'').trim();let m=/^(\d{4})-(\d{1,2})/.exec(s);if(m)return {year:m[1],month:String(Number(m[2]))};
  m=/^(\d{1,2})\/(\d{4})$/.exec(s);if(m)return {year:m[2],month:String(Number(m[1]))};
  const n=Number(s);if(Number.isInteger(n)&&n>=1&&n<=12)return {year:null,month:String(n)};
  const i=MONTH_NAMES.findIndex(x=>normalize(x)===normalize(s)||normalize(x).slice(0,3)===normalize(s).slice(0,3));return i>=0?{year:null,month:String(i+1)}:null;
}
function xfResolve(key,raw){
  if(raw==null||raw==='')return null;
  const d=state.dimensions||{},s=String(raw).trim(),n=normalize(s);
  const pick=list=>{const hit=(list||[]).map(String).find(x=>normalize(x)===n);return hit??null;};
  if(key==='month'){const p=xfMonthParts(s);return p?(p.year?p.year+'-'+p.month:p.month):null;}
  if(key==='rca'){
    const rcas=d.rcas||[];const code=/^(?:RCA\s*)?(\d+)$/i.exec(s)?.[1];
    if(code){const hit=rcas.find(r=>String(r.code)===code);if(hit)return String(hit.code);}
    const byName=rcas.filter(r=>normalize(r.name)===n);return byName.length===1?String(byName[0].code):null;
  }
  if(key==='supervisor')return pick(d.supervisors);
  if(key==='department')return pick(d.departments);
  if(key==='supplier')return pick(state.supplierOptions)??(normalizeMulti(state.filters.supplier).find(x=>normalize(x)===n)||null);
  const geo=d.geography||[];
  if(key==='uf')return pick([...new Set(geo.map(x=>x.uf))]);
  if(key==='region')return pick([...new Set(geo.map(x=>x.region))]);
  if(key==='city'){const name=s.replace(/\s*[·\-–]\s*[A-Z]{2}$/,'');const nn=normalize(name);const hit=geo.find(x=>normalize(x.city)===nn);return hit?String(hit.city):null;}
  return null;
}
function xfSelected(key){
  const f=state.filters;
  if(key==='month'){if(!(key in XF.prev))return [];const l=filterMonthsPicked().map(String);return [...l,...l.map(m=>f.year+'-'+m)];}
  if(key==='city'||key==='region')return f[key]&&f[key]!=='Todos'?[String(f[key])]:[];
  return normalizeMulti(f[key]);
}
function xfIsOn(key,raw){const v=xfResolve(key,raw);return v!=null&&xfSelected(key).includes(v);}
function xfSnapshot(key){const f=state.filters;return JSON.stringify(key==='month'?{year:f.year,month:f.month,months:f.months||[]}:{v:f[key]});}
function xfRestore(key){
  const f=state.filters,raw=XF.prev[key];delete XF.prev[key];
  const old=raw?JSON.parse(raw):null;
  if(key==='month'){if(old){f.year=old.year;f.month=old.month;f.months=old.months||[];}return;}
  if(old)f[key]=old.v;else f[key]=(key==='city'||key==='region')?'Todos':[];
}
function xfToggle(key,raw,add=false){
  if(!(key in XF_LABEL))return;
  const v=xfResolve(key,raw);
  if(v==null){xfNote('Esse item não tem um filtro correspondente nesta tela.');return;}
  const f=state.filters,had=key in XF.prev;
  if(!had)XF.prev[key]=xfSnapshot(key);
  if(key==='month'){
    const [yy,mm]=v.includes('-')?v.split('-'):[null,v];
    const cur=filterMonthsPicked().map(String),sameYear=!yy||yy===String(f.year);
    let next;
    if(add&&sameYear)next=cur.includes(mm)?cur.filter(x=>x!==mm):[...cur,mm];
    else next=(had&&sameYear&&cur.length===1&&cur[0]===mm)?[]:[mm];
    if(!next.length)xfRestore('month');
    else{if(yy)f.year=yy;next=[...new Set(next)].map(Number).sort((a,b)=>a-b).map(String);f.month=next.length===1?next[0]:'Todos';f.months=next.length>1?next:[];}
  }else if(key==='city'||key==='region'){
    if(had&&String(f[key])===v)xfRestore(key);
    else{f[key]=v;if(key==='city'){const g=(state.dimensions?.geography||[]).find(x=>x.city===v);const ufs=normalizeMulti(f.uf);if(g&&ufs.length&&!ufs.includes(g.uf))f.uf=[...ufs,g.uf];if(g&&f.region!=='Todos'&&f.region!==g.region)f.region='Todos';}}
  }else{
    const cur=normalizeMulti(f[key]);
    let next;
    if(add)next=cur.includes(v)?cur.filter(x=>x!==v):[...cur,v];
    else next=(had&&cur.length===1&&cur[0]===v)?[]:[v];
    if(!next.length)xfRestore(key);else f[key]=next;
  }
  state.selectedCity='Todos';
  if(state.page==='pedidos'){state.selectedOrderClient='';state.selectedOrderKey='';}
  syncUiFromFilters();
  queryPage();
}
function xfClearAll(){
  const keys=Object.keys(XF.prev);
  if(!keys.length){$('#clearFilters')?.click();return;}
  keys.forEach(xfRestore);state.selectedCity='Todos';syncUiFromFilters();queryPage();
}
function xfRemove(key,value){
  if(key==='month'){xfRestore('month');}
  else if(key==='city'||key==='region'){state.filters[key]='Todos';delete XF.prev[key];}
  else{state.filters[key]=normalizeMulti(state.filters[key]).filter(x=>x!==value);if(key in XF.prev&&!state.filters[key].length)delete XF.prev[key];}
  state.selectedCity='Todos';syncUiFromFilters();queryPage();
}
function xfLabelOf(key,value){
  if(key==='rca'){const r=(state.dimensions?.rcas||[]).find(x=>String(x.code)===String(value));return r?.name||'RCA '+value;}
  if(key==='month')return filterMonthsLabel()+(state.filters.year&&state.filters.year!=='Todos'?'/'+String(state.filters.year).slice(2):'');
  return String(value);
}
function xfChips(){
  const f=state.filters,out=[];
  for(const key of ['supervisor','rca','department','supplier','uf','region','city']){
    for(const v of xfSelected(key))out.push({key,value:v,label:xfLabelOf(key,v),click:key in XF.prev});
  }
  if('month' in XF.prev)out.unshift({key:'month',value:'',label:xfLabelOf('month'),click:true});
  return out;
}
function xfRenderBar(){
  const bar=$('.filterbar');if(!bar)return;
  let host=$('#xfBar');
  const show=state.module==='commercial'&&!['history','bi_settings','planejamento','users'].includes(state.page);
  if(!show){host?.remove();return;}
  if(!host){host=document.createElement('div');host.id='xfBar';host.className='xf-bar';host.setAttribute('aria-live','polite');bar.after(host);}
  const chips=xfChips();
  host.innerHTML=chips.length?`<span class="xf-title">Filtrado por</span>${chips.map(c=>`<span class="xf-chip${c.click?' is-click':''}"><small>${esc(XF_LABEL[c.key])}</small> ${esc(c.label)}<button type="button" data-xf-remove="${esc(c.key)}" data-xf-remove-value="${esc(c.value)}" aria-label="Tirar o filtro ${esc(XF_LABEL[c.key])}: ${esc(c.label)}">×</button></span>`).join('')}<button type="button" class="xf-clear" id="xfClear">${Object.keys(XF.prev).length?'Desfazer cliques':'Limpar filtros'}</button><span class="xf-hint">Ctrl ou Shift + clique soma mais itens</span><span id="xfNote" class="xf-note"></span>`
    :`<span class="xf-hint xf-hint-only">Dica: clique numa barra, linha ou cartão para filtrar a tela toda. Clique de novo para desfazer.</span><span id="xfNote" class="xf-note"></span>`;
  $$('[data-xf-remove]',host).forEach(b=>b.onclick=()=>xfRemove(b.dataset.xfRemove,b.dataset.xfRemoveValue));
  const clear=$('#xfClear');if(clear)clear.onclick=xfClearAll;
}
function xfNote(text){const el=$('#xfNote');if(!el)return;el.textContent=text;clearTimeout(xfNote.t);xfNote.t=setTimeout(()=>{el.textContent='';},4000);}
function xfAttr(key,value,label=''){
  if(value==null||value===''||!(key in XF_LABEL))return '';
  return ` data-xf-key="${esc(key)}" data-xf-value="${esc(String(value))}"${label?` data-xf-label="${esc(label)}"`:''}`;
}
function xfMark(){
  const root=$('#content');if(!root)return;
  const active={};
  for(const el of root.querySelectorAll('[data-xf-key]')){
    const key=el.dataset.xfKey;
    if(!(key in active))active[key]=xfSelected(key);
    const on=active[key].length&&active[key].includes(xfResolve(key,el.dataset.xfValue));
    el.classList.add('xf-item');el.classList.toggle('xf-on',!!on);el.classList.toggle('xf-dim',!!active[key].length&&!on);
    if(!el.hasAttribute('tabindex')&&!/^(BUTTON|A|INPUT|SELECT)$/.test(el.tagName))el.setAttribute('tabindex','0');
    if(!el.title)el.title=on?'Clique para tirar o filtro':'Clique para filtrar a tela por '+(el.dataset.xfLabel||el.dataset.xfValue);
  }
}
function xfScheduleMark(){if(XF.raf)return;XF.raf=requestAnimationFrame(()=>{XF.raf=0;xfMark();});}
function xfInstall(){
  if(XF.installed)return;XF.installed=true;
  const root=$('#content');if(root&&window.MutationObserver){XF.observer=new MutationObserver(xfScheduleMark);XF.observer.observe(root,{childList:true,subtree:true});}
  const fire=(e,el)=>{xfToggle(el.dataset.xfKey,el.dataset.xfValue,e.ctrlKey||e.metaKey||e.shiftKey);};
  document.addEventListener('click',e=>{
    const el=e.target.closest?.('[data-xf-key]');if(!el||!el.closest('#content'))return;
    const inner=e.target.closest('button,a,input,select,textarea,summary,label,[data-cd-city],[data-cd-open],[data-order],[data-client]');
    if(inner&&inner!==el&&el.contains(inner))return;
    if(String(window.getSelection?.()||'').length>2)return;
    e.preventDefault();fire(e,el);
  });
  document.addEventListener('keydown',e=>{
    if(e.key!=='Enter'&&e.key!==' ')return;const el=e.target.closest?.('[data-xf-key]');if(!el||el!==e.target||!el.closest('#content'))return;
    e.preventDefault();fire(e,el);
  });
}
// Gráficos: options.xf={key,values} liga o clique e apaga as barras que não estão no filtro.
function xfChartClick(key,values){return (e,hits)=>{if(!hits?.length)return;const v=values[hits[0].index];if(v==null||v==='')return;const n=e?.native;xfToggle(key,v,!!(n&&(n.ctrlKey||n.metaKey||n.shiftKey)));};}
function xfFade(color,alpha=.28){
  if(typeof color!=='string')return color;
  let m=/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color);
  if(m){let h=m[1];if(h.length===3)h=h.split('').map(x=>x+x).join('');const n=parseInt(h,16);return `rgba(${n>>16},${(n>>8)&255},${n&255},${alpha})`;}
  m=/^rgba?\(([^)]+)\)$/i.exec(color);if(m){const p=m[1].split(',').map(x=>x.trim());return `rgba(${p[0]},${p[1]},${p[2]},${Math.min(alpha,Number(p[3]??1))})`;}
  return color;
}
function xfDimChart(c,xf){
  const sel=xfSelected(xf.key);if(!sel.length)return;
  const on=xf.values.map(v=>{const r=xfResolve(xf.key,v);return r!=null&&sel.includes(r);});
  if(!on.some(Boolean))return;
  for(const ds of c.data.datasets){
    const type=ds.type||c.config.type;
    if(type==='line'){
      ds.pointRadius=on.map(x=>x?6:(typeof ds.pointRadius==='number'?ds.pointRadius:0));
      ds.pointBackgroundColor=on.map(()=>ds.borderColor);ds.pointBorderColor='#fff';ds.pointBorderWidth=2;
    }else{
      const base=ds.backgroundColor;
      ds.backgroundColor=on.map((x,i)=>{const col=Array.isArray(base)?base[i%base.length]:base;return x?col:xfFade(col);});
    }
  }
  c.update('none');
}
if(typeof Chart!=='undefined'&&!Chart.registry.plugins.get('barValueLabels')){
  Chart.register({id:'barValueLabels',afterDatasetsDraw(chartInstance,_args,pluginOptions){
    if(!pluginOptions?.display)return;
    const ctx=chartInstance.ctx,area=chartInstance.chartArea;
    ctx.save();ctx.font='600 10px Inter,system-ui,sans-serif';ctx.textBaseline='middle';
    chartInstance.data.datasets.forEach((dataset,datasetIndex)=>{
      if(dataset.showValueLabels===false)return;
      chartInstance.getDatasetMeta(datasetIndex).data.forEach((bar,index)=>{
        const value=dataset.data[index];if(value==null||!Number.isFinite(Number(value)))return;
        const label=pluginOptions.formatter?pluginOptions.formatter(Number(value)):money(Number(value),true),width=ctx.measureText(label).width;
        const inside=bar.x+width+12>area.right;
        ctx.textAlign=inside?'right':'left';ctx.fillStyle=chartInstance.canvas.closest('.feature-panel')?(inside?'#0c2142':'#deedff'):(inside?'#FFFFFF':'#334155');
        ctx.fillText(label,inside?bar.x-7:bar.x+7,bar.y);
      });
    });ctx.restore();
  }});
}
function kpi(label,value,note=''){
  return `<div class="kpi-card"><div class="kpi-label">${esc(label)}</div><div class="kpi-value">${value}</div><div class="kpi-note">${esc(note)}</div></div>`;
}
function insight(i){
  let val=i.value;
  if(i.kind==='money')val=money(val,true);
  else if(i.kind==='percent'||typeof val==='number')val=pct(val);
  return `<div class="insight ${esc(i.level||'attention')}"><div class="insight-badge">${i.level==='critical'?'● Crítico':i.level==='opportunity'?'● Oportunidade':'● Atenção'}</div><div class="insight-value">${esc(val)}</div><div class="insight-title">${esc(i.title)}</div><div class="insight-text">${esc(i.text||'')}</div></div>`;
}
function sectionHeading(title,sub=''){return `<div class="section-heading"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div></div>`}

function renderPage(page,payload){
  // Visão Geral tem cabeçalho e visual próprios; as outras telas continuam como antes.
  document.body.classList.toggle('ov-page',page==='overview'||page==='pedidos'||page==='carteira'||page==='produtos'||page==='cidades'||page==='metas');
  mountCoverageFilters(false);
  if(page==='history'){$('#content').classList.remove('visual-page');delete $('#content').dataset.presentation;}
  if(page==='history')Promise.resolve(renderMacroHistory(payload)).then(()=>{if(state.page==='history')renderPageExtras('history',payload);});
  else if(page==='overview')renderOverview(payload);
  else if(page==='carteira')renderCarteira(payload);
  else if(page==='produtos')renderProdutos(payload);
  else if(page==='cidades')renderCidades(payload);
  else if(page==='metas')renderMetas(payload);
  else if(page==='pedidos')renderOrders(payload);
  if(page!=='history'&&page!=='overview'&&page!=='pedidos'&&page!=='carteira'&&page!=='produtos'&&page!=='cidades'&&page!=='metas')applyPageLook(page,payload);
  biRender(page,payload);
  if(page!=='history')renderPageExtras(page,payload);
}

const TEAM_INDICATORS={
  revenue:{label:'Faturamento',unit:'faturados',explanation:'Ordem pela projeção de atingimento da meta. O realizado inclui somente vendas faturadas.'},
  clients:{label:'Positivações',unit:'clientes principais',explanation:'Clientes principais com compra faturada no mês, dentro do recorte de cada vendedor.'},
  mix:{label:'Mix de produtos',unit:'produtos por cliente',explanation:'Média de produtos distintos comprados por cliente principal no mês.'},
  margin:{label:'Margem bruta',unit:'margem sobre faturamento',explanation:'Lucro bruto total ÷ faturamento. Se faltar lucro em alguma venda, a margem fica indisponível.'},
  ticket:{label:'Ticket médio',unit:'por cliente principal',explanation:'Faturamento do mês ÷ clientes principais com compra. Soma as compras dos cadastros vinculados dentro do RCA.'}
};
const TEAMS={indicator:'revenue',group:'all',search:'',payload:null,key:'',loadedAt:0,paused:false,model:null};

function teamsKey(){return JSON.stringify([state.user?.login,state.user?.accessVersion,teamsFilters(),state.serverUpdatedAt,PROJ.open]);}
function teamsGroupLabel(group){return group==='health'?'Equipe Saúde':'Demais equipes';}

function teamsValue(value,indicator){
  if(value==null||!Number.isFinite(Number(value)))return '—';
  if(indicator==='revenue'||indicator==='ticket')return money(value);
  if(indicator==='margin')return pct(value);
  return indicator==='clients'?integer(value):dec(value);
}

function teamsRanking(rows,indicator,opts={}){
  // Com fornecedor escolhido (Faturamento): % de cada RCA no total vendido do fornecedor pelo recorte. Sem meta e sem R$.
  const bySupplier=opts.supplier===true;
  const supplierTotal=bySupplier?rows.reduce((sum,row)=>sum+Math.max(0,Number(row.revenue)||0),0):0;
  rows=rows.map(row=>bySupplier?{...row,share:supplierTotal&&row.revenue>0?row.revenue/supplierTotal*100:null}:row);
  const score=row=>bySupplier?row.share:indicator==='revenue'?row.projectedAttainment:row[indicator];
  const list=rows.map(row=>({...row,score:score(row)})).sort((a,b)=>{
    if(a.score==null&&b.score!=null)return 1;
    if(a.score!=null&&b.score==null)return -1;
    return (b.score??0)-(a.score??0)||b.revenue-a.revenue||a.name.localeCompare(b.name,'pt-BR');
  });
  const valid=list.filter(row=>row.score!=null);
  let lastScore=null,rank=0;
  return list.map((row,index)=>{
    if(row.score!=null&&row.score!==lastScore){rank=index+1;lastScore=row.score;}
    const goal=row.goals?.[indicator];
    const ratio=bySupplier?null:indicator==='revenue'?row.projectedAttainment:goal&&row[indicator]!=null?row[indicator]/goal*100:null;
    let tone='muted',status=bySupplier?'Sem venda do fornecedor':indicator==='revenue'?'Sem meta cadastrada':'Sem faturamento';
    if(row.score!=null){
      if(ratio!=null){tone=ratio>=100?'green':ratio>=90?'yellow':'red';status=tone==='green'?'Meta alcançada':tone==='yellow'?'Perto da meta':'Abaixo da meta';
        if(indicator==='revenue')status=tone==='green'?'Projeção ≥ 100%':tone==='yellow'?'Projeção de 90% a 99,9%':'Projeção < 90%';
      }else{
        const position=valid.length>1?(rank-1)/(valid.length-1):0;
        tone=position<1/3?'green':position<2/3?'yellow':'red';
        status=tone==='green'?'Faixa superior':tone==='yellow'?'Faixa intermediária':'Faixa inferior';
        if(indicator==='clients'&&row.clients===0){tone='red';status='Sem positivações';}
      }
    }else if(indicator==='revenue'&&row.goals?.revenue)status='Projeção indisponível';
    if(indicator==='margin'&&row.margin==null&&row.marginMissingLines>0)status='Lucro incompleto';
    return {...row,rank:row.score==null?null:rank,tone,status,ratio};
  });
}

async function queryTeams(requestId){
  const current=()=>state.page==='teams'&&state.requestId===requestId&&(!state.module||state.module==='commercial');
  if(!teamsPeriodReady()){
    setStatus('',false);
    $('#content').className='teams-view';
    $('#content').innerHTML=teamsTabs(TEAMS.payload)+'<section class="panel teams-empty"><h2>Escolha um mês para comparar as equipes</h2><p>Selecione o ano e um ou mais meses nos filtros acima. A projeção considera os dias úteis do mês escolhido (com vários meses, aparecem só os totais).</p></section>';
    bindTeamsTabs();return;
  }
  const key=teamsKey();
  if(TEAMS.payload&&TEAMS.key===key&&Date.now()-TEAMS.loadedAt<180000){setStatus('',false);renderTeams(TEAMS.payload);return;}
  $('#content').className='teams-view';
  $('#content').innerHTML=teamsTabs(TEAMS.payload)+'<section class="panel teams-empty" aria-live="polite"><h2>Conferindo os resultados da equipe…</h2><p>Faturamento, clientes principais, produtos e lucro da base comercial.</p></section>';
  bindTeamsTabs();
  try{
    const payload=await projAdjustTeams(await api('/api/teamsView',{body:JSON.stringify({filters:teamsFilters()})}),teamsFilters());
    if(!current())return;
    TEAMS.payload=payload;TEAMS.key=key;TEAMS.loadedAt=Date.now();
    setStatus('',false);renderTeams(payload);
  }catch(error){
    if(!current())return;
    setStatus('',false);
    $('#content').innerHTML=teamsTabs(TEAMS.payload)+`<section class="panel teams-empty"><h2>Não foi possível carregar o ranking</h2><p>${esc(error.message)}</p><button class="btn primary" id="teamsRetry">Tentar novamente</button></section>`;
    bindTeamsTabs();$('#teamsRetry').onclick=()=>queryPage();
  }
}

// ===== Visão equipes (relatório por aba, no visual da Visão Geral) =====
// RCAs que não aparecem nesta página (nem no ranking, nem nos números da equipe). Edite a lista para mudar.
const TV_FORA_DA_PAGINA=['Cecé'];
// Supervisões que começam desmarcadas no filtro desta página. Marcando no filtro, elas entram normalmente.
const TV_SUPERVISOES_FORA_POR_PADRAO=['Balcão Rebanho'];
const TV_GROUPS=[['all','Visão geral'],['health','Saúde'],['other','Nutrição']];
const TV_QUESTIONS={revenue:'Quem está no ritmo da meta?',clients:'Quem mais positivou clientes?',mix:'Quem vende mais produtos por cliente?',margin:'Quem tem a melhor margem?',ticket:'Quem tem o maior ticket médio?'};
function tvGroupLabel(group){return (TV_GROUPS.find(([k])=>k===group)||TV_GROUPS[0])[1];}
function tvDefaultOut(name){const n=normalize(name);return TV_SUPERVISOES_FORA_POR_PADRAO.some(x=>normalize(x)===n);}
function teamsFilters(){
  const f={...state.filters,teamGroup:TEAMS.group,excludeRcaNames:TV_FORA_DA_PAGINA};
  if(!normalizeMulti(state.filters.supervisor).length)f.excludeSupervisors=TV_SUPERVISOES_FORA_POR_PADRAO;
  return f;
}
function tvSupervisorSummary(options){
  const selected=normalizeMulti(state.filters.supervisor);
  if(!selected.length){const out=options.filter(o=>tvDefaultOut(o.name)).map(o=>o.name);return out.length?'todas, sem '+out.join(', '):'todas';}
  return selected.length===1?selected[0]:integer(selected.length)+' de '+integer(options.length);
}
// Barra de equipes + filtro compacto de supervisão + abas dos indicadores.
function teamsTabs(payload){
  const options=payload?.supervisorOptions||[],selected=normalizeMulti(state.filters.supervisor);
  const checked=name=>selected.length?selected.includes(name):!tvDefaultOut(name);
  const sup=options.length?`<details class="tv-sup" id="tvSupervisors"><summary>Supervisão: ${esc(tvSupervisorSummary(options))} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões do ranking</legend>${options.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${checked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)}</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details>`:'<span class="tv-sup-off">Supervisão: carregando…</span>';
  return `<div class="tv-toolbar">${sup}<nav class="tv-groups" aria-label="Equipe">${TV_GROUPS.map(([k,label])=>`<button type="button" data-teams-group="${k}" aria-pressed="${TEAMS.group===k}">${esc(label)}</button>`).join('')}</nav></div>
  <nav class="tv-tabs" aria-label="Indicador">${Object.entries(TEAM_INDICATORS).filter(([key])=>key!=='margin'||payload?.canMargin!==false).map(([key,c])=>`<button type="button" data-teams-indicator="${key}" aria-pressed="${TEAMS.indicator===key}">${esc(c.label)}</button>`).join('')}<button type="button" data-teams-indicator="departments" aria-pressed="${TEAMS.indicator==='departments'}">Departamentos</button></nav>`;
}
function bindTeamsTabs(){
  $$('[data-teams-indicator]').forEach(button=>button.onclick=()=>{
    TEAMS.indicator=button.dataset.teamsIndicator;TEAMS.search='';
    if(TEAMS.payload&&TEAMS.key===teamsKey())renderTeams(TEAMS.payload);else queryPage();
  });
  $$('[data-teams-group]').forEach(button=>button.onclick=()=>{
    if(TEAMS.group===button.dataset.teamsGroup)return;
    TEAMS.group=button.dataset.teamsGroup;TEAMS.search='';TEAMS.model=null;queryPage();
  });
  bindTeamsSupervisors();
}
function bindTeamsSupervisors(){
  const options=$$('[data-teams-supervisor]');if(!options.length)return;
  const update=()=>{const n=options.filter(i=>i.checked).length;$('#teamsSelectionNote').textContent=n?integer(n)+' marcadas':'Marque ao menos uma';$('#teamsApplySupervisors').disabled=!n;};
  options.forEach(i=>i.onchange=update);
  $('#teamsSelectAll').onclick=()=>{options.forEach(i=>i.checked=true);update();};
  $('#teamsClearSupervisors').onclick=()=>{options.forEach(i=>i.checked=false);update();};
  $('#teamsApplySupervisors').onclick=()=>{
    const selected=options.filter(i=>i.checked).map(i=>i.dataset.teamsSupervisor);if(!selected.length)return;
    // Seleção igual ao padrão (todas menos o Balcão) volta a ser "padrão"; qualquer outra fica explícita.
    const standard=options.map(i=>i.dataset.teamsSupervisor).filter(n=>!tvDefaultOut(n));
    const same=selected.length===standard.length&&standard.every(n=>selected.includes(n));
    state.filters.supervisor=same?[]:selected;TEAMS.search='';syncUiFromFilters();queryPage();
  };
  update();
}

// Modo fornecedor: Faturamento com fornecedor escolhido no filtro.
function tvSupplierMode(indicator=TEAMS.indicator){return indicator==='revenue'&&normalizeMulti(state.filters.supplier).length>0;}
function tvSupplierName(){const v=normalizeMulti(state.filters.supplier);return v.length===1?String(v[0]).replace(/^\s*\d+\s*-\s*/,'').replace(/\s+(DO BRASIL\s+)?(LTDA|S\.?A\.?|EIRELI|ME)\.?$/i,'').trim():v.length+' fornecedores';}
function tvScale(model){
  if(model.revenue&&tvSupplierMode())return Math.max(1,...model.eligible.map(r=>Number(r.share)||0))*1.08;
  if(model.revenue)return Math.min(150,Math.max(110,...model.eligible.map(r=>Number(r.score)||0)));
  return Math.max(1,...model.eligible.map(r=>Math.max(0,Number(r.score)||0)),...model.ranked.map(r=>Number(r.goals?.[model.indicator])||0))*1.08;
}
function tvBar(row,model,scale){
  const w=v=>v==null||!Number.isFinite(Number(v))?0:Math.max(0,Math.min(100,Number(v)/scale*100));
  if(model.revenue&&tvSupplierMode())return `<div class="tv-bar tone-${row.tone}" aria-hidden="true"><i class="a" style="width:${w(row.share)}%"></i></div>`;
  const goal=model.revenue?(row.goals?.revenue?100:null):row.goals?.[model.indicator];
  const actual=model.revenue?row.attainment:row[model.indicator];
  const withOpen=model.revenue&&model.payload?.calendar?.projOpen&&row.open!=null&&row.goals?.revenue?((Number(row.revenue)||0)+row.open)/row.goals.revenue*100:null;
  return `<div class="tv-bar tone-${row.tone}" aria-hidden="true">${model.revenue?`<i class="p" style="width:${w(row.projectedAttainment)}%"></i>`:''}${withOpen!=null?`<i class="o" style="width:${w(withOpen)}%"></i>`:''}<i class="a" style="width:${w(actual)}%"></i>${goal?`<span class="g" style="left:${w(goal)}%"></span>`:''}</div>`;
}
function tvMain(row,model){return model.revenue?(tvSupplierMode()?pct(row.share):pct(row.projectedAttainment)):teamsValue(row[model.indicator],model.indicator);}
function tvDetail(row,model){
  if(model.revenue&&tvSupplierMode())return row.share!=null?'do total vendido de '+tvSupplierName():'sem venda de '+tvSupplierName();
  if(model.revenue)return row.goals?.revenue?'Faturado '+pct(row.attainment)+' da meta':'sem meta';
  const goal=row.goals?.[model.indicator];return goal?'Meta '+teamsValue(goal,model.indicator)+' · '+pct(row.ratio)+' atingido':'';
}
function tvImageName(){
  const slug=v=>normalize(v).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  return 'rebanho-equipes-'+slug(TEAM_INDICATORS[TEAMS.indicator]?.label||'Departamentos')+'-'+slug(tvGroupLabel(TEAMS.group))+'-'+state.filters.year+'-'+(filterSeveralMonths()?filterMonthsPicked().map(m=>String(m).padStart(2,'0')).join('-'):String(state.filters.month).padStart(2,'0'))+'.png';
}

function renderTeams(payload){
  if(TEAMS.indicator==='departments'){renderTeamsDepartments(payload);return;}
  if(TEAMS.indicator==='margin'&&!payload.canMargin)TEAMS.indicator='revenue';
  ovEnsureTopTools();
  {const c=$('#ovCutoff');if(c&&!/Corte/.test(c.textContent))c.innerHTML='Corte dos dados: <b>—</b>';}
  const label=$('#activeMenuLabel');if(label)label.textContent='Visão equipes';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const model=teamsModel(payload);TEAMS.model=model;
  const {indicator,config,revenue,ranked,eligible}=model,cal=payload.calendar||{};
  const cut=$('#ovCutoff b');if(cut)cut.textContent=ovDate(cal.cutoff||cal.lastBilled||'');
  const withGoal=ranked.filter(r=>r.goals?.revenue>0),goal=withGoal.reduce((s,r)=>s+r.goals.revenue,0);
  const actual=withGoal.reduce((s,r)=>s+(r.revenue||0),0),projected=withGoal.reduce((s,r)=>s+(r.projected||0),0);
  const attainment=goal?actual/goal*100:null,projection=goal&&cal.factor!=null?projected/goal*100:null;
  const indicatorGoals=ranked.filter(r=>r.goals?.[indicator]>0).length;
  const monthLabel=tvMonthLabel(cal);
  const days=tvDaysText(cal);
  const tones={green:0,yellow:0,red:0,muted:0};ranked.forEach(r=>{tones[r.tone in tones?r.tone:'muted']++;});
  const sm=tvSupplierMode(indicator),smName=sm?tvSupplierName():'',smTop=sm?eligible.slice(0,3).reduce((t,r)=>t+(r.share||0),0):null;
  const toneText=sm?{green:'faixa de cima',yellow:'faixa do meio',red:'faixa de baixo',muted:'sem venda de '+smName}:revenue?{green:'projeção ≥ 100%',yellow:'de 90% a 99,9%',red:'abaixo de 90%',muted:'sem meta'}
    :indicatorGoals?{green:'meta alcançada / grupo de cima',yellow:'perto da meta / grupo do meio',red:'abaixo / grupo de baixo',muted:'sem resultado'}
    :{green:'grupo de cima',yellow:'grupo do meio',red:'grupo de baixo',muted:'sem resultado'};
  const outSups=normalizeMulti(state.filters.supervisor).length?[]:(payload.supervisorOptions||[]).filter(o=>tvDefaultOut(o.name)).map(o=>o.name);
  const scopeParts=['Supervisão: '+tvSupervisorSummary(payload.supervisorOptions||[])];
  for(const [key,name] of [['rca','RCA'],['department','Departamento'],['supplier','Fornecedor'],['uf','UF'],['region','Região'],['city','Cidade']]){const v=normalizeMulti(state.filters[key]);if(v.length)scopeParts.push(name+': '+v.join(', '));}
  const top=eligible.slice(0,3),rest=ranked.filter(r=>!top.includes(r)),scale=tvScale(model);
  const medals=['gold','silver','bronze'];
  const facts=sm?[['Líder',eligible[0]?pct(eligible[0].share):'—',eligible[0]?eligible[0].name:'sem venda no recorte'],['Top 3',pct(smTop),'do total vendido de '+smName]]:revenue?[['Da meta',pct(attainment),'faturado de '+integer(withGoal.length)+' RCAs com meta'],['Projeção',pct(projection),cal.closed?'mês encerrado':projLabel()]]
    :[[config.label+' da equipe',teamsValue(payload.summary?.[indicator],indicator),config.unit],...(indicatorGoals?[['Com meta',integer(indicatorGoals)+' RCAs','meta cadastrada no indicador']]:[])];
  const read=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(payload.updatedAt));
  const legend=!sm&&revenue&&cal.projOpen?'Barra escura: faturado · média: + 95% dos pedidos em aberto · clara: projeção pelo ritmo de dias úteis · risco: meta (100%).':sm?'Barra: participação de cada RCA no total vendido de '+smName+' no mês (comparada com o líder). Sem valores em reais e sem meta.':revenue?'Barra escura: faturado · barra clara: projeção ('+projLabel()+') · risco: meta (100%).':'Barra: resultado comparado com o maior do recorte'+(indicatorGoals?' · risco: meta do RCA.':'.');
  const outs=['Somente RCAs ativos',outSups.length?outSups.join(', ')+' fora do ranking':'',TV_FORA_DA_PAGINA.length?TV_FORA_DA_PAGINA.join(', ')+' fora da página':''].filter(Boolean).join('; ');
  $('#content').className='teams-view tv-report';
  $('#content').innerHTML=`${teamsTabs(payload)}
  <section class="tv-hero">
    <div class="tv-hero-top">
      <div class="tv-hero-title"><p class="ov-k">${esc(tvGroupLabel(TEAMS.group))} · ${esc(monthLabel)}</p><h2>${esc(sm?'Quem mais vendeu '+smName+'?':TV_QUESTIONS[indicator]||config.label)}</h2><p class="tv-hs">${sm?'Ordem pela participação no total vendido do fornecedor':revenue?'Ordem pela projeção de atingimento':'Ordem pelo resultado real · empates na mesma posição'} · ${esc(days)}</p><p class="tv-hs">${esc(scopeParts.join(' · '))}</p></div>
      <div class="tv-hero-facts"><div><p class="ov-k">RCAs no ranking</p><p class="tv-hv">${integer(ranked.length)}</p><p class="tv-hs">${esc(outSups.length?'sem '+outSups.join(', '):'todas as supervisões marcadas')}</p></div>${facts.map(([l,v,n])=>`<div><p class="ov-k">${esc(l)}</p><p class="tv-hv">${esc(v)}</p><p class="tv-hs">${esc(n)}</p></div>`).join('')}</div>
    </div>
    <div><div class="tv-dist">${['green','yellow','red','muted'].filter(t=>tones[t]).map(t=>`<i class="${t}" style="flex:${tones[t]}"></i>`).join('')}</div>
      <div class="tv-dist-legend">${['green','yellow','red','muted'].map(t=>`<span class="${tones[t]?'':'is-zero'}"><b class="${t}">● ${integer(tones[t])}</b> ${esc(toneText[t])}</span>`).join('')}</div></div>
  </section>
  ${top.length?`<div class="tv-podium">${top.map((r,i)=>`<article class="tv-pod ${medals[i]}"><div class="tv-pod-top"><span class="tv-medal">${integer(r.rank)}º</span><div class="tv-pod-name"><strong>${esc(r.name)}</strong><small>RCA ${esc(r.code)} · ${esc(r.supervisor)}</small></div><div class="tv-pod-value"><strong class="tone-${r.tone}">${tvMain(r,model)}</strong><small>${sm?'participação':revenue?'projeção':esc(config.unit)}</small></div></div>${tvBar(r,model,scale)}${tvDetail(r,model)?`<p class="ov-s">${esc(tvDetail(r,model))}</p>`:''}</article>`).join('')}</div>`:''}
  <section class="tv-rank">${rest.length?`<div class="ov-table-wrap"><table class="tv-table"><thead><tr><th data-sort-ready="1">Pos.</th><th data-sort-ready="1">Vendedor</th><th data-sort-ready="1" class="bar">${sm?'Participação no total de '+esc(smName):revenue?'Faturado e projeção × meta':'Resultado'+(indicatorGoals?' × meta':'')}</th><th data-sort-ready="1" class="num">${sm?'':revenue?'Faturado':'Resultado'}</th><th data-sort-ready="1" class="num">${sm?'Participação':revenue?'Projeção':indicatorGoals?'% da meta':''}</th></tr></thead><tbody>${rest.map(r=>{
      const noGoal=revenue&&!sm&&!r.goals?.revenue;
      return `<tr class="tone-${r.tone}"><td class="pos">${r.rank?integer(r.rank)+'º':'—'}</td><td${xfAttr('rca',r.code,r.name)}><b>${esc(r.name)}</b> <span class="ov-s">· RCA ${esc(r.code)} · ${esc(r.supervisor)}</span></td><td class="bar">${tvBar(r,model,scale)}</td>${sm?`<td class="num"></td><td class="num"><b class="tone-${r.tone}">${r.share!=null?pct(r.share):'sem venda'}</b></td>`:noGoal?'<td class="num ov-s" colspan="2">sem meta</td>':`<td class="num">${revenue?pct(r.attainment):teamsValue(r[indicator],indicator)}</td><td class="num"><b class="tone-${r.tone}">${revenue?pct(r.projectedAttainment):indicatorGoals&&r.goals?.[indicator]?pct(r.ratio):''}</b></td>`}</tr>`;}).join('')}</tbody></table></div>`:'<p class="ov-s tv-empty">'+(ranked.length?'Todos os RCAs do recorte estão no pódio.':'Nenhum RCA ativo neste recorte. Confira a equipe, a supervisão e os filtros.')+'</p>'}
    <div class="tv-foot"><p class="ov-s">${esc(legend)} ${esc(outs)}.</p><p class="ov-s">Leitura: ${esc(read)}</p></div>
  </section>
  <span data-capture-end></span>
  <details class="teams-method panel ov-noprint"><summary>Como os indicadores e a projeção são calculados</summary><p><strong>Equipes:</strong> Saúde reúne os especialistas identificados na coluna Saúde Animal da matriz de cobertura que não atendem Nutrição, Aves ou Suínos; Nutrição reúne os demais; Visão geral junta todos. Só entram RCAs com cadastro ativo na base auxiliar, inclusive os sem venda.</p><p><strong>Faturamento:</strong> apenas FECHADO, pela data de faturamento. Projeção = faturado ÷ dias úteis decorridos × dias úteis do mês. % da meta e projeção da equipe consideram só os RCAs com meta.</p><p><strong>Positivações:</strong> clientes principais com venda no mês. <strong>Mix:</strong> produtos distintos por cliente principal. <strong>Ticket:</strong> faturamento ÷ clientes principais com compra. <strong>Margem bruta:</strong> soma de Vl Lucro ÷ soma do faturamento.</p><p><strong>Cores:</strong> com meta, verde ≥ 100%, amarelo de 90% a 99,9% e vermelho abaixo de 90%; sem meta, terço de cima, do meio e de baixo do ranking.</p><p><strong>Calendário:</strong> segunda a sexta, feriados nacionais e datas adicionais cadastradas em FERIADOS na base auxiliar.</p></details>`;
  bindTeamsTabs();
}

// ===== Visão equipes · aba Departamentos: linhas = RCA, colunas = departamentos (realizado e meta) =====
// Máquinas e Equipamentos fica fora por padrão (como nos outros filtros); escolhendo no filtro Departamento, entra.
const TV_DEPARTAMENTOS_FORA_POR_PADRAO=['Máquinas e Equipamentos'];
function tvDepsModel(payload){
  const chosen=normalizeMulti(state.filters.department).map(normalize);
  const hidden=name=>!chosen.length&&TV_DEPARTAMENTOS_FORA_POR_PADRAO.some(x=>normalize(x)===normalize(name));
  const rows=(payload.rows||[]).filter(r=>r.active===true),totals=new Map();
  for(const r of rows)for(const [name,d] of Object.entries(r.departments||{})){
    if(hidden(name))continue;
    const t=totals.get(name)||{name,revenue:0,open:0,goal:0,hasGoal:false};
    t.revenue+=Number(d.revenue)||0;t.open+=Number(d.open)||0;if(d.goal!=null){t.goal+=Number(d.goal)||0;t.hasGoal=true;}
    totals.set(name,t);
  }
  const cols=[...totals.values()].filter(t=>t.revenue||t.open||t.hasGoal).sort((a,b)=>b.revenue+b.open-a.revenue-a.open||b.goal-a.goal||String(a.name).localeCompare(String(b.name),'pt-BR'));
  const lines=rows.map(r=>{
    let revenue=0,open=0,goal=0,hasGoal=false;
    for(const c of cols){const d=r.departments?.[c.name];if(!d)continue;revenue+=Number(d.revenue)||0;open+=Number(d.open)||0;if(d.goal!=null){goal+=Number(d.goal)||0;hasGoal=true;}}
    return {row:r,revenue,open,goal:hasGoal?goal:null};
  }).sort((a,b)=>b.revenue+b.open-a.revenue-a.open||String(a.row.name).localeCompare(String(b.row.name),'pt-BR'));
  const outCols=[...new Set(rows.flatMap(r=>Object.keys(r.departments||{})).filter(hidden))];
  return {cols,lines,outCols,total:{revenue:cols.reduce((s,c)=>s+c.revenue,0),open:cols.reduce((s,c)=>s+c.open,0),goal:cols.some(c=>c.hasGoal)?cols.reduce((s,c)=>s+c.goal,0):null}};
}
// Aba Departamentos: o "realizado" segue as outras telas da Central, ou seja, a projeção do mês:
// faturado pelo ritmo de dias úteis + 95% dos pedidos em aberto (com a chave de pedidos em aberto ligada).
// Mês encerrado: o próprio faturado. A cor usa o mesmo número.
function tvDepAtt(revenue,open,goal,cal){
  if(!(goal>0))return null;
  const r=Number(revenue)||0;
  const p=cal?.closed||cal?.future?r:projOpenPace(r,Number(open)||0,cal);
  return p/goal*100;
}
// As três partes, como nas outras telas: faturado, faturado + 95% em aberto e projeção (tudo em % da meta, sem R$).
function tvDepParts(revenue,open,goal,cal){
  if(!(goal>0))return null;
  const r=Number(revenue)||0,o=Number(open)||0,live=!cal?.closed&&!cal?.future;
  return {real:r/goal*100,withOpen:live&&cal?.projOpen&&o>0?(r+o)/goal*100:null,proj:tvDepAtt(r,o,goal,cal)};
}
// Mesma barra da Visão equipes: faturado escuro, em aberto no meio, projeção clara e o risco da meta.
function tvDepBar(parts,tone){
  if(!parts)return '';
  const scale=Math.max(100,Math.min(150,parts.proj||0),Math.min(150,parts.real||0)),w=v=>v==null||!Number.isFinite(Number(v))?0:Math.max(0,Math.min(100,Number(v)/scale*100)).toFixed(1);
  return `<div class="tv-bar tv-dep-tvbar tone-${tone}" aria-hidden="true"><i class="p" style="width:${w(parts.proj)}%"></i>${parts.withOpen!=null?`<i class="o" style="width:${w(parts.withOpen)}%"></i>`:''}<i class="a" style="width:${w(parts.real)}%"></i><span class="g" style="left:${w(100)}%"></span></div>`;
}
function tvDepTitle(parts){return parts?'Faturado '+pct(parts.real)+(parts.withOpen!=null?' · com em aberto (95%) '+pct(parts.withOpen):'')+' · projeção '+pct(parts.proj)+' da meta':'';}
function tvDepLegend(cal){
  const open=cal?.projOpen&&!cal?.closed&&!cal?.future;
  return `<p class="tv-dep-legend ov-s"><span><i class="k-a"></i>Faturado</span>${open?'<span><i class="k-o"></i>+ Em aberto (95%)</span>':''}<span><i class="k-p"></i>Projeção</span><span><i class="k-g"></i>Meta</span><span>O número grande é a projeção.</span></p>`;
}
// Célula: só o % da meta e a barra com a cor do ritmo. Sem valores em R$, porque o supervisor apresenta esta tela para a equipe.
function tvDepCell(revenue,goal,cal,strong=false,extra='',open=0){
  const r=Number(revenue)||0,o=Number(open)||0,cls=`num tv-dep-cell${strong?' is-total':''}${extra?' '+extra:''}`;
  if(goal==null||!(goal>0))return `<td class="${cls}"><span class="ov-s">${r||o?'sem meta':'—'}</span></td>`;
  const parts=tvDepParts(r,o,goal,cal),att=parts.proj,tone=cal?.future?'muted':ovTone(att);
  return `<td class="${cls}" title="${esc(tvDepTitle(parts))}"><div class="tv-dep-line"><b class="tone-${tone} tv-dep-pct">${pct(att)}</b></div>${tvDepBar(parts,tone)}<span class="tv-dep-real ov-s">fat. ${pct(parts.real)}</span></td>`;
}
// Cartões no topo da aba: um por departamento, com o total da equipe (clicar filtra a tela pelo departamento).
function tvDepCards(cols,cal){
  if(!cols.length)return '';
  return `<section class="tv-dep-cards">${cols.map(c=>{const goal=c.hasGoal&&c.goal>0?c.goal:null,parts=goal?tvDepParts(c.revenue,c.open,goal,cal):null,att=parts?parts.proj:null,tone=goal&&!cal?.future?ovTone(att):'muted';
    return `<div class="tv-dep-card"${xfAttr('department',c.name)}${parts?` title="${esc(tvDepTitle(parts))}"`:''}><p class="ov-k">${esc(c.name||'Sem departamento')}</p><p class="tv-dep-card-v${goal?' tone-'+tone:''}">${goal?pct(att):'—'}</p>${tvDepBar(parts,tone)}<p class="tv-hs">${goal?'projeção da meta · faturado '+pct(parts.real):'sem meta no recorte'}</p></div>`;}).join('')}</section>`;
}
function renderTeamsDepartments(payload){
  ovEnsureTopTools();
  {const c=$('#ovCutoff');if(c&&!/Corte/.test(c.textContent))c.innerHTML='Corte dos dados: <b>—</b>';}
  const label=$('#activeMenuLabel');if(label)label.textContent='Visão equipes';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const cal=payload.calendar||{},cut=$('#ovCutoff b');if(cut)cut.textContent=ovDate(cal.cutoff||cal.lastBilled||'');
  const monthLabel=tvMonthLabel(cal);
  const days=tvDaysText(cal);
  const scopeParts=['Supervisão: '+tvSupervisorSummary(payload.supervisorOptions||[])];
  for(const [key,name] of [['rca','RCA'],['department','Departamento'],['supplier','Fornecedor'],['uf','UF'],['region','Região'],['city','Cidade']]){const v=normalizeMulti(state.filters[key]);if(v.length)scopeParts.push(name+': '+v.join(', '));}
  const model=tvDepsModel(payload),{cols,lines,total,outCols}=model;
  const withGoal=lines.filter(l=>l.goal>0).length;
  const read=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(payload.updatedAt));
  const supplier=normalizeMulti(state.filters.supplier).length>0;
  const notes=['Cada célula: % da meta do RCA no departamento pela projeção do mês, como nas outras telas da Central'+(payload.calendar?.projOpen?' (faturado pelo ritmo de dias úteis + 95% dos pedidos em aberto)':' (faturado pelo ritmo de dias úteis)')+'. Os valores em dinheiro não aparecem nesta tela, que é usada na apresentação com a equipe. Cor: ≥ 100% verde, de 90% a 99,9% amarelo, abaixo de 90% vermelho'+(payload.calendar?.multi?'. Com vários meses, a projeção leva os dias úteis de todos os meses juntos.':'.'),
    supplier?'Com fornecedor escolhido não existe meta, por isso as células ficam sem %.':'',
    outCols.length?outCols.join(', ')+' fica fora por padrão; escolha no filtro Departamento para ver.':'',
    'Somente RCAs ativos'+(TV_FORA_DA_PAGINA.length?'; '+TV_FORA_DA_PAGINA.join(', ')+' fora da página':'')+'. O total de cada RCA soma só os departamentos da tabela.'].filter(Boolean).join(' ');
  $('#content').className='teams-view tv-report';
  $('#content').innerHTML=`${teamsTabs(payload)}
  <section class="tv-hero">
    <div class="tv-hero-top">
      <div class="tv-hero-title"><p class="ov-k">${esc(tvGroupLabel(TEAMS.group))} · ${esc(monthLabel)}</p><h2>Como cada RCA está em cada departamento?</h2><p class="tv-hs">% da meta pela projeção do mês, por departamento · ${esc(days)}</p><p class="tv-hs">${esc(scopeParts.join(' · '))}</p></div>
      <div class="tv-hero-facts"><div><p class="ov-k">RCAs</p><p class="tv-hv">${integer(lines.length)}</p><p class="tv-hs">${integer(withGoal)} com meta nos departamentos</p></div><div><p class="ov-k">No ritmo da meta</p><p class="tv-hv">${integer(lines.filter(l=>l.goal>0&&!cal?.future&&ovTone(tvDepAtt(l.revenue,l.open,l.goal,cal))==='green').length)}</p><p class="tv-hs">RCAs no verde no total</p></div><div><p class="ov-k">Da meta</p><p class="tv-hv">${total.goal?pct(tvDepAtt(total.revenue,total.open,total.goal,cal)):'—'}</p><p class="tv-hs">${integer(cols.length)} departamentos</p></div></div>
    </div>
  </section>
  ${lines.length?tvDepLegend(cal)+tvDepCards(cols,cal):''}
  <section class="tv-rank">${lines.length&&cols.length?`<div class="ov-table-wrap"><table class="tv-table tv-deps"><thead><tr><th data-sort-ready="1">RCA</th>${cols.map(c=>`<th data-sort-ready="1" class="num">${esc(c.name||'Sem departamento')}</th>`).join('')}<th data-sort-ready="1" class="num tv-dep-totcol">Total</th></tr></thead><tbody>${lines.map(l=>`<tr><td class="tv-dep-name"${xfAttr('rca',l.row.code,l.row.name)}><b>${esc(l.row.name)}</b><span class="ov-s">RCA ${esc(l.row.code)} · ${esc(l.row.supervisor)}</span></td>${cols.map(c=>{const d=l.row.departments?.[c.name];return d?tvDepCell(d.revenue,d.goal,cal,false,'',d.open).replace('<td','<td'+xfAttr('department',c.name)):'<td class="num tv-dep-cell"><span class="ov-s">—</span></td>';}).join('')}${tvDepCell(l.revenue,l.goal,cal,true,'tv-dep-totcol',l.open)}</tr>`).join('')}</tbody><tfoot><tr class="tv-dep-total"><td class="tv-dep-name"><b>Total</b><span class="ov-s">${integer(lines.length)} RCAs</span></td>${cols.map(c=>tvDepCell(c.revenue,c.hasGoal?c.goal:null,cal,true,'',c.open).replace('<td','<td'+xfAttr('department',c.name))).join('')}${tvDepCell(total.revenue,total.goal,cal,true,'tv-dep-totcol',total.open)}</tr></tfoot></table></div>`:'<p class="ov-s tv-empty">'+(lines.length?'Nenhum faturamento ou meta por departamento neste recorte.':'Nenhum RCA ativo neste recorte. Confira a equipe, a supervisão e os filtros.')+'</p>'}
    <div class="tv-foot"><p class="ov-s">${esc(notes)}</p><p class="ov-s">Leitura: ${esc(read)}</p></div>
  </section>
  <span data-capture-end></span>`;
  bindTeamsTabs();
}

function teamsModel(payload,indicator=TEAMS.indicator,search=TEAMS.search){
  const revenue=indicator==='revenue',config=TEAM_INDICATORS[indicator];
  const ranked=teamsRanking(payload.rows.filter(row=>row.active===true),indicator,{supplier:tvSupplierMode(indicator)}),eligible=ranked.filter(row=>row.score!=null),leader=eligible[0];
  const withGoal=ranked.filter(row=>row.goals?.revenue>0),goal=withGoal.reduce((sum,row)=>sum+row.goals.revenue,0);
  const actual=withGoal.reduce((sum,row)=>sum+row.revenue,0),projected=withGoal.reduce((sum,row)=>sum+(row.projected||0),0);
  const attainment=goal?actual/goal*100:null,projection=goal&&payload.calendar.factor!=null?projected/goal*100:null;
  const needle=normalize(search),visible=ranked.filter(row=>normalize(row.name+' '+row.code+' '+row.supervisor).includes(needle));
  const cards=[
    {label:'RCAs ativos no recorte',value:integer(ranked.length),note:integer(ranked.filter(row=>row.revenue>0).length)+' com faturamento'},
    {label:revenue?'Atingimento da meta':config.label+' no recorte',value:revenue?pct(attainment):teamsValue(payload.summary[indicator],indicator),note:revenue?'Somente faturados · RCAs com meta':config.unit},
    ...(revenue?[{label:'Projeção de atingimento',value:pct(projection),note:'Ritmo por dias úteis · RCAs com meta'}]:[]),
    {label:'Liderança do ranking',value:leader?leader.name:'—',note:leader?(revenue?pct(leader.projectedAttainment)+' projetado da meta':teamsValue(leader[indicator],indicator)):'Sem resultado disponível'}
  ];
  return {payload,indicator,revenue,config,ranked,eligible,visible,leader,cards,group:payload.teamGroup||TEAMS.group,search,filters:JSON.parse(JSON.stringify(state.filters))};
}

function teamsScopeText(model){
  const filters=model.filters,parts=[teamsGroupLabel(model.group)];
  const supervisors=normalizeMulti(filters.supervisor);
  parts.push('Supervisões: '+(supervisors.length?supervisors.join(', '):'todas'));
  for(const [key,label] of [['rca','RCA'],['department','Departamento'],['supplier','Fornecedor'],['uf','UF'],['region','Região'],['city','Cidade']]){
    const values=normalizeMulti(filters[key]);if(values.length)parts.push(label+': '+values.join(', '));
  }
  if(model.search)parts.push('Busca: '+model.search);
  return parts.join(' · ');
}

// ===== Visão Geral (relatório único) =====
// A página inteira vira um relatório no mesmo visual, pronto para virar imagem e ir aos supervisores.
// Números do processamento das bases (faturamento, meta, pedidos, clientes principais, departamentos)
// + números da Visão equipes somados para a empresa (projeção por dias úteis, RCAs, equipes e supervisões).
// ===== Chave geral: projeção com pedidos em aberto =====
// Desligada: projeção pelo ritmo de dias úteis. Ligada: faturado no mês + 95% de todos os pedidos em aberto hoje
// (pendentes, liberados e bloqueados, inclusive de meses anteriores), com os filtros da página. Só no mês em andamento.
const PROJ={open:true,pending:new Map(),seq:0};
// Sempre abre com a projeção com pedidos em aberto ligada; desligar vale só até fechar ou recarregar o painel.
try{localStorage.removeItem('projComAbertos');}catch{}
function projLabel(){return PROJ.open?'ritmo de dias úteis · faturado + 95% dos pedidos em aberto':'pelo ritmo de dias úteis';}
// Com a chave ligada, o aberto (já a 95%) conta como faturado e o ritmo de dias úteis vale sobre a soma.
// Regra com a chave ligada (definida pelo dono):
// projeção = faturado ÷ dias úteis passados até o corte × dias úteis do mês + 95% dos pedidos em aberto.
// O ritmo vale só para o faturado; o em aberto (já a 95%) entra somado, sem multiplicar.
// Dias úteis: segunda a sexta, sem os feriados do calendário (em dezembro, só o dia 25).
function projOpenPace(revenue,open,cal){const f=cal?.factor;return (f!=null&&Number.isFinite(Number(f))?revenue*Number(f):revenue)+(Number(open)||0);}
function projOpenByRca(filters){
  if(!state.worker)return Promise.resolve({byRca:new Map(),byRcaDep:new Map(),total:0});
  const requestId=++PROJ.seq;
  return new Promise(resolve=>{PROJ.pending.set(requestId,resolve);state.worker.postMessage({type:'openTotals',requestId,filters});setTimeout(()=>{if(PROJ.pending.has(requestId)){PROJ.pending.delete(requestId);resolve({byRca:new Map(),byRcaDep:new Map(),total:0});}},15000);});
}
// Ajusta o resultado da Visão equipes: projeção de cada RCA = faturado + 95% dos pedidos em aberto do RCA.
async function projAdjustTeams(payload,filters){
  const cal=payload?.calendar;
  if(!PROJ.open||!cal||cal.closed||cal.future)return payload;
  const {byRca,byRcaDep}=await projOpenByRca(filters);
  // Aba Departamentos: 95% dos pedidos em aberto do RCA em cada departamento (cria o departamento se o RCA só tiver pedido nele).
  const depsOpen=r=>{const out={};for(const [name,d] of Object.entries(r.departments||{}))out[name]={...d,open:0};
    const pre=String(r.code)+'|';for(const [k,v] of byRcaDep||[])if(k.startsWith(pre)){const name=k.slice(pre.length);out[name]=out[name]||{revenue:0,goal:null,open:0};out[name].open+=v;}
    return out;};
  return {...payload,calendar:{...cal,projOpen:true},rows:(payload.rows||[]).map(r=>{const open=byRca.get(String(r.code))||0,projected=projOpenPace(Number(r.revenue)||0,open,cal);return {...r,departments:depsOpen(r),open,projected,projectedAttainment:r.goals?.revenue?projected/r.goals.revenue*100:null};})};
}
const COMPANY={payload:null,key:'',loadedAt:0,showMargin:false};
try{COMPANY.showMargin=localStorage.getItem('companyShowMargin')==='1';}catch{}
const MONTH_NAMES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
const OV={p:null,chart:null};

function companyFilters(){return {...state.filters,teamGroup:'all'};}
function companyKey(){return JSON.stringify([state.user?.login,state.user?.accessVersion,companyFilters(),state.serverUpdatedAt]);}
function ovDate(iso){return iso?String(iso).slice(0,10).split('-').reverse().join('/'):'—';}
function ovTone(v){return v==null?'muted':v>=100?'green':v>=90?'yellow':'red';}
function ovToneLabel(v){return v==null?'Sem meta':v>=100?'No ritmo da meta':v>=90?'Perto da meta':'Abaixo da meta';}
function ovChip(value,label){
  if(value==null||!Number.isFinite(Number(value)))return '';
  const v=Number(value);return `<span class="ov-chip ${v>=0?'up':'down'}">${v>=0?'▲':'▼'} ${Math.abs(v).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})}% ${esc(label)}</span>`;
}
// Dia anterior para o Comercial do dia (domingo vira sábado), só para o rótulo do botão.
function ovPreviousDay(){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const d=new Date(parts+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);if(d.getUTCDay()===0)d.setUTCDate(d.getUTCDate()-1);
  return d.toISOString().slice(0,10);
}
function ovMonthReady(){return /^20\d{2}$/.test(String(state.filters.year))&&/^([1-9]|1[0-2])$/.test(String(state.filters.month));}
// Visão equipes e "RCAs no ritmo": um mês ou vários meses do mesmo ano.
function teamsPeriodReady(){return /^20\d{2}$/.test(String(state.filters.year))&&(/^([1-9]|1[0-2])$/.test(String(state.filters.month))||filterSeveralMonths());}
function tvMonthLabel(cal){if(cal?.multi&&Array.isArray(cal.months)&&cal.months.length){const y=cal.months[0].slice(0,4);return cal.months.map(k=>FILTER_MONTH_SHORT[Number(k.slice(5,7))-1]).join(', ')+' '+y;}const [y,m]=String(cal?.month||'').split('-');return m?MONTH_NAMES[Number(m)-1]+' '+y:'';}
function tvDaysText(cal){if(cal?.multi)return cal.closed?'meses encerrados':cal.future?'meses futuros':integer(cal.remainingToday??cal.remaining)+' dias úteis até o fim do período';return cal?.closed?'mês encerrado':cal?.future?'mês futuro':integer(cal?.remainingToday??cal?.remaining)+' dias úteis até o fim do mês';}

// Ferramentas do topo (só aparecem na Visão Geral): data de corte, margem e imagem.
function ovEnsureTopTools(){
  const right=$('.topbar-right');if(!right||$('#ovTopTools'))return;
  right.insertAdjacentHTML('afterbegin',`<div id="ovTopTools" class="ov-only ov-top-tools"><span id="ovBaseStatus" class="ov-base-status ov-noprint"></span><span id="ovCutoff" class="ov-cutoff">Corte dos dados: <b>—</b></span><label id="ovMarginToggle" class="ov-margin-toggle ov-noprint" hidden><input type="checkbox" id="companyShowMargin"> Mostrar margem</label><label id="projOpenToggle" class="ov-margin-toggle proj-open-toggle ov-noprint" title="Ligada: projeção = faturado no mês + 95% de todos os pedidos em aberto (inclusive bloqueados), pela conversão histórica da carteira. Desligada: ritmo de dias úteis."><input type="checkbox" id="projOpenBox"> Projeção com pedidos em aberto</label></div>`);
  right.insertAdjacentHTML('beforeend',`<button type="button" class="btn icon-btn ov-only ov-noprint" id="ovCopy" title="Copiar imagem" aria-label="Copiar imagem"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg></button><button type="button" class="btn primary icon-btn ov-only ov-noprint" id="ovDownload" title="Baixar imagem" aria-label="Baixar imagem"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="m6 11 6 6 6-6"/><path d="M5 20h14"/></svg></button>`);
  renderBaseBadge();
  $('#ovCopy').onclick=()=>ovExport('copy');$('#ovDownload').onclick=()=>ovExport('download');
  $('#projOpenBox').checked=PROJ.open;
  $('#projOpenBox').onchange=e=>{PROJ.open=e.target.checked;COMPANY.payload=null;TEAMS.payload=null;queryPage();};
  $('#companyShowMargin').onchange=e=>{COMPANY.showMargin=e.target.checked;try{localStorage.setItem('companyShowMargin',e.target.checked?'1':'0');}catch{}if(OV.p)renderOverview(OV.p);};
}

function ovBar(attainment,projection,cls='',withOpen=null){
  const scale=Math.max(100,Math.min(150,projection||0,150),attainment||0),w=v=>v==null?0:Math.max(0,Math.min(100,v/scale*100));
  return `<div class="ov-bar ${cls} tone-${ovTone(projection??attainment)}" aria-hidden="true"><i class="ov-bar-proj" style="width:${w(projection)}%"></i>${withOpen!=null?`<i class="ov-bar-open" style="width:${w(withOpen)}%"></i>`:''}<i class="ov-bar-real" style="width:${w(attainment)}%"></i><span class="ov-bar-goal" style="left:${w(100)}%"></span></div>`;
}

function renderOverview(p){
  OV.p=p;ovEnsureTopTools();
  {const c=$('#ovCutoff');if(c&&!c.querySelector('b'))c.innerHTML='Corte dos dados: <b>—</b>';if(c&&!/Corte/.test(c.textContent))c.innerHTML='Corte dos dados: <b>—</b>';}
  const label=$('#activeMenuLabel');if(label)label.textContent='Visão Geral';
  const k=p.kpis||{},ex=p.extras||{},c=ex.comparisons||null,cl=ex.clients||{},pipe=p.pipeline||{},daily=p.daily||{};
  const revenue=Number(k.revenue)||0,meta=Number(k.meta)||0,attainment=meta?revenue/meta*100:null,missing=meta?Math.max(0,meta-revenue):null;
  const [yy,mm]=[state.filters.year,state.filters.month];
  const periodLabel=ovMonthReady()?MONTH_NAMES[Number(mm)-1]:(yy&&yy!=='Todos'?String(yy):'o período');
  const cut=$('#ovCutoff b');if(cut)cut.textContent=ovDate(ex.latest);
  const scope=teamsScopeText({filters:state.filters,group:'all',search:''}).replace(/^Demais equipes · /,'');
  const statusInfo=[['PENDENTE','Pendente','pend'],['LIBERADO','Liberado','lib'],['BLOQUEADO','Bloqueado','blk']];
  const byStatus=new Map((pipe.byStatus||[]).map(x=>[x.status,x])),openTotal=Number(pipe.totalOpenValue||0);
  const prevDay=ovPreviousDay(),mode=state.dailyMode||'yesterday';
  const dayLabel=daily.date?ovDate(daily.date)+(daily.isToday?' · hoje':daily.date===prevDay?' · dia anterior':''):'—';
  const deps=(p.departments||[]),withGoal=deps.filter(d=>d.meta>0),noGoal=deps.filter(d=>!(d.meta>0)&&d.revenue>0);
  const selectedDeps=new Set(normalizeMulti(state.filters.department));
  const insights=(p.insights||[]);
  $('#content').className='ov-report';
  $('#content').innerHTML=`
  <div class="ov-scope"><span>${esc(scope)}</span><span id="ovDays"></span></div>
  <section class="ov-hero" aria-label="Resultado do mês">
    <div class="ov-hero-top">
      <div class="ov-hero-main"><p class="ov-k">Faturado em ${esc(periodLabel)}</p><p class="ov-hero-value" title="${money(revenue)}">${money(revenue,true)}</p><p class="ov-hero-sub">${money(revenue)} · vendas pela data de faturamento${c?.partial?' · até '+ovDate(ex.latest):''}</p><p class="ov-hero-sub ov-hero-scope">${esc(scope)}<span id="ovDaysHero"></span></p></div>
      <div class="ov-hero-grid">
        <div><p class="ov-k">Da meta</p><p class="ov-hv">${pct(attainment)}</p><p class="ov-hs">${meta?'meta '+money(meta,true):'meta não cadastrada'}</p></div>
        <div><p class="ov-k">Falta</p><p class="ov-hv">${missing==null?'—':missing>0?money(missing,true):'Meta batida'}</p><p class="ov-hs">${missing>0?'para bater a meta':meta?'faturado passou da meta':'sem meta no recorte'}</p></div>
        <div><p class="ov-k">Projeção</p><p class="ov-hv" id="ovProj">…</p><p class="ov-hs" id="ovProjSub">pelo ritmo de dias úteis</p></div>
        <div><p class="ov-k">Ritmo</p><p class="ov-hv" id="ovPace">…</p><p class="ov-hs" id="ovPaceSub">por dia útil</p></div>
      </div>
    </div>
    <div class="ov-hero-bar"><div id="ovHeroBar">${ovBar(attainment,null,'is-hero')}</div>
      <div class="ov-hero-legend"><span><i class="k-real"></i>Faturado</span><span id="ovLegendOpen" hidden><i class="k-open"></i>+ Em aberto (95%)</span><span><i class="k-proj"></i><b id="ovLegendProj" style="font-weight:inherit">Projeção</b></span><span><i class="k-goal"></i>Meta</span>
        <span class="ov-chips">${c?ovChip(c.lastYearGrowth,'vs '+c.lastYearLabel.toLowerCase()+' ('+money(c.lastYear,true)+')'):''}${c&&c.previous!=null?ovChip(c.previousGrowth,'vs '+c.previousLabel.toLowerCase()+(c.partial?' até dia '+c.limitDay:'')+' ('+money(c.previous,true)+')'):''}</span></div>
    </div>
  </section>
  <div class="ov-row">
    <section class="ov-card ov-clients"><p class="ov-k">Clientes · ${cl.principal===false?'por código de cliente':'pelos clientes principais'}</p>
      <div class="ov-tiles" id="ovClientTiles">
        <div><p class="ov-s">Positivações</p><p class="ov-v">${integer(cl.clients??k.clients)}</p><p class="ov-s">clientes com compra</p></div>
        <div><p class="ov-s">Mix</p><p class="ov-v">${cl.mix!=null?dec(cl.mix):dec(k.mix)}</p><p class="ov-s">produtos por cliente</p></div>
        <div><p class="ov-s">Ticket médio</p><p class="ov-v">${money(cl.ticket??k.ticket,true)}</p><p class="ov-s">por pedido</p></div>
        <div><p class="ov-s">Compra média</p><p class="ov-v">${cl.perClient!=null?money(cl.perClient,true):'—'}</p><p class="ov-s">por cliente</p></div>
        <div id="ovMarginTile" hidden><p class="ov-s">Margem bruta</p><p class="ov-v" id="ovMarginValue">—</p><p class="ov-s">lucro ÷ faturamento</p></div>
      </div>
    </section>
    <section class="ov-card ov-orders"><div class="ov-head"><p class="ov-k">Pedidos em aberto</p><p class="ov-s">${pipe.shareRevenue!=null?pct(pipe.shareRevenue)+' do faturado':''}</p></div>
      <p class="ov-v ov-v-lg">${money(openTotal,true)} <span>· ${integer(pipe.totalOpenCount||0)} pedidos</span></p>
      <div class="ov-split">${statusInfo.map(([s,,cls])=>{const v=Number(byStatus.get(s)?.value||0);return v>0?`<i class="${cls}" style="flex:${v}"></i>`:'';}).join('')||'<i class="empty" style="flex:1"></i>'}</div>
      <div class="ov-status">${statusInfo.map(([s,label,cls])=>{const x=byStatus.get(s)||{value:0,count:0};return `<div><p class="ov-s"><i class="dot ${cls}"></i>${label}</p><p class="ov-strong">${money(x.value,true)}</p><p class="ov-s">${integer(x.count)} ${s==='BLOQUEADO'?'aguardando solução':'pedidos'}</p></div>`;}).join('')}</div>
    </section>
  </div>
  <section class="ov-card ov-day" aria-label="Comercial do dia">
    <div class="ov-day-head"><p class="ov-k">Comercial do dia</p><p class="ov-day-date">${esc(dayLabel)}</p>
      <div class="ov-day-buttons ov-noprint"><button type="button" data-daily-mode="today" aria-pressed="${mode==='today'}">Hoje</button><button type="button" data-daily-mode="yesterday" aria-pressed="${mode==='yesterday'}">Ontem · ${esc(ovDate(prevDay).slice(0,5))}</button><input type="date" id="dailyDateChoice" aria-label="Escolher data" value="${esc(daily.date||'')}"></div></div>
    <div class="ov-day-grid">
      <div><p class="ov-s">Faturado no dia</p><p class="ov-v ov-v-md">${money(daily.soldValue)}</p><p class="ov-s">${integer(daily.soldOrders)} pedidos</p></div>
      <div><p class="ov-s">Pedidos recebidos</p><p class="ov-v ov-v-md">${daily.entriesAvailable?money(daily.entryValue):'—'}</p><p class="ov-s">${daily.entriesAvailable?integer(daily.entryCount)+' pedidos · faturados ou não':'disponível nos dois meses mais recentes'}</p></div>
      <div><p class="ov-s">Clientes no dia</p><p class="ov-v ov-v-md">${integer(daily.clients)}</p><p class="ov-s">com venda ou pedido em aberto</p></div>
    </div>
  </section>
  <section class="ov-card ov-rcas" id="ovRcas"><p class="ov-k">RCAs no ritmo da meta</p><p class="ov-s">${teamsPeriodReady()?'Somando os indicadores das equipes…':'Escolha um ano e um ou mais meses nos filtros para ver RCAs, equipes e supervisões.'}</p></section>
  <div class="ov-row">
    <section class="ov-card ov-chart"><div class="ov-head"><p class="ov-k">Ritmo de faturamento · ${esc(yy&&yy!=='Todos'?yy:'')} × ${esc(yy&&yy!=='Todos'?String(Number(yy)-1):'ano anterior')}</p><p class="ov-s ov-legend-txt"><b class="l-cur">━ ${esc(yy&&yy!=='Todos'?yy:'atual')}</b> · <b class="l-prev">┅ ${esc(yy&&yy!=='Todos'?String(Number(yy)-1):'anterior')}</b> · ${PROJ.open?'<b class="l-open">┄ + em aberto (95%)</b> · ':''}<b class="l-proj">┄ projeção</b></p></div><div class="ov-chart-wrap"><canvas id="overviewMonthly"></canvas></div></section>
    <section class="ov-card ov-attention"><p class="ov-k">Pontos de atenção</p>${insights.length?insights.slice(0,3).map(i=>`<div class="ov-att ${esc(i.level||'attention')}"><p class="ov-s ov-att-title">${esc(i.title)}</p><p class="ov-v ov-v-md">${i.kind==='money'?money(i.value,true):pct(i.value)}</p><p class="ov-s">${esc(i.text||'')}</p></div>`).join(''):'<div class="ov-att opportunity"><p class="ov-s ov-att-title">Recorte estável</p><p class="ov-s">Nenhum alerta forte identificado.</p></div>'}</section>
  </div>
  <section class="ov-card ov-deps"><div class="ov-head"><p class="ov-k">Departamentos · faturado × meta</p><p class="ov-s">ordenados por faturamento · clique para filtrar</p></div>
    <div class="ov-dep-grid">${withGoal.map(d=>{const a=d.revenue/d.meta*100;return `<div class="ov-dep ${selectedDeps.has(String(d.key))?'selected':''}" role="button" tabindex="0" data-ov-dep="${esc(d.key)}"><div class="ov-dep-top"><b>${esc(d.key||'Sem departamento')}</b><span><b>${money(d.revenue,true)}</b> · ${pct(a)}</span></div><div class="ov-dep-bar"><i class="tone-${ovTone(a)}" style="width:${Math.max(0,Math.min(100,a))}%"></i></div><p class="ov-s">meta ${money(d.meta,true)}</p></div>`;}).join('')||'<p class="ov-s">Nenhum departamento com meta neste recorte.</p>'}</div>
    ${noGoal.length?`<p class="ov-s ov-nogoal">Sem meta cadastrada: ${noGoal.map(d=>`<b>${esc(d.key||'Sem departamento')}</b> ${money(d.revenue,true)}`).join(' · ')}</p>`:''}
  </section>`;
  $$('[data-daily-mode]').forEach(b=>b.onclick=()=>{state.dailyMode=b.dataset.dailyMode;queryPage();});
  $('#dailyDateChoice').onchange=e=>{if(!e.target.value)return;state.dailyMode='custom';state.dailyDate=e.target.value;queryPage();};
  $$('[data-ov-dep]').forEach(el=>{const go=e=>toggleCrossFilter('department',el.dataset.ovDep,!!(e&&(e.ctrlKey||e.metaKey||e.shiftKey)));el.onclick=go;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}};});
  ovDrawChart(p,null);
  ovLoadTeams();
}

function ovDrawChart(p,calendar){
  const monthly=p.monthly||[],ex=p.extras||{},prev=new Map((ex.monthlyPrev||[]).map(x=>[x.month,x.revenue]));
  const year=state.filters.year&&state.filters.year!=='Todos'?state.filters.year:'Atual';
  const sets=[{label:String(year),data:monthly.map(x=>x.revenue),borderColor:'#14275c',backgroundColor:'rgba(20,39,92,.06)',fill:true,cubicInterpolationMode:'monotone',tension:.4,pointRadius:0,pointHoverRadius:5,borderWidth:3}];
  if(prev.size)sets.push({label:String(Number(year)-1||'Ano anterior'),data:monthly.map(x=>prev.get(x.month)??null),borderColor:'#8a94a8',backgroundColor:'transparent',borderDash:[6,5],fill:false,cubicInterpolationMode:'monotone',tension:.4,pointRadius:0,pointHoverRadius:4,borderWidth:2.5});
  // Projeção do mês em andamento: mesmo ritmo por dias úteis da faixa azul.
  if(calendar&&!calendar.multi&&calendar.factor&&calendar.factor>1){
    const m=Number(String(calendar.month||'').slice(5,7)),i=monthly.findIndex(x=>x.month===m);
    if(i>0&&calendar.projOpen){const withOpen=monthly[i].revenue+(Number(p.openAll)||0);sets.push({label:'Faturado + 95% em aberto',data:monthly.map((x,j)=>j===i?withOpen:j===i-1?x.revenue:null),borderColor:'#7f9bd0',backgroundColor:'#7f9bd0',borderDash:[6,4],fill:false,cubicInterpolationMode:'monotone',tension:.4,pointRadius:ctx=>ctx.dataIndex===i?5:0,borderWidth:3,spanGaps:false});}
    if(i>0){const projected=calendar.projOpen?projOpenPace(monthly[i].revenue,p.openAll,calendar):monthly[i].revenue*calendar.factor;sets.push({label:'Projeção',data:monthly.map((x,j)=>j===i?projected:j===i-1?x.revenue:null),borderColor:'#4a72d1',backgroundColor:'#4a72d1',borderDash:[2,6],fill:false,cubicInterpolationMode:'monotone',tension:.4,pointRadius:ctx=>ctx.dataIndex===i?5:0,borderWidth:3,spanGaps:false});}
  }
  if(OV.chart){try{OV.chart.$motionCleanup?.();OV.chart.destroy();}catch{}state.charts=state.charts.filter(x=>x!==OV.chart);}
  const canvas=$('#overviewMonthly');if(!canvas)return;
  OV.chart=chart(canvas,'line',{labels:monthly.map(x=>x.label),datasets:sets},{xf:{key:'month',values:monthly.map(x=>x.month)},plugins:{legend:{display:false},tooltip:{backgroundColor:'#fff',titleColor:'#14275c',bodyColor:'#4D556B',borderColor:'#D9DDEA',borderWidth:1,padding:10,displayColors:false,callbacks:{label:ctx=>ctx.dataset.label+': '+money(ctx.raw,true)}}},interaction:{mode:'index',intersect:false},scales:{x:{grid:{display:false},border:{display:false},ticks:{color:'#5b6785',font:{size:11}}},y:{beginAtZero:true,grid:{color:'#eef1f6'},border:{display:false},ticks:{color:'#5b6785',font:{size:11},maxTicksLimit:5,callback:v=>money(v,true)}}}});
}

// Agrupamentos da tabela: % da meta conta TODO o faturamento do grupo (não só de quem tem meta).
function ovGroupStats(rows,calendar){
  const goal=rows.reduce((s,r)=>s+(r.goals?.revenue>0?r.goals.revenue:0),0),actual=rows.reduce((s,r)=>s+(Number(r.revenue)||0),0);
  const factor=calendar?.factor,projected=calendar?.projOpen?projOpenPace(actual,rows.reduce((s,r)=>s+(Number(r.open)||0),0),calendar):factor==null?null:actual*factor;
  const ranked=teamsRanking(rows,'revenue'),tones={green:0,yellow:0,red:0,muted:0};ranked.forEach(r=>{tones[r.tone in tones?r.tone:'muted']++;});
  const openSum=calendar?.projOpen?rows.reduce((s,r)=>s+(Number(r.open)||0),0):null;
  return {count:rows.length,goal,actual,attainment:goal?actual/goal*100:null,projection:goal&&projected!=null?projected/goal*100:null,withOpen:goal&&openSum!=null?(actual+openSum)/goal*100:null,tones};
}
function ovTones(t){return `<span class="ov-tones" title="no ritmo · perto · abaixo · sem meta"><b class="g">${integer(t.green)}</b> · <b class="y">${integer(t.yellow)}</b> · <b class="r">${integer(t.red)}</b> · <b class="m">${integer(t.muted)}</b></span>`;}

// Indicadores das equipes da Visão Geral (RCAs no ritmo, projeção e ritmo). Reaproveita o que já veio
// e junta pedidos iguais, para a tela poder esperar por eles e aparecer inteira de uma vez.
const OV_EARLY={sig:'',promise:null,at:0};
function ovFilterSig(f){const o={};for(const k of Object.keys(f||{}).sort()){const v=f[k];if(v==null||v===''||(Array.isArray(v)&&!v.length)||(v==='Todos'&&k!=='year'&&k!=='month'))continue;o[k]=Array.isArray(v)?v.map(String).sort():String(v);}return JSON.stringify(o);}
// Logo ao abrir, já pede ao servidor os indicadores do mês atual, enquanto as bases ainda chegam.
function ovStartEarlyTeams(){
  try{
    if((state.commercialPage||state.page||'overview')!=='overview')return;
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
    const filters={...state.filters,year:String(Number(parts.year)),month:String(Number(parts.month)),months:[],teamGroup:'all'};
    OV_EARLY.sig=ovFilterSig(filters);OV_EARLY.at=Date.now();
    OV_EARLY.promise=api('/api/teamsView',{body:JSON.stringify({filters})});OV_EARLY.promise.catch(()=>{});
  }catch{OV_EARLY.promise=null;}
}
function ovCompanyPayload(){
  const key=companyKey()+'|'+PROJ.open;
  if(COMPANY.payload&&COMPANY.key===key&&Date.now()-COMPANY.loadedAt<180000)return Promise.resolve(COMPANY.payload);
  if(COMPANY.pending&&COMPANY.pendingKey===key)return COMPANY.pending;
  const filters=companyFilters(),fresh=()=>api('/api/teamsView',{body:JSON.stringify({filters})});
  const early=OV_EARLY.promise&&OV_EARLY.sig===ovFilterSig(filters)&&Date.now()-OV_EARLY.at<180000?OV_EARLY.promise:null;
  OV_EARLY.promise=null;
  const job=(early?early.catch(fresh):fresh()).then(raw=>projAdjustTeams(raw,filters)).then(payload=>{COMPANY.payload=payload;COMPANY.key=key;COMPANY.loadedAt=Date.now();return payload;});
  COMPANY.pending=job;COMPANY.pendingKey=key;
  job.then(()=>{},()=>{}).then(()=>{if(COMPANY.pending===job){COMPANY.pending=null;COMPANY.pendingKey='';}});
  return job;
}
async function ovLoadTeams(){
  if(!teamsPeriodReady()){ovApplyTeams(null);return;}
  const requestId=state.requestId;
  try{
    const payload=await ovCompanyPayload();
    if(state.page!=='overview'||state.requestId!==requestId||!$('#ovRcas'))return;
    ovApplyTeams(payload);
  }catch(error){
    if(!$('#ovRcas'))return;
    $('#ovRcas').innerHTML=`<p class="ov-k">RCAs no ritmo da meta</p><p class="ov-s">Indicadores das equipes indisponíveis: ${esc(error?.message||String(error))}</p>`;
    ['#ovProj','#ovPace'].forEach(s=>{const el=$(s);if(el)el.textContent='—';});
  }
}

function ovApplyTeams(payload){
  const p=OV.p||{},k=p.kpis||{},revenue=Number(k.revenue)||0,meta=Number(k.meta)||0,attainment=meta?revenue/meta*100:null;
  const cal=payload?.calendar||null,setText=(s,t)=>{const el=$(s);if(el)el.textContent=t;};
  // Projeção e ritmo: os mesmos dias úteis (com feriados) da Visão equipes.
  let projection=null;
  if(cal&&meta){projection=cal.closed?attainment:cal.projOpen?projOpenPace(revenue,p.openAll,cal)/meta*100:cal.factor!=null?revenue*cal.factor/meta*100:null;}
  setText('#ovProj',cal?.future?'—':pct(projection));setText('#ovProjSub',cal?.closed?(cal.multi?'meses encerrados':'mês encerrado'):cal?.future?'mês futuro':projLabel());
  if(cal&&!cal.closed&&!cal.future&&cal.elapsed>0&&cal.remaining>0&&attainment!=null){
    setText('#ovPace',pct(attainment/cal.elapsed).replace('%','%/dia'));
    setText('#ovPaceSub',attainment>=100?'meta já batida':'precisa de '+pct((100-attainment)/cal.remaining).replace('%','%/dia'));
  }else{setText('#ovPace','—');setText('#ovPaceSub',cal?.closed?'mês encerrado':'escolha um mês em andamento');}
  const openOn=!!(cal&&cal.projOpen&&meta),withOpen=openOn?(revenue+(Number(p.openAll)||0))/meta*100:null;
  const bar=$('#ovHeroBar');if(bar)bar.innerHTML=ovBar(attainment,projection,'is-hero',withOpen);
  {const lo=$('#ovLegendOpen');if(lo)lo.hidden=!openOn;const lp=$('#ovLegendProj');if(lp)lp.textContent=openOn?'Projeção pelo ritmo':'Projeção';}
  setText('#ovDays',cal&&!cal.future?tvDaysText(cal):'');
  {const d=cal&&!cal.future?tvDaysText(cal):'';setText('#ovDaysHero',d?' · '+d:'');}
  if(cal)ovDrawChart(p,cal);
  const canMargin=payload?.canMargin===true,showMargin=canMargin&&COMPANY.showMargin;
  const toggle=$('#ovMarginToggle');if(toggle){toggle.hidden=!canMargin;const box=$('#companyShowMargin');if(box)box.checked=COMPANY.showMargin;}
  const mt=$('#ovMarginTile');if(mt){mt.hidden=!showMargin;setText('#ovMarginValue',payload?.summary?.margin!=null?pct(payload.summary.margin):'—');}
  const host=$('#ovRcas');if(!host||!payload)return;
  const rows=(payload.rows||[]).filter(r=>r.active===true),total=ovGroupStats(rows,cal);
  const teams=['other','health'].map(key=>({label:teamsGroupLabel(key),rows:rows.filter(r=>(r.teamGroup||'other')===key),m:payload.teamSummary?.[key]})).filter(t=>t.rows.length);
  const sups=[...new Set(rows.map(r=>r.supervisor||'Sem supervisor'))].map(name=>({label:name,xf:name==='Sem supervisor'?null:['supervisor',name],rows:rows.filter(r=>(r.supervisor||'Sem supervisor')===name),m:(payload.supervisorSummary||[]).find(s=>s.name===name)}));
  const line=g=>{const s=ovGroupStats(g.rows,cal);return {s,html:`<tr${g.xf?xfAttr(g.xf[0],g.xf[1],g.label):''}><td><b>${esc(g.label)}</b><br><span class="ov-s">${g.sub!=null?esc(g.sub):integer(s.count)+' '+(s.count===1?'RCA':'RCAs')}</span></td><td class="bar">${ovBar(s.attainment,s.projection,'',s.withOpen)}</td><td>${pct(s.attainment)}</td><td><b>${pct(s.projection)}</b></td><td>${g.m?integer(g.m.clients):'—'}</td><td>${g.m?.mix!=null?dec(g.m.mix):'—'}</td><td>${g.m?.ticket!=null?money(g.m.ticket,true):'—'}</td>${showMargin?`<td>${g.m?.margin!=null?pct(g.m.margin):'—'}</td>`:''}<td>${g.sub!=null?`<span class="ov-s">${esc(ovToneLabel(s.projection))}</span>`:ovTones(s.tones)}</td></tr>`};};
  const supLines=sups.map(line).sort((a,b)=>(b.s.projection??-1)-(a.s.projection??-1));
  // Perfil supervisor: no lugar do detalhe por supervisão (que o gerente vê), o resumo de cada RCA da equipe dele.
  const byRca=state.user?.perfil==='SUPERVISOR';
  const rcaLines=byRca?rows.map(r=>line({label:r.name||'RCA '+r.code,sub:'RCA '+r.code,xf:['rca',r.code],rows:[r],m:r})).sort((a,b)=>(b.s.projection??-1)-(a.s.projection??-1)||(b.s.actual||0)-(a.s.actual||0)):[];
  const cols=showMargin?9:8,t=total.tones,n=Math.max(1,total.count);
  host.innerHTML=`<div class="ov-head"><p class="ov-k">RCAs no ritmo da meta · ${integer(total.count)} RCAs</p><p class="ov-s">projeção ≥ 100% da meta</p></div>
    <div class="ov-split ov-split-tones">${[['g',t.green],['y',t.yellow],['r',t.red],['m',t.muted]].filter(([,v])=>v).map(([c,v])=>`<i class="${c}" style="flex:${v}"></i>`).join('')}</div>
    <div class="ov-tone-legend"><span><b class="g">● ${integer(t.green)}</b> no ritmo (≥ 100%)</span><span><b class="y">● ${integer(t.yellow)}</b> perto (90–99,9%)</span><span><b class="r">● ${integer(t.red)}</b> abaixo de 90%</span><span><b class="m">● ${integer(t.muted)}</b> sem meta</span></div>
    <div class="ov-table-wrap"><table class="ov-table"><thead><tr><th data-sort-ready="1">${byRca?'Equipe / RCA':'Equipe / supervisão'}</th><th data-sort-ready="1" class="bar">Faturado e projeção × meta</th><th data-sort-ready="1">Faturado</th><th data-sort-ready="1">Projeção</th><th data-sort-ready="1">Positiv.</th><th data-sort-ready="1">Mix</th><th data-sort-ready="1">Compra/cliente</th>${showMargin?'<th data-sort-ready="1">Margem</th>':''}<th data-sort-ready="1">${byRca?'Situação':'RCAs'}</th></tr></thead>
    <tbody>${teams.length>1?`<tr class="ov-group"><td colspan="${cols}">Por equipe</td></tr>${teams.map(g=>line(g).html).join('')}`:''}${byRca?`<tr class="ov-group"><td colspan="${cols}">Por RCA</td></tr>${rcaLines.map(x=>x.html).join('')}${rcaLines.length>1?line({label:'Total da equipe',rows,m:payload.summary}).html.replace('<tr>','<tr class="ov-total">'):''}`:`<tr class="ov-group"><td colspan="${cols}">Por supervisão</td></tr>${supLines.map(x=>x.html).join('')}${supLines.length>1?line({label:'Total',rows,m:payload.summary}).html.replace('<tr>','<tr class="ov-total">'):''}`}</tbody></table></div>
    <p class="ov-s ov-note">RCAs: no ritmo · perto · abaixo · sem meta. % da meta conta todo o faturamento do grupo; positivações, mix e compra/cliente pelos clientes principais. No Total, cada cliente conta uma vez só, mesmo que tenha comprado de mais de uma supervisão; por isso a positivação do Total é menor que a soma das linhas. A tabela considera somente RCAs ativos (como a Visão equipes); os totais do topo incluem todas as vendas, por isso a soma da tabela pode ficar um pouco abaixo.</p>`;
}

let html2canvasPromise=null;
function loadHtml2canvas(){
  if(window.html2canvas)return Promise.resolve(window.html2canvas);
  html2canvasPromise||=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';s.integrity='sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H';s.crossOrigin='anonymous';s.onload=()=>resolve(window.html2canvas);s.onerror=()=>{html2canvasPromise=null;reject(new Error('Não foi possível carregar o gerador de imagem.'));};document.head.append(s);});
  return html2canvasPromise;
}
// Corta o fundo vazio que sobra embaixo (as partes escondidas da foto encurtam a página).
function ovTrimCanvas(canvas){
  try{
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height,bg=ctx.getImageData(1,h-2,1,1).data;
    let last=h-1;
    for(;last>0;last--){const row=ctx.getImageData(0,last,w,1).data;let blank=true;for(let i=0;i<row.length;i+=16){if(Math.abs(row[i]-bg[0])>6||Math.abs(row[i+1]-bg[1])>6||Math.abs(row[i+2]-bg[2])>6){blank=false;break;}}if(!blank)break;}
    const keep=Math.min(h,last+48);if(keep>=h-4)return canvas;
    const out=document.createElement('canvas');out.width=w;out.height=keep;out.getContext('2d').drawImage(canvas,0,0);return out;
  }catch{return canvas;}
}
// Imagem da página inteira (cabeçalho até Departamentos), sem botões nem campos de filtro.
async function ovExport(mode){
  const target=$('#appView'),buttons=[$('#ovCopy'),$('#ovDownload')];if(!target)return;
  buttons.forEach(b=>b&&(b.disabled=true));
  const btn=buttons[mode==='copy'?0:1];if(btn){btn.classList.add('busy');btn.title='Gerando…';}
  const say=t=>{let el=$('#ovExportStatus');if(!el){el=document.createElement('p');el.id='ovExportStatus';el.className='ov-export-status ov-noprint';el.setAttribute('role','status');$('#content')?.prepend(el);}el.textContent=t;};
  try{
    const render=await loadHtml2canvas();
    document.body.classList.add('ov-exporting');window.scrollTo(0,0);
    // Recorte: da faixa azul até o fim do último bloco, nas bordas dos blocos.
    const content=$('#content'),hero=content?.querySelector('.ov-hero,.tv-hero');if(!hero)throw new Error('Página ainda carregando.');
    const end=content.querySelector('[data-capture-end]')?.previousElementSibling||[...content.children].filter(el=>!el.matches('details,.ov-export-status')).pop();
    const box=content.getBoundingClientRect(),top=hero.getBoundingClientRect(),bottom=end.getBoundingClientRect();
    const canvas=await render(content,{scale:2,backgroundColor:'#f3f5f9',useCORS:true,logging:false,ignoreElements:el=>el.nodeType===1&&el.matches('details,.tv-sup-menu')});
    const k=canvas.width/box.width,cut=document.createElement('canvas');
    cut.width=Math.round(top.width*k);cut.height=Math.round((bottom.bottom-top.top)*k);
    cut.getContext('2d').drawImage(canvas,Math.round((top.left-box.left)*k),Math.round((top.top-box.top)*k),cut.width,cut.height,0,0,cut.width,cut.height);
    const blob=await new Promise((resolve,reject)=>cut.toBlob(b=>b?resolve(b):reject(new Error('O navegador não gerou a imagem.')),'image/png'));
    const name=state.page==='teams'?tvImageName():state.page==='metas'?'rebanho-metas-'+String(MT.p?.goals?.monthKey||'')+'.png':state.page==='cidades'?'rebanho-cidades-'+String(CD.p?.city?.period?.end||'').slice(0,10)+'.png':state.page==='produtos'?'rebanho-mix-produtos-'+String(MP.p?.extras?.month||'')+'.png':state.page==='carteira'?'rebanho-carteira-'+String(CT.p?.extras?.reference||'').slice(0,10)+'.png':'rebanho-visao-geral-'+(ovMonthReady()?state.filters.year+'-'+String(state.filters.month).padStart(2,'0'):'periodo')+'.png';
    if(mode==='copy'){
      try{if(!navigator.clipboard||typeof ClipboardItem==='undefined')throw new Error('sem suporte');await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);say('Imagem copiada. É só colar (Ctrl+V) na conversa do WhatsApp.');return;}
      catch{say('Este navegador não deixou copiar; a imagem foi baixada.');}
    }
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    if(mode!=='copy')say('Imagem baixada: '+name);
  }catch(error){say('Não foi possível gerar a imagem. '+(error?.message||String(error)));}
  finally{document.body.classList.remove('ov-exporting');buttons.forEach(b=>b&&(b.disabled=false));if(btn){btn.classList.remove('busy');btn.title=mode==='copy'?'Copiar imagem':'Baixar imagem';}}
}

// ===== Indicadores adicionais por tela (payload.extras, calculado no processamento das bases) =====
function exGrowthChip(value,suffix=''){
  if(value==null||!Number.isFinite(Number(value)))return '<span class="ex-chip">sem base</span>';
  const v=Number(value),tone=v>0.05?'up':v<-0.05?'down':'flat';
  return `<span class="ex-chip ${tone}">${v>0?'▲':v<0?'▼':'■'} ${Math.abs(v).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})}%${suffix}</span>`;
}
function exSection(id,title,sub,body,extraClass=''){return `<section class="panel ex-panel ${extraClass}" id="${id}"><div class="ex-head"><h3>${esc(title)}</h3>${sub?`<p>${esc(sub)}</p>`:''}</div>${body}</section>`;}
function exTable(cols,rows,empty='Nada para mostrar neste recorte.'){
  if(!rows.length)return `<p class="ex-empty">${esc(empty)}</p>`;
  return `<div class="ex-table-wrap"><table class="ex-table"><thead><tr>${cols.map(c=>`<th data-sort-ready="1" class="${c.num?'num':''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${cols.map((c,i)=>`<td class="${c.num?'num':''}">${r[i]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function exShareBar(value,tone=''){const w=Math.max(0,Math.min(100,Number(value)||0));return `<span class="ex-share ${tone}"><i style="width:${w}%"></i></span>`;}
function exCards(items){return `<div class="ex-cards">${items.map(([label,value,note,tone])=>`<div class="ex-card ${tone||''}"><span>${esc(label)}</span><strong>${value}</strong><small>${note}</small></div>`).join('')}</div>`;}
function exInsert(html,anchor,where='afterend'){
  const root=$('#content');if(!root)return;
  const target=anchor?root.querySelector(anchor):null;
  if(target)target.insertAdjacentHTML(where,html);else root.insertAdjacentHTML('beforeend',html);
}
function exDate(iso){return iso?String(iso).slice(0,10).split('-').reverse().join('/'):'—';}

function renderPageExtras(page,payload){
  const ex=payload?.extras;if(!ex||ex.error){if(ex?.error)console.warn('Indicadores adicionais indisponíveis:',ex.error);return;}
  try{
    if(page==='overview'){/* Visão Geral: comparativos ficam na faixa azul */}
    else if(page==='pedidos'){/* Pedidos: blocos fazem parte da página */}
    else if(page==='carteira'){/* Carteira: blocos fazem parte da página */}
    else if(page==='produtos'){/* Mix e Produtos: blocos fazem parte da página */}
    else if(page==='cidades'){/* Cidades: blocos fazem parte da página */}
    else if(page==='metas'){/* Gestão de Metas: blocos fazem parte da página */}
    else if(page==='history')exHistoryUi(ex);
  }catch(error){console.warn('Falha ao desenhar indicadores adicionais',error);}
}

function exHistoryUi(ex){
  const y=ex.ytd;if(!y)return;
  const html=`<section class="ex-compare" id="historyYtd"><div class="ex-compare-title"><strong>Acumulado do ano</strong><small>Janeiro até ${exDate(y.until)} × mesmo período de ${y.year-1} · sem filtros</small></div>${exCards([[String(y.year)+' até agora',money(y.current,true),'vendas faturadas'],['Mesmo período de '+(y.year-1),money(y.previous,true),exGrowthChip(y.growth,' no acumulado')]])}</section>`;
  const root=$('#content');if(root)root.insertAdjacentHTML('afterbegin',html);
}

// ===== Carteira (visual das páginas novas) =====
// Clientes caindo: queda do mês anterior contra a média dos 3 meses antes dele. Mude aqui o percentual.
const CARTEIRA_QUEDA_PERCENTUAL=50;
const CT_PAGE=20;
const CT_TABS=[
  ['pending','Pendentes do mês','compraram nos últimos 3 meses e ainda não compraram neste mês'],
  ['risk','Em risco','de 60 a 89 dias sem comprar'],
  ['falling','Caindo',''],
  ['late','Atrasados no ciclo','sem comprar há mais que o dobro do intervalo normal deles · ainda ativos · pelo menos 3 compras em 12 meses'],
  ['recoverable','Inativos recuperáveis','inativos de curto prazo: de 90 a 179 dias sem comprar'],
  ['orphan','Sem dono','o RCA da carteira está fora da equipe (ATIVO = N na aba RCA) ou o cliente não tem RCA · ativos e inativos curto · para redistribuir'],
  ['single','Só um departamento','ativos que compraram de um único departamento nos últimos 6 meses']
];
const CT_COLS=[['name','RCA',''],['supervisor','Supervisor',''],['active','Ativos','num'],['positive','Positivados','num'],['coverage','Cobertura','num'],['newC','Novos','num'],['risk','Em risco','num'],['short','Inativos curto','num'],['long','Perdidos','num'],['valueAtRisk','Valor em risco','num']];
const CT={p:null,tab:'pending',limit:CT_PAGE,sort:'active',dir:-1};
function ctDelta(now,prev,{suffix='',good=1,points=false}={}){
  if(prev==null||now==null||!Number.isFinite(Number(prev)))return '<span class="ov-s">sem base de comparação</span>';
  const d=Number(now)-Number(prev);
  const text=points?Math.abs(d).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+' p.p.':integer(Math.abs(d));
  const tone=d===0?'flat':(d>0)===(good>0)?'up':'down';
  return `<span class="ct-delta ${tone}">${d>0?'▲':d<0?'▼':'■'} ${text}</span>${suffix?` <span class="ov-s">${esc(suffix)}</span>`:''}`;
}
function ctMonthLabel(key){const [y,m]=String(key||'').split('-');return m?MONTH_NAMES[Number(m)-1].slice(0,3)+'/'+String(y).slice(2):'';}
function renderCarteira(p){
  CT.p=p;ovEnsureTopTools();
  const label=$('#activeMenuLabel');if(label)label.textContent='Carteira';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const ex=p.extras||{};
  const cut=$('#ovCutoff');if(cut)cut.innerHTML='Referência: <b>'+esc(ovDate(ex.reference))+'</b>';
  $('#content').className='ct-report';
  if(!ex.totals){$('#content').innerHTML=`<section class="ov-card"><p class="ov-s">${esc(ex.error?'Não foi possível montar a carteira: '+ex.error:'Carteira sem dados de vendas.')}</p></section>`;return;}
  const t=ex.totals,prevLabel=ovDate(ex.previousClose),monthName=MONTH_NAMES[Number(String(ex.currentMonth).slice(5,7))-1]||'mês atual';
  const prevMonthName=MONTH_NAMES[new Date(ex.previousMonth).getUTCMonth()]||'mês anterior';
  const options=ex.supervisorOptions||[],selected=normalizeMulti(state.filters.supervisor);
  const checked=name=>selected.length?selected.includes(name):!tvDefaultOut(name);
  const sup=options.length?`<details class="tv-sup" id="tvSupervisors"><summary>Supervisão: ${esc(tvSupervisorSummary(options))} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões</legend>${options.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${checked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)} ativos</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details>`:'';
  const scope=['Supervisão: '+tvSupervisorSummary(options)];
  for(const [key,name] of [['rca','RCA'],['department','Departamento'],['supplier','Fornecedor'],['uf','UF'],['region','Região'],['city','Cidade']]){const v=normalizeMulti(state.filters[key]);if(v.length)scope.push(name+': '+v.join(', '));}
  const conc=ex.concentration;
  $('#content').innerHTML=`<div class="tv-toolbar">${sup}<span class="ov-s ct-scope">${esc(scope.slice(1).join(' · '))}</span></div>
  <section class="ov-hero ct-hero" aria-label="Carteira">
    <div class="ct-hero-grid">
      <div><p class="ov-k">Carteira ativa</p><p class="ct-hv-lg">${integer(t.active)}</p><p class="ov-hs">${ctDelta(t.active,t.activePrev,{suffix:'vs '+prevLabel})}</p></div>
      <div><p class="ov-k">Positivados em ${esc(monthName)}</p><p class="ov-hv">${integer(t.positive)}</p><p class="ov-hs">${integer(t.positivePrev)} em ${esc(prevMonthName)} inteiro</p></div>
      <div><p class="ov-k">Cobertura</p><p class="ov-hv">${pct(t.coverage)}</p><p class="ov-hs">${ctDelta(t.coverage,t.coveragePrev,{points:true,suffix:'vs '+prevMonthName+' fechado'})}</p></div>
      <div><p class="ov-k">Inativos</p><p class="ov-hv">${integer(t.inactive)}</p><p class="ov-hs">${integer(t.short)} curto · ${integer(t.long)} perdidos · ${ctDelta(t.inactive,t.inactivePrev,{good:-1,suffix:'vs '+prevLabel})}</p></div>
    </div>
    <p class="ov-hs ct-hero-note">Ativo = comprou nos últimos 89 dias (não é o “ativo” do cadastro). Cobertura = positivados no mês ÷ carteira ativa. Referência ${esc(ovDate(ex.reference))}, comparada com o fechamento de ${esc(prevLabel)}.</p>
  </section>
  <section class="ov-card ct-move"><div class="ov-head"><p class="ov-k">Movimento de ${esc(monthName)}</p><p class="ov-s">de ${esc(prevLabel)} até ${esc(ovDate(ex.reference))}</p></div>
    <div class="ct-eq">
      <div><span class="ov-s">Ativos em ${esc(prevLabel)}</span><b>${integer(t.activePrev)}</b></div><i>+</i>
      <div class="g"><span class="ov-s">Novos</span><b>${integer(t.newC)}</b><small>primeira compra da base</small></div><i>+</i>
      <div class="g"><span class="ov-s">Recuperados</span><b>${integer(t.recovered)}</b><small>estavam inativos e voltaram</small></div><i>−</i>
      <div class="r"><span class="ov-s">Inativaram</span><b>${integer(t.lost)}</b><small>passaram de 89 dias</small></div><i>=</i>
      <div class="ct-eq-total"><span class="ov-s">Ativos hoje</span><b>${integer(t.active)}</b></div>
    </div>
    <p class="ov-s">Taxa de perda: <b class="r">${pct(t.lossRate)}</b> dos ativos de ${esc(prevLabel)} viraram inativos · Taxa de recuperação: <b class="g">${pct(t.recoveryRate)}</b> dos inativos voltaram a comprar · A base de clientes começa em ago/2024: “novo” é quem não tem nenhuma compra antes disso.</p>
  </section>
  <section class="ov-card ct-evo"><div class="ov-head"><p class="ov-k">Evolução da carteira</p><p class="ov-s">situação no fim de cada mês · passe o mouse para ver os números</p></div>
    <div class="ct-chart"><canvas id="ctEvolution" role="img" aria-label="Ativos, inativos curto, perdidos e cobertura nos últimos 12 meses"></canvas></div>
    ${ex.evolution?.at(-1)?.partial?`<p class="ov-s">${esc(ctMonthLabel(ex.evolution.at(-1).month))} até ${esc(ovDate(ex.reference))}.</p>`:''}
  </section>
  <section class="ov-card ct-rcas"><div class="ov-head"><p class="ov-k">Carteira por RCA</p><p class="ov-s">dono do cliente = RCA da aba CLIENTES (sem RCA lá, vale o da última compra) · clique no título da coluna para ordenar</p></div>
    <div class="ov-table-wrap"><table class="ov-table ct-table" id="ctRcaTable"></table></div>
    <p class="ov-s">Valor em risco = média mensal de compra (12 meses) dos clientes em risco e dos inativos de curto prazo.</p>
  </section>
  <section class="ov-card ct-lists" id="ctLists"></section>
  <section class="ov-card ct-foot"><div class="ct-foot-row">
    <div><span class="ov-s">Concentração (12 meses)</span><b>${conc?integer(conc.to80)+' clientes':'—'}</b><small>${conc?'fazem 80% do faturamento, de '+integer(conc.clients)+' que compraram':''}</small></div>
    <div><span class="ov-s">10 maiores clientes</span><b>${conc?pct(conc.top10):'—'}</b><small>do faturamento de 12 meses</small></div>
    <div><span class="ov-s">Compra média por cliente</span><b>${t.avgPurchase==null?'—':money(t.avgPurchase,true)}</b><small>faturado em ${esc(monthName)} ÷ positivados</small></div>
    <div><span class="ov-s">Mix por cliente</span><b>${t.mix==null?'—':dec(t.mix)}</b><small>produtos diferentes por positivado no mês</small></div>
  </div></section>
  <span data-capture-end></span>`;
  bindTeamsSupervisors();
  ctDrawTable();ctDrawLists();ctDrawEvolution(ex.evolution||[]);
}
function ctCell(key,v){
  if(key==='coverage')return v==null?'—':pct(v);
  if(key==='valueAtRisk')return money(v,true);
  return integer(v);
}
function ctDrawTable(){
  const ex=CT.p?.extras,host=$('#ctRcaTable');if(!ex||!host)return;
  const t=ex.totals,rows=(ex.byRca||[]).slice().sort((a,b)=>{
    if(a.key==='__sem_dono'&&b.key!=='__sem_dono')return 1;if(b.key==='__sem_dono'&&a.key!=='__sem_dono')return -1;
    const x=a[CT.sort],y=b[CT.sort];
    if(CT.sort==='name'||CT.sort==='supervisor')return String(x).localeCompare(String(y),'pt-BR')*CT.dir;
    return ((Number(x)||0)-(Number(y)||0))*CT.dir;
  });
  const head=`<thead><tr>${CT_COLS.map(([k,l,c])=>`<th class="${c}" data-sort-ready="1"><button type="button" class="ct-sort ${CT.sort===k?'on':''}" data-ct-sort="${k}" aria-label="Ordenar por ${esc(l)}">${esc(l)}${CT.sort===k?(CT.dir<0?' ▼':' ▲'):''}</button></th>`).join('')}</tr></thead>`;
  const body=rows.map(r=>`<tr class="${r.key==='__sem_dono'?'ct-orphan':''}"><td${r.rca!=null?xfAttr('rca',r.rca,r.name):''}><b>${esc(r.name)}</b></td><td class="ov-s"${r.key!=='__sem_dono'?xfAttr('supervisor',r.supervisor):''}>${esc(r.supervisor)}</td>${CT_COLS.slice(2).map(([k,,c])=>`<td class="${c}">${ctCell(k,r[k])}</td>`).join('')}</tr>`).join('')||`<tr><td colspan="${CT_COLS.length}">Nenhum cliente neste recorte.</td></tr>`;
  const foot=`<tfoot><tr><td><b>Total</b></td><td></td>${CT_COLS.slice(2).map(([k,,c])=>`<td class="${c}"><b>${ctCell(k,{active:t.active,positive:t.positive,coverage:t.coverage,newC:t.newC,risk:t.risk,short:t.short,long:t.long,valueAtRisk:t.valueAtRisk}[k])}</b></td>`).join('')}</tr></tfoot>`;
  host.innerHTML=head+'<tbody>'+body+'</tbody>'+foot;
  $$('[data-ct-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.ctSort;if(CT.sort===k)CT.dir*=-1;else{CT.sort=k;CT.dir=(k==='name'||k==='supervisor')?1:-1;}ctDrawTable();});
}
function ctDrawLists(){
  const ex=CT.p?.extras,host=$('#ctLists');if(!ex||!host)return;
  const lists=ex.lists||{},tab=CT_TABS.find(x=>x[0]===CT.tab)||CT_TABS[0],list=lists[tab[0]]||[],shown=list.slice(0,CT.limit);
  const sub=tab[0]==='falling'?'o mês anterior ficou mais de '+integer(ex.fallPct)+'% abaixo da média dos 3 meses antes dele':tab[2];
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Listas de ação</p><p class="ov-s">ordenadas pela média mensal de compra (12 meses), da maior para a menor</p></div>
  <nav class="ct-tabs" aria-label="Lista de ação">${CT_TABS.map(([k,l])=>`<button type="button" data-ct-tab="${k}" aria-pressed="${k===tab[0]}">${esc(l)} <b>${integer((lists[k]||[]).length)}</b></button>`).join('')}</nav>
  <p class="ov-s">${esc(sub)}</p>
  ${list.length?`<div class="ov-table-wrap"><table class="ov-table ct-list"><thead><tr><th data-sort-ready="1">Cliente</th><th data-sort-ready="1">RCA</th><th data-sort-ready="1">Supervisor</th><th data-sort-ready="1">Cidade</th><th data-sort-ready="1">Última compra</th><th data-sort-ready="1" class="num">Dias sem comprar</th><th data-sort-ready="1" class="num">Valor da última compra</th><th data-sort-ready="1" class="num">Média mensal (12 meses)</th></tr></thead><tbody>${shown.map(c=>`<tr><td><b>${esc(c.name)}</b><small class="ov-s ct-code">Cód. ${esc(c.id)}${c.note?' · '+esc(c.note):''}</small></td><td${c.orphan?'':xfAttr('rca',c.rca??c.rcaName,c.rcaName)}>${esc(c.rcaName)}${c.orphan?' <span class="ct-tag">fora da equipe</span>':''}</td><td${c.supervisor&&c.supervisor!=='—'?xfAttr('supervisor',c.supervisor):''}>${esc(c.supervisor)}</td><td${c.city?xfAttr('city',c.city):''}>${esc(c.city||'—')}</td><td>${ovDate(c.last)}</td><td class="num">${pdDaysChip(c.days)}</td><td class="num">${money(c.lastValue,true)}</td><td class="num"><b>${money(c.avg12,true)}</b></td></tr>`).join('')}</tbody></table></div>${pdMore('ctMore',shown.length,list.length,CT_PAGE,'clientes')}`:'<p class="ov-s">Nenhum cliente nesta lista.</p>'}
  <p class="ov-s">Telefone: a base de clientes não traz essa informação.</p>`;
  $$('[data-ct-tab]').forEach(b=>b.onclick=()=>{CT.tab=b.dataset.ctTab;CT.limit=CT_PAGE;ctDrawLists();});
  const more=$('#ctMore');if(more)more.onclick=()=>{CT.limit+=CT_PAGE;ctDrawLists();};
}
function ctDrawEvolution(rows){
  const canvas=$('#ctEvolution');if(!canvas||!rows.length)return;
  const labels=rows.map(r=>ctMonthLabel(r.month)+(r.partial?'*':''));
  const lastLabels={id:'ctLastLabels',afterDatasetsDraw(c){
    const ctx=c.ctx;ctx.save();ctx.font='700 11px Inter,system-ui,sans-serif';ctx.textBaseline='middle';ctx.textAlign='left';
    c.data.datasets.forEach((ds,i)=>{const meta=c.getDatasetMeta(i);if(meta.hidden)return;const pt=meta.data[meta.data.length-1];const v=ds.data[ds.data.length-1];if(!pt||v==null)return;
      ctx.fillStyle=ds.borderColor;ctx.fillText(ds.yAxisID==='y1'?pct(v):integer(v),pt.x+6,pt.y);});ctx.restore();}};
  const line=(label,data,color,extra={})=>({label,data,borderColor:color,backgroundColor:color,pointRadius:0,pointHoverRadius:4,borderWidth:2.4,tension:.25,...extra});
  chart(canvas,'line',{labels,datasets:[
    line('Ativos',rows.map(r=>r.active),'#14275c'),
    line('Inativos curto',rows.map(r=>r.short),'#c2453f'),
    line('Perdidos',rows.map(r=>r.long),'#d89b35'),
    line('Cobertura',rows.map(r=>r.coverage==null?null:Math.round(r.coverage*10)/10),'#2d8b62',{borderDash:[5,4],yAxisID:'y1'})
  ]},{
    xf:{key:'month',values:rows.map(r=>r.month)},
    layout:{padding:{right:52}},interaction:{mode:'index',intersect:false},
    plugins:{legend:{display:true,position:'top',align:'start',labels:{boxWidth:8,usePointStyle:true,font:{size:11}}},
      tooltip:{backgroundColor:'#fff',titleColor:'#1E2655',bodyColor:'#4D556B',borderColor:'#D9DDEA',borderWidth:1,padding:10,displayColors:true,callbacks:{label:ctx=>`${ctx.dataset.label}: ${ctx.dataset.yAxisID==='y1'?pct(ctx.raw):integer(ctx.raw)}`}}},
    scales:{x:{grid:{display:false},border:{display:false},ticks:{color:'#7A8294',font:{size:10}}},
      y:{beginAtZero:true,grid:{color:'#EEF0F5'},border:{display:false},ticks:{color:'#7A8294',font:{size:10},callback:v=>integer(v)}},
      y1:{position:'right',min:0,max:100,display:false}}
  },[lastLabels]);
}

// ===== Mix e Produtos (visual das páginas novas) =====
// Cresceram/caíram: só produtos que venderam pelo menos este valor no mês anterior. Mude aqui.
const MIX_MINIMO_MES_ANTERIOR=10000;
// Departamentos que começam desmarcados no filtro desta página. Marcando, eles entram normalmente.
const MP_DEPARTAMENTOS_FORA_POR_PADRAO=['Máquinas e Equipamentos'];
const MP={p:null,tab:'departments',sort:'revenue',dir:-1,query:'',all:false,matrix:'',pair:0};
function mpDepOut(name){const n=normalize(name);return MP_DEPARTAMENTOS_FORA_POR_PADRAO.some(x=>n.includes(normalize(x)));}
function mpFilters(){
  const f={};
  if(!normalizeMulti(state.filters.supervisor).length)f.excludeSupervisors=TV_SUPERVISOES_FORA_POR_PADRAO;
  if(!normalizeMulti(state.filters.department).length)f.excludeDepartments=MP_DEPARTAMENTOS_FORA_POR_PADRAO;
  f.excludeRcaNames=TV_FORA_DA_PAGINA;f.minPrev=MIX_MINIMO_MES_ANTERIOR;
  return f;
}
function mpVar(v){if(v==null||!Number.isFinite(Number(v)))return '<span class="ov-s">—</span>';const n=Number(v);return `<span class="mp-var ${n>0.05?'up':n<-0.05?'down':''}">${n>0?'▲':n<0?'▼':'■'} ${Math.abs(n).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})}%</span>`;}
function mpPct(v){return v==null?'—':pct(v);}
function mpMonth(key){const [y,m]=String(key||'').split('-');return m?MONTH_NAMES[Number(m)-1]+'/'+String(y).slice(2):'';}
function renderProdutos(p){
  MP.p=p;ovEnsureTopTools();
  const label=$('#activeMenuLabel');if(label)label.textContent='Mix e Produtos';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const ex=p.extras||{};
  const cut=$('#ovCutoff');if(cut)cut.innerHTML='Atualização: <b>'+esc(ex.updatedAt?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(ex.updatedAt)):ovDate(ex.latest))+'</b>';
  $('#content').className='mp-report';
  if(!ex.kpis){$('#content').innerHTML=`<section class="ov-card"><p class="ov-s">${esc(ex.error?'Não foi possível montar Mix e Produtos: '+ex.error:'Sem vendas neste recorte.')}</p></section>`;return;}
  const k=ex.kpis,canMargin=ex.canMargin;
  const sOpts=ex.supervisorOptions||[],sSel=normalizeMulti(state.filters.supervisor),sChecked=n=>sSel.length?sSel.includes(n):!tvDefaultOut(n);
  const dOpts=ex.depOptions||[],dSel=normalizeMulti(state.filters.department),dChecked=n=>dSel.length?dSel.includes(n):!mpDepOut(n);
  const dSummary=dSel.length?(dSel.length===1?dSel[0]:integer(dSel.length)+' de '+integer(dOpts.length)):(dOpts.some(mpDepOut)?'todos, sem '+dOpts.filter(mpDepOut).join(', '):'todos');
  const sup=`<details class="tv-sup" id="tvSupervisors"><summary>Supervisão: ${esc(tvSupervisorSummary(sOpts))} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões</legend>${sOpts.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${sChecked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)} RCAs</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details>`;
  const dep=`<details class="tv-sup" id="mpDepartments"><summary>Departamentos: ${esc(dSummary)} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Departamentos</legend>${dOpts.map(o=>`<label><input type="checkbox" data-mp-department="${esc(o)}" ${dChecked(o)?'checked':''}><span>${esc(o)}</span></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="mpDepAll">Marcar todos</button><button type="button" id="mpDepClear">Limpar</button><span id="mpDepNote" aria-live="polite"></span><button type="button" class="primary" id="mpDepApply">Aplicar</button></div></div></details>`;
  const period=mpMonth(ex.month)+(ex.running?' até dia '+ex.cutDay:'');
  const cmp=ex.running?'até o mesmo dia':'mês inteiro';
  $('#content').innerHTML=`<div class="tv-toolbar mp-toolbar">${sup}${dep}<span class="ov-s mp-period">${esc(period)}${ex.fallback?' · “Todos os meses” não se aplica aqui: mostrando o mês mais recente':filterSeveralMonths()?' · com vários meses marcados, esta tela mostra o último deles':''}</span>${canMargin?`<button type="button" class="btn mp-top-xlsx" id="mpTopXlsx" ${ex.serverPending||ex.serverError?'disabled':''} title="Margem por departamento, do maior para o menor">${ex.serverPending?'Carregando margem…':'Baixar Excel de margem'}</button>`:''}</div>
  ${ex.serverPending?'<p class="ov-s mt-loading">Carregando margem, desconto, quantidade e fornecedor do Apps Script… aparecem aqui assim que chegarem.</p>':''}${ex.serverError?`<p class="mp-warn">Margem, desconto, quantidade e fornecedor não carregaram agora (${esc(ex.serverError)}). Os demais números estão corretos; ${canRefreshBases()?'tente “Atualizar bases” ou ':''}recarregue a página.</p>`:''}
  <section class="ov-hero mp-hero" aria-label="Mix e Produtos">
    <div class="mp-hero-grid">
      <div><p class="ov-k">Faturamento · ${esc(period)}</p><p class="mp-hv-lg">${money(k.revenue,true)}</p><p class="ov-hs">${money(k.revenue)}</p></div>
      ${canMargin?`<div><p class="ov-k">Margem</p><p class="ov-hv">${mpPct(k.margin)}</p><p class="ov-hs">lucro ÷ faturamento</p></div>`:''}
      <div><p class="ov-k">Produtos vendidos</p><p class="ov-hv">${integer(k.products)}</p><p class="ov-hs">para ${integer(k.clients)} clientes</p></div>
      <div><p class="ov-k">Mix por cliente</p><p class="ov-hv">${k.mix==null?'—':dec(k.mix)}</p><p class="ov-hs">produtos diferentes por cliente</p></div>
      <div><p class="ov-k">Concentração</p><p class="ov-hv">${integer(k.to80)}</p><p class="ov-hs">produtos fazem 80% do faturamento (classe A)</p></div>
    </div>
    <p class="ov-hs mp-hero-note">Clientes contados pelo cliente principal. Comparações: ${esc(mpMonth(ex.previousMonth))} e ${esc(mpMonth(ex.lastYearMonth))}, ${esc(cmp)}.</p>
  </section>
  ${canMargin?'<section class="ov-card mp-mdep" id="mpMarginDept"></section>':''}
  <section class="ov-card mp-groups"><div class="ov-head"><nav class="ct-tabs" aria-label="Agrupar por"><button type="button" data-mp-tab="departments" aria-pressed="${MP.tab==='departments'}">Departamentos</button><button type="button" data-mp-tab="suppliers" aria-pressed="${MP.tab==='suppliers'}">Fornecedores</button></nav><p class="ov-s">variação ${esc(cmp)} · desconto médio = desconto ÷ (faturamento + desconto)</p></div><div class="ov-table-wrap" id="mpGroups"></div></section>
  <section class="ov-card mp-rank"><div class="ov-head"><p class="ov-k">Ranking de produtos</p><input id="mpSearch" class="mp-search" type="search" placeholder="Buscar produto" autocomplete="off" aria-label="Buscar produto"></div><div class="ov-table-wrap" id="mpRanking"></div><div id="mpRankMore"></div></section>
  <section class="mp-moves" id="mpMoves"></section>
  ${canMargin?'<section class="ov-card mp-matrix" id="mpMatrix"></section>':''}
  <section class="ov-card mp-rcas"><div class="ov-head"><p class="ov-k">Por RCA</p><p class="ov-s">sem Cecé e sem RCAs fora da equipe · penetração = % dos clientes ativos do RCA (comprou nos últimos 89 dias) que compraram o departamento no mês</p></div><div class="ov-table-wrap" id="mpRcas"></div></section>
  <section class="ov-card mp-cross" id="mpCross"></section>
  <span data-capture-end></span>`;
  bindTeamsSupervisors();mpBindDepartments();
  $$('[data-mp-tab]').forEach(b=>b.onclick=()=>{MP.tab=b.dataset.mpTab;$$('[data-mp-tab]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));mpDrawGroups();});
  $('#mpSearch').value=MP.query;$('#mpSearch').oninput=e=>{MP.query=e.target.value;mpDrawRanking();};
  const topX=$('#mpTopXlsx');if(topX)topX.onclick=()=>{if(mpMarginXlsx()){topX.textContent='Excel baixado ✓';setTimeout(()=>{if(topX.isConnected)topX.textContent='Baixar Excel de margem';},2500);}};
  mpDrawGroups();mpDrawRanking();mpDrawMarginDept();mpDrawMoves();mpDrawMatrix();mpDrawRcas();mpDrawCross();
}
function mpBindDepartments(){
  const options=$$('[data-mp-department]');if(!options.length)return;
  const update=()=>{const n=options.filter(i=>i.checked).length;$('#mpDepNote').textContent=n?integer(n)+' marcados':'Marque ao menos um';$('#mpDepApply').disabled=!n;};
  options.forEach(i=>i.onchange=update);
  $('#mpDepAll').onclick=()=>{options.forEach(i=>i.checked=true);update();};
  $('#mpDepClear').onclick=()=>{options.forEach(i=>i.checked=false);update();};
  $('#mpDepApply').onclick=()=>{
    const selected=options.filter(i=>i.checked).map(i=>i.dataset.mpDepartment);if(!selected.length)return;
    const standard=options.map(i=>i.dataset.mpDepartment).filter(n=>!mpDepOut(n));
    const same=selected.length===standard.length&&standard.every(n=>selected.includes(n));
    state.filters.department=same?[]:selected;syncUiFromFilters();queryPage();
  };
  update();
}
function mpDrawGroups(){
  const ex=MP.p?.extras,host=$('#mpGroups');if(!ex||!host)return;
  const rows=MP.tab==='suppliers'?ex.suppliers:ex.departments,canMargin=ex.canMargin;
  host.innerHTML=`<table class="ov-table mp-table"><thead><tr><th data-sort-ready="1">${MP.tab==='suppliers'?'Fornecedor':'Departamento'}</th><th data-sort-ready="1" class="num">Faturamento</th>${canMargin?'<th data-sort-ready="1" class="num">Margem</th>':''}<th data-sort-ready="1" class="num">Desconto médio</th><th data-sort-ready="1" class="num">Clientes</th><th data-sort-ready="1" class="num">vs ${esc(mpMonth(ex.previousMonth))}</th><th data-sort-ready="1" class="num">vs ${esc(mpMonth(ex.lastYearMonth))}</th></tr></thead><tbody>${rows.map(r=>`<tr${xfAttr(MP.tab==='suppliers'?'supplier':'department',r.name)}><td><b>${esc(r.name)}</b></td><td class="num"><b>${money(r.revenue,true)}</b></td>${canMargin?`<td class="num">${mpPct(r.margin)}</td>`:''}<td class="num">${mpPct(r.discount)}</td><td class="num">${integer(r.clients)}</td><td class="num">${mpVar(r.vsPrev)}</td><td class="num">${mpVar(r.vsYear)}</td></tr>`).join('')||'<tr><td colspan="7">Sem vendas neste recorte.</td></tr>'}</tbody></table>`;
}
function mpDrawRanking(){
  const ex=MP.p?.extras,host=$('#mpRanking');if(!ex||!host)return;
  const q=normalize(MP.query),canMargin=ex.canMargin;
  const cols=[['name','Produto',''],['department','Departamento',''],['supplier','Fornecedor',''],['abc','ABC',''],['revenue','Faturamento','num'],['qty','Quantidade','num'],...(canMargin?[['margin','Margem','num']]:[]),['clients','Clientes','num'],['growth','vs '+mpMonth(ex.previousMonth),'num']];
  let rows=(ex.ranking||[]).filter(r=>!q||normalize(r.name).includes(q)||normalize(String(r.code)).includes(q));
  rows=rows.slice().sort((a,b)=>{const x=a[MP.sort],y=b[MP.sort];if(typeof x==='string'||typeof y==='string')return String(x??'').localeCompare(String(y??''),'pt-BR')*MP.dir;return ((x??-Infinity)-(y??-Infinity))*MP.dir;});
  const shown=MP.all?rows:rows.slice(0,20);
  host.innerHTML=`<table class="ov-table mp-table mp-ranking"><thead><tr><th data-sort-ready="1" class="num">#</th>${cols.map(([k,l,c])=>`<th data-sort-ready="1" class="${c}"><button type="button" class="ct-sort ${MP.sort===k?'on':''}" data-mp-sort="${k}">${esc(l)}${MP.sort===k?(MP.dir<0?' ▼':' ▲'):''}</button></th>`).join('')}</tr></thead><tbody>${shown.map((r,i)=>`<tr><td class="num ov-s">${i+1}</td><td><b>${esc(r.name)}</b><small class="ov-s ct-code">Cód. ${esc(r.code)}</small></td><td${xfAttr('department',r.department)}>${esc(r.department)}</td><td${xfAttr('supplier',r.supplier)}>${esc(r.supplier)}</td><td><span class="ex-abc ${r.abc}">${r.abc}</span></td><td class="num"><b>${money(r.revenue,true)}</b></td><td class="num">${r.qty==null?'—':integer(r.qty)}</td>${canMargin?`<td class="num">${mpPct(r.margin)}</td>`:''}<td class="num">${integer(r.clients)}</td><td class="num">${r.previous>0?mpVar(r.growth):'<span class="ov-s">novo</span>'}</td></tr>`).join('')||`<tr><td colspan="${cols.length+1}">Nenhum produto encontrado.</td></tr>`}</tbody></table>`;
  $('#mpRankMore').innerHTML=rows.length>20?`<button type="button" class="pd-more" id="mpAll">${MP.all?'Mostrar só os 20 primeiros':'Ver todos os '+integer(rows.length)+' produtos'}</button>`:'';
  const all=$('#mpAll');if(all)all.onclick=()=>{MP.all=!MP.all;mpDrawRanking();};
  $$('[data-mp-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.mpSort;if(MP.sort===k)MP.dir*=-1;else{MP.sort=k;MP.dir=['name','department','supplier','abc'].includes(k)?1:-1;}mpDrawRanking();});
}
// Gera um arquivo Excel (.xlsx) de verdade no navegador, sem bibliotecas externas.
// sheets: [{name, widths:[...], rows:[[célula]]}] · célula: texto, número ou {v, s} (s: 1 cabeçalho, 2 dinheiro, 3 porcentagem, 4 inteiro).
function xlsxBlob(sheets){
  const enc=new TextEncoder(),X=v=>String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
  const col=i=>{let n='';i++;while(i>0){const m=(i-1)%26;n=String.fromCharCode(65+m)+n;i=Math.floor((i-1)/26);}return n;};
  const used=new Set(),sname=n=>{let b=String(n||'Planilha').replace(/[\[\]:*?\/\\]/g,' ').trim().slice(0,31)||'Planilha',x=b,k=2;while(used.has(x.toLowerCase()))x=b.slice(0,28)+' '+k++;used.add(x.toLowerCase());return x;};
  const files={};
  const names=sheets.map(sh=>sname(sh.name));
  sheets.forEach((sh,si)=>{
    const rows=sh.rows.map((r,ri)=>`<row r="${ri+1}">${r.map((c,ci)=>{const o=c!==null&&typeof c==='object'?c:{v:c};const ref=col(ci)+(ri+1),st=o.s?` s="${o.s}"`:'';
      if(typeof o.v==='number'&&isFinite(o.v))return `<c r="${ref}"${st}><v>${o.v}</v></c>`;if(o.v==null||o.v==='')return o.s?`<c r="${ref}"${st}/>`:'';return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${X(o.v)}</t></is></c>`;}).join('')}</row>`).join('');
    const cols=(sh.widths||[]).length?`<cols>${sh.widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols>`:'';
    files[`xl/worksheets/sheet${si+1}.xml`]=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData>${sh.rows.length>1&&sh.rows[0].length?`<autoFilter ref="A1:${col(sh.rows[0].length-1)}${sh.rows.length}"/>`:''}</worksheet>`;
  });
  files['[Content_Types].xml']=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  files['_rels/.rels']=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  files['xl/workbook.xml']=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n,i)=>`<sheet name="${X(n)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`;
  files['xl/_rels/workbook.xml.rels']=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  files['xl/styles.xml']=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D2A68"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  // ZIP sem compressão
  const crcT=xlsxBlob.t||(xlsxBlob.t=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})());
  const crc=b=>{let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=crcT[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;};
  const parts=[],central=[];let off=0;
  Object.keys(files).forEach(name=>{const nb=enc.encode(name),data=enc.encode(files[name]),c=crc(data);
    const lh=new DataView(new ArrayBuffer(30));lh.setUint32(0,0x04034b50,true);lh.setUint16(4,20,true);lh.setUint16(6,0x0800,true);lh.setUint32(14,c,true);lh.setUint32(18,data.length,true);lh.setUint32(22,data.length,true);lh.setUint16(26,nb.length,true);
    parts.push(new Uint8Array(lh.buffer),nb,data);
    const ch=new DataView(new ArrayBuffer(46));ch.setUint32(0,0x02014b50,true);ch.setUint16(4,20,true);ch.setUint16(6,20,true);ch.setUint16(8,0x0800,true);ch.setUint32(16,c,true);ch.setUint32(20,data.length,true);ch.setUint32(24,data.length,true);ch.setUint16(28,nb.length,true);ch.setUint32(42,off,true);
    central.push(new Uint8Array(ch.buffer),nb);off+=30+nb.length+data.length;});
  const csize=central.reduce((a,b)=>a+b.length,0),end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);end.setUint16(8,Object.keys(files).length,true);end.setUint16(10,Object.keys(files).length,true);end.setUint32(12,csize,true);end.setUint32(16,off,true);
  return new Blob([...parts,...central,new Uint8Array(end.buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function downloadBlob(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
// Margem por departamento: em cada departamento, os produtos da maior para a menor margem (para posicionamento).
function mpMarginData(){
  const ex=MP.p?.extras;if(!ex||!ex.canMargin)return null;
  const minRev=Number(MP.mMin||0),pick=MP.mDep||'';
  const all=(ex.ranking||[]).filter(r=>r.margin!=null&&isFinite(r.margin)&&r.revenue>=minRev);
  const deps=new Map();all.forEach(r=>{const k=r.department||'Sem departamento';const o=deps.get(k)||{name:k,rows:[],rev:0,profit:0};o.rows.push(r);o.rev+=r.revenue||0;o.profit+=r.profit||0;deps.set(k,o);});
  const list=[...deps.values()].map(d=>({...d,margin:d.rev>0?d.profit/d.rev*100:null,rows:d.rows.slice().sort((a,b)=>b.margin-a.margin||b.revenue-a.revenue)})).sort((a,b)=>b.rev-a.rev);
  return {ex,minRev,pick,list,shown:pick?list.filter(d=>d.name===pick):list,missing:(ex.ranking||[]).filter(r=>r.margin==null).length};
}
function mpMarginXlsx(){
  const md=mpMarginData();if(!md)return false;const shown=md.shown;
    const head=['Posição','Código','Produto','Departamento','Fornecedor','ABC','Faturamento','Lucro','Margem','Margem do departamento','Acima/abaixo do departamento','Clientes'].map(v=>({v,s:1}));
    const line=(d,r,i)=>[{v:i+1,s:4},String(r.code),r.name,d.name,r.supplier||'',r.abc||'',{v:Number(r.revenue)||0,s:2},{v:r.profit==null?'':Number(r.profit),s:2},{v:r.margin/100,s:3},{v:d.margin==null?'':d.margin/100,s:3},d.margin==null?'':(r.margin>=d.margin?'Acima':'Abaixo'),{v:Number(r.clients)||0,s:4}];
    const widths=[9,12,44,22,26,6,16,15,10,12,14,10];
    const summary={name:'Resumo',widths:[26,12,16,15,12,12,12],rows:[['Departamento','Produtos','Faturamento','Lucro','Margem','Maior margem','Menor margem'].map(v=>({v,s:1}))].concat(shown.map(d=>[d.name,{v:d.rows.length,s:4},{v:d.rev,s:2},{v:d.profit,s:2},{v:d.margin==null?'':d.margin/100,s:3},{v:d.rows.length?d.rows[0].margin/100:'',s:3},{v:d.rows.length?d.rows[d.rows.length-1].margin/100:'',s:3}]))};
    const sheets=[summary,{name:'Todos',widths,rows:[head].concat(...shown.map(d=>d.rows.map((r,i)=>line(d,r,i))))}].concat(shown.map(d=>({name:d.name,widths,rows:[head].concat(d.rows.map((r,i)=>line(d,r,i)))})));
    const per=[state.filters.year,state.filters.month].filter(Boolean).join('-')||'periodo';
    downloadBlob(xlsxBlob(sheets),'margem-por-departamento-'+per+'.xlsx');return true;
}
function mpDrawMarginDept(){
  const host=$('#mpMarginDept'),md=mpMarginData();if(!md||!host)return;
  const {ex,minRev,pick,list,shown,missing}=md;
  const block=(d,open)=>{const max=Math.max(1,...d.rows.map(r=>Math.abs(r.margin)));const n=d.rows.length;
    return `<details ${open?'open':''}><summary><b>${esc(d.name)}</b><span>${integer(n)} produto(s)</span><span>margem do departamento ${mpPct(d.margin)}</span><span>maior ${mpPct(d.rows[0]?.margin)} · menor ${mpPct(d.rows[n-1]?.margin)}</span></summary>
    <div class="ov-table-wrap"><table class="ov-table mp-table mp-mtable"><thead><tr><th class="num">#</th><th>Produto</th><th>Fornecedor</th><th>ABC</th><th class="num">Faturamento</th><th class="num">Lucro</th><th class="num">Margem</th><th class="num">Clientes</th></tr></thead><tbody>${d.rows.map((r,i)=>{const low=d.margin!=null&&r.margin<d.margin;return `<tr><td class="num ov-s">${i+1}</td><td><b>${esc(r.name)}</b><small class="ov-s ct-code">Cód. ${esc(r.code)}</small>${i<3&&n>5?' <span class="mp-mtag top">maior margem</span>':''}${i>=n-3&&n>5?' <span class="mp-mtag bot">menor margem</span>':''}</td><td>${esc(r.supplier||'')}</td><td><span class="ex-abc ${r.abc}">${r.abc}</span></td><td class="num">${money(r.revenue,true)}</td><td class="num">${r.profit==null?'—':money(r.profit,true)}</td><td class="num"><span class="mp-mbar"><i class="${low?'low':''}" style="width:${Math.round(Math.abs(r.margin)/max*70)}px"></i><b>${mpPct(r.margin)}</b></span></td><td class="num">${integer(r.clients)}</td></tr>`;}).join('')}</tbody></table></div></details>`;};
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Margem por departamento</p><p class="ov-s">em cada departamento, os produtos da maior para a menor margem (lucro ÷ faturamento) no período e filtros escolhidos · verde = acima da margem do departamento, vermelho = abaixo${missing?` · ${integer(missing)} produto(s) sem lucro informado ficaram de fora`:''}</p></div>
  <div class="mp-mdep-tools"><select id="mpMDep" aria-label="Departamento"><option value="">Todos os departamentos (${integer(list.length)})</option>${list.map(d=>`<option value="${esc(d.name)}" ${d.name===pick?'selected':''}>${esc(d.name)}</option>`).join('')}</select>
  <select id="mpMMin" aria-label="Venda mínima"><option value="0">Todos os produtos</option>${[1000,5000,10000,50000].map(v=>`<option value="${v}" ${v===minRev?'selected':''}>Só com venda a partir de ${money(v,true)}</option>`).join('')}</select>
  <button type="button" class="btn" id="mpMXlsx">Baixar Excel</button><button type="button" class="btn ghost" id="mpMCopy">Copiar</button><span class="ov-s" id="mpMMsg"></span></div>
  ${shown.length?shown.map((d,i)=>block(d,!!pick||i===0)).join(''):'<p class="ov-s">Nenhum produto com margem no recorte.</p>'}`;
  $('#mpMDep').onchange=e=>{MP.mDep=e.target.value;mpDrawMarginDept();};
  $('#mpMMin').onchange=e=>{MP.mMin=Number(e.target.value)||0;mpDrawMarginDept();};
  $('#mpMXlsx').onclick=()=>{const m=$('#mpMMsg');if(mpMarginXlsx()&&m)m.textContent='Arquivo baixado.';};
  $('#mpMCopy').onclick=()=>{const f=v=>v==null?'':String(Math.round(v*100)/100).replace('.',',');const rows=[['Departamento','Posição','Código','Produto','Fornecedor','ABC','Faturamento','Lucro','Margem %','Margem do departamento %','Clientes']];shown.forEach(d=>d.rows.forEach((r,i)=>rows.push([d.name,i+1,r.code,r.name,r.supplier||'',r.abc,f(r.revenue),f(r.profit),f(r.margin),f(d.margin),r.clients])));
    const t=rows.map(r=>r.join('\t')).join('\n'),m=$('#mpMMsg');(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>{if(m)m.textContent='Copiado. É só colar no Excel.';},()=>{if(m)m.textContent='Não consegui copiar automaticamente.';});};
}
function mpMoveList(title,sub,items,row,empty){
  const shown=items.slice(0,8);
  return `<section class="ov-card mp-move"><div class="ov-head"><p class="ov-k">${esc(title)} · ${integer(items.length)}</p><p class="ov-s">${esc(sub)}</p></div>${shown.length?`<ol class="mp-move-list">${shown.map(row).join('')}</ol>${items.length>8?`<details class="mp-more"><summary>Ver os outros ${integer(items.length-8)}</summary><ol class="mp-move-list" start="9">${items.slice(8,80).map(row).join('')}</ol></details>`:''}`:`<p class="ov-s">${esc(empty)}</p>`}</section>`;
}
function mpDrawMoves(){
  const ex=MP.p?.extras,host=$('#mpMoves');if(!ex||!host)return;
  const m=ex.moves,prev=mpMonth(ex.previousMonth),min=money(ex.minPrev,true);
  const diff=x=>`<li><span><b>${esc(x.name)}</b><small class="ov-s">${money(x.previous,true)} → ${money(x.current,true)}</small></span><span class="mp-diff ${x.change>0?'up':'down'}">${x.change>0?'+':''}${money(x.change,true)}<small>${mpVar(x.growth)}</small></span></li>`;
  host.innerHTML=mpMoveList('Cresceram','vs '+prev+(ex.running?' até o mesmo dia':'')+' · vendiam ao menos '+min+' · pela diferença em R$',m.up,diff,'Nenhum produto cresceu entre os que vendiam ao menos '+min+'.')+
    mpMoveList('Caíram','vs '+prev+(ex.running?' até o mesmo dia':'')+' · vendiam ao menos '+min+' · pela diferença em R$',m.down,diff,'Nenhum produto caiu entre os que vendiam ao menos '+min+'.')+
    mpMoveList('Começaram a vender','sem nenhuma venda em '+prev+' inteiro',m.started,x=>`<li><span><b>${esc(x.name)}</b><small class="ov-s">${integer(x.clients)} clientes</small></span><span class="mp-diff up">${money(x.current,true)}</span></li>`,'Nenhum produto novo neste mês.')+
    mpMoveList('Pararam de vender','venderam nos 3 meses anteriores e nada neste mês'+(ex.running?' (mês em andamento)':''),m.stopped,x=>`<li><span><b>${esc(x.name)}</b><small class="ov-s">última venda ${ovDate(x.last)}</small></span><span class="mp-diff down">${money(x.previous3,true)}<small>nos 3 meses</small></span></li>`,'Nenhum produto parou de vender.');
}
function mpDrawMatrix(){
  const ex=MP.p?.extras,host=$('#mpMatrix');if(!ex||!host)return;
  const mx=ex.matrix;if(!mx){host.innerHTML='<p class="ov-s">Matriz indisponível: margem não carregada.</p>';return;}
  const cells=[['aHigh','Vende muito · margem alta','proteger e manter abastecido','g'],['aLow','Vende muito · margem baixa','rever preço e desconto','y'],['bcHigh','Vende pouco · margem alta','oportunidade: empurrar','b'],['bcLow','Vende pouco · margem baixa','avaliar se vale manter','r']];
  const pick=mx.groups[MP.matrix]||null;
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Matriz ABC × margem</p><p class="ov-s">vende muito = classe A (80% do faturamento) · corte da margem: ${mpPct(mx.cut)} (margem do recorte) · clique num grupo para ver os produtos</p></div>
  <div class="mp-matrix-grid">${cells.map(([k,t,h,c])=>`<button type="button" class="mp-cell ${c} ${MP.matrix===k?'on':''}" data-mp-matrix="${k}"><b>${integer(mx.groups[k].length)}</b><span>${esc(t)}</span><small>${esc(h)} · ${money(mx.groups[k].reduce((a,p)=>a+p.revenue,0),true)}</small></button>`).join('')}</div>
  ${mx.noMargin?`<p class="ov-s">${integer(mx.noMargin)} produtos sem lucro informado ficaram fora da matriz.</p>`:''}
  ${pick?`<div class="ov-table-wrap"><table class="ov-table mp-table"><thead><tr><th data-sort-ready="1">Produto</th><th data-sort-ready="1">ABC</th><th data-sort-ready="1" class="num">Faturamento</th><th data-sort-ready="1" class="num">Margem</th></tr></thead><tbody>${pick.map(p=>`<tr><td><b>${esc(p.name)}</b></td><td><span class="ex-abc ${p.abc}">${p.abc}</span></td><td class="num">${money(p.revenue,true)}</td><td class="num">${mpPct(p.margin)}</td></tr>`).join('')||'<tr><td colspan="4">Nenhum produto neste grupo.</td></tr>'}</tbody></table></div>`:''}`;
  $$('[data-mp-matrix]').forEach(b=>b.onclick=()=>{MP.matrix=MP.matrix===b.dataset.mpMatrix?'':b.dataset.mpMatrix;mpDrawMatrix();});
}
function mpDrawRcas(){
  const ex=MP.p?.extras,host=$('#mpRcas');if(!ex||!host)return;
  const deps=ex.depList||[],canMargin=ex.canMargin;
  host.innerHTML=`<table class="ov-table mp-table mp-rca"><thead><tr><th data-sort-ready="1">RCA</th><th data-sort-ready="1">Supervisor</th><th data-sort-ready="1" class="num">Faturamento</th>${canMargin?'<th data-sort-ready="1" class="num">Margem</th>':''}<th data-sort-ready="1" class="num">Desconto médio</th><th data-sort-ready="1" class="num">Mix por cliente</th><th data-sort-ready="1">2 principais produtos</th>${deps.map(d=>`<th data-sort-ready="1" class="num" title="Penetração: ${esc(d)}">${esc(d)}</th>`).join('')}</tr></thead><tbody>${(ex.rcas||[]).map(r=>`<tr><td${xfAttr('rca',r.code??r.name,r.name)}><b>${esc(r.name)}</b><small class="ov-s ct-code">${integer(r.active)} clientes ativos</small></td><td${xfAttr('supervisor',r.supervisor)}>${esc(r.supervisor)}</td><td class="num"><b>${money(r.revenue,true)}</b></td>${canMargin?`<td class="num">${mpPct(r.margin)}</td>`:''}<td class="num">${mpPct(r.discount)}</td><td class="num">${r.mix==null?'—':dec(r.mix)}</td><td class="mp-top2"><b>${pct(r.top2Share)}</b><small class="ov-s">${r.top2.map(t=>esc(t.name)+' ('+pct(t.share)+')').join(' · ')}</small></td>${deps.map(d=>`<td class="num">${mpPct(r.penetration[d])}</td>`).join('')}</tr>`).join('')||'<tr><td colspan="8">Nenhum RCA neste recorte.</td></tr>'}</tbody></table>`;
}
function mpDrawCross(){
  const ex=MP.p?.extras,host=$('#mpCross');if(!ex||!host)return;
  const pairs=ex.cross||[],sel=pairs[MP.pair]||null;
  const list=(title,rows)=>`<div><p class="ov-k">${esc(title)} · ${integer(rows.length)}</p>${rows.length?`<div class="ov-table-wrap"><table class="ov-table mp-table"><thead><tr><th data-sort-ready="1">Cliente</th><th data-sort-ready="1">RCA</th><th data-sort-ready="1" class="num">Comprou (3 meses)</th></tr></thead><tbody>${rows.slice(0,50).map(c=>`<tr><td><b>${esc(c.name)}</b><small class="ov-s ct-code">Cód. ${esc(c.id)}</small></td><td${c.rca&&c.rca!=='—'?xfAttr('rca',c.rca):''}>${esc(c.rca)}</td><td class="num">${money(c.value,true)}</td></tr>`).join('')}</tbody></table></div>${rows.length>50?`<p class="ov-s">Mostrando os 50 que mais compraram de ${integer(rows.length)}.</p>`:''}`:'<p class="ov-s">Ninguém nesta situação.</p>'}</div>`;
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Venda cruzada</p><p class="ov-s">pares mais comprados pelos mesmos clientes nos últimos 3 meses · sem pares da mesma linha (mesmas 2 primeiras palavras) · clique num par</p></div>
  ${pairs.length?`<div class="mp-pairs">${pairs.map((p,i)=>`<button type="button" class="mp-pair ${i===MP.pair?'on':''}" data-mp-pair="${i}"><span><b>${esc(p.a.name)}</b> + <b>${esc(p.b.name)}</b></span><small>${integer(p.both)} clientes compram os dois</small></button>`).join('')}</div>
  ${sel?`<div class="mp-cross-lists">${list('Compram '+sel.a.name+', mas não '+sel.b.name,sel.onlyA)}${list('Compram '+sel.b.name+', mas não '+sel.a.name,sel.onlyB)}</div>`:''}`:'<p class="ov-s">Poucos clientes compraram dois produtos de linhas diferentes neste recorte.</p>'}`;
  $$('[data-mp-pair]').forEach(b=>b.onclick=()=>{MP.pair=Number(b.dataset.mpPair);mpDrawCross();});
}

// ===== Cidades (página única no visual das páginas novas) =====
// Situação no mapa: crescendo/caindo a partir deste percentual contra o mesmo período do ano anterior. Mude aqui.
const CIDADES_FAIXA_ESTAVEL=10;
const CD={line:'all',mode:'situation',pick:'',sit:[],sort:'revenue',dir:-1,query:'',limit:25,opp:'lost',oppLimit:20,clientsOpen:false,clientLimit:20,context:null,loading:null,error:''};
const CD_SITUATION={up:['Crescendo','#2f9e6e'],stable:['Estável','#5b7fd1'],down:['Caindo','#e08a2e'],lost:['Sem venda há 90+ dias','#c94a43'],none:['Sem responsável','#c9d0dc']};
const CD_MODES=[['situation','Situação'],['revenue','Faturamento'],['growth','Variação'],['coverage','Cobertura'],['potential','Potencial'],['owner','Responsável']];
// Uma cor por RCA (cores bem diferentes entre si; vizinhas na lista ficam distantes no tom).
const CD_OWNER_COLORS=['#1f5fbf','#2f9e44','#f08c00','#7048e8','#0c8599','#c92a2a','#5c940d','#e8b400','#862e9c','#1098ad','#a0522d','#364fc7','#2b8a3e','#d9480f','#495057','#74b816','#0b7285','#8d6e63','#5f3dc4','#e67700','#1864ab','#099268','#b08900','#343a40'];
const CD_OPPS=[['lost','Cidades perdidas','venderam nos últimos 12 meses e estão há 90+ dias sem venda · pela média mensal'],['falling','Caindo','abaixo do mesmo período do ano anterior · pela perda em R$'],['noSaleMonth','Sem venda no mês','cidades do território que ainda não compraram no mês atual · pela média mensal'],['missingDept','Departamento ausente','compram algum departamento e não compram outro dos principais da linha · pela média mensal'],['cattle','Muito gado, pouca venda','rebanho acima da mediana e R$ por mil cabeças no terço mais baixo · pelo rebanho'],['outside','Fora do território','vendas de um RCA na área de outro · pelo valor']];
function cdFilters(){
  const f={line:CD.line};
  if(!normalizeMulti(state.filters.supervisor).length)f.excludeSupervisors=TV_SUPERVISOES_FORA_POR_PADRAO;
  if(!normalizeMulti(state.filters.department).length)f.excludeDepartments=MP_DEPARTAMENTOS_FORA_POR_PADRAO;
  return f;
}
function cdContext(){
  const c=CD.context||{};
  return {line:CD.line,growthPct:CIDADES_FAIXA_ESTAVEL,matrix:(state.coverage?.cities||[]).map(r=>({uf:r.uf,city:r.city,nutrition:r.nutrition,animalHealth:r.animalHealth,nutritionRoute:r.nutritionRoute,animalHealthRoute:r.animalHealthRoute,status:r.status,notes:r.notes,region:r.region})),ibge:c.ibge||[],ibgeYear:c.ibgeYear||null};
}
// Matriz de cobertura e rebanho do IBGE: carregados uma vez; depois a página só recalcula.
function cdEnsureContext(){
  if(state.coverage&&CD.context)return Promise.resolve(true);
  if(!CD.loading)CD.loading=Promise.all([
    state.coverage?Promise.resolve(state.coverage):api('/api/coverage').then(d=>{state.coverage=d;return d;}).catch(e=>{CD.error='Matriz de cobertura indisponível: '+(e?.message||e);state.coverage={cities:[]};}),
    api('/api/ibgeHerd').then(d=>{CD.context={ibge:d.rows||[],ibgeYear:d.year||null,ibgeUpdated:d.updatedAt||null};}).catch(e=>{CD.context={ibge:[],ibgeYear:null,ibgeError:e?.message||String(e)};})
  ]).finally(()=>{CD.loading=null;});
  return CD.loading.then(()=>false);
}
function cdMountFilters(){
  const main=$('.filterbar-main');if(!main)return;
  let box=$('#cityFilters');
  if(!box){box=document.createElement('div');box.id='cityFilters';box.className='cd-filters';const anchor=$('#toggleAdvancedFilters');if(anchor)main.insertBefore(box,anchor);else main.append(box);}
  const p=CD.p?.city||{},sOpts=p.supervisorOptions||[],sSel=normalizeMulti(state.filters.supervisor),sChecked=n=>sSel.length?sSel.includes(n):!tvDefaultOut(n);
  const rca=normalizeMulti(state.filters.rca);
  box.innerHTML=`<div class="filter-group"><label for="cdLine">Linha</label><select id="cdLine"><option value="all">Todas</option><option value="nutrition">Nutrição</option><option value="health">Saúde</option></select></div>
  <div class="filter-group cd-sup-group"><label>Supervisão</label><details class="tv-sup" id="tvSupervisors"><summary>${esc(sOpts.length?tvSupervisorSummary(sOpts):'todas, sem Balcão Rebanho')} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões</legend>${sOpts.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${sChecked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)} RCAs</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details></div>
  <div class="filter-group"><label for="cdRca">RCA</label><select id="cdRca"><option value="">Todos</option>${(p.rcaOptions||[]).map(r=>`<option value="${esc(r.code)}" ${rca.length===1&&rca[0]===r.code?'selected':''}>${esc(r.name)}</option>`).join('')}${rca.length>1?'<option value="__multi" selected>Vários (Mais filtros)</option>':''}</select></div>`;
  $('#cdLine').value=CD.line;
  $('#cdLine').onchange=e=>{CD.line=e.target.value;CD.pick='';queryPage();};
  $('#cdRca').onchange=e=>{const v=e.target.value;if(v==='__multi')return;state.filters.rca=v?[v]:[];CD.pick='';syncUiFromFilters();queryPage();};
  bindTeamsSupervisors();
}
function cdUnmountFilters(){$('#cityFilters')?.remove();$('#coverageShared')?.remove();$('.filterbar')?.classList.remove('coverage-context');}
function cdFmtBov(v){if(v==null)return '—';return v>=1000?(v/1000).toLocaleString('pt-BR',{maximumFractionDigits:v>=100000?0:1})+' mil':integer(v);}
function cdVar(v){if(v==null||!Number.isFinite(Number(v)))return '<span class="ov-s">—</span>';const n=Number(v);return `<span class="mp-var ${n>0.05?'up':n<-0.05?'down':''}">${n>0?'▲':n<0?'▼':'■'} ${Math.abs(n).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})}%</span>`;}
function cdSit(s){const [l,c]=CD_SITUATION[s]||['—','#c9d0dc'];return `<span class="cd-sit"><i style="background:${c}"></i>${esc(l)}</span>`;}
function cdPeriodLabel(p){const per=p.period||{};if(per.month==null)return String(per.year)+(p.running?' até '+ovDate(per.end):'');return MONTH_NAMES[per.month-1]+'/'+String(per.year).slice(2)+(p.running?' até dia '+new Date(per.end).getUTCDate():'');}
function renderCidades(p){
  CD.p=p;const c=p.city;ovEnsureTopTools();
  const label=$('#activeMenuLabel');if(label)label.textContent='Cidades';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const cut=$('#ovCutoff');if(cut)cut.innerHTML='Corte dos dados: <b>'+esc(ovDate(c?.latest))+'</b>';
  cdMountFilters();
  $('#content').className='cd-report';
  if(!c){$('#content').innerHTML=`<section class="ov-card"><p class="ov-s">${esc(CD.error||'Carregando matriz de cobertura e dados do IBGE…')}</p></section>`;return;}
  const k=c.kpis,per=cdPeriodLabel(c),lyLabel=c.period.month==null?String(c.period.year-1):MONTH_NAMES[c.period.month-1]+'/'+String(c.period.year-1).slice(2);
  if(CD.pick&&!c.rows.some(r=>r.key===CD.pick))CD.pick='';
  const herdNote=CD.context?.ibgeError?'IBGE indisponível: '+CD.context.ibgeError:!k.hasHerd?'Rebanho do IBGE ainda não carregado (use “Atualizar dados do IBGE” no fim da página).':'cabeças de gado no território · IBGE '+(c.ibgeYear||'');
  $('#content').innerHTML=`${CD.error?`<p class="mp-warn">${esc(CD.error)}</p>`:''}
  <section class="ov-hero cd-hero" aria-label="Cidades">
    <div class="cd-hero-grid">
      <div><p class="ov-k">Faturamento · ${esc(per)}</p><p class="cd-hv-lg">${money(k.revenue,true)}</p><p class="ov-hs">${cdVar(k.growth)} vs ${esc(lyLabel)}${c.running?' até o mesmo dia':''}</p></div>
      <div><p class="ov-k">Cobertura do território</p><p class="ov-hv">${pct(k.territory?k.territoryWithSale/k.territory*100:null)}</p><p class="ov-hs">${integer(k.territoryWithSale)} de ${integer(k.territory)} cidades com venda</p></div>
      <div><p class="ov-k">Cobertura de clientes</p><p class="ov-hv">${pct(k.clientCoverage)}</p><p class="ov-hs">${integer(k.positive)} positivados ÷ ${integer(k.active)} ativos (compraram nos últimos 89 dias)</p></div>
      <div><p class="ov-k">Cidades perdidas</p><p class="ov-hv">${integer(k.lost)}</p><p class="ov-hs">venderam em 12 meses · 90+ dias sem venda</p></div>
      <div><p class="ov-k">Potencial</p><p class="ov-hv">${k.hasHerd?cdFmtBov(k.bov):'—'}</p><p class="ov-hs">${esc(herdNote)}</p></div>
    </div>
  </section>
  <div class="cd-main">
    <section class="ov-card cd-map-card"><div class="ov-head"><p class="ov-k">Mapa do território</p><nav class="cd-modes" aria-label="Colorir por">${CD_MODES.map(([key,l])=>`<button type="button" data-cd-mode="${key}" aria-pressed="${CD.mode===key}">${esc(l)}</button>`).join('')}</nav></div>
      <div id="cdMap" class="cd-map" role="img" aria-label="Mapa dos municípios"></div>
      <div id="cdLegend" class="cd-legend"></div>
      <p class="ov-s cd-map-note" id="cdMapNote">Rolar a página não dá zoom no mapa: use os botões + e − ou Ctrl + rolagem. Clique num município para abrir a ficha.</p>
    </section>
    <aside class="ov-card cd-card" id="cdCard"></aside>
  </div>
  <section class="ov-card cd-table-card"><div class="ov-head"><p class="ov-k">Cidades · clique para abrir a ficha</p><input id="cdSearch" class="mp-search" type="search" placeholder="Buscar cidade" autocomplete="off" aria-label="Buscar cidade"></div><div id="cdTable"></div></section>
  <div class="cd-bottom">
    <section class="ov-card cd-opp" id="cdOpp"></section>
    <section class="ov-card cd-owners"><div class="ov-head"><p class="ov-k">Território por RCA</p><p class="ov-s">responsável pela matriz · ${esc(c.line==='health'?'linha Saúde Animal':'linha Nutrição')}</p></div><div class="ov-table-wrap"><table class="ov-table mp-table cd-owner-table"><thead><tr><th data-sort-ready="1">RCA</th><th data-sort-ready="1" class="num">Cidades</th><th data-sort-ready="1" class="num">Com venda</th><th data-sort-ready="1" class="num">Cobertura</th><th data-sort-ready="1" class="num">Faturamento</th><th data-sort-ready="1" class="num">vs ano ant.</th></tr></thead><tbody>${c.owners.map(o=>`<tr class="${o.name==='Sem responsável'?'ct-orphan':''}"><td${o.name==='Sem responsável'?'':xfAttr('rca',o.code??o.name,o.name)}><b>${esc(o.name)}</b>${o.supervisor?`<small class="ov-s ct-code">${esc(o.supervisor)}</small>`:''}</td><td class="num">${integer(o.cities)}</td><td class="num">${integer(o.withSale)}</td><td class="num">${o.name==='Sem responsável'?'—':pct(o.coverage)}</td><td class="num">${money(o.revenue,true)}</td><td class="num">${cdVar(o.growth)}</td></tr>`).join('')||'<tr><td colspan="6">Matriz sem cidades neste recorte.</td></tr>'}</tbody></table></div></section>
  </div>
  <span data-capture-end></span>
  <details class="ov-card cd-check ov-noprint"><summary>Conferência da matriz</summary>
    <div class="cd-check-grid"><div><span class="ov-s">Municípios na matriz</span><b>${integer(c.matrix.count)}</b></div><div><span class="ov-s">No recorte</span><b>${integer(c.matrix.inScope)}</b></div><div><span class="ov-s">Conferidos na linha</span><b>${integer(c.matrix.confirmed)}</b></div><div><span class="ov-s">Em revisão</span><b>${integer(c.matrix.pending)}</b></div><div><span class="ov-s">RCAs na linha</span><b>${integer(c.matrix.owners)}</b></div></div>
    <p class="ov-s">Em revisão = sem responsável, com mais de um nome ou com situação diferente de “Conferido”. Rebanho: IBGE, Pesquisa da Pecuária Municipal ${esc(c.ibgeYear||'(não carregado)')}${CD.context?.ibgeUpdated?' · atualizado em '+esc(ovDate(CD.context.ibgeUpdated)):''}.</p>
    <div class="cd-check-actions"><button type="button" class="btn secondary small" id="cdMatrixRefresh">Atualizar matriz</button>${state.user?.perfil==='ADMIN'?'<button type="button" class="btn secondary small" id="cdIbgeRefresh">Atualizar dados do IBGE</button>':''}<span id="cdCheckNote" class="ov-s" aria-live="polite"></span></div>
  </details>`;
  $$('[data-cd-mode]').forEach(b=>b.onclick=()=>{CD.mode=b.dataset.cdMode;$$('[data-cd-mode]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));cdPaintMap();});
  $('#cdSearch').value=CD.query;$('#cdSearch').oninput=e=>{CD.query=e.target.value;CD.limit=25;cdDrawTable();};
  $('#cdMatrixRefresh').onclick=async e=>{const b=e.currentTarget;b.disabled=true;$('#cdCheckNote').textContent='Atualizando a matriz…';try{state.coverage=await api('/api/coverage',{method:'POST',body:JSON.stringify({force:true})});queryPage();}catch(err){$('#cdCheckNote').textContent='Não foi possível: '+(err?.message||err);b.disabled=false;}};
  const ib=$('#cdIbgeRefresh');if(ib)ib.onclick=async e=>{const b=e.currentTarget;b.disabled=true;$('#cdCheckNote').textContent='Buscando no IBGE… pode levar até 1 minuto.';try{const r=await api('/api/ibgeRefresh',{method:'POST'});$('#cdCheckNote').textContent='IBGE atualizado: '+integer(r.count)+' municípios, pesquisa de '+r.year+'.'+(r.warnings?.length?' Atenção: '+r.warnings.join(' | '):'');CD.context=null;await cdEnsureContext();queryPage();}catch(err){$('#cdCheckNote').textContent='O IBGE não respondeu: '+(err?.message||err)+'. Veja as instruções para colar o arquivo manualmente.';b.disabled=false;}};
  cdDrawCard();cdDrawTable();cdDrawOpp();cdRenderMap();
}
function cdRow(key){return CD.p?.city?.rows.find(r=>r.key===key)||null;}
// Situação das cidades como filtro: clique filtra mapa, painel e tabela; clique de novo desfaz; Ctrl/Shift soma.
function cdSitOk(r){return !CD.sit.length||CD.sit.includes(r?.situation);}
function cdSitToggle(s,add){
  if(!CD_SITUATION[s])return;
  const on=CD.sit.includes(s);
  CD.sit=add?(on?CD.sit.filter(x=>x!==s):[...CD.sit,s]):(on&&CD.sit.length===1?[]:[s]);
  CD.limit=25;cdDrawCard();cdDrawTable();cdPaintMap();
}
function cdSitBind(root){(root||document).querySelectorAll('[data-cd-sit]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();cdSitToggle(b.dataset.cdSit,e.ctrlKey||e.metaKey||e.shiftKey);});}
function cdSitLabel(){return CD.sit.map(s=>CD_SITUATION[s]?.[0]||s).join(' + ');}
// Clientes da cidade numa janela por cima da página (fecha no ✕, no Esc ou clicando fora).
function cdOpenClients(){
  const r=cdRow(CD.pick);if(!r)return;
  let d=$('#cdClientsDialog');
  if(!d){d=document.createElement('dialog');d.id='cdClientsDialog';d.className='pd-hist-dialog cd-clients-dialog';d.innerHTML='<button type="button" class="pd-hist-close" aria-label="Fechar">✕</button><section id="cdClientsPop"></section>';document.body.append(d);
    d.querySelector('.pd-hist-close').onclick=()=>d.close();d.addEventListener('click',e=>{if(e.target===d)d.close();});}
  CD.clientLimit=20;cdDrawClients();if(!d.open)d.showModal();
}
function cdDrawClients(){
  const host=$('#cdClientsPop'),r=cdRow(CD.pick);if(!host||!r)return;
  const list=r.clients||[],shown=list.slice(0,CD.clientLimit);
  const count=new Map();list.forEach(x=>count.set(x.band,(count.get(x.band)||0)+1));
  host.innerHTML=`<p class="ov-k">Clientes da cidade</p><p class="cd-card-title">${esc(r.city)} · ${esc(r.uf)}</p>
  <p class="ov-s">${integer(list.length)} clientes ativos, em risco ou inativos recentes${count.size?' · '+[...count].map(([b,n])=>esc(b)+' '+integer(n)).join(' · '):''}</p>
  <div class="ov-table-wrap"><table class="ov-table mp-table cd-client-table"><thead><tr><th data-sort-ready="1">Cliente</th><th data-sort-ready="1">RCA</th><th data-sort-ready="1">Situação</th><th data-sort-ready="1" class="num">Dias</th><th data-sort-ready="1" class="num">Média 12m</th></tr></thead><tbody>${shown.map(x=>`<tr><td><b>${esc(x.name)}</b><small class="ov-s ct-code">Cód. ${esc(x.id)}${x.bought?' · comprou no período':''}</small></td><td>${esc(x.rca)}</td><td>${esc(x.band)}</td><td class="num">${pdDaysChip(x.days)}</td><td class="num">${money(x.avg12,true)}</td></tr>`).join('')||'<tr><td colspan="5">Nenhum cliente ativo, em risco ou inativo recente.</td></tr>'}</tbody></table></div>${pdMore('cdClientsMore',shown.length,list.length,20,'clientes')}`;
  const more=$('#cdClientsMore');if(more)more.onclick=()=>{CD.clientLimit+=20;cdDrawClients();};
}
function cdOpen(key,scroll){CD.pick=key;CD.clientsOpen=false;CD.clientLimit=20;cdDrawCard();cdPaintMap();CD.drawLabels?.();if(scroll)$('#cdCard')?.scrollIntoView({behavior:'smooth',block:'nearest'});}
// Sem cidade escolhida: visão geral da regional (cidades do território no recorte).
function cdDrawOverview(host,c){
  const all=c.rows.filter(r=>r.inTerritory),terr=all.filter(cdSitOk),lyLabel=c.period.month==null?String(c.period.year-1):MONTH_NAMES[c.period.month-1]+'/'+String(c.period.year-1).slice(2);
  const sups=[...new Set(terr.map(r=>r.ownerSupervisor).filter(Boolean))],rcaSel=normalizeMulti(state.filters.rca);
  const title=rcaSel.length===1?((c.rcaOptions||[]).find(o=>o.code===rcaSel[0])?.name||'Território do RCA'):sups.length===1?'Regional '+sups[0]:sups.length?'Todas as regionais ('+integer(sups.length)+')':'Território';
  const sum=f=>terr.reduce((a,r)=>a+(Number(r[f])||0),0),risk=sum('risk'),inactive=sum('inactive'),terrRev=sum('revenue');
  let k=c.kpis;
  if(CD.sit.length){const rev=terrRev,ly=sum('lastYear'),act=sum('active'),pos=sum('positive'),bov=sum('bov');
    k={...k,revenue:rev,growth:ly>0?(rev/ly-1)*100:null,active:act,positive:pos,clientCoverage:act?pos/act*100:null,bov,hasHerd:k.hasHerd,territory:terr.length,territoryWithSale:terr.filter(r=>r.revenue>0).length};}
  const per=k.bov>0?terrRev/(k.bov/1000):null;
  const count=new Map();all.forEach(r=>count.set(r.situation,(count.get(r.situation)||0)+1));
  const top=terr.filter(r=>r.revenue>0).sort((a,b)=>b.revenue-a.revenue).slice(0,5);
  const lost=terr.filter(r=>r.avg12>0&&r.lastDays!=null&&r.lastDays>=90).sort((a,b)=>b.avg12-a.avg12);
  const maxTop=top[0]?.revenue||1,maxLost=lost[0]?.avg12||1;
  const rank=(list,val,max,sub)=>`<ol class="cd-rank">${list.map(r=>`<li><button type="button" class="cd-rank-name" data-cd-open="${esc(r.key)}" title="Abrir a ficha de ${esc(r.city)}">${esc(r.city)}</button><span class="cd-rank-bar"><i style="width:${Math.max(4,Math.round(val(r)/max*100))}%;background:${CD_SITUATION[r.situation]?.[1]||'#5b7fd1'}"></i></span><b>${sub(r)}</b></li>`).join('')}</ol>`;
  const sitOn=CD.sit.length>0;
  host.innerHTML=`<div class="cd-card-head"><div><p class="ov-k">Visão geral${sitOn?' · filtrado':''}</p><p class="cd-card-title">${esc(title)}</p>
    <p class="ov-s">${sitOn?`Só cidades <b>${esc(cdSitLabel())}</b>: ${integer(terr.length)} de ${integer(all.length)} · <button type="button" class="cd-link cd-open" id="cdSitClear">tirar filtro</button>`:`${integer(k.territory)} cidades no território · ${integer(k.territoryWithSale)} com venda · clique numa cidade para abrir a ficha`}</p></div></div>
  <div class="cd-card-grid">
    <div><span class="ov-s">Faturamento</span><b>${money(k.revenue,true)}</b><small>${cdVar(k.growth)} vs ${esc(lyLabel)}</small></div>
    <div><span class="ov-s">Cobertura de clientes</span><b>${k.clientCoverage==null?'—':pct(k.clientCoverage)}</b><small>${integer(k.positive)} de ${integer(k.active)} ativos</small></div>
    <div><span class="ov-s">Em risco / inativos</span><b>${integer(risk)} / ${integer(inactive)}</b><small>60–89 dias / 90–179 dias</small></div>
    <div><span class="ov-s">Potencial</span><b>${k.hasHerd&&k.bov>0?cdFmtBov(k.bov)+' cab.':'—'}</b><small>${per==null?'sem dado do IBGE':money(per,true)+' por mil cabeças'}</small></div>
  </div>
  <div><p class="cd-card-k">Situação das cidades <span class="ov-s">· clique para filtrar</span></p><div class="cd-sits">${Object.keys(CD_SITUATION).filter(s=>count.get(s)).map(s=>{const on=CD.sit.includes(s);return `<button type="button" class="cd-sit-btn${on?' on':sitOn?' dim':''}" data-cd-sit="${s}" aria-pressed="${on}" title="${on?'Clique para tirar o filtro':'Filtrar mapa e tabela por '+esc(CD_SITUATION[s][0])}"><i style="background:${CD_SITUATION[s][1]}"></i><span>${esc(CD_SITUATION[s][0])}</span><b>${integer(count.get(s))}</b></button>`;}).join('')||'<span class="ov-s">Nenhuma cidade no território.</span>'}</div></div>
  <div><p class="cd-card-k">Cidades que mais vendem</p>${top.length?rank(top,r=>r.revenue,maxTop,r=>money(r.revenue,true)):'<p class="ov-s">Sem venda no período.</p>'}</div>
  <div><p class="cd-card-k">Cidades perdidas (${integer(lost.length)}) <span class="ov-s">· pela média mensal de 12 meses</span></p>${lost.length?rank(lost.slice(0,6),r=>r.avg12,maxLost,r=>integer(r.lastDays)+' dias')+(lost.length>6?`<p class="ov-s">e mais ${integer(lost.length-6)} na aba Oportunidades</p>`:''):'<p class="ov-s">Nenhuma.</p>'}</div>`;
  host.querySelectorAll('[data-cd-open]').forEach(b=>b.onclick=()=>{const key=b.dataset.cdOpen;cdOpen(key,false);document.querySelectorAll('.cd-row').forEach(x=>x.classList.toggle('on',x.dataset.cdCity===key));});
  cdSitBind(host);const sc=$('#cdSitClear');if(sc)sc.onclick=()=>{CD.sit=[];CD.limit=25;cdDrawCard();cdDrawTable();cdPaintMap();};
}
function cdDrawCard(){
  const host=$('#cdCard'),r=cdRow(CD.pick),c=CD.p?.city;if(!host)return;
  if(!r){if(c)cdDrawOverview(host,c);else host.innerHTML='<p class="ov-s">Clique num município do mapa ou numa linha da tabela.</p>';return;}
  const lyLabel=c.period.month==null?String(c.period.year-1):MONTH_NAMES[c.period.month-1]+'/'+String(c.period.year-1).slice(2);
  const missing=r.missing||[],has=r.deps||[];
  const list=r.clients||[];
  host.innerHTML=`<button type="button" class="cd-link cd-back" id="cdBack">← Visão geral da regional</button><div class="cd-card-head"><div><p class="ov-k">Ficha da cidade</p><p class="cd-card-title">${esc(r.city)} · ${esc(r.uf)}</p>
    <p class="ov-s">${r.inTerritory?`Responsável: <b>${esc(r.owner||'sem responsável')}</b>${c.line==='all'&&r.health&&r.health!==r.owner?` · Saúde: <b>${esc(r.health)}</b>`:''}${r.route?' · Rota: '+esc(r.route):''}`:'Fora da matriz de cobertura'}</p></div>${cdSit(r.situation)}</div>
  <div class="cd-card-grid">
    <div><span class="ov-s">Faturamento</span><b>${money(r.revenue,true)}</b><small>${cdVar(r.growth)} vs ${esc(lyLabel)}</small></div>
    <div><span class="ov-s">Cobertura de clientes</span><b>${r.coverage==null?'—':pct(r.coverage)}</b><small>${integer(r.positive)} de ${integer(r.active)} ativos</small></div>
    <div><span class="ov-s">Em risco / inativos</span><b>${integer(r.risk)} / ${integer(r.inactive)}</b><small>60–89 dias / 90–179 dias</small></div>
    <div><span class="ov-s">Potencial</span><b>${r.bov==null?'—':cdFmtBov(r.bov)+' cab.'}</b><small>${r.perThousand==null?'sem dado do IBGE':money(r.perThousand,true)+' por mil cabeças'}</small></div>
  </div>
  <div><p class="cd-card-k">Departamentos (12 meses)</p><div class="cd-chips">${has.map(d=>`<span class="cd-chip ok">${esc(d)}</span>`).join('')}${missing.map(d=>`<span class="cd-chip no">não compra: ${esc(d)}</span>`).join('')||''}${!has.length&&!missing.length?'<span class="ov-s">Sem compras em 12 meses.</span>':''}</div></div>
  <div><p class="cd-card-k">Principais produtos</p><p class="ov-s">${r.top3.length?r.top3.map(x=>esc(x.name)+' ('+money(x.value,true)+')').join(' · '):'Sem venda no período.'}</p></div>
  <div><p class="cd-card-k">Último pedido</p><p class="ov-s">${r.lastOrder?esc(ovDate(r.lastOrder.date))+' · '+esc(r.lastOrder.client)+' · '+esc(r.lastOrder.rca):'Sem venda registrada.'}</p></div>
  ${r.outside?.length?`<div><p class="cd-card-k">Vendido por RCA de fora</p><p class="ov-s">${r.outside.map(o=>esc(o.rca)+' ('+money(o.value,true)+')').join(' · ')}</p></div>`:''}
  <button type="button" class="btn secondary small cd-clients-btn" id="cdClients"${list.length?'':' disabled'}>Ver clientes da cidade (${integer(list.length)})</button>`;
  $('#cdClients').onclick=cdOpenClients;
  $('#cdBack').onclick=()=>{cdOpen('',false);document.querySelectorAll('.cd-row').forEach(x=>x.classList.remove('on'));};
}
function cdDrawTable(){
  const c=CD.p?.city,host=$('#cdTable');if(!c||!host)return;
  const q=normalize(CD.query);
  const cols=[['city','Cidade',''],['owner','RCA',''],['situation','Situação',''],['revenue','Faturamento','num'],['growth','vs ano ant.','num'],['active','Ativos','num'],['positive','Positivados','num'],['coverage','Cobertura','num'],['risk','Em risco','num'],['missing','Deptos ausentes',''],['outsideShare','% RCA de fora','num']];
  let rows=c.rows.filter(r=>(r.inTerritory||r.revenue>0)&&cdSitOk(r)&&(!q||normalize(r.city).includes(q)||normalize(r.owner).includes(q)));
  const val=(r,k)=>k==='missing'?r.missing.length:k==='situation'?['up','stable','down','lost','none'].indexOf(r.situation):r[k];
  rows=rows.slice().sort((a,b)=>{const x=val(a,CD.sort),y=val(b,CD.sort);if(typeof x==='string'||typeof y==='string')return String(x??'').localeCompare(String(y??''),'pt-BR')*CD.dir;return ((x??-Infinity)-(y??-Infinity))*CD.dir;});
  const shown=rows.slice(0,CD.limit);
  host.innerHTML=`${CD.sit.length?`<p class="cd-table-filter">Filtrado por situação: <b>${esc(cdSitLabel())}</b> · ${integer(rows.length)} cidades <button type="button" class="cd-link cd-open" data-cd-sit-clear>tirar filtro</button></p>`:''}<div class="ov-table-wrap cd-table-wrap"><table class="ov-table mp-table cd-table"><thead><tr>${cols.map(([k,l,cl])=>`<th data-sort-ready="1" class="${cl}"><button type="button" class="ct-sort ${CD.sort===k?'on':''}" data-cd-sort="${k}">${esc(l)}${CD.sort===k?(CD.dir<0?' ▼':' ▲'):''}</button></th>`).join('')}</tr></thead><tbody>${shown.map(r=>`<tr class="cd-row ${r.key===CD.pick?'on':''} ${r.inTerritory?'':'cd-out'}" data-cd-city="${esc(r.key)}"><td><b>${esc(r.city)}</b> <small class="ov-s">${esc(r.uf)}${r.inTerritory?'':' · fora da matriz'}</small></td><td>${esc(r.owner||'—')}</td><td>${cdSit(r.situation)}</td><td class="num"><b>${money(r.revenue,true)}</b></td><td class="num">${cdVar(r.growth)}</td><td class="num">${integer(r.active)}</td><td class="num">${integer(r.positive)}</td><td class="num">${r.coverage==null?'—':pct(r.coverage)}</td><td class="num">${integer(r.risk)}</td><td class="cd-missing">${r.missing.length?esc(r.missing.join(', ')):'—'}</td><td class="num">${r.outsideShare==null?'—':pct(r.outsideShare)}</td></tr>`).join('')||`<tr><td colspan="${cols.length}">Nenhuma cidade encontrada.</td></tr>`}</tbody></table></div>${pdMore('cdMore',shown.length,rows.length,25,'cidades')}`;
  $$('[data-cd-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.cdSort;if(CD.sort===k)CD.dir*=-1;else{CD.sort=k;CD.dir=['city','owner','situation'].includes(k)?1:-1;}cdDrawTable();});
  $$('[data-cd-city]').forEach(tr=>tr.onclick=()=>{cdOpen(tr.dataset.cdCity,true);$$('.cd-row').forEach(x=>x.classList.toggle('on',x===tr));});
  const more=$('#cdMore');if(more)more.onclick=()=>{CD.limit+=25;cdDrawTable();};
  host.querySelectorAll('[data-cd-sit-clear]').forEach(b=>b.onclick=()=>{CD.sit=[];CD.limit=25;cdDrawCard();cdDrawTable();cdPaintMap();});
}
function cdDrawOpp(){
  const c=CD.p?.city,host=$('#cdOpp');if(!c||!host)return;
  const tab=CD_OPPS.find(x=>x[0]===CD.opp)||CD_OPPS[0],list=c.opp[tab[0]]||[],shown=list.slice(0,CD.oppLimit);
  const city=r=>`<b>${esc(r.city)}</b> <small class="ov-s">${esc(r.uf)}</small>`;
  const tables={
    lost:[['Cidade','RCA','Última venda','Dias sem venda','Média mensal 12m','Potencial'],r=>[city(r),esc(r.owner||'—'),ovDate(new Date(Date.parse(c.period.end)-r.lastDays*86400000).toISOString()),integer(r.lastDays),money(r.avg12,true),r.bov==null?'—':cdFmtBov(r.bov)+' cab.']],
    falling:[['Cidade','RCA','Faturamento','Ano anterior','Perda','Variação'],r=>[city(r),esc(r.owner||'—'),money(r.revenue,true),money(r.lastYear,true),money(r.lastYear-r.revenue,true),cdVar(r.growth)]],
    noSaleMonth:[['Cidade','RCA','Última venda','Dias sem venda','Média mensal 12m','Potencial'],r=>[city(r),esc(r.owner||'—'),r.lastDays==null?'—':ovDate(new Date(Date.parse(c.period.end)-r.lastDays*86400000).toISOString()),r.lastDays==null?'—':integer(r.lastDays),money(r.avg12,true),r.bov==null?'—':cdFmtBov(r.bov)+' cab.']],
    missingDept:[['Cidade','RCA','Compra','Não compra','Média mensal 12m',''],r=>[city(r),esc(r.owner||'—'),esc(r.deps.join(', ')),'<b class="r">'+esc(r.missing.join(', '))+'</b>',money(r.avg12,true),'']],
    cattle:[['Cidade','RCA','Rebanho','R$ por mil cab.','Faturamento',''],r=>[city(r),esc(r.owner||'—'),cdFmtBov(r.bov)+' cab.',r.perThousand==null?'—':money(r.perThousand,true),money(r.revenue,true),'']],
    outside:[['Cidade','Responsável','Vendeu','Valor','',''],r=>[city(r),esc(r.owner||'—'),esc(r.seller),money(r.value,true),'','']]
  };
  const [head,row]=tables[tab[0]];
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Oportunidades</p><p class="ov-s">só cidades da matriz de cobertura</p></div>
  <nav class="ct-tabs" aria-label="Oportunidades">${CD_OPPS.map(([key,l])=>`<button type="button" data-cd-opp="${key}" aria-pressed="${key===tab[0]}">${esc(l)} <b>${integer((c.opp[key]||[]).length)}</b></button>`).join('')}</nav>
  <p class="ov-s">${esc(tab[2])}</p>
  ${list.length?`<div class="ov-table-wrap"><table class="ov-table mp-table cd-opp-table"><thead><tr>${head.map((h,i)=>h?`<th data-sort-ready="1" class="${i>=3&&tab[0]!=='missingDept'?'num':''}">${esc(h)}</th>`:'').join('')}</tr></thead><tbody>${shown.map(r=>`<tr data-cd-city="${esc(r.key)}" class="cd-row">${row(r).map((v,i)=>head[i]?`<td class="${i>=3&&tab[0]!=='missingDept'?'num':''}">${v}</td>`:'').join('')}</tr>`).join('')}</tbody></table></div>${pdMore('cdOppMore',shown.length,list.length,20,'linhas')}`:'<p class="ov-s">Nada nesta lista.</p>'}
  ${tab[0]==='cattle'&&!c.kpis.hasHerd?'<p class="mp-warn">Esta lista depende do rebanho do IBGE, que ainda não foi carregado.</p>':''}`;
  $$('[data-cd-opp]').forEach(b=>b.onclick=()=>{CD.opp=b.dataset.cdOpp;CD.oppLimit=20;cdDrawOpp();});
  $$('#cdOpp [data-cd-city]').forEach(tr=>tr.onclick=()=>cdOpen(tr.dataset.cdCity,true));
  const more=$('#cdOppMore');if(more)more.onclick=()=>{CD.oppLimit+=20;cdDrawOpp();};
}
// ----- Mapa -----
const CD_GEO=new Map();
const CD_UF_CODES={RO:'11',AC:'12',AM:'13',RR:'14',PA:'15',AP:'16',TO:'17',MA:'21',PI:'22',CE:'23',RN:'24',PB:'25',PE:'26',AL:'27',SE:'28',BA:'29',MG:'31',ES:'32',RJ:'33',SP:'35',PR:'41',SC:'42',RS:'43',MS:'50',MT:'51',GO:'52',DF:'53'};
function cdBandLabels(q,n,fmt){return Array.from({length:n},(_,i)=>i===0?'até '+fmt(q[0]||0):i===n-1?'acima de '+fmt(q[n-2]||0):fmt(q[i-1]||0)+' a '+fmt(q[i]||0));}
function cdQuantiles(values,n){const v=values.filter(x=>x>0).sort((a,b)=>a-b);if(!v.length)return [];return Array.from({length:n-1},(_,i)=>v[Math.min(v.length-1,Math.floor(v.length*(i+1)/n))]);}
function cdScale(){
  const c=CD.p?.city,rows=c?.rows||[],mode=CD.mode;
  if(mode==='situation')return {color:r=>r?(!r.inTerritory&&!(r.revenue>0)?null:CD_SITUATION[r.situation][1]):null,legend:Object.values(CD_SITUATION).map(([l,col])=>[col,l]).concat([['#ffffff','Fora da matriz e sem venda']])};
  if(mode==='revenue'){const pal=['#dbe6f7','#a9c1ea','#6f95d6','#3d68b8','#1d3f86'],q=cdQuantiles(rows.map(r=>r.revenue),5);const band=v=>q.filter(x=>v>x).length;
    return {color:r=>!r||!(r.revenue>0)?'#eceff4':pal[band(r.revenue)],legend:[['#eceff4','Sem venda']].concat(q.length?(()=>{const l=cdBandLabels(q,pal.length,v=>money(v,true));return pal.map((col,i)=>[col,l[i]]);})():[]),note:'faixas com o mesmo número de cidades'};}
  if(mode==='growth'){const bins=[[-Infinity,-30,'#b2362f','queda de mais de 30%'],[-30,-CIDADES_FAIXA_ESTAVEL,'#f0a35e','queda de '+CIDADES_FAIXA_ESTAVEL+'% a 30%'],[-CIDADES_FAIXA_ESTAVEL,CIDADES_FAIXA_ESTAVEL,'#dfe5ee','estável (±'+CIDADES_FAIXA_ESTAVEL+'%)'],[CIDADES_FAIXA_ESTAVEL,30,'#86c9a5','alta de '+CIDADES_FAIXA_ESTAVEL+'% a 30%'],[30,Infinity,'#2a8a5c','alta de mais de 30%']];
    return {color:r=>{if(!r||(!(r.revenue>0)&&!(r.lastYear>0)))return r?.inTerritory?'#f4f5f8':null;if(r.growth==null)return '#2a8a5c';return bins.find(b=>r.growth>b[0]&&r.growth<=b[1])?.[2]||'#dfe5ee';},legend:bins.map(b=>[b[2],b[3]]).concat([['#f4f5f8','sem venda nos dois períodos']])};}
  if(mode==='coverage'){const bins=[[0,25,'#e8590c'],[25,50,'#f7b267'],[50,75,'#9fcfb3'],[75,101,'#2f9e6e']];
    return {color:r=>!r||r.coverage==null?(r?.inTerritory?'#eceff4':null):bins.find(b=>r.coverage>=b[0]&&r.coverage<b[1])?.[2],legend:[['#eceff4','sem clientes ativos'],[bins[0][2],'até 25%'],[bins[1][2],'25% a 50%'],[bins[2][2],'50% a 75%'],[bins[3][2],'75% ou mais']]};}
  if(mode==='potential'){const pal=['#f4ecd9','#e5cf9c','#cfa760','#a97a35','#6f4c1c'],q=cdQuantiles(rows.filter(r=>r.inTerritory).map(r=>r.bov||0),5);const band=v=>q.filter(x=>v>x).length;
    return {color:r=>!r||!(r.bov>0)?(r?.inTerritory?'#eceff4':null):pal[band(r.bov)],legend:[['#eceff4','sem dado do IBGE']].concat(q.length?(()=>{const l=cdBandLabels(q,pal.length,v=>cdFmtBov(v)+' cab.');return pal.map((col,i)=>[col,l[i]]);})():[]),note:'cabeças de gado (bovinos)'};}
  // Responsável: uma cor por RCA, ordenadas pela quantidade de cidades.
  const counts=new Map();rows.filter(r=>r.inTerritory&&r.owner).forEach(r=>counts.set(r.owner,(counts.get(r.owner)||0)+1));
  const owners=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR')).map(([o])=>o);
  const color=new Map(owners.map((o,i)=>[o,CD_OWNER_COLORS[i%CD_OWNER_COLORS.length]]));
  return {color:r=>!r||!r.inTerritory?null:!r.owner?'#d9dee8':color.get(r.owner),legend:owners.map(o=>[color.get(o),o+' ('+integer(counts.get(o))+')']).concat([['#d9dee8','Sem responsável']]),note:'número de cidades entre parênteses'};
}
function cdLegend(scale){
  const host=$('#cdLegend');if(!host)return;
  const sitKey=l=>CD.mode==='situation'?Object.keys(CD_SITUATION).find(k=>CD_SITUATION[k][0]===l):null;
  host.innerHTML=scale.legend.map(([col,l])=>{const k=sitKey(l);return k?`<button type="button" class="cd-leg-btn${CD.sit.includes(k)?' on':CD.sit.length?' dim':''}" data-cd-sit="${k}" aria-pressed="${CD.sit.includes(k)}"><i style="background:${col}"></i>${esc(l)}</button>`:`<span><i style="background:${col}"></i>${esc(l)}</span>`;}).join('')+(scale.note?`<small>${esc(scale.note)}</small>`:'')+(CD.mode==='situation'?'<small>clique numa situação para filtrar</small>':'');
  cdSitBind(host);
}
function cdPaintMap(){
  const layers=CD.layers||[],c=CD.p?.city;if(!c)return;
  const scale=cdScale(),byKey=new Map(c.rows.map(r=>[r.key,r]));
  for(const {layer,key,outside} of layers){if(outside){layer.setStyle({fillColor:'#ffffff',fillOpacity:.55,color:'#c9d0dc',weight:.4});continue;}const r=byKey.get(key),fill=scale.color(r),on=key===CD.pick,off=CD.sit.length&&fill&&!cdSitOk(r);layer.setStyle({fillColor:fill||'#ffffff',fillOpacity:off?.14:fill?.92:.6,color:on?'#0f1b3d':'#8b97ab',weight:on?2.6:.5});if(on)layer.bringToFront?.();}
  cdLegend(scale);
}
// Visão do supervisor: login de supervisor/RCA ou filtro de Supervisão/RCA escolhido. Aí o mapa mostra só as cidades do território dele.
function cdTerritoryOnly(c){
  const scoped=['SUPERVISOR','RCA'].includes(state.user?.perfil)||normalizeMulti(state.filters.supervisor).length>0||normalizeMulti(state.filters.rca).length>0;
  return scoped&&!!c?.rows?.some(r=>r.inTerritory);
}
// Nomes fixos das cidades (como no mapa da formação de cargas): primeiro a cidade aberta e as que vendem mais; os que não cabem sem sobrepor aparecem ao aproximar.
function cdMapLabels(map){
  const group=L.layerGroup().addTo(map);
  const draw=()=>{
    if(state.map!==map)return;
    group.clearLayers();
    const byKey=new Map((CD.p?.city?.rows||[]).map(r=>[r.key,r])),view=map.getBounds(),list=[];
    for(const {layer,key,name,outside} of CD.layers||[]){
      const r=byKey.get(key);if(outside||!r||!(r.inTerritory||r.revenue>0))continue;
      let center;try{center=layer.getBounds().getCenter();}catch{continue;}
      if(!view.contains(center))continue;
      list.push({center,name:name||r.city,value:r.revenue||0,on:key===CD.pick});
    }
    list.sort((a,b)=>Number(b.on)-Number(a.on)||b.value-a.value||a.name.localeCompare(b.name,'pt-BR'));
    const used=[];
    for(const c of list){
      const p=map.latLngToContainerPoint(c.center),w=Math.min(110,Math.max(36,c.name.length*5.4)),h=Math.ceil(c.name.length*5.4/w)*12+2;
      const box={l:p.x-w/2,r:p.x+w/2,t:p.y-h/2,b:p.y+h/2};
      if(used.some(o=>!(box.r+3<o.l||box.l-3>o.r||box.b+2<o.t||box.t-2>o.b)))continue;
      used.push(box);
      L.marker(c.center,{interactive:false,keyboard:false,icon:L.divIcon({className:'cd-map-label'+(c.on?' on':''),html:'<span>'+esc(c.name)+'</span>',iconSize:[w,h],iconAnchor:[w/2,h/2]})}).addTo(group);
    }
  };
  map.on('zoomend moveend',draw);
  CD.drawLabels=draw;
  draw();
}
async function cdRenderMap(){
  if(state.map){try{state.map.remove()}catch{}state.map=null;}
  const el=$('#cdMap'),c=CD.p?.city;if(!el||!c)return;
  try{await centralLeaflet();}catch(error){if(el.isConnected)el.textContent=error.message;return;}
  if(!el.isConnected)return;
  const map=L.map(el,{zoomControl:true,attributionControl:false,minZoom:4,maxZoom:11,scrollWheelZoom:false,preferCanvas:true,zoomSnap:.25});state.map=map;
  // Zoom só pelos botões ou com Ctrl + rolagem; rolagem comum desce a página.
  el.addEventListener('wheel',e=>{if(!e.ctrlKey)return;e.preventDefault();map.setZoom(map.getZoom()+(e.deltaY<0?.5:-.5));},{passive:false});
  const only=cdTerritoryOnly(c);
  const ufs=[...new Set(c.rows.filter(r=>only?r.inTerritory:(r.inTerritory||r.revenue>0)).map(r=>r.uf).filter(uf=>CD_UF_CODES[uf]))];
  const byKey=new Map(c.rows.map(r=>[r.key,r]));CD.layers=[];CD.drawLabels=null;const bounds=[];
  const key=(name,uf)=>aliasCity(name)+'|'+uf;
  for(const uf of ufs){
    try{
      if(!CD_GEO.has(uf)){const res=await fetch(`https://raw.githubusercontent.com/tbrugz/geodata-br/master/geojson/geojs-${CD_UF_CODES[uf]}-mun.json`);if(!res.ok)continue;CD_GEO.set(uf,await res.json());}
      if(!el.isConnected||state.map!==map)return;
      const nameOf=feat=>feat.properties?.name||feat.properties?.NOME||'';
      const layer=L.geoJSON(CD_GEO.get(uf),{renderer:L.canvas(),style:{weight:.5,color:'#8b97ab',fillColor:'#ffffff',fillOpacity:.6},onEachFeature:(feat,l)=>{
        const name=nameOf(feat),k=key(name,uf),r=byKey.get(k);
        CD.layers.push({layer:l,key:k,name});
        l.bindTooltip(`<b>${esc(r?.city||name)} · ${uf}</b>${r?(only&&!r.inTerritory?'<br>fora do território · '+(r.revenue>0?money(r.revenue,true):'sem venda'):'<br>'+money(r.revenue,true)+' · '+esc((CD_SITUATION[r.situation]||['—'])[0])):only?'<br>fora do território · sem venda':'<br>sem venda e fora da matriz'}`,{sticky:true});
        if(r)l.on('click',()=>{cdOpen(k,false);$$('.cd-row').forEach(x=>x.classList.toggle('on',x.dataset.cdCity===k));});
      }}).addTo(map);
      try{bounds.push(layer.getBounds());}catch{}
    }catch{}
  }
  const terr=CD.layers.filter(x=>byKey.get(x.key)?.inTerritory).map(x=>x.layer.getBounds?.()).filter(Boolean);
  if(only&&terr.length){
    // Fica só o bloco do território: municípios de fora que caem dentro dele continuam no mapa (sem cor, com o nome ao passar o mouse); o resto sai.
    let area=L.latLngBounds(terr[0].getSouthWest(),terr[0].getNorthEast());for(let i=1;i<terr.length;i++)area.extend(terr[i]);
    CD.layers=CD.layers.filter(x=>{if(byKey.get(x.key)?.inTerritory)return true;let inside=false;try{inside=area.contains(x.layer.getBounds().getCenter());}catch{}if(!inside){x.layer.remove();return false;}x.outside=true;return true;});
  }
  const fit=terr.length?terr:bounds;
  if(fit.length){let b=L.latLngBounds(fit[0].getSouthWest(),fit[0].getNorthEast());for(let i=1;i<fit.length;i++)b.extend(fit[i]);map.invalidateSize();map.fitBounds(b,{padding:[12,12]});CD.bounds=b;}
  cdPaintMap();
  cdMapLabels(map);
  const note=$('#cdMapNote');
  if(note){const n=c.rows.filter(r=>r.inTerritory).length,drawn=new Set(CD.layers.filter(x=>!x.outside).map(x=>x.key)).size;note.textContent=(only?'Mostrando só as cidades do território ('+integer(drawn)+(drawn<n?' de '+integer(n)+' localizadas no mapa':'')+'), com e sem venda. ':'')+'Aproxime para ver mais nomes. Rolar a página não dá zoom no mapa: use os botões + e − ou Ctrl + rolagem. Clique num município para abrir a ficha.';}
}
let centralLeafletPending=null;
function centralLeaflet() {
 if(window.L)return Promise.resolve();
 if(!centralLeafletPending)centralLeafletPending=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';script.integrity='sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH';
  script.crossOrigin='anonymous';
  script.onload=resolve;
  script.onerror=()=>{
   centralLeafletPending=null;
   script.remove();
   reject(new Error('Não foi possível carregar o mapa. Tente novamente.'));
  };
  document.head.append(script);
 });
 return centralLeafletPending;
}
// ===== Pedidos & Previsão (visual das páginas novas; sem imagem) =====
const PD_STATUS=[['PENDENTE','Pendente','pend'],['LIBERADO','Liberado','lib'],['BLOQUEADO','Bloqueado','blk']];
const PD_CLIENTS_PAGE=15,PD_ORDERS_PAGE=20,PD_CHASE_PAGE=10;
function pdDays(order){
  const d=order.firstDate||order.date;if(!d)return null;
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return Math.max(0,Math.floor((Date.parse(parts+'T12:00:00Z')-new Date(d).getTime())/86400000));
}
function pdDaysChip(days){if(days==null)return '—';return `<span class="pd-days ${days>30?'is-red':days>15?'is-yellow':''}">${integer(days)} ${days===1?'dia':'dias'}</span>`;}
function pdMore(id,shown,total,step,label){return shown<total?`<button type="button" class="pd-more" id="${id}">Carregar mais ${integer(Math.min(step,total-shown))} ${label} <small>· mostrando ${integer(shown)} de ${integer(total)}</small></button>`:(total>step?`<p class="pd-more-end">Mostrando todos os ${integer(total)} ${label}.</p>`:'');}

// Pedido → faturamento (histórico): vem pronto do Apps Script; só gerência e administração.
const PD_CONV={data:null,loading:null,error:''};
// Abre o histórico numa janela por cima da página (fecha no ✕, no Esc ou clicando fora).
function pdOpenConversion(){
  let d=$('#pdHistDialog');
  if(!d){d=document.createElement('dialog');d.id='pdHistDialog';d.className='pd-hist-dialog';d.innerHTML='<button type="button" class="pd-hist-close" aria-label="Fechar">✕</button><section class="pd-hist" id="pdHist"></section>';document.body.append(d);
    d.querySelector('.pd-hist-close').onclick=()=>d.close();d.addEventListener('click',e=>{if(e.target===d)d.close();});}
  d.showModal();pdLoadConversion();
}
function pdLoadConversion(){
  if(!['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil))return;
  if(PD_CONV.data){requestAnimationFrame(pdRenderConversion);return;}
  if(!PD_CONV.loading)PD_CONV.loading=api('/api/orderConversion').then(r=>{PD_CONV.data=r;PD_CONV.error='';}).catch(e=>{PD_CONV.error=e.message||String(e);}).finally(()=>{PD_CONV.loading=null;pdRenderConversion();});
  requestAnimationFrame(pdRenderConversion);
}
function pdRenderConversion(){
  const el=$('#pdHist');if(!el)return;
  if(!PD_CONV.data){el.innerHTML=`<div class="ov-head"><p class="ov-k">Pedido → faturamento · histórico</p></div><p class="ov-s">${PD_CONV.error?esc(PD_CONV.error):'Calculando pela base de vendas… (a primeira vez pode levar alguns segundos)'}</p>`;return;}
  const d=PD_CONV.data,s=d.summary||{},mm=k=>{const [y,m]=String(k).split('-');return MONTH_NAMES[Number(m)-1].slice(0,3)+'/'+y.slice(2);};
  const p=(v,t)=>t?v/t*100:null,turnBy=new Map((d.turns||[]).map(t=>[t.month,t]));
  const seg=(v,t,c,l)=>{const x=p(v,t);return x>0.05?`<i class="${c}" style="flex:${x}" title="${l}: ${pct(x)}"></i>`:'';};
  const rows=[...(d.months||[])].reverse().slice(0,24);
  el.innerHTML=`<div class="ov-head"><p class="ov-k">Pedido → faturamento · histórico</p><p class="ov-s">pela data do pedido · base de vendas</p></div>
  <div class="pd-hist-tiles">
    <div><span class="ov-s">Carteira na virada do mês</span><b>${pct(s.turnRate6)}</b><span class="ov-s">faturou no mês seguinte · média dos últimos ${integer((s.turnMonths||[]).length)} meses</span></div>
    <div><span class="ov-s">Faturado no mesmo mês do pedido</span><b>${pct(s.sameRate6)}</b><span class="ov-s">média dos últimos 6 meses fechados</span></div>
    <div><span class="ov-s">Cancelado</span><b>${pct(s.cancelRate6)}</b><span class="ov-s">do valor pedido · últimos 6 meses fechados</span></div>
  </div>
  <div class="pd-hist-legend"><span><i class="same"></i>mesmo mês</span><span><i class="next"></i>mês seguinte</span><span><i class="later"></i>2 meses ou mais</span><span><i class="open"></i>ainda em aberto</span><span><i class="cancel"></i>cancelado</span></div>
  <div class="ov-table-wrap"><table class="ov-table pd-hist-table"><thead><tr><th data-sort-ready="1">Mês do pedido</th><th data-sort-ready="1" class="num">Pedido</th><th data-sort-ready="1" class="bar">Para onde foi</th><th data-sort-ready="1" class="num">Mesmo mês</th><th data-sort-ready="1" class="num">Seguinte</th><th data-sort-ready="1" class="num">Depois</th><th data-sort-ready="1" class="num">Em aberto</th><th data-sort-ready="1" class="num">Cancelado</th><th data-sort-ready="1" class="num" title="Do que estava em aberto no último dia deste mês, quanto faturou no mês seguinte">Virada → seguinte</th></tr></thead><tbody>${rows.map(r=>{const t=turnBy.get(r.month);return `<tr><td><b>${esc(mm(r.month))}</b>${r.running?' <span class="ov-s">em andamento</span>':''}</td><td class="num">${money(r.ordered,true)}</td><td class="bar"><div class="pd-hist-bar">${seg(r.same,r.ordered,'same','Mesmo mês')}${seg(r.next,r.ordered,'next','Mês seguinte')}${seg(r.later,r.ordered,'later','2 meses ou mais')}${seg(r.open,r.ordered,'open','Em aberto')}${seg(r.cancelled,r.ordered,'cancel','Cancelado')}</div></td><td class="num">${pct(p(r.same,r.ordered))}</td><td class="num">${pct(p(r.next,r.ordered))}</td><td class="num">${pct(p(r.later,r.ordered))}</td><td class="num">${pct(p(r.open,r.ordered))}</td><td class="num">${pct(p(r.cancelled,r.ordered))}</td><td class="num"><b>${t&&t.open?pct(t.rate):'—'}</b></td></tr>`;}).join('')}</tbody></table></div>
  <p class="ov-s">Mês do pedido pela data inicial do pedido. "Virada → seguinte": do que estava em aberto no último dia do mês (inclusive pedidos antigos), quanto foi faturado no mês seguinte. A base não guarda a data do cancelamento; pedidos cancelados contam como carteira só na virada do mês em que foram feitos. Não inclui pedidos substituídos na importação.</p>`;
}
function renderOrders(p){
  state.orderPayload=p;ovEnsureTopTools();
  const label=$('#activeMenuLabel');if(label)label.textContent='Pedidos & Previsão';
  const ex=p.extras||{},rows=p.orders||[],byStatus=new Map((p.byStatus||[]).map(x=>[x.status,x]));
  const cut=$('#ovCutoff');if(cut)cut.innerHTML='Atualização: <b>'+esc(ex.updatedAt?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(ex.updatedAt)):ovDate(ex.latest))+'</b>';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  if(!rows.some(x=>orderClientCode(x)===state.selectedOrderClient))state.selectedOrderClient='';
  if(!rows.some(x=>x.key===state.selectedOrderKey))state.selectedOrderKey='';
  state.orderClientLimit=PD_CLIENTS_PAGE;state.orderRowLimit=PD_ORDERS_PAGE;state.orderChaseLimit=PD_CHASE_PAGE;
  const total=Number(p.totalOpenValue??0),count=Number(p.totalOpenCount??rows.length);
  const aging=ex.aging||[],maxCount=Math.max(1,...aging.map(a=>a.count));
  const old=aging.filter(a=>a.min>=16),oldCount=old.reduce((s,a)=>s+a.count,0),oldValue=old.reduce((s,a)=>s+a.value,0);
  const conv=ex.conversion,options=ex.supervisorOptions||[],selected=normalizeMulti(state.filters.supervisor);
  const checked=name=>selected.length?selected.includes(name):!tvDefaultOut(name);
  const sup=options.length?`<details class="tv-sup" id="tvSupervisors"><summary>Supervisão: ${esc(tvSupervisorSummary(options))} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões</legend>${options.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${checked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)} ped.</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details>`:'';
  $('#content').className='pd-report';
  $('#content').innerHTML=`<div class="tv-toolbar">${sup}</div>
  <section class="ov-hero pd-hero" aria-label="Carteira de pedidos">
    <div class="pd-hero-grid">
      <div><p class="ov-k">Carteira total</p><p class="pd-hv-lg">${money(total,true)}</p><p class="ov-hs">${money(total)} · todas as posições, inclusive bloqueados</p></div>
      <div><p class="ov-k">Pedidos em aberto</p><p class="ov-hv">${integer(count)}</p><p class="ov-hs">${integer(byStatus.get('BLOQUEADO')?.count||0)} bloqueados</p></div>
      <div><p class="ov-k">Sobre o faturado</p><p class="ov-hv">${pct(p.shareRevenue)}</p><p class="ov-hs">carteira ÷ faturado no período</p></div>
      <div><p class="ov-k">${p.projMode==='closed'?'Mês encerrado · faturado final':'Projeção do mês'}</p><p class="ov-hv">${money(p.projected,true)}</p><p class="ov-hs">${pct(p.projectedAttainment)} da meta · ${p.projMode==='closed'?'o mês já virou, então os pedidos em aberto não entram mais na conta':p.projMode==='open'?'faturado pelo ritmo de dias úteis + 95% de todos os pedidos em aberto':'faturado pelo ritmo de dias úteis'}${p.paceDays?' ('+integer(p.paceDays.elapsed)+' de '+integer(p.paceDays.total)+' dias úteis)':''}</p>${p.direct!=null&&p.projMode!=='closed'?`<p class="ov-hs">${p.projMode==='open'?'Faturado + 95% da carteira':'Faturado + carteira liberável'}: ${money(p.direct,true)}</p>`:''}</div>
    </div>
    <p class="ov-hs pd-hero-note">${p.projMode==='closed'?'Os pedidos que continuam em aberto aparecem abaixo e contam para o mês atual.':'Mesma projeção da Visão Geral, da Visão equipes e de Gestão de Metas'+(p.projMode==='open'?' (chave “Projeção com pedidos em aberto” ligada).':'.')}</p>
  </section>
  <div class="ov-row">
    <section class="ov-card pd-positions"><div class="ov-head"><p class="ov-k">Posições</p><p class="ov-s">clique para filtrar clientes e pedidos</p></div>
      <div class="pd-split">${PD_STATUS.map(([s,,cls])=>{const v=Number(byStatus.get(s)?.value||0);return v>0?`<button type="button" class="${cls} order-position-choice" data-order-status="${s}" style="flex:${v}" aria-label="Filtrar ${s.toLowerCase()}"></button>`:'';}).join('')}</div>
      <div class="pd-status">${PD_STATUS.map(([s,label,cls])=>{const x=byStatus.get(s)||{value:0,count:0};return `<button type="button" class="pd-status-item order-position-choice" data-order-status="${s}" aria-pressed="false"><span class="ov-s"><i class="dot ${cls}"></i>${label}</span><b>${money(x.value,true)}</b><small>${orderCount(x.count)}</small></button>`;}).join('')}<button type="button" class="pd-status-item pd-status-all order-position-choice" data-order-status="" aria-pressed="false"><span class="ov-s">Todas</span><small>sem filtro de posição</small></button></div>
    </section>
    <section class="ov-card pd-aging"><div class="ov-head"><p class="ov-k">Idade dos pedidos</p><p class="ov-s">dias desde o lançamento · por pedido</p></div>
      <div class="pd-aging-rows">${aging.map(a=>`<div class="pd-aging-row ${a.min>=16?'is-old':''}"><span>${esc(a.label)}</span><div class="pd-aging-bar"><i style="width:${a.count/maxCount*100}%"></i></div><b>${orderCount(a.count)}</b><small>${money(a.value,true)}</small></div>`).join('')}</div>
      <p class="ov-s pd-note">${oldCount?`<b class="r">${orderCount(oldCount)} (${money(oldValue,true)}) parados há mais de 15 dias.</b>`:'Nenhum pedido parado há mais de 15 dias.'}</p>
    </section>
  </div>
  <section class="ov-card pd-chase" id="pdChase"></section>
  <section class="ov-card pd-conv"><div class="ov-head"><p class="ov-k">Pedido × faturamento</p>${['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil)?'<button type="button" class="pd-hist-open ov-noprint" onclick="pdOpenConversion()" title="Abre o histórico de quanto de cada mês virou faturamento e quando">▤ Histórico mês a mês</button>':''}</div>${conv?`<div class="pd-conv-row"><div><span class="ov-s">Pedidos lançados no período</span><b>${orderCount(conv.orders)}</b><small>${money(conv.entered,true)}</small></div><div><span class="ov-s">Já faturados</span><b>${orderCount(conv.billedOrders)}</b><small>${money(conv.billed,true)}</small></div><div><span class="ov-s">Conversão</span><b class="${conv.rate>=80?'g':conv.rate>=50?'y':'r'}">${pct(conv.rate)}</b><small>do valor pedido já virou nota</small></div></div><p class="ov-s pd-note">"Já faturados" conta só os pedidos lançados neste período que viraram nota; por isso é menor que o faturado total do mês, que inclui pedidos lançados antes.</p>`:'<p class="ov-s">Disponível quando há entradas diárias de pedidos no período (dois meses mais recentes).</p>'}</section>
  <section class="ov-card pd-sups"><div class="ov-head"><p class="ov-k">Pedidos em aberto por supervisão</p><p class="ov-s">valor parado em carteira por posição</p></div>
    <div class="ov-table-wrap"><table class="ov-table pd-table"><thead><tr><th data-sort-ready="1">Supervisão</th><th data-sort-ready="1">Pedidos</th><th data-sort-ready="1">Em aberto</th><th data-sort-ready="1">Liberado</th><th data-sort-ready="1">Pendente</th><th data-sort-ready="1">Bloqueado</th><th data-sort-ready="1">% bloqueado</th></tr></thead><tbody>${(ex.bySupervisor||[]).map(s=>`<tr${xfAttr('supervisor',s.name)}><td><b>${esc(s.name)}</b></td><td>${integer(s.orders)}</td><td><b>${money(s.value,true)}</b></td><td>${money(s.released,true)}</td><td>${money(s.pending,true)}</td><td>${money(s.blocked,true)}</td><td>${pct(s.value?s.blocked/s.value*100:0)}</td></tr>`).join('')||'<tr><td colspan="7">Nenhum pedido neste recorte.</td></tr>'}</tbody></table></div>
  </section>
  <div class="order-explorer pd-explorer">
    <section class="ov-card order-clients-panel"><div class="ov-head"><p class="ov-k">Clientes</p><p id="orderClientFilterNote" class="ov-s"></p></div>
      <input id="orderClientSearch" class="order-client-search" type="search" placeholder="Buscar nome ou código do cliente" autocomplete="off" aria-label="Buscar cliente">
      <button id="allOrderClients" class="order-client-all" type="button">Todos os clientes</button>
      <div id="orderClientList" class="order-client-list"></div>
    </section>
    <section class="ov-card order-detail-panel"><div class="ov-head"><p class="ov-k" id="orderClientTitle">Todos os clientes</p><p id="orderDetailNote" class="ov-s"></p></div>
      <div id="clientOrders"></div>
      <div id="orderLineDetails" class="order-line-details"></div>
    </section>
  </div>
  <p class="ov-s pd-foot">Motivo do bloqueio: a base de pedidos não traz essa informação. Saldo de estoque: ainda não vem na integração e aparece como “não informado”.</p>`;
  $('#orderClientSearch').value=state.orderClientQuery||'';
  $('#orderClientSearch').oninput=e=>{state.orderClientQuery=e.target.value;state.orderClientLimit=PD_CLIENTS_PAGE;state.orderRowLimit=PD_ORDERS_PAGE;updateOrderExplorer();};
  $('#allOrderClients').onclick=()=>{state.selectedOrderClient='';state.selectedOrderKey='';state.orderClientQuery='';$('#orderClientSearch').value='';state.orderClientLimit=PD_CLIENTS_PAGE;state.orderRowLimit=PD_ORDERS_PAGE;updateOrderExplorer();};
  $$('.order-position-choice').forEach(b=>b.onclick=()=>{const s=b.dataset.orderStatus;state.selectedOrderStatus=s===''||state.selectedOrderStatus===s?'':s;state.selectedOrderClient='';state.selectedOrderKey='';state.orderClientLimit=PD_CLIENTS_PAGE;state.orderRowLimit=PD_ORDERS_PAGE;updateOrderExplorer();});
  bindTeamsSupervisors();
  pdDrawChase();
  updateOrderExplorer();
}
function pdDrawChase(){
  const list=state.orderPayload?.extras?.chase||[],shown=list.slice(0,state.orderChaseLimit||PD_CHASE_PAGE),host=$('#pdChase');if(!host)return;
  const label={PENDENTE:'Pendente',LIBERADO:'Liberado',BLOQUEADO:'Bloqueado'},cls={PENDENTE:'pending',LIBERADO:'released',BLOQUEADO:'blocked'};
  host.innerHTML=`<div class="ov-head"><p class="ov-k">Pedidos para cobrar · ${integer(list.length)}</p><p class="ov-s">bloqueados e parados há mais de 15 dias · do mais antigo para o mais novo</p></div>${list.length?`<div class="ov-table-wrap"><table class="ov-table pd-table"><thead><tr><th data-sort-ready="1">Pedido</th><th data-sort-ready="1">Cliente</th><th data-sort-ready="1">RCA</th><th data-sort-ready="1">Supervisor</th><th data-sort-ready="1">Posição</th><th data-sort-ready="1">Dias parado</th><th data-sort-ready="1">Valor</th></tr></thead><tbody>${shown.map(o=>`<tr><td>${esc(o.order||'—')}</td><td><b>${esc(o.clientName||'—')}</b></td><td${o.rca!=null||o.rcaName?xfAttr('rca',o.rca??o.rcaName,o.rcaName):''}>${esc(o.rcaName||'—')}</td><td${o.supervisor?xfAttr('supervisor',o.supervisor):''}>${esc(o.supervisor||'—')}</td><td><span class="order-status ${cls[o.status]||''}">${esc(label[o.status]||o.status)}</span></td><td>${pdDaysChip(o.days)}</td><td><b>${money(o.value,true)}</b></td></tr>`).join('')}</tbody></table></div>${pdMore('pdChaseMore',shown.length,list.length,PD_CHASE_PAGE,'pedidos')}`:'<p class="ov-s">Nenhum pedido bloqueado ou parado há mais de 15 dias neste recorte.</p>'}`;
  const more=$('#pdChaseMore');if(more)more.onclick=()=>{state.orderChaseLimit=(state.orderChaseLimit||PD_CHASE_PAGE)+PD_CHASE_PAGE;pdDrawChase();};
}
function orderClientCode(order){return String(order.client??'')||'__sem_cliente'}
function orderCount(count){return `${integer(count)} ${Number(count)===1?'pedido':'pedidos'}`}
function orderExplorerData(){
  const rows=(state.orderPayload?.orders||[]).filter(x=>!state.selectedOrderStatus||x.status===state.selectedOrderStatus),query=normalize(state.orderClientQuery),groups=new Map();
  rows.forEach(order=>{
    const code=orderClientCode(order);
    if(!groups.has(code))groups.set(code,{code,labelCode:String(order.client??''),name:order.clientName||'Cliente sem cadastro · '+String(order.client??'—'),orders:[],value:0});
    const group=groups.get(code);group.orders.push(order);group.value+=Number(order.value)||0;
  });
  // Clientes com mais valor em carteira primeiro; sem cadastro também aparecem.
  const clients=[...groups.values()].sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name,'pt-BR'));
  const visible=clients.filter(x=>!query||normalize(x.name).includes(query)||normalize(x.labelCode).includes(query));
  const selected=visible.find(x=>x.code===state.selectedOrderClient);
  const orders=(selected?selected.orders:visible.flatMap(x=>x.orders)).slice().sort((a,b)=>(pdDays(b)??-1)-(pdDays(a)??-1));
  return {clients,visible,selected,orders,value:orders.reduce((sum,x)=>sum+Number(x.value||0),0)};
}
function updateOrderExplorer(){
  const {visible,selected,orders,value}=orderExplorerData();
  if(!selected)state.selectedOrderClient='';
  if(!orders.some(x=>x.key===state.selectedOrderKey))state.selectedOrderKey='';
  const statusLabel={PENDENTE:'Pendente',LIBERADO:'Liberado',BLOQUEADO:'Bloqueado'},statusClass={PENDENTE:'pending',LIBERADO:'released',BLOQUEADO:'blocked'};
  const position=state.selectedOrderStatus?statusLabel[state.selectedOrderStatus]||state.selectedOrderStatus:'Todas as posições';
  $$('.order-position-choice').forEach(b=>{const active=b.dataset.orderStatus===(state.selectedOrderStatus||'');b.classList.toggle('selected',active);b.setAttribute('aria-pressed',String(active));});
  const clientLimit=state.orderClientLimit||PD_CLIENTS_PAGE,rowLimit=state.orderRowLimit||PD_ORDERS_PAGE;
  $('#orderClientFilterNote').textContent=`${integer(visible.length)} ${visible.length===1?'cliente':'clientes'} · ${position}`;
  $('#allOrderClients').classList.toggle('selected',!selected&&!state.orderClientQuery);
  $('#orderClientList').innerHTML=(visible.length?visible.slice(0,clientLimit).map(x=>`<button type="button" class="order-client-choice ${selected?.code===x.code?'selected':''}" data-client="${esc(x.code)}" aria-pressed="${selected?.code===x.code}"><span><strong>${esc(x.name)}</strong><small>Cód. ${esc(x.labelCode||'—')} · ${orderCount(x.orders.length)}</small></span><b>${money(x.value,true)}</b></button>`).join(''):'<div class="empty">Nenhum cliente corresponde aos filtros.</div>')+pdMore('pdClientsMore',Math.min(clientLimit,visible.length),visible.length,PD_CLIENTS_PAGE,'clientes');
  $$('.order-client-choice').forEach(b=>b.onclick=()=>{state.selectedOrderClient=state.selectedOrderClient===b.dataset.client?'':b.dataset.client;state.selectedOrderKey='';state.orderRowLimit=PD_ORDERS_PAGE;updateOrderExplorer();});
  const cm=$('#pdClientsMore');if(cm)cm.onclick=()=>{state.orderClientLimit=clientLimit+PD_CLIENTS_PAGE;updateOrderExplorer();};
  $('#orderClientTitle').textContent=selected?.name||(state.orderClientQuery?'Clientes da busca':'Todos os clientes');
  $('#orderDetailNote').textContent=`${position} · ${orderCount(orders.length)} · ${money(value,true)} · mais antigos primeiro · clique no pedido para ver os itens`;
  const shown=orders.slice(0,rowLimit);
  $('#clientOrders').innerHTML=orders.length?`<div class="table-wrap order-table-wrap"><table class="order-table order-browser-table pd-orders"><thead><tr><th data-sort-ready="1">Pedido</th><th data-sort-ready="1">Cliente</th><th data-sort-ready="1">Posição</th><th data-sort-ready="1">Lançado</th><th data-sort-ready="1">Dias em aberto</th><th data-sort-ready="1">RCA</th><th data-sort-ready="1">Supervisor</th><th data-sort-ready="1">Itens</th><th data-sort-ready="1" class="align-right">Valor</th></tr></thead><tbody>${shown.map(x=>`<tr class="order-select-row ${state.selectedOrderKey===x.key?'selected':''}"><td data-label="Pedido"><button type="button" class="order-open" data-order="${esc(x.key)}" aria-label="Ver itens do pedido ${esc(x.order||'sem número')}" aria-expanded="${state.selectedOrderKey===x.key}">${esc(x.order||'—')} <span aria-hidden="true">↗</span></button></td><td data-label="Cliente" class="order-customer-cell"><strong>${esc(x.clientName||'Cliente sem cadastro · '+(x.client??'—'))}</strong><small class="item-code">Cód. ${esc(x.client??'—')}</small></td><td data-label="Posição"><span class="order-status ${statusClass[x.status]||''}">${esc(statusLabel[x.status]||x.status)}</span></td><td data-label="Lançado">${fmtDate(x.firstDate||x.date)}</td><td data-label="Dias em aberto">${pdDaysChip(pdDays(x))}</td><td data-label="RCA"${x.rca!=null||x.rcaName?xfAttr('rca',x.rca??x.rcaName,x.rcaName):''}>${esc(x.rcaName||x.rca||'—')}</td><td data-label="Supervisor"${x.supervisor?xfAttr('supervisor',x.supervisor):''}>${esc(x.supervisor||'—')}</td><td data-label="Itens">${integer(x.lines||x.items?.length||0)}</td><td data-label="Valor" class="align-right"><strong>${money(x.value,true)}</strong></td></tr>`).join('')}</tbody></table></div>${pdMore('pdOrdersMore',shown.length,orders.length,PD_ORDERS_PAGE,'pedidos')}`:'<div class="empty">Nenhum pedido corresponde aos filtros selecionados.</div>';
  const om=$('#pdOrdersMore');if(om)om.onclick=()=>{state.orderRowLimit=rowLimit+PD_ORDERS_PAGE;updateOrderExplorer();};
  $$('.order-open').forEach(b=>b.onclick=()=>{state.selectedOrderKey=state.selectedOrderKey===b.dataset.order?'':b.dataset.order;updateOrderExplorer();if(state.selectedOrderKey)$('#orderLineDetails').scrollIntoView({behavior:'smooth',block:'nearest'});});
  const order=orders.find(x=>x.key===state.selectedOrderKey);
  $('#orderLineDetails').innerHTML=order?`<div class="order-lines-heading"><div><h3>Itens do pedido ${esc(order.order||'')}</h3><span>${esc(order.clientName||order.client||'Cliente sem identificação')} · ${esc(order.department||'')}</span></div><span class="order-status ${statusClass[order.status]||''}">${esc(statusLabel[order.status]||order.status)}</span></div><div class="table-wrap"><table><thead><tr><th>Produto</th><th class="align-right">Quantidade</th><th>Estoque</th><th class="align-right">Valor do item</th></tr></thead><tbody>${(order.items||[]).map(item=>`<tr><td><strong>${esc(item.productName||'Produto sem descrição')}</strong><small class="item-code">${item.product!=null?'Cód. '+esc(item.product):''}</small></td><td class="align-right">${item.quantity?dec(item.quantity):'—'}</td><td>${item.stock==null?'<span class="stock-unknown">Não informado</span>':item.stock>0?`<span class="stock-available">${dec(item.stock)} disponível</span>`:'<span class="stock-missing">Sem estoque</span>'}</td><td class="align-right">${money(item.value,true)}</td></tr>`).join('')||'<tr><td colspan="4" class="muted">A base não contém o detalhamento dos itens deste pedido.</td></tr>'}</tbody></table></div>`:'<div class="order-lines-empty">Clique no número de um pedido para ver os itens.</div>';
}
// ===== Gestão de Metas (visual das páginas novas) =====
const MT={p:null,sort:'revenue',dir:-1,ctx:new Map(),loading:null,error:''};
const MT_IND=[
  ['revenue','Faturamento',v=>money(v,true),'faturado no mês'],
  ['clients','Positivação',v=>integer(v),'clientes principais que compraram'],
  ['coverage','Cobertura',v=>pct(v),'positivados ÷ ativos da carteira'],
  ['mix','Mix por cliente',v=>dec(v),'produtos diferentes por cliente principal'],
  ['margin','Margem',v=>pct(v),'lucro ÷ faturamento'],
  ['ticket','Venda média',v=>money(v,true),'faturamento ÷ clientes principais']
];
function mtMonthKey(){
  const now=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit'}).format(new Date()).slice(0,7);
  const y=/^20\d{2}$/.test(String(state.filters.year))?Number(state.filters.year):Number(now.slice(0,4));
  const m=/^([1-9]|1[0-2])$/.test(String(state.filters.month))?Number(state.filters.month):filterSeveralMonths()?Math.max(...filterMonthsPicked()):(y===Number(now.slice(0,4))?Number(now.slice(5,7)):12);
  return {selected:y+'-'+String(m).padStart(2,'0'),current:now};
}
function mtFilters(){
  const f={excludeRcaNames:TV_FORA_DA_PAGINA};
  if(!normalizeMulti(state.filters.supervisor).length)f.excludeSupervisors=TV_SUPERVISOES_FORA_POR_PADRAO;
  return f;
}
// Calendário do mês (dias úteis e feriados), metas dos indicadores e margem: buscados uma vez por mês.
function mtEnsureContext(){
  const {selected,current}=mtMonthKey();
  if(MT.ctx.has(selected)&&MT.ctx.has(current))return Promise.resolve(true);
  if(!MT.loading){
    const months=[...new Set([selected,current])].filter(x=>!MT.ctx.has(x));
    MT.loading=Promise.all([api('/api/metasContext',{body:JSON.stringify({month:months[0],months})}).catch(e=>({error:e?.message||String(e)})),
      Promise.all(months.map(m=>api('/api/productsView',{body:JSON.stringify({month:m})}).catch(()=>null)))]).then(([c,prods])=>{
        months.forEach((m,i)=>MT.ctx.set(m,{...c,calendar:c.calendars?.[m]||(m===months[0]?c.calendar:null),products:prods[i]}));
      }).finally(()=>{MT.loading=null;});
  }
  return MT.loading.then(()=>false);
}
function mtContext(){
  const {selected,current}=mtMonthKey(),c=MT.ctx.get(selected)||{},cur=MT.ctx.get(current)||{};
  MT.error=c.error||'';
  return {calendar:c.calendar||null,calendarCurrent:cur.calendar||null,goals:c.goals||cur.goals||[],goalsTab:!!(c.goalsTab||cur.goalsTab),goalsError:c.goalsError||'',products:c.products||null};
}
function mtTone(p){return p==null?'':p>=100?'g':p>=90?'y':'r';}
function mtCell(row,k,fmt,running){
  const v=row.values[k],g=row.goals[k];
  if(k==='margin'&&!MT.p.goals.canMargin)return '<span class="ov-s">—</span>';
  if(v==null)return '<span class="ov-s">—</span>';
  if(g==null)return `<b>${fmt(v)}</b>`;
  const att=v/g*100,proj=k==='revenue'&&running&&row.projected.revenue!=null?row.projected.revenue/g*100:null,wo=k==='revenue'&&running&&row.raw?.open>0?(v+row.raw.open)/g*100:null;
  return `<b>${fmt(v)}</b><small class="mt-att ${mtTone(proj??att)}">${pct(att)}${wo!=null?' · c/ aberto '+pct(wo):''}${proj!=null?' · proj. '+pct(proj):''}</small><small class="ov-s">meta ${fmt(g)}</small>`;
}
function mtMonthName(m){return MONTH_NAMES[m-1]||'';}
function mtPeriod(months){
  if(!months.length)return '';
  const contiguous=months.every((m,i)=>!i||m===months[i-1]+1);
  return contiguous?(months.length===1?mtMonthName(months[0]):mtMonthName(months[0])+' a '+mtMonthName(months.at(-1))):months.map(mtMonthName).join(', ');
}
function renderMetas(p){
  MT.p=p;const g=p.goals;ovEnsureTopTools();
  const label=$('#activeMenuLabel');if(label)label.textContent='Gestão de Metas';
  const mt=$('#ovMarginToggle');if(mt)mt.hidden=true;
  const cut=$('#ovCutoff');if(cut)cut.innerHTML='Corte dos dados: <b>'+esc(ovDate(g?.latest))+'</b>';
  $('#content').className='mt-report';
  if(!g){$('#content').innerHTML=`<section class="ov-card"><p class="ov-s">${esc(MT.error||'Carregando metas, calendário e margem…')}</p></section>`;return;}
  const c=g.company,mName=mtMonthName(g.month)+'/'+String(g.year).slice(2);
  const sOpts=g.supervisorOptions||[],sSel=normalizeMulti(state.filters.supervisor),sChecked=n=>sSel.length?sSel.includes(n):!tvDefaultOut(n);
  const rca=normalizeMulti(state.filters.rca);
  const sup=`<details class="tv-sup" id="tvSupervisors"><summary>Supervisão: ${esc(tvSupervisorSummary(sOpts))} <span aria-hidden="true">▾</span></summary><div class="tv-sup-menu"><fieldset><legend class="sr-only">Supervisões</legend>${sOpts.map(o=>`<label><input type="checkbox" data-teams-supervisor="${esc(o.name)}" ${sChecked(o.name)?'checked':''}><span>${esc(o.name)}</span><small>${integer(o.count)} RCAs</small></label>`).join('')}</fieldset><div class="tv-sup-actions"><button type="button" id="teamsSelectAll">Marcar todas</button><button type="button" id="teamsClearSupervisors">Limpar</button><span id="teamsSelectionNote" aria-live="polite"></span><button type="button" class="primary" id="teamsApplySupervisors">Aplicar</button></div></div></details>`;
  const rcaSel=`<label class="mt-rca">RCA <select id="mtRca"><option value="">Todos</option>${g.rcaOptions.map(r=>`<option value="${esc(r.code)}" ${rca.length===1&&rca[0]===r.code?'selected':''}>${esc(r.name)}</option>`).join('')}${rca.length>1?'<option value="__multi" selected>Vários (Mais filtros)</option>':''}</select></label>`;
  const days=g.calendar?(g.calendar.closed?'mês encerrado':g.calendar.future?'mês futuro':integer(g.calendar.remainingToday??g.calendar.remaining)+' dias úteis até o fim do mês'):'';
  const heroBlock=([k,l,fmt,sub])=>{
    if(k==='margin'&&!g.canMargin)return '';
    const v=c.values[k],goal=c.goals[k],att=goal!=null&&v!=null?v/goal*100:null,proj=k==='revenue'&&g.running&&c.projected.revenue!=null&&goal?c.projected.revenue/goal*100:null,wo=k==='revenue'&&g.running&&c.raw?.open>0&&goal?(v+c.raw.open)/goal*100:null;
    return `<div class="mt-hb ${k==='revenue'?'is-main':''}"><p class="ov-k">${esc(l)}</p><p class="${k==='revenue'?'mt-hv-lg':'ov-hv'}">${v==null?'—':fmt(v)}</p>${goal!=null?`<p class="ov-hs">meta ${fmt(goal)} · <b class="mt-att ${mtTone(proj??att)}">${pct(att)}</b>${wo!=null?' · com aberto '+pct(wo):''}${proj!=null?' · projeção '+pct(proj):''}</p>`:`<p class="ov-hs mt-nogoal">sem meta</p>`}<p class="ov-hs">${esc(sub)}</p></div>`;
  };
  const acc=g.acc,period=mtPeriod(acc.months);
  $('#content').innerHTML=`<div class="tv-toolbar mt-toolbar">${sup}${rcaSel}<span class="ov-s mt-period">${esc(mName)}${g.running?' até dia '+g.cutDay+' · '+esc(days):''}${g.fallback?' · “Todos os meses”: mostrando o mês mais recente':filterSeveralMonths()?' · com vários meses marcados, esta tela mostra o último deles':''}</span></div>
  ${MT.error?`<p class="mp-warn">${esc(MT.error)}</p>`:''}${MT.pending?'<p class="ov-s mt-loading">Carregando dias úteis, metas dos indicadores e margem do Apps Script… os números aparecem aqui assim que chegarem.</p>':''}
  <section class="ov-hero mt-hero" aria-label="Metas do mês">
    <div class="mt-hero-grid">${MT_IND.map(heroBlock).join('')}</div>
    <p class="ov-hs mt-hero-note">${integer(c.count)} RCAs ativos · sem Cecé${normalizeMulti(state.filters.supervisor).length?'':' · sem Balcão Rebanho'} · cores: verde ≥ 100%, amarelo 90% a 99,9%, vermelho &lt; 90%${g.running?' (no mês em andamento, o faturamento é colorido pela projeção: '+(g.projOpen?'faturado + 95% dos pedidos em aberto':'ritmo de dias úteis')+')':''}.</p>
  </section>
  <section class="ov-card mt-panel"><div class="ov-head"><p class="ov-k">Painel por RCA · ${esc(mName)}</p><p class="ov-s">clique no título da coluna para ordenar · com meta, mostra o % atingido; sem meta, só o realizado</p></div><div class="ov-table-wrap" id="mtTable"></div></section>
  <section class="ov-card mt-acc"><div class="ov-head"><p class="ov-k">Acumulado ${esc(String(g.year))} · só meses com meta</p><p class="ov-s">${period?esc(period)+(acc.includesRunning?' (mês atual até hoje)':''):'nenhum mês com meta cadastrada'}</p></div>
    ${acc.meta?`<div class="mt-acc-row"><div><span class="ov-s">Meta</span><b>${money(acc.meta,true)}</b></div><div><span class="ov-s">Faturado</span><b>${money(acc.revenue,true)}</b></div><div><span class="ov-s">Atingido</span><b class="mt-att ${mtTone(acc.attainment)}">${pct(acc.attainment)}</b></div><div><span class="ov-s">Falta</span><b>${acc.missing>0?money(acc.missing,true):'Meta batida'}</b></div>${acc.projected!=null?`<div><span class="ov-s">Projeção do período</span><b class="mt-att ${mtTone(acc.projectedAttainment)}">${pct(acc.projectedAttainment)}</b><small>${money(acc.projected,true)}</small></div>`:''}</div>`:'<p class="ov-s">Sem meta de faturamento cadastrada neste ano para o recorte.</p>'}
  </section>
  <section class="ov-card mt-chart-card"><div class="ov-head"><p class="ov-k">Faturamento mês a mês · ${esc(String(g.year))}</p><p class="ov-s">barras: faturado · linha: meta · % atingido em cima de cada mês</p></div><div class="mt-chart"><canvas id="mtMonthly" role="img" aria-label="Faturamento e meta por mês"></canvas></div></section>
  <div class="mt-two">
    <section class="ov-card"><div class="ov-head"><p class="ov-k">Por supervisão</p><p class="ov-s">${esc(period||'sem meses com meta')}</p></div>${mtGroupTable(g.supAcc,'Supervisão','supervisor')}</section>
    <section class="ov-card"><div class="ov-head"><p class="ov-k">Por departamento</p><p class="ov-s">${esc(period||'sem meses com meta')}</p></div>${mtGroupTable(g.depAcc,'Departamento','department')}</section>
  </div>
  <span data-capture-end></span>
  <details class="ov-card cd-check ov-noprint"><summary>Conferência do cadastro</summary>
    <div class="mt-check">
      <div><p class="cd-card-k">RCAs ativos sem meta em ${esc(mName)} · ${integer(g.check.noMeta.length)}</p><p class="ov-s">${g.check.noMeta.length?g.check.noMeta.map(r=>esc(r.name)+' ('+esc(r.supervisor)+')').join(' · '):'Todos têm meta.'}</p></div>
      <div><p class="cd-card-k">Metas lançadas para RCAs fora da equipe · ${integer(g.check.outside.length)}</p><p class="ov-s">${g.check.outside.length?g.check.outside.map(o=>esc(o.name)+' · '+esc(mtMonthName(o.month))+' · '+money(o.value,true)).join(' · '):'Nenhuma.'}</p></div>
      <div><p class="cd-card-k">Meses sem meta de faturamento em ${esc(String(g.year))}</p><p class="ov-s">${g.check.monthsNoMeta.length?g.check.monthsNoMeta.map(mtMonthName).join(', '):'Nenhum.'}</p></div>
      <div><p class="cd-card-k">Indicadores sem meta em ${esc(mName)}</p><p class="ov-s">${g.check.indicatorsNoGoal.length?g.check.indicatorsNoGoal.map(k=>MT_IND.find(x=>x[0]===k)[1]).join(', '):'Todos têm meta.'}</p></div>
      <div><p class="cd-card-k">Aba METAS_INDICADORES</p><p class="ov-s">${g.check.goalsError?esc(g.check.goalsError):g.check.goalsTab?integer(g.check.goalsCount)+' metas cadastradas. Percentuais em número inteiro: 60 = 60%.':'Ainda não existe na planilha auxiliar.'}</p>${!g.check.goalsTab&&state.user?.perfil==='ADMIN'?'<button type="button" class="btn secondary small" id="mtCreateTab">Criar aba METAS_INDICADORES</button>':''}<span id="mtCheckNote" class="ov-s" aria-live="polite"></span></div>
    </div>
  </details>`;
  bindTeamsSupervisors();
  $('#mtRca').onchange=e=>{const v=e.target.value;if(v==='__multi')return;state.filters.rca=v?[v]:[];syncUiFromFilters();queryPage();};
  const ct=$('#mtCreateTab');if(ct)ct.onclick=async e=>{e.currentTarget.disabled=true;$('#mtCheckNote').textContent='Criando…';try{await api('/api/createIndicatorGoalsTab',{method:'POST'});$('#mtCheckNote').textContent='Aba criada, só com os títulos e a linha de instruções.';MT.ctx.clear();}catch(err){$('#mtCheckNote').textContent='Não foi possível: '+(err?.message||err);}};
  mtDrawTable();mtDrawChart();
}
function mtGroupTable(rows,label,key=''){
  return `<div class="ov-table-wrap"><table class="ov-table mp-table mt-group"><thead><tr><th data-sort-ready="1">${esc(label)}</th><th data-sort-ready="1" class="num">Meta</th><th data-sort-ready="1" class="num">Faturado</th><th data-sort-ready="1" class="num">Atingido</th><th data-sort-ready="1" class="num">Falta</th></tr></thead><tbody>${rows.map(r=>`<tr${key?xfAttr(key,r.name):''}><td><b>${esc(r.name)}</b></td><td class="num">${r.meta?money(r.meta,true):'<span class="ov-s">sem meta</span>'}</td><td class="num">${money(r.revenue,true)}</td><td class="num">${r.attainment==null?'—':`<b class="mt-att ${mtTone(r.attainment)}">${pct(r.attainment)}</b>`}</td><td class="num">${r.missing==null?'—':r.missing>0?money(r.missing,true):'Meta batida'}</td></tr>`).join('')||'<tr><td colspan="5">Nada neste recorte.</td></tr>'}</tbody></table></div>`;
}
function mtDrawTable(){
  const g=MT.p?.goals,host=$('#mtTable');if(!g||!host)return;
  const inds=MT_IND.filter(([k])=>k!=='margin'||g.canMargin);
  const val=(r,k)=>k==='name'||k==='supervisor'?r[k]:r.values[k];
  const rows=g.rows.slice().sort((a,b)=>{const x=val(a,MT.sort),y=val(b,MT.sort);if(typeof x==='string'||typeof y==='string')return String(x??'').localeCompare(String(y??''),'pt-BR')*MT.dir;return ((x??-Infinity)-(y??-Infinity))*MT.dir;});
  const head=[['name','RCA'],['supervisor','Supervisão'],...inds.map(([k,l])=>[k,l])];
  const line=(r,cls,first,second,a1='',a2='')=>`<tr class="${cls}"><td${a1}>${first}</td><td class="ov-s"${a2}>${second}</td>${inds.map(([k,,fmt])=>`<td class="num mt-cell">${mtCell(r,k,fmt,g.running)}</td>`).join('')}</tr>`;
  host.innerHTML=`<table class="ov-table mp-table mt-table"><thead><tr>${head.map(([k,l],i)=>`<th data-sort-ready="1" class="${i>1?'num':''}"><button type="button" class="ct-sort ${MT.sort===k?'on':''}" data-mt-sort="${k}">${esc(l)}${MT.sort===k?(MT.dir<0?' ▼':' ▲'):''}</button></th>`).join('')}</tr></thead>
  <tbody>${rows.map(r=>line(r,'','<b>'+esc(r.name)+'</b>',esc(r.supervisor),xfAttr('rca',r.code??r.rca??r.name,r.name),xfAttr('supervisor',r.supervisor))).join('')||`<tr><td colspan="${head.length}">Nenhum RCA ativo neste recorte.</td></tr>`}</tbody>
  <tfoot>${g.sups.map(s=>line(s,'mt-sup','<b>Total '+esc(s.name)+'</b>',integer(s.count)+' RCAs',xfAttr('supervisor',s.name))).join('')}${line(g.company,'mt-co','<b>Empresa</b>',integer(g.company.count)+' RCAs')}</tfoot></table>`;
  $$('[data-mt-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.mtSort;if(MT.sort===k)MT.dir*=-1;else{MT.sort=k;MT.dir=k==='name'||k==='supervisor'?1:-1;}mtDrawTable();});
}
// Mês em andamento com a chave ligada: barra empilhada = faturado + 95% em aberto + projeção pelo ritmo.
function mtOpenStack(g,data){
  const c=g.company,i=data.findIndex(x=>x.running);if(!g.projOpen||i<0||!c)return [];
  const open=Number(c.raw?.open)||0,rest=Math.max(0,(Number(c.projected?.revenue)||0)-(Number(data[i].revenue)||0)-open);
  const at=v=>data.map((_,j)=>j===i?v:null);
  return [{type:'bar',label:'+ 95% em aberto',data:at(open),backgroundColor:'#9db9ff',borderRadius:6,order:2,stack:'r'},{type:'bar',label:'Projeção pelo ritmo',data:at(rest),backgroundColor:'#dfe6f3',borderRadius:6,order:2,stack:'r'}];
}
function mtDrawChart(){
  const g=MT.p?.goals,canvas=$('#mtMonthly');if(!g||!canvas)return;
  const data=g.monthly,labels=data.map(x=>MONTH_NAMES[x.month-1].slice(0,3)+(x.running?'*':''));
  const top={id:'mtTop',afterDatasetsDraw(ch){
    const ctx=ch.ctx,bars=ch.getDatasetMeta(0),line=ch.getDatasetMeta(ch.data.datasets.findIndex(d=>d.label==='Meta'));ctx.save();ctx.textAlign='center';ctx.textBaseline='bottom';
    const stackTop=i=>Math.min(...ch.data.datasets.map((d,k)=>d.type==='bar'?ch.getDatasetMeta(k).data[i]?.y??Infinity:Infinity));
    data.forEach((x,i)=>{if(x.future)return;const b=bars.data[i],l=line.data[i];const yTop=Math.min(stackTop(i),x.meta!=null&&l?l.y:Infinity)-6;
      if(x.attainment!=null){ctx.font='700 11px Inter,system-ui,sans-serif';ctx.fillStyle=x.attainment>=100?'#1f8a5b':x.attainment>=90?'#9a6b00':'#c2453f';ctx.fillText(pct(x.attainment),b.x,yTop);}
      else if(x.revenue!=null){ctx.font='600 10px Inter,system-ui,sans-serif';ctx.fillStyle='#5b6785';ctx.fillText('sem meta',b.x,yTop);}});
    ctx.restore();}};
  chart(canvas,'bar',{labels,datasets:[
    {type:'bar',label:'Faturado',data:data.map(x=>x.revenue),backgroundColor:data.map(x=>x.running?'#7f97cf':'#14275c'),borderRadius:6,order:2,stack:'r'},
    ...mtOpenStack(g,data),
    {type:'line',label:'Meta',data:data.map(x=>x.meta),borderColor:'#e0731e',backgroundColor:'#e0731e',borderWidth:3,pointRadius:4,pointHoverRadius:6,spanGaps:false,tension:0,order:1,stack:'meta'}
  ]},{xf:{key:'month',values:data.map(x=>g.year+'-'+x.month)},layout:{padding:{top:22}},plugins:{legend:{display:true,position:'top',align:'start',labels:{boxWidth:10,usePointStyle:true,font:{size:11}}},tooltip:{callbacks:{label:ctx=>`${ctx.dataset.label}: ${ctx.raw==null?'sem meta':money(ctx.raw,true)}`}}},
    scales:{x:{stacked:true,grid:{display:false},border:{display:false},ticks:{color:'#5b6785',font:{size:11}}},y:{stacked:true,beginAtZero:true,grace:'12%',grid:{color:'#EEF0F5'},border:{display:false},ticks:{color:'#7A8294',font:{size:10},callback:v=>money(v,true)}}}},[top]);
}

bootstrap();


const COVERAGE_DEPARTMENTS=[
  {value:'Nutrição',field:'nutrition',route:'nutritionRoute'},
  {value:'Saúde Animal',field:'animalHealth',route:'animalHealthRoute'},
  {value:'Aves',field:'poultry',route:''},
  {value:'Suínos',field:'swine',route:''}
];
const COVERAGE_COLORS=['#3157B7','#159A88','#CE6B34','#7652B7','#C54868','#3F82B8','#8A7A26','#437B55','#BD4B2C','#5D6FBA','#A5418B','#327C91','#8B5C3B','#526A39','#8463A8','#A34E5B','#2F8F70','#586179'];
function xmlEscape(value){return String(value||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]});}
function normCoverage(value){return normalize(value).replace(/\s+/g,' ');}
function coverageRcaKey(name){return normalize(String(name||'')).replace(/\s*\/\s*/g,' / ').replace(/\s+/g,' ')}
function coverageRcaOptions(rows,department){
  const groups=new Map();
  rows.forEach(row=>{const name=coverageAssignment(row,department);if(!name)return;const key=coverageRcaKey(name);if(!groups.has(key))groups.set(key,new Map());const variants=groups.get(key);variants.set(name,(variants.get(name)||0)+1)});
  return [...groups.entries()].map(([key,variants])=>({key,label:[...variants.entries()].sort((a,b)=>b[1]-a[1])[0][0]})).sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));
}
function coverageAssignment(row,department){
  const def=COVERAGE_DEPARTMENTS.find(x=>x.value===department)||COVERAGE_DEPARTMENTS[0];
  return String(row?.[def.field]||'').trim();
}
function coveragePending(row,department){
  const status=String(row?.status||'').trim().toUpperCase();
  const person=coverageAssignment(row,department);
  if(!person||person.indexOf('/')>=0)return true;
  if(status==='CONFERIDO')return false;
  const note=String(row?.notes||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  const departmentLabels=['NUTRIÇÃO','SAÚDE ANIMAL','AVES','SUÍNOS'];
  const scopedDepartments=departmentLabels.filter(label=>note.includes(normalize(label)+' —'));
  if(scopedDepartments.length)return scopedDepartments.some(label=>normalize(label)===normalize(department));
  return true;
}
function coverageFilteredRows(){
  const rows=state.coverage?.cities||[],f=state.coverageFilters;
  f.uf=normalizeMulti(state.filters.uf);
  return rows.filter(row=>{
    const selectedUfs=normalizeMulti(f.uf);if(selectedUfs.length&&!selectedUfs.includes(row.uf))return false;
    if(f.rca!=='Todos'&&coverageRcaKey(coverageAssignment(row,f.department))!==f.rca)return false;
    if(state.filters.city!=='Todos'&&aliasCity(state.filters.city)!==aliasCity(row.city))return false;
    const region=(state.dimensions?.geography||[]).find(g=>g.uf===row.uf&&aliasCity(g.city)===aliasCity(row.city))?.region;
    if(state.filters.region!=='Todos'&&normalize(region)!==normalize(state.filters.region))return false;
    const pending=coveragePending(row,f.department);
    if(f.status==='Conferidas'&&pending)return false;
    if(f.status==='Pendentes'&&!pending)return false;
    return true;
  });
}
function coverageRowMap(rows,department){
  const map=new Map();
  rows.forEach(row=>map.set(aliasCity(row.city)+'|'+row.uf,row));
  return map;
}
async function renderCoverageView(p={}){
  if(p.area)state.areaPayload=p.area;
  const cities=state.coverage?.cities||[],f=state.coverageFilters;
  $('#content').innerHTML=
    '<div class="city-view-switch" role="group" aria-label="Visualização de cidades"><button type="button" data-city-view="sales">Faturamento</button><button type="button" class="active" data-city-view="coverage">Cobertura territorial</button></div>'+
    '<div class="coverage-heading"><div><h2>Análise de área e cobertura</h2><p>Explore o território de cada RCA e acompanhe as vendas dos municípios da área.</p></div><div class="coverage-downloads"><button id="coverageRefresh" class="btn secondary small">Atualizar matriz</button><button id="coveragePng" class="btn primary small">Baixar PNG</button><button id="coverageSvg" class="btn secondary small">Baixar SVG</button></div></div>'+
    '<div class="coverage-controls panel">'+
      '<label>Linha comercial<select id="coverageDepartment">'+COVERAGE_DEPARTMENTS.map(x=>'<option value="'+esc(x.value)+'" '+(f.department===x.value?'selected':'')+'>'+esc(x.value)+'</option>').join('')+'</select></label>'+

      '<label>RCA<select id="coverageRca"><option value="Todos">Todos os RCAs</option></select></label>'+
      '<label>Situação<select id="coverageStatus"><option value="Todas" '+(f.status==='Todas'?'selected':'')+'>Todas</option><option value="Conferidas" '+(f.status==='Conferidas'?'selected':'')+'>Conferidas</option><option value="Pendentes" '+(f.status==='Pendentes'?'selected':'')+'>Pendentes</option></select></label>'+
    '</div>'+
    '<div id="coverageLoad" class="coverage-load '+(state.coverage?'hidden':'')+'">Carregando matriz de cobertura…</div>'+
    '<div id="coverageError" class="coverage-error hidden"></div>'+
    '<div class="panel area-scope-panel"><label>Indicadores da área<select id="areaScope"><option value="nutrition">Linha Nutrição</option><option value="commercial">Comercial, exceto Saúde</option><option value="health">Saúde Animal</option><option value="all">Todos os departamentos</option></select></label><p>O RCA define o território pela matriz atual. Os indicadores somam as vendas das cidades, realizadas por qualquer vendedor autorizado no seu acesso. Ano e mês seguem o período do topo.</p></div>'+
    '<div id="coverageStats" class="coverage-stats"></div>'+
    '<div class="grid coverage-layout"><div class="panel coverage-map-panel"><div class="panel-title-row"><div><h2>Mapa por município</h2><div class="panel-sub">Clique em um município para conferir responsável e rota.</div></div><span id="coverageBaseDate" class="badge"></span></div><div id="coverageMap"></div></div>'+
    '<div class="panel coverage-side"><div class="panel-title-row"><div><h2>Legenda da cobertura</h2><div class="panel-sub">Cada cor identifica um RCA nesta linha.</div></div></div><div id="coverageLegend" class="coverage-legend"></div><div class="coverage-detail" id="coverageDetail"></div></div></div>'+
    '<div id="areaAnalysis"></div>'+
    '<div class="coverage-footnote">Fonte: matriz de cobertura comercial no Google Drive. Cidades sem responsável ou com situação diferente de “Conferido” são exibidas como pendentes.</div>';
  $$('.city-view-switch button').forEach(b=>b.addEventListener('click',()=>{state.cityView=b.dataset.cityView;queryPage()}));
  $('#areaScope').value=state.areaScope;
  $('#areaScope').addEventListener('change',e=>{state.areaScope=e.target.value;queryPage()});
  $('#coverageDepartment').addEventListener('change',e=>{f.department=e.target.value;f.rca='Todos';state.coverageSelection=null;state.areaCity='';queryPage()});
  $('#coverageRca').addEventListener('change',e=>{f.rca=e.target.value;state.coverageSelection=null;state.areaCity='';queryPage()});
  $('#coverageStatus').addEventListener('change',e=>{f.status=e.target.value;state.coverageSelection=null;state.areaCity='';queryPage()});
  $('#coverageRefresh').addEventListener('click',async e=>{const button=e.currentTarget;button.disabled=true;button.textContent='Atualizando…';try{state.coverage=await api('/api/coverage',{method:'POST',body:JSON.stringify({force:true})});state.coverageSelection=null;state.areaCity='';queryPage()}catch(error){const box=$('#coverageError');if(box){box.textContent='Não foi possível atualizar a matriz: '+(error?.message||String(error));box.classList.remove('hidden')}}finally{if(button.isConnected){button.disabled=false;button.textContent='Atualizar matriz'}}});
  $('#coveragePng').addEventListener('click',()=>downloadCoverageMap('png'));
  $('#coverageSvg').addEventListener('click',()=>downloadCoverageMap('svg'));
  if(!state.coverage){
    api('/api/coverage').then(data=>{
      state.coverage=data;
      $('#coverageLoad')?.classList.add('hidden');
      queryPage();
    }).catch(error=>{
      const box=$('#coverageError');
      if(box){box.textContent='Não foi possível ler a matriz de cobertura: '+(error?.message||String(error));box.classList.remove('hidden')}
      $('#coverageLoad')?.classList.add('hidden');
    });
    return;
  }
  mountCoverageFilters(true);
  renderCoverageResults();
}
function renderCoverageResults(){
  const cities=state.coverage?.cities||[],f=state.coverageFilters;
  const allowed=coverageFilteredRows(),def=COVERAGE_DEPARTMENTS.find(x=>x.value===f.department)||COVERAGE_DEPARTMENTS[0];
  const rcas=coverageRcaOptions(cities,f.department);
  const rcaEl=$('#coverageRca');
  rcaEl.innerHTML='<option value="Todos">Todos os RCAs</option>'+rcas.map(x=>'<option value="'+esc(x.key)+'" '+(f.rca===x.key?'selected':'')+'>'+esc(x.label)+'</option>').join('');
  const pendingCount=allowed.filter(x=>coveragePending(x,f.department)).length;
  const coveredCount=allowed.length-pendingCount;
  const uniqueRcas=new Set(allowed.map(x=>coverageRcaKey(coverageAssignment(x,f.department))).filter(Boolean));
  $('#coverageStats').innerHTML=
    '<div class="coverage-stat"><span>Municípios no recorte</span><strong>'+integer(allowed.length)+'</strong></div>'+
    '<div class="coverage-stat"><span>Conferidos</span><strong>'+integer(coveredCount)+'</strong></div>'+
    '<div class="coverage-stat pending"><span>Em revisão / sem responsável</span><strong>'+integer(pendingCount)+'</strong></div>'+
    '<div class="coverage-stat"><span>RCAs na linha</span><strong>'+integer(uniqueRcas.size)+'</strong></div>';
  $('#coverageBaseDate').textContent=state.coverage.updatedAt?'Base '+fmtDate(state.coverage.updatedAt):'Matriz comercial';
  const palette=new Map(rcas.map((item,index)=>[item.key,COVERAGE_COLORS[index%COVERAGE_COLORS.length]]));
  const counts=new Map();
  allowed.forEach(row=>{
    const name=coveragePending(row,f.department)?'Em revisão / sem responsável':coverageAssignment(row,f.department);
    const key=name.startsWith('Em revisão')?'__pending__':coverageRcaKey(name),entry=counts.get(key)||{name:name,count:0};entry.count++;counts.set(key,entry);
  });
  const legend=[...counts.entries()].sort((a,b)=>a[1].name.startsWith('Em revisão')?1:b[1].name.startsWith('Em revisão')?-1:a[1].name.localeCompare(b[1].name,'pt-BR'));
  $('#coverageLegend').innerHTML=legend.map(([key,item])=>'<div class="coverage-legend-row"><span class="coverage-swatch" style="background:'+ (key==='__pending__'?'#E4A33A':palette.get(key)||'#9AA3B5')+'"></span><strong>'+esc(item.name)+'</strong><span>'+integer(item.count)+'</span></div>').join('')||'<div class="empty">Nenhuma cidade neste recorte.</div>';
  Array.from(document.querySelectorAll('#coverageLegend .coverage-legend-row')).forEach((el,index)=>{const key=legend[index][0];el.tabIndex=0;el.setAttribute('role','button');el.setAttribute('aria-label','Filtrar território: '+legend[index][1].name);const pick=()=>{if(key==='__pending__')f.status=f.status==='Pendentes'?'Todas':'Pendentes';else{f.rca=f.rca===key?'Todos':key;f.status='Todas'}state.areaCity='';state.coverageSelection=null;queryPage()};el.onclick=pick;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick()}};});
  renderCoverageDetail();
  renderAreaAnalysis(state.areaPayload);
  applyPageLook('coverage',{rows:allowed});
  loadCoverageMap(allowed,palette,def);
}
function renderCoverageDetail(){
  const box=$('#coverageDetail'),row=state.coverageSelection;
  if(!box)return;
  if(!row){box.innerHTML='<div class="coverage-detail-empty"><span>⌖</span><strong>Selecione um município</strong><p>Confira os responsáveis e as rotas comerciais da cidade.</p></div>';return}
  box.innerHTML='<div class="coverage-detail-title"><span>'+esc(row.uf)+'</span><h3>'+esc(row.city)+'</h3></div>'+
    '<div class="coverage-detail-row"><span>Nutrição</span><strong>'+esc(row.nutrition||'Não definido')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Saúde Animal</span><strong>'+esc(row.animalHealth||'Não definido')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Aves</span><strong>'+esc(row.poultry||'—')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Suínos</span><strong>'+esc(row.swine||'—')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Rota comercial · Nutrição</span><strong>'+esc(row.nutritionRoute||'—')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Rota comercial · Saúde Animal</span><strong>'+esc(row.animalHealthRoute||'—')+'</strong></div>'+
    '<div class="coverage-detail-row"><span>Rota de entrega</span><strong>'+esc(row.deliveryRoute||'—')+'</strong></div>'+
    '<div class="coverage-detail-status '+(coveragePending(row,state.coverageFilters.department)?'pending':'')+'">'+esc(row.status||'Sem situação cadastrada')+'</div>'+
    (row.notes?'<p class="coverage-notes">'+esc(row.notes)+'</p>':'');
}
function coverageGeoFor(uf){
  if(state.coverageGeo[uf])return Promise.resolve(state.coverageGeo[uf]);
  const codes={RO:'11',AC:'12',AM:'13',RR:'14',PA:'15',AP:'16',TO:'17',MA:'21',PI:'22',CE:'23',RN:'24',PB:'25',PE:'26',AL:'27',SE:'28',BA:'29',MG:'31',ES:'32',RJ:'33',SP:'35',PR:'41',SC:'42',RS:'43',MS:'50',MT:'51',GO:'52',DF:'53'};
  if(!codes[uf])return Promise.reject(new Error('Estado sem geometria cadastrada: '+uf));
  return fetch('https://raw.githubusercontent.com/tbrugz/geodata-br/master/geojson/geojs-'+codes[uf]+'-mun.json')
    .then(res=>{if(!res.ok)throw new Error('Falha ao carregar o mapa de '+uf);return res.json()})
    .then(json=>{state.coverageGeo[uf]=json;return json});
}
async function loadCoverageMap(rows,palette,definition){
  const drawId=++state.coverageDrawId;
  $('#coverageError')?.classList.add('hidden');
  const el=$('#coverageMap');if(!el)return;
  if(state.map){try{state.map.remove()}catch{}state.map=null}
  const selectedUfs=normalizeMulti(state.coverageFilters.uf),ufs=selectedUfs.length?selectedUfs:[...new Set((state.coverage?.cities||[]).map(x=>x.uf))];
  $('#coverageMap').innerHTML='';
  const features=[];
  try{
    const [geos]=await Promise.all([Promise.all(ufs.map(uf=>coverageGeoFor(uf))),centralLeaflet()]);
    geos.forEach((geo,index)=>geo.features?.forEach(feature=>features.push({uf:ufs[index],feature})));
  }catch(error){
    const box=$('#coverageError');if(box){box.textContent=error?.message||String(error);box.classList.remove('hidden')}
    return;
  }
  if(drawId!==state.coverageDrawId||!document.body.contains(el))return;
  const byCity=coverageRowMap(rows,definition.value),allByCity=coverageRowMap(state.coverage?.cities||[],definition.value),featureUfs=new Map(features.map(item=>[item.feature,item.uf]));
  state.map=L.map(el,{zoomControl:true,attributionControl:false,minZoom:4,maxZoom:10,scrollWheelZoom:true}).setView([-7.3,-39.5],5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,opacity:.12}).addTo(state.map);
  const cityLabels=L.layerGroup();
  const layer=L.geoJSON({type:'FeatureCollection',features:features.map(x=>x.feature)},{
    style:feature=>{
      const name=feature.properties?.name||feature.properties?.NOME||'';
      const uf=feature.properties?.uf||feature.properties?.UF||'';
      const stateUf=featureUfs.get(feature)||uf;
      const key=aliasCity(name)+'|'+stateUf,row=allByCity.get(key),visible=byCity.get(key);
      const pending=row&&coveragePending(row,definition.value);
      const person=row?coverageAssignment(row,definition.value):'';
      const outside=!visible;
      return {color:pending?'#C08422':outside?'#D8DDE7':'#FFFFFF',weight:pending?1.1:.75,dashArray:pending?'3 3':null,fillColor:pending?'#E8E1D1':person?(palette.get(coverageRcaKey(person))||'#8993A8'):'#E7EAF0',fillOpacity:outside ? .2 : pending ? .78 : .88};
    },
    onEachFeature:(feature,leafletLayer)=>{
      const name=feature.properties?.name||feature.properties?.NOME||'';
      const uf=featureUfs.get(feature)||feature.properties?.uf||'';
      const key=aliasCity(name)+'|'+uf,row=allByCity.get(key),visible=byCity.get(key);
      const person=row?coverageAssignment(row,definition.value):'';
      const text='<b>'+esc(row?.city||name)+' - '+esc(uf)+'</b><br>'+esc(definition.value)+': '+esc(person||'Não definido')+'<br>Situação: '+esc(row?.status||'Sem registro na matriz');
      leafletLayer.bindTooltip(text,{sticky:true});
      if(visible&&row){
        const labelIcon=L.divIcon({className:'coverage-city-label-icon',html:'<span style="display:block;transform:translate(-50%,-50%);white-space:nowrap;background:rgba(255,255,255,.86);border:1px solid rgba(30,38,85,.28);border-radius:3px;padding:1px 3px;color:#1E2655;font:700 9px/1.1 Arial,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.2);pointer-events:none">'+esc(row.city||name)+'</span>',iconAnchor:[0,0]});
        L.marker(leafletLayer.getBounds().getCenter(),{icon:labelIcon,interactive:false,keyboard:false}).addTo(cityLabels);
      }
      if(row&&visible)leafletLayer.on('click',()=>{state.coverageSelection=row;state.areaCity=aliasCity(row.city)+'|'+row.uf;queryPage()});
    }
  }).addTo(state.map);
  const syncCityLabels=()=>{
    if(!state.map)return;
    const show=state.map.getZoom()>=9;
    if(show&&!state.map.hasLayer(cityLabels))cityLabels.addTo(state.map);
    else if(!show&&state.map.hasLayer(cityLabels))state.map.removeLayer(cityLabels);
  };
  state.map.on('zoomend',syncCityLabels);
  try{const focus=features.filter(item=>byCity.has(aliasCity(item.feature.properties?.name||item.feature.properties?.NOME||'')+'|'+item.uf));const bounds=focus.length?L.geoJSON({type:'FeatureCollection',features:focus.map(x=>x.feature)}).getBounds():layer.getBounds();state.map.fitBounds(bounds,{padding:[20,20],maxZoom:9})}catch{}
  syncCityLabels();
}
function coveragePath(geometry,project){
  const paths=[];
  const polygons=geometry?.type==='Polygon'?[geometry.coordinates]:geometry?.type==='MultiPolygon'?geometry.coordinates:[];
  polygons.forEach(poly=>poly.forEach(ring=>{
    let d='';
    ring.forEach((point,i)=>{const p=project(point[0],point[1]);d+=(i?'L':'M')+p[0].toFixed(2)+' '+p[1].toFixed(2)});
    paths.push(d+'Z');
  }));
  return paths.join(' ');
}
function coverageTextWidth(text,size){
  let width=0;
  for(const ch of Array.from(String(text||''))){
    if(/\s/.test(ch))width+=size*.3;
    else if(/[ilíIÍjJtf.,:;'’!|]/.test(ch))width+=size*.31;
    else if(/[MWÁÊÔQO@%]/.test(ch))width+=size*.82;
    else width+=size*.56;
  }
  return width;
}
function coverageWrapLabel(text,size,maxWidth){
  const words=String(text||'').trim().split(/\s+/).filter(Boolean),lines=[];
  let line='';
  const pushLongWord=word=>{
    let part='';
    for(const ch of Array.from(word)){
      if(part&&coverageTextWidth(part+ch,size)>maxWidth){lines.push(part);part=ch}
      else part+=ch;
    }
    return part;
  };
  words.forEach(word=>{
    if(coverageTextWidth(word,size)>maxWidth){
      if(line){lines.push(line);line=''}
      line=pushLongWord(word);
      return;
    }
    const candidate=line?line+' '+word:word;
    if(coverageTextWidth(candidate,size)<=maxWidth)line=candidate;
    else{if(line)lines.push(line);line=word}
  });
  if(line)lines.push(line);
  return lines;
}
function coverageFitLabel(text,radius,frameWidth){
  if(!(radius>0))return null;
  const label=String(text||'').replace(/\s+/g,' ').trim().toLocaleUpperCase('pt-BR');
  if(!label)return null;
  const widthAtOne=coverageTextWidth(label,1);
  const radiusSize=Math.max(.78,Math.min(5.4,radius*.34));
  const safeWidth=Math.max(1,Math.min(42,Number.isFinite(frameWidth)?frameWidth:42));
  const size=Math.max(.7,Math.min(radiusSize,safeWidth/Math.max(1,widthAtOne)));
  return{text:label,size};
}
function coverageRingContains(point,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[i],b=ring[j];
    if(((a[1]>point[1])!==(b[1]>point[1]))&&(point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0]))inside=!inside;
  }
  return inside;
}
function coveragePointSegmentDistance(point,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;
  return Math.hypot(point[0]-(a[0]+t*dx),point[1]-(a[1]+t*dy));
}
function coveragePolygonInteriorPoint(coordinates){
  const rings=(coordinates||[]).map(ring=>ring.map(point=>[point[0],point[1]]).filter(point=>Number.isFinite(point[0])&&Number.isFinite(point[1])));
  const outer=rings[0];if(!outer||outer.length<4)return null;
  const xs=outer.map(p=>p[0]),ys=outer.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys),width=maxX-minX,height=maxY-minY;
  if(!(width>0&&height>0))return null;
  const inside=point=>coverageRingContains(point,outer)&&!rings.slice(1).some(ring=>coverageRingContains(point,ring));
  const distance=point=>{
    if(!inside(point))return -1;
    let best=Infinity;
    rings.forEach(ring=>{for(let i=1;i<ring.length;i++)best=Math.min(best,coveragePointSegmentDistance(point,ring[i-1],ring[i]))});
    return best;
  };
  let best=null,bestDistance=-1;
  const centroidCandidate=(()=>{
    let area=0,cx=0,cy=0;
    for(let i=0,j=outer.length-1;i<outer.length;j=i++){
      const cross=outer[j][0]*outer[i][1]-outer[i][0]*outer[j][1];area+=cross;cx+=(outer[j][0]+outer[i][0])*cross;cy+=(outer[j][1]+outer[i][1])*cross;
    }
    if(Math.abs(area)<1e-12)return null;
    return[cx/(3*area),cy/(3*area)];
  })();
  [centroidCandidate,[(minX+maxX)/2,(minY+maxY)/2]].forEach(point=>{if(!point)return;const d=distance(point);if(d>bestDistance){best=point;bestDistance=d}});
  const divisions=20;
  for(let iy=0;iy<=divisions;iy++)for(let ix=0;ix<=divisions;ix++){
    const point=[minX+width*ix/divisions,minY+height*iy/divisions],d=distance(point);
    if(d>bestDistance){best=point;bestDistance=d}
  }
  if(!best||bestDistance<=0)return null;
  let step=Math.min(width,height)/divisions;
  for(let round=0;round<8;round++){
    step/=2;
    for(let iy=-1;iy<=1;iy++)for(let ix=-1;ix<=1;ix++){
      const point=[best[0]+ix*step,best[1]+iy*step];
      if(point[0]<minX||point[0]>maxX||point[1]<minY||point[1]>maxY)continue;
      const d=distance(point);
      if(d>bestDistance){best=point;bestDistance=d}
    }
  }
  return{point:best,radius:bestDistance};
}
function coverageGeometryInteriorPoint(geometry,project){
  const polygons=geometry?.type==='Polygon'?[geometry.coordinates]:geometry?.type==='MultiPolygon'?geometry.coordinates:[];
  let best=null;
  polygons.forEach(polygon=>{
    const projected=(polygon||[]).map(ring=>ring.map(point=>project(point[0],point[1])));
    const result=coveragePolygonInteriorPoint(projected);
    if(result&&(!best||result.radius>best.radius))best=result;
  });
  return best;
}
function buildCoverageSvg(){
  const f=state.coverageFilters,definition=COVERAGE_DEPARTMENTS.find(x=>x.value===f.department)||COVERAGE_DEPARTMENTS[0];
  const rows=coverageFilteredRows(),map=coverageRowMap(rows,definition.value),all=coverageRowMap(state.coverage?.cities||[],definition.value);
  const selectedUfs=normalizeMulti(f.uf),ufs=selectedUfs.length?selectedUfs:[...new Set((state.coverage?.cities||[]).map(x=>x.uf))];
  const features=[];
  ufs.forEach(uf=>state.coverageGeo[uf]?.features?.forEach(feature=>features.push({uf,feature})));
  const points=[];
  features.forEach(item=>{const g=item.feature.geometry;const polygons=g?.type==='Polygon'?[g.coordinates]:g?.type==='MultiPolygon'?g.coordinates:[];polygons.forEach(poly=>poly.forEach(ring=>ring.forEach(pt=>points.push([pt[0]*Math.cos(-7*Math.PI/180),pt[1]]))))});
  if(!points.length)throw new Error('O mapa ainda não está pronto para exportação.');
  const minX=Math.min(...points.map(p=>p[0])),maxX=Math.max(...points.map(p=>p[0])),minY=Math.min(...points.map(p=>p[1])),maxY=Math.max(...points.map(p=>p[1]));
  const W=1600,H=1120,mapBox={x:48,y:152,w:1050,h:910},legendX=1150,scale=Math.min(mapBox.w/(maxX-minX),mapBox.h/(maxY-minY));
  const project=(lon,lat)=>{const x=lon*Math.cos(-7*Math.PI/180),y=lat;return [mapBox.x+(x-minX)*scale,mapBox.y+(maxY-y)*scale]};
  const rcas=coverageRcaOptions(state.coverage?.cities||[],definition.value);
  const palette=new Map(rcas.map((item,index)=>[item.key,COVERAGE_COLORS[index%COVERAGE_COLORS.length]]));
  let shapes='',labels='';
  features.forEach(item=>{
    const feature=item.feature,name=feature.properties?.name||feature.properties?.NOME||'',row=all.get(aliasCity(name)+'|'+item.uf),visible=map.get(aliasCity(name)+'|'+item.uf),pending=row&&coveragePending(row,definition.value),person=row?coverageAssignment(row,definition.value):'';
    const fill=visible?(pending?'url(#pendingHatch)':(palette.get(coverageRcaKey(person))||'#8993A8')):'#EDF0F5';
    const stroke=pending?'#C08422':'#FFFFFF';
    shapes+='<path d="'+coveragePath(feature.geometry,project)+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+(pending?'1.2':'0.75')+'"><title>'+xmlEscape((row?.city||name)+' - '+item.uf+' · '+(person||'Sem responsável')+' · '+(row?.status||'Sem registro'))+'</title></path>';
    if(visible&&row){
      const label=String(row.city||name).replace(/\\s+/g,' ').trim(),anchor=coverageGeometryInteriorPoint(feature.geometry,project);
      const frameWidth=anchor?Math.max(1,Math.min(anchor.point[0]-8,W-8-anchor.point[0])):1;
      const layout=anchor&&coverageFitLabel(label,anchor.radius,frameWidth);
      if(layout){
        labels+='<text x="'+anchor.point[0].toFixed(2)+'" y="'+anchor.point[1].toFixed(2)+'" text-anchor="middle" dominant-baseline="central" fill="#244767" font-family="Arial,sans-serif" font-size="'+layout.size.toFixed(2)+'" font-weight="600" letter-spacing=".06" paint-order="stroke" stroke="#FFFFFF" stroke-width=".85" stroke-opacity=".92">'+xmlEscape(layout.text)+'</text>';
      }
    }
  });
  const visibleCounts=new Map();
  rows.forEach(row=>{const name=coveragePending(row,definition.value)?'Em revisão / sem responsável':coverageAssignment(row,definition.value),key=name.startsWith('Em revisão')?'__pending__':coverageRcaKey(name),entry=visibleCounts.get(key)||{name:name,count:0};entry.count++;visibleCounts.set(key,entry)});
  let legend='',y=185;
  [...visibleCounts.entries()].sort((a,b)=>a[1].name.startsWith('Em revisão')?1:b[1].name.startsWith('Em revisão')?-1:a[1].name.localeCompare(b[1].name,'pt-BR')).forEach(([key,item])=>{
    const color=key==='__pending__'?'url(#pendingHatch)':palette.get(key)||'#8993A8';
    legend+='<rect x="'+legendX+'" y="'+y+'" width="22" height="22" rx="5" fill="'+color+'" stroke="#D6DCE7"/><text x="'+(legendX+34)+'" y="'+(y+15)+'" class="legendText">'+xmlEscape(item.name)+'</text><text x="1530" y="'+(y+15)+'" class="legendCount">'+item.count+'</text>';y+=34;
  });
  if(!legend)legend='<text x="'+legendX+'" y="'+y+'" class="legendText">Nenhuma cidade neste recorte.</text>';
  const subtitle='Linha: '+f.department+'  ·  UF: '+(selectedUfs.length?selectedUfs.join(', '):'Todos')+'  ·  Situação: '+f.status;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><defs><pattern id="pendingHatch" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#F3E9D6"/><line x1="0" y1="0" x2="0" y2="8" stroke="#C08422" stroke-width="2"/></pattern></defs><rect width="100%" height="100%" fill="#FFFFFF"/><text x="48" y="58" class="title">Cobertura comercial por município</text><text x="48" y="94" class="subtitle">'+xmlEscape(subtitle)+'</text><text x="48" y="126" class="source">Dashboard de Supervisão Rebanho · Matriz de cobertura comercial</text>'+shapes+labels+'<line x1="1130" y1="145" x2="1130" y2="1075" stroke="#E4E8F0"/><text x="'+legendX+'" y="150" class="legendTitle">Legenda · '+xmlEscape(f.department)+'</text>'+legend+'<rect x="'+legendX+'" y="980" width="22" height="22" rx="5" fill="url(#pendingHatch)" stroke="#C08422"/><text x="'+(legendX+34)+'" y="995" class="legendText">Área em revisão / sem responsável</text><text x="'+legendX+'" y="1048" class="source">Municípios no recorte: '+rows.length+'</text><text x="48" y="1090" class="source">Rótulos horizontais em caixa alta; podem ultrapassar os limites municipais.</text><style>.title{font:700 34px Arial,sans-serif;fill:#1E2655}.subtitle{font:600 18px Arial,sans-serif;fill:#39425E}.source{font:13px Arial,sans-serif;fill:#747D90}.legendTitle{font:700 20px Arial,sans-serif;fill:#1E2655}.legendText{font:14px Arial,sans-serif;fill:#252C3E}.legendCount{font:700 13px Arial,sans-serif;fill:#606A80;text-anchor:end}</style></svg>';
}
function downloadCoverageMap(type){
  try{
    const svg=buildCoverageSvg(),blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    const suffix=state.coverageFilters.department.toLowerCase().replace(/\s+/g,'-');
    if(type==='svg'){a.href=url;a.download='cobertura-comercial-'+suffix+'-alta-resolucao.svg';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return}
    const image=new Image();
    image.onload=()=>{
      const canvas=document.createElement('canvas');canvas.width=6400;canvas.height=4480;
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx){URL.revokeObjectURL(url);throw new Error('Não foi possível preparar a imagem em alta resolução.')}
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
      canvas.toBlob(png=>{
        if(!png){URL.revokeObjectURL(url);throw new Error('Não foi possível gerar o PNG em alta resolução.')}
        const link=document.createElement('a');link.href=URL.createObjectURL(png);link.download='cobertura-comercial-'+suffix+'-6400x4480.png';link.click();
        setTimeout(()=>URL.revokeObjectURL(link.href),1000);URL.revokeObjectURL(url)
      },'image/png')
    };
    image.onerror=()=>{URL.revokeObjectURL(url);throw new Error('Não foi possível gerar a imagem PNG.')};image.src=url;
  }catch(error){alert(error?.message||String(error))}
}




async function generateDashboardTemporaryPassword() {
 const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 const password=hex(crypto.getRandomValues(new Uint8Array(16)));
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 const hash=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:100000},key,256);
 return {password,credential:{algorithm:'pbkdf2_sha256',iterations:100000,salt:hex(salt),hash:hex(new Uint8Array(hash))}};
}

function confirmDashboardPasswordReset(login) {
 return new Promise(resolve=>{
   const dialog=document.createElement('dialog');
   dialog.className='sac-dialog';
   dialog.setAttribute('aria-label','Confirmar senha provisória');
   dialog.innerHTML='<h2>Gerar senha provisória?</h2><p>Isso invalida a senha e as sessões atuais de <strong>'+
    esc(login)+'</strong>.</p><form method="dialog"><button class="secondary" value="cancelar" autofocus>Cancelar</button> '+
    '<button class="btn primary" value="gerar">Gerar senha provisória</button></form>';
   dialog.addEventListener('close',()=>{
     resolve(dialog.returnValue==='gerar');
     dialog.remove();
   },{once:true});
   document.body.append(dialog);
   dialog.showModal();
 });
}

function showDashboardTemporaryPassword(login,password,expiresAt) {
 const dialog=document.createElement('dialog');
 dialog.className='sac-dialog';
 dialog.setAttribute('aria-label','Senha provisória');
 const expiry=new Date(expiresAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
 dialog.innerHTML='<h2>Senha provisória</h2><p>Usuário <strong>'+esc(login)+'</strong> · válida até '+esc(expiry)+
  '</p><label>Senha provisória<input type="text" readonly autocomplete="off"></label>'+
  '<p>Copie e entregue a senha ao usuário. Ele deverá trocá-la no próximo acesso.</p>'+
  '<button type="button" class="btn primary">Copiar senha</button> <button type="button" class="secondary">Fechar</button><p role="status"></p>';
 const input=dialog.querySelector('input'),status=dialog.querySelector('[role=status]');
 input.value=password;
 const [copy,close]=dialog.querySelectorAll('button');
 copy.onclick=async ()=>{
   try{await navigator.clipboard.writeText(input.value);status.textContent='Senha copiada.';}
   catch{input.select();status.textContent='A senha está selecionada para copiar.';}
 };
 close.onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>dialog.remove(),{once:true});
 document.body.append(dialog);
 dialog.showModal();
}

function mountUserActivity(roles) {
  const panel = $('#userActivityPanel');
  const table = $('#userActivityRows', panel);
  const status = $('#userActivityStatus', panel);
  const refresh = $('#userActivityRefresh', panel);
  const recentOnly = $('#userActivityRecent', panel);
  const date = new Intl.DateTimeFormat('pt-BR', {
    timeZone:'America/Fortaleza', dateStyle:'short', timeStyle:'short'
  });
  const modules = {hub:'Seleção de área', commercial:'Comercial', logistics:'Logística', administration:'Administração'};
  let rows;
  function draw() {
    if (!rows) return;
    const visible = recentOnly.checked ? rows.filter(row => row.recent) : rows;
    table.innerHTML = visible.map(row => `<tr>
      <td><strong>${esc(row.name)}</strong><br><small>${esc(row.login)}</small></td>
      <td>${esc(roles[row.role] || row.role)}</td>
      <td><span class="user-activity-status ${row.recent?'recent':''}">${!row.enabled?'Conta inativa':row.recent?'Atividade recente':'Sem atividade recente'}</span></td>
      <td>${esc(modules[row.module] || '—')}</td>
      <td>${row.lastActivity ? date.format(row.lastActivity) : '—'}</td>
      <td>${row.lastLogin ? date.format(row.lastLogin) : '—'}</td>
    </tr>`).join('') || '<tr><td colspan="6">Nenhum usuário neste recorte.</td></tr>';
  }
  async function load() {
    if (!panel.isConnected || refresh.disabled) return;
    refresh.disabled = true;
    try {
      const data = await api('/api/userActivity');
      if (!panel.isConnected) return;
      rows = data.rows;
      const count = rows.filter(row => row.recent).length;
      status.textContent = `${count} com atividade nos últimos 5 min · atualizado às ${date.format(data.updatedAt).split(', ').at(-1)}`;
      draw();
    } catch (error) {
      status.textContent = rows ? 'Não foi possível atualizar. A lista exibe a última consulta.' : error.message;
    } finally {
      refresh.disabled = false;
    }
  }
  recentOnly.onchange = draw;
  refresh.onclick = load;
  const timer = setInterval(() => {
    if (!panel.isConnected) clearInterval(timer);
    else if (!document.hidden) load();
  }, 60000);
  load();
}

async function renderUsers(){
 if(state.user?.perfil!=='ADMIN')return;
 $('#content').innerHTML='<div class="panel">Carregando usuários…</div>';
 try{
 const data=await api('/api/users');if(state.page!=='users')return;
 const permissionLabels={sac:'SAC',formation:'Formação de Carga',agenda:'Agenda de Motoristas'};
 const roles={RCA:'RCA',SUPERVISOR:'Supervisor',GERENTE:'Gerente',DIRETOR:'Diretor',SAC:'SAC',INTERNO:'Interno',FORMACAO_CARGA:'Formação de Carga',ADMIN:'Administrador'};
 const permissionKeys=Object.keys(permissionLabels);
 const options=values=>values.map(x=>'<option value="'+esc(x.value)+'">'+esc(x.label)+'</option>').join('');
 $('#content').innerHTML=`<section class="panel user-activity-panel" id="userActivityPanel">
  <div class="panel-title-row"><div><h2>Atividade de acesso</h2><p>A presença é estimada pela comunicação da aba visível com a Central nos últimos 5 minutos.</p></div>
  <button type="button" class="secondary" id="userActivityRefresh">Atualizar</button></div>
  <label><input type="checkbox" id="userActivityRecent"> Só atividade recente</label>
  <p id="userActivityStatus" role="status">Carregando atividade…</p>
  <div class="table-wrap"><table><thead><tr><th>Nome / login</th><th>Perfil</th><th>Presença</th><th>Última área</th><th>Última atividade</th><th>Último login</th></tr></thead>
  <tbody id="userActivityRows"></tbody></table></div></section>
 <section class="panel" id="auditPanel"><div class="panel-title-row"><div><h2>Registro de ações</h2><p>Quem fez o quê e quando: usuários, senhas, publicações do BI, atualizações das bases e bloqueios de login. Guarda as 200 mais recentes.</p></div><button type="button" class="secondary" id="auditRefresh">Atualizar</button></div><div class="table-wrap" style="max-height:320px;overflow:auto"><table><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th></tr></thead><tbody id="auditRows"><tr><td colspan="4">Carregando…</td></tr></tbody></table></div></section>
 <div class="panel"><h2>Usuários da plataforma</h2><p>Somente administradores podem gerenciar acessos.</p><div style="overflow:auto"><table><thead><tr><th>Nome / login</th><th>Perfil</th><th>Área / acesso</th><th>Situação</th><th></th></tr></thead><tbody>${data.users.map(u=>`<tr><td>${esc(u.nome)}<br><small>${esc(u.login)}</small></td><td>${esc(roles[u.perfil]||u.perfil)}</td><td>${esc((u.areas||[]).map(a=>a==='commercial'?'Comercial':'Logística').join(' · '))}<br><small>${permissionKeys.filter(k=>u.permissions?.[k]?.view).map(k=>esc(permissionLabels[k]+(u.permissions[k].edit?' · edita':' · consulta'))).join('<br>')}</small></td><td>${u.ativo?'Ativo':'Inativo'}</td><td><button type="button" class="secondary" data-edit-user="${esc(u.login)}">Editar</button>${u.ativo&&u.login!==state.user.login?` <button type="button" class="secondary" data-issue-password="${esc(u.login)}">Gerar senha provisória</button>`:''}</td></tr>`).join('')}</tbody></table></div></div>
 <div class="panel" style="margin-top:16px"><h2 id="userFormTitle">Novo usuário</h2><form id="adminUserForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:14px">
 <label>Login<input name="login" required minlength="3" maxlength="100" autocomplete="off" style="width:100%;min-height:44px"></label>
 <label>Nome<input name="nome" required maxlength="120" style="width:100%;min-height:44px"></label>
 <label>Perfil<select name="perfil" style="width:100%;min-height:44px">${options(Object.entries(roles).map(([value,label])=>({value,label})))}</select></label>
 <fieldset class="user-area-fields"><legend>Áreas de acesso</legend><label><input type="checkbox" name="areaCommercial"> Comercial</label><label><input type="checkbox" name="areaLogistics"> Logística</label><small>Diretor e administrador têm acesso às duas áreas. As permissões abaixo definem o acesso a cada função da Logística.</small></fieldset>
 <fieldset class="user-log-scope"><legend>Recorte logístico</legend><label>Transportadoras<textarea name="carriers" placeholder="Uma por linha. Vazio: todas"></textarea></label><label>Vendedores<textarea name="sellers" placeholder="Nome exato na base, um por linha"></textarea></label><label>Regiões<textarea name="regions" placeholder="Nome exato na base, uma por linha"></textarea></label><small>Os recortes preenchidos são combinados. Supervisor de logística precisa ter pelo menos um recorte.</small></fieldset>
 <fieldset class="user-log-permissions"><legend>Permissões logísticas</legend>
 ${permissionKeys.map(k=>`<div><strong>${esc(permissionLabels[k])}</strong>
 <label><input type="checkbox" name="${k}View"> Visualizar</label><label><input type="checkbox" name="${k}Edit"> Editar</label></div>`).join('')}
 <small>Editar exige a permissão de visualizar.</small></fieldset>
 <div class="user-permission-note" id="userPermissionNote"></div>
 <label id="userRcaLabel">RCA<select name="cod_rca" style="width:100%;min-height:44px"><option value="">Selecione</option>${options(data.rcas.map(r=>({value:r.code,label:r.code+' · '+r.name})))}</select></label>
 <label id="userSupervisorLabel">Supervisão<select name="supervisor" style="width:100%;min-height:44px"><option value="">Selecione</option>${options([...new Set(data.rcas.map(r=>r.supervisor).filter(Boolean))].map(s=>({value:s,label:s})))}</select></label>
 <p>Ao cadastrar um usuário, a Central gera uma senha provisória para o primeiro acesso.</p>
 <label><input name="ativo" type="checkbox" checked> Usuário ativo</label>
 <div><button type="submit" class="btn">Salvar usuário</button> <button type="button" id="newUserBtn" class="secondary">Novo usuário</button></div>
 <p id="userSaveStatus" role="status" style="grid-column:1/-1"></p></form></div>`;
 applyPageLook('users',data);
 mountUserActivity(roles);
 {const load=async()=>{const body=$('#auditRows');if(!body)return;try{const r=await api('/api/auditLog');body.innerHTML=(r.rows||[]).map(x=>`<tr><td>${esc(new Date(x.at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}))}</td><td>${esc(x.by)}</td><td>${esc(x.action)}</td><td>${esc(x.detail)}</td></tr>`).join('')||'<tr><td colspan="4">Nenhuma ação registrada ainda.</td></tr>';}catch(e){body.innerHTML=`<tr><td colspan="4">${esc(e.message)}</td></tr>`;}};$('#auditRefresh')?.addEventListener('click',load);load();}
 const form=$('#adminUserForm'),field=n=>form.elements.namedItem(n);
 $$('[data-issue-password]').forEach(button=>button.onclick=async ()=>{
   const login=button.dataset.issuePassword;
   button.disabled=true;
   const status=$('#userSaveStatus');
   status.textContent='';
   try{
     if(!await confirmDashboardPasswordReset(login))return;
     const {password,credential}=await generateDashboardTemporaryPassword();
     const result=await api('/api/users',{body:JSON.stringify({issueTemporaryPassword:{login,credential}})});
     showDashboardTemporaryPassword(login,password,result.expiresAt);
   }catch(error){
     status.textContent=error.message;
     status.scrollIntoView({block:'nearest'});
   }finally{
     button.disabled=false;
   }
 });
 const applyPermissions=permissions=>{
   for(const k of permissionKeys){
     field(k+'View').checked=permissions?.[k]?.view===true;
     field(k+'Edit').checked=permissions?.[k]?.edit===true;
   }
 };
 const defaults=role=>({
  sac:{view:role!=='RCA'&&role!=='FORMACAO_CARGA',edit:role==='ADMIN'},
  formation:{view:['ADMIN','DIRETOR','GERENTE','SUPERVISOR','FORMACAO_CARGA'].includes(role),edit:role==='ADMIN'||role==='FORMACAO_CARGA'},
  agenda:{view:['ADMIN','DIRETOR','GERENTE','FORMACAO_CARGA'].includes(role),edit:role==='ADMIN'||role==='FORMACAO_CARGA'}
 });
 const scope=()=>{
   const role=field('perfil').value,all=['ADMIN','DIRETOR'].includes(role),internal=['SAC','INTERNO','FORMACAO_CARGA'].includes(role);
   if(all||internal||role==='RCA'){
     field('areaCommercial').checked=!internal;
     field('areaLogistics').checked=role!=='RCA';
   }
   ['areaCommercial','areaLogistics'].forEach(n=>field(n).disabled=all||internal||role==='RCA');
   const logistics=field('areaLogistics').checked, fixed=['ADMIN','FORMACAO_CARGA'].includes(role);
   if(fixed)applyPermissions(defaults(role));
   for(const k of permissionKeys){
     const view=field(k+'View'),edit=field(k+'Edit');
     view.disabled=!logistics||fixed;
     edit.disabled=!logistics||fixed||!view.checked;
     if(!view.checked)edit.checked=false;
   }
   $('#userRcaLabel').hidden=role!=='RCA';
   $('#userSupervisorLabel').hidden=role!=='SUPERVISOR'||!field('areaCommercial').checked;
   $('.user-log-scope').hidden=all||role==='FORMACAO_CARGA'||!logistics;
   for(const n of ['sellers','regions'])field(n).closest('label').hidden=internal;
   $('#userPermissionNote').textContent=role==='FORMACAO_CARGA'?'Abre diretamente a Montagem de Cargas e pode editar a Agenda de Motoristas.':role==='ADMIN'?'Acesso administrativo preservado.':'As permissões de edição valem somente para as áreas selecionadas.';
 };
 field('perfil').addEventListener('change',()=>{applyPermissions(defaults(field('perfil').value));scope();});
 ['areaCommercial','areaLogistics',...permissionKeys.map(k=>k+'View')].forEach(n=>field(n).addEventListener('change',scope));scope();
 $('#newUserBtn').onclick=()=>{form.reset();field('login').readOnly=false;$('#userFormTitle').textContent='Novo usuário';scope();};
 $$('[data-edit-user]').forEach(b=>b.onclick=()=>{
   const u=data.users.find(x=>x.login===b.dataset.editUser);
   form.reset();
   for(const n of ['login','nome','perfil','cod_rca','supervisor'])field(n).value=u[n]??'';
   field('ativo').checked=u.ativo;
   field('areaCommercial').checked=(u.areas||[]).includes('commercial');
   field('areaLogistics').checked=(u.areas||[]).includes('logistics');
   applyPermissions(u.permissions||defaults(u.perfil));
   for(const k of ['carriers','sellers','regions'])field(k).value=(u.logisticsScope?.[k]||[]).join('\n');
   field('login').readOnly=true;$('#userFormTitle').textContent='Editar usuário';scope();form.scrollIntoView({behavior:'smooth',block:'start'});
 });
 form.onsubmit=async event=>{
 event.preventDefault();const status=$('#userSaveStatus'),button=form.querySelector('[type=submit]');button.disabled=true;
 try{
 const save={login:field('login').value,nome:field('nome').value,perfil:field('perfil').value,cod_rca:field('cod_rca').value,supervisor:field('supervisor').value,ativo:field('ativo').checked};
 save.areas=['commercial','logistics'].filter((a,i)=>field(i?'areaLogistics':'areaCommercial').checked);save.permissions=Object.fromEntries(permissionKeys.map(k=>[k,{
  view:field('areaLogistics').checked&&field(k+'View').checked,edit:field('areaLogistics').checked&&field(k+'Edit').checked
 }]));save.logisticsScope=Object.fromEntries(['carriers','sellers','regions'].map(k=>[k,field(k).value.split(/\n/).map(v=>v.trim()).filter(Boolean)]));
 const temporary=field('login').readOnly?null:await generateDashboardTemporaryPassword();
 if(temporary)save.credential=temporary.credential;
 const result=await api('/api/users',{method:'POST',body:JSON.stringify({save})});
 if(temporary)showDashboardTemporaryPassword(save.login.trim().toLowerCase(),temporary.password,result.expiresAt);
 await renderUsers();
 if($('#userSaveStatus'))$('#userSaveStatus').textContent='Usuário salvo.';
 }catch(error){status.textContent=error.message||'Não foi possível salvar.';}finally{button.disabled=false;}
 };
 }catch(error){if(state.page==='users')$('#content').innerHTML='<div class="panel">'+esc(error.message)+'</div>';}
}

function mergeMacroHistory(historical,current){
 const months=new Map();
 for(const row of historical){
  if(row.month>='2024-08')throw new Error('Histórico recuperado ultrapassa julho de 2024.');
  if(months.has(row.month))throw new Error('Mês duplicado no histórico recuperado.');
  months.set(row.month,{...row,source:'Shop Control recuperado'});
 }
 for(const row of current){
  if(row.month<'2024-08')continue;
  if(months.has(row.month))throw new Error('Sobreposição entre as fontes.');
  months.set(row.month,{...row,source:'WinThor / BI'});
 }
 return [...months.values()].sort((a,b)=>a.month.localeCompare(b.month));
}
function stopHistoryMotion(){
 if(state.historyTimer)clearInterval(state.historyTimer);state.historyTimer=null;
 state.historyObserver?.disconnect();state.historyObserver=null;
}
function historyCityKey(city,uf){return aliasCity(city).replace(/[^A-Z0-9]/g,'')+'|'+String(uf||'').toUpperCase();}
function historyPercent(now,before){return before>0?(now/before-1)*100:null;}
function historyGrowthLabel(change) {
 return (change>0?'+':'')+pct(change);
}

function historyAnnualArrows(changes) {
 return {id:'historyAnnualArrows',afterDatasetsDraw(chart){
  if(!chart.isDatasetVisible(0))return;
  const {ctx}=chart,bars=chart.getDatasetMeta(0).data;
  ctx.save();
  ctx.lineWidth=1.5;
  ctx.lineJoin='round';
  ctx.font='600 12px system-ui, sans-serif';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  const labels=[];
  for(let i=1;i<bars.length;i++){
   const change=changes[i];
   if(!Number.isFinite(change))continue;
   const previous=bars[i-1],current=bars[i];
   const x1=previous.x+4,y1=Math.min(previous.y,previous.base)-11;
   const x2=current.x-4,y2=Math.min(current.y,current.base)-11;
   const angle=Math.atan2(y2-y1,x2-x1);
   const color=change>0?'#196452':change<0?'#9b3036':'#4b5974';
   ctx.strokeStyle=color;
   ctx.beginPath();
   ctx.moveTo(x1,y1);
   ctx.lineTo(x2,y2);
   ctx.moveTo(x2-7*Math.cos(angle-.55),y2-7*Math.sin(angle-.55));
   ctx.lineTo(x2,y2);
   ctx.lineTo(x2-7*Math.cos(angle+.55),y2-7*Math.sin(angle+.55));
   ctx.stroke();
   labels.push([historyGrowthLabel(change),(x1+x2)/2,(y1+y2)/2-11,color]);
  }
  for(const [label,x,y,color] of labels){
   ctx.lineWidth=5;
   ctx.strokeStyle='#fff';
   ctx.strokeText(label,x,y);
   ctx.fillStyle=color;
   ctx.fillText(label,x,y);
  }
  ctx.restore();
 }};
}

function historyMonthLabel(key){return ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'][Number(key.slice(5,7))-1]+'/'+key.slice(0,4);}
function buildHistoryExperience(rows,geoRows){
 const byMonth=new Map(rows.map(r=>[r.month,r])),latest=rows.at(-1)?.month;
 const complete=r=>!!r&&r.month!=='2017-06'&&!(r.month===latest&&Number(r.maxDate.slice(8,10))<new Date(Number(r.month.slice(0,4)),Number(r.month.slice(5,7)),0).getDate());
 const years=[...new Set(rows.map(r=>r.month.slice(0,4)))].map(year=>{
  const months=rows.filter(r=>r.month.startsWith(year)),comp=months.filter(complete),previous=comp.map(r=>byMonth.get(String(Number(year)-1)+r.month.slice(4)));
  const comparable=comp.length>0&&previous.every(r=>complete(r)),value=months.reduce((a,r)=>a+r.value,0),compValue=comp.reduce((a,r)=>a+r.value,0),oldValue=previous.reduce((a,r)=>a+(r?.value||0),0);
  return {year,months,value,comp,comparable,growth:comparable?historyPercent(compValue,oldValue):null,period:comp.length?historyMonthLabel(comp[0].month)+' a '+historyMonthLabel(comp.at(-1).month):'Sem período completo',partial:months.length!==12||months.some(r=>!complete(r)),sources:[...new Set(months.map(r=>r.source))]};
 });
 const geo=new Map();for(const r of geoRows){if(geo.has(r.month))throw new Error('Sobreposição no histórico geográfico.');const cities=new Map();for(const [city,uf,value] of r.cities||[]){const key=historyCityKey(city,uf),item=cities.get(key)||{key,city,uf,value:0};item.value+=Number(value)||0;cities.set(key,item);}geo.set(r.month,{...r,cities});}
 const aggregate=months=>{const result=new Map();let unlocated=0;for(const m of months){const g=geo.get(m);if(!g)continue;unlocated+=g.unlocated||0;for(const [key,r] of g.cities){const item=result.get(key)||{...r,value:0};item.value+=r.value;result.set(key,item);}}return {cities:result,unlocated};};
 const annual=years.map(y=>{const months=y.comp.map(r=>r.month),previous=months.map(m=>String(Number(y.year)-1)+m.slice(4));return {key:y.year,label:y.year,period:y.period,source:y.sources.join(' + '),current:aggregate(months),previous:aggregate(previous),comparable:y.comparable,partial:y.partial,comparison:'Mesmo conjunto de meses do ano anterior'};}).filter(f=>f.current.cities.size);
 const monthly=rows.map(r=>{const d=new Date(r.month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()-1);const key=d.toISOString().slice(0,7),prev=byMonth.get(key);return {key:r.month,label:historyMonthLabel(r.month),period:historyMonthLabel(r.month),source:r.source,current:aggregate([r.month]),previous:aggregate([key]),comparable:complete(r)&&complete(prev),partial:!complete(r),comparison:'Mês anterior: '+historyMonthLabel(key)};}).filter(f=>f.current.cities.size);
 return {rows,byMonth,years,complete,frames:{year:annual,month:monthly}};
}
const HISTORY_STUDY_METRICS = {
  mix:['Mix médio','Produtos distintos por cliente','decimal'],
  margin:['Margem comercial','Lucro sobre o faturamento das vendas com margem informada','percent'],
  positive:['Clientes positivados','Compraram no mês, contados uma vez','count'],
  newClients:['Clientes novos','Primeira compra identificada na base detalhada','count'],
  active:['Clientes ativos','Última compra há até 89 dias','count'],
  short:['Inativos de curto prazo','De 90 a 179 dias sem comprar','count'],
  long:['Perdidos','180 dias ou mais sem comprar','count'],
  revenue:['Faturamento','Vendas registradas no mês','revenue'],
  ticket:['Ticket médio por cliente','Faturamento por cliente positivado no mês','money']
};
const HISTORY_STUDY_GROUPS = [
  ['Mix e rentabilidade',['mix','margin']],
  ['Carteira e positivação',['positive','newClients','active','short','long']],
  ['Vendas e ticket',['revenue','ticket']]
];
const HISTORY_STUDY_COLORS=['#265ea8','#687f9f','#655494','#187c76','#a55f28','#99445f','#647934'];

function historyStudyFormat(value,unit,compact=false) {
  if(value==null||!Number.isFinite(value))return '—';
  if(unit==='money'&&!compact)return money(value);
  if(unit==='revenue'&&!compact)return money(value,true);
  const digits=['decimal','revenue','percent'].includes(unit)?2:0;
  const n=(unit==='revenue'?value/1000000:value).toLocaleString('pt-BR',{maximumFractionDigits:digits,minimumFractionDigits:digits});
  return n+(unit==='percent'?'%':'');
}

function historyStudyLabels(unit){
  return {id:'historyStudyLabels',afterDatasetsDraw(instance){
    const {ctx,chartArea}=instance;
    if(!chartArea)return;
    ctx.save();
    ctx.font='600 10px Inter, sans-serif';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    const rows=instance.data.labels.length;
    for(let i=0;i<rows;i++){
      const labels=instance.data.datasets.flatMap((dataset,j)=>{
        if(!instance.isDatasetVisible(j)||dataset.data[i]==null)return [];
        const point=instance.getDatasetMeta(j).data[i];
        return point&&Number.isFinite(point.y)?[{point,caption:historyStudyFormat(dataset.data[i],unit,true),color:dataset.borderColor}]:[];
      }).sort((a,b)=>a.point.y-b.point.y);
      const gap=13, top=chartArea.top+1, bottom=chartArea.bottom-2;
      for(let j=0;j<labels.length;j++){
        const label=labels[j];
        label.y=Math.max(j?labels[j-1].y+gap:top,label.point.y-10);
      }
      for(let j=labels.length-1;j>=0;j--)labels[j].y=Math.min(labels[j].y,j===labels.length-1?bottom:labels[j+1].y-gap);
      for(const {point,caption,color,y} of labels){
        if(Math.abs(point.y-y)>13){
          ctx.strokeStyle=color;ctx.lineWidth=.75;ctx.beginPath();ctx.moveTo(point.x,point.y);ctx.lineTo(point.x,y);ctx.stroke();
        }
        ctx.lineWidth=3.5;ctx.strokeStyle='#fff';ctx.strokeText(caption,point.x,y);
        ctx.fillStyle=color;ctx.fillText(caption,point.x,y);
      }
    }
    ctx.restore();
  }};
}

function mountHistoryStudy(model,year,updatedAt){
  const root=$('#historyStudy');
  const available=model.years.map(y=>Number(y.year)).reverse();
  const filters=state.historyStudyFilters||={
    years:available.slice(0,3),end:12,month:0,department:'',uf:'',ramo:'',supervisor:'',rca:''
  };
  filters.ramo??='';
  filters.supervisor??='';
  filters.rca??='';
  filters.years=filters.years.filter(y=>available.includes(y));
  if(!filters.years.length)filters.years=available.slice(0,3);
  if(state.historyStudyMacroYear!=null&&state.historyStudyMacroYear!==year&&!filters.years.includes(year)){
    filters.years=[year,...filters.years];
  }
  state.historyStudyMacroYear=year;
  const monthNames=Array.from({length:12},(_,i)=>historyMonthLabel('2000-'+String(i+1).padStart(2,'0')).slice(0,3));
  const today=transportToday(), currentMonth=today.slice(0,7);
  const latest=model.rows.at(-1)?.month;
  const cache=state.historyMarginCache?.updatedAt===updatedAt?state.historyMarginCache:{updatedAt,years:new Map()};
  state.historyMarginCache=cache;
  const departments=(state.dimensions?.departments||[]).map(value=>[value,value]);
  const supervisors=(state.dimensions?.supervisors||[]).map(value=>[value,value]);
  const rcas=(state.dimensions?.rcas||[]).map(item=>[item.code,item.name]);
  const ufs=[...new Set((state.dimensions?.geography||[]).map(row=>row.uf).filter(Boolean))].sort().map(value=>[value,value]);
  const select=(id,label,options,value)=>`<label>${esc(label)}<select id="${id}">${options.map(([key,name])=>`<option value="${esc(key)}" ${String(key)===String(value)?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
  root.innerHTML=`
    <div class="history-section-head"><div><h2>Histórico de indicadores</h2><p class="panel-sub">Compare a evolução mensal de vendas, rentabilidade e carteira.</p></div></div>
    <div class="history-study-controls">
      <label>Anos para comparar<div id="historyStudyYears" class="multi-select"></div></label>
      ${select('historyStudyEnd','Período até',monthNames.map((m,i)=>[i+1,m]),filters.end)}
      ${select('historyStudyMonth','Mês em foco',[[0,'Último disponível'],...monthNames.slice(0,filters.end).map((m,i)=>[i+1,m])],filters.month)}
      ${select('historyStudyDepartment','Departamento',[['','Todos'],...departments],filters.department)}
      ${select('historyStudyUf','UF',[['','Todas'],...ufs],filters.uf)}
      ${select('historyStudyRamo','Ramo de atividade',[['','Todos']],filters.ramo)}
      ${select('historyStudySupervisor','Supervisão',[['','Todas'],...supervisors],filters.supervisor)}
      ${select('historyStudyRca','RCA',[['','Todos'],...rcas],filters.rca)}
    </div>
    <div id="historyStudyLegend" class="history-study-legend"></div>
    <p class="panel-sub history-study-status" id="historyStudyStatus" role="status"></p>
    <div id="historyStudyBody"></div>
    <details class="history-study-source"><summary>Cobertura e critérios</summary>
      <p>Shop Control recuperado até julho de 2024: faturamento total. Desde agosto de 2024: base comercial atual por data de faturamento. Os filtros de departamento, UF e ramo precisam de registros detalhados. O ramo usa a última classificação registrada para o cadastro em cada mês. A carteira usa apenas as compras que passam pelos filtros e consolida os cadastros pelo Cliente Principal. Sem vínculo, vale o código do cadastro.</p>
      <p>Clientes novos usa a primeira compra identificada na base detalhada disponível. Na transição de origem, clientes anteriores ao início dessa base podem aparecer como novos.</p>
      <p>A margem é calculada a partir de Vl Lucro da base comercial e fica indisponível ao filtrar RCA ou supervisão. Mês em andamento com registros aparece como parcial. Meses sem dados ficam em branco.</p>
    </details>`;
  const ramoSelect=$('#historyStudyRamo');
  ramoSelect.disabled=true;
  const sourceYears=(state.dimensions?.years||[]).map(Number).filter(y=>y>=2024).sort((a,b)=>b-a);
  const referenceByYear=new Map();
  const reference=(async()=>{
    for(const selected of sourceYears){
      if(!cache.years.has(selected)){
        const request=api('/api/historyMargin',{body:JSON.stringify({year:selected})})
          .catch(error=>{cache.years.delete(selected);throw error;});
        cache.years.set(selected,request);
      }
      try{referenceByYear.set(selected,await cache.years.get(selected));}
      catch(error){referenceByYear.set(selected,null);}
    }
    if(!root.isConnected)return;
    if([...referenceByYear.values()].includes(null)){
      ramoSelect.options[0].text='Ramos indisponíveis nesta consulta';
      filters.ramo='';
      return;
    }
    const labels=new Map(), clients=[];
    for(const [y,data] of referenceByYear){
      for(const [key,label] of data.segments||[])if(!labels.has(key))labels.set(key,label);
      for(const [month,client,ramo] of data.clients||[])clients.push([y,month,client,ramo]);
    }
    ramoSelect.replaceChildren(new Option('Todos',''),...[...labels].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'))
      .map(([key,label])=>new Option(label,key)));
    if(!labels.has(filters.ramo))filters.ramo='';
    ramoSelect.value=filters.ramo;
    ramoSelect.disabled=!labels.size;
    return clients;
  })();
  const read=()=>{
    const years=filters.years.slice().sort((a,b)=>b-a);
    const months=Array.from({length:filters.end},(_,i)=>i+1);
    const focus=filters.month||Math.min(filters.end,Number(latest?.slice(5,7))||filters.end);
    const id=(state.historyStudyRequest||0)+1;
    state.historyStudyRequest=id;
    $('#historyStudyStatus').textContent='Calculando indicadores do recorte…';
    const scope={department:filters.department,uf:filters.uf,ramo:filters.ramo,supervisor:filters.supervisor,rca:filters.rca};
    const active=()=>state.historyStudyRequest===id&&root.isConnected&&state.page==='history'&&state.module==='commercial';
    const margins=new Map();
    state.historyStudyReceive=(reply)=>{
      if(reply.requestId!==id||!active())return;
      if(reply.error){$('#historyStudyStatus').textContent=reply.error;return;}
      const settings={years,months,focus,currentMonth,latest,scope,monthNames,margins,update};
      drawHistoryStudy(root,model,settings,reply.result,true);
      // Consultas em série evitam várias leituras grandes simultâneas da base.
      (async()=>{
        await reference;
        for(const y of years){
          const data=referenceByYear.get(y);
          margins.set(y,data===null?null:data?.rows||[]);
        }
        if(active())drawHistoryStudy(root,model,settings,reply.result,false);
      })();
    };
    const send=ramoClients=>{
      if(!active())return;
      if(scope.ramo!==filters.ramo){read();return;}
      state.worker.postMessage({type:'historyStudy',requestId:id,study:{years,months,...scope,ramoClients}});
    };
    if(scope.ramo)reference.then(send);
    else send([]);
  };
  const update=patch=>{
    Object.assign(filters,patch);
    if(filters.month>filters.end)filters.month=0;
    const monthSelect=$('#historyStudyMonth');
    monthSelect.replaceChildren(new Option('Último disponível','0'),
      ...monthNames.slice(0,filters.end).map((m,i)=>new Option(m,String(i+1))));
    monthSelect.value=String(filters.month);
    read();
  };
  const yearMenu=$('#historyStudyYears');
  const yearsUi=()=>fillMultiSelect(yearMenu,available.map(y=>({value:String(y),label:String(y)})),filters.years,()=>{
    const selected=selectedMulti(yearMenu.id).map(Number);
    update({years:selected.length?selected:available.slice(0,3)});
    if(!selected.length)yearsUi();
  });
  yearsUi();
  $('#historyStudyEnd').onchange=e=>update({end:Number(e.target.value)});
  $('#historyStudyMonth').onchange=e=>update({month:Number(e.target.value)});
  $('#historyStudyDepartment').onchange=e=>update({department:e.target.value});
  $('#historyStudyUf').onchange=e=>update({uf:e.target.value});
  ramoSelect.onchange=e=>update({ramo:e.target.value});
  $('#historyStudySupervisor').onchange=e=>update({supervisor:e.target.value});
  $('#historyStudyRca').onchange=e=>update({rca:e.target.value});
  read();
}

function drawHistoryStudy(root,model,settings,analysis,loadingMargin){
  const {years,months,focus,currentMonth,scope,monthNames,margins,update}=settings;
  const colors=years.map((_,i)=>HISTORY_STUDY_COLORS[i%HISTORY_STUDY_COLORS.length]);
  const teamScope=!!(scope.supervisor||scope.rca);
  const scoped=!!(scope.department||scope.uf||scope.ramo||teamScope);
  const rowsByYear=new Map(analysis.years.map(row=>[row.year,row.points]));
  const key=(year,month)=>year+'-'+String(month).padStart(2,'0');
  const marginValue=(year,month)=>{
    if(teamScope)return {value:null,coverage:null};
    let revenue=0,profit=0,known=0,total=0;
    for(const [m,department,uf,base,value,count,rows,ramo] of margins.get(year)||[]){
      if(m!==month||scope.department&&scope.department!==department||scope.uf&&scope.uf!==uf||scope.ramo&&scope.ramo!==ramo)continue;
      revenue+=base;profit+=value;known+=count;total+=rows;
    }
    return {value:known&&revenue?100*profit/revenue:null,coverage:total?known/total:null};
  };
  const lookup=(year,month,metric)=>{
    const row=model.byMonth.get(key(year,month));
    if(!row)return null;
    if(metric==='revenue'&&!scoped)return row.value;
    if(row.source!=='WinThor / BI')return null;
    if(metric==='margin')return marginValue(year,month).value;
    return rowsByYear.get(year)?.[month]?.[metric]??null;
  };
  const selectMonth=month=>update({month:focus===month?0:month});
  const partial=years.some(y=>key(y,focus)===currentMonth&&model.byMonth.has(currentMonth));
  $('#historyStudyStatus').textContent='Mês em foco: '+monthNames[focus-1]+(partial?' · Inclui mês em andamento, com resultado parcial.':'.')+
    ' Clique em um mês de qualquer gráfico para destacar o mesmo período nos demais.';
  $('#historyStudyLegend').innerHTML=years.map((year,i)=>`<span><i style="--study-color:${colors[i]};--study-line:${i?'dashed':'solid'}"></i>${year}</span>`).join('');
  const pending=new Map();
  for(const [metric,[title,description,unit]] of Object.entries(HISTORY_STUDY_METRICS)){
    const values=years.map(year=>months.map(month=>lookup(year,month,metric)));
    const hasValues=values.some(series=>series.some(v=>v!==null));
    const snapshots=years.map((year,i)=>{
      const value=lookup(year,focus,metric), p=key(year,focus)===currentMonth&&model.byMonth.has(currentMonth);
      const coverage=metric==='margin'?marginValue(year,focus).coverage:null;
      return `<div class="history-study-stat" style="--study-color:${colors[i]}"><span>${year} · ${monthNames[focus-1]}${p?' · parcial':''}</span>
        <strong>${esc(historyStudyFormat(value,unit))}</strong>${coverage!=null&&coverage<1?`<small>${pct(coverage*100)} das linhas com margem</small>`:''}</div>`;
    }).join('');
    const empty=metric==='margin'&&loadingMargin?'Consultando margem na base comercial…':
      metric==='margin'&&years.some(y=>margins.get(y)===null)?'Margem indisponível nesta consulta.':'Sem dados neste recorte.';
    const markup=`<section class="history-study-card"><h3>${esc(title)}</h3><p class="panel-sub">${esc(description)}${unit==='revenue'?' · Rótulos em R$ milhões':unit==='money'?' · Rótulos em R$':''}</p>
      <div class="history-study-stats">${snapshots}</div>${hasValues?`<div class="history-study-scroll"><div class="chart-wrap history-study-chart"><canvas id="historyStudy-${metric}"></canvas></div></div>`:`<p class="history-study-empty">${empty}</p>`}</section>`;
    pending.set(metric,{unit,values,markup,hasValues});
  }
  for(const instance of root.studyCharts||[]){
    instance.$motionCleanup?.();instance.destroy();
    state.charts=state.charts.filter(item=>item!==instance);
  }
  root.studyCharts=[];
  $('#historyStudyBody').innerHTML=HISTORY_STUDY_GROUPS.map(([title,metrics])=>`<section class="history-study-group"><h3>${title}</h3>
    <div class="history-study-grid">${metrics.map(metric=>pending.get(metric).markup).join('')}</div></section>`).join('');
  const highlight={id:'historyStudyFocus',beforeDatasetsDraw(instance){
    const area=instance.chartArea, i=months.indexOf(focus);
    if(!area||i<0)return;
    const x=instance.scales.x.getPixelForValue(i);
    const left=Math.max(area.left-5,x-12),right=Math.min(area.right+5,x+12);
    instance.ctx.save();instance.ctx.fillStyle='#edf4ff';
    instance.ctx.fillRect(left,area.top,right-left,area.bottom-area.top);
    instance.ctx.restore();
  }};
  for(const [metric,{unit,values,hasValues}] of pending){
    if(!hasValues)continue;
    const instance=chart($('#historyStudy-'+metric),'line',{
      labels:months.map(m=>monthNames[m-1]+(years.some(y=>key(y,m)===currentMonth&&model.byMonth.has(currentMonth))?'*':'')),
      datasets:years.map((year,i)=>({
        label:String(year),data:values[i],borderColor:colors[i],backgroundColor:colors[i],solidColor:true,
        borderDash:i?[5,4]:[],pointRadius:months.map(m=>m===focus?4:2),pointHoverRadius:5,tension:.2,spanGaps:false
      }))
    },{
      animation:false,interaction:{mode:'index',intersect:false},
      layout:{padding:{top:9,right:20,left:7}},
      onClick:(_event,hits)=>{if(hits.length)selectMonth(months[hits[0].index]);},
      plugins:{legend:{display:false},tooltip:{callbacks:{label:item=>item.dataset.label+' · '+historyStudyFormat(item.raw,unit)}}},
      scales:{x:{grid:{display:false},ticks:{autoSkip:false}},y:{grace:'12%',ticks:{maxTicksLimit:5,callback:v=>historyStudyFormat(v,unit,true)}}}
    },[highlight,historyStudyLabels(unit)]);
    root.studyCharts.push(instance);
  }
}

async function renderMacroHistory(payload){
 if(!['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil))return;
 stopHistoryMotion();const epoch=++state.historyEpoch;
 $('#content').innerHTML='<div class="panel">Preparando evolução comercial…</div>';
 try{
 const [source,geoSource]=await Promise.all([state.historySource?Promise.resolve(state.historySource):api('/api/history'),state.historyGeo?Promise.resolve(state.historyGeo):api('/api/historyGeo')]);
 state.historySource=source;state.historyGeo=geoSource;
 if(state.page!=='history'||epoch!==state.historyEpoch)return;
 const rows=mergeMacroHistory(source.monthly,payload.monthly||[]),model=buildHistoryExperience(rows,[...(geoSource.monthly||[]),...(payload.geoMonthly||[])]);
 const year=model.years.find(g=>g.year===String(state.historyYear))||model.years.at(-1);if(!year)throw new Error('Sem histórico disponível.');state.historyYear=year.year;
 const peak=year.months.reduce((a,r)=>!a||r.value>a.value?r:a,null),total=rows.reduce((a,r)=>a+r.value,0),completeYears=model.years.filter(y=>!y.partial),record=completeYears.reduce((a,y)=>!a||y.value>a.value?y:a,null);
 $('#content').innerHTML=`<section id="historyStudy" class="panel history-study"></section><section class="history-hero"><div class="history-hero-copy"><span class="history-eyebrow">REBANHO · EVOLUÇÃO COMERCIAL</span><h2>Uma trajetória em movimento.</h2><p>Explore os resultados no tempo e veja como as vendas se distribuem pelo território.</p></div><div class="history-hero-facts"><div><span>Vendas registradas desde 2017</span><strong>${money(total,true)}</strong><small>Somatório dos períodos disponíveis</small></div><div><span>Maior ano completo</span><strong>${esc(record?.year||'—')}</strong><small>${record?money(record.value,true):'Sem base completa'}</small></div></div></section>
 <section class="panel history-year-panel"><div class="history-section-head"><div><span class="history-eyebrow">PANORAMA ANUAL</span><h2>O ritmo de crescimento da Rebanho</h2><p class="panel-sub">Clique em um ano para explorar seus meses. Anos parciais são identificados no gráfico.</p></div><label>Ano em análise<select id="macroYear">${model.years.map(y=>`<option value="${y.year}" ${y.year===year.year?'selected':''}>${y.year}${y.partial?' · parcial':''}</option>`).join('')}</select></label></div>
 <div class="history-kpis">${kpi('Vendas em '+year.year,money(year.value,true),year.partial?'Período com cobertura parcial':'12 meses com registros')}${kpi('Variação comparável',year.growth===null?'Sem base':pct(year.growth),year.growth===null?'Sem registros completos para o período anterior':year.period+' vs. mesmos meses do ano anterior')}${kpi('Melhor mês do ano',peak?historyMonthLabel(peak.month):'—',peak?money(peak.value,true):'')}${kpi('Meses com registros',integer(year.months.length),year.sources.join(' + '))}</div>
 <div class="history-annual-scroll" role="region" aria-label="Gráfico anual de vendas" tabindex="0"><div class="chart-wrap history-chart"><canvas id="macroAnnual" aria-describedby="historyAnnualCaption"></canvas></div></div>
 <p class="panel-sub" id="historyAnnualCaption">As setas comparam os mesmos meses completos do ano anterior. * Ano parcial. As barras mostram todas as vendas registradas em cada ano.</p></section>
 <section class="history-map-shell" id="historyMapShell"><div class="history-map-head"><div><span class="history-eyebrow">EVOLUÇÃO TERRITORIAL</span><h2>O crescimento ganha espaço.</h2><p>Azul mais escuro representa maior valor de vendas. As setas mostram crescimento ou queda frente ao período anterior.</p></div><div class="history-map-options"><label>Território<select id="historyUf"></select></label><div class="history-segment" role="group" aria-label="Passo da linha do tempo"><button data-history-mode="year" aria-pressed="${state.historyMode==='year'}">Ano a ano</button><button data-history-mode="month" aria-pressed="${state.historyMode==='month'}">Mês a mês</button></div></div></div>
 <div id="historyMapLoading" class="history-map-loading">Preparando municípios…</div><div class="history-map-body"><div class="history-map-stage"><div class="history-time-stamp"><strong id="historyFrameLabel">—</strong><span id="historyFramePeriod"></span></div><svg id="historyEvolutionMap" viewBox="0 0 900 650" role="group" aria-label="Evolução geográfica das vendas"></svg><div class="history-map-legend"><span>Menor valor</span><i></i><span>Maior valor</span></div><div id="historyCityFocus" class="history-city-focus">Toque em um município para ver seu resultado.</div></div><aside class="history-map-aside"><span class="history-eyebrow">VENDAS LOCALIZADAS NO MAPA</span><strong id="historyAreaValue" class="history-area-value">—</strong><span id="historyAreaGrowth" class="history-area-growth"></span><p id="historyComparisonCaption"></p><h3>Cidades em destaque</h3><div id="historyMovingRanks" class="history-moving-ranks"></div></aside></div>
 <div class="history-timeline"><button id="historyToggle" class="history-play" aria-label="Pausar evolução" title="Pausar evolução">Ⅱ</button><label class="history-scrubber">Período<input id="historyScrubber" type="range" min="0" max="1" value="0" step="1"><span id="historyTimelineEnds"></span></label><output id="historyTimelineValue"></output></div><p class="history-map-note" id="historyMapMethod"></p></section>
 <div class="grid equal-col history-details-grid"><section class="panel"><div class="history-section-head"><div><span class="history-eyebrow">${year.year}</span><h2>Vendas mês a mês</h2></div></div><div class="chart-wrap"><canvas id="macroMonthly"></canvas></div><p class="panel-sub">Linha clara: mesmo mês do ano anterior, quando houver registros completos nos mesmos meses.</p></section><section class="panel"><span class="history-eyebrow">SAZONALIDADE</span><h2>Onde o crescimento se concentra</h2><p class="panel-sub">Variação de cada mês sobre o mesmo mês do ano anterior. Células neutras indicam ausência de comparação válida.</p><div class="history-heatmap-scroll"><div id="historyHeatmap" class="history-heatmap"></div></div></section></div>
 <details class="panel history-data-detail"><summary>Consultar valores anuais e critérios</summary><div class="table-wrap"><table><thead><tr><th>Ano</th><th>Vendas registradas</th><th>Variação comparável</th><th>Cobertura / origem</th></tr></thead><tbody>${model.years.map(y=>`<tr><td><button class="history-year-link" data-macro-year="${y.year}">${y.year}</button></td><td>${money(y.value)}</td><td>${y.growth===null?'Sem base comparável':pct(y.growth)}</td><td>${y.months.length} meses${y.partial?' · parcial':''} · ${esc(y.sources.join(' + '))}</td></tr>`).join('')}</tbody></table></div><p>Shop Control recuperado: jun/2017 a jul/2024, valores de venda incluindo negativos, sem conciliação contábil confirmada. WinThor/BI: desde ago/2024 por data de faturamento. Comparamos os valores registrados independentemente da fonte de origem. No mapa anual usamos os meses completos disponíveis e comparamos o mesmo conjunto de meses; a visão mensal não compara meses parciais. As áreas representam municípios de venda e não a atuação histórica de vendedores ou RCAs. Valores sem município identificado permanecem no total geral, sem distribuição fictícia no mapa.</p></details>`;
 const pick=value=>{state.historyYear=String(value);destroyCharts();renderMacroHistory(payload);};$('#macroYear').onchange=e=>pick(e.target.value);Array.from(document.querySelectorAll('[data-macro-year]')).forEach(b=>b.onclick=()=>pick(b.dataset.macroYear));
 mountHistoryStudy(model,Number(year.year),payload.updatedAt);
 const annualChanges=model.years.map(y=>y.growth);
 chart($('#macroAnnual'),'bar',{
  labels:model.years.map(y=>y.year+(y.partial?' *':'')),
  datasets:[{label:'Vendas registradas',data:model.years.map(y=>y.value),backgroundColor:model.years.map(y=>y.year===year.year?'#1D2A68':'#84A7DA'),borderRadius:8,barPercentage:.62}]
 },{
  onClick:(_e,els)=>{if(els.length)pick(model.years[els[0].index].year)},
  layout:{padding:{top:26}},
  plugins:{tooltip:{callbacks:{
   label:ctx=>'Vendas registradas · '+money(ctx.raw,true),
   afterLabel:ctx=>{
    const i=ctx.dataIndex,y=model.years[i],previous=model.years[i-1],change=annualChanges[i],lines=[];
    if(y.partial)lines.push('Cobertura parcial');
    if(previous)lines.push((change===null?'Sem meses equivalentes':historyGrowthLabel(change)+' vs. '+previous.year+' · '+y.period));
    return lines;
   }
  }}},
  scales:{x:{grid:{display:false},ticks:{font:{size:12},autoSkip:false}},y:{beginAtZero:true,ticks:{callback:v=>money(v,true)}}}
 },[historyAnnualArrows(annualChanges)]);
 const monthNames=Array.from({length:12},(_,i)=>historyMonthLabel(year.year+'-'+String(i+1).padStart(2,'0')).split('/')[0]);
 const yr=Number(year.year),point=i=>model.byMonth.get(year.year+'-'+String(i+1).padStart(2,'0'));
 chart($('#macroMonthly'),'line',{labels:monthNames,datasets:[{label:year.year,data:monthNames.map((_,i)=>point(i)?.value??null),borderColor:'#265EA8',backgroundColor:'rgba(50,115,208,.14)',fill:true,tension:.3},{label:String(yr-1),data:monthNames.map((_,i)=>{const r=point(i),old=model.byMonth.get(String(yr-1)+'-'+String(i+1).padStart(2,'0'));return r&&old&&model.complete(r)&&model.complete(old)?old.value:null;}),borderColor:'#94AED1',borderDash:[5,5],tension:.3}]},{plugins:{legend:{display:true}},scales:{y:{ticks:{callback:v=>money(v,true)}}}});
 $('#historyHeatmap').innerHTML='<span></span>'+monthNames.map(m=>'<span class="heat-month">'+m+'</span>').join('')+model.years.map(y=>'<button class="heat-year" data-heat-year="'+y.year+'">'+y.year+'</button>'+monthNames.map((name,i)=>{const row=model.byMonth.get(y.year+'-'+String(i+1).padStart(2,'0')),old=model.byMonth.get(String(Number(y.year)-1)+'-'+String(i+1).padStart(2,'0'));const v=row&&old&&model.complete(row)&&model.complete(old)?historyPercent(row.value,old.value):null;const color=v===null?'#edf1f7':v<0?'rgba(184,80,91,'+(.15+Math.min(Math.abs(v),100)/100*.65)+')':'rgba(45,107,182,'+(.15+Math.min(v,100)/100*.7)+')';const label=v===null?'—':Math.round(v)+'%';return '<span class="heat-cell" style="background:'+color+';color:'+(v!==null&&Math.abs(v)>40?'#fff':'#29456c')+'" title="'+name+'/'+y.year+': '+(v===null?'sem base comparável':pct(v))+'">'+label+'</span>';}).join('')).join('');
 Array.from(document.querySelectorAll('[data-heat-year]')).forEach(b=>b.onclick=()=>pick(b.dataset.heatYear));
 await mountHistoryMap(model,epoch);
 }catch(error){if(state.page==='history'&&epoch===state.historyEpoch)$('#content').innerHTML='<div class="panel">'+esc(error.message)+'</div>';}
}
function bindHistoryMapWheelZoom(svg) {
 const bounds = svg.viewBox.baseVal;
 const minX = bounds.x, minY = bounds.y, maxWidth = bounds.width, maxHeight = bounds.height;
 svg.style.removeProperty('--history-marker-scale');
 svg.onwheel = event => {
  if (!event.deltaY) return;
  const transform = svg.getScreenCTM();
  if (!transform) return;
  event.preventDefault();
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const anchor = point.matrixTransform(transform.inverse());
  const {x,y,width} = svg.viewBox.baseVal;
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1);
  const step = Math.exp(Math.max(-.4,Math.min(.4,delta * .002)));
  const nextWidth = Math.max(maxWidth / 6,Math.min(maxWidth,width * step));
  if (nextWidth === width) return;
  const ratio = nextWidth / width, nextHeight = maxHeight * (nextWidth / maxWidth);
  const nextX = Math.max(minX,Math.min(minX + maxWidth - nextWidth,anchor.x - (anchor.x - x) * ratio));
  const nextY = Math.max(minY,Math.min(minY + maxHeight - nextHeight,anchor.y - (anchor.y - y) * ratio));
  svg.setAttribute('viewBox',[nextX,nextY,nextWidth,nextHeight].join(' '));
  svg.style.setProperty('--history-marker-scale',String(nextWidth / maxWidth));
 };
}
async function mountHistoryMap(model,epoch){
 const mapEpoch=++state.historyMapEpoch;
 const supported={RO:'11',AC:'12',AM:'13',RR:'14',PA:'15',AP:'16',TO:'17',MA:'21',PI:'22',CE:'23',RN:'24',PB:'25',PE:'26',AL:'27',SE:'28',BA:'29',MG:'31',ES:'32',RJ:'33',SP:'35',PR:'41',SC:'42',RS:'43',MS:'50',MT:'51',GO:'52',DF:'53'};
 const ufs=[...new Set([...model.frames.year,...model.frames.month].flatMap(f=>[...f.current.cities.values()].map(c=>c.uf)))].filter(uf=>supported[uf]).sort();
 if(!ufs.length){$('#historyMapLoading').textContent='Sem municípios identificados para o mapa.';return;}
 if(!ufs.includes(state.historyUf))state.historyUf=ufs[0];
 const select=$('#historyUf');select.innerHTML=ufs.map(uf=>'<option '+(uf===state.historyUf?'selected':'')+'>'+uf+'</option>').join('');
 const remount=()=>{stopHistoryMotion();state.historyScene=0;state.historyPlaying=true;mountHistoryMap(model,epoch);};select.onchange=e=>{state.historyUf=e.target.value;remount();};
 Array.from(document.querySelectorAll('[data-history-mode]')).forEach(b=>b.onclick=()=>{state.historyMode=b.dataset.historyMode;remount();});
 Array.from(document.querySelectorAll('[data-history-mode]')).forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.historyMode===state.historyMode)));
 $('#historyMapLoading').hidden=false;
 let geo;try{geo=await coverageGeoFor(state.historyUf);}catch(error){if(state.page==='history'&&epoch===state.historyEpoch)$('#historyMapLoading').textContent='Mapa indisponível para '+state.historyUf+'. Os totais históricos continuam disponíveis.';return;}
 if(state.page!=='history'||epoch!==state.historyEpoch||mapEpoch!==state.historyMapEpoch)return;
 $('#historyMapLoading').hidden=true;
 const features=geo.features||[],svg=$('#historyEvolutionMap'),byKey=new Map(),points=[];
 for(const feature of features){const polygons=feature.geometry?.type==='Polygon'?[feature.geometry.coordinates]:feature.geometry?.type==='MultiPolygon'?feature.geometry.coordinates:[];for(const poly of polygons)for(const ring of poly)for(const p of ring)points.push(p);}
 if(!points.length)return;
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;for(const [x,y] of points){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
 const cos=Math.cos((minY+maxY)/2*Math.PI/180),scale=Math.min(760/((maxX-minX)*cos),540/(maxY-minY)),offsetX=(900-(maxX-minX)*cos*scale)/2,offsetY=(650-(maxY-minY)*scale)/2;
 const project=(x,y)=>[offsetX+(x-minX)*cos*scale,offsetY+(maxY-y)*scale];
 const shapes=features.map(f=>{const name=f.properties?.name||f.properties?.NOME||'',key=historyCityKey(name,state.historyUf),polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity;for(const poly of polys)for(const ring of poly)for(const p of ring){a=Math.min(a,p[0]);c=Math.max(c,p[0]);b=Math.min(b,p[1]);d=Math.max(d,p[1]);}byKey.set(key,{feature:f,name,point:project((a+c)/2,(b+d)/2)});return '<path data-geo-city="'+esc(key)+'" d="'+coveragePath(f.geometry,project)+'" tabindex="0" role="button" aria-label="'+esc(name)+'" fill="#243b60"><title>'+esc(name)+'</title></path>';}).join('');
 if(window.innerWidth<700)svg.setAttribute('viewBox',[offsetX-35,offsetY-35,(maxX-minX)*cos*scale+70,(maxY-minY)*scale+70].join(' '));else svg.setAttribute('viewBox','0 0 900 650');
 bindHistoryMapWheelZoom(svg);
 svg.innerHTML='<defs><filter id="histArrowGlow"><feGaussianBlur stdDeviation="2"/></filter></defs><g class="history-geography">'+shapes+'</g><g id="historyMapArrows" class="history-map-arrows" aria-hidden="true"></g>';
 const paths=new Map(Array.from(svg.querySelectorAll('[data-geo-city]')).map(p=>[p.dataset.geoCity,p]));
 const frames=model.frames[state.historyMode],rankKeys=new Set(),maxValue=Math.max(1,...frames.flatMap(f=>[...f.current.cities.values()].filter(c=>byKey.has(c.key)).map(c=>c.value)));
 frames.forEach(f=>[...f.current.cities.values()].filter(c=>byKey.has(c.key)).sort((a,b)=>b.value-a.value).slice(0,8).forEach(c=>rankKeys.add(c.key)));
 const rankRoot=$('#historyMovingRanks');rankRoot.innerHTML=[...rankKeys].map(key=>'<div class="history-rank-row" data-rank-city="'+esc(key)+'"><span class="history-rank-name"></span><strong></strong><div class="history-rank-track"><i></i></div><small></small></div>').join('');
 const ranks=new Map(Array.from(rankRoot.querySelectorAll('[data-rank-city]')).map(el=>[el.dataset.rankCity,el]));let selectedKey='';
 const pctText=v=>v===null?'Sem base':(v>=0?'↑ ':'↓ ')+pct(Math.abs(v));
 const frameCity=(f,key)=>({now:f.current.cities.get(key)?.value||0,before:f.previous.cities.get(key)?.value||0});
 const focus=()=>{const f=frames[state.historyScene],r=frameCity(f,selectedKey),v=f.comparable?historyPercent(r.now,r.before):null;$('#historyCityFocus').innerHTML=selectedKey?'<strong>'+esc(byKey.get(selectedKey)?.name||selectedKey)+'</strong><span>'+money(r.now)+' <small>'+pctText(v)+'</small></span>':'Toque em um município para ver seu resultado.';};
 const draw=()=>{
  const f=frames[state.historyScene];if(!f||!svg.isConnected)return;
  const current=[...f.current.cities.values()].filter(c=>byKey.has(c.key)),prev=[...f.previous.cities.values()].filter(c=>byKey.has(c.key)),sum=current.reduce((a,c)=>a+c.value,0),before=prev.reduce((a,c)=>a+c.value,0),growth=f.comparable?historyPercent(sum,before):null;
  $('#historyFrameLabel').textContent=f.label;$('#historyFramePeriod').textContent=f.period+(f.partial?' · parcial':'');$('#historyAreaValue').textContent=money(sum,true);$('#historyAreaGrowth').textContent=pctText(growth);$('#historyAreaGrowth').classList.toggle('decline',growth!==null&&growth<0);$('#historyComparisonCaption').textContent=f.comparison+(f.comparable?'':' · sem base equivalente');$('#historyTimelineValue').textContent=f.label;$('#historyScrubber').value=String(state.historyScene);
  for(const [key,path]of paths){const r=frameCity(f,key),positive=Math.max(0,r.now),t=Math.sqrt(positive/maxValue),light=88-t*59;path.setAttribute('fill',r.now<0?'#9d6478':r.now===0?'#243b60':'hsl(215 68% '+light+'%)');path.classList.toggle('is-selected',key===selectedKey);const v=f.comparable?historyPercent(r.now,r.before):null;const label=byKey.get(key).name+' · '+money(r.now)+' · '+pctText(v);path.setAttribute('aria-label',label);path.querySelector('title').textContent=label;}
  const ordered=current.filter(c=>c.value>0).sort((a,b)=>b.value-a.value).slice(0,8),order=new Map(ordered.map((c,i)=>[c.key,i]));
  for(const [key,el]of ranks){const index=order.get(key),row=f.current.cities.get(key),v=f.comparable?historyPercent(row?.value||0,f.previous.cities.get(key)?.value||0):null;el.style.opacity=index===undefined||(window.innerWidth<700&&index>=6)?'0':'1';el.style.transform='translateY('+((index??9)*48)+'px)';el.style.pointerEvents=index===undefined?'none':'auto';el.querySelector('.history-rank-name').textContent=row?.city||byKey.get(key)?.name||key;el.querySelector('strong').textContent=money(row?.value||0,true);el.querySelector('i').style.width=Math.max(0,(row?.value||0)/maxValue*100)+'%';el.querySelector('small').textContent=pctText(v);}
  const changes=[...byKey.keys()].map(key=>{const r=frameCity(f,key),v=f.comparable?historyPercent(r.now,r.before):null;return {key,...r,v};}).filter(c=>c.v!==null&&c.v!==0).sort((a,b)=>Math.abs(b.now-b.before)-Math.abs(a.now-a.before)).slice(0,6);
  $('#historyMapArrows').innerHTML=changes.map((c,i)=>{const p=byKey.get(c.key).point,up=c.v>0,color=up?'#9df0d3':'#ffc0b9';return '<g transform="translate('+p[0].toFixed(1)+' '+p[1].toFixed(1)+')"><g class="history-map-marker"><g class="history-arrow-motion '+(up?'up':'down')+'" style="animation-delay:'+i*65+'ms"><rect x="-33" y="-19" width="66" height="24" rx="12" fill="#081a3b" fill-opacity=".9"/><text text-anchor="middle" y="-3" fill="'+color+'" font-size="13" font-weight="700">'+(up?'↑':'↓')+' '+Math.abs(c.v).toFixed(0)+'%</text></g></g></g>';}).join('');
  const missing=[...f.current.cities.values()].filter(c=>c.uf===state.historyUf&&!byKey.has(c.key)).reduce((a,c)=>a+c.value,0);
  $('#historyMapMethod').textContent=f.source+' · '+state.historyUf+'. Escala de cor fixa em todos os períodos desta visualização. Setas: variação de vendas, sem atribuição a vendedores. '+(state.historyMode==='year'?'Meses completos disponíveis em cada ano. ':'Meses parciais não geram percentuais. ')+(missing?'Sem correspondência municipal nesta UF: '+money(missing)+'. ':'')+(f.current.unlocated?'Sem localização na base geral deste período: '+money(f.current.unlocated)+'. ':'')+'Comparações incluem fontes diferentes, conforme os valores registrados.';
  focus();
 };
 const pause=()=>{state.historyPlaying=false;if(state.historyTimer)clearInterval(state.historyTimer);state.historyTimer=null;$('#historyToggle').textContent='▶';$('#historyToggle').setAttribute('aria-label','Reproduzir evolução');};
 const start=()=>{if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;state.historyPlaying=true;$('#historyToggle').textContent='Ⅱ';$('#historyToggle').setAttribute('aria-label','Pausar evolução');if(state.historyTimer)clearInterval(state.historyTimer);state.historyTimer=setInterval(()=>{if(document.hidden)return;if(state.page!=='history'||epoch!==state.historyEpoch||!svg.isConnected){stopHistoryMotion();return;}if(state.historyScene>=frames.length-1){pause();return;}state.historyScene++;draw();},state.historyMode==='year'?2500:1600);};
 state.historyScene=Math.min(Math.max(0,state.historyScene),frames.length-1);$('#historyScrubber').max=String(frames.length-1);$('#historyTimelineEnds').textContent=frames[0].label+' — '+frames.at(-1).label;
 $('#historyScrubber').oninput=e=>{pause();state.historyScene=Number(e.target.value);draw();};$('#historyToggle').onclick=()=>{if(state.historyPlaying){pause();return;}if(state.historyScene===frames.length-1)state.historyScene=0;draw();start();};
 for(const [key,path]of paths){const pick=()=>{pause();selectedKey=selectedKey===key?'':key;draw();};path.onclick=pick;path.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick();}};}
 draw();if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){pause();return;}
 if(state.historyPlaying){state.historyObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){start();state.historyObserver?.disconnect();state.historyObserver=null;}},{threshold:.3});state.historyObserver.observe($('#historyMapShell'));}else pause();
}

function chartMotionOptions(){return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?false:{duration:1100,easing:'easeOutCubic',delay:ctx=>ctx.type==='data'?Math.min(400,ctx.dataIndex*35):0};}
function installChartMotion(c){
 c.canvas.setAttribute('role','img');c.canvas.setAttribute('aria-label','Gráfico de '+c.data.datasets.map(d=>d.label||'valores').join(', '));
 if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 const isLine=c.config.type==='line',horizontal=c.options.indexAxis==='y';
 c.data.datasets.forEach(d=>{if(isLine){d.pointRadius=2;d.pointHoverRadius=6;d.borderWidth=3;}if(!d.solidColor&&!Array.isArray(d.backgroundColor)&&!d.borderDash){const base=typeof d.backgroundColor==='string'&&/^#[0-9a-f]{6}$/i.test(d.backgroundColor)?d.backgroundColor:'#254E96';d.backgroundColor=context=>{const {ctx,chartArea:a}=context.chart;if(!a)return base;const g=horizontal?ctx.createLinearGradient(a.left,0,a.right,0):ctx.createLinearGradient(0,a.bottom,0,a.top);g.addColorStop(0,isLine?'rgba(48,105,196,0.01)':base+'66');g.addColorStop(1,isLine?'rgba(48,105,196,0.22)':base);return g;};}});
 c.update('none');
 if(typeof IntersectionObserver==='function'){const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){c.reset();c.update();observer.disconnect();}},{threshold:.2});observer.observe(c.canvas);c.$motionCleanup=()=>observer.disconnect();}
}
function renderAreaAnalysis(p){
 const root=$('#areaAnalysis');if(!root)return;
 for(const c of [...state.charts])if(c.canvas?.id?.startsWith('area')){c.$motionCleanup?.();c.destroy();state.charts=state.charts.filter(x=>x!==c);}
 if(!p){root.innerHTML='<div class="panel">Preparando indicadores do território…</div>';return;}
 const change=(a,b)=>p.previousAvailable===false?'Sem base completa':b>0?pct((a/b-1)*100):'Sem base';
 const current=p.current||{},previous=p.previous||{},monthly=p.monthly||[];
 root.innerHTML=`<section class="panel area-analysis-heading"><div class="panel-title-row"><div><h2>${esc(p.cityName||'Resultado do território')}</h2><p class="panel-sub">${esc(p.period)} · comparação com ${esc(p.previousPeriod)}${p.partial?' · período parcial':''}</p></div>${state.areaCity?'<button class="btn secondary" id="areaAllCities">Voltar à área</button>':''}</div><div class="grid kpi-grid four">${kpi('Faturamento da área',money(current.revenue,true),change(current.revenue,previous.revenue)+' vs. ano anterior')}${kpi('Clientes com compra',integer(current.clients),change(current.clients,previous.clients)+' vs. ano anterior')}${kpi('Produtos vendidos',integer(current.products),change(current.products,previous.products)+' vs. ano anterior')}${kpi('Cidades com venda',integer(current.cities),integer(p.municipalities)+' municípios conferidos na área')}</div><details><summary>Critérios desta análise</summary><p>Resultado geográfico: vendas fechadas por data de faturamento nos municípios com atribuição conferida na matriz atual. A mesma área é aplicada aos dois anos; não representa a produtividade individual do RCA nem o território histórico. Áreas em revisão ficam fora dos indicadores. Respeita os dados permitidos ao usuário. Filtros gerais de vendedor, supervisor e departamento não alteram esta análise; use a linha e o escopo acima. Comparações são limitadas à última data de faturamento disponível no ano selecionado. Comparações anuais são omitidas quando faltam meses na base do ano anterior. Ausência de registros na base aparece como “Sem base”.</p></details></section>
 <div class="grid equal-col area-analysis-grid"><section class="panel"><h2>Evolução do faturamento da área</h2><p class="panel-sub">Compare o mesmo território nos dois anos.</p><div class="chart-wrap"><canvas id="areaMonthly"></canvas></div></section><section class="panel"><h2>Variação mensal</h2><label>Comparação<select id="areaComparison"><option value="yoy">Mesmo mês do ano anterior</option><option value="mom">Mês anterior</option></select></label><div class="chart-wrap"><canvas id="areaGrowth"></canvas></div></section></div>
 <div class="grid equal-col area-analysis-grid"><section class="panel"><h2>Cidades do território</h2><p class="panel-sub">Clique para detalhar a cidade. ${integer(p.municipalities)} cidades conferidas; ${integer(current.cities)} com venda no período.</p><div class="area-table-scroll"><table><thead><tr><th>Cidade</th><th>Faturamento</th><th>Clientes</th></tr></thead><tbody>${(p.cities||[]).map(x=>`<tr><td><button class="area-city-pick" data-area-city="${esc(x.key)}">${esc(x.city)} · ${esc(x.uf)}</button></td><td>${money(x.revenue,true)}</td><td>${integer(x.clients)}</td></tr>`).join('')||'<tr><td colspan="3">Sem cidades com registros no período.</td></tr>'}</tbody></table></div></section><section class="panel"><h2>Produtos da área</h2><p class="panel-sub">Principais produtos por faturamento · concentração nos três primeiros: ${pct(p.top3Share)}</p><div class="chart-wrap tall"><canvas id="areaProducts"></canvas></div></section></div>`;
 const rev=chart($('#areaMonthly'),'line',{labels:monthly.map(x=>x.label),datasets:[{label:String(p.year),data:monthly.map(x=>x.revenue),borderColor:'#1D2A68',backgroundColor:'rgba(29,42,104,.08)',fill:true,tension:.25},{label:String(p.year-1),data:monthly.map(x=>x.previous),borderColor:'#91ADD8',borderDash:[5,4],tension:.25}]},{plugins:{legend:{display:true}},scales:{y:{beginAtZero:true,ticks:{callback:v=>money(v,true)}}}});
 let growth;
 const draw=()=>{if(growth){growth.$motionCleanup?.();const old=growth.canvas.parentElement.nextElementSibling;if(old?.classList.contains('chart-motion-controls'))old.remove();growth.destroy();state.charts=state.charts.filter(c=>c!==growth);}const mode=$('#areaComparison').value;growth=chart($('#areaGrowth'),'bar',{labels:monthly.map(x=>x.label),datasets:[{label:'Variação',data:monthly.map(x=>x[mode]),backgroundColor:monthly.map(x=>x[mode]<0?'#B85B58':'#365C9D'),borderRadius:5}]},{plugins:{tooltip:{callbacks:{label:ctx=>pct(ctx.raw)}}},scales:{y:{ticks:{callback:v=>pct(v)}}}});growth.$valueFormat=pct;};draw();$('#areaComparison').onchange=draw;
 const products=p.products||[];chart($('#areaProducts'),'bar',{labels:products.map(x=>x.name),datasets:[{label:'Faturamento',data:products.map(x=>x.revenue),backgroundColor:'#365C9D',borderRadius:5}]},{indexAxis:'y'});
 $('#areaAllCities')?.addEventListener('click',()=>{state.areaCity='';state.coverageSelection=null;queryPage()});
 Array.from(root.querySelectorAll('[data-area-city]')).forEach(b=>b.onclick=()=>{state.areaCity=b.dataset.areaCity;state.coverageSelection=(state.coverage?.cities||[]).find(r=>aliasCity(r.city)+'|'+r.uf===state.areaCity)||null;queryPage()});
}



function pageLookHero(kicker,title,description,facts){
 return `<section class="page-summary-hero"><div class="page-summary-copy"><span class="history-eyebrow">${esc(kicker)}</span><h2>${esc(title)}</h2><p>${esc(description)}</p></div><div class="page-summary-facts">${facts.map(f=>'<div><span>'+esc(f[0])+'</span><strong>'+esc(f[1])+'</strong><small>'+esc(f[2]||'')+'</small></div>').join('')}</div></section>`;
}
function applyPageLook(page,p={}){
 const root=$('#content');if(!root||page==='history')return;
 root.classList.add('visual-page');root.dataset.presentation=page;
 const k=p.kpis||{},cities=p.cities||[],coverage=p.rows||[];
 const totalOpen=p.totalOpenValue??(Number(p.openValue||0)+Number(p.blockedValue||0));
 const definitions={
  carteira:['RELACIONAMENTO E CARTEIRA','Clientes e oportunidades de recuperação.','Clientes, frequência de compra e oportunidades de recuperação.',[['Faturamento no recorte',money(k.revenue,true),'Vendas pela data de faturamento'],['Clientes com compra',integer(k.clients),'Positivados no período']]],
  produtos:['MIX E PRODUTOS','Desempenho e composição do mix.','Explore os produtos de maior resultado e a concentração por RCA.',[['Produtos faturados',integer(k.products),'SKUs com venda no recorte'],['Clientes compradores',integer(k.clients),'Clientes distintos com compra']]],
  pedidos:['CARTEIRA DE PEDIDOS','Posição e previsão dos pedidos.','Acompanhe posições, clientes e itens para orientar o fechamento.',[['Carteira total',money(totalOpen,true),'Inclui pedidos bloqueados'],['Pedidos em aberto',integer(p.totalOpenCount??p.orders?.length),'Todos os status do recorte']]],
  cidades:['INTELIGÊNCIA TERRITORIAL',p.selected?p.selected.city+' em perspectiva.':'Faturamento por território.','Explore o faturamento de cada cidade e aprofunde produtos e clientes.',[['Faturamento da área',money(p.selected?.revenue??cities.reduce((a,x)=>a+x.revenue,0),true),p.selected?p.selected.city+' · '+p.selected.uf:'Área e período selecionados'],['Cidades com venda',integer(cities.filter(c=>c.revenue>0).length),'Municípios atendidos no recorte']]],
  metas:['PLANEJAMENTO COMERCIAL','Acompanhamento de realizado e meta.','Compare o realizado com as metas cadastradas ao longo do ano.',[['Meta do ano',money(p.totalMeta,true),'Planejamento no ano selecionado'],['Faturamento no ano',money(p.totalRevenue,true),p.totalMeta?pct(p.totalRevenue/p.totalMeta*100)+' da meta':'Sem meta cadastrada']]],
  coverage:['COBERTURA E ANÁLISE DE ÁREA','Cobertura e resultados por área.','Conecte a distribuição comercial aos resultados dos municípios.',[['Municípios no recorte',integer(coverage.length),'Linha e área selecionadas'],['Municípios conferidos',integer(coverage.filter(r=>!coveragePending(r,state.coverageFilters.department)).length),'Atribuição comercial validada']]],
  users:['ADMINISTRAÇÃO DA PLATAFORMA','Cada pessoa, com o acesso certo.','Defina as áreas, os recortes de informação e o preenchimento manual do SAC.',[['Usuários cadastrados',integer(p.users?.length),'Contas do dashboard'],['Contas habilitadas',integer((p.users||[]).filter(u=>u.ativo).length),'Usuários com acesso liberado']]]
 };
 if(page==='overview'){
  const hero=root.querySelector('.overview-hero');if(hero&&!hero.classList.contains('overview-summary-hero')){
   hero.classList.add('overview-summary-hero');const revenue=hero.querySelector('.overview-revenue');revenue.insertAdjacentHTML('afterbegin','<span class="history-eyebrow">REBANHO · VISÃO EXECUTIVA</span><h2 class="overview-summary-title">Resultado comercial do período.</h2>');root.prepend(hero);root.querySelector('.executive-period-heading')?.remove();
  }
 }else if(definitions[page]&&!root.querySelector(':scope > .page-summary-hero')){
  const config=definitions[page];const switcher=root.querySelector(':scope > .city-view-switch');if(switcher)switcher.insertAdjacentHTML('afterend',pageLookHero(...config));else root.insertAdjacentHTML('afterbegin',pageLookHero(...config));
  const grid=root.querySelector(':scope > .kpi-grid');const count={carteira:1,produtos:2,cidades:2,metas:2,pedidos:1}[page]||0;
  if(grid&&count){for(let i=0;i<count;i++)grid.firstElementChild?.remove();grid.classList.add('summary-metrics');grid.style.setProperty('--summary-columns',String(grid.children.length));}
  if(page==='pedidos')root.querySelector(':scope > .section-heading')?.remove();
  if(page==='metas')root.querySelector('.readonly-banner')?.remove();
  if(page==='coverage'){root.querySelector('.coverage-heading>div:first-child')?.remove();const stats=root.querySelector('#coverageStats');if(stats){stats.firstElementChild?.remove();stats.firstElementChild?.remove();}}
 }
 const featureSelectors={overview:'.overview-analysis>.panel:first-child',carteira:'.carteira-movement-panel',produtos:'.equal-col>.panel:first-child',cidades:'.city-layout>.panel:first-child',metas:'.two-col>.panel:first-child',pedidos:'.order-status-panel',coverage:'.coverage-map-panel,.coverage-side',users:':scope>.panel:first-of-type'};
 // Painéis escuros desativados no Painel Comercial (visual clean); a lista fica para referência.
 if(state.module!=='commercial')root.querySelectorAll(featureSelectors[page]||'.__none').forEach(panel=>panel.classList.add('feature-panel'));
 root.querySelectorAll('.panel,.table-wrap').forEach(panel=>panel.classList.add('presentation-panel'));
 for(const c of state.charts){
  if(!c.canvas?.closest('.feature-panel')||c.$panelLookApplied)continue;c.$panelLookApplied=true;
  for(const axis of Object.values(c.options.scales||{})){if(axis.ticks)axis.ticks.color='#a9bfdc';if(axis.grid)axis.grid.color='#2b4466';if(axis.border)axis.border.display=false;}
  if(c.options.plugins?.legend?.labels)c.options.plugins.legend.labels.color='#c2d5ef';
  c.data.datasets.forEach((dataset,i)=>{
   if(c.canvas.id==='portfolioMovementChart')return;
   const base=i===0?'#93c4fa':'#5178a8';if(c.config.type==='line'){dataset.borderColor=base;dataset.pointBackgroundColor=base;}
   dataset.backgroundColor=context=>{const {ctx,chartArea:a}=context.chart;if(!a)return base;const horizontal=c.options.indexAxis==='y',g=horizontal?ctx.createLinearGradient(a.left,0,a.right,0):ctx.createLinearGradient(0,a.bottom,0,a.top);g.addColorStop(0,c.config.type==='line'?'rgba(99,163,236,0.01)':i===0?'#345f98':'#344e70');g.addColorStop(1,c.config.type==='line'?'rgba(108,178,255,.28)':base);return g;};
  });c.update('none');
 }
 if(state.map&&['cidades','coverage'].includes(page))requestAnimationFrame(()=>state.map?.invalidateSize());
}

function drawInactiveList(p){
 const pick=state.inactivePick||{},all=p.inactive||[],rows=all.filter(x=>(!pick.rca||String(x.rca)===pick.rca)&&(!pick.band||(pick.band==='short'?x.isShort:x.isLong)));
 $('#inactiveTable').innerHTML=rows.map(x=>`<tr><td><strong>${esc(x.name)}</strong></td><td>${esc(x.rcaName)}</td><td>${fmtDate(x.last)}</td><td class="align-right">${integer(x.days)}</td><td class="align-right">${money(x.revenue12)}</td><td><span class="badge ${x.isShort?'red':'amber'}">${x.isShort?'Curto':'Perdido'}</span></td></tr>`).join('')||'<tr><td colspan="6">Nenhum cliente nesta seleção.</td></tr>';
 const name=all.find(x=>String(x.rca)===pick.rca)?.rcaName||pick.rca;
 $('#inactiveSelections').innerHTML=`<span>${integer(rows.length)} clientes · fechamento ${fmtDate(p.kpis?.cutoff)}</span><div>${pick.rca?'<button data-clear-inactive="rca">'+esc(name)+' ×</button>':''}${pick.band?'<button data-clear-inactive="band">'+(pick.band==='short'?'Curto prazo':'Perdidos')+' ×</button>':''}<button data-band="short" aria-pressed="${pick.band==='short'}">Curto prazo</button><button data-band="long" aria-pressed="${pick.band==='long'}">Perdidos</button></div>`;
 $$('[data-clear-inactive]').forEach(b=>b.onclick=()=>{state.inactivePick[b.dataset.clearInactive]='';drawInactiveList(p)});
 $$('[data-band]').forEach(b=>b.onclick=()=>{state.inactivePick=state.inactivePick||{};state.inactivePick.band=state.inactivePick.band===b.dataset.band?'':b.dataset.band;drawInactiveList(p)});
 installTableSorting();
}
function mountCoverageFilters(active){
 const bar=$('.filterbar');if(!bar)return;
 bar.classList.toggle('coverage-context',active);
 let root=$('#coverageShared');
 if(!active){state.coverageEntered=false;root?.remove();return;}
 if(!root){root=document.createElement('div');root.id='coverageShared';root.className='coverage-shared';bar.append(root);}
 else if($('#coverageDepartment')&&!root.contains($('#coverageDepartment')))root.replaceChildren();
 const controls=$('#content .coverage-controls'),scope=$('#content .area-scope-panel');
 if(controls)root.append(controls);if(scope)root.append(scope);
 const globalRca=normalizeMulti(state.filters.rca);
 if(!state.coverageEntered){state.coverageEntered=true;const selected=(state.dimensions?.rcas||[]).find(r=>globalRca.includes(String(r.code)));if(selected){const match=coverageRcaOptions(state.coverage?.cities||[],state.coverageFilters.department).find(r=>coverageRcaKey(r.label)===coverageRcaKey(selected.name));if(match)state.coverageFilters.rca=match.key;}}
}
function tableColumnFilterRow(columns,filters={}){
 return '<tr class="log-column-filters">'+columns.map(([key,label])=>'<td>'+(
  label? `<input type="search" aria-label="Filtrar ${esc(label)}" placeholder="Filtrar…" data-table-column="${esc(key)}" value="${esc(filters[key]||'')}">`:''
 )+'</td>').join('')+'</tr>';
}

function enableLogColumnFilters(table){
 if(table.dataset.columnFiltersReady)return;
 const head=table.tHead,headers=head?.rows[0]?.cells;
 if(!headers?.length||!table.tBodies.length||head.rows.length!==1)return;
 const columns=Array.from(headers,(th,index)=>{
  const label=th.textContent.trim().replace(/\s*[↕↑↓]$/,'');
  return [index,th.querySelector('input')||/^(ações|detalhes|selecionar|preenchimento sac)$/i.test(label)?'':label];
 });
 if(!columns.some(([,label])=>label))return;
 table.dataset.columnFiltersReady='1';
 head.insertAdjacentHTML('beforeend',tableColumnFilterRow(columns));
 const inputs=Array.from(head.querySelectorAll('[data-table-column]'));
 const body=table.tBodies[0],empty=body.insertRow();
 empty.className='log-column-empty';
 empty.hidden=true;
 const cell=empty.insertCell();
 cell.colSpan=headers.length;
 cell.textContent='Nenhum registro corresponde aos filtros.';
 head.rows[1].addEventListener('input',()=>{
  const active=inputs.map(input=>[Number(input.dataset.tableColumn),normalize(input.value)]).filter(([,term])=>term);
  let matched=0;
  for(const tbody of table.tBodies){
   for(const row of tbody.rows){
    if(row===empty)continue;
    row.hidden=active.length>0&&(row.cells.length<headers.length||!active.every(([index,term])=>normalize(row.cells[index]?.textContent).includes(term)));
    if(!row.hidden)matched++;
   }
  }
  empty.hidden=!active.length||matched>0;
 });
}

function sortTableRows(table,index,asc){
 const value=cell=>{const t=(cell?.textContent||'').trim();const date=t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(date)return Number(date[3]+date[2]+date[1]);if(/^(?:R\$\s*)?[+-]?[\d.,\s]+(?:%|x|\s*mil|\s*mi)?$/.test(t)){let n=Number(t.replace(/R\$|%|x|mil|mi|\s/g,'').replace(/\./g,'').replace(',','.'));if(/\bmil\b/.test(t))n*=1000;else if(/\bmi\b/.test(t))n*=1000000;return n;}return t;};
 for(const body of table.tBodies){const rows=Array.from(body.rows);if(rows.length<2)continue;rows.sort((a,b)=>{const x=value(a.cells[index]),y=value(b.cells[index]);return (typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),'pt-BR',{numeric:true,sensitivity:'base'}))*(asc?1:-1)});rows.forEach(row=>body.append(row));}
}

function installTableSorting(){
 const root=$('#appView');if(!root)return;
 const enhance=()=>root.querySelectorAll('table').forEach(table=>{
 if(table.closest('.logistics-content'))enableLogColumnFilters(table);
 table.querySelectorAll('thead th').forEach(th=>{
 if(th.dataset.sortReady)return;th.dataset.sortReady='1';
 const title=th.querySelector('[data-log-column-title]'),label=(title||th).textContent.trim();if(!label)return;
 const button=document.createElement('button');button.type='button';button.className='table-sort';button.textContent=label+' ↕';button.setAttribute('aria-label','Ordenar por '+label);if(title)title.replaceWith(button);else th.replaceChildren(button);
 button.onclick=()=>{const asc=th.getAttribute('aria-sort')!=='ascending';table.querySelectorAll('th[aria-sort]').forEach(x=>x.removeAttribute('aria-sort'));th.setAttribute('aria-sort',asc?'ascending':'descending');table.querySelectorAll('.table-sort').forEach(x=>x.textContent=x.textContent.replace(/[↑↓]$/,'↕'));button.textContent=label+(asc?' ↑':' ↓');
 sortTableRows(table,th.cellIndex,asc);
 };
 });});
 enhance();if(!root.dataset.sortObserved){root.dataset.sortObserved='1';let queued=false;new MutationObserver(()=>{if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;enhance()})}).observe(root,{childList:true,subtree:true});}
}

function biApi(url,payload){return api(url,{body:JSON.stringify(payload)});}
// Editor de BI: o administrador monta gráficos, cartões e textos direto nas páginas (arrastar, redimensionar, trocar o tipo).
// Tudo fica num rascunho; os outros perfis só veem depois de "Publicar". Os cálculos rodam no mesmo processamento da base comercial.
const BI={revision:0,published:null,draft:null,editing:false,dirty:false,undo:[],selected:null,last:null,saveTimer:null,status:'',charts:[],host:null,hostPage:null,observer:null};
const BI_METRICS={revenue:'Faturamento',orders:'Pedidos faturados',clients:'Clientes positivados',products:'Produtos vendidos',ticket:'Ticket por pedido',mix:'Mix por cliente',goal:'Meta',attainment:'Atingimento (%)',open:'Pedidos em aberto',openCount:'Quantidade em aberto',blocked:'Valor bloqueado',pending:'Valor pendente',released:'Valor liberado',projection:'Projeção (ritmo + 95% em aberto)',inactiveShort:'Inativos curto prazo',inactiveLong:'Perdidos',newClients:'Novos clientes'};
const BI_DIMS={none:'Total',month:'Mês',year:'Ano',rca:'RCA',supervisor:'Supervisor',department:'Departamento',city:'Cidade',uf:'Estado',product:'Produto',client:'Cliente',status:'Posição do pedido'};
const BI_TYPES={column:'Colunas',bar:'Barras',line:'Linha',area:'Área',pie:'Pizza',doughnut:'Rosca',table:'Tabela',card:'Cartão',text:'Texto'};
const BI_ICONS={column:'M5 20V11M10 20V5M15 20V9M20 20V14',bar:'M4 5h11M4 10h16M4 15h8M4 20h13',line:'M3 18l5-6 4 3 8-9',area:'M3 20V14l5-5 4 3 8-7v15z',pie:'M12 3a9 9 0 1 0 9 9h-9z M14 2v8h8a8 8 0 0 0-8-8',doughnut:'M12 3a9 9 0 1 1-.01 0M12 8a4 4 0 1 0 .01 0',table:'M3 5h18v14H3zM3 10h18M3 15h18M9 5v14',card:'M3 6h18v12H3zM7 13h6M7 10h3',text:'M5 6h14M12 6v13M8 19h8'};
const BI_COLORS={blue:['Azul Rebanho','#223470'],cyan:['Ciano','#148fbd'],green:['Verde','#168a76'],purple:['Roxo','#7952b3'],orange:['Laranja','#d98a21']};
const BI_PALETTE=['#223470','#4a72d1','#148fbd','#168a76','#7cb342','#d98a21','#c0504d','#7952b3','#8593a7','#2c9f9f','#e0a800','#5b6785'];
const BI_COUNT=['clients','orders','products','openCount','inactiveShort','inactiveLong','newClients'];
const BI_OPEN=['open','openCount','blocked','pending','released'];
const BI_GRID={cols:12,row:28,gap:14};
function biConfig(){return BI.editing?BI.draft:BI.published;}
// Também usado pela Logística (listas de período e situação): não remover.
function biOptions(o,v){return Object.entries(o).map(([k,l])=>`<option value="${esc(k)}" ${k===String(v)?'selected':''}>${esc(l)}</option>`).join('');}
function biIsAdmin(){return state.user?.perfil==='ADMIN';}
async function biInit(){try{const r=await biApi('/api/biLayout',{action:'read'});if(!r.ok)throw Error(r.message||'Configurações indisponíveis');Object.assign(BI,{revision:r.revision,published:r.published,draft:r.draft||r.published,versions:r.versions||[]});biNav();}catch(e){console.warn(e);}}
function biNav(){const nav=$('#appMenu nav');if(!nav)return;$$('[data-bi-nav]').forEach(n=>n.remove());const cfg=biConfig();for(const p of cfg?.pages||[]){if(state.user?.perfil!=='DIRETOR'&&!p.roles.includes(state.user?.perfil))continue;PAGE_META[p.id]=[p.title,p.subtitle||'Painel personalizado · filtros comerciais compartilhados'];const b=document.createElement('button');b.className='nav-item'+(state.page===p.id?' active':'');b.dataset.biNav='';b.dataset.page=p.id;b.textContent='▦ '+p.title;b.onclick=()=>{$$('#appMenu .nav-item').forEach(n=>n.classList.toggle('active',n===b));const label=$('#activeMenuLabel');if(label)label.textContent=p.title;state.page=p.id;queryPage();$('#menuClose')?.click();};nav.append(b);}if(biIsAdmin()){const b=document.createElement('button');b.dataset.biNav='';b.className='nav-item';b.textContent='⚙ Configurações e BI';b.onclick=()=>{biSetEditing(false);state.page='bi_settings';queryPage();$('#menuClose')?.click();};nav.append(b);}}
// Regras de combinação (as mesmas que o servidor confere ao salvar).
function biDimsFor(metric){if(['goal','attainment','projection'].includes(metric))return ['none','month','year','rca','supervisor','department'];if(['inactiveShort','inactiveLong','newClients'].includes(metric))return ['none','rca'];if(BI_OPEN.includes(metric))return Object.keys(BI_DIMS).filter(d=>d!=='product');return Object.keys(BI_DIMS).filter(d=>d!=='status');}
function biFix(w){if(w.type==='text'){w.metric='revenue';w.dimension='none';w.comparison='none';return w;}if(w.type==='card')w.dimension='none';const dims=biDimsFor(w.metric);if(!dims.includes(w.dimension))w.dimension=dims.includes('rca')?'rca':dims[0];if(w.comparison==='goal'&&!['none','month','year','rca','supervisor','department'].includes(w.dimension))w.comparison='none';return w;}
function biFmt(w,n){if(n==null||!Number.isFinite(Number(n)))return '—';if(BI_COUNT.includes(w.metric))return integer(n);if(w.metric==='mix')return dec(n);if(w.metric==='attainment')return Number(n).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';return money(n,true);}
function biHit(a,b){return a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;}
// Componentes antigos (sem posição) entram na grade em sequência, pela largura que tinham.
function biPlace(list){const placed=list.filter(w=>Number.isInteger(w.x)&&Number.isInteger(w.y)&&w.w>0&&w.h>0);for(const w of list){if(placed.includes(w))continue;w.w=w.w||({full:12,half:6,third:4}[w.width]||6);w.h=w.h||(w.type==='card'?4:w.type==='text'?4:Math.max(6,Math.round(((w.height||300)+70)/(BI_GRID.row+BI_GRID.gap))));for(let y=0;;y++){let ok=false;for(let x=0;x<=12-w.w;x++){if(!placed.some(o=>biHit({x,y,w:w.w,h:w.h},o))){w.x=x;w.y=y;ok=true;break;}}if(ok)break;}placed.push(w);}}
// Depois de mover: empurra para baixo quem ficou por cima e sobe o que puder, sem deixar buracos.
function biResolve(list,moved){const others=list.filter(w=>w!==moved).sort((a,b)=>a.y-b.y||a.x-b.x),placed=moved?[moved]:[];for(const w of others){let hit;while((hit=placed.find(o=>biHit(w,o))))w.y=hit.y+hit.h;placed.push(w);}const order=[...list].sort((a,b)=>a.y-b.y||a.x-b.x);for(const w of order){while(w.y>0&&!list.some(o=>o!==w&&biHit({...w,y:w.y-1},o)))w.y--;}}
function biPageWidgets(page,cfg=biConfig()){return (cfg?.widgets||[]).filter(w=>w.page===page&&!w.hidden);}
function biFind(id){return BI.draft?.widgets.find(w=>w.id===id);}
function biRich(src){let html='',list=false;const inline=s=>esc(s).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>');for(const l of String(src||'').split('\n')){if(/^\s*[-•]\s+/.test(l)){if(!list){html+='<ul>';list=true;}html+='<li>'+inline(l.replace(/^\s*[-•]\s+/,''))+'</li>';continue;}if(list){html+='</ul>';list=false;}if(/^##\s+/.test(l))html+='<h4>'+inline(l.slice(3))+'</h4>';else if(/^#\s+/.test(l))html+='<h3>'+inline(l.slice(2))+'</h3>';else if(l.trim())html+='<p>'+inline(l)+'</p>';}if(list)html+='</ul>';return html||'<p class="ov-s">Texto vazio.</p>';}
function biIcon(t){return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${BI_ICONS[t]}"/></svg>`;}
const BI_LABELS={id:'biLabels',afterDatasetsDraw(c,args,o){if(!o?.on)return;const ctx=c.ctx,type=c.config.type;ctx.save();ctx.font='600 10px Inter,system-ui,sans-serif';c.data.datasets.forEach((ds,di)=>{const meta=c.getDatasetMeta(di);if(meta.hidden)return;const total=ds.data.reduce((a,b)=>a+(Number(b)||0),0);meta.data.forEach((el,i)=>{const v=ds.data[i];if(v==null||!Number.isFinite(Number(v)))return;if(type==='pie'||type==='doughnut'){const share=total?v/total:0;if(share<.05)return;const p=el.tooltipPosition();ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(Math.round(share*100)+'%',p.x,p.y);return;}if(di>0)return;const t=o.fmt(v);ctx.fillStyle='#334155';if(c.options.indexAxis==='y'){ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillText(t,el.x+5,el.y);}else{ctx.textAlign='center';ctx.textBaseline='bottom';ctx.fillText(t,el.x,el.y-4);}});});ctx.restore();}};
function biDestroyCharts(){for(const c of BI.charts){try{c.$motionCleanup?.();c.destroy();}catch{}const i=state.charts.indexOf(c);if(i>=0)state.charts.splice(i,1);}BI.charts=[];}
function biDrawChart(body,w,rows){const holder=document.createElement('div');holder.className='bi-canvas';const canvas=document.createElement('canvas');holder.append(canvas);body.append(holder);const color=BI_COLORS[w.color]?.[1]||'#223470',round=['pie','doughnut'].includes(w.type),horizontal=w.type==='bar',cmp=w.comparison!=='none';const fmt=n=>biFmt(w,n);const tick=v=>BI_COUNT.includes(w.metric)?integer(v):w.metric==='attainment'?v+'%':w.metric==='mix'?dec(v):money(v,true);const click=(e,items)=>{if(!w.interaction||BI.editing||!items.length)return;const r=rows[items[0].index];if(r&&['rca','department','supervisor','uf'].includes(w.dimension)){state.filters[w.dimension]=normalizeMulti(state.filters[w.dimension]).includes(String(r.key))?[]:[String(r.key)];setupFilters();queryPage();}};const ds=[{label:BI_METRICS[w.metric],data:rows.map(r=>r.value),backgroundColor:round?rows.map((_,i)=>BI_PALETTE[i%BI_PALETTE.length]):w.type==='area'?color+'33':color,borderColor:round?'#fff':color,borderWidth:round?2:w.type==='line'||w.type==='area'?2.5:0,fill:w.type==='area',tension:.3,pointRadius:w.type==='line'?3:0,borderRadius:['bar','column'].includes(w.type)?5:0,maxBarThickness:46}];if(cmp&&!round)ds.push({label:w.comparison==='goal'?'Meta':w.comparison==='year'?'Ano anterior':'Mês anterior',data:rows.map(r=>r.comparison),backgroundColor:'#c9d6ee',borderColor:'#9cb6dc',borderWidth:w.type==='line'||w.type==='area'?2:0,borderDash:[4,3],pointRadius:0,borderRadius:5,maxBarThickness:46});const scale=valueAxis=>({grid:{color:'#EEF0F5',display:true},border:{display:false},ticks:{color:'#7A8294',font:{size:10},...(valueAxis?{callback:tick}:{})}});const c=new Chart(canvas,{type:round?w.type:['bar','column'].includes(w.type)?'bar':'line',data:{labels:rows.map(r=>r.label),datasets:ds},plugins:[BI_LABELS],options:{responsive:true,maintainAspectRatio:false,animation:BI.editing?false:chartMotionOptions(),indexAxis:horizontal?'y':'x',onClick:click,layout:{padding:{top:w.showValues&&!horizontal&&!round?18:4,right:w.showValues&&horizontal?62:4}},plugins:{biLabels:{on:!!w.showValues,fmt},legend:{display:!!w.legend||(cmp&&!round),position:round?'right':'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:{backgroundColor:'#fff',titleColor:'#1E285F',bodyColor:'#4D556B',borderColor:'#D9DDEA',borderWidth:1,padding:10,callbacks:{label:ctx=>(ds.length>1?ctx.dataset.label+': ':'')+fmt(ctx.raw)}}},...(round?{cutout:w.type==='doughnut'?'58%':0}:{scales:{x:{...scale(horizontal),grid:{display:horizontal,color:'#EEF0F5'}},y:{...scale(!horizontal),grid:{display:!horizontal,color:'#EEF0F5'}}}})}});BI.charts.push(c);state.charts.push(c);}
function biDrawWidget(grid,w,payload){const el=document.createElement('section');el.className='bi-w ov-card bi-t-'+w.type+(w.type==='text'?' bi-tone-'+(w.tone||'plain'):'')+(BI.editing&&BI.selected===w.id?' is-selected':'');el.dataset.id=w.id;el.style.gridColumn=(w.x+1)+' / span '+w.w;el.style.gridRow=(w.y+1)+' / span '+w.h;el.style.setProperty('--h',w.h);const data=payload?.bi?.find(x=>x.id===w.id),rows=data?.rows||[];
 const tools=BI.editing?`<div class="bi-w-tools ov-noprint"><select data-bi-type title="Trocar o tipo" aria-label="Tipo de componente">${Object.entries(BI_TYPES).map(([k,l])=>`<option value="${k}" ${k===w.type?'selected':''}>${l}</option>`).join('')}</select><button type="button" data-bi-act="edit" title="Editar">⚙</button><button type="button" data-bi-act="copy" title="Duplicar">⧉</button><button type="button" data-bi-act="del" title="Excluir">✕</button></div><span class="bi-w-resize ov-noprint" title="Puxe para mudar o tamanho"></span>`:'';
 const head=w.type==='text'?(BI.editing?'<div class="bi-w-head bi-w-drag" title="Arraste para mover"></div>':''):`<header class="bi-w-head" ${BI.editing?'title="Arraste para mover"':''}><h3>${esc(w.title||'')}</h3>${w.subtitle?`<p class="ov-s">${esc(w.subtitle)}</p>`:''}</header>`;
 el.innerHTML=tools+head+'<div class="bi-w-body"></div>';grid.append(el);const body=$('.bi-w-body',el);
 if(w.type==='text'){body.className='bi-w-body bi-text bi-size-'+(w.size||'md')+(w.align==='center'?' bi-center':'');body.innerHTML=biRich(w.text);return;}
 if(data?.error){body.innerHTML=`<p class="ov-s">${esc(data.error)}</p>`;return;}
 if(!data){body.innerHTML='<p class="ov-s">Calculando…</p>';return;}
 if(w.type==='card'){const r=rows[0]||{},ch=r.change;const label=w.comparison==='goal'?'da meta':w.comparison==='year'?'vs ano anterior':w.comparison==='previous'?'vs mês anterior':'';const ref=w.comparison==='goal'&&r.comparison>0&&r.value!=null?`<span class="bi-chip">${pct(r.value/r.comparison*100)} ${label}</span>`:ch!=null?`<span class="bi-chip ${ch>=0?'up':'down'}">${ch>=0?'▲':'▼'} ${Math.abs(ch).toLocaleString('pt-BR',{maximumFractionDigits:1})}% ${label}</span>`:'';body.innerHTML=`<p class="bi-card-v" style="color:${BI_COLORS[w.color]?.[1]||'#0f1b3d'}">${biFmt(w,r.value)}</p>${ref}${r.comparison!=null&&w.comparison!=='none'?`<p class="ov-s">Referência: ${biFmt(w,r.comparison)}</p>`:''}`;return;}
 if(!rows.length){body.innerHTML='<p class="ov-s">Sem dados para os filtros escolhidos.</p>';return;}
 if(w.type==='table'){const cmp=w.comparison!=='none';body.classList.add('bi-scroll');body.innerHTML=`<table class="ov-table bi-table"><thead><tr><th>${esc(BI_DIMS[w.dimension])}</th><th class="num">${esc(BI_METRICS[w.metric])}</th>${cmp?'<th class="num">Referência</th><th class="num">Variação</th>':''}</tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.label)}</td><td class="num">${biFmt(w,r.value)}</td>${cmp?`<td class="num">${biFmt(w,r.comparison)}</td><td class="num ${r.change==null?'':r.change>=0?'bi-up':'bi-down'}">${r.change==null?'—':(r.change>=0?'+':'')+r.change.toLocaleString('pt-BR',{maximumFractionDigits:1})+'%'}</td>`:''}</tr>`).join('')}</tbody></table>`;return;}
 biDrawChart(body,w,rows);}
function biRender(page,payload){BI.last={page,payload};biDestroyCharts();$('#biHost')?.remove();BI.host=null;biEnsureEditButton();if(page==='bi_settings')return;biApplyNative(page);const cfg=biConfig();if(!cfg){biEditBar();return;}const custom=page.startsWith('bi_');if(custom)$('#content').innerHTML='';const ws=biPageWidgets(page,cfg);biPlace(ws);
 if(!ws.length&&!BI.editing&&!custom){biEditBar();return;}
 const host=document.createElement('section');host.id='biHost';host.className='bi-host'+(BI.editing?' is-editing':'')+(custom?' is-custom':'');
 host.innerHTML=custom?'':`<div class="bi-sec-head"><p class="ov-k">Gráficos personalizados</p>${BI.editing?'<span class="ov-s ov-noprint">Arraste o componente para mover · puxe o canto azul para mudar o tamanho · clique para editar</span>':''}</div>`;
 const grid=document.createElement('div');grid.className='bi-grid2';host.append(grid);$('#content').append(host);BI.host=host;BI.hostPage=page;
 if(!ws.length)grid.innerHTML=`<div class="bi-empty">${BI.editing?'Nenhum componente nesta página ainda. Use “+ Gráfico”, “+ Cartão” ou “+ Texto” na barra de edição.':'Esta página ainda não tem componentes.'}</div>`;
 for(const w of ws)biDrawWidget(grid,w,payload);
 if(BI.editing)biBindGrid(grid,ws);
 biWatchHost();biEditBar();biPanel();}
// Algumas páginas redesenham o conteúdo depois de carregar dados do servidor; os gráficos personalizados voltam para o fim.
function biWatchHost(){const content=$('#content');if(!content||BI.observer)return;BI.observer=new MutationObserver(()=>{if(BI.applying||state.module!=='commercial')return;if(BI.host&&!BI.host.isConnected&&BI.hostPage===state.page)content.append(BI.host);if((BI.editing||biConfig()?.layouts?.[state.page])&&BI_NATIVE_PAGES.includes(state.page)&&[...content.children].some(c=>biIsBlock(c)&&c.id!=='biHost'&&!c.classList.contains('bi-native'))){clearTimeout(BI.nativeTimer);BI.nativeTimer=setTimeout(()=>biApplyNative(state.page),30);}});BI.observer.observe(content,{childList:true});}
function biRerender(){if(BI.last&&BI.last.page===state.page)biRender(BI.last.page,BI.last.payload);}
function biRequery(){biDestroyCharts();queryPage();}
function biPush(){BI.undo.push(JSON.stringify(BI.draft));if(BI.undo.length>40)BI.undo.shift();}
function biChanged(requery){BI.dirty=true;biStatus('Alterações não salvas…');clearTimeout(BI.saveTimer);BI.saveTimer=setTimeout(biSaveDraft,1500);biNav();if(requery)biRequery();else biRerender();}
function biStatus(t,error){BI.status=t;BI.statusError=!!error;const s=$('#biEditBar .bi-bar-status');if(s){s.textContent=t;s.classList.toggle('is-error',!!error);}}
async function biSaveDraft(){clearTimeout(BI.saveTimer);if(!BI.dirty)return true;biStatus('Salvando rascunho…');try{const r=await biApi('/api/biLayout',{action:'draft',revision:BI.revision,config:BI.draft});if(!r.ok)throw Error(r.message||r.error||'Não foi possível salvar');BI.dirty=false;biStatus('Rascunho salvo às '+new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}));return true;}catch(e){biStatus('Rascunho não salvo: '+e.message,true);return false;}}
async function biSave(action='draft',extra={}){try{if(action!=='draft'&&BI.dirty&&action==='publish'&&!(await biSaveDraft()))return;const r=await biApi('/api/biLayout',{action,revision:BI.revision,config:BI.draft,...extra});if(!r.ok)throw Error(r.message||r.error||'Não foi possível salvar');if(action!=='draft'){await biInit();BI.dirty=false;BI.undo=[];}biToast(r.message||'Salvo');biNav();if(state.page==='bi_settings')biSettings();else biRequery();}catch(e){alert(e.message);}}
function biToast(t){let el=$('#biToast');if(!el){el=document.createElement('div');el.id='biToast';el.className='bi-toast ov-noprint';el.setAttribute('role','status');document.body.append(el);}el.textContent=t;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove('show'),3200);}
function biEnsureEditButton(){const right=$('.topbar-right');let b=$('#biEditBtn');const show=biIsAdmin()&&state.module==='commercial'&&!['bi_settings','users','teams'].includes(state.page);if(!b&&right&&show){right.insertAdjacentHTML('afterbegin','<button type="button" class="btn bi-edit-btn ov-noprint" id="biEditBtn"></button>');b=$('#biEditBtn');b.onclick=()=>biSetEditing(!BI.editing);}if(b){b.hidden=!show;b.textContent=BI.editing?'✓ Sair da edição':'✎ Editar página';b.classList.toggle('primary',BI.editing);}}
async function biSetEditing(on){if(on===BI.editing)return;if(on){if(!BI.draft){await biInit();if(!BI.draft){alert('Configurações indisponíveis. Reabra o aplicativo.');return;}}BI.editing=true;BI.undo=[];biStatus(JSON.stringify(BI.draft)!==JSON.stringify(BI.published)?'Rascunho com alterações ainda não publicadas':'Rascunho igual ao publicado');}else{if(BI.dirty)await biSaveDraft();BI.editing=false;BI.selected=null;$('#biPanel')?.remove();document.body.classList.remove('bi-panel-open');$('#biEditBar')?.remove();if(JSON.stringify(BI.draft)!==JSON.stringify(BI.published))biToast('O rascunho ficou guardado. Clique em “Publicar” para os outros usuários verem.');}document.body.classList.toggle('bi-editing',BI.editing);biNav();biEnsureEditButton();if(state.page==='bi_settings')biSettings();else biRequery();}
function biEditBar(){let bar=$('#biEditBar');if(!BI.editing||state.module!=='commercial'){bar?.remove();return;}if(!bar){bar=document.createElement('div');bar.id='biEditBar';bar.className='bi-bar ov-noprint';bar.innerHTML=`<b>Modo edição</b><span class="bi-bar-status"></span><span class="bi-sep"></span><button type="button" data-bi-bar="chart">+ Gráfico</button><button type="button" data-bi-bar="card">+ Cartão</button><button type="button" data-bi-bar="text">+ Texto</button><span class="bi-sep"></span><button type="button" data-bi-bar="page">Página…</button><button type="button" data-bi-bar="newpage">+ Nova página</button><span class="bi-sep"></span><button type="button" data-bi-bar="undo">Desfazer</button><button type="button" data-bi-bar="versions">Versões</button><button type="button" data-bi-bar="publish" class="primary">Publicar</button><button type="button" data-bi-bar="exit">Sair</button>`;document.body.append(bar);bar.onclick=e=>{const k=e.target.closest('[data-bi-bar]')?.dataset.biBar;if(k)biBarAction(k);};}biStatus(BI.status,BI.statusError);const u=$('[data-bi-bar="undo"]',bar);if(u)u.disabled=!BI.undo.length;}
function biBarAction(k){if(k==='exit')return biSetEditing(false);if(k==='undo'){const prev=BI.undo.pop();if(!prev)return;BI.draft=JSON.parse(prev);BI.selected=null;biChanged(true);return;}if(k==='publish'){if(confirm('Publicar o rascunho? Todos os usuários com acesso passam a ver estes gráficos e páginas.'))biSave('publish');return;}if(k==='versions')return biVersions();if(k==='newpage')return biPageDialog(null);if(k==='page')return biPageDialog(state.page);if(['chart','card','text'].includes(k))biAdd(k);}
function biAdd(kind){const ws=biPageWidgets(state.page,BI.draft);biPlace(ws);const bottom=ws.reduce((m,w)=>Math.max(m,w.y+w.h),0);const id='w_'+Date.now().toString(36);const base={id,page:state.page,title:'',subtitle:'',type:'column',metric:'revenue',dimension:'rca',comparison:'none',sort:'desc',limit:10,width:'half',height:300,color:'blue',interaction:true,hidden:false,showValues:true,legend:false,x:0,y:bottom,w:6,h:9};const w=kind==='text'?{...base,type:'text',title:'',text:'# Título\nEscreva aqui. Use **negrito** e linhas começando com - para listas.',size:'md',align:'left',tone:'plain',w:12,h:3}:kind==='card'?{...base,type:'card',title:'Faturamento',dimension:'none',comparison:'previous',w:3,h:4}:{...base,title:'Faturamento por RCA'};biFix(w);biPush();BI.draft.widgets.push(w);BI.selected=id;biChanged(kind!=='text');setTimeout(()=>$(`.bi-w[data-id="${id}"]`)?.scrollIntoView({behavior:'smooth',block:'center'}),400);}
function biBindGrid(grid,ws){grid.addEventListener('change',e=>{const sel=e.target.closest('[data-bi-type]');if(!sel)return;const w=biFind(sel.closest('.bi-w').dataset.id);if(!w)return;biPush();const wasData=w.type==='card'||sel.value==='card'||w.type==='text'||sel.value==='text';if(['pie','doughnut'].includes(sel.value)&&!['pie','doughnut'].includes(w.type))w.legend=true;w.type=sel.value;if(w.type==='text'&&!w.text)w.text=w.title||'Texto';if(w.type!=='text'&&!w.title)w.title=BI_METRICS[w.metric]||'Gráfico';biFix(w);BI.selected=w.id;biChanged(wasData);});
 grid.addEventListener('click',e=>{const act=e.target.closest('[data-bi-act]');const el=e.target.closest('.bi-w');if(!el)return;const w=biFind(el.dataset.id);if(!w)return;if(act){const a=act.dataset.biAct;if(a==='edit'){BI.selected=w.id;$$('.bi-w',grid).forEach(x=>x.classList.toggle('is-selected',x===el));biPanel(true);}else if(a==='copy'){biPush();const c={...structuredClone(w),id:'w_'+Date.now().toString(36),title:w.title?w.title+' (cópia)':'',y:w.y+w.h};BI.draft.widgets.push(c);biResolve(biPageWidgets(state.page,BI.draft),c);BI.selected=c.id;biChanged(true);}else if(a==='del'){if(!confirm('Excluir este componente do rascunho?'))return;biPush();BI.draft.widgets=BI.draft.widgets.filter(x=>x!==w);if(BI.selected===w.id)BI.selected=null;biResolve(biPageWidgets(state.page,BI.draft),null);biChanged(false);}return;}if(e.target.closest('.bi-w-tools')||el.dataset.justDragged)return;if(BI.selected!==w.id){BI.selected=w.id;$$('.bi-w',grid).forEach(x=>x.classList.toggle('is-selected',x===el));biPanel();}});
 grid.addEventListener('pointerdown',e=>{if(e.button!==0)return;const el=e.target.closest('.bi-w');if(!el||e.target.closest('.bi-w-tools'))return;const resize=!!e.target.closest('.bi-w-resize');if(!resize&&e.target.closest('input,select,textarea,button,a'))return;const w=biFind(el.dataset.id);if(!w)return;e.preventDefault();const rect=grid.getBoundingClientRect(),colW=(rect.width+BI_GRID.gap)/12,rowH=BI_GRID.row+BI_GRID.gap,start={x:e.clientX,y:e.clientY,wx:w.x,wy:w.y,ww:w.w,wh:w.h};let ghost=null,started=false;let next={x:w.x,y:w.y,w:w.w,h:w.h};const place=()=>{if(!ghost){ghost=document.createElement('div');ghost.className='bi-ghost';grid.append(ghost);el.classList.add('is-dragging');}ghost.style.gridColumn=(next.x+1)+' / span '+next.w;ghost.style.gridRow=(next.y+1)+' / span '+next.h;};
  const move=ev=>{if(!started){if(Math.abs(ev.clientX-start.x)+Math.abs(ev.clientY-start.y)<5)return;started=true;}const dx=Math.round((ev.clientX-start.x)/colW),dy=Math.round((ev.clientY-start.y)/rowH);if(resize){next={...next,w:Math.max(2,Math.min(12-start.wx,start.ww+dx)),h:Math.max(2,Math.min(40,start.wh+dy))};el.style.gridColumn=(w.x+1)+' / span '+next.w;el.style.gridRow=(w.y+1)+' / span '+next.h;}else{next={...next,x:Math.max(0,Math.min(12-start.ww,start.wx+dx)),y:Math.max(0,start.wy+dy)};el.style.transform=`translate(${ev.clientX-start.x}px,${ev.clientY-start.y}px)`;}place();};
  const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);if(!started)return;el.dataset.justDragged='1';setTimeout(()=>delete el.dataset.justDragged,0);ghost?.remove();el.classList.remove('is-dragging');el.style.transform='';if(next.x===w.x&&next.y===w.y&&next.w===w.w&&next.h===w.h){el.style.gridColumn=(w.x+1)+' / span '+w.w;el.style.gridRow=(w.y+1)+' / span '+w.h;return;}biPush();Object.assign(w,next);biResolve(biPageWidgets(state.page,BI.draft),w);BI.selected=w.id;biChanged(false);};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);});}
// Painel lateral (como o "Visualizações / Campos" do Power BI).
function biPanel(force){let d=$('#biPanel');const w=BI.editing?biFind(BI.selected):null;document.body.classList.toggle('bi-panel-open',!!(w&&w.page===state.page));if(!w||w.page!==state.page){d?.remove();return;}if(!d){d=document.createElement('aside');d.id='biPanel';d.className='bi-panel ov-noprint';document.body.append(d);}const key=[w.id,w.type,w.metric,w.dimension,w.comparison,w.sort,w.wholeYear].join('|');if(d.dataset.key===key&&!force)return;d.dataset.key=key;const opt=(o,v,allowed)=>Object.entries(o).filter(([k])=>!allowed||allowed.includes(k)).map(([k,l])=>`<option value="${esc(k)}" ${k===String(v)?'selected':''}>${esc(Array.isArray(l)?l[0]:l)}</option>`).join('');const isText=w.type==='text',isCard=w.type==='card';const goalDims=['none','month','year','rca','supervisor','department'];
 d.innerHTML=`<div class="bi-panel-head"><b>${isText?'Texto':'Componente'}</b><button type="button" data-bi-close title="Fechar">✕</button></div>
 <p class="bi-plabel">Visualização</p><div class="bi-typegrid">${Object.entries(BI_TYPES).map(([k,l])=>`<button type="button" data-bi-settype="${k}" class="${k===w.type?'on':''}" title="${l}">${biIcon(k)}<span>${l}</span></button>`).join('')}</div>
 ${isText?`<label>Texto<textarea data-f="text" rows="9" maxlength="3000">${esc(w.text||'')}</textarea></label><p class="ov-s">Use <b>#</b> no início da linha para título, <b>**palavra**</b> para negrito e <b>-</b> para lista.</p><label>Tamanho da letra<select data-f="size">${opt({sm:'Pequena',md:'Média',lg:'Grande'},w.size||'md')}</select></label><label>Alinhamento<select data-f="align">${opt({left:'À esquerda',center:'Centralizado'},w.align||'left')}</select></label><label>Fundo<select data-f="tone">${opt({plain:'Branco',soft:'Azul claro',dark:'Azul Rebanho'},w.tone||'plain')}</select></label>`:`
 <label>Título<input data-f="title" maxlength="100" value="${esc(w.title||'')}"></label>
 <label>Subtítulo<input data-f="subtitle" maxlength="160" value="${esc(w.subtitle||'')}" placeholder="Opcional"></label>
 <label>Indicador (valores)<select data-f="metric">${opt(BI_METRICS,w.metric)}</select></label>
 ${isCard?'':`<label>Agrupamento (eixo)<select data-f="dimension">${opt(BI_DIMS,w.dimension,biDimsFor(w.metric))}</select></label>`}
 <label>Comparação<select data-f="comparison">${opt({none:'Sem comparação',previous:'Mês anterior',year:'Ano anterior',goal:'Meta'},w.comparison,['none','previous','year'].concat(goalDims.includes(w.dimension)?['goal']:[]))}</select></label>
 ${isCard?'':`<label>Ordenação<select data-f="sort">${opt({desc:'Maior para menor',asc:'Menor para maior',label:'Pela ordem dos nomes'},w.sort)}</select></label><label>Quantos itens mostrar<input data-f="limit" type="number" min="3" max="50" value="${w.limit||10}"></label>`}
 ${isCard?'':`<label class="bi-check"><input type="checkbox" data-f="wholeYear" ${w.wholeYear?'checked':''}> Mostrar o ano todo (ignora o filtro de mês)</label>`}
 <label>Cor<select data-f="color">${opt(BI_COLORS,w.color)}</select></label>
 ${isCard||w.type==='table'?'':`<label class="bi-check"><input type="checkbox" data-f="showValues" ${w.showValues?'checked':''}> Mostrar valores no gráfico</label><label class="bi-check"><input type="checkbox" data-f="legend" ${w.legend?'checked':''}> Mostrar legenda</label><label class="bi-check"><input type="checkbox" data-f="interaction" ${w.interaction?'checked':''}> Filtrar a página ao clicar (RCA, supervisor, departamento ou estado)</label>`}
 <p class="ov-s bi-hint">Os números seguem os filtros do topo (ano, mês, supervisão, RCA…). Meta e projeção: total, mês, ano, RCA, supervisor ou departamento. Inativos e novos: total ou RCA.</p>`}
 <div class="bi-panel-foot"><button type="button" data-bi-pact="copy">Duplicar</button><button type="button" data-bi-pact="del" class="danger">Excluir</button></div>`;
 $('[data-bi-close]',d).onclick=()=>{BI.selected=null;d.remove();document.body.classList.remove('bi-panel-open');$$('.bi-w.is-selected').forEach(x=>x.classList.remove('is-selected'));};
 $$('[data-bi-settype]',d).forEach(b=>b.onclick=()=>{const t=b.dataset.biSettype,prevType=w.type;if(t===w.type)return;biPush();const wasData=['card','text'].includes(w.type)||['card','text'].includes(t);w.type=t;if(['pie','doughnut'].includes(t)&&!['pie','doughnut'].includes(prevType))w.legend=true;if(t==='text'&&!w.text)w.text=w.title||'Texto';if(t!=='text'&&!w.title)w.title=BI_METRICS[w.metric]||'Gráfico';if(t==='card'){w.w=Math.min(w.w,4);w.h=Math.min(w.h,5);}biFix(w);biChanged(wasData);});
 const data=['metric','dimension','comparison','sort','limit','wholeYear'];let typing=null;
 $$('[data-f]',d).forEach(inp=>{const f=inp.dataset.f,ev=inp.tagName==='SELECT'||inp.type==='checkbox'?'change':'input';inp.addEventListener(ev,()=>{if(ev==='input'){if(!typing){biPush();typing=true;}}else biPush();let v=inp.type==='checkbox'?inp.checked:inp.value;if(f==='limit'){v=Math.max(3,Math.min(50,Number(v)||10));}w[f]=v;if(f==='dimension'&&['month','year'].includes(v)){w.sort='label';if(v==='month')w.wholeYear=true;}biFix(w);if(ev==='input'){BI.dirty=true;biStatus('Alterações não salvas…');clearTimeout(BI.saveTimer);BI.saveTimer=setTimeout(biSaveDraft,1500);clearTimeout(inp._t);inp._t=setTimeout(()=>{typing=null;biRerender();},350);return;}biChanged(data.includes(f));});});
 $$('[data-bi-pact]',d).forEach(b=>b.onclick=()=>{const el=document.querySelector(`.bi-w[data-id="${w.id}"] [data-bi-act="${b.dataset.biPact}"]`);el?.click();});}
// Página: renomear, subtítulo, quem vê e excluir (só páginas criadas aqui). Também cria páginas novas.
function biPageDialog(pageId){const c=BI.draft,custom=pageId&&pageId.startsWith('bi_')?c.pages.find(p=>p.id===pageId):null;const creating=pageId===null;if(!creating&&!custom){if(c.layouts?.[pageId]){if(confirm('Esta página tem a arrumação alterada (ordem, largura, blocos ocultos ou tipo de gráfico). Voltar ao layout original desta página?\n\nOs gráficos personalizados que você adicionou continuam.')){biPush();delete c.layouts[pageId];biChanged(true);}}else alert('As páginas fixas (Visão Geral, Pedidos, Carteira…) não podem ser renomeadas. Você pode mover, mudar a largura, ocultar e trocar o tipo dos gráficos delas, e adicionar gráficos, cartões e textos.');return;}const p=custom||{id:'bi_'+Date.now().toString(36),title:'',subtitle:'',roles:['ADMIN']};const roles={ADMIN:'Administrador',GERENTE:'Gerente',SUPERVISOR:'Supervisor',RCA:'RCA'};const d=document.createElement('dialog');d.className='bi-dialog2';d.innerHTML=`<form method="dialog"><h2>${creating?'Nova página':'Configurar página'}</h2><label>Nome da página<input name="title" maxlength="70" required value="${esc(p.title)}" placeholder="Ex.: Análise de vendas"></label><label>Subtítulo<input name="subtitle" maxlength="160" value="${esc(p.subtitle||'')}" placeholder="Opcional"></label><fieldset><legend>Quem vê esta página (a Diretoria sempre vê)</legend>${Object.entries(roles).map(([k,l])=>`<label class="bi-check"><input type="checkbox" name="roles" value="${k}" ${p.roles.includes(k)?'checked':''} ${k==='ADMIN'?'disabled':''}> ${l}</label>`).join('')}</fieldset><div class="bi-dialog-actions">${custom?'<button type="button" class="danger" data-del>Excluir página</button>':''}<span></span><button value="cancel">Cancelar</button><button type="button" class="primary" data-ok>${creating?'Criar página':'Aplicar'}</button></div></form>`;document.body.append(d);d.showModal();d.onclose=()=>d.remove();
 $('[data-ok]',d).onclick=()=>{const f=new FormData($('form',d)),title=String(f.get('title')||'').trim();if(!title){alert('Dê um nome para a página.');return;}if(creating&&c.pages.length>=20){alert('Use até 20 páginas personalizadas.');return;}biPush();const next={...p,title:title.slice(0,70),subtitle:String(f.get('subtitle')||'').trim().slice(0,160),roles:['ADMIN',...f.getAll('roles').filter(r=>r!=='ADMIN')]};if(creating)c.pages.push(next);else Object.assign(custom,next);d.close();biNav();if(creating){state.page=next.id;$$('#appMenu .nav-item').forEach(n=>n.classList.toggle('active',n.dataset.page===next.id));}PAGE_META[next.id]=[next.title,next.subtitle||'Painel personalizado · filtros comerciais compartilhados'];biChanged(true);};
 $('[data-del]',d)?.addEventListener('click',()=>{if(!confirm('Excluir a página “'+p.title+'” e todos os componentes dela do rascunho?'))return;biPush();c.pages=c.pages.filter(x=>x.id!==p.id);c.widgets=c.widgets.filter(w=>w.page!==p.id);d.close();state.page='overview';$$('#appMenu .nav-item').forEach(n=>n.classList.toggle('active',n.dataset.page==='overview'));biChanged(true);});}
function biVersions(){const d=document.createElement('dialog');d.className='bi-dialog2';d.innerHTML=`<form method="dialog"><h2>Versões publicadas</h2><p class="ov-s">Voltar uma versão publica de novo aquela configuração para todos. O rascunho atual é substituído.</p><div class="bi-versions">${(BI.versions||[]).map(v=>`<div><span>Revisão ${v.revision} · ${esc(v.at?new Date(v.at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}):'')}${v.by?' · '+esc(v.by):''}</span><button type="button" data-v="${v.revision}">Voltar para esta</button></div>`).join('')||'<p class="ov-s">Ainda não há versões anteriores.</p>'}</div><div class="bi-dialog-actions"><span></span><button value="cancel">Fechar</button></div></form>`;document.body.append(d);d.showModal();d.onclose=()=>d.remove();$$('[data-v]',d).forEach(b=>b.onclick=()=>{if(!confirm('Voltar para a revisão '+b.dataset.v+'? Ela passa a valer para todos.'))return;d.close();biSave('restore',{version:Number(b.dataset.v)});});}
function biSettings(){const c=BI.draft;if(!c){$('#content').textContent='Configurações indisponíveis. Reabra o aplicativo para tentar novamente.';return;}$('#pageTitle').textContent='Configurações e BI';$('#pageSubtitle').textContent='Gráficos e páginas personalizadas';const pageName=id=>PAGE_META[id]?.[0]||c.pages.find(p=>p.id===id)?.title||id;$('#content').innerHTML=`<div class="panel bi-settings"><h2>Gráficos e páginas personalizadas</h2><p>Para montar gráficos, abra qualquer página comercial e clique em <b>✎ Editar página</b> no topo. Lá você adiciona gráficos, cartões e textos, arrasta, muda o tamanho e cria páginas novas. Nada aparece para os outros usuários até você clicar em <b>Publicar</b>.</p><h3>Componentes no rascunho</h3><div class="table-wrap"><table><thead><tr><th>Título</th><th>Página</th><th>Tipo</th><th>Indicador</th><th>Ações</th></tr></thead><tbody>${c.widgets.map((w,i)=>`<tr><td>${esc(w.title||(w.type==='text'?String(w.text||'').split('\n')[0].replace(/^#+\s*/,''):''))}</td><td>${esc(pageName(w.page))}</td><td>${esc(BI_TYPES[w.type]||w.type)}</td><td>${w.type==='text'?'—':esc(BI_METRICS[w.metric])}</td><td><button data-bi-hide="${i}">${w.hidden?'Mostrar':'Ocultar'}</button><button data-bi-delete="${i}">Excluir</button></td></tr>`).join('')||'<tr><td colspan="5">Nenhum componente ainda.</td></tr>'}</tbody></table></div><div class="bi-actions"><button id="biDraft">Salvar rascunho</button><button id="biPublish">Publicar</button><button id="biExport">Exportar configuração</button><label>Importar configuração<input id="biImport" type="file" accept="application/json"></label></div><h3>Versões publicadas</h3><div class="bi-actions">${(BI.versions||[]).map(v=>`<button data-bi-restore="${v.revision}">Restaurar revisão ${v.revision} · ${esc(v.at)}</button>`).join('')||'Ainda não há versões anteriores.'}</div><h3>Atualizar as bases</h3><p>Mudou supervisor, vendedor, meta ou cliente na base auxiliar? Use <b>Atualizar equipes e metas</b>: troca só esses cadastros e leva poucos segundos. <b>Atualizar vendas</b> refaz tudo, como o botão do topo, e pode levar alguns minutos.</p><div class="bi-actions"><button id="biRefreshTeams">Atualizar equipes e metas</button><button id="biRefreshSales">Atualizar vendas</button></div><p id="biRefreshText">${esc(BI.refreshNote||'')}</p><h3>Fontes e atualização</h3><button id="biDiag">Consultar diagnóstico</button> <button id="biUnlock" title="Retoma a sincronização de vendas quando ela fica parada. Não apaga dados.">Destravar atualização</button><pre id="biDiagText"></pre></div>`;
$('#biDraft').onclick=()=>biSave();$('#biPublish').onclick=()=>{if(confirm('Publicar o rascunho para todos?'))biSave('publish');};$('#biExport').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(c,null,2)],{type:'application/json'}));a.download='rebanho-bi.json';a.click();URL.revokeObjectURL(a.href);};$('#biImport').onchange=async e=>{try{const cfg=JSON.parse(await e.target.files[0].text());const r=await biApi('/api/biLayout',{action:'draft',revision:BI.revision,config:cfg});if(!r.ok)throw Error(r.message||r.error);BI.draft=cfg;biNav();biSettings();}catch(e){alert('Importação não realizada: '+e.message);}};$('#biDiag').onclick=async()=>{const r=await biApi('/api/biDiagnostics',{});$('#biDiagText').textContent=JSON.stringify(r,null,2);};
$('#biRefreshTeams').onclick=async e=>{const btn=e.currentTarget,out=$('#biRefreshText');btn.disabled=true;out.textContent='Atualizando equipes e metas…';try{const r=await biApi('/api/refreshTeams',{});BI.refreshNote='Equipes e metas atualizadas às '+new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Fortaleza',hour:'2-digit',minute:'2-digit'}).format(new Date(r.updatedAt))+' ('+integer(r.rcas)+' vendedores, '+integer(r.goals)+' metas, '+integer(r.clients)+' clientes). As telas abertas se atualizam sozinhas em instantes.';out.textContent=BI.refreshNote;if(typeof TEAMS==='object'&&TEAMS){TEAMS.payload=null;TEAMS.key=null;}checkAutomaticUpdate();}catch(err){BI.refreshNote='';out.textContent=err.message;}finally{btn.disabled=false;}};
$('#biRefreshSales').onclick=()=>{BI.refreshNote='';initData(true);};
$('#biUnlock').onclick=async()=>{if(!confirm('Destravar a atualização das vendas? Nenhuma venda é apagada; a sincronização é retomada de onde parou.'))return;try{const r=await biApi('/api/syncUnlock',{});$('#biDiagText').textContent=r.message||'Destravado.';}catch(e){$('#biDiagText').textContent=e.message;}};
for(const [attr,fn]of Object.entries({delete:i=>c.widgets.splice(i,1),hide:i=>c.widgets[i].hidden=!c.widgets[i].hidden}))$$(`[data-bi-${attr}]`).forEach(b=>b.onclick=()=>{fn(Number(b.getAttribute('data-bi-'+attr)));biSettings();});$$('[data-bi-restore]').forEach(b=>b.onclick=()=>biSave('restore',{version:Number(b.dataset.biRestore)}));}
// ===== Etapa 2: blocos que já existem nas páginas (Visão Geral, Pedidos, Carteira, Mix, Cidades, Metas) =====
// Sem layout salvo, a página fica exatamente como é. Com layout, os blocos vão para uma grade de 12 colunas
// na ordem e largura escolhidas; dá para ocultar e trocar o tipo dos gráficos. Os números não mudam.
const BI_NATIVE_PAGES=['overview','pedidos','carteira','produtos','cidades','metas'];
const BI_CONTAINERS=['ov-row','cd-main','cd-bottom','mt-two'];
const BI_SKIP_TOP=['ov-scope','tv-toolbar','pd-foot','cd-check','ov-export-status'];
const BI_GENERIC=['ov-card','ov-noprint','ov-only','bi-n-block','bi-n-hidden','is-dragging','bi-n-drop-before','bi-n-drop-after'];
const BI_NATIVE_TYPES={'':'Original',column:'Colunas',bar:'Barras',line:'Linha',area:'Área',pie:'Pizza',doughnut:'Rosca'};
BI.nativeDefaults={};
function biBlockKey(el){if(el.dataset.biKey)return el.dataset.biKey;const own=[...el.classList].find(c=>!BI_GENERIC.includes(c));let key;if(own)key=own;else if(el.id)key=el.id;else{const parent=el.parentElement,pc=parent&&BI_CONTAINERS.find(c=>parent.classList.contains(c));key=(pc||el.tagName.toLowerCase())+'-'+([...parent.children].indexOf(el)+1);}return String(key).toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,60)||'bloco';}
function biIsBlock(el){if(!el||el.id==='biHost'||el.id==='biNative')return false;if(['SCRIPT','STYLE','SPAN','P','DETAILS','BUTTON','TEMPLATE'].includes(el.tagName))return false;if(BI_SKIP_TOP.some(c=>el.classList.contains(c)))return false;return true;}
function biBlockOf(el){const content=$('#content');let x=el;while(x&&x.parentElement){const p=x.parentElement;if(p===content)return biIsBlock(x)&&!BI_CONTAINERS.some(c=>x.classList.contains(c))?x:null;if(p.id==='biNative')return x;if(p.id==='biHost')return null;if(BI_CONTAINERS.some(c=>p.classList.contains(c))&&p.parentElement===content)return x;x=p;}return null;}
function biCollect(){const content=$('#content'),out=[];for(const c of [...content.children]){if(c.id==='biNative'){out.push(...[...c.children].filter(x=>x.dataset.biKey));continue;}if(!biIsBlock(c))continue;if(BI_CONTAINERS.some(k=>c.classList.contains(k)))out.push(...[...c.children].filter(biIsBlock));else out.push(c);}const seen=new Map();for(const el of out){if(el.dataset.biKey)continue;let k=biBlockKey(el);const n=(seen.get(k)||0)+1;seen.set(k,n);if(n>1)k=(k+'-'+n).slice(0,60);el.dataset.biKey=k;}return out;}
function biNativeLayout(page){const c=BI.draft;c.layouts=c.layouts||{};if(!c.layouts[page])c.layouts[page]={blocks:structuredClone(BI.nativeDefaults[page]||[])};return c.layouts[page];}
function biApplyNative(page){if(!BI_NATIVE_PAGES.includes(page)||state.module!=='commercial')return;const lay=biConfig()?.layouts?.[page];if(!lay&&!BI.editing&&!$('#biNative'))return;const content=$('#content');BI.applying=true;try{
 const blocks=biCollect();if(!blocks.length)return;
 const loose=blocks.filter(b=>!b.closest('#biNative')),total=Math.max(1,...loose.map(b=>b.getBoundingClientRect().width));
 const defaults=blocks.map(b=>({key:b.dataset.biKey,w:b.closest('#biNative')?Number(b.dataset.biDefault)||12:Math.max(1,Math.min(12,Math.round((b.getBoundingClientRect().width+16)/(total+16)*12))),hidden:false,chart:''}));
 blocks.forEach((b,i)=>{if(!b.dataset.biDefault)b.dataset.biDefault=defaults[i].w;});BI.nativeDefaults[page]=defaults.map(d=>({...d,w:Number(blocks.find(b=>b.dataset.biKey===d.key).dataset.biDefault)}));
 const known=new Set(defaults.map(d=>d.key)),list=lay?lay.blocks.filter(x=>known.has(x.key)).concat(BI.nativeDefaults[page].filter(d=>!lay.blocks.some(x=>x.key===d.key))):BI.nativeDefaults[page];
 let wrap=$('#biNative');if(!wrap){wrap=document.createElement('div');wrap.id='biNative';wrap.className='bi-native';let anchor=blocks[0];while(anchor.parentElement!==content)anchor=anchor.parentElement;content.insertBefore(wrap,anchor);biBindNative(wrap);}
 wrap.classList.toggle('is-editing',BI.editing);const byKey=new Map(blocks.map(b=>[b.dataset.biKey,b]));
 for(const item of list){const el=byKey.get(item.key);if(!el)continue;el.style.gridColumn='span '+item.w;el.classList.add('bi-n-block');el.classList.toggle('bi-n-hidden',!!item.hidden);wrap.append(el);biNativeChrome(el,item);}
 for(const c of [...content.children])if(BI_CONTAINERS.some(k=>c.classList.contains(k))&&!c.children.length)c.remove();
 }finally{BI.applying=false;}requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));}
function biNativeChrome(el,item){el.querySelector(':scope>.bi-n-tools')?.remove();el.querySelector(':scope>.bi-n-resize')?.remove();if(!BI.editing)return;const hasChart=!!el.querySelector('canvas');const label=(el.querySelector('.ov-k,h2,h3')?.textContent||item.key).trim().replace(/\s+/g,' ').slice(0,42);const t=document.createElement('div');t.className='bi-n-tools ov-noprint';t.innerHTML=`<span class="bi-n-grip" title="Arraste para mudar de lugar">⠿</span><b title="${esc(label)}">${esc(label)}</b><button type="button" data-n="narrow" title="Mais estreito">−</button><span class="bi-n-w" title="Largura em colunas">${item.w}/12</span><button type="button" data-n="wide" title="Mais largo">+</button><button type="button" data-n="up" title="Mover para antes">↑</button><button type="button" data-n="down" title="Mover para depois">↓</button>${hasChart||item.chart?`<select data-n="chart" title="Tipo do gráfico" aria-label="Tipo do gráfico">${Object.entries(BI_NATIVE_TYPES).map(([k,l])=>`<option value="${k}" ${k===(item.chart||'')?'selected':''}>${l}</option>`).join('')}</select>`:''}<button type="button" data-n="hide">${item.hidden?'Mostrar':'Ocultar'}</button>`;el.prepend(t);const r=document.createElement('span');r.className='bi-n-resize ov-noprint';r.title='Puxe para mudar a largura';el.append(r);}
function biNativeChange(mutate,requery){biPush();const lay=biNativeLayout(state.page);mutate(lay);biChanged(requery);}
function biBindNative(wrap){
 wrap.addEventListener('click',e=>{const b=e.target.closest('button[data-n]');if(!b||!BI.editing)return;const key=b.closest('.bi-n-block')?.dataset.biKey;if(!key)return;const a=b.dataset.n;biNativeChange(lay=>{const i=lay.blocks.findIndex(x=>x.key===key);if(i<0)return;const it=lay.blocks[i];if(a==='narrow')it.w=Math.max(2,it.w-1);else if(a==='wide')it.w=Math.min(12,it.w+1);else if(a==='hide')it.hidden=!it.hidden;else if(a==='up'&&i>0)[lay.blocks[i-1],lay.blocks[i]]=[lay.blocks[i],lay.blocks[i-1]];else if(a==='down'&&i<lay.blocks.length-1)[lay.blocks[i+1],lay.blocks[i]]=[lay.blocks[i],lay.blocks[i+1]];},false);});
 wrap.addEventListener('change',e=>{const s=e.target.closest('select[data-n="chart"]');if(!s)return;const key=s.closest('.bi-n-block')?.dataset.biKey;biNativeChange(lay=>{const it=lay.blocks.find(x=>x.key===key);if(it)it.chart=s.value;},true);});
 wrap.addEventListener('pointerdown',e=>{if(!BI.editing||e.button!==0)return;const grip=e.target.closest('.bi-n-grip'),rs=e.target.closest('.bi-n-resize');if(!grip&&!rs)return;const el=e.target.closest('.bi-n-block');if(!el)return;e.preventDefault();const key=el.dataset.biKey,lay=biConfig()?.layouts?.[state.page],cur=(lay?.blocks||BI.nativeDefaults[state.page]||[]).find(x=>x.key===key);const startW=cur?.w||12,sx=e.clientX,colW=(wrap.getBoundingClientRect().width+16)/12;let target=null,before=true,newW=startW;el.classList.add('is-dragging');
  const clear=()=>$$('.bi-n-drop-before,.bi-n-drop-after',wrap).forEach(x=>x.classList.remove('bi-n-drop-before','bi-n-drop-after'));
  const move=ev=>{if(rs){newW=Math.max(2,Math.min(12,startW+Math.round((ev.clientX-sx)/colW)));el.style.gridColumn='span '+newW;const w=$('.bi-n-w',el);if(w)w.textContent=newW+'/12';return;}clear();const over=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.bi-n-block');target=over&&over!==el&&over.parentElement===wrap?over:null;if(target){const r=target.getBoundingClientRect();before=ev.clientX<r.left+r.width/2;target.classList.add(before?'bi-n-drop-before':'bi-n-drop-after');}};
  const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);clear();el.classList.remove('is-dragging');if(rs){if(newW!==startW)biNativeChange(l=>{const it=l.blocks.find(x=>x.key===key);if(it)it.w=newW;},false);return;}if(!target)return;const tk=target.dataset.biKey;biNativeChange(l=>{const from=l.blocks.findIndex(x=>x.key===key);if(from<0)return;const [it]=l.blocks.splice(from,1);let to=l.blocks.findIndex(x=>x.key===tk);if(to<0)to=l.blocks.length;l.blocks.splice(before?to:to+1,0,it);},false);};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);});}
// Troca de tipo dos gráficos que já existem: aplicada quando o gráfico é desenhado, então vale em toda atualização.
function biChartOverride(canvas){try{if(state.module!=='commercial'||!BI_NATIVE_PAGES.includes(state.page))return '';const lay=biConfig()?.layouts?.[state.page];if(!lay)return '';const blk=biBlockOf(canvas);if(!blk)return '';const key=biBlockKey(blk);return lay.blocks.find(b=>b.key===key)?.chart||'';}catch{return '';}}
function biRetype(target,type,data,options){const ds=data?.datasets||[];if(['pie','doughnut'].includes(target)){const first=ds.find(d=>d.data?.some(v=>v!=null))||ds[0]||{data:[]};const n={label:first.label,data:first.data,backgroundColor:(data.labels||[]).map((_,i)=>BI_PALETTE[i%BI_PALETTE.length]),borderColor:'#fff',borderWidth:2};return {type:target,data:{labels:data.labels,datasets:[n]},options:{...options,indexAxis:undefined,cutout:target==='doughnut'?'58%':0,scales:{x:{display:false},y:{display:false}},plugins:{...(options.plugins||{}),legend:{display:true,position:'right',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}}}}};}
 const bar=target==='column'||target==='bar',hex=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c);
 const out=ds.map((d,i)=>{const base=hex(d.borderColor)?d.borderColor:hex(d.backgroundColor)?d.backgroundColor:BI_PALETTE[i%BI_PALETTE.length];const n={...d};delete n.type;/* linha de ligação (ex.: projeção do mês anterior ao atual) vira só a barra do último ponto */if(bar){const nn=(d.data||[]).map((v,j)=>v!=null?j:-1).filter(j=>j>=0);if(nn.length===2&&nn[1]===nn[0]+1)n.data=d.data.map((v,j)=>j===nn[1]?v:null);n.backgroundColor=d.borderDash?'#c9d6ee':base;n.borderColor=base;n.borderWidth=0;n.borderRadius=5;n.maxBarThickness=46;n.fill=false;delete n.borderDash;}else{n.borderColor=base;n.borderWidth=d.borderWidth||2.5;n.fill=target==='area'&&!d.borderDash;n.backgroundColor=target==='area'?base+'2e':base;n.pointRadius=d.pointRadius??2;n.tension=d.tension??.3;}return n;});
 const opts={...options,indexAxis:target==='bar'?'y':'x'};if((options.indexAxis==='y')!==(target==='bar'))delete opts.scales;return {type:bar?'bar':'line',data:{...data,datasets:out},options:opts};}
window.addEventListener('beforeunload',e=>{if(BI.dirty){e.preventDefault();e.returnValue='';}});

// Central Rebanho e módulo de logística.
const LOG={page:'overview',periodSelected:false,cache:{},pending:{},filters:{year:'Todos',month:'Todos',uf:[],region:[],city:[],seller:[],driver:[],vehicle:[],status:[],product:[],route:[],carrier:[]},search:'',tablePage:0,epoch:0,kind:'operations',metric:'weight',geo:null,geoPromise:null,timer:null,advanced:false,kindFilters:{}};
const LOG_PAGES={overview:['Visão geral','Panorama operacional de cargas e entregas','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z'],map:['Mapa logístico','Peso em aberto, regiões e municípios','M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6zM9 3v15M15 6v15'],transport:['Transportadoras e SAC','Atrasos, saídas e acompanhamento das notas','M3 5h18v14H3zM3 9h18M8 5v14M12 13h5M12 16h3'],formation:['Formação de cargas','Registros, clientes, produtos e previsão','M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10'],routes:['Rotas e entregas','Carteira logística, destinos e prazos','M4 6a2 2 0 1 0 0 .1M20 18a2 2 0 1 0 0 .1M6 6h9a4 4 0 0 1 0 8H9a4 4 0 0 0 0 8h9'],fleet:['Motoristas e frota','Movimentação por motorista, veículo e agenda','M2 5h12v12H2zM14 9h4l4 4v4h-8M7 19a2 2 0 1 0 0 .1M18 19a2 2 0 1 0 0 .1'],pending:['Pendências','Espera, previsão e acompanhamento','M12 3l10 18H2L12 3zM12 9v5M12 17v1'],occurrences:['Ocorrências','Categorias, responsáveis e follow-up','M6 3h12v18H6zM9 7h6M9 11h6M9 15h3'],costs:['Custos','Custos informados e cobertura da base','M12 3v18M17 7c-1-4-10-4-10 1s10 2 10 7-9 5-11 1'],indicators:['Qualidade da formação','Assertividade e ocorrências na formação de carga','M4 21V10h4v11M10 21V4h4v17M16 21V7h4v14'],sources:['Fontes de dados','Origem, atualização e conexão de leitura','M3 5c0-4 18-4 18 0s-18 4-18 0M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0']};
function areaAllowed(area){return ['ADMIN','DIRETOR'].includes(state.user?.perfil)||(state.user?.areas||(['GERENTE'].includes(state.user?.perfil)?['commercial','logistics']:['commercial'])).includes(area);}
function logAllowed(){return areaAllowed('logistics');}
function moduleIcon(path){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;}
function showModules(){state.module='hub';state.page='hub';sendDashboardActivity();++state.requestId;++LOG.epoch;destroyCharts();if(state.map){try{state.map.remove()}catch{}state.map=null;}$('#appView').classList.add('hidden');$('#loginView').classList.add('hidden');document.body.dataset.module='hub';let el=$('#moduleHub');if(!el){el=document.createElement('section');el.id='moduleHub';el.className='module-hub';document.body.append(el);}el.classList.remove('hidden');el.innerHTML=`<header class="hub-header"><img src="${esc($('.login-logo').src)}" alt="Rebanho"><div><span>${esc(state.user?.nome||state.user?.login||'')}</span><button class="btn ghost" id="hubLogout">Sair</button></div></header><main class="hub-main"><span class="history-eyebrow">REBANHO · INTELIGÊNCIA DE GESTÃO</span><h1>Qual operação vamos acompanhar?</h1><p>Escolha um painel para acessar os indicadores da sua área.</p><div class="module-cards"><button class="module-card commercial-module" id="openCommercial"><span class="module-card-icon">${moduleIcon(LOG_PAGES.overview[2])}</span><small>GESTÃO COMERCIAL</small><h2>Comercial</h2><p>Faturamento, metas, pedidos, clientes, produtos e cobertura territorial.</p><span class="module-card-link">Abrir Supervisão ${moduleIcon("M7 17L17 7M7 7h10v10")}</span></button><button class="module-card logistics-module" id="openLogistics"><span class="module-card-icon">${moduleIcon(LOG_PAGES.fleet[2])}</span><small>GESTÃO OPERACIONAL</small><h2>Logística</h2><p>Cargas, rotas, entregas, motoristas, ocorrências e desempenho.</p><span class="module-card-link">${logAllowed()?'Abrir Logística':'Acesso para perfis de gestão'} ${moduleIcon("M7 17L17 7M7 7h10v10")}</span></button></div></main>`;if(state.user?.transportOnly){$('#openLogistics h2').textContent='Transportadoras';$('#openLogistics small').textContent='ACOMPANHAMENTO DE TRANSPORTADORAS';$('#openLogistics p').textContent='Entregas, prazos, ocorrências e acompanhamento das notas.';}$('#openCommercial').hidden=!areaAllowed('commercial');$('#openLogistics').hidden=!logAllowed();if(state.user?.perfil==='ADMIN')$('.module-cards').insertAdjacentHTML('beforeend',`<button class="module-card admin-module" id="openAdministration"><span class="module-card-icon">${moduleIcon('M12 3l8 4v5c0 5-8 9-8 9s-8-4-8-9V7l8-4zM9 12l2 2 4-4')}</span><small>ADMINISTRAÇÃO DA PLATAFORMA</small><h2>Usuários e acessos</h2><p>Perfis, áreas, equipes e permissões de consulta e edição.</p><span class="module-card-link">Gerenciar plataforma →</span></button>`);$('#openAdministration')?.addEventListener('click',()=>openModule('administration'));$('#openCommercial').onclick=()=>openModule('commercial');$('#openLogistics').onclick=()=>openModule('logistics');$('#hubLogout').onclick=()=>logoutAndLeave();}
async function openModule(which){if(which==='administration'&&state.user?.perfil!=='ADMIN'||which==='commercial'&&!areaAllowed('commercial')||which==='logistics'&&!logAllowed()){alert('Seu usuário não tem acesso a esta área.');return;}
// Troca de área: cancela o que a área anterior ainda estava desenhando e limpa a tela antes de abrir a nova.
++state.requestId;++LOG.epoch;destroyCharts();if(state.map){try{state.map.remove()}catch{}state.map=null;}$('#content').innerHTML='';$('#biEditBar')?.remove();$('#biPanel')?.remove();state.module=which;sendDashboardActivity();document.body.dataset.module=which;$('#moduleHub')?.classList.add('hidden');$('#appView').classList.remove('hidden');renderUser();if(!state.shellBound){bindShell();state.shellBound=true;}if(!$('#switchModule')){const b=document.createElement('button');b.type='button';b.id='switchModule';b.className='btn ghost module-switch';b.innerHTML=moduleIcon('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z')+'<span>Áreas</span>';b.onclick=()=>{$('#menuClose')?.click();showModules();};$('.header-account').prepend(b);}
$('#switchModule').classList.toggle('hidden',state.user?.formationOnly===true);
$('#appMenu .menu-footer').textContent=which==='logistics'?'Dashboard de Logística':'Dashboard de Supervisão';document.title=which==='logistics'?'Rebanho · Logística':'Rebanho · Supervisão';$('#appMenu .menu-caption').textContent=which==='logistics'?'PAINEL LOGÍSTICO':'PAINEL COMERCIAL';$('#appMenu .menu-heading strong').textContent=which==='logistics'?'Inteligência logística':'Inteligência comercial';$('.topbar .eyebrow').textContent=which==='logistics'?'Dashboard de Logística':'Dashboard de Supervisão';$('#refreshData').innerHTML='<span aria-hidden="true">↻</span> '+(which==='logistics'?'Atualizar dados':'Atualizar bases');$('#refreshData').disabled=false;
if(which==='administration'){state.page='users';document.title='Rebanho · Administração';$('.topbar .eyebrow').textContent='Central Rebanho';$('#pageTitle').textContent='Administração da plataforma';$('#pageSubtitle').textContent='Usuários, áreas e permissões';$('#activeMenuLabel').textContent='Administração';$('#appMenu .menu-heading strong').textContent='Administração';$('#appMenu .menu-caption').textContent='PLATAFORMA';$('#logFilters')?.classList.add('hidden');$('.filterbar').classList.add('hidden');$('#dataStatus').classList.add('hidden');$('#refreshData').hidden=true;$('#periodChip').hidden=true;$('#lastBaseUpdate').textContent='';$('#content').className='admin-content';renderUsers();return;}$('#refreshData').hidden=which==='commercial'&&!canRefreshBases();$('#periodChip').hidden=false;if(which==='commercial'){$('#content').className='';state.page=state.commercialPage||'overview';$('#activeMenuLabel').textContent=PAGE_META[state.page]?.[0]||'Comercial';$$('#appMenu [data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===state.page));$('#logFilters')?.classList.add('hidden');if(!BI.published&&!BI.ready)BI.ready=biInit().finally(()=>{BI.ready=null;});if(!state.worker){ovStartEarlyTeams();initData();}else{if(BI.ready)await BI.ready;queryPage();}}
else{if(!logPageAllowed(LOG.page))LOG.page=['formation','agenda','transport','overview'].find(logPageAllowed)||'unavailable';
 if(LOG.page==='transport'){LOG.indicatorTab='transport';LOG.kind='transport';}
 state.page='logistics';setStatus('',false);logNav();$('.filterbar').classList.add('hidden');logShow();logLoad(LOG.kind,false,true);if(!LOG.timer)LOG.timer=setInterval(()=>{if(state.module==='logistics'&&!document.hidden){
 if(LOG.page==='agenda'&&!document.querySelector('.formation-dialog[open]'))agendaRefreshVisible();
 else logLoad(LOG.kind,false,true);
}},180000);}}

// Fechamento por mês de carregamento. Valores do modelo enviado pela Rebanho.
const DRIVER_REPORT_COLUMNS=[['driver','Motorista'],['tonnes','Toneladas','tonnes'],['orders','Pedidos¹','num'],['volumes','Volumes','num'],['tonnageBonus','Prêmio por rota (R$)','precise'],['orderBonus','Prêmio por pedidos (R$)','num'],['total','Total previsto (R$)','num'],['review','Conferência']];

function driverClosingModel(all,month,selected='',rules=LOG.driverRules){
 const dated=all.filter(row=>row.loaded?.slice(0,7)===month);
 const byDriver=new Map(),routes=[];
 let unassigned=0;
 for(const row of dated){
  const key=normalize(row.driver);
  if(!key){unassigned++;continue;}
  if(selected&&key!==selected)continue;
  if(!byDriver.has(key))byDriver.set(key,{key,driver:row.driver,records:0,orders:0,weight:0,volumes:0,missingWeight:0,missingRate:0,delivered:0,occurrences:0,routes:new Map()});
  const driver=byDriver.get(key),routeKey=normalize(row.route),rate=rules.routes[routeKey];
  const knownWeight=row.weight!==null&&row.weight!==''&&row.weight!==undefined&&Number.isFinite(Number(row.weight))&&Number(row.weight)>=0;
  if(!driver.routes.has(routeKey))driver.routes.set(routeKey,{driver:driver.driver,route:row.route||'Sem classificação',rate,weight:0,orders:0,records:0,missingWeight:0});
  const route=driver.routes.get(routeKey),orders=row.cityLabel?1:0;
  driver.records++;route.records++;driver.orders+=orders;route.orders+=orders;
  if(knownWeight){driver.weight+=Number(row.weight);route.weight+=Number(row.weight);}
  else{driver.missingWeight++;route.missingWeight++;}
  if(rate===undefined)driver.missingRate++;
  if(row.volumes!==null&&Number.isFinite(Number(row.volumes)))driver.volumes+=Number(row.volumes);
  if(row.delivered)driver.delivered++;
  if(row.occurrence)driver.occurrences++;
 }
 const drivers=[...byDriver.values()].map(driver=>{
  let tonnageBonus=0;
  for(const route of driver.routes.values()){
   route.tonnes=route.weight/1000;
   route.bonus=route.rate===undefined?null:route.tonnes*route.rate;
   tonnageBonus+=route.bonus||0;
   routes.push(route);
  }
  const orderBonus=driver.orders*rules.perOrder;
  const missingIdentity=['EXTERNO','TERCEIRO','SEM MOTORISTA'].includes(driver.key);
  return {...driver,missingIdentity,tonnes:driver.weight/1000,tonnageBonus,orderBonus,
   total:Math.round((tonnageBonus+orderBonus+Number.EPSILON)*100)/100,
   review:driver.missingWeight||driver.missingRate||missingIdentity?'Pendente'+(missingIdentity?' · identificar motorista':'')+(driver.missingWeight?' · '+driver.missingWeight+' sem peso':'')+(driver.missingRate?' · '+driver.missingRate+' sem regra de rota':''):'Conferir para RH'};
 }).sort((a,b)=>b.weight-a.weight||a.driver.localeCompare(b.driver,'pt-BR'));
 return {month,drivers,routes,unassigned,rules,withoutDate:all.filter(row=>!row.loaded).length,
  tonnes:logSum(drivers,'tonnes'),orders:logSum(drivers,'orders'),total:logSum(drivers,'total'),
  incomplete:drivers.some(driver=>driver.missingWeight||driver.missingRate||driver.missingIdentity)||unassigned>0};
}

function driverClosingNotes(model){
 return `<p>¹ Pedidos seguem a contagem da planilha enviada, uma linha da formação com cidade preenchida. Um pedido pode ocupar várias linhas de produtos. O período usa a data do carregamento.</p>
  <p>Prêmio por rota = peso em kg ÷ 1.000 × valor da tonelada. Prêmio por pedidos = quantidade de linhas com cidade × ${money(model.rules.perOrder)}. O total é arredondado por motorista, após somar as parcelas.</p>
  <p>${model.unassigned?logN(model.unassigned)+' registros do mês sem motorista. ':''}${model.withoutDate?logN(model.withoutDate)+' registros da base sem data de carregamento ficam fora do mês. ':''}Pesos ou rotas sem regra tornam o valor parcial e exigem conferência antes do envio ao RH.</p>`;
}

function driverClosingTable(rows,cols){
 return `<table><thead><tr>${cols.map(([,label])=>`<th scope="col">${esc(label)}</th>`).join('')}</tr></thead><tbody>${logTableBody(rows,cols,false)}</tbody></table>`;
}

function driverClosingPrint(model,drivers){
 const preview=window.open('','_blank');
 if(!preview)return false;
 preview.opener=null;
 const keys=new Set(drivers.map(driver=>driver.key)),details=model.routes.filter(route=>keys.has(normalize(route.driver)));
 const bars=(field,format)=>{
  const maximum=Math.max(1,...drivers.map(driver=>driver[field]));
  return drivers.map(driver=>`<div class="bar-row"><span>${esc(driver.driver)}</span><div><i style="width:${100*driver[field]/maximum}%"></i></div><strong>${esc(format(driver[field]))}</strong></div>`).join('');
 };
 const cols=[['driver','Motorista'],['route','Rota'],['orders','Pedidos¹','num'],['tonnes','Toneladas','tonnes'],['rate','R$/t','num'],['bonus','Prêmio por rota (R$)²','num']];
 preview.document.open();
 preview.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fechamento de motoristas ${esc(model.month)}</title><style>
  @page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{margin:18px;font:12px/1.4 Arial,sans-serif;color:#342b24;background:white}h1{font-size:21px;margin:0 0 4px}h2{font-size:15px;margin:14px 0 7px}p{margin:4px 0}header{display:flex;justify-content:space-between;align-items:start;gap:12px}.summary{display:flex;gap:24px;margin:12px 0;padding:10px;background:#fff0e2;border:1px solid #e3be9b}.summary strong{font-size:18px;display:block}table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #decbb9;padding:5px;text-align:left;overflow-wrap:anywhere;vertical-align:top}th{background:#fff0e2}tr:nth-child(even){background:#fffaf5}.charts{display:grid;grid-template-columns:1fr 1fr;gap:18px}.bar-row{display:grid;grid-template-columns:95px 1fr 85px;gap:7px;align-items:center;margin:6px 0}.bar-row>div{background:#f7eadf;height:12px}.bar-row i{display:block;background:#d97b37;height:100%}.bar-row strong{text-align:right;font-size:11px}.notes{font-size:10px;margin-top:12px;color:#594638}button{padding:7px 12px;cursor:pointer}@media print{body{margin:0;font-size:9px}button{display:none}thead{display:table-header-group}tr,.bar-row{break-inside:avoid}.summary,th,.bar-row i{print-color-adjust:exact}}</style></head><body>
  <header><div><h1>Central Rebanho · Fechamento mensal de motoristas</h1><p>Competência ${esc(model.month.split('-').reverse().join('/'))} · Base operacional de formação</p><p>${model.incomplete?'Valores parciais com pendências para conferir':'Prévia para conferência do gerente e envio ao RH'}</p></div><button type="button" id="driverPrint">Imprimir / Salvar PDF</button></header>
  <div class="summary"><div>Motoristas<strong>${drivers.length}</strong></div><div>Toneladas<strong>${logN(logSum(drivers,'tonnes'),3)} t</strong></div><div>Pedidos¹<strong>${logN(logSum(drivers,'orders'))}</strong></div><div>Total previsto<strong>${money(logSum(drivers,'total'))}</strong></div></div>
  <div class="charts"><section><h2>Toneladas por motorista</h2>${bars('tonnes',value=>logN(value,3)+' t')}</section><section><h2>Premiação prevista por motorista</h2>${bars('total',value=>money(value))}</section></div>
  <h2>Resumo para RH</h2>${driverClosingTable(drivers,DRIVER_REPORT_COLUMNS)}
  <h2>Detalhamento por motorista e rota</h2>${driverClosingTable(details.map(route=>({...route,bonus:route.bonus===null?'Sem regra':logN(route.bonus,4),rate:route.rate===undefined?'Sem regra':logN(route.rate,2)})),cols.map(col=>['rate','bonus'].includes(col[0])?col.slice(0,2):col))}
  <section class="notes"><p>² Parcelas por rota exibidas com quatro casas decimais para conferência do total.</p>${driverClosingNotes(model)}<p>Regras cadastradas · ${Object.entries(model.rules.routes).map(([route,rate])=>esc(route)+' '+money(rate)+'/t').join(' · ')}.</p></section></body></html>`);
 preview.document.close();
 preview.document.getElementById('driverPrint').onclick=()=>preview.print();
 return true;
}

function driverClosingShow(data){
 if(!LOG.driverRules){
  const epoch=LOG.epoch;
  $('#content').innerHTML='<section class="panel"><p role="status">Carregando as regras do fechamento mensal…</p></section>';
  if(!LOG.driverRulesRequest){
   LOG.driverRulesRequest=api('/api/logistics',{body:JSON.stringify({kind:'operations',action:'driverPayrollRules'})})
    .then(rules=>{LOG.driverRules=rules;}).finally(()=>{LOG.driverRulesRequest=null;});
  }
  LOG.driverRulesRequest.then(()=>{
   if(LOG.epoch===epoch&&state.module==='logistics'&&LOG.page==='fleet')logShow();
  }).catch(error=>{
   if(LOG.epoch!==epoch||LOG.page!=='fleet'||state.module!=='logistics')return;
   $('#content').innerHTML=`<section class="panel"><h2>Fechamento mensal indisponível</h2><p>${esc(error.message)}</p><button class="btn" id="driverRulesRetry">Tentar novamente</button></section>`;
   $('#driverRulesRetry').onclick=()=>logShow();
  });
  return;
 }
 $('#logFilters')?.classList.add('hidden');
 LOG.driverMonth||=transportToday().slice(0,7);
 const month=LOG.driverMonth,all=data.rows||[],selected=LOG.driverSelected||'';
 const model=driverClosingModel(all,month,selected);
 const options=[...new Map(all.filter(row=>row.driver).map(row=>[normalize(row.driver),row.driver]))].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'));
 const period=month.split('-').reverse().join('/');
 $('#periodChip').textContent=period+' · Carregamento';
 $('#lastBaseUpdate').textContent='Leitura da planilha · '+new Date(data.meta?.updatedAt||Date.now()).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
 const records=logSum(model.drivers,'records'),delivered=logSum(model.drivers,'delivered');
 const totals=logKpis([['Toneladas carregadas',logN(model.tonnes,3)+' t'],['Pedidos¹',logN(model.orders)],['Volumes',logN(logSum(model.drivers,'volumes'))],['Entregues',logN(delivered),records?logN(100*delivered/records,1)+'% dos registros carregados':'Sem registros no mês'],['Ocorrências',logN(logSum(model.drivers,'occurrences'))],['Premiação prevista',money(model.total),model.incomplete?'Valor parcial com pendências':'Conferência para RH']]);
 const detailCols=[['driver','Motorista'],['route','Rota'],['orders','Pedidos¹','num'],['tonnes','Toneladas','tonnes'],['rateLabel','R$/t'],['bonusLabel','Prêmio por rota (R$)²']];
 const routeRows=model.routes.map(route=>({...route,rateLabel:route.rate===undefined?'Sem regra':logN(route.rate,2),bonusLabel:route.bonus===null?'Sem regra':logN(route.bonus,4)}));
 $('#content').innerHTML=`<section class="panel driver-closing-controls"><div><h2>Fechamento mensal dos motoristas</h2><p>Competência pelo carregamento · base FORMAÇÃO 2026</p></div><div class="driver-closing-actions"><button class="btn" id="driverPrevious" aria-label="Mês anterior">←</button><label>Mês do carregamento<input type="month" id="driverMonth" value="${month}"></label><button class="btn" id="driverNext" aria-label="Mês seguinte">→</button><label>Motorista<select id="driverSelected"><option value="">Todos os motoristas</option>${options.map(([key,name])=>`<option value="${esc(key)}" ${key===selected?'selected':''}>${esc(name)}</option>`).join('')}</select></label>${canLog('agenda')?'<button class="btn" id="driverAgenda">Abrir agenda</button>':''}</div></section>
  ${totals}<div class="two-col driver-closing-charts">${logPanel('driverClosingWeight','Toneladas por motorista','Clique para selecionar um motorista.')}${logPanel('driverClosingBonus','Premiação prevista por motorista','Valores calculados com os parâmetros das Configurações Logísticas.')}</div>
  <section class="panel driver-rh-actions"><div><h3>Conferência e envio ao RH</h3><p>${model.incomplete?'Há dados pendentes. Confira os valores parciais e a coluna Conferência.':'Selecione o mês e o motorista, confira o resumo e gere a impressão.'}</p></div><button class="btn primary" id="driverClosingPrint" ${model.drivers.length?'':'disabled'}>Prévia para RH / Imprimir</button><p id="driverClosingMessage" role="status"></p></section>
  ${logTable('Resumo mensal para RH',model.drivers,DRIVER_REPORT_COLUMNS)}
  <details class="panel driver-closing-detail"><summary>Detalhamento por motorista e rota</summary><div class="table-wrap">${driverClosingTable(routeRows,detailCols)}</div><small>² Parcelas por rota com quatro casas decimais.</small></details>
  <details class="panel driver-closing-detail"><summary>Regras de cálculo e pendências da base</summary><div class="table-wrap">${driverClosingTable(Object.entries(model.rules.routes).map(([route,rate])=>({route,rate})),[['route','Classificação de rota'],['rate','Prêmio por tonelada (R$)','num']])}</div>${driverClosingNotes(model)}</details>`;
 logBindTable();
 const pick=(_,hits)=>{if(!hits.length)return;LOG.driverSelected=model.drivers[hits[0].index].key;LOG.tablePage=0;logShow();};
 const draw=(id,field,format)=>{
  const element=$('#'+id);
  element.closest('.log-chart-wrap')?.style.setProperty('height',Math.max(250,model.drivers.length*30+70)+'px');
  const instance=chart(element,'bar',{labels:model.drivers.map(driver=>driver.driver),datasets:[{label:field==='tonnes'?'Toneladas':'Premiação prevista',data:model.drivers.map(driver=>driver[field]),backgroundColor:'#d47732',borderRadius:4}]},{indexAxis:'y',animation:false,onClick:pick,layout:{padding:{right:85}},plugins:{barValueLabels:{display:true,formatter:format},legend:{display:false},tooltip:{callbacks:{label:ctx=>format(ctx.raw)}}},scales:{x:{beginAtZero:true,ticks:{callback:value=>format(value)}},y:{grid:{display:false}}}});
  instance.$valueFormat=format;
 };
 draw('driverClosingWeight','tonnes',value=>logN(value,3)+' t');
 draw('driverClosingBonus','total',value=>money(value));
 $('#driverMonth').onchange=event=>{if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value))return;LOG.driverMonth=event.target.value;LOG.tablePage=0;logShow();};
 for(const [id,delta] of [['driverPrevious',-1],['driverNext',1]])$('#'+id).onclick=()=>{LOG.driverMonth=agendaMonthShift(month,delta);LOG.tablePage=0;logShow();};
 $('#driverSelected').onchange=event=>{LOG.driverSelected=event.target.value;LOG.tablePage=0;logShow();};
 $('#driverAgenda')?.addEventListener('click',()=>{LOG.page='agenda';logShow();});
 $('#driverClosingPrint').onclick=()=>{
  const drivers=logTableMatches(model.drivers,DRIVER_REPORT_COLUMNS,LOG.tableColumnFilters?.fleet||{});
  $('#driverClosingMessage').textContent=!drivers.length?'Nenhum motorista corresponde aos filtros da tabela.':driverClosingPrint(model,drivers)?'':'Permita a abertura de uma nova aba para imprimir o fechamento.';
 };
}


function logKind(){return LOG.page==='transport'?'transport':LOG.page==='indicators'?'formations':LOG.page==='fleet'&&LOG.fleetTab==='schedule'?'schedule':'operations';}
function logFetchSource(kind, force=false, check=false) {
 const pending=LOG.pending[kind];
 if(pending) return force&&!pending.force ? pending.task.catch(()=>{}).then(()=>logFetchSource(kind,true,check)) : pending.task;
 const existing=LOG.cache[kind];
 if(existing&&!force&&!check)return Promise.resolve(false);
 const version=check?existing?.meta?.version:null;
 const task=api('/api/logistics',{body:JSON.stringify({kind,force,check,version})}).then(result=>{
   // Uma gravação confirmada invalida a leitura que começou antes dela.
   if(LOG.cache[kind]!==existing)return false;
   if(result.unchanged)return false;
   LOG.cache[kind]=result;
   return true;
 }).finally(()=>{
   if(LOG.pending[kind]?.task===task)delete LOG.pending[kind];
 });
 LOG.pending[kind]={task,force};
 return task;
}

async function logLoad(kind,force=false,check=false) {
 if(!logPageAllowed(LOG.page)||['settings','agenda'].includes(LOG.page)||LOG.page==='formation'&&FEXP.view!=='legacy')return;
 if(LOG.page==='overview')return logOverviewLoad(force,check);
 const visible=()=>state.module==='logistics'&&LOG.page!=='overview'&&LOG.page!=='settings'&&
   !(LOG.page==='formation'&&FEXP.view!=='legacy')&&logKind()===kind;
 const existing=LOG.cache[kind];
 if(force&&LOG.page==='fleet')delete LOG.driverRules;
 try{
   if(!existing&&visible()&&LOG.page!=='formation')$('#content').innerHTML='<div class="status-card"><div class="spinner"></div><div><strong>Carregando dados logísticos</strong><p>Consultando a planilha de origem…</p></div></div>';
   const changed=await logFetchSource(kind,force,check);
   if(!visible())return;
   if(!changed){if(LOG.page==='fleet'&&!LOG.driverRules)logShow();return;}
   if(!existing&&!LOG.periodSelected&&kind!=='transport'){
     const latest=LOG.cache[kind]?.meta?.to;
     LOG.filters.year=latest?latest.slice(0,4):'Todos';
     LOG.filters.month=latest?String(Number(latest.slice(5,7))):'Todos';
   }
   logShow();
 }catch(error){
   if(!visible())return;
   if(LOG.cache[kind]){formationNotice('A lista atual continua disponível. '+error.message);return;}
   $('#content').innerHTML=`<div class="panel empty"><h2>Não foi possível ler a fonte logística</h2><p>${esc(error.message)}</p><button id="logRetry" class="btn">Tentar novamente</button></div>`;
   $('#logRetry').onclick=()=>logLoad(kind,true);
 }
}
function logN(v,d=0){return v==null||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:d,minimumFractionDigits:d});}
function logSum(rows,k){return rows.reduce((s,r)=>s+(Number(r[k])||0),0);}
function logAvg(rows,k){const a=rows.filter(r=>r[k]!=null&&Number.isFinite(Number(r[k])));return a.length?logSum(a,k)/a.length:null;}
function logDistinct(rows,k){return new Set(rows.map(r=>r[k]).filter(Boolean)).size;}
function logGroup(rows,key,value=null,mode='sum'){const map=new Map();for(const r of rows){const k=r[key]||'Não informado';if(!map.has(k))map.set(k,{key:k,name:k,value:0,count:0});const x=map.get(k);if(mode==='count'){x.value++;x.count++;}else if(r[value]!=null&&Number.isFinite(Number(r[value]))){x.value+=Number(r[value]);x.count++;}}return [...map.values()].map(x=>({...x,value:mode==='avg'?(x.count?x.value/x.count:null):x.value})).sort((a,b)=>(b.value||0)-(a.value||0));}
const LOG_MONTH_OPTIONS=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']
  .map((label,i)=>({value:String(i+1),label}));
function logMonths(){
  return normalizeMulti(LOG.filters.month);
}
function logPeriodLabel(){
  const months=logMonths();
  const label=months.length===1?LOG_MONTH_OPTIONS[Number(months[0])-1]?.label:months.length?months.length+' meses':'Todos os meses';
  return label+' · '+(LOG.filters.year==='Todos'?'Todos os anos':LOG.filters.year);
}
function logRows(all,{ignorePeriod=false}={}){const f=LOG.filters,q=normalize(LOG.search),months=ignorePeriod?[]:logMonths();return all.filter(r=>{if(!ignorePeriod&&f.year!=='Todos'&&(!r.date||r.date.slice(0,4)!==f.year))return false;if(months.length&&(!r.date||!months.includes(String(Number(r.date.slice(5,7))))))return false;for(const k of ['uf','region','city','seller','driver','vehicle','status','product','route','carrier','category','problem','checker','responsible','cargoType'])if(f[k]?.length&&!f[k].includes(String(r[k]||'')))return false;return !q||normalize([r.client,r.city,r.product,r.invoice,r.driver,r.region,r.problem,r.description,r.destination].filter(Boolean).join(' ')).includes(q);});}
function logPick(key,value){LOG.filters[key]=(LOG.filters[key]||[]).includes(value)?[]:[value];LOG.tablePage=0;logShow();}
function bindSacSearch(input,remember,apply){
  input.oninput=()=>remember(input.value);
  input.onkeydown=event=>{
    if(event.key!=='Enter'||event.isComposing||event.keyCode===229)return;
    event.preventDefault();
    if(event.repeat)return;
    remember(input.value);
    apply(input.value);
    $('#'+input.id)?.focus({preventScroll:true});
  };
}
function logFilters(all){let el=$('#logFilters');if(!el){el=document.createElement('section');el.id='logFilters';el.className='filterbar logistics-filter';$('#dataStatus').before(el);}el.classList.remove('hidden');const f=LOG.filters,years=[...new Set(all.map(r=>r.date?.slice(0,4)).filter(Boolean))].sort().reverse();const sellerLabels=new Map(all.filter(r=>r.seller&&r.sellerLabel).map(r=>[String(r.seller),r.sellerLabel]));const filterLabel=(key,value)=>key==='seller'&&sellerLabels.has(String(value))?sellerLabels.get(String(value))+' ('+value+')':String(value);const overviewDims={uf:'Estado',city:'Cidade',status:'Status',...(logOverviewArea()!=='sac'?{region:'Região',seller:'Vendedor'}:{}),...(logOverviewArea()!=='formation'?{carrier:'Transportadora'}:{})};const dims=LOG.page==='overview'?overviewDims:LOG.kind==='transport'?{carrier:'Transportadora',uf:'Estado',city:'Cidade',status:'Status',category:'Ocorrência',responsible:'Responsável',cargoType:'Tipo de carga'}:LOG.kind==='formations'?{region:'Região',driver:'Motorista',vehicle:'Veículo',category:'Ocorrência',checker:'Conferente'}:LOG.kind==='schedule'?{driver:'Motorista'}:{uf:'Estado',region:'Região',city:'Cidade',seller:'Vendedor',driver:'Motorista',vehicle:'Veículo',status:'Status',product:'Produto',route:'Classificação de rota',category:'Ocorrência'};
 el.innerHTML=`<div class="filterbar-top"><div class="filter-intro"><span class="filter-icon">${moduleIcon('M8 2v4M16 2v4M3 9h18M4 4h16v17H4z')}</span><div><strong>Período da análise</strong><small>${LOG.page==='overview'?'Implantação / emissão da NF':LOG.kind==='transport'?'Emissão da NF':LOG.kind==='formations'?'Data da formação':LOG.kind==='schedule'?'Data da agenda':'Data de implantação'}</small></div></div><div class="filterbar-main"><div class="filter-group period"><label for="logYear">Ano</label><select id="logYear">${biOptions(Object.fromEntries(['Todos',...years].map(y=>[y,y])),f.year)}</select></div><div class="filter-group period"><label for="logMonthsTrigger">Meses</label><div class="multi-select" id="logMonths"></div></div><button class="filter-refine" id="logMore" aria-expanded="${LOG.advanced}">${LOG.advanced?'−':'＋'} Mais filtros</button><button class="filter-clear" id="logClear">Limpar</button></div></div><div class="log-advanced ${LOG.advanced?'':'hidden'}">${Object.entries(dims).map(([k,l])=>`<div class="filter-group"><label>${l}</label><div class="multi-select" id="logF_${k}"></div></div>`).join('')}<div class="filter-group"><label for="logSearch">Buscar no detalhe${LOG.page==='transport'?' (Enter)':''}</label><input type="search" id="logSearch" ${LOG.page==='transport'?'enterkeyhint="search"':''} placeholder="${LOG.page==='overview'&&logOverviewArea()==='formation'?'Cidade ou região…':'Cliente, nota, cidade…'}" value="${esc(LOG.page==='transport'?(LOG.transportSearchDraft??LOG.search):LOG.search)}"></div></div><div class="log-active-filters">${Object.entries(f).filter(([k,v])=>Array.isArray(v)&&v.length).map(([k,v])=>`<button data-log-clear="${k}">${esc(dims[k]||k)}: ${esc(v.map(value=>filterLabel(k,value)).join(', '))} ×</button>`).join('')}</div>`;
 if(LOG.advanced)for(const [k]of Object.entries(dims)){const options=[...new Set(all.map(r=>r[k]).filter(Boolean))].map(value=>({value,label:filterLabel(k,value)})).sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));fillMultiSelect($('#logF_'+k),options,f[k]||[],()=>{LOG.filters[k]=selectedMulti('logF_'+k);LOG.tablePage=0;logShow();});}
 const monthMenu=$('#logMonths');
 const updatePeriod=(keepFilters=false)=>{
   if(LOG.page!=='transport')LOG.periodSelected=true;
   LOG.tablePage=0;
   if(LOG.queue)LOG.queue.page=0;
   if(LOG.page==='formation')FEXP.page=0;
   logShow({keepFilters});
 };
 fillMultiSelect(monthMenu,LOG_MONTH_OPTIONS,logMonths(),()=>{
   f.month=selectedMulti('logMonths');
   updatePeriod(true);
 });
 $('.multi-select-trigger',monthMenu).id='logMonthsTrigger';
 $('#logYear').onchange=e=>{f.year=e.target.value;updatePeriod();};
 $('#logMore').onclick=()=>{LOG.advanced=!LOG.advanced;logFilters(all);};
 $('#logClear').onclick=()=>{
   for(const k of Object.keys(f))f[k]=Array.isArray(f[k])?[]:'Todos';
   LOG.search='';
   delete LOG.tableColumnFilters?.[LOG.page];
   if(LOG.page==='transport')resetTransportFilters();
   if(LOG.page==='formation'&&FEXP.tab==='plan'){FEXP.priorityCity='';FEXP.withoutInvoice=false;FEXP.orderStatus='';FEXP.orderFrom='';}
   updatePeriod();
 };
 const detailSearch=$('#logSearch');
 const applySearch=value=>{LOG.search=value;LOG.tablePage=0;logShow();};
 if(LOG.page==='transport')bindSacSearch(detailSearch,value=>{LOG.transportSearchDraft=value;},applySearch);
 else detailSearch.onchange=e=>applySearch(e.target.value);
 $$('[data-log-clear]').forEach(b=>b.onclick=()=>{f[b.dataset.logClear]=[];logShow();});}
function logKpis(items){return `<div class="log-kpis">${items.map(([l,v,n])=>`<div class="kpi-card"><div class="kpi-label">${esc(l)}</div><div class="kpi-value">${esc(v)}</div><div class="kpi-note">${esc(n||'')}</div></div>`).join('')}</div>`;}
function logHero(eyebrow,title,note,stats){return `<section class="log-hero page-summary-hero"><span class="history-eyebrow">${esc(eyebrow)}</span><h2>${esc(title)}</h2><p>${esc(note)}</p><div class="log-hero-stats">${stats.map(([label,value,sub])=>`<div><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(sub||'')}</small></div>`).join('')}</div></section>`;}
function logPanel(id,title,sub=''){return `<section class="panel presentation-panel log-chart-panel" data-log-chart="${id}"><div class="panel-heading"><div><h3>${esc(title)}</h3><p>${esc(sub)}</p></div></div><div class="log-chart-wrap"><canvas id="${id}"></canvas></div></section>`;}
function logChart(id,rows,key,{type='bar',format=v=>logN(v),comparison=null,source=[]}={}){
 const el=$('#'+id);if(!el)return;
 const accent=['logWait','logLateCity','logPendingRegion','logProblems','logTransportProblems','logOccurrence'].includes(id)?'#a64d32':
   ['logVehicle','logService','logOverviewService','logDailyDelivery','logCostDriver','logWaitRegion'].includes(id)?'#995023':'#b85a25';
 const data=type==='donut'?rows:rows.slice(0,type==='line'?90:10),horizontal=['bar','service'].includes(type),colors=['#c15b1c','#ed9b4e','#f4c48c','#9e481c','#f8dfbe','#763f25','#b28461','#d9b597'];
 const labels=data.map(x=>{const v=x.name||x.key;return type==='line'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.slice(8)+'/'+v.slice(5,7):String(v);});
 const total=data.reduce((s,r)=>s+(Number(r.value)||0),0),share=v=>logN(total?Number(v)/total*100:0,1)+'%';
 const datasets=type==='service'?[['No prazo','#a74c20',r=>r.onTime],['Com atraso','#b14c48',r=>r.late],['Em aberto','#edb779',r=>!r.delivered]].map(([label,color,test])=>({label,data:data.map(c=>source.filter(r=>(r.carrier||'Não informado')===c.key&&test(r)).length),backgroundColor:color,solidColor:true,borderRadius:4,barThickness:20})):[{label:type==='line'?'Evolução':'Total',data:data.map(x=>x.value),backgroundColor:type==='donut'?data.map((_,i)=>colors[i%colors.length]):type==='line'?accent+'29':accent,solidColor:true,borderColor:accent,borderWidth:type==='line'?3:0,borderRadius:5,barThickness:horizontal?18:undefined,pointRadius:type==='line'?3:undefined,fill:type==='line',tension:.3,...(comparison||{})}];
 const tooltip=c=>{if(type==='donut')return logN(c.raw)+' registros · '+share(c.raw);if(id==='logLateCity'){const city=data[c.dataIndex].key,a=source.filter(r=>(r.city||'Não informado')===city);return ['Notas atrasadas: '+logN(c.raw),'Entregues fora do prazo: '+logN(a.filter(r=>r.late).length),'Pendências vencidas: '+logN(a.filter(r=>r.overdue&&!r.delivered).length)];}return (type==='service'?c.dataset.label+': ':'')+format(c.raw);};
 const categoryTick=function(v){return this.getLabelForValue(v);};
 const instance=chart(el,type==='donut'?'doughnut':['column','service'].includes(type)?'bar':type,{labels,datasets},{indexAxis:horizontal?'y':'x',cutout:type==='donut'?'68%':undefined,layout:{padding:{right:horizontal?62:12,top:10,bottom:8}},plugins:{legend:{display:type==='service',position:'bottom',labels:{color:'#8a6450',boxWidth:9,usePointStyle:true,padding:16,font:{size:11}}},tooltip:{callbacks:{title:items=>labels[items[0]?.dataIndex]||'',label:tooltip}},barValueLabels:{display:type==='bar',formatter:format}},scales:type==='donut'?{}:{x:{type:horizontal?'linear':'category',stacked:type==='service',beginAtZero:horizontal,grid:{display:horizontal,color:'#f0e4d8'},ticks:{maxTicksLimit:horizontal?6:12,color:'#745447',font:{size:10},callback:horizontal?v=>format(v):categoryTick}},y:{type:horizontal?'category':'linear',stacked:type==='service',beginAtZero:!horizontal,grid:{display:!horizontal,color:'#f0e4d8'},ticks:{autoSkip:!horizontal,color:'#694e42',font:{size:11},callback:horizontal?categoryTick:v=>format(v)}}},onClick:(e,hits)=>{if(key&&hits.length)logPick(key,data[hits[0].index].key);}});
 if(type==='donut'){const legend=document.createElement('div');legend.className='log-status-labels';legend.setAttribute('aria-label','Quantidade e participação por status');legend.innerHTML=data.map((r,i)=>`<button type="button" data-status-index="${i}"><i style="background:${colors[i%colors.length]}"></i><span>${esc(labels[i])}</span><strong>${logN(r.value)} · ${share(r.value)}</strong></button>`).join('');el.closest('.panel').append(legend);legend.querySelectorAll('button').forEach(b=>b.onclick=()=>{if(key)logPick(key,data[Number(b.dataset.statusIndex)].key);});}
 return instance;
}

const LOG_OP_COLS=[['date','Implantação','date'],['client','Cliente'],['seller','Vendedor'],['cityLabel','Cidade'],['region','Região'],['product','Produto'],['volumes','Volumes','num'],['weight','Peso (kg)','num'],['wait','Espera (dias)','num'],['driver','Motorista'],['vehicle','Veículo'],['status','Status'],['forecast','Previsão','date'],['loaded','Carregamento','date'],['deliveredDate','Chegada','date'],['invoice','Nota fiscal'],['category','Ocorrência'],['follow','Follow-up'],['loading','Local de carregamento'],['checker','Conferente'],['picker','Separador'],['notes','Observações']];
function logTableCell(row,[key,,type]){
 const value=row[key];
 if(value==null||value==='')return '—';
 if(type==='date')return String(value).split('-').reverse().join('/');
 if(type==='money')return money(value);
 if(type==='num')return logN(value,2);
 if(type==='tonnes')return logN(value,3);
 if(type==='precise')return logN(value,4);
 return String(value);
}

function logTableMatches(rows,cols,filters,onlyOverdue=false){
 if(onlyOverdue)rows=rows.filter(row=>row.overdue&&!row.delivered&&!row.deliveredDate);
 const active=cols.map(col=>[col,normalize(filters[col[0]])]).filter(([,term])=>term);
 return active.length?rows.filter(row=>active.every(([col,term])=>normalize(logTableCell(row,col)).includes(term))):rows;
}

function logTablePage(rows){
 const size=50;
 const start=Math.min(LOG.tablePage*size,Math.max(0,Math.floor((rows.length-1)/size)*size));
 LOG.tablePage=start/size;
 const end=Math.min(start+size,rows.length);
 return {start,end,part:rows.slice(start,end)};
}

function logTableBody(rows,cols,editable,compact=false){
 return rows.map(row=>`<tr>${editable?`<td><button class="btn sac-edit" data-sac-edit="${esc(row.id)}">Preencher</button></td>`:''}${cols.map(col=>{const value=esc(logTableCell(row,col));return compact?`<td><span class="log-cell-value" title="${value}">${value}</span></td>`:`<td>${value}</td>`;}).join('')}</tr>`).join('')
  || `<tr><td colspan="${cols.length+Number(editable)}">Nenhum registro no recorte.</td></tr>`;
}

const SAC_DEFAULT_COLUMNS=['invoice','client','cityLabel','forecast','carrier','status','delay','follow'];
const SAC_SHORT_HEADERS={forecast:'Prazo / previsão',delay:'Dias de atraso',cargoType:'Tipo de carga'};

function transportTableVisible(cols,selection=LOG.transportVisibleColumns||SAC_DEFAULT_COLUMNS){
 const visible=cols.filter(([key])=>selection.includes(key));
 return visible.length?visible:cols;
}

function transportTableChooseColumns(cols,visible,apply){
 const current=new Set(visible.map(([key])=>key));
 const dialog=formationDialog('Escolher colunas',`<form class="sac-columns-form">
  <p>Escolha quais colunas aparecem na tabela e na prévia para captura.</p>
  <div class="sac-columns-options">${cols.map(([key,label])=>`<label><input type="checkbox" name="column" value="${esc(key)}" ${current.has(key)?'checked':''}> <span>${esc(label)}</span></label>`).join('')}</div>
  <p data-columns-message role="status"></p>
  <footer><button type="button" class="btn" data-columns-default>Restaurar padrão</button><button type="button" class="btn" data-columns-all>Marcar todas</button><button type="submit" class="btn primary">Aplicar</button></footer>
 </form>`);
 const form=$('form',dialog),boxes=$$('input[name="column"]',form),message=$('[data-columns-message]',form);
 const select=keys=>{boxes.forEach(box=>{box.checked=keys.includes(box.value);});message.textContent='';};
 $('[data-columns-default]',form).onclick=()=>select(SAC_DEFAULT_COLUMNS);
 $('[data-columns-all]',form).onclick=()=>select(cols.map(([key])=>key));
 form.onchange=()=>{message.textContent='';};
 form.onsubmit=event=>{
  event.preventDefault();
  const selected=boxes.filter(box=>box.checked).map(box=>box.value);
  if(!selected.length){message.textContent='Selecione pelo menos uma coluna.';return;}
  dialog.close();
  apply(selected);
 };
}

function transportTableOrder(cols){
 const order=LOG.transportColumnOrder;
 if(!order)return cols;
 const byKey=new Map(cols.map(col=>[col[0],col]));
 return [...order.map(key=>byKey.get(key)).filter(Boolean),...cols.filter(([key])=>!order.includes(key))];
}

function transportTableColumns(cols,editable){
 const weights={client:1.6,cityLabel:1.12,follow:1.5,problem:1.2,responsible:1.15,invoice:1.1,delay:.65,weight:.8,freight:.8};
 const widths=[...(editable?[.9]:[]),...cols.map(([key])=>weights[key]||1)];
 const total=widths.reduce((sum,value)=>sum+value,0);
 return '<colgroup>'+widths.map(width=>`<col style="width:${100*width/total}%">`).join('')+'</colgroup>';
}

function transportTablePreview(matches,cols,onlyOverdue){
 const preview=window.open('','_blank');
 if(!preview)return false;
 preview.opener=null;
 const title=onlyOverdue?'Notas em atraso':'Acompanhamento das transportadoras';
 preview.document.open();
 preview.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
  <style>
  @page{size:A4 landscape;margin:8mm}
  *{box-sizing:border-box}
  body{margin:0;padding:12px;font:12px/1.3 Arial,sans-serif;color:#202b36;background:#fff}
  header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:9px}
  h1{font-size:18px;margin:0 0 2px}
  p{margin:0}
  button{font:inherit;padding:6px 10px;cursor:pointer}
  table{border-collapse:collapse;table-layout:fixed;width:100%}
  th,td{border:1px solid #ccd4df;padding:3px 4px;overflow-wrap:anywhere;text-align:left;vertical-align:top}
  th{background:#eaf0f8}
  tbody tr:nth-child(even){background:#f7f9fc}
  @media print{body{padding:0;font-size:7pt}h1{font-size:13pt}button{display:none}thead{display:table-header-group}tr{break-inside:avoid}th,td{padding:2px 3px}}
  </style></head><body>
  <header><div><h1>${title}</h1><p>${logN(matches.length)} ${matches.length===1?'registro filtrado':'registros filtrados'}</p></div><button type="button" id="printReport">Imprimir / Salvar PDF</button></header>
  <table>${transportTableColumns(cols,false)}<thead><tr>${cols.map(([,label])=>`<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
  <tbody>${logTableBody(matches,cols,false)}</tbody></table></body></html>`);
 preview.document.close();
 preview.document.getElementById('printReport').onclick=()=>preview.print();
 return true;
}

function logTable(title,rows,cols){
 LOG.tableRows=rows;
 LOG.tableColumnFilters||={};
 const filters=LOG.tableColumnFilters[LOG.page]||={};
 const transport=LOG.kind==='transport';
 const editable=transport&&!!state.user?.editTransport;
 const onlyOverdue=transport&&!!LOG.transportOnlyOverdue;
 const allCols=transport?transportTableOrder(cols):cols;
 cols=transport?transportTableVisible(allCols):allCols;
 const visibleKeys=new Set(cols.map(([key])=>key));
 const hiddenFilters=allCols.filter(([key])=>!visibleKeys.has(key)&&normalize(filters[key]));
 const matches=logTableMatches(rows,allCols,filters,onlyOverdue);
 const {start,end,part}=logTablePage(matches);
 LOG.tableData={title,rows,cols,allCols,filters,editable,matches,transport};
 const columnHead=([key,label])=>transport?`<th scope="col" data-log-column="${esc(key)}"><div class="log-column-heading"><span data-log-column-title>${esc(SAC_SHORT_HEADERS[key]||label)}</span><button type="button" class="log-column-grip" data-log-column-grip draggable="true" aria-label="Mover coluna ${esc(label)}" title="Arraste ou use ← e → para mover">⠿</button></div></th>`:`<th scope="col">${esc(label)}</th>`;
 return `<section class="panel log-detail-panel${transport?' log-transport-detail':''}" id="logDetail">
  <div class="log-table-heading"><div><h3>${esc(title)}</h3><p>${transport?'Escolha as colunas e arraste pelo ícone para reorganizar.':'Use os campos sob os títulos para combinar filtros. Use as setas dos títulos para ordenar a página.'}</p></div>
  <div class="log-table-actions">${transport?`<button type="button" class="btn" id="logOverdue" aria-pressed="${onlyOverdue}">Em atraso</button><button type="button" class="btn" id="logChooseColumns">Colunas (${cols.length}/${allCols.length})</button><button type="button" class="btn" id="logPreview" ${matches.length?'':'disabled'}>Prévia para captura</button>`:''}<button type="button" class="btn" id="logExport">Exportar CSV</button></div></div>
  ${transport?'<p id="logTableFeedback" class="log-table-feedback" role="status"></p>':''}
  ${hiddenFilters.length?`<div class="log-hidden-filters"><span>Filtros em colunas ocultas</span>${hiddenFilters.map(([key,label])=>`<button type="button" class="btn" data-remove-hidden-filter="${esc(key)}" aria-label="Remover filtro de ${esc(label)}">${esc(label)} · ${esc(filters[key])} ×</button>`).join('')}</div>`:''}
  <div class="table-wrap"><table class="log-table" data-column-filters-ready="1"${transport?` style="--log-table-mobile-width:${(cols.length+Number(editable))*84}px"`:''}>${transport?transportTableColumns(cols,editable):''}<thead>
  <tr>${editable?'<th scope="col">SAC</th>':''}${cols.map(columnHead).join('')}</tr>
  ${tableColumnFilterRow(editable?[['',''],...cols]:cols,filters)}</thead>
  <tbody>${logTableBody(part,cols,editable,transport)}</tbody></table></div>
  <div class="log-pagination"><button class="btn" id="logPrev" ${start===0?'disabled':''}>Anterior</button><span aria-live="polite" id="logTableCount">${matches.length?start+1:0}–${end} de ${matches.length}</span><button class="btn" id="logNext" ${end>=matches.length?'disabled':''}>Próxima</button></div>
 </section>`;
}

function bindTransportColumnOrder(table,cols,editable,renderPage,allCols=cols){
 const head=table.tHead,offset=Number(editable);
 const move=(from,to)=>{
  if(from<0||to<0||from===to||to>=cols.length)return;
  const [column]=cols.splice(from,1);
  cols.splice(to,0,column);
  const visible=new Set(cols.map(([key])=>key));
  let index=0;
  LOG.transportColumnOrder=allCols.map(([key])=>visible.has(key)?cols[index++][0]:key);
  for(const cells of [...Array.from(head.rows,row=>row.cells),table.querySelector('colgroup').children]){
   const source=cells[from+offset],target=cells[to+offset];
   if(from<to)target.after(source);else target.before(source);
  }
  renderPage();
 };
 let dragging=null,target=null;
 const clearTarget=()=>{target?.classList.remove('log-column-drop');target=null;};
 const headerOf=event=>event.target.closest('th[data-log-column]');
 head.addEventListener('dragstart',event=>{
  if(!event.target.closest('[data-log-column-grip]'))return;
  dragging=headerOf(event);
  event.dataTransfer.effectAllowed='move';
  event.dataTransfer.setData('text/plain',dragging.dataset.logColumn);
 });
 head.addEventListener('dragover',event=>{
  const header=headerOf(event);
  if(!dragging||!header||header===dragging){clearTarget();return;}
  event.preventDefault();
  event.dataTransfer.dropEffect='move';
  if(target!==header){clearTarget();target=header;target.classList.add('log-column-drop');}
 });
 head.addEventListener('drop',event=>{
  const header=headerOf(event);
  if(!dragging||!header)return;
  event.preventDefault();
  move(dragging.cellIndex-offset,header.cellIndex-offset);
  clearTarget();dragging=null;
 });
 head.addEventListener('dragend',()=>{clearTarget();dragging=null;});
 head.addEventListener('keydown',event=>{
  const grip=event.target.closest('[data-log-column-grip]');
  if(!grip||!['ArrowLeft','ArrowRight'].includes(event.key))return;
  event.preventDefault();
  const index=headerOf(event).cellIndex-offset;
  move(index,index+(event.key==='ArrowLeft'?-1:1));
  grip.focus({preventScroll:true});
 });
}

function logBindTable(){
 const panel=$('#logDetail');
 if(!panel)return;
 const table=$('table',panel),body=table.tBodies[0],prev=$('#logPrev',panel),next=$('#logNext',panel),count=$('#logTableCount',panel);
 const {rows,cols,allCols,filters,editable,transport}=LOG.tableData;
 const preview=$('#logPreview',panel),overdue=$('#logOverdue',panel);
 let {matches}=LOG.tableData;
 const bindEdits=()=>$$('[data-sac-edit]',body).forEach(button=>button.onclick=()=>sacEdit(button.dataset.sacEdit));
 const renderPage=()=>{
  const {start,end,part}=logTablePage(matches);
  body.innerHTML=logTableBody(part,cols,editable,transport);
  const sortIndex=Array.from(table.tHead.rows[0].cells).findIndex(th=>th.hasAttribute('aria-sort'));
  if(sortIndex>=0)sortTableRows(table,sortIndex,table.tHead.rows[0].cells[sortIndex].getAttribute('aria-sort')==='ascending');
  count.textContent=`${matches.length?start+1:0}–${end} de ${matches.length}`;
  prev.disabled=start===0;
  next.disabled=end>=matches.length;
  if(preview)preview.disabled=!matches.length;
  bindEdits();
 };
 bindEdits();
 const filterTable=()=>{
  matches=logTableMatches(rows,allCols,filters,transport&&!!LOG.transportOnlyOverdue);
  LOG.tablePage=0;
  renderPage();
 };
 table.tHead.addEventListener('input',event=>{
  const key=event.target.dataset.tableColumn;
  if(key===undefined)return;
  filters[key]=event.target.value;
  filterTable();
 });
 if(transport){
  bindTransportColumnOrder(table,cols,editable,renderPage,allCols);
  $('#logChooseColumns',panel).onclick=()=>transportTableChooseColumns(transportTableOrder(allCols),cols,selected=>{
   const currentPanel=$('#logDetail'),current=LOG.tableData;
   if(!currentPanel||state.module!=='logistics'||LOG.page!=='transport'||!current?.transport)return;
   LOG.transportVisibleColumns=selected;
   currentPanel.outerHTML=logTable(current.title,current.rows,current.allCols);
   logBindTable();
   $('#logChooseColumns')?.focus({preventScroll:true});
  });
  $$('[data-remove-hidden-filter]',panel).forEach(button=>button.onclick=()=>{
   delete filters[button.dataset.removeHiddenFilter];
   const summary=button.parentElement;
   button.remove();
   if(!summary.querySelector('button'))summary.remove();
   filterTable();
  });
  overdue.onclick=()=>{
   LOG.transportOnlyOverdue=!LOG.transportOnlyOverdue;
   overdue.setAttribute('aria-pressed',String(LOG.transportOnlyOverdue));
   filterTable();
  };
  preview.onclick=()=>{
   const feedback=$('#logTableFeedback',panel);
   feedback.textContent=transportTablePreview(matches,cols,LOG.transportOnlyOverdue)?'':'Permita a abertura de uma nova aba para ver a prévia.';
  };
 }
 prev.onclick=()=>{LOG.tablePage=Math.max(0,LOG.tablePage-1);renderPage();};
 next.onclick=()=>{LOG.tablePage++;renderPage();};
 $('#logExport',panel).onclick=()=>{
  const exportCols=transport?transportTableOrder(allCols):cols;
  const clean=x=>{let s=String(x??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const text='\uFEFF'+[exportCols.map(c=>c[1]),...matches.map(r=>exportCols.map(c=>LOG.page==='fleet'&&typeof r[c[0]]==='number'?String(r[c[0]]).replace('.',','):r[c[0]]??''))].map(r=>r.map(clean).join(';')).join('\r\n');const u=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8;'})),a=document.createElement('a');a.href=u;a.download='rebanho-logistica-'+LOG.page+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
 };
}
function logSetKind(kind) {
 const previous=LOG.kind;
 LOG.kindFilters[previous]=structuredClone(LOG.filters);
 LOG.filters=LOG.kindFilters[kind]||{year:'Todos',month:'Todos',uf:[],region:[],city:[],seller:[],driver:[],vehicle:[],status:[],product:[],route:[],carrier:[]};
 if(previous!=='transport'&&kind!=='transport') {
   Object.assign(LOG.filters,{year:LOG.kindFilters[previous].year,month:LOG.kindFilters[previous].month});
 }
 LOG.kind=kind;
 if(kind==='transport'&&LOG.metric==='wait')LOG.metric='weight';
 LOG.search='';
 LOG.transportSearchDraft='';
 LOG.tablePage=0;
}

function resetTransportFilters() {
 for(const key of Object.keys(LOG.filters))LOG.filters[key]=Array.isArray(LOG.filters[key])?[]:'Todos';
 LOG.queue=null;
 LOG.search='';
 LOG.transportSearchDraft='';
 LOG.transportOnlyOverdue=false;
 LOG.tablePage=0;
 delete LOG.tableColumnFilters?.transport;
}
function logShow({keepFilters=false}={}){if(state.module!=='logistics')return;if(state.module!=='logistics')return;
 if(!logPageAllowed(LOG.page)){
  $('#content').innerHTML='<section class="panel"><h2>Área indisponível para seu perfil</h2></section>';
  logNav();
  return;
 }
 const openingTransport=LOG.page==='transport'&&LOG.renderedPage!=='transport';
 LOG.renderedPage=LOG.page;
 if(LOG.page==='agenda'){agendaShow();return;}if(LOG.page==='settings'&&!state.user?.transportOnly){cargoSettingsShow();return;}$('#refreshData').hidden=false;if(LOG.page==='overview'){logOverview({keepFilters});return;}if(LOG.page==='formation'&&FEXP.view!=='legacy'&&!state.user?.transportOnly){formationShow({keepFilters});return;}const epoch=++LOG.epoch;destroyCharts();if(state.map){try{state.map.remove()}catch{}state.map=null;}$('#content').className='visual-page logistics-content';$('#content').dataset.presentation='logistics';$('.filterbar:not(#logFilters)')?.classList.add('hidden');$('#dataStatus').classList.add('hidden');const page=state.user?.transportOnly?['Transportadoras','Entregas, prazos e acompanhamento das notas']:LOG_PAGES[LOG.page]||LOG_PAGES.overview;$('#pageTitle').textContent=page[0];$('#pageSubtitle').textContent=page[1];$('#activeMenuLabel').textContent='Logística · '+page[0];logNav();if(LOG.page==='sources'){$('#logFilters')?.classList.add('hidden');logSources();return;}const kind=logKind();if(kind!==LOG.kind)logSetKind(kind);if(openingTransport)resetTransportFilters();const data=LOG.cache[kind];if(!data){$('#logFilters')?.classList.add('hidden');logLoad(kind);return;}if(LOG.page==='fleet'&&['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil)){driverClosingShow(data);return;}const all=data.rows||[],rows=logRows(all),open=rows.filter(r=>!r.delivered),waiting=rows.filter(logAwaitingFormation),meta=data.meta||{};if(!keepFilters)logFilters(all);$('#lastBaseUpdate').textContent=(meta.reference?'Referência: ':'Leitura da planilha: ')+new Date(meta.reference?meta.referenceUpdatedAt:meta.updatedAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})+(meta.reference?' · referência importada':'');$('#periodChip').textContent=logPeriodLabel();
let html='',charts=[];const addChart=(id,data,key,opts)=>charts.push(()=>logChart(id,data,key,opts));const weight=v=>logN(v/1000,1)+' t',number=v=>logN(v),wait=v=>logN(v,1)+' dias';
if(kind==='operations'){
const k=logKpis([['Aguardando formação',logN(waiting.length),'Somente STATUS DA ENTREGA em branco'],['Em rota',logN(rows.filter(r=>r.inRoute).length)],['Entregues',logN(rows.filter(r=>r.delivered).length)],['Espera média',wait(logAvg(waiting,'wait')),'Aguardando formação com espera informada'],['Ocorrências',logN(rows.filter(r=>r.occurrence).length)]]);
html=logHero('REBANHO · INTELIGÊNCIA LOGÍSTICA',LOG.page==='overview'?'A operação, do carregamento à entrega.':page[0],LOG.page==='overview'?'Peso, espera e pendências para orientar as próximas decisões.':page[1],[['Peso aguardando formação',weight(logSum(waiting,'weight')),'Somente STATUS DA ENTREGA em branco'],['Peso em rota',weight(logSum(rows.filter(r=>r.inRoute),'weight')),'Caminhões já em rota'],['Clientes no recorte',logN(logDistinct(rows,'client')),'Clientes distintos na seleção']])+k;

if(['map','routes'].includes(LOG.page)){if(LOG.page==='routes')html+=logKpis([['Regiões em aberto',logN(logDistinct(open,'region'))],['Sem previsão',logN(open.filter(r=>!r.forecast).length)],['Sem motorista',logN(open.filter(r=>!r.driver).length)]]);html+=logMapMarkup();html+=logTable('Detalhe das rotas e destinos',rows,LOG_OP_COLS);}
if(LOG.page==='formation'){html+='<button class="btn primary" id="formationBackExperimental">Voltar à gestão experimental de cargas</button>';html+=logMapMarkup();html+=logKpis([['Registros',logN(rows.length)],['Volumes',logN(logSum(rows,'volumes'))],['Peso total',weight(logSum(rows,'weight'))]]);html+='<div class="two-col">'+logPanel('logLoadProduct','Peso por produto','Clique para filtrar a formação.')+logPanel('logLoadDriver','Distribuição por motorista','Clique para filtrar.')+'</div>';addChart('logLoadProduct',logGroup(rows,'product','weight'),'product',{format:weight});addChart('logLoadDriver',logGroup(rows,'driver','weight'),'driver',{format:weight});html+=logTable('Formação de cargas · registros da base',rows,LOG_OP_COLS);}
if(LOG.page==='fleet'){html+=`<div class="city-view-switch"><button class="active" id="logFleet">Motoristas e frota</button>${canLog('agenda')?'<button id="logAgenda">Agenda de motoristas</button>':''}</div>`;html+='<div class="two-col">'+logPanel('logDriver','Peso por motorista','Clique para filtrar.')+logPanel('logVehicle','Peso por veículo','Clique para filtrar.')+'</div>';addChart('logDriver',logGroup(rows.filter(r=>r.driver),'driver','weight'),'driver',{format:weight});addChart('logVehicle',logGroup(rows.filter(r=>r.vehicle),'vehicle','weight'),'vehicle',{format:weight});const drivers=[...new Set(rows.map(r=>r.driver).filter(Boolean))].map(driver=>{const a=rows.filter(r=>r.driver===driver);return {driver,records:a.length,clients:logDistinct(a,'client'),weight:logSum(a,'weight'),delivered:a.filter(r=>r.delivered).length,occurrences:a.filter(r=>r.occurrence).length};}).sort((a,b)=>b.weight-a.weight);html+=logTable('Movimentação por motorista',drivers,[['driver','Motorista'],['records','Registros','num'],['clients','Clientes','num'],['weight','Peso (kg)','num'],['delivered','Entregues','num'],['occurrences','Ocorrências','num']]);}
if(LOG.page==='pending'){html+=logKpis([['Espera ≥ 10 dias',logN(open.filter(r=>r.wait>=10).length)],['Sem previsão',logN(open.filter(r=>!r.forecast).length)],['Sem motorista',logN(open.filter(r=>!r.driver).length)],['Ocorrências sem follow-up',logN(open.filter(r=>r.category&&!r.follow&&r.occurrence).length)]]);html+='<div class="two-col">'+logPanel('logPendingRegion','Pendências por região','Prioridade pelo peso ainda não entregue.')+logPanel('logPendingStatus','Posição da carteira','Clique para filtrar as pendências.')+'</div>';addChart('logPendingRegion',logGroup(open,'region','weight'),'region',{format:weight});addChart('logPendingStatus',logGroup(open,'status',null,'count'),'status',{});html+=logTable('Pendências para ação',open.sort((a,b)=>(b.wait??-1)-(a.wait??-1)),LOG_OP_COLS);}
if(LOG.page==='occurrences'){const o=rows.filter(r=>r.occurrence);html+=logKpis([['Categorias',logN(logDistinct(o,'category'))],['Com follow-up',logN(o.filter(r=>r.follow).length)],['Cobertura do follow-up',o.length?logN(o.filter(r=>r.follow).length/o.length*100,1)+'%':'—']]);html+='<div class="two-col">'+logPanel('logOccurrence','Ocorrências por categoria','Clique para filtrar os indicadores e o detalhe.')+logPanel('logOccurrenceRegion','Ocorrências por região','Clique para filtrar.')+'</div>';addChart('logOccurrence',logGroup(o,'category',null,'count'),'category');addChart('logOccurrenceRegion',logGroup(o,'region',null,'count'),'region');html+=logTable('Ocorrências e acompanhamento',o,LOG_OP_COLS.filter(c=>!['volumes','loading','loaded','deliveredDate'].includes(c[0])));}
if(LOG.page==='costs'){const covered=rows.filter(r=>r.cost!=null),cost=logSum(covered,'cost'),kg=logSum(covered,'weight');html+=logKpis([['Custo informado',covered.length?money(cost):'—'],['Registros com custo',logN(covered.length)+' / '+logN(rows.length)],['Custo/kg com cobertura',kg?money(cost/kg):'—','Somente peso dos registros com custo'],['Cobertura dos custos',rows.length?logN(covered.length/rows.length*100,1)+'%':'—']]);html+='<div class="log-notice">Os custos têm cobertura parcial. Campos vazios não são tratados como custo zero.</div><div class="two-col">'+logPanel('logCost','Custos por região','Somente valores preenchidos.')+logPanel('logCostDriver','Custos por motorista','Somente valores preenchidos.')+'</div>';addChart('logCost',logGroup(covered,'region','cost'),'region',{format:v=>money(v,true)});addChart('logCostDriver',logGroup(covered,'driver','cost'),'driver',{format:v=>money(v,true)});html+=logTable('Detalhe dos custos informados',covered,[['date','Implantação','date'],['client','Cliente'],['region','Região'],['driver','Motorista'],['vehicle','Veículo'],['weight','Peso (kg)','num'],['cost','Custo','money']]);}
}
else{html=logIndicators(rows,kind,addChart);}
const progress=rows.length?rows.filter(r=>r.delivered).length/rows.length*100:0;const intro=kind==='operations'?`<section class="log-control-strip"><div><small>CONCLUSÃO DA OPERAÇÃO</small><strong>${logN(progress,1)}% entregues</strong><span><i style="width:${progress}%"></i></span></div>${canLog('sac')?'<button id="logGoTransport">Transportadoras ↗</button>':''}<button id="logGoPending">Ver pendências ↗</button></section>`:'';html=intro+html;$('#content').innerHTML=(meta.reference?'<div class="log-notice">Referência importada da base usada pelo Streamlit · arquivo de 10/09/2026. Os indicadores abaixo seguem os períodos disponíveis nesse arquivo.</div>':'')+html+`<footer class="log-footnote">${state.user?.editTransport&&kind==='transport'?'Preenchimento manual autorizado ao SAC':'Consulta'} · fonte: ${esc(meta.sourceName||'')} / ${esc(meta.sheet||'')}. ${all.filter(r=>!r.date).length?'Registros sem data válida aparecem somente em Todos os anos / Todos os meses, com data “—”.':''}</footer>`;charts.forEach(fn=>fn());logBindTable();transportBindQueue();$('#formationBackExperimental')?.addEventListener('click',()=>{FEXP.view='experimental';formationShow();});$('#logFormationBack')?.addEventListener('click',()=>{LOG.page='formation';logShow();});$('#logGoTransport')?.addEventListener('click',()=>{LOG.page='transport';LOG.indicatorTab='transport';logShow();});$('#logGoPending')?.addEventListener('click',()=>{LOG.page='pending';logShow();});$('#logFleet')?.addEventListener('click',()=>{LOG.fleetTab='fleet';logShow();});$('#logAgenda')?.addEventListener('click',()=>{LOG.page='agenda';logShow();});$('#logTabFormation')?.addEventListener('click',()=>{LOG.indicatorTab='formations';logShow();});$('#logTabTransport')?.addEventListener('click',()=>{LOG.indicatorTab='transport';logShow();});if($('#logMap')){logMap(rows,epoch);$('#logMapMetric').onchange=e=>{LOG.metric=e.target.value;if(state.map){state.map.remove();state.map=null;}logMap(rows,LOG.epoch);};}}
function logIndicators(rows,kind,addChart){const tabs=kind==='formations'?'<div class="city-view-switch"><button id="logFormationBack">← Formação de Carga</button><span>Qualidade da formação</span></div>':'';if(kind==='formations'){const o=rows.filter(r=>r.occurrence),accuracy=rows.length?(1-o.length/rows.length)*100:null;let h=tabs+logHero('REBANHO · QUALIDADE OPERACIONAL','Assertividade na formação de cargas.','Registros da formação operacional e seus apontamentos.',[['Assertividade',accuracy==null?'—':logN(accuracy,1)+'%','Referência: acima de 95%'],['Registros analisados',logN(rows.length),'Fonte: FORMAÇÃO 2026']])+logKpis([['Ocorrências',logN(o.length)],['Custo informado',money(logSum(rows,'cost'))],['Regiões',logN(logDistinct(rows,'region'))]])+'<div class="two-col">'+logPanel('logProblems','Ocorrências gerais')+logPanel('logCategories','Ocorrências por categoria')+logPanel('logProblemsRegion','Ocorrências por região','Clique para filtrar.')+logPanel('logCapRegion','Custos por região','Clique para filtrar.')+logPanel('logChecker','Ocorrências por conferente')+'</div>';addChart('logProblems',logGroup(o,'problem',null,'count'),'category',{});addChart('logCategories',logGroup(o,'category',null,'count'),'category',{type:'donut'});addChart('logProblemsRegion',logGroup(o,'region',null,'count'),'region',{});addChart('logCapRegion',logGroup(rows,'region','cost'),'region',{format:v=>money(v,true)});addChart('logChecker',logGroup(o,'checker',null,'count'),'checker',{});h+=logTable('Apontamentos da formação de carga',rows,[['date','Data','date'],['region','Região'],['vehicle','Veículo'],['driver','Motorista'],['cost','Custo','money'],['problem','Problema'],['description','Descrição'],['category','Categoria'],['checker','Conferente'],['picker','Separador']]);return h;}
const delivered=rows.filter(r=>r.delivered),on=delivered.filter(r=>r.onTime),late=delivered.filter(r=>r.late),classified=on.length+late.length,open=rows.filter(r=>!r.delivered),overdue=open.filter(r=>r.overdue),eff=classified?on.length/classified*100:null;
let h=tabs+logHero('REBANHO · TRANSPORTADORAS','O que foi entregue. O que exige ação.','Notas por data de emissão da NF · fonte ACOMPANHAMENTO, atualizada pela operação.',[['Entregas no prazo',eff==null?'—':logN(eff,1)+'%','Somente entregas concluídas com SLA informado'],['Em aberto',logN(open.length),logN(overdue.length)+' com prazo vencido']])+logKpis([['Notas no recorte',logN(rows.length)],['Entregues',logN(delivered.length)],['Entregues com atraso',logN(late.length)],['Ocorrências',logN(rows.filter(r=>r.occurrence).length)],['Frete informado',rows.some(r=>r.freight!=null)?money(logSum(rows,'freight'),true):'—']]);
h+='<div class="two-col">'+logPanel('logService','Desempenho por transportadora','Notas no prazo, atrasadas e em aberto. Clique na transportadora.')+logPanel('logDailyDelivery','Ritmo de entregas','Entregas concluídas por dia, entre as notas do recorte.')+logPanel('logLateCity','Onde estão os atrasos','Entregues fora do prazo e pendências vencidas por cidade.')+logPanel('logTransportProblems','Ocorrências para acompanhar','Clique na ocorrência para detalhar.')+'</div>';
const carriers=logGroup(rows,'carrier',null,'count').slice(0,10);addChart('logService',carriers,'carrier',{type:'service',source:rows});
const daily=logGroup(delivered.map(r=>({...r,day:r.deliveredDate})),'day',null,'count').sort((a,b)=>a.key.localeCompare(b.key));addChart('logDailyDelivery',daily,null,{type:'line'});addChart('logLateCity',logGroup([...late,...overdue],'city',null,'count'),'city',{source:[...late,...overdue]});addChart('logTransportProblems',logGroup(rows.filter(r=>r.occurrence),'problem',null,'count'),'problem',{});
h+=logMapMarkup();return h+transportQueue()+logTable('Acompanhamento das transportadoras',rows,[['invoice','NF'],['client','Cliente'],['cityLabel','Cidade'],['issued','Emissão','date'],['collected','Coleta','date'],['forecast','Prazo Rebanho / previsão','date'],['deliveredDate','Entrega','date'],['carrier','Transportadora'],['status','Status'],['sla','SLA'],['delay','Atraso (dias)','num'],['weight','Peso (kg)','num'],['freight','Frete','money'],['problem','Ocorrência'],['responsible','Responsável'],['follow','Follow-up'],['cargoType','Tipo de carga']]);}

function logMapMetric(a){const active=logPlanningRows(a);return LOG.metric==='late'?a.filter(r=>r.late||r.overdue).length:LOG.metric==='count'?active.length:LOG.metric==='wait'?logAvg(active,'wait'):LOG.metric==='occurrence'?a.filter(r=>r.occurrence).length:logSum(active,'weight');}
function logMapMarkup(){const formation=LOG.kind!=='transport',active=logPlanningRows(LOG.tableRows||[]);return `<section class="panel log-map-panel"><div class="log-table-heading"><div><h3>${formation?'Prioridade para formação de carga':'Mapa de transportadoras'}</h3><p>${formation?'Peso aguardando formação por município · somente status em branco. Clique para filtrar os detalhes.':'Aproxime e clique em um município para filtrar toda a visão.'}</p></div><select id="logMapMetric" aria-label="Indicador do mapa">${biOptions({weight:formation?'Peso aguardando formação':'Peso em aberto',count:formation?'Registros aguardando formação':'Registros em aberto',...(formation?{wait:'Espera média'}:{late:'Atrasos'}),occurrence:'Ocorrências'},LOG.metric)}</select><button class="btn" id="logMapBack">Ver Nordeste</button></div><div id="logMapTotal" class="log-map-total" role="status"></div><div class="log-map-scale"><span>Menor peso</span><i></i><span>Maior peso</span></div><div class="log-map-layout"><div id="logMap" class="log-map"><div class="empty">Carregando malha municipal…</div></div><div><h4 id="logMapLegend">${formation?'Cidades prioritárias':'Peso em aberto por município'}</h4><div id="logMapRanking" class="log-map-ranking"></div></div></div><p class="log-map-note" id="logMapNote"></p></section>`;}
function logMapLabels(map,layer,locs,metric,fmt,detail,includeEmpty=false){
 const labels=L.layerGroup().addTo(map);
 const draw=()=>{
  if(state.map!==map)return;
  labels.clearLayers();
  const candidates=[];
  layer.eachLayer(polygon=>{
   const f=polygon.feature, name=f.properties.NM_MUN;
   const rows=locs.get(aliasCity(name)+'|'+f.properties.SIGLA_UF)||[];
   const value=metric(rows), hasData=detail?rows.length>0:value>0;
   if(!hasData&&!includeEmpty)return;
   const center=polygon.getBounds().getCenter();
   if(map.getBounds().contains(center))candidates.push({center,name,value,rows,hasData});
  });
  candidates.sort((a,b)=>Number(b.hasData)-Number(a.hasData)||b.value-a.value||a.name.localeCompare(b.name,'pt-BR'));
  const occupied=[], zoom=map.getZoom(), limit=zoom<7?18:zoom<9?45:120;
  const placeLimit=zoom<7?30:zoom<9?80:200;
  let dataCount=0,placeCount=0;
  for(const c of candidates){
   if(c.hasData?dataCount>=limit:placeCount>=placeLimit)continue;
   const p=map.latLngToContainerPoint(c.center);
   const width=c.hasData?Math.min(170,Math.max(detail?105:82,c.name.length*5.8)):Math.min(180,Math.max(58,c.name.length*5.6));
   const height=c.hasData?(detail?48:38):Math.ceil(c.name.length*5.6/width)*14+4;
   const rect={left:p.x-width/2,right:p.x+width/2,top:p.y-height/2,bottom:p.y+height/2};
   if(occupied.some(r=>!(rect.right+6<r.left||rect.left-6>r.right||rect.bottom+4<r.top||rect.top-4>r.bottom)))continue;
   occupied.push(rect);
   if(c.hasData)dataCount++;else placeCount++;
   const value=c.hasData?fmt(c.value,c.rows):'';
   const extra=c.hasData&&detail?`<span>${esc(detail(c.rows))}</span>`:'';
   L.marker(c.center,{interactive:false,keyboard:false,icon:L.divIcon({className:c.hasData?'log-map-weight-label':'log-map-place-label',
    html:c.hasData?`<span>${esc(c.name)}</span><strong>${esc(value)}</strong>${extra}`:`<span>${esc(c.name)}</span>`,
    iconSize:[width,height],iconAnchor:[width/2,height/2]})}).addTo(labels);
  }
 };
 map.on('zoomend moveend',draw);
 draw();
}

async function logGeo(){if(LOG.geo)return LOG.geo;if(!LOG.geoPromise)LOG.geoPromise=api('/api/logistics',{body:JSON.stringify({kind:'geo'})}).then(r=>LOG.geo=r.geo).catch(e=>{LOG.geoPromise=null;throw e;});return LOG.geoPromise;}
async function logMap(rows,epoch){const box=$('#logMap');if(!box)return;try{const [geo]=await Promise.all([logGeo(),centralLeaflet()]);if(state.module!=='logistics'||epoch!==LOG.epoch||!box.isConnected)return;
const features=geo.features||[],names=new Map();for(const ft of features){const k=aliasCity(ft.properties.NM_MUN);if(!names.has(k))names.set(k,new Set());names.get(k).add(ft.properties.SIGLA_UF);}for(const dataset of Object.values(LOG.cache)){for(const row of dataset.rows||[]){const options=names.get(aliasCity(row.city));if(!row.uf&&options?.size===1)row.uf=[...options][0];}}const locs=new Map();let unmatched=0;for(const r of rows){let uf=r.uf;const n=aliasCity(r.city);if(!uf&&names.get(n)?.size===1)uf=[...names.get(n)][0];if(!uf||!features.some(f=>aliasCity(f.properties.NM_MUN)===n&&f.properties.SIGLA_UF===uf)){unmatched++;continue;}if(!r.uf)r.uf=uf;const k=n+'|'+uf;if(!locs.has(k))locs.set(k,[]);locs.get(k).push(r);}
const metric=logMapMetric;const fmt=v=>LOG.metric==='weight'?logN(v/1000,3)+' t':LOG.metric==='wait'?logN(v,1)+' dias':logN(v);const max=Math.max(1,...[...locs.values()].map(metric).filter(Number.isFinite));
box.innerHTML='';const map=L.map(box,{zoomControl:true,attributionControl:false,minZoom:4,maxZoom:12,scrollWheelZoom:true});state.map=map;const ufs=LOG.filters.uf.length?LOG.filters.uf:[...new Set([...locs.keys()].map(k=>k.split('|')[1]))];const visible=features.filter(f=>!ufs.length||ufs.includes(f.properties.SIGLA_UF));
const layer=L.geoJSON({type:'FeatureCollection',features:visible},{style:f=>{const k=aliasCity(f.properties.NM_MUN)+'|'+f.properties.SIGLA_UF,a=locs.get(k),v=metric(a||[]),t=Math.pow(Math.max(0,v||0)/max,.65),rgb=[255,235,211].map((x,i)=>Math.round(x+([174,69,15][i]-x)*t));return {color:a?'#9e633c':'#d9c6b6',weight:a?1:.5,fillColor:v>0?'rgb('+rgb.join(',')+')':'#eee8e2',fillOpacity:v>0?.95:.5};},onEachFeature:(f,l)=>{const name=f.properties.NM_MUN,uf=f.properties.SIGLA_UF,a=locs.get(aliasCity(name)+'|'+uf);if(!a)return;l.bindTooltip(LOG.page==='formation'&&FEXP.tab==='plan'&&FEXP.view!=='legacy'?formationMapTooltip(a,name,uf):'<b>'+esc(name)+' · '+uf+'</b><br>'+fmt(metric(a))+'<br>'+logN(LOG.kind==='transport'?a.length:logPlanningRows(a).length)+(LOG.kind==='transport'?' registros':' registros aguardando formação'),{sticky:true});l.on('click',()=>{LOG.filters.city=[a[0].city];LOG.filters.uf=[uf];LOG.tablePage=0;logShow();});}}).addTo(map);
const focus=visible.filter(f=>metric(locs.get(aliasCity(f.properties.NM_MUN)+'|'+f.properties.SIGLA_UF)||[])>0);const focusLayer=L.geoJSON({type:'FeatureCollection',features:focus.length?focus:visible});if(focusLayer.getBounds().isValid())map.fitBounds(focusLayer.getBounds(),{padding:[18,18],maxZoom:LOG.filters.city.length?10:7});else map.setView([-7.5,-40],5);requestAnimationFrame(()=>{if(box.isConnected)map.invalidateSize();});
const rank=[...locs].map(([k,a])=>({city:a[0].city,uf:k.split('|')[1],value:metric(a)})).filter(r=>r.value>0).sort((a,b)=>(b.value||0)-(a.value||0));$('#logMapLegend').textContent=({weight:LOG.kind==='transport'?'Peso em aberto por município':'Peso aguardando formação por município',count:LOG.kind==='transport'?'Registros em aberto':'Registros aguardando formação',late:'Atrasos por município',wait:'Espera média',occurrence:'Ocorrências'})[LOG.metric];$('#logMapRanking').innerHTML=rank.slice(0,25).map((r,i)=>'<button data-log-map-rank="'+i+'"><span>'+esc(r.city+' · '+r.uf)+'</span><strong>'+fmt(r.value)+'</strong><i style="width:'+Math.max(1,(r.value||0)/max*100)+'%"></i></button>').join('');$$('[data-log-map-rank]').forEach(b=>b.onclick=()=>{const r=rank[Number(b.dataset.logMapRank)];LOG.filters.city=[r.city];LOG.filters.uf=[r.uf];logShow();});if(LOG.kind!=='transport')logMapLabels(map,layer,locs,metric,fmt);const active=logPlanningRows(rows);$('#logMapTotal').textContent=(LOG.kind==='transport'?'Peso em aberto: ':'Peso total aguardando formação: ')+logN(logSum(active,'weight')/1000,3)+' t · '+logN(active.length)+' registros'+(active.filter(r=>r.weight==null).length?' · '+logN(active.filter(r=>r.weight==null).length)+' sem peso informado':'');$('#logMapNote').textContent='Mais escuro = maior intensidade do indicador. Os rótulos priorizam os maiores volumes; aproxime para ver mais cidades sem sobreposição. '+(rows.length-unmatched)+' registros localizados'+(unmatched?' · '+unmatched+' sem localização segura, mantidos nas tabelas e totais.':'.');$('#logMapBack').onclick=()=>{LOG.filters.region=[];LOG.filters.city=[];LOG.filters.uf=[];logShow();};
}catch(e){if(box.isConnected)box.innerHTML='<div class="empty">Mapa indisponível: '+esc(e.message)+'</div>';}}

async function logSources(){const epoch=LOG.epoch;$('#content').innerHTML='<div class="panel"><h2>Conexões de leitura</h2><p>Carregando fontes…</p></div>';try{const r=await api('/api/logistics',{body:JSON.stringify({kind:'sources'})});if(epoch!==LOG.epoch||state.module!=='logistics')return;$('#content').innerHTML=logHero('REBANHO · FONTES','As informações no lugar certo.','Cada módulo utiliza sua própria fonte e preserva os arquivos de origem.',[['Leitura','Somente consulta'],['Atualização','Automática','A cada 3 minutos enquanto este módulo estiver aberto']])+`<section class="panel log-source-panel"><h3>Planilhas conectadas</h3><p>A conexão operacional usa FORMAÇÃO 2026, CADASTRO REGIAO e DESTINO MOTORISTAS. Transportadoras usa a aba ACOMPANHAMENTO do Novo Fluxo.</p><label>Planilha de operações (ID)<input id="logOperationsId" value="${esc(r.ids.operations)}"></label><label>Planilha de transportadoras (ID)<input id="logIndicatorsId" value="${esc(r.ids.indicators)}"></label><button class="btn primary" id="logSaveSources">Salvar conexões</button><p id="logSourceMessage" role="status"></p><div class="log-notice">Duas fontes conectadas: FORMAÇÕES DE CARGA e ACOMPANHAMENTO TRANSPORTADORAS — NOVO FLUXO. As atualizações feitas nas planilhas são consultadas automaticamente a cada 3 minutos com o módulo aberto.</div><div class="log-source-links"><a href="https://docs.google.com/spreadsheets/d/${esc(r.ids.operations)}/edit" target="_blank" rel="noopener">Abrir operações ↗</a><a href="https://docs.google.com/spreadsheets/d/${esc(r.ids.indicators)}/edit" target="_blank" rel="noopener">Abrir indicadores ↗</a></div></section>`;$('#logSaveSources').onclick=async()=>{const b=$('#logSaveSources');b.disabled=true;try{const out=await api('/api/logistics',{body:JSON.stringify({action:'configure',operationsId:$('#logOperationsId').value,indicatorsId:$('#logIndicatorsId').value})});LOG.cache={};$('#logSourceMessage').textContent=out.message;}catch(e){$('#logSourceMessage').textContent=e.message;}finally{b.disabled=false;}};}catch(e){if(epoch===LOG.epoch)$('#content').innerHTML='<div class="empty">'+esc(e.message)+'</div>';}}



function sacApplySaved(result) {
 const current=LOG.cache.transport;
 if(current&&result.patches?.length){
  const changed=new Map(result.patches.map(patch=>[patch.id,patch]));
  LOG.cache.transport={...current,rows:current.rows.map(row=>changed.has(row.id)?{...row,...changed.get(row.id)}:row)};
  if(state.module==='logistics'&&['transport','overview'].includes(LOG.page))logShow();
 }
 // A resposta traz as linhas conferidas. Reconsulta imediata só quando o resultado for incompleto.
 if(result.patches==null||result.partial||!current&&result.patches.length){
  const pending=LOG.pending.transport?.task;
  void Promise.resolve(pending).catch(()=>{}).then(()=>logLoad('transport',false,true));
 }
}

function sacCategoryButton(field){
 return field.name==='category'&&!field.readOnly?'<button type="button" class="btn sac-category-add" data-sac-category>+ Nova categoria</button>':'';
}

function sacBindCategory(form){
 const trigger=$('[data-sac-category]',form),select=form.elements.namedItem('category');
 if(!trigger||!select)return;
 trigger.onclick=()=>{
  const dialog=formationDialog('Nova categoria de ocorrência',`<form><label>Nome da categoria
   <input name="category" type="text" required maxlength="80" autocomplete="off"></label>
   <p role="status" data-category-status></p><footer><button type="submit" class="btn primary">Adicionar categoria</button></footer></form>`);
  const create=$('form',dialog),input=create.elements.namedItem('category'),submit=$('button[type="submit"]',create),close=$('.formation-close',dialog);
  const status=$('[data-category-status]',create);
  dialog.addEventListener('cancel',event=>{if(submit.disabled)event.preventDefault();});
  create.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled)return;
   const name=input.value.trim();
   if(!name){status.textContent='Informe o nome da categoria.';return;}
   submit.disabled=close.disabled=true;
   status.textContent='Adicionando categoria…';
   try{
    let option=Array.from(select.options).find(entry=>entry.value&&normalize(entry.value)===normalize(name));
    if(!option){
     const {category}=await api('/api/logistics',{body:JSON.stringify({kind:'transport',action:'categoryAdd',category:name})});
     option=Array.from(select.options).find(entry=>entry.value===category);
     if(!option){option=new Option(category,category);select.add(option);}
    }
    const toggle=$('[data-batch-apply="category"]',form);
    if(toggle){toggle.disabled=false;toggle.checked=true;toggle.onchange();}
    select.value=option.value;
    dialog.close();
    select.focus();
   }catch(error){status.textContent=error.message;submit.disabled=close.disabled=false;}
  };
  input.focus();
 };
}

async function sacEdit(key){
 if(!state.user?.editTransport)return;
 const cached=(LOG.cache.transport?.rows||[]).find(row=>row.id===key);
 const dialog=document.createElement('dialog');
 dialog.className='sac-dialog';
 dialog.setAttribute('aria-label','Preenchimento SAC');
 dialog.innerHTML=`<header><div><h2>${cached?.invoice?'NF '+esc(cached.invoice):'Preenchimento SAC'}</h2>${cached?`<p>${esc(cached.client)} · ${esc(cached.carrier)}</p>`:''}</div><button type="button" class="btn" aria-label="Fechar edição">×</button></header><p role="status">Buscando os campos atuais da nota…</p>`;
 dialog.querySelector('button').onclick=()=>dialog.close();
 document.body.append(dialog);
 dialog.showModal();
 dialog.addEventListener('close',()=>dialog.remove());
 try{
  const data=await api('/api/logistics',{body:JSON.stringify({kind:'transport',action:'editRead',key})});
  if(!dialog.open)return;
  dialog.innerHTML=`<form id="sacForm"><header><div><small>ACOMPANHAMENTO · SAC</small><h2>NF ${esc(data.invoice)}</h2><p>${esc(data.client)} · ${esc(data.carrier)}</p></div><button type="button" class="btn" id="sacClose" aria-label="Fechar edição">×</button></header>${transportNoteContext(data.record||cached)}<p class="sac-help">A data de entrega e os campos alterados serão salvos nesta nota na planilha de origem. A lista e os indicadores serão atualizados após a confirmação.</p><div class="sac-fields">${data.fields.map(f=>`<div class="sac-field"><label>${esc(f.label)}${f.type==='date'?`<input type="date" aria-label="${esc(f.label)}" name="${esc(f.name)}" value="${esc(f.value)}" max="${transportToday()}" ${f.readOnly?'readonly':''}>`:f.options?`<select aria-label="${esc(f.label)}" name="${esc(f.name)}" ${f.readOnly?'disabled':''}><option value="">Sem preenchimento</option>${[...new Set([...f.options,...(f.value?[f.value]:[])])].map(v=>`<option value="${esc(v)}" ${v===f.value?'selected':''}>${esc(v)}</option>`).join('')}</select>`:`<textarea aria-label="${esc(f.label)}" name="${esc(f.name)}" maxlength="2000" rows="${['follow','notes'].includes(f.name)?3:2}" ${f.readOnly?'readonly':''}>${esc(f.value)}</textarea>`}${f.readOnly?'<small>Fórmula protegida</small>':''}</label>${sacCategoryButton(f)}</div>`).join('')}</div><p id="sacResult" role="status"></p><footer><button type="button" class="btn" id="sacCancel">Cancelar</button><button type="submit" class="btn primary">Salvar na planilha</button></footer></form>`;
  sacBindCategory($('#sacForm',dialog));
  const close=$('#sacClose',dialog),cancel=$('#sacCancel',dialog);
  let saving=false;
  close.onclick=cancel.onclick=()=>{if(!saving)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  $('#sacForm',dialog).onsubmit=async event=>{
   event.preventDefault();
   if(saving)return;
   const form=event.currentTarget,submit=form.querySelector('[type=submit]'),status=$('#sacResult',dialog);
   const values={};
   for(const field of data.fields){
    if(field.readOnly)continue;
    const value=form.elements.namedItem(field.name).value;
    if(value!==field.value)values[field.name]=value;
   }
   if(!Object.keys(values).length){status.textContent='Nenhuma alteração para salvar.';return;}
   const category=$('[data-sac-category]',form);
   if(category)category.disabled=true;
   saving=submit.disabled=close.disabled=cancel.disabled=true;
   status.textContent='Salvando e conferindo na planilha…';
   let saved;
   try{
    saved=await api('/api/logistics',{body:JSON.stringify({kind:'transport',action:'editSave',key,version:data.version,values})});
   }catch(error){
    status.textContent=error.message;
    if(category)category.disabled=false;
    saving=submit.disabled=close.disabled=cancel.disabled=false;
    return;
   }
   dialog.close();
   // Dá ao navegador um quadro para fechar o formulário antes de reconstruir os gráficos.
   await new Promise(requestAnimationFrame);
   await new Promise(requestAnimationFrame);
   sacApplySaved(saved);
   if(state.module==='logistics'&&LOG.page==='transport'){
    formationNotice(saved.message+(saved.auditWarning?' O registro de auditoria ficou pendente.':''));
   }
  };
  close.focus();
 }catch(error){
  if(!dialog.open)return;
  dialog.innerHTML=`<div class="panel"><h2>Não foi possível abrir a nota</h2><p>${esc(error.message)}</p><button class="btn" id="sacErrorClose">Fechar</button></div>`;
  $('#sacErrorClose',dialog).onclick=()=>dialog.close();
 }
}



// Fila operacional: todas as emissões, mantendo os filtros de transportadora e território.
function transportToday(now=new Date()){return (()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;})();}
function transportDayShift(date,days){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
function transportDate(date){return /^\d{4}-\d{2}-\d{2}$/.test(date||'')?date.split('-').reverse().join('/'):'Não informada';}
function transportQueueModel(rows,today,day,view='overdue',query='',searchRows=rows){
  const hasFollow = row => !!String(row.follow||'').trim() && !['-','—','N/A'].includes(normalize(row.follow));
  const isOpen = row => !row.delivered && !row.deliveredDate;
  const overdue = row => isOpen(row) && !!row.forecast && row.forecast < today;
  const attention = row => overdue(row) || row.occurrence;
  const groups = {
    dueToday: row => isOpen(row) && row.forecast === today,
    overdueNoFollow: row => overdue(row) && !hasFollow(row),
    overdueWithFollow: row => overdue(row) && hasFollow(row),
    overdue,
    occurrences: row => row.occurrence,
    shipped: row => !!row.collected && (!day || row.collected === day),
    noFollow: row => attention(row) && !hasFollow(row),
    open: isOpen,
    noForecast: row => isOpen(row) && !row.forecast
  };
  const counts = Object.fromEntries(Object.entries(groups).map(([key,test]) => [key, rows.filter(test).length]));
  const q = normalize(query);
  const invoiceQuery = q.match(/^(?:NF(?:-?E)?\s+)?(\d+)(?:\s*-\s*(\d+))?$/);
  const candidates = q ? searchRows.filter(row => {
    if (invoiceQuery) {
      const [,number,series]=invoiceQuery;
      const identifier=number.replace(/^0+(?=\d)/,'');
      return logInvoiceParts(row.invoice).some(note=>note.number===identifier &&
        (!series || note.series===series.replace(/^0+(?=\d)/,''))) ||
        normalize(row.invoice).includes(q);
    }
    return normalize([row.invoice,row.client,row.city,row.carrier,row.follow,row.problem,row.category,row.responsible].join(' ')).includes(q);
  }) : view==='all' ? rows : rows.filter(groups[view] || overdue);
  const selected = candidates.map(row => ({
      ...row,
      queueDelay: overdue(row) ? Math.max(0,Math.round((Date.parse(today+'T12:00:00Z')-Date.parse(row.forecast+'T12:00:00Z'))/86400000)) : 0,
      needsFollow: attention(row) && !hasFollow(row),
      dueToday: groups.dueToday(row),
      hasFollow: hasFollow(row)
    }))
    .sort((a,b)=>b.queueDelay-a.queueDelay || Number(b.needsFollow)-Number(a.needsFollow) ||
      (a.forecast||'9999').localeCompare(b.forecast||'9999') || String(a.client).localeCompare(String(b.client),'pt-BR'));
  return {counts,rows:selected};
}
function sacReportCarrier(file){
  const name=normalize(file?.name||'');
  return name.includes('CBIRDEX')||name.endsWith('.CSV')?'CBIRDEX':
    name.includes('TRANSRAPIDO')?'TRANSRÁPIDO':name.includes('F&P')?'F&P':'';
}
async function sacImportFile(file,carrier) {
  const cbirdex=carrier==='CBIRDEX', extension=cbirdex?/\.csv$/i:/\.xls$/i;
  if(!file||!extension.test(file.name)||file.size>5*1024*1024){
    throw new Error('Selecione o relatório original '+(cbirdex?'.csv da CBIRDEX':'.xls da transportadora')+' de até 5 MB.');
  }
  const text=await file.text();
  if(cbirdex){
    if(text.length>650000)throw new Error('Use um arquivo com até 650 KB de dados.');
    if(text.includes('\uFFFD'))throw new Error('Os caracteres do relatório não puderam ser lidos. Envie o CSV original da CBIRDEX.');
    return {csv:text};
  }
  if(!/<table(?:\s|>)/i.test(text))throw new Error('Formato diferente dos relatórios de remessas validados.');
  // O conteúdo do relatório fica no template inerte e só seus textos são enviados.
  const template=document.createElement('template');
  template.innerHTML=text;
  const headerName=value=>normalize(value).replace(/[^A-Z0-9]+/g,' ').trim();
  for(const table of template.content.querySelectorAll('table')){
    const rows=Array.from(table.rows,row=>Array.from(row.cells,cell=>cell.textContent.trim()));
    const header=rows.findIndex(row=>['NF S','DESTINATARIO','EMISSAO NF S','ULTIMO STATUS']
      .every(label=>row.some(value=>headerName(value)===label)));
    if(header<0)continue;
    const grid=rows.slice(header);
    if(grid.length>1001||JSON.stringify(grid).length>650000)throw new Error('Use um arquivo com até 1.000 linhas e 650 KB de dados.');
    return {rows:grid};
  }
  throw new Error('Não encontrei a tabela de remessas no arquivo.');
}

function sacImportSummary(summary,confirmed=false) {
  const fields=[['inserted',confirmed?'Inseridas':'Novas'],['updated',confirmed?'Atualizadas':'A atualizar'],['unchanged','Sem alterações'],['conflicts','Para conferir'],['ignored','Ignoradas']];
  return `<dl class="sac-import-summary">${fields.map(([key,label])=>`<div><dt>${label}</dt><dd>${logN(summary[key])}</dd></div>`).join('')}</dl>
    ${summary.grouped?`<p>${logN(summary.grouped)} remessas conciliadas com notas individuais. Peso e frete dessas remessas foram preservados nas notas.</p>`:''}
    ${summary.conflicts?'<p>As linhas para conferir têm NF repetida ou identificação ambígua e ficam fora da gravação.</p>':''}`;
}

async function sacImportOpen() {
  if(state.user?.perfil!=='SAC'||!state.user?.editTransport)return;
  const dialog=formationDialog('Importar relatório da transportadora',
    `<form id="sacImportForm"><p>Escolha a transportadora, envie o relatório original e confira a prévia antes de gravar no acompanhamento.</p>
    <label>Transportadora <select name="carrier" required disabled><option value="">Carregando…</option></select></label>
    <label>Relatório de remessas <input type="file" name="report" accept=".xls,.csv" required disabled></label>
    <div id="sacImportPreview" hidden></div>
    <p id="sacImportStatus" role="status"></p>
    <footer><button type="button" class="btn" id="sacImportBack" hidden>Voltar à seleção</button>
    <button type="submit" class="btn primary" disabled>Analisar arquivo</button></footer></form>`);
  const form=$('#sacImportForm',dialog), select=form.elements.namedItem('carrier'), file=form.elements.namedItem('report');
  const submit=form.querySelector('[type=submit]'), status=$('#sacImportStatus',dialog);
  const box=$('#sacImportPreview',dialog), back=$('#sacImportBack',dialog);
  let payload=null, busy=false;
  const request=(action,extra={})=>api('/api/logistics',{body:JSON.stringify({kind:'transport',action,...extra})});
  const reset=()=>{
    payload=null; box.hidden=true; back.hidden=true; submit.disabled=false; submit.textContent='Analisar arquivo';
    select.disabled=false;file.disabled=false;status.textContent='';
  };
  back.onclick=reset;
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  const close=dialog.querySelector('.formation-close');
  close?.addEventListener('click',event=>{if(busy){event.preventDefault();event.stopImmediatePropagation();}},true);
  try {
    const {carriers}=await request('importOptions');
    if(!dialog.isConnected)return;
    if(!carriers.length)throw new Error('Seu perfil não tem transportadoras habilitadas para importar.');
    select.innerHTML='<option value="">Selecione</option>'+carriers.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join('');
    if(carriers.length===1)select.value=carriers[0];
    select.disabled=false;file.disabled=false;submit.disabled=false;
  }catch(error){status.textContent=error.message;return;}

  file.onchange=()=>{
    const guess=sacReportCarrier(file.files[0]);
    if(guess&&Array.from(select.options).some(option=>option.value===guess))select.value=guess;
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy)return;
    busy=true;submit.disabled=true;back.disabled=true;
    try{
      if(!payload){
        const selected=file.files[0], carrier=select.value, guess=sacReportCarrier(selected);
        if(guess&&guess!==carrier){
          throw new Error('O nome ou o formato do arquivo indica outra transportadora. Confira a seleção.');
        }
        status.textContent='Conferindo as notas com o acompanhamento…';
        const report=await sacImportFile(selected,carrier);
        const result=await request('importPreview',{carrier,...report});
        payload={carrier,...report,previewToken:result.previewToken};
        select.disabled=true;file.disabled=true;box.hidden=false;back.hidden=false;
        box.innerHTML=`<h3>Prévia · ${esc(result.carrier)}</h3><p>${esc(selected.name)}</p>`+sacImportSummary(result.summary);
        if(result.examples.length)box.innerHTML+=`<details><summary>NFs para conferir</summary><ul>${result.examples.map(invoice=>`<li>${esc(invoice)}</li>`).join('')}</ul></details>`;
        const changes=result.summary.inserted+result.summary.updated;
        submit.textContent='Confirmar importação';
        submit.disabled=!changes;
        status.textContent=changes?'Revise as quantidades antes de confirmar.':'Não há alterações para gravar.';
        return;
      }
      status.textContent='Gravando as notas no acompanhamento…';
      const result=await request('importCommit',payload);
      payload=null;back.hidden=true;submit.hidden=true;
      box.innerHTML='<h3>Importação concluída</h3>'+sacImportSummary(result.summary,true);
      status.textContent='Atualizando a fila e os gráficos…';
      try{
        await logFetchSource('transport',true);
        if(state.module==='logistics'&&LOG.page==='transport')logShow();
        status.textContent='Acompanhamento salvo. Fila e gráficos atualizados.';
      }catch(error){
        status.textContent='Acompanhamento salvo. Use Atualizar para carregar os gráficos novamente.';
      }
    }catch(error){
      if(payload)reset();
      submit.disabled=false;
      status.textContent=error.message;
    }finally{
      busy=false;back.disabled=false;
    }
  };
}

function transportQueue(){
 const today=transportToday();
 const q=LOG.queue||={view:'all',day:'',query:'',page:0};
 const all=LOG.cache.transport?.rows||[], searching=!!q.query;
 const allPeriods=LOG.filters.year==='Todos'&&!logMonths().length;
 const scope=logRows(all),model=transportQueueModel(scope,today,q.day,q.view,q.query,all);
 q.rows=model.rows;
 const selected=sacSelection(model.rows);
 const titles={dueToday:'Vencem hoje',overdueNoFollow:'Atrasadas sem follow-up',overdueWithFollow:'Atrasadas acompanhadas',overdue:'Todos os atrasos',occurrences:'Ocorrências registradas',shipped:'Saídas pela coleta',noFollow:'Sem follow-up',open:'Todas em aberto'},size=window.matchMedia('(max-width:760px)').matches?4:8,start=Math.min(q.page*size,Math.max(0,Math.floor((model.rows.length-1)/size)*size)),shown=model.rows.slice(start,start+size);
 return `<section class="panel transport-workbench" id="transportWorkbench"><div class="transport-workbench-heading"><div><span class="history-eyebrow">${state.user?.transportOnly?'ROTINA DO SAC':'ACOMPANHAMENTO GERENCIAL · SAC'}</span><h2>Controle de entregas e ocorrências</h2><p>${allPeriods?'Acompanhamento de todas as emissões, inclusive de meses anteriores.':'Acompanhamento das notas emitidas no período selecionado.'} Transportadora, cidade e demais filtros continuam valendo.</p></div><div class="sac-import-actions"><span class="transport-asof">Posição em ${transportDate(today)}</span>${state.user?.perfil==='SAC'&&state.user?.editTransport?'<button type="button" class="btn primary" id="sacImportOpen">Importar relatório</button>':''}</div></div>
 <div class="transport-queue-kpis">${[['dueToday','Vencem hoje','Notas em aberto com prazo para hoje'],['overdueNoFollow','Atrasadas sem follow-up','Prioridade para cobrança'],['overdueWithFollow','Atrasadas acompanhadas','Com follow-up registrado']].map(([v,title,note])=>`<button type="button" class="transport-queue-kpi ${!searching&&q.view===v?'active':''} ${v==='overdueNoFollow'?'queue-danger':''}" data-queue-view="${v}" aria-pressed="${!searching&&q.view===v}"><span>${esc(title)}</span><strong>${logN(model.counts[v])}</strong><small>${esc(note)}</small></button>`).join('')}</div>
 <div class="transport-queue-toolbar"><div class="transport-view-tabs" role="group" aria-label="Filtrar acompanhamento">${Object.entries(titles).map(([v,t])=>`<button type="button" data-queue-view="${v}" aria-pressed="${!searching&&q.view===v}" class="${!searching&&q.view===v?'active':''}">${t}</button>`).join('')}</div><div class="transport-queue-controls"><label>Data da coleta<input type="date" id="transportQueueDay" value="${esc(q.day)}"></label><button class="btn" id="transportQueueYesterday">Ontem</button><button class="btn" id="transportQueueToday">Hoje</button>${q.day?'<button class="btn" id="transportQueueClearDay">Limpar data</button>':''}<label class="transport-queue-search">Buscar nota, cliente ou follow-up (Enter)<input type="search" id="transportQueueSearch" enterkeyhint="search" value="${esc(q.queryDraft??q.query)}" placeholder="NF, cliente, transportadora…"></label>${searching?'<button class="btn" id="transportQueueClearSearch">Limpar busca</button>':''}</div></div>
 <div class="transport-queue-caption"><strong>${searching?'Resultado da busca':q.view==='all'?'Todas as notas':esc(titles[q.view])} · ${logN(model.rows.length)} ${model.rows.length===1?'nota':'notas'}${q.query?(model.rows.length===1?' encontrada':' encontradas'):''}</strong><small>${searching?'Busca em todo o histórico disponível para seu perfil, inclusive notas entregues.':state.user?.editTransport?'Abra a nota para preencher o acompanhamento e salvar na planilha.':'Abra a nota para consultar o acompanhamento registrado pelo SAC.'}</small></div>
 ${sacBatchBar(model.rows,selected)}
 <div class="transport-note-list">${shown.map(r=>`<article class="transport-note-row ${r.queueDelay?'is-overdue':''}"><div class="transport-note-identity">${state.user?.editTransport?`<label class="sac-note-select"><input type="checkbox" data-sac-select="${esc(r.id)}" aria-label="Selecionar NF ${esc(r.invoice||'não informada')}" ${selected.has(r.id)?'checked':''}>Selecionar nota</label>`:''}<span class="transport-note-number">NF ${esc(r.invoice||'Não informada')}</span><h3>${esc(r.client||'Cliente não informado')}</h3><p>${esc(r.carrier||'Transportadora não informada')} · ${esc(r.city||r.cityLabel||'Cidade não informada')}${r.uf?' / '+esc(r.uf):''}</p><div class="transport-note-badges">${r.delivered||r.deliveredDate?'<span>Entregue</span>':r.queueDelay?`<span class="badge-overdue">${r.queueDelay} ${r.queueDelay===1?'dia':'dias'} após o prazo</span>`:r.dueToday?'<span class="badge-due">Vence hoje</span>':'<span>Em aberto</span>'}${r.occurrence?'<span class="badge-occurrence">Ocorrência</span>':''}${r.needsFollow?'<span class="badge-no-follow">Sem follow-up</span>':''}</div></div><dl class="transport-note-dates"><div><dt>Coleta / saída</dt><dd>${transportDate(r.collected)}</dd></div><div><dt>Prazo de entrega</dt><dd>${transportDate(r.forecast)}</dd></div></dl><div class="transport-note-follow"><small>ÚLTIMO FOLLOW-UP REGISTRADO</small><p>${esc(r.hasFollow?r.follow:'Nenhum follow-up registrado.')}</p>${r.problem||r.category?`<small>Ocorrência: ${esc(r.problem||r.category)}</small>`:''}${r.responsible?`<small>Responsável: ${esc(r.responsible)}</small>`:''}</div><button type="button" class="btn transport-note-open" data-transport-note="${esc(r.id)}">${state.user?.editTransport?'Acompanhar / editar':'Ver acompanhamento'} ${moduleIcon('M9 5l7 7-7 7')}</button></article>`).join('')||`<div class="transport-queue-empty"><strong>Nenhuma nota nesta seleção.</strong><p>${searching?'Confira o número da NF ou tente outro termo.':scope.length?'Confira os outros grupos ou selecione outra data de coleta.':'Não há notas para os filtros e o recorte de acesso atuais.'}</p></div>`}</div>
 <div class="log-pagination"><button class="btn" id="transportQueuePrev" ${start===0?'disabled':''}>Anterior</button><span>${model.rows.length?start+1:0}–${Math.min(start+size,model.rows.length)} de ${model.rows.length}</span><button class="btn" id="transportQueueNext" ${start+size>=model.rows.length?'disabled':''}>Próxima</button></div><p class="transport-queue-note">Contagem por registro do acompanhamento; uma remessa pode reunir várias NFs. Dias após o prazo são contados em dias corridos. Saídas usam a data de coleta informada pela transportadora; não são estimadas pela emissão da NF. ${model.counts.noForecast?logN(model.counts.noForecast)+' notas em aberto sem prazo informado não são classificadas como atrasadas.':''} Ocorrências incluem notas entregues; confira o follow-up para acompanhar o andamento.</p></section>`;
}
function transportBindQueue(){if(!$('#transportWorkbench'))return;
 const importer=$('#sacImportOpen');if(importer)importer.onclick=sacImportOpen;
 if(state.user?.editTransport){
 const all=$('#sacSelectAll'),ids=[...new Set(LOG.queue.rows.map(r=>r.id))];all.indeterminate=LOG.queue.selected.length>0&&LOG.queue.selected.length<ids.length;
 all.onchange=()=>{LOG.queue.selected=all.checked?ids:[];transportRefreshQueue();};
 $('#sacClearSelection').onclick=()=>{LOG.queue.selected=[];transportRefreshQueue();};$('#sacBatchOpen').onclick=sacBatchEdit;
 $$('[data-sac-select]').forEach(b=>b.onchange=()=>{const selected=new Set(LOG.queue.selected);if(b.checked&&selected.size>=500){b.checked=false;$('#sacSelectionCount').textContent='Limite de 500 notas por lote.';return;}if(b.checked)selected.add(b.dataset.sacSelect);else selected.delete(b.dataset.sacSelect);LOG.queue.selected=[...selected];transportRefreshQueue();});
 }

 const queue=LOG.queue;
 const showQueue=(view=queue.view)=>{
   queue.query=queue.queryDraft='';
   queue.view=view;
   queue.page=0;
   transportRefreshQueue();
 };
 const selectDay=day=>{queue.day=day;showQueue(day?'shipped':'all');};
 $$('[data-queue-view]').forEach(button=>button.onclick=()=>{
   const view=button.dataset.queueView;
   const next=!queue.query&&queue.view===view?'all':view;
   if(next!=='shipped')queue.day='';
   showQueue(next);
 });
 $('#transportQueueDay').onchange=event=>{
   const day=event.target.value;
   if(!day||/^\d{4}-\d{2}-\d{2}$/.test(day))selectDay(day);
 };
 const clearDay=$('#transportQueueClearDay');
 if(clearDay)clearDay.onclick=()=>selectDay('');
 for(const [id,days] of [['transportQueueYesterday',-1],['transportQueueToday',0]]){
   $('#'+id).onclick=()=>selectDay(transportDayShift(transportToday(),days));
 }
 const clearSearch=$('#transportQueueClearSearch');
 if(clearSearch)clearSearch.onclick=()=>{showQueue();$('#transportQueueSearch')?.focus({preventScroll:true});};
 bindSacSearch($('#transportQueueSearch'),value=>{queue.queryDraft=value;},value=>{
   queue.query=value.trim();
   queue.page=0;
   transportRefreshQueue();
 });
 $('#transportQueuePrev').onclick=()=>{LOG.queue.page=Math.max(0,LOG.queue.page-1);transportRefreshQueue();};$('#transportQueueNext').onclick=()=>{LOG.queue.page++;transportRefreshQueue();};
 $$('[data-transport-note]').forEach(b=>b.onclick=()=>transportNote(b.dataset.transportNote));
}
function transportRefreshQueue(){const old=$('#transportWorkbench');if(!old)return;old.outerHTML=transportQueue();transportBindQueue();}
function transportNoteContext(row){if(!row)return '';const days=transportQueueModel([row],transportToday(),'','open').rows[0]?.queueDelay||0;return `<div class="transport-dialog-context"><dl><div><dt>Coleta / saída</dt><dd>${transportDate(row.collected)}</dd></div><div><dt>Prazo de entrega</dt><dd>${transportDate(row.forecast)}</dd></div><div><dt>Entrega</dt><dd>${transportDate(row.deliveredDate)}</dd></div><div><dt>Situação</dt><dd>${esc(row.status||'Não informada')}${days?' · '+days+' dias após o prazo':''}</dd></div></dl><p>${esc(row.city||row.cityLabel||'Cidade não informada')}${row.uf?' / '+esc(row.uf):''}</p></div>`;}
function transportNote(key){const row=(LOG.cache.transport?.rows||[]).find(r=>r.id===key);if(!row)return;if(state.user?.editTransport){sacEdit(key);return;}
 const dialog=document.createElement('dialog');dialog.className='sac-dialog transport-read-dialog';dialog.setAttribute('aria-label','Acompanhamento da nota');dialog.innerHTML=`<header><div><small>ACOMPANHAMENTO · TRANSPORTADORAS</small><h2>NF ${esc(row.invoice||'Não informada')}</h2><p>${esc(row.client)} · ${esc(row.carrier)}</p></div><button class="btn" id="transportNoteClose" aria-label="Fechar acompanhamento">×</button></header>${transportNoteContext(row)}<div class="transport-read-fields">${[['Follow-up',row.follow],['Ocorrência',row.manualOccurrence||row.problem],['Categoria',row.category],['Responsável pela ocorrência',row.responsible],['Observações',row.notes],['Conferente',row.checker],['Separador',row.picker],['Tipo de carga',row.cargoType]].map(([l,v])=>`<section><small>${l}</small><p>${esc(v||'Não informado')}</p></section>`).join('')}</div><p class="sac-help">Consulta gerencial. O preenchimento é exclusivo do SAC autorizado.</p>`;document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();$('#transportNoteClose',dialog).onclick=()=>dialog.close();
}


function sacSelection(rows){
 const available=new Set(rows.map(r=>r.id)),old=LOG.queue.selected||[];
 LOG.queue.selected=state.user?.editTransport?[...new Set(old)].filter(k=>available.has(k)):[];
 return new Set(LOG.queue.selected);
}
function sacBatchBar(rows,selected){if(!state.user?.editTransport)return '';const all=rows.length>0&&selected.size===new Set(rows.map(r=>r.id)).size;return `<div class="sac-batch-toolbar"><label class="sac-select-all"><input type="checkbox" id="sacSelectAll" ${all?'checked':''} ${!rows.length||rows.length>500?'disabled':''}>Marcar todas do filtro <span>(${logN(rows.length)})</span></label><strong id="sacSelectionCount" role="status">${logN(selected.size)} selecionadas</strong><div><button type="button" class="btn" id="sacClearSelection" ${!selected.size?'disabled':''}>Limpar seleção</button><button type="button" class="btn primary" id="sacBatchOpen" ${!selected.size?'disabled':''}>Preencher selecionadas</button></div>${rows.length>500?'<small>Para marcar todas, refine o filtro para até 500 notas. A seleção individual continua disponível.</small>':''}</div>`;}
async function sacBatchEdit(){
 if(!state.user?.editTransport)return;const keys=[...(LOG.queue.selected||[])];if(!keys.length)return;
 const dialog=document.createElement('dialog');dialog.className='sac-dialog sac-batch-dialog';dialog.setAttribute('aria-label','Preenchimento em massa do SAC');dialog.innerHTML='<div class="panel"><h2>Preparando notas selecionadas…</h2><p>Conferindo permissões e valores atuais na planilha.</p></div>';document.body.append(dialog);dialog.showModal();dialog.addEventListener('close',()=>dialog.remove());
 try{
 const data=await api('/api/logistics',{body:JSON.stringify({kind:'transport',action:'batchRead',keys})});
 dialog.innerHTML=`<form id="sacBatchForm"><header><div><small>ACOMPANHAMENTO · SAC</small><h2>Preencher ${logN(data.items.length)} notas</h2><p>Marque somente os campos que deseja alterar.</p></div><button type="button" class="btn" id="sacBatchClose" aria-label="Fechar preenchimento em massa">×</button></header><section id="sacBatchInputs"><div class="sac-fields">${data.fields.map(f=>`<section class="sac-batch-field"><label class="sac-field-toggle"><input type="checkbox" data-batch-apply="${esc(f.name)}" ${f.readOnly||f.options?.length===0?'disabled':''}>${esc(f.label)}</label><div class="sac-batch-control" data-batch-control="${esc(f.name)}">${f.name==='follow'?'<label>Como aplicar<select name="followMode" disabled><option value="append">Acrescentar ao follow-up existente</option><option value="replace">Substituir o follow-up existente</option></select></label>':''}${f.type==='date'?`<input type="date" name="${esc(f.name)}" aria-label="${esc(f.label)} em massa" max="${transportToday()}" disabled>`:f.options?`<select name="${esc(f.name)}" aria-label="${esc(f.label)} em massa" disabled><option value="">Escolha uma opção</option>${f.options.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('')}</select>`:`<textarea name="${esc(f.name)}" aria-label="${esc(f.label)} em massa" rows="${f.name==='follow'||f.name==='notes'?3:2}" maxlength="2000" disabled placeholder="Valor para as notas selecionadas"></textarea>`}<small>${f.readOnly?'Campo protegido por fórmula em uma das notas.':f.options?.length===0&&f.name!=='category'?'Não há opção comum a todas as notas.':`${logN(f.filled)} notas já possuem este campo preenchido.`}</small></div>${sacCategoryButton(f)}</section>`).join('')}</div><p class="sac-help">Campos desmarcados serão preservados. Campos vazios não apagam dados. O follow-up pode ser acrescentado ou substituído.</p></section><section id="sacBatchReview" hidden></section><p id="sacBatchStatus" role="status" aria-live="polite"></p><footer><button type="button" class="btn" id="sacBatchBack" hidden>Voltar e editar</button><button type="button" class="btn" id="sacBatchCancel">Cancelar</button><button type="submit" class="btn primary" id="sacBatchSubmit">Revisar alterações</button></footer></form>`;
 const form=$('#sacBatchForm',dialog),status=$('#sacBatchStatus',dialog),submit=$('#sacBatchSubmit',dialog),back=$('#sacBatchBack',dialog),review=$('#sacBatchReview',dialog),inputs=$('#sacBatchInputs',dialog);let changes=null,saving=false;
 $('#sacBatchClose',dialog).onclick=$('#sacBatchCancel',dialog).onclick=()=>{if(!saving)dialog.close();};dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
 $$('[data-batch-apply]',dialog).forEach(toggle=>toggle.onchange=()=>{const box=$$('[data-batch-control]',dialog).find(x=>x.dataset.batchControl===toggle.dataset.batchApply);box.querySelectorAll('textarea,select,input[type=date]').forEach(el=>{el.disabled=!toggle.checked;el.required=toggle.checked;});});
 sacBindCategory(form);
 back.onclick=()=>{changes=null;inputs.hidden=false;review.hidden=true;back.hidden=true;submit.textContent='Revisar alterações';status.textContent='';};
 form.onsubmit=async e=>{e.preventDefault();if(saving)return;if(!changes){
 changes={};for(const f of data.fields){const toggle=$$('[data-batch-apply]',dialog).find(t=>t.dataset.batchApply===f.name);if(!toggle?.checked)continue;const value=form.elements.namedItem(f.name).value.trim();if(!value){changes=null;status.textContent='Preencha os campos marcados.';return;}changes[f.name]={value,mode:f.name==='follow'?form.elements.namedItem('followMode').value:'replace'};}
 if(!Object.keys(changes).length){changes=null;status.textContent='Marque ao menos um campo para alterar.';return;}
 review.innerHTML=`<h3>Revise antes de salvar</h3><p>As alterações abaixo serão aplicadas a <strong>${logN(data.items.length)} notas</strong>. Os demais campos serão preservados.</p><dl class="sac-batch-summary">${Object.entries(changes).map(([name,c])=>`<div><dt>${esc(data.fields.find(f=>f.name===name).label)} <small>${c.mode==='append'?'Acrescentar':'Substituir'}</small></dt><dd>${esc(name==='deliveredDate'?transportDate(c.value):c.value)}</dd></div>`).join('')}</dl><details><summary>Conferir as ${logN(data.items.length)} notas selecionadas</summary><ul class="sac-batch-invoices">${data.items.map(x=>`<li><strong>NF ${esc(x.invoice||'Não informada')}</strong> · ${esc(x.client)}</li>`).join('')}</ul></details>`;
 inputs.hidden=true;review.hidden=false;back.hidden=false;submit.textContent='Confirmar e salvar em '+logN(data.items.length)+' notas';status.textContent='';return;}
 saving=true;submit.disabled=true;back.disabled=true;$('#sacBatchCancel',dialog).disabled=$('#sacBatchClose',dialog).disabled=true;status.textContent='Salvando e conferindo as notas na planilha…';
 try{const result=await api('/api/logistics',{body:JSON.stringify({kind:'transport',action:'batchSave',keys,versions:Object.fromEntries(data.items.map(x=>[x.key,x.version])),changes})});
 LOG.queue.selected=[];sacApplySaved(result);
 if(!result.patches?.length)transportRefreshQueue();
 dialog.innerHTML=`<div class="panel sac-batch-result"><h2>${result.partial?'Algumas notas precisam de conferência':'Preenchimento concluído'}</h2><p role="status">${logN(result.updated)} notas atualizadas${result.unchanged?' · '+logN(result.unchanged)+' sem alterações':''}${result.partial?' · '+logN(result.failed.length)+' não confirmadas':''}.</p>${result.partial?`<p>Confira estas notas antes de repetir o preenchimento:</p><ul>${result.failed.map(x=>`<li>NF ${esc(x.invoice||'Não informada')}</li>`).join('')}</ul>`:''}${result.auditWarning?'<p>Os dados foram conferidos, mas o registro de auditoria não pôde ser confirmado.</p>':''}<button type="button" class="btn primary" id="sacBatchDone">Concluir</button></div>`;$('#sacBatchDone',dialog).onclick=()=>dialog.close();
 }catch(err){saving=false;submit.disabled=false;back.disabled=false;$('#sacBatchCancel',dialog).disabled=$('#sacBatchClose',dialog).disabled=false;status.textContent=err.message;if(!err.message.startsWith('Outra gravação está em andamento.')){status.textContent+=' Feche e reabra o formulário para conferir os valores atuais antes de tentar novamente.';submit.disabled=true;back.hidden=true;}}
 };
 $('#sacBatchClose',dialog).focus();
 }catch(err){dialog.innerHTML=`<div class="panel"><h2>Não foi possível preparar o lote</h2><p>${esc(err.message)}</p><button type="button" class="btn" id="sacBatchErrorClose">Fechar</button></div>`;$('#sacBatchErrorClose',dialog).onclick=()=>dialog.close();}
}


function logAwaitingFormation(r){return r.awaitingFormation===true;}
function logPlanningRows(rows,kind=LOG.kind){return kind==='transport'?rows.filter(r=>!r.delivered):rows.filter(logAwaitingFormation);}
function logInvoiceParts(value){
 const s=normalize(String(value||'')).replace(/\b(NF-E|NFE|NOTA FISCAL|NF)\b/g,'').trim();
 if(!s)return [];
 const parts=s.split(/\s*[,;\n+]\s*/).filter(Boolean),out=[];
 for(const p of parts){const m=p.match(/^(\d+)(?:\s*-\s*(\d+))?$/);if(!m||Number(m[1])<=0)return [];out.push({number:String(Number(m[1])),series:m[2]==null?'':String(Number(m[2]))});}
 return out;
}
function logDeliveryConsolidation(operations,transport){
 // Agrupa produtos da mesma NF. Série, ano, cliente e cidade impedem fusões indevidas.
 const nodes=[],unidentified={operations:0,transport:0};
 for(const [kind,rows] of [['operations',operations],['transport',transport]]){
  const grouped=new Map();
  for(const r of rows){const parts=logInvoiceParts(r.invoice),year=String(r.issued||r.date||'').slice(0,4),client=normalize(r.client),city=normalize(r.city||r.cityLabel),uf=normalize(r.uf);if(!parts.length||!year||!client){if(r.delivered)unidentified[kind]++;continue;}
   for(const p of parts){const id=[p.number,p.series,year,client,city,uf].join('|');let n=grouped.get(id);if(!n){n={kind,...p,year,client,city,uf,delivered:false,rows:0};grouped.set(id,n);}n.delivered=n.delivered||!!r.delivered;n.rows++;}
  }
  nodes.push(...grouped.values());
 }
 const ops=nodes.filter(n=>n.kind==='operations'),trs=nodes.filter(n=>n.kind==='transport'),used=new Set();let shared=0,conflicts=0,delivered=0;const uncertain=new Set();
 const index=rows=>{
   const buckets=new Map();
   for(const n of rows){const key=n.number+'|'+n.year;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(n);}
   return buckets;
 };
 const opsByInvoice=index(ops),trsByInvoice=index(trs);
 const bucket=(map,n)=>map.get(n.number+'|'+n.year)||[];
 const sameInvoice=(a,b)=>!a.series||!b.series||a.series===b.series;
 const sameParty=(a,b)=>a.client===b.client&&(!a.city||!b.city||a.city===b.city)&&(!a.uf||!b.uf||a.uf===b.uf);
 for(const indexed of [opsByInvoice,trsByInvoice]){
   for(const group of indexed.values()){
     if(group.length<2)continue;
     for(const n of group)if(group.some(o=>o!==n&&sameInvoice(n,o)))uncertain.add(n);
   }
 }
 for(const a of ops){
  const possible=bucket(trsByInvoice,a).filter(b=>sameInvoice(a,b)),candidates=possible.filter(b=>sameParty(a,b));
  if(uncertain.has(a)){possible.forEach(b=>uncertain.add(b));continue;}
  if(candidates.length===1&&!uncertain.has(candidates[0])&&bucket(opsByInvoice,candidates[0]).filter(o=>sameInvoice(o,candidates[0])&&sameParty(o,candidates[0])).length===1){
   const b=candidates[0];used.add(b);shared++;if(a.delivered!==b.delivered)conflicts++;if(a.delivered||b.delivered)delivered++;
  }else if(possible.length){uncertain.add(a);possible.forEach(b=>uncertain.add(b));}
  else if(a.delivered)delivered++;
 }
 for(const b of trs)if(!used.has(b)&&!uncertain.has(b)&&b.delivered)delivered++;
 return {delivered,shared,conflicts,ambiguous:uncertain.size,unidentified,operationNotes:ops.length,transportNotes:trs.length};
}
function logOverviewModel(operations,transport,scope='all'){
 const ops=scope==='transport'?[]:operations,trs=scope==='formation'?[]:transport,waiting=ops.filter(logAwaitingFormation),inRoute=ops.filter(r=>r.inRoute),done=ops.filter(r=>r.delivered),identity=logDeliveryConsolidation(ops,trs),cargo=new Set(ops.map(r=>r.cargoId).filter(Boolean)),loaded=ops.filter(r=>r.loaded||r.inRoute||r.delivered),occ=trs.filter(r=>r.occurrence),follow=trs.filter(r=>String(r.follow||'').trim());
 return {waitingKg:logSum(waiting,'weight'),inRouteKg:logSum(inRoute,'weight'),deliveredKg:logSum(done,'weight'),waitingRecords:waiting.length,inRouteRecords:inRoute.length,deliveredRecords:done.length,cargos:cargo.size||null,loadedRecords:loaded.length,overdue:trs.filter(r=>r.overdue&&!r.delivered).length,occurrences:occ.length,followUps:follow.length,withoutFollow:occ.filter(r=>!String(r.follow||'').trim()).length,transportDelivered:trs.filter(r=>r.delivered).length,identity,operations:ops,transport:trs};
}

const LOG_OVERVIEW_LABELS={operations:'Formação de Carga',formationOverview:'Formação de Carga',transport:'Transportadoras'};
function logOverviewArea(){
 return state.user?.formationOnly?'formation':state.user?.perfil==='SAC'?'sac':'';
}

function overviewSources(){
 const area=logOverviewArea();
 if(area==='formation')return canLog('formation')?['formationOverview']:[];
 if(area==='sac')return canLog('sac')?['transport']:[];
 return [['operations','formation'],['transport','sac']].filter(([,key])=>canLog(key)).map(([kind])=>kind);
}
async function logOverviewLoad(force=false,check=false) {
 if(LOG.overviewPending)return force&&!LOG.overviewForce?LOG.overviewPending.then(()=>logOverviewLoad(true,check)):LOG.overviewPending;
 const visible=()=>state.module==='logistics'&&LOG.page==='overview';
 LOG.overviewErrors={};
 if(force||check)logBindOverviewExtras(force);
 const task=Promise.all(overviewSources().map(async kind=>{
   try{
     const changed=await logFetchSource(kind,force,check);
     if(changed&&visible())logOverview();
   }catch(error){
     LOG.overviewErrors[kind]=error.message;
     if(visible())logOverview();
   }
 })).finally(()=>{delete LOG.overviewPending;delete LOG.overviewForce;});
 LOG.overviewPending=task;
 LOG.overviewForce=force;
 return task;
}
function logOverdueModel(rows,today=transportToday()) {
 const {rows:overdue}=transportQueueModel(rows,today,today);
 return overdue.sort((a,b)=>Number(b.needsFollow)-Number(a.needsFollow)||b.queueDelay-a.queueDelay);
}

function logOverviewOverdue(rows,page=0) {
 const missing=rows.filter(r=>r.needsFollow).length,size=12;
 const start=Math.min(page*size,Math.max(0,Math.floor((rows.length-1)/size)*size));
 const visible=rows.slice(start,start+size);
 return `<section id="overviewOverdue" class="panel overview-compact overview-overdue" tabindex="-1" aria-labelledby="overviewOverdueTitle">
   <header class="driver-agenda-heading"><div><h2 id="overviewOverdueTitle">Notas em atraso</h2>
   <p>${logN(rows.length)} em atraso · ${logN(missing)} sem follow-up · período selecionado</p></div></header>
   ${rows.length?`<ul class="overview-scroll" tabindex="0" aria-label="Notas em atraso">${visible.map(r=>`<li>
     <button type="button" class="overview-note" data-overview-note="${esc(r.id)}">
       <i class="cargo-state-dot red" aria-hidden="true"></i><span><strong>NF ${esc(r.invoice||'não informada')}</strong>
       <span class="overview-note-carrier"> · ${esc(r.carrier||'Transportadora não informada')}</span>
       <small>${r.queueDelay} ${r.queueDelay===1?'dia':'dias'} em atraso</small></span>
       <span class="overview-follow ${r.needsFollow?'needs-follow':''}">${esc(r.needsFollow?'Sem follow-up':r.follow)}</span>
     </button></li>`).join('')}</ul>
   ${rows.length>size?`<div class="log-pagination"><button type="button" class="btn" data-overdue-page="${start/size-1}" ${start===0?'disabled':''}>Anterior</button>
     <span>${start+1}–${Math.min(start+size,rows.length)} de ${rows.length}</span><button type="button" class="btn" data-overdue-page="${start/size+1}" ${start+size>=rows.length?'disabled':''}>Próxima</button></div>`:''}`:'<p>Nenhuma nota em atraso no recorte.</p>'}</section>`;
}

function logBindOverviewOverdue(rows) {
 const panel=$('#overviewOverdue');
 if(!panel)return;
 $$('[data-overview-note]',panel).forEach(b=>b.onclick=()=>transportNote(b.dataset.overviewNote));
 $$('[data-overdue-page]',panel).forEach(b=>b.onclick=()=>{
   panel.outerHTML=logOverviewOverdue(rows,Number(b.dataset.overduePage));
   logBindOverviewOverdue(rows);
   $('#overviewOverdue .overview-scroll')?.focus({preventScroll:true});
 });
}

const LOG_WAIT_BUCKETS = [
  ['0–2 dias', 2, '#edaa67'],
  ['3–7 dias', 7, '#dd843f'],
  ['8–14 dias', 14, '#bb5d28'],
  ['15 dias ou mais', Infinity, '#8a3818'],
  ['Espera não informada', null, '#8b7b71']
];

function logWaitingBuckets(rows) {
  const buckets = LOG_WAIT_BUCKETS.map(([label, limit, color]) => ({label, limit, color, rows: [], kg: 0}));
  for (const row of rows.filter(logAwaitingFormation)) {
    const index = Number.isFinite(row.wait) && row.wait >= 0
      ? buckets.findIndex(bucket => row.wait <= bucket.limit)
      : buckets.length - 1;
    const bucket = buckets[index];
    bucket.rows.push(row);
    if (Number.isFinite(row.weight) && row.weight > 0) bucket.kg += row.weight;
  }
  return buckets;
}

function logUpcomingNotes(rows, today) {
  const tomorrow = transportDayShift(today, 1);
  return rows.filter(row => !row.delivered && !row.deliveredDate &&
      (row.forecast === today || row.forecast === tomorrow))
    .sort((a,b) => a.forecast.localeCompare(b.forecast) ||
      String(a.carrier || '').localeCompare(String(b.carrier || ''), 'pt-BR') ||
      String(a.invoice || '').localeCompare(String(b.invoice || ''), 'pt-BR', {numeric:true}));
}

function logSlaModel(rows) {
  const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(Date.parse(value+'T12:00:00Z'));
  const delivered = rows.filter(row => date(row.deliveredDate));
  const carriers = new Map(), weeks = new Map();
  let eligible = 0, onTime = 0;
  for (const row of delivered) {
    const key = row.carrier || 'Não informada';
    if (!carriers.has(key)) carriers.set(key, {key, total:0, eligible:0, onTime:0});
    const carrier = carriers.get(key);
    carrier.total++;
    if (!date(row.forecast)) continue;

    const start = agendaWeek(row.deliveredDate);
    if (!weeks.has(start)) weeks.set(start, {start, eligible:0, onTime:0});
    const week = weeks.get(start);
    const metDeadline = Number(row.deliveredDate <= row.forecast);
    week.eligible++;
    week.onTime += metDeadline;
    carrier.eligible++;
    carrier.onTime += metDeadline;
    eligible++;
    onTime += metDeadline;
  }
  const percent = item => item.eligible ? item.onTime / item.eligible * 100 : null;
  const keys = [...weeks.keys()].sort(), latest = keys.at(-1);
  const trend = latest ? Array.from({length:12}, (_,i) => transportDayShift(latest, (i-11)*7))
    .filter(start => start >= keys[0])
    .map(start => weeks.get(start) || {start, eligible:0, onTime:0})
    .map(week => ({...week, percent:percent(week)})) : [];
  return {
    delivered:delivered.length, eligible, onTime, percent:percent({eligible,onTime}), trend,
    carriers:[...carriers.values()].map(carrier => ({...carrier, percent:percent(carrier)}))
      .sort((a,b) => b.eligible - a.eligible || b.total - a.total || a.key.localeCompare(b.key,'pt-BR'))
  };
}

function logTowerPercent(value) {
  return value === null ? '—' : logN(value, 1) + '%';
}

function logTowerHero(items,area='') {
  const title=area==='formation'?'Torre de controle da Formação':area==='sac'?'Torre de controle do SAC':'Torre de controle logística';
  const description=area==='formation'?'Priorize o peso em espera e acompanhe a situação das cargas.':area==='sac'?'Acompanhe vencimentos, follow-ups e desempenho das transportadoras.':'Priorize cargas e acompanhe os prazos de entrega no recorte selecionado.';
  return `<section class="log-tower-hero" aria-labelledby="logTowerTitle">
    <div class="log-tower-heading"><span class="log-tower-eyebrow">CENTRAL REBANHO · LOGÍSTICA</span>
      <h2 id="logTowerTitle">${title}</h2>
      <p>${description}</p>
    </div>
    <div class="log-tower-kpis">${items.map(([label,value,detail,target,tone='']) =>
      `<button type="button" class="log-tower-kpi ${tone}" data-log-jump="${target}">
        <span>${esc(label)}</span><strong>${esc(value)}</strong>
        <small>${esc(detail)}</small><i aria-hidden="true">↗</i></button>`).join('')}</div>
  </section>`;
}

function logTowerPanel(id, index, title, description, content) {
  return `<section id="${id}" class="panel log-tower-panel" tabindex="-1" aria-labelledby="${id}Title">
    <header class="log-tower-panel-head"><span aria-hidden="true">${index}</span>
      <div><h3 id="${id}Title">${title}</h3><p>${description}</p></div></header>
    ${content}</section>`;
}

function logTowerWaiting(buckets) {
  const total = buckets.reduce((sum, bucket) => sum + bucket.kg, 0);
  const max = Math.max(1, ...buckets.map(bucket => bucket.kg));
  const body = `<div class="log-wait-total"><strong>${logN(total/1000,2)} t</strong><span>peso informado · ${logN(buckets.reduce((n,b)=>n+b.rows.length,0))} registros</span></div>
    <div class="log-wait-bands">${buckets.map((bucket,index) =>
      `<button type="button" data-log-wait="${index}" ${bucket.rows.length?'':'disabled'} style="--band-color:${bucket.color}">
        <span>${bucket.label}</span><span class="log-wait-track"><i style="--fill:${100*bucket.kg/max}%"></i></span>
        <strong>${logN(bucket.kg/1000,2)} t</strong><small>${logN(bucket.rows.length)} reg.</small></button>`).join('')}</div>`;
  return logTowerPanel('logTowerWaiting','01','Peso por tempo de espera',
    'Apenas registros com status da entrega em branco. Selecione uma faixa para ver as regiões.',body);
}

function logTowerWaitingDetails(bucket) {
  const regions = logGroup(bucket.rows, 'region', 'weight');
  return formationDialog('Peso em espera · '+bucket.label,
    `<p>${logN(bucket.rows.length)} registros · ${logN(bucket.kg/1000,2)} t informadas</p>
    <ul class="log-tower-detail-list">${regions.map(region =>
      `<li><strong>${esc(region.name)}</strong><span>${logN(region.value/1000,2)} t</span></li>`).join('')}</ul>`);
}

function logTowerUpcoming(notes, today, page=0) {
  const size = 8, start = Math.min(Math.max(0,page)*size, Math.max(0,Math.ceil(notes.length/size)-1)*size);
  const todayCount = notes.filter(row => row.forecast === today).length;
  const body = `<p class="log-tower-queue-total"><strong>${logN(todayCount)} hoje</strong><span>${logN(notes.length-todayCount)} amanhã</span></p>
    ${notes.length?`<ul class="overview-scroll log-tower-note-list" tabindex="0" aria-label="Notas a vencer">${notes.slice(start,start+size).map(row =>
      `<li><button type="button" class="overview-note" data-log-upcoming-note="${esc(row.id)}">
        <span><strong>NF ${esc(row.invoice || 'não informada')}</strong><small>${esc(row.carrier || 'Transportadora não informada')}</small></span>
        <span class="log-tower-due ${row.forecast===today?'is-today':''}">${row.forecast===today?'Hoje':'Amanhã'} · ${row.forecast.slice(8)}/${row.forecast.slice(5,7)}</span>
      </button></li>`).join('')}</ul>
      ${notes.length>size?`<div class="log-pagination"><button type="button" class="btn" data-log-upcoming-page="${start/size-1}" ${start===0?'disabled':''}>Anterior</button><span>${start+1}–${Math.min(start+size,notes.length)} de ${notes.length}</span><button type="button" class="btn" data-log-upcoming-page="${start/size+1}" ${start+size>=notes.length?'disabled':''}>Próxima</button></div>`:''}`:
      '<p class="log-tower-empty">Nenhuma nota a vencer hoje ou amanhã no recorte.</p>'}`;
  return logTowerPanel('logTowerUpcoming','AÇÃO','Vencimentos próximos',
    'Notas ainda abertas. Prazo interno Rebanho ou, quando ausente, previsão da transportadora.',body);
}

function logTowerBindUpcoming(notes, today) {
  const panel = $('#logTowerUpcoming');
  if (!panel) return;
  $$('[data-log-upcoming-note]',panel).forEach(button => button.onclick = () => transportNote(button.dataset.logUpcomingNote));
  $$('[data-log-upcoming-page]',panel).forEach(button => button.onclick = () => {
    panel.outerHTML = logTowerUpcoming(notes,today,Number(button.dataset.logUpcomingPage));
    logTowerBindUpcoming(notes,today);
    $('#logTowerUpcoming .overview-scroll')?.focus({preventScroll:true});
  });
}

function logTowerSla(sla) {
  const weekLabel = date => date.slice(8)+'/'+date.slice(5,7);
  const body = sla.trend.length ? `<div class="log-sla-total"><strong>${logTowerPercent(sla.percent)}</strong>
    <span>${logN(sla.onTime)} no prazo de ${logN(sla.eligible)} avaliadas · ${logN(sla.delivered)} entregues</span></div>
    <div class="log-sla-chart"><canvas id="logTowerTrendChart"></canvas></div>
    <details class="log-sla-data"><summary>Ver números por semana</summary>
      <ul class="log-tower-detail-list">${sla.trend.map(week => `<li><strong>${weekLabel(week.start)}–${weekLabel(transportDayShift(week.start,6))}</strong>
        <span>${logTowerPercent(week.percent)} · ${logN(week.onTime)} de ${logN(week.eligible)}</span></li>`).join('')}</ul>
    </details>` : '<p class="log-tower-empty">Nenhuma entrega com data e prazo informados no recorte.</p>';
  return logTowerPanel('logTowerSla','02','Entregas no prazo por semana',
    'Por data de entrega, entre as notas do recorte. Até 12 semanas, de domingo a sábado.',body);
}

function logTowerDrawSla(trend) {
  const canvas = $('#logTowerTrendChart');
  if (!canvas || typeof Chart === 'undefined') return;
  const weekLabels = trend.map(week => week.start.slice(8)+'/'+week.start.slice(5,7));
  chart(canvas, 'line', {
    labels:weekLabels,
    datasets:[{label:'Entregas no prazo',data:trend.map(week=>week.percent),
      borderColor:'#a34519',backgroundColor:'#e7894430',pointBackgroundColor:'#a34519',
      pointBorderColor:'#fff8f0',pointBorderWidth:2,solidColor:true,fill:true,tension:.26}]
  },{
    interaction:{mode:'nearest',intersect:false},
    plugins:{legend:{display:false},tooltip:{callbacks:{label:({dataIndex})=>{
      const week=trend[dataIndex];
      return logTowerPercent(week.percent)+' · '+logN(week.onTime)+' de '+logN(week.eligible)+' entregas';
    }}}},
    scales:{x:{grid:{display:false},ticks:{color:'#775442',maxTicksLimit:7}},
      y:{min:0,max:100,grid:{color:'#edcfb8'},ticks:{color:'#775442',stepSize:25,callback:value=>value+'%'}}}
  });
}

function logTowerCarriers(carriers) {
  const visible = carriers.slice(0,8);
  const body = visible.length ? `<div class="log-carrier-sla">${visible.map((carrier,index) =>
    `<button type="button" data-log-sla-carrier="${index}">
      <span><strong>${esc(carrier.key)}</strong><small>${logN(carrier.eligible)} avaliadas · ${logN(carrier.total)} entregues</small></span>
      <span class="log-wait-track"><i style="--fill:${carrier.percent ?? 0}%"></i></span>
      <b>${logTowerPercent(carrier.percent)}</b></button>`).join('')}</div>` :
    '<p class="log-tower-empty">Nenhuma entrega registrada no recorte.</p>';
  return logTowerPanel('logTowerCarriers','SLA','Pontualidade por transportadora',
    'Até 8 transportadoras por volume avaliado. A pontualidade usa a data de entrega e o prazo informado.',body);
}

function logTowerCarrierDetails(carrier) {
  return formationDialog('Pontualidade · '+carrier.key,
    `<p><strong>${logTowerPercent(carrier.percent)}</strong> das entregas avaliadas ficaram no prazo.</p>
    <ul class="log-tower-detail-list"><li><strong>Entregas no prazo</strong><span>${logN(carrier.onTime)}</span></li>
    <li><strong>Entregas após o prazo</strong><span>${logN(carrier.eligible-carrier.onTime)}</span></li>
    <li><strong>Entregas sem prazo informado</strong><span>${logN(carrier.total-carrier.eligible)}</span></li></ul>`);
}

function logTowerStages(rows) {
  const stages = [
    {label:'Aguardando formação', color:'#e8a05d', count:rows.filter(logAwaitingFormation).length},
    {label:'Em rota', color:'#bf5b27', count:rows.filter(row=>row.inRoute).length},
    {label:'Entregue', color:'#7a391f', count:rows.filter(row=>row.delivered).length},
    {label:'Outras situações', color:'#8b7b71', count:rows.filter(row=>!logAwaitingFormation(row)&&!row.inRoute&&!row.delivered).length}
  ];
  const segmentLabel = stages.map(stage => stage.label+': '+logN(stage.count)).join(' · ');
  const content = rows.length ? `<div class="log-stage-track" role="img" aria-label="${esc(segmentLabel)}">${stages.map(stage =>
    `<span style="--stage-color:${stage.color};--stage-size:${stage.count}"></span>`).join('')}</div>
    <ul class="log-stage-legend">${stages.map(stage => `<li><i style="--stage-color:${stage.color}"></i>
      <span>${stage.label}</span><strong>${logN(stage.count)}</strong></li>`).join('')}</ul>`:
    '<p class="log-tower-empty">Nenhum registro de formação no recorte.</p>';
  return logTowerPanel('logTowerStages','FLUXO','Situação da Formação de Carga',
    'Quantidade de registros da planilha por etapa.',content);
}

function logOverview({keepFilters=false}={}){if(state.module!=='logistics')return;
 ++LOG.epoch;
 destroyCharts();
 if(state.map){try{state.map.remove()}catch{}state.map=null;}
 $('#content').className='visual-page logistics-content logistics-overview';
 $('.filterbar:not(#logFilters)')?.classList.add('hidden');
 $('#dataStatus').classList.add('hidden');
 const area=logOverviewArea();
 const [title,subtitle]=area==='formation'?['Visão Geral da Formação de Carga','Peso em espera, situação das cargas e agenda de motoristas']:
   area==='sac'?['Visão Geral do SAC','Vencimentos, atrasos, follow-ups e pontualidade das transportadoras']:
   ['Visão Geral da Logística','Planejamento de cargas e acompanhamento das entregas'];
 $('#pageTitle').textContent=title;
 $('#pageSubtitle').textContent=subtitle;
 $('#activeMenuLabel').textContent=area?title:'Logística · Visão Geral';
 logNav();
 const enabled=overviewSources(),missing=enabled.filter(kind=>!LOG.cache[kind]);
 const errors=Object.keys(LOG.overviewErrors||{});
 const progress=missing.length||errors.length?`<div class="status-card">${errors.length?'':'<div class="spinner"></div>'}<p role="status">${errors.length?
   esc(errors.map(kind=>LOG_OVERVIEW_LABELS[kind]+': '+LOG.overviewErrors[kind]).join(' · ')):
   'Carregando '+missing.map(kind=>LOG_OVERVIEW_LABELS[kind]).join(' e ')+'…'}${missing.length===1&&enabled.length===2?' Os indicadores abaixo são da fonte já disponível.':''}</p>${errors.length?'<button class="btn" id="logOverviewRetry">Tentar novamente</button>':''}</div>`:'';
 const bindRetry=()=>{const button=$('#logOverviewRetry');if(button)button.onclick=()=>logOverviewLoad(true);};
 if(!enabled.length||missing.length===enabled.length){
   $('#logFilters')?.classList.add('hidden');
   $('#content').innerHTML=progress+logOverviewExtras();
   bindRetry();logBindOverviewExtras();
   if(enabled.length&&!errors.length)logOverviewLoad();
   return;
 }
 const formationSource=area==='formation'?'formationOverview':'operations';
 const formation=enabled.includes(formationSource)&&!missing.includes(formationSource);
 const transport=enabled.includes('transport')&&!missing.includes('transport');
 const allOps=formation?LOG.cache[formationSource].rows:[],allTrs=transport?LOG.cache.transport.rows:[];
 const m=logOverviewModel(logRows(allOps),logRows(allTrs)),identity=m.identity;
 const today=transportToday();
 const overdue=transport?logOverdueModel(m.transport,today):[];
 const upcoming=transport?logUpcomingNotes(m.transport,today):[];
 const sla=transport?logSlaModel(m.transport):null;
 const withoutFollow=overdue.filter(row=>row.needsFollow).length;
 LOG.kind=formation?'operations':'transport';
 if(!keepFilters)logFilters([...allOps,...allTrs]);
 $('#periodChip').textContent=logPeriodLabel();
 const stamp=kind=>new Date(LOG.cache[kind].meta.updatedAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
 $('#lastBaseUpdate').textContent=enabled.filter(kind=>!missing.includes(kind)).map(kind=>LOG_OVERVIEW_LABELS[kind]+': '+stamp(kind)).join(' · ');
 const weight=v=>logN(v/1000,3)+' t',waiting=m.operations.filter(logAwaitingFormation);
 const loadedNote=m.cargos===null?'Sem identificador de carga na base · '+logN(m.loadedRecords)+' registros carregados/em rota/entregues':'Cargas com identificação na base';
 const metrics=(title,tone,items)=>`<section class="overview-metrics ${tone}"><h2>${title}</h2>${logKpis(items)}</section>`;
 const buckets=formation?logWaitingBuckets(waiting):[];
 const headline=[];
 if(formation)headline.push(['Peso aguardando formação',weight(buckets.reduce((sum,bucket)=>sum+bucket.kg,0)),logN(waiting.length)+' registros · ver faixas de espera','logTowerWaiting']);
 if(transport)headline.push(
   ['Vencem hoje ou amanhã',logN(upcoming.length),'Notas em aberto no recorte','logTowerUpcoming'],
   ['Atrasadas sem follow-up',logN(withoutFollow),logN(overdue.length)+' notas vencidas','overviewOverdue',withoutFollow?'is-alert':''],
   ['Entregas no prazo',logTowerPercent(sla.percent),logN(sla.eligible)+' avaliadas · ver tendência','logTowerSla']
 );
 const links=`<section class="panel log-overview-links"><h3>Aprofundar e agir</h3>${
   area!=='sac'&&logPageAllowed('formation')?`<button class="btn" id="logOverviewFormation">${area?'Abrir montagem de cargas':'Montagem de Cargas e mapa de prioridades'} ↗</button>`:''
 }${area!=='formation'&&logPageAllowed('transport')?`<button class="btn" id="logOverviewTransport">${area?'Abrir fila do SAC':'Transportadoras e acompanhamento SAC'} ↗</button>`:''}</section>`;
 let h=progress+logTowerHero(headline,area)+(area?links:'');
 h+=`<div class="overview-grid log-tower-grid">${formation?logTowerWaiting(buckets):''}${transport?logTowerSla(sla):''}</div>`;
 if(transport)h+=`<div class="overview-grid log-tower-grid">${logTowerUpcoming(upcoming,today)}${logOverviewOverdue(overdue)}</div>`;
 h+=logOverviewExtras();
 if(formation||transport)h+=`<div class="overview-grid log-tower-grid">${formation?logTowerStages(m.operations):''}${transport?logTowerCarriers(sla.carriers):''}</div>`;
 h+=`<div class="overview-grid">${formation?metrics('Formação de Carga','overview-formation',[
   ['Peso aguardando formação',weight(m.waitingKg),'Somente status da entrega em branco'],
   ['Peso em rota',weight(m.inRouteKg),'Status ROTA / EM ROTA'],
   ['Cargas formadas',m.cargos===null?'—':logN(m.cargos),loadedNote],
   ['Entregues na formação',logN(m.deliveredRecords),'Registros da planilha · '+weight(m.deliveredKg)]
 ]):''}${transport?metrics('Transportadoras','overview-transport',[
   ['Notas em atraso',logN(overdue.length),'Em aberto com prazo vencido'],
   ['Ocorrências',logN(m.occurrences),'Ocorrências registradas'],
   ['Com follow-up',logN(m.followUps),'Registros com acompanhamento preenchido'],
   ['Atrasadas sem follow-up',logN(overdue.filter(r=>r.needsFollow).length),'Aguardando acompanhamento']
 ]):''}</div>`;
 if(!area&&(formation||transport))h+=`<details class="panel log-identity-note"><summary>${logN(identity.delivered)} entregas concluídas com NF identificada · ver critérios</summary><p>${logN(identity.shared)} notas relacionadas entre as bases · ${logN(identity.conflicts)} divergências de situação · ${logN(identity.ambiguous)} identificações ambíguas separadas do total.</p><p>Formação: ${logN(identity.unidentified.operations)} registros entregues sem identificação suficiente; Transportadoras: ${logN(identity.unidentified.transport)}. Uma mesma NF em vários produtos conta uma vez. Notas coincidentes só são relacionadas quando ano, cliente, cidade e série permitem uma correspondência única.</p><p>Os pesos vêm da Formação de Carga. O período usa a data de implantação na formação e a de emissão da NF nas transportadoras.</p></details>`;
 if(formation)h+=`<div class="overview-grid overview-charts">${logPanel('logRegion','Peso aguardando formação por região','Toneladas · status da entrega em branco.')}${logPanel('logWait','Maior espera média por região','Registros aguardando formação com espera informada.')}</div>`;
 if(!area)h+=links;
 $('#content').innerHTML=h;
 bindRetry();
 logBindOverviewExtras();
 logBindOverviewOverdue(overdue);
 if(transport){
   logTowerBindUpcoming(upcoming,today);
   logTowerDrawSla(sla.trend);
   $$('[data-log-sla-carrier]').forEach(button=>button.onclick=()=>logTowerCarrierDetails(sla.carriers[Number(button.dataset.logSlaCarrier)]));
 }
 $$('[data-log-wait]').forEach(button=>button.onclick=()=>logTowerWaitingDetails(buckets[Number(button.dataset.logWait)]));
 $$('[data-log-jump]').forEach(button=>button.onclick=()=>{
   const panel=document.getElementById(button.dataset.logJump);
   if(!panel)return;
   panel.focus({preventScroll:true});
   panel.scrollIntoView({block:'start',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
 });
 if(formation){
   logChart('logRegion',logGroup(waiting,'region','weight'),'region',{format:v=>logN(v/1000,2)+' t'});
   logChart('logWait',logGroup(waiting,'region','wait','avg'),'region',{format:v=>logN(v,1)+' dias'});
 }
 for(const [id,page]of [['logOverviewFormation','formation'],['logOverviewTransport','transport']])$('#'+id)?.addEventListener('click',()=>{LOG.page=page;logShow();});
}
function logNav(){
 let n=$('#logNav');if(!n){n=document.createElement('nav');n.id='logNav';n.className='nav';n.setAttribute('aria-label','Seções de logística');$('#appMenu .menu-footer').before(n);}
 const item=(k,label)=>{const p=LOG_PAGES[k];return `<button type="button" class="nav-item ${k===LOG.page?'active':''}" data-log-page="${k}"><span>${moduleIcon(p[2])}</span><b>${esc(label||p[0])}</b></button>`;};
 LOG_PAGES.agenda=['Agenda de motoristas','Calendário da operação', 'M8 2v4M16 2v4M3 9h18M4 4h16v17H4z'];
 LOG_PAGES.settings=['Configurações da Logística','Cadastros e padrões do roteiro','M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3'];
 if(state.user?.formationOnly||state.user?.transportOnly)n.innerHTML=['overview','formation','agenda','transport','settings'].filter(logPageAllowed).map(k=>item(k)).join('');
 else {

 n.innerHTML=['overview','formation','transport'].filter(logPageAllowed).map(k=>item(k)).join('')+'<p class="menu-caption">DETALHAMENTOS</p>'+['routes','fleet','agenda','pending','occurrences','costs'].filter(logPageAllowed).map(k=>item(k)).join('')+(logPageAllowed('indicators')?item('indicators','Qualidade da formação'):'')+(logPageAllowed('settings')?item('settings'):'')+(state.user?.perfil==='ADMIN'?item('sources'):'');
 }
 $$('[data-log-page]').forEach(b=>b.onclick=()=>{LOG.page=b.dataset.logPage;if(LOG.page==='indicators')LOG.indicatorTab='formations';LOG.search='';LOG.transportSearchDraft='';LOG.tablePage=0;$('#menuClose').click();logShow();});
}

const FEXP={data:null,pending:null,tab:'plan',view:'experimental',mode:'available',selected:new Set(),assemblySelected:new Set(),montage:'',query:'',withoutInvoice:false,sort:'order',direction:1,page:0,busy:false,timer:null};
function formationN(v,d=0){return v==null?'—':logN(v,d);}
function cargoVolumes(value) {
  return Number.isFinite(value) ? value.toLocaleString('pt-BR',{maximumFractionDigits:3}) : '—';
}
function formationWeight(v){return v==null?'—':logN(v,1)+' kg · '+logN(v/1000,3)+' t';}
function formationAggregate(orders){const products=new Map();let weight=0,volumes=0,unknownWeight=false,unknownVolumes=false;for(const o of orders){if(o.weight==null||o.weightIncomplete)unknownWeight=true;else weight+=o.weight;if(o.volumes==null)unknownVolumes=true;else volumes+=o.volumes;for(const p of o.products||[]){const key=p.code==null?'name:'+p.description:'code:'+p.code;if(!products.has(key))products.set(key,{code:p.code,description:p.description,quantity:0,unknown:false});const x=products.get(key);if(p.quantity==null)x.unknown=true;else x.quantity+=p.quantity;}}return {count:orders.length,clients:new Set(orders.map(o=>o.clientCode)).size,weight:unknownWeight?null:weight,volumes:unknownVolumes?null:volumes,products:[...products.values()].map(p=>({...p,quantity:p.unknown?null:p.quantity})).sort((a,b)=>String(a.description).localeCompare(String(b.description),'pt-BR'))};}
function formationApi(payload){return api('/api/logistics',{body:JSON.stringify({kind:'formationDirect',...payload})});}
function formationApplyView(view) {
 if(FEXP.data&&view.revision<FEXP.data.revision)return false;
 if(FEXP.data?.revision!==view.revision)cargoOverviewInvalidate();
 FEXP.data=view;
 const available=new Set(view.orders.filter(o=>!o.blocked&&!o.montageId).map(o=>o.key));
 FEXP.selected=new Set([...FEXP.selected].filter(k=>available.has(k)));
 const members=new Set(view.orders.filter(o=>o.montageId===FEXP.montage).map(o=>o.key));
 FEXP.assemblySelected=new Set([...FEXP.assemblySelected].filter(k=>members.has(k)));
 return true;
}

async function formationReload(force=false) {
 if(FEXP.pending)return force&&!FEXP.pendingForce ? FEXP.pending.then(()=>formationReload(true)) : FEXP.pending;
 const current=FEXP.data,check=!!current&&!force;
 const visible=()=>state.module==='logistics'&&LOG.page==='formation'&&FEXP.view!=='legacy';
 const task=(async()=>{
  try{
   const result=await formationApi({action:'read',force,check,revision:current?.revision,sourceVersion:current?.sourceVersion,viewVersion:current?.viewVersion});
   if(result.unchanged){
    if(FEXP.data===current)FEXP.data.updatedAt=result.updatedAt;
    return true;
   }
   if(!formationApplyView(result))return false;
   if(visible())formationShow();
   return true;
  }catch(error){
   if(!visible())return false;
   if(FEXP.data){formationNotice('Os dados exibidos foram preservados. '+error.message);return false;}
   $('#content').innerHTML=`<section class="panel"><h2>Montagens indisponíveis</h2><p>${esc(error.message)}</p><button class="btn" id="formationRetry">Tentar novamente</button></section>`;
   $('#formationRetry').onclick=()=>formationReload(true);
   return false;
  }finally{
   FEXP.pending=null;
   FEXP.pendingForce=false;
  }
 })();
 FEXP.pending=task;
 FEXP.pendingForce=force;
 return task;
}
function formationHasInvoice(order) {
  return (order.invoices || []).some(value => {
    const invoice = normalize(value);
    return invoice && !/^(?:0+(?:[.,]0+)?|[-–—]+|#?N\/A|SEM NF|NAO INFORMAD[AO])$/.test(invoice);
  });
}
function formationOrderRows(){const all=FEXP.data.orders,filteredSource=new Set(logRows(FEXP.data.mapRows).map(r=>r.sourceKey)),q=normalize(FEXP.query);return all.filter(o=>!o.montageId&&!o.blocked&&(!FEXP.orderStatus||o.originalStatuses.includes(FEXP.orderStatus))&&(!FEXP.orderFrom||o.date>=FEXP.orderFrom)&&(!FEXP.withoutInvoice||!formationHasInvoice(o))).filter(o=>o.sourceRows.some(r=>filteredSource.has(r.sourceKey))).filter(o=>!q||normalize([o.order,o.clientCode,o.client,o.city,o.uf,o.internalStatus,...o.products.map(p=>p.code+' '+p.description)].join(' ')).includes(q)).sort((a,b)=>{const x=a[FEXP.sort],y=b[FEXP.sort];return (typeof x==='number'&&typeof y==='number'?x-y:String(x??'').localeCompare(String(y??''),'pt-BR',{numeric:true}))*FEXP.direction;});}
function formationTable(rows,selection,assembly=false){const start=assembly?0:FEXP.page*40,part=assembly?rows:rows.slice(start,start+40);return `<div class="table-wrap"><table class="log-table formation-orders"><thead><tr><th><input type="checkbox" id="formationSelectPage" aria-label="Selecionar pedidos disponíveis desta página" ${part.some(o=>assembly||!o.blocked&&!o.montageId)?'':'disabled'}></th>${[['order','Pedido'],['clientCode','Cód. cliente'],['client','Cliente'],['city','Cidade'],['uf','UF'],['volumes','Volumes'],['weight','Peso'],['internalStatus','Situação']].map(([k,label])=>`<th><button class="formation-sort" data-formation-sort="${k}">${label} ↕</button></th>`).join('')}<th>Montagem</th><th>Detalhes</th></tr></thead><tbody>${part.map(o=>`<tr><td><input type="checkbox" data-formation-select="${esc(o.key)}" aria-label="Selecionar pedido ${esc(o.order)}" ${selection.has(o.key)?'checked':''} ${!assembly&&(o.blocked||o.montageId)?'disabled':''}></td><td><strong>${esc(o.order)}</strong></td><td>${esc(o.clientCode)}</td><td>${esc(o.client)}</td><td>${esc(o.city||o.sourceRows[0]?.cityLabel||'—')}</td><td>${esc(o.uf||o.sourceRows[0]?.uf||'—')}</td><td>${cargoVolumes(o.volumes)}</td><td>${o.weightIncomplete?'—':formationWeight(o.weight)}</td><td>${esc(o.internalStatus)}${o.sourceIssue?`<small class="formation-warning">${esc(o.sourceIssue)}</small>`:''}</td><td>${esc(FEXP.data.montages.find(m=>m.id===o.montageId)?.name||'—')}</td><td><button class="btn" data-formation-detail="${esc(o.key)}">Ver pedido</button></td></tr>`).join('')||'<tr><td colspan="11">Nenhum pedido em aberto na base do Força de Vendas para este recorte.</td></tr>'}</tbody></table></div>${assembly?'':`<div class="log-pagination"><button class="btn" id="formationPrev" ${FEXP.page===0?'disabled':''}>Anterior</button><span>${rows.length?start+1:0}–${Math.min(start+40,rows.length)} de ${rows.length}</span><button class="btn" id="formationNext" ${start+40>=rows.length?'disabled':''}>Próxima</button></div>`}`;}
function formationProducts(products){return `<div class="table-wrap"><table class="log-table"><thead><tr><th>Código</th><th>Produto</th><th>Quantidade pedida</th></tr></thead><tbody>${products.map(p=>`<tr><td>${esc(p.code??'—')}</td><td>${esc(p.description)}</td><td>${formationN(p.quantity,2)}</td></tr>`).join('')||'<tr><td colspan="3">Nenhum produto selecionado.</td></tr>'}</tbody></table></div>`;}
function formationSourceTable(rows){return `<div class="table-wrap"><table class="log-table"><thead><tr><th>Cliente na formação</th><th>Cidade</th><th>Grupo de produto</th><th>Volumes</th><th>Peso</th><th>Status original</th><th>Implantação</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.client)}</td><td>${esc(r.cityLabel)}</td><td>${esc(r.product)}</td><td>${cargoVolumes(r.volumes)}</td><td>${formationWeight(r.weight)}</td><td>${esc(r.status)}</td><td>${transportDate(r.date)}</td></tr>`).join('')}</tbody></table></div>`;}
function formationSummary(orders){const t=formationAggregate(orders);return `<aside class="panel formation-selection"><h3>Composição selecionada</h3><p class="formation-counter">${logN(t.count)} pedidos · ${logN(t.clients)} clientes</p><strong>${formationWeight(t.weight)}</strong><p>${cargoVolumes(t.volumes)} volumes</p>${t.weight==null||t.volumes==null?'<p class="formation-warning">Há dados de peso ou volumes incompletos na fonte. O total não foi estimado.</p>':''}<div class="formation-actions"><button class="btn primary" id="formationCreate">Criar nova montagem</button><button class="btn" id="formationAdd" ${t.count?'':'disabled'}>Adicionar à montagem existente</button><button class="btn" id="formationClear" ${t.count?'':'disabled'}>Limpar seleção</button></div><details open><summary>Produtos selecionados</summary>${formationProducts(t.products)}</details><p class="sac-help">A seleção permanece ao navegar entre cidades. Os pedidos e produtos vêm do Força de Vendas. Os volumes são a soma da quantidade pedida por produto.</p></aside>`;}
function formationShow(){
 if(state.module!=='logistics'||LOG.page!=='formation')return;const epoch=++LOG.epoch;destroyCharts();if(state.map){try{state.map.remove()}catch{}state.map=null;}LOG.kind='operations';$('#refreshData').hidden=true;$('#content').className='visual-page logistics-content formation-experimental';$('.filterbar:not(#logFilters)')?.classList.add('hidden');$('#dataStatus').classList.add('hidden');$('#pageTitle').textContent='Gestão de Formação de Cargas';$('#pageSubtitle').textContent='Pedidos do Força de Vendas · montagens gravadas na planilha auxiliar';$('#activeMenuLabel').textContent='Logística · Formação de Carga';logNav();
 if(!FEXP.data){$('#content').innerHTML='<div class="status-card"><div class="spinner"></div><p>Consultando os pedidos e as montagens experimentais…</p></div>';formationReload();return;}
 const d=FEXP.data;if(!FEXP.directInitialized){LOG.filters.year='Todos';LOG.filters.month='Todos';FEXP.directInitialized=true;}logFilters(d.mapRows);$('#periodChip').textContent=(LOG.filters.month==='Todos'?'Todos os meses':String(LOG.filters.month).padStart(2,'0'))+' · '+LOG.filters.year;$('#lastBaseUpdate').textContent='Força de Vendas · consulta '+new Date(d.updatedAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})+' · revisão '+d.revision;
 let html=`<div class="formation-test-banner"><strong>Ambiente de teste</strong><span>Os pedidos vêm da base sincronizada do Força de Vendas. A auxiliar é alimentada ao montar as cargas.</span><button class="btn" id="formationRefresh">Atualizar</button></div><div class="city-view-switch formation-tabs">${[['plan','Planejar cargas'],['montages','Cargas em montagem'],['history','Histórico'],['legacy','Indicadores anteriores']].map(([k,l])=>`<button class="${FEXP.tab===k?'active':''}" data-formation-tab="${k}">${l}</button>`).join('')}</div>`;
 if(FEXP.tab==='plan'){
  const rows=logRows(d.mapRows),waiting=rows.filter(r=>r.awaitingFormation),available=logSum(waiting,'availableWeight'),mounted=logSum(waiting,'mountedWeight'),unlinked=waiting.filter(r=>!r.linked),missing=waiting.filter(r=>r.weight==null).length;
  html+=logKpis([['Pedidos disponíveis',logN(waiting.filter(r=>!r.montageId).length),'Pedidos em aberto no Força de Vendas'],['Pedidos em montagem',logN(waiting.filter(r=>r.montageId).length),'Reservados na planilha auxiliar'],['Clientes',logN(new Set(waiting.map(r=>r.client)).size),'No recorte selecionado'],['Peso','Não informado','Os volumes vêm da quantidade pedida']]);
  const ambiguous=waiting.filter(r=>r.ambiguous).length;if(ambiguous)html+='<p class="formation-warning">'+logN(ambiguous)+' registros possuem identificação repetida na origem e ficam bloqueados para vínculo e reserva até conferência. Confira sua identificação antes de montar a carga.</p>';if(missing)html+=`<p class="formation-warning">${logN(missing)} pedidos sem peso informado na base comercial. O mapa apresenta quantidade de pedidos.</p>`;
  html+=logMapMarkup();
  const orders=formationOrderRows();if(FEXP.page*40>=orders.length)FEXP.page=0;
  html+=`<div class="formation-workspace"><section class="panel"><div class="log-table-heading"><div><h3>Pedidos do Força de Vendas</h3><p>Selecione pedidos em aberto para criar ou completar uma montagem. Os dados comerciais são consultados automaticamente.</p></div></div><label class="formation-search">Pesquisar pedido, cliente ou produto<input type="search" id="formationQuery" value="${esc(FEXP.query)}" placeholder="Pedido, código do cliente, nome ou SKU"></label>${formationTable(orders,FEXP.selected)}</section>${formationSummary(d.orders.filter(o=>FEXP.selected.has(o.key)))}</div>`;
 }else if(FEXP.tab==='montages'){
  html+=`<section class="formation-montages">${d.montages.map(m=>`<button class="panel formation-montage-card ${FEXP.montage===m.id?'is-active':''}" data-formation-montage="${esc(m.id)}"><span class="history-eyebrow">${esc(m.status)}</span><h3>${esc(m.name)}</h3><small>${new Date(m.createdAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})} · ${esc(m.owner)}</small><p>${logN(m.orders)} pedidos · ${logN(m.clients)} clientes · ${logN(m.cities)} cidades</p><strong>${formationWeight(m.weight)}</strong><p>${cargoVolumes(m.volumes)} volumes</p>${m.sourceIssues?`<small class="formation-warning">${logN(m.sourceIssues)} pedidos com alteração na fonte. Movimentações bloqueadas para esses pedidos.</small>`:''}<small>${esc(m.id)}</small></button>`).join('')||'<section class="panel empty">Nenhuma montagem iniciada.</section>'}</section><button class="btn primary" id="formationCreateEmpty">Iniciar nova montagem</button>`;
  const montage=d.montages.find(m=>m.id===FEXP.montage);if(montage){const members=d.orders.filter(o=>o.montageId===montage.id),totals=formationAggregate(members);html+=`<section class="panel"><div class="log-table-heading"><div><h2>${esc(montage.name)}</h2><p>${esc(montage.id)} · ${formationWeight(montage.weight)} · ${cargoVolumes(montage.volumes)} volumes</p></div><button class="btn" id="formationRename">Renomear</button><button class="btn" id="formationReturnPlan">Adicionar mais pedidos</button></div><div class="formation-actions"><strong>${FEXP.assemblySelected.size} pedidos selecionados</strong><button class="btn" id="formationTransfer" ${FEXP.assemblySelected.size?'':'disabled'}>Transferir selecionados</button><button class="btn" id="formationRemove" ${FEXP.assemblySelected.size?'':'disabled'}>Retirar e devolver à disponibilidade</button></div>${formationTable(members,FEXP.assemblySelected,true)}<details><summary>Produtos consolidados da montagem</summary>${formationProducts(totals.products)}</details></section>`;}
 }else html+=`<section class="panel"><h3>Histórico de movimentações</h3><p>Últimos 200 eventos visíveis no seu recorte. O histórico completo permanece na base auxiliar.</p><div class="table-wrap"><table class="log-table"><thead><tr><th>Data e hora</th><th>Usuário</th><th>Operação</th><th>Pedidos</th><th>Origem</th><th>Destino</th></tr></thead><tbody>${d.events.map(e=>`<tr><td>${new Date(e.at).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'})}</td><td>${esc(e.by)}</td><td>${esc(e.type)}</td><td>${esc(e.keys.map(k=>d.orders.find(o=>o.key===k)?.order||k).join(', '))}</td><td>${esc([...new Set(Object.values(e.from).filter(Boolean))].map(id=>d.montages.find(m=>m.id===id)?.name||id).join(', '))}</td><td>${esc(d.montages.find(m=>m.id===e.to)?.name||e.name||'Disponibilidade')}</td></tr>`).join('')||'<tr><td colspan="6">Nenhuma movimentação registrada.</td></tr>'}</tbody></table></div></section>`;
 $('#content').innerHTML=html;formationBind();
 if(FEXP.tab==='plan'){LOG.metric='count';const rows=logRows(d.mapRows).filter(r=>r.awaitingFormation);logMap(rows,epoch).then(()=>{if(LOG.epoch!==epoch)return;$('#logMapMetric').hidden=true;$('#logMapTotal').textContent=logN(rows.length)+' pedidos em aberto · peso não informado';$('#logMapLegend').textContent='Pedidos por município';$('#logMap').closest('section').querySelector('h3').textContent='Pedidos por cidade';$('#logMap').closest('section').querySelector('.log-table-heading p').textContent='Clique em uma cidade para consultar e selecionar seus pedidos.';const labels=$$('#logMap').length?$('#logMap').closest('section').querySelectorAll('.log-map-scale span'):[];if(labels.length===2){labels[0].textContent='Menos pedidos';labels[1].textContent='Mais pedidos';}});}
 if(!FEXP.timer)FEXP.timer=setInterval(()=>{if(state.module==='logistics'&&LOG.page==='formation'&&FEXP.view!=='legacy'&&!document.hidden&&!document.querySelector('.formation-dialog[open]')&&!FEXP.busy)formationReload();},120000);
}
function formationBind(){
 $('#formationRefresh').onclick=()=>formationReload(true);$$('[data-formation-tab]').forEach(b=>b.onclick=()=>{if(b.dataset.formationTab==='legacy'){FEXP.view='legacy';logShow();return;}cargoSwitchFormationTab(b.dataset.formationTab);});$$('[data-formation-mode]').forEach(b=>b.onclick=()=>{FEXP.mode=b.dataset.formationMode;formationShow();});
 $$('[data-formation-sort]').forEach(b=>b.onclick=()=>{const k=b.dataset.formationSort;FEXP.direction=FEXP.sort===k?-FEXP.direction:1;FEXP.sort=k;formationShow();});
 const assembly=FEXP.tab==='montages';
 formationBindOrders(document,assembly?FEXP.assemblySelected:FEXP.selected,formationShow);
 $$('[data-formation-detail]').forEach(b=>b.onclick=()=>formationDetail(b.dataset.formationDetail));$$('[data-formation-montage]').forEach(b=>b.onclick=()=>{FEXP.montage=b.dataset.formationMontage;FEXP.montageDetail=true;FEXP.assemblySelected.clear();formationShow();});
 $('#formationQuery')?.addEventListener('change',e=>{FEXP.query=e.target.value;FEXP.page=0;formationShow();});
 formationBindPlanActions(document);
 $('#formationCreateEmpty')?.addEventListener('click',()=>formationMoveDialog('CRIAR',[]));$('#formationTransfer')?.addEventListener('click',()=>formationMoveDialog('TRANSFERIR',[...FEXP.assemblySelected]));$('#formationRemove')?.addEventListener('click',()=>formationMoveDialog('REMOVER',[...FEXP.assemblySelected]));$('#formationRename')?.addEventListener('click',()=>formationMoveDialog('RENOMEAR',[]));$('#formationReturnPlan')?.addEventListener('click',()=>{FEXP.tab='plan';formationShow();});$('#formationLink')?.addEventListener('click',formationLinkDialog);
}
function formationBindPlanActions(root, redraw = formationShow) {
  const create = root.querySelector('#formationCreate');
  const add = root.querySelector('#formationAdd');
  const clear = root.querySelector('#formationClear');
  if (create) create.onclick = () => formationMoveDialog('CRIAR',[...FEXP.selected]);
  if (add) add.onclick = () => formationMoveDialog('ADICIONAR',[...FEXP.selected]);
  if (clear) clear.onclick = () => { FEXP.selected.clear(); redraw(); };
}

function formationBindOrders(root, selection, render) {
  const editable=canLog('formation','edit');
  if(!editable)root.querySelectorAll('[data-formation-select],#formationSelectPage').forEach(input=>(input.closest('label')||input).remove());
  const cards = [...root.querySelectorAll('[data-formation-select]:not(:disabled)')];
  const page = root.querySelector('#formationSelectPage');
  if (page) {
    const selected = cards.filter(input => selection.has(input.dataset.formationSelect)).length;
    page.checked = !!cards.length && selected === cards.length;
    page.indeterminate = selected > 0 && selected < cards.length;
    page.disabled = !cards.length;
    page.onchange = () => {
      for (const input of cards) {
        const key = input.dataset.formationSelect;
        if (!page.checked) selection.delete(key);
        else if (selection.size < 100) selection.add(key);
      }
      render();
    };
  }
  for (const input of cards) input.onchange = () => {
    const key = input.dataset.formationSelect;
    if (input.checked) {
      if (selection.size >= 100) {
        input.checked = false;
        formationNotice('Selecione até 100 pedidos por movimentação.');
        return;
      }
      selection.add(key);
    } else selection.delete(key);
    render();
  };
  const previous = root.querySelector('#formationPrev'), next = root.querySelector('#formationNext');
  if (previous) previous.onclick = () => { FEXP.page--; render(); };
  if (next) next.onclick = () => { FEXP.page++; render(); };
}

function formationNotice(message){const p=document.createElement('p');p.className='log-notice';p.setAttribute('role','status');p.textContent=message;$('#content').prepend(p);}
function formationDialog(title,content){const dialog=document.createElement('dialog');dialog.className='sac-dialog formation-dialog';dialog.setAttribute('aria-label',title);dialog.innerHTML=`<header><h2>${esc(title)}</h2><button type="button" class="btn formation-close" aria-label="Fechar">×</button></header>${content}`;document.body.append(dialog);dialog.querySelectorAll('table').forEach(enableLogColumnFilters);dialog.showModal();dialog.querySelector('.formation-close').onclick=()=>{if(!FEXP.busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(FEXP.busy)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove());return dialog;}
function formationDetail(key){const o=FEXP.data.orders.find(o=>o.key===key);if(!o)return;const grouped=formationAggregate([o]);formationDialog('Pedido '+o.order,`<p>${esc(o.clientCode+' · '+o.client)} · ${esc(o.city||'')} / ${esc(o.uf||'')}</p><p>${[o.internalStatus,o.weight==null||o.weightIncomplete?'':cargoKg(o.weight),o.volumes==null?'':cargoVolumes(o.volumes)+' volumes'].filter(Boolean).map(esc).join(' · ')}</p><p>Situação comercial: ${esc(o.originalStatuses.join(' / '))}. ${esc(o.sourceIssue)}</p>${o.deliveryStop?`<p><strong>Parada ${o.deliveryStop.number}</strong> · ${esc(o.deliveryStop.address)}</p>`:''}<h3>Produtos do pedido</h3>${formationProducts(grouped.products)}<details><summary>Informações completas dos itens comerciais</summary><div class="table-wrap"><table class="log-table"><thead><tr><th>Produto</th><th>Fornecedor</th><th>Departamento / seção</th><th>NF</th><th>Faturamento</th><th>Data do pedido</th><th>Situação comercial</th><th>Valor</th></tr></thead><tbody>${o.products.map(p=>`<tr><td>${esc(p.description)}</td><td>${esc(p.supplier||'—')}</td><td>${esc((p.department||'')+' / '+(p.section||''))}</td><td>${esc(p.invoice||'—')}</td><td>${transportDate(p.billingDate)}</td><td>${transportDate(p.orderDate)}</td><td>${esc(p.status)}</td><td>${p.value==null?'—':money(p.value)}</td></tr>`).join('')}</tbody></table></div></details><details><summary>Dados na base comercial</summary>${formationSourceTable(o.sourceRows)}<p class="sac-help">${o.weightSource?'Peso: '+esc(o.weightSource)+'. ':''}Os volumes são a soma da coluna Qt Pedida. O peso é informado separadamente na montagem. Notas comerciais: ${esc((o.invoices||[]).join(', ')||'Não informadas')}.</p></details>`);}
async function formationSave(payload,dialog,status,requestId) {
  if (FEXP.busy) return;
  FEXP.busy = true;
  dialog.querySelectorAll('button').forEach(button=>button.disabled=true);
  status.textContent = 'Conferindo os pedidos e salvando a montagem…';
  let result;
  try {
    const request = {action:'save',requestId,...payload};
    for (let attempt = 0; ; attempt++) {
      try {
        result = await formationApi(request);
        break;
      } catch (error) {
        if (error.code !== 'FORMATION_WRITE_BUSY' || attempt >= 2) throw error;
        status.textContent = 'Aguardando a liberação da gravação. Sua seleção foi mantida…';
        await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)));
      }
    }
  } catch (error) {
    status.textContent = error.message;
    dialog.querySelectorAll('button').forEach(button=>button.disabled=false);
    FEXP.busy = false;
    return;
  }
  FEXP.selected.clear();
  FEXP.assemblySelected.clear();
  if (result.montageId) {
    FEXP.montage = result.montageId;
    FEXP.tab = 'montages';
    if (['CRIAR','ADICIONAR'].includes(payload.operation)) FEXP.montageDetail = true;
  }
  dialog.close();
  cargoOverviewInvalidate();
  const message = result.message + (result.projectionWarning?' O histórico foi salvo; a atualização das abas auxiliares ficou pendente.':'');
  try {
    if(result.view){
      formationApplyView(result.view);
      formationShow();
      formationNotice(message);
    }else{
      formationNotice(message+' Atualizando a tela…');
      if(FEXP.pending)await FEXP.pending;
      const updated=await formationReload();
      formationNotice(message+(updated?'':' Atualize a tela para exibir a montagem.'));
    }
  }finally{
    FEXP.busy=false;
  }
}

function formationOrderContext(orders) {
  return Object.fromEntries(orders.map(order=>[order.key,{version:order.version,montageId:order.montageId || ''}]));
}

function formationMoveDialog(operation,keys){const d=FEXP.data,create=operation==='CRIAR',transfer=['TRANSFERIR','REMOVER'].includes(operation),rename=operation==='RENOMEAR',targets=d.montages.filter(m=>(m.status===CARGO_OPEN||operation==='ADICIONAR'&&m.status===CARGO_PENDING)&&(!transfer||m.id!==FEXP.montage)),members=d.orders.filter(o=>keys.includes(o.key)),t=formationAggregate(members),current=d.montages.find(m=>m.id===FEXP.montage),titles={CRIAR:'Criar montagem',ADICIONAR:'Adicionar pedidos à montagem',TRANSFERIR:'Confirmar transferência',REMOVER:'Confirmar retirada dos pedidos',RENOMEAR:'Renomear montagem'},requestId=crypto.randomUUID().replace(/-/g,'');
 const dialog=formationDialog(titles[operation],`<form id="formationMoveForm">${create?`<label>Empresa de saída<select name="company" required>${cargoOptions(d.assemblyCompanies,'','Escolha Rebanho ou Nutriranch','code')}</select></label><p class="sac-help">O código é gerado ao salvar com a sigla da empresa, ano, mês e sequência mensal.</p>`:rename?`<label>Nome da montagem<input name="name" maxlength="100" value="${esc(current?.name||'')}" required></label>`:''}${['ADICIONAR','TRANSFERIR'].includes(operation)?`<label>Montagem de destino<select name="target" required><option value="">Selecione</option>${targets.map(m=>`<option value="${esc(m.id)}">${m.status===CARGO_PENDING?'🟠':'🟡'} ${esc(m.name)} · ${esc(m.status)} · ${orderCount(m.orders)}</option>`).join('')}</select></label><div id="formationDestinationStatus" aria-live="polite"></div>${targets.length?'':'<p class="sac-help">Nenhuma montagem disponível para esta operação.</p>'}`:''}${rename?'':`<p><strong>${logN(keys.length)} pedidos</strong> · ${formationWeight(t.weight)} · ${cargoVolumes(t.volumes)} volumes</p><ul>${members.map(o=>`<li>Pedido ${esc(o.order)} · ${esc(o.client)}</li>`).join('')}</ul>`}${transfer?`<label class="formation-confirm"><input type="checkbox" name="confirm" required>Confirmo ${operation==='REMOVER'?'a retirada desses pedidos e o retorno à disponibilidade':'a transferência desses pedidos, retirando-os automaticamente da montagem anterior'}.</label>`:''}<p class="sac-help">A movimentação será registrada na planilha auxiliar da montagem.</p><p role="status" id="formationMoveStatus"></p><footer><button type="submit" class="btn primary">${create?'Criar montagem':transfer?'Confirmar operação':'Salvar'}</button></footer></form>`);
 const form=dialog.querySelector('form'),target=form.elements.namedItem('target');
 if(target)target.onchange=()=>{const montage=targets.find(m=>m.id===target.value);dialog.querySelector('#formationDestinationStatus').innerHTML=montage?cargoStatus(montage)+(montage.status===CARGO_PENDING?'<p class="sac-help">A carga continuará aguardando roteirização. O peso será atualizado e os novos pedidos entrarão no roteiro para conferir a sequência e os endereços.</p>':''):'';};
 form.onsubmit=e=>{e.preventDefault();formationSave({operation,keys,ordersAtConfirmation:formationOrderContext(members),company:form.elements.namedItem('company')?.value||'',name:form.elements.namedItem('name')?.value||'',target:rename?FEXP.montage:form.elements.namedItem('target')?.value||'',confirmed:transfer?form.elements.namedItem('confirm').checked:false,revision:d.revision,sourceVersion:d.sourceVersion},dialog,dialog.querySelector('#formationMoveStatus'),requestId);};}
function formationLinkDialog(){const candidates=logRows(FEXP.data.mapRows).filter(r=>r.awaitingFormation&&!r.linked),chosen=new Set(),requestId=crypto.randomUUID().replace(/-/g,'');let lookup=null,selectedOrder=null;
 const dialog=formationDialog('Identificar pedido na base auxiliar',`<p>Selecione todos os registros de formação que pertencem ao mesmo pedido comercial. Registros repetidos não podem ser vinculados automaticamente.</p><div class="formation-link-sources table-wrap"><table class="log-table"><thead><tr><th>Selecionar</th><th>Cliente</th><th>Cidade</th><th>Grupo</th><th>Volumes</th><th>Peso</th></tr></thead><tbody>${candidates.slice(0,200).map(r=>`<tr><td><input type="checkbox" data-formation-source="${esc(r.sourceKey)}" ${r.ambiguous?'disabled':''}></td><td>${esc(r.client)}</td><td>${esc(r.cityLabel)}</td><td>${esc(r.product)}</td><td>${cargoVolumes(r.volumes)}</td><td>${formationWeight(r.weight)}</td></tr>`).join('')}</tbody></table></div><p>${candidates.length>200?'Exibindo 200 registros. Refine cidade, região ou período para localizar os demais.':''}</p><form id="formationLookupForm"><label>Número exato do pedido comercial<input name="orderNumber" inputmode="numeric" pattern="[0-9]{1,20}"></label><label>Ou pesquise pelo nome do cliente<input name="clientSearch" placeholder="Se vazio, usa o nome do registro selecionado"></label><p class="sac-help">A busca por cliente sugere até 30 pedidos próximos à implantação. Confira o ano e os produtos; nenhum vínculo é automático.</p><button class="btn" type="submit">Buscar pedido e conferir</button></form><section id="formationLinkReview"></section><p role="status" id="formationLinkStatus"></p>`);
 const status=dialog.querySelector('#formationLinkStatus'),review=dialog.querySelector('#formationLinkReview');dialog.querySelectorAll('[data-formation-source]').forEach(c=>c.onchange=()=>{if(c.checked){if(chosen.size>=50){c.checked=false;status.textContent='Selecione até 50 registros para o mesmo pedido.';return;}chosen.add(c.dataset.formationSource);}else chosen.delete(c.dataset.formationSource);lookup=null;selectedOrder=null;review.innerHTML='';});
 dialog.querySelector('#formationLookupForm').onsubmit=async e=>{e.preventDefault();if(!chosen.size){status.textContent='Selecione os registros da formação.';return;}status.textContent='Consultando o pedido comercial…';try{lookup=await formationApi({action:'lookup',orderNumber:e.currentTarget.elements.namedItem('orderNumber').value,clientSearch:e.currentTarget.elements.namedItem('clientSearch').value||candidates.find(r=>chosen.has(r.sourceKey))?.client||'',sourceKeys:[...chosen]});review.innerHTML=lookup.orders.length?`<h3>Confira o pedido e o ano</h3>${lookup.orders.map(o=>`<button type="button" class="btn" data-formation-candidate="${esc(o.key)}">${esc(o.order)} · ${esc(o.year)} · ${esc(o.clientCode+' '+o.client)} · ${esc(o.city)}</button>`).join('')}<div id="formationCandidateDetail"></div>`:'<p>Nenhum pedido ativo encontrado no seu recorte. Confira o número e o cadastro.</p>';status.textContent='';review.querySelectorAll('[data-formation-candidate]').forEach(b=>b.onclick=()=>{selectedOrder=lookup.orders.find(o=>o.key===b.dataset.formationCandidate);const o=selectedOrder,totals=formationAggregate([{...o,weight:null,volumes:null}]);dialog.querySelector('#formationCandidateDetail').innerHTML=`<h3>Pedido ${esc(o.order)} · ${esc(o.client)}</h3><p>Cliente ${esc(o.clientCode)} · ${esc(o.city)} / ${esc(o.uf)} · ${transportDate(o.date)} · ${esc(o.statuses.join(', '))}</p><h4>Produtos comerciais</h4>${formationProducts(totals.products)}<h4>Registros de formação que ficarão vinculados</h4>${formationSourceTable(o.confirmedSourceRows)}<p class="formation-warning">Os nomes, cidades, grupos e quantidades podem diferir entre as fontes. Confirme a identidade e o escopo completo do pedido. Qt Pedida não equivale automaticamente a volumes ou kg.</p><label class="formation-confirm"><input type="checkbox" id="formationLinkConfirmed">Confirmo que os registros acima pertencem a este pedido e representam o escopo que deve ser reservado em conjunto.</label><button type="button" class="btn primary" id="formationConfirmLink">Salvar vínculo na base auxiliar</button>`;dialog.querySelector('#formationConfirmLink').onclick=()=>{if(!dialog.querySelector('#formationLinkConfirmed').checked){status.textContent='Confirme o vínculo após conferir as fontes.';return;}formationSave({operation:'VINCULAR',orderKey:o.key,orderVersion:o.version,sourceKeys:[...chosen],confirmed:true,revision:lookup.revision,sourceVersion:lookup.sourceVersion},dialog,status,requestId);};});}catch(err){status.textContent=err.message;}};
}
function formationMapTooltipLegacy(rows,name,uf){const a=logSum(rows,'availableWeight'),b=logSum(rows,'mountedWeight');return '<b>'+esc(name)+' · '+esc(uf)+'</b><br>Disponível: '+logN(a/1000,3)+' t<br>Em montagem: '+logN(b/1000,3)+' t<br>Aguardando saída: '+logN((a+b)/1000,3)+' t';}

function formationMapTooltip(rows,name,uf){return '<b>'+esc(name)+' · '+esc(uf)+'</b><br>'+logN(rows.filter(r=>!r.montageId).length)+' pedidos disponíveis<br>'+logN(rows.filter(r=>r.montageId).length)+' pedidos em montagem<br>Peso não informado na base comercial';}

function cargoKg(value){return value==null?'Peso não informado':logN(value,1)+' kg';}
function cargoVehicleLabel(v){return v.plate+' ('+(v.type||'TIPO NÃO INFORMADO')+')';}
function cargoOptions(list,current,label,value='name'){return '<option value="">'+label+'</option>'+list.map(x=>`<option value="${esc(x[value])}" ${x[value]===current?'selected':''}>${esc(value==='plate'?cargoVehicleLabel(x):x.name)}</option>`).join('');}
function formationTable(rows, selection, assembly = false) {
  const start = assembly ? 0 : FEXP.page * 30;
  const part = assembly ? rows : rows.slice(start, start + 30);
  const locked = assembly && FEXP.data.montages.find(m => m.id === FEXP.montage)?.status !== CARGO_OPEN;
  return `<div class="cargo-list-toolbar"><span>${logN(rows.length)} ${rows.length===1?'pedido':'pedidos'}</span>
    ${locked?'':'<label><input type="checkbox" id="formationSelectPage"> Selecionar esta página</label>'}</div>
    <div class="cargo-order-list">${part.map(o => cargoOrderCard(o, selection.has(o.key), locked || !assembly && (o.blocked || o.montageId))).join('')
      || '<div class="cargo-empty">Nenhum pedido neste recorte.</div>'}</div>
    ${assembly?'':`<div class="cargo-pagination"><button class="btn" id="formationPrev" ${FEXP.page===0?'disabled':''}>Anterior</button>
      <span>${rows.length?start+1:0}–${Math.min(start+30,rows.length)} de ${rows.length}</span>
      <button class="btn" id="formationNext" ${start+30>=rows.length?'disabled':''}>Próxima</button></div>`}`;
}

function cargoOrderCard(order, selected, disabled) {
  const products = formationAggregate([order]).products;
  const location = [order.city, order.uf].filter(Boolean).join(' / ') || 'Cidade não informada';
  const itemCount = products.length === 1 ? '1 produto' : logN(products.length) + ' produtos';
  return `<article class="cargo-order ${selected?'is-selected':''}">
    <label class="cargo-order-check"><input type="checkbox" data-formation-select="${esc(order.key)}"
      aria-label="Selecionar pedido ${esc(order.order)}" ${selected?'checked':''} ${disabled?'disabled':''}></label>
    <div class="cargo-order-body">
      <div class="cargo-order-top"><strong>Pedido ${esc(order.order)}</strong>
        ${order.internalStatus==='Disponível'?'':`<span class="cargo-status ${order.montageId?'reserved':''}">${esc(order.internalStatus)}</span>`}</div>
      <h4>${esc(order.client)}</h4><p>${esc(location)}${order.deliveryStop?' · Parada '+esc(order.deliveryStop.number):''}</p>
      ${order.sourceIssue?`<p class="cargo-alert">${esc(order.sourceIssue)}</p>`:''}
      ${order.weightNote?`<p class="cargo-alert">${esc(order.weightNote)}</p>`:''}
      <div class="cargo-order-bottom">
        <details class="cargo-order-products" name="cargo-order-products">
          <summary>${itemCount}</summary>
          <div class="cargo-order-preview">
            <ul class="cargo-order-product-list" aria-label="Produtos e quantidades">${products.map(product =>
              `<li><span>${esc(product.description)}</span><strong>${product.quantity==null?'—':logN(product.quantity,2)}</strong></li>`).join('')
              || '<li>Nenhum produto informado.</li>'}</ul>
            <button type="button" class="cargo-link" data-formation-detail="${esc(order.key)}">Detalhes do pedido</button>
          </div>
        </details>
        <span>${order.volumes==null?'':cargoVolumes(order.volumes)+' vol. · '}${order.weight==null?'Sem peso':cargoKg(order.weight)}</span>
      </div>
    </div></article>`;
}

function cargoBindOrderPreviews(root = document) {
  root.querySelectorAll('article.cargo-order').forEach(card => {
    const details = card.querySelector('.cargo-order-products');
    if (!details) return;
    const preview = details.querySelector('.cargo-order-preview');
    let hovered = false;
    let pinned = false;

    function position() {
      if (!details.open || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
      card.classList.toggle('preview-above', window.innerHeight - card.getBoundingClientRect().bottom < preview.offsetHeight + 12
        && card.getBoundingClientRect().top > window.innerHeight - card.getBoundingClientRect().bottom);
    }

    card.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse') return;
      hovered = true;
      details.open = true;
      position();
    });
    card.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse') return;
      hovered = false;
      if (!pinned && !preview.contains(document.activeElement)) details.open = false;
    });
    details.querySelector('summary').addEventListener('click', event => {
      if (!hovered || event.detail === 0 || event.pointerType && event.pointerType !== 'mouse') return;
      event.preventDefault();
      pinned = !pinned;
      details.open = pinned;
      position();
    });
    details.addEventListener('toggle', () => {
      if (!details.open) pinned = false;
      position();
    });
    details.addEventListener('focusout', event => {
      if (!hovered && !details.contains(event.relatedTarget)) details.open = false;
    });
    card.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !details.open) return;
      if (preview.contains(document.activeElement)) details.querySelector('summary').focus();
      details.open = false;
    });
  });
}

function formationSummary(orders){const t=formationAggregate(orders);return `<aside class="panel cargo-selection"><div><small>SELEÇÃO ATUAL</small><h3>${t.count} pedidos selecionados</h3><p>${t.clients} clientes · ${t.weight==null?'Peso pendente':cargoKg(t.weight)}</p></div><div class="cargo-actions"><button class="btn primary" id="formationCreate" ${t.count?'':'disabled'}>Criar montagem</button><button class="btn" id="formationAdd" ${t.count&&FEXP.data.montages.some(m=>m.status!=='Finalizada')?'':'disabled'}>Adicionar à montagem</button><button class="cargo-link" id="formationClear" ${t.count?'':'disabled'}>Limpar seleção</button></div></aside>`;}
function cargoForm(title,content,build){const dialog=formationDialog(title,`<form class="cargo-form">${content}<p role="status" class="cargo-form-status"></p><footer><button class="btn primary" type="submit">Salvar</button></footer></form>`),form=dialog.querySelector('form');form.onsubmit=e=>{e.preventDefault();try{cargoSave(build(form),dialog,dialog.querySelector('[role=status]'));}catch(err){dialog.querySelector('[role=status]').textContent=err.message;}};return dialog;}
function cargoWeightsDialog(){const m=FEXP.data.montages.find(m=>m.id===FEXP.montage),members=FEXP.data.orders.filter(o=>o.montageId===m.id);cargoForm('Pesos dos pedidos · '+m.name,`<p class="cargo-help">Informe o peso real total de cada pedido em kg. O valor ficará identificado como informado na montagem.</p>${members.map(o=>`<label class="cargo-weight-input"><span><strong>Pedido ${esc(o.order)}</strong><small>${esc(o.client)}</small></span><input data-weight-key="${esc(o.key)}" type="number" min="0.001" max="100000" step="0.001" value="${o.weight==null?'':o.weight}" placeholder="kg"></label>`).join('')}`,f=>{const weights={};for(const input of f.querySelectorAll('[data-weight-key]'))if(input.value!=='')weights[input.dataset.weightKey]=Number(input.value);if(!Object.keys(weights).length)throw new Error('Informe pelo menos um peso.');return {operation:'PESOS_PEDIDOS',target:m.id,weights,orderVersions:Object.fromEntries(members.filter(o=>Object.prototype.hasOwnProperty.call(weights,o.key)).map(o=>[o.key,o.version]))};});}

function cargoSwitchFormationTab(tab) {
  FEXP.tab = tab;
  if (tab==='montages') FEXP.montageDetail = false;
  if(tab==='routing'||tab==='finished')FEXP.routeExpanded='';
  FEXP.page = 0;
  formationShow();
}

const CARGO_SETTINGS = {data:null, pending:null, section:'vehicles'};

function cargoSettingsOpen(section = 'vehicles') {
  if(!logPageAllowed('settings'))return;
  CARGO_SETTINGS.section = section;
  LOG.page = 'settings';
  cargoSettingsShow();
}

async function cargoSettingsLoad() {
  if (CARGO_SETTINGS.pending) return CARGO_SETTINGS.pending;
  const task = (async () => {
    try {
      CARGO_SETTINGS.data = await formationApi({action:'settingsRead'});
      if (state.module === 'logistics' && LOG.page === 'settings') cargoSettingsShow();
    } catch (error) {
      if (state.module !== 'logistics' || LOG.page !== 'settings') return;
      $('#content').innerHTML = `<section class="panel"><h2>Configurações indisponíveis</h2><p>${esc(error.message)}</p>
        <button class="btn" id="cargoSettingsRetry">Tentar novamente</button></section>`;
      $('#cargoSettingsRetry').onclick = cargoSettingsLoad;
    } finally {
      CARGO_SETTINGS.pending = null;
    }
  })();
  CARGO_SETTINGS.pending = task;
  return task;
}

function cargoSettingsShow() {
  if (state.module !== 'logistics' || LOG.page !== 'settings') return;
  ++LOG.epoch;
  destroyCharts();
  if (state.map) {
    state.map.remove();
    state.map = null;
  }
  $('#refreshData').hidden = true;
  $('#logFilters')?.classList.add('hidden');
  $('.filterbar:not(#logFilters)')?.classList.add('hidden');
  $('#dataStatus').classList.add('hidden');
  $('#content').className = 'visual-page logistics-content formation-workspace-v2';
  $('#pageTitle').textContent = 'Configurações da Logística';
  $('#pageSubtitle').textContent = 'Frota, motoristas, unidades de saída e padrões do roteiro';
  $('#activeMenuLabel').textContent = 'Logística · Configurações';
  $('#periodChip').textContent = 'Cadastros';
  $('#lastBaseUpdate').textContent = '';
  logNav();

  const d = CARGO_SETTINGS.data;
  if (!d) {
    $('#content').innerHTML = '<section class="panel cargo-empty">Carregando configurações…</section>';
    cargoSettingsLoad();
    return;
  }
  const tabs = [['vehicles','Veículos'],['drivers','Motoristas'],['units','Unidades de saída'],['routing','Roteirização']];
  if(driverPayrollManager())tabs.push(['bonus','Premiação dos motoristas']);
  if(!tabs.some(([key])=>key===CARGO_SETTINGS.section))CARGO_SETTINGS.section='vehicles';
  const nav = `<nav class="cargo-tabs" aria-label="Configurações da Logística">${tabs.map(([key,label]) =>
    `<button type="button" data-cargo-setting="${key}" class="${CARGO_SETTINGS.section===key?'active':''}">${label}</button>`
  ).join('')}</nav>`;
  const page = {
    vehicles:() => cargoSettingsVehicles(d.fleet.vehicles),
    drivers:() => cargoSettingsDrivers(d.fleet.drivers),
    units:() => cargoSettingsUnits(d.routing),
    routing:() => cargoSettingsRouting(d),
    bonus:() => '<section class="panel" id="driverBonusSettings"><p role="status">Carregando parâmetros…</p></section>'
  };
  $('#content').innerHTML = `<div class="cargo-workspace-top">${nav}
    <button type="button" class="btn" id="cargoSettingsRefresh">Atualizar</button></div>${page[CARGO_SETTINGS.section]()}`;
  $$('[data-cargo-setting]').forEach(b => b.onclick = () => {
    CARGO_SETTINGS.section = b.dataset.cargoSetting;
    cargoSettingsShow();
  });
  $('#cargoSettingsRefresh').onclick = () => {delete LOG.driverRules;cargoSettingsLoad();};
  if(CARGO_SETTINGS.section==='bonus')driverPayrollSettingsShow();
  if(!canLog('formation','edit')){
    $$('#content :is(#cargoNewVehicle,#cargoNewDriver,#cargoNewUnit,[data-edit-vehicle],[data-edit-driver],[data-edit-unit],[data-status-vehicle],[data-status-driver],#cargoEditPreferences)').forEach(el=>el.remove());
  }
  $('#cargoNewVehicle')?.addEventListener('click', () => cargoVehicleDialog());
  $('#cargoNewDriver')?.addEventListener('click', () => cargoDriverDialog());
  $('#cargoNewUnit')?.addEventListener('click', () => cargoUnitDialog());
  $$('[data-edit-vehicle]').forEach(b => b.onclick = () => cargoVehicleDialog(b.dataset.editVehicle));
  $$('[data-edit-driver]').forEach(b => b.onclick = () => cargoDriverDialog(b.dataset.editDriver));
  $$('[data-edit-unit]').forEach(b => b.onclick = () => cargoUnitDialog(b.dataset.editUnit));
  $$('[data-status-vehicle]').forEach(b => b.onclick = () => {
    const v = d.fleet.vehicles.find(x => x.plate === b.dataset.statusVehicle);
    cargoFleetStatusDialog(cargoVehicleLabel(v), v.active === false, {operation:'VEICULO_SALVAR', previousPlate:v.plate});
  });
  $$('[data-status-driver]').forEach(b => b.onclick = () => {
    const x = d.fleet.drivers.find(item => item.name === b.dataset.statusDriver);
    cargoFleetStatusDialog(x.name, x.active === false, {operation:'MOTORISTA_SALVAR', previousName:x.name});
  });
  $('#cargoEditPreferences')?.addEventListener('click', cargoPreferencesDialog);
}

function driverPayrollManager(){return ['ADMIN','DIRETOR','GERENTE'].includes(state.user?.perfil)&&canLog('formation');}
function driverPayrollSettingsRow(name='',rate=''){
 return `<tr><td><input aria-label="Classificação de rota" maxlength="80" value="${esc(name)}" required></td><td><input aria-label="Valor por tonelada" inputmode="decimal" value="${esc(String(rate).replace('.',','))}" required></td><td><button type="button" class="btn" data-bonus-remove>Remover</button></td></tr>`;
}
function driverPayrollAmount(value){
 const text=String(value).trim();
 if(!/^\d+(?:[.,]\d{1,4})?$/.test(text))throw new Error('Informe valores positivos ou zero, com até quatro casas decimais.');
 const amount=Number(text.replace(',','.'));
 if(!Number.isFinite(amount)||amount>1000000)throw new Error('Confira os valores da premiação.');
 return amount;
}
async function driverPayrollSettingsShow(){
 if(!driverPayrollManager())return;
 const target=$('#driverBonusSettings');if(!target)return;
 const current=()=>state.module==='logistics'&&LOG.page==='settings'&&CARGO_SETTINGS.section==='bonus'&&$('#driverBonusSettings')===target;
 try{
  const rules=await api('/api/logistics',{body:JSON.stringify({kind:'operations',action:'driverPayrollRules'})});
  if(!current())return;
  LOG.driverRules=rules;
  target.innerHTML=`<div class="cargo-section-heading"><div><h2>Premiação dos motoristas</h2><p>O aplicativo calcula peso em kg ÷ 1.000 × valor da rota, somadas ao adicional por pedido¹.</p></div></div>
   <p>O mês é definido pela data de carregamento da base Formação. Alterações nestes parâmetros recalculam as prévias consultadas, inclusive meses anteriores.</p>
   <form id="driverBonusForm"><div class="driver-closing-controls"><label>Adicional por pedido¹ (R$)<input id="driverBonusPerOrder" inputmode="decimal" required value="${esc(String(rules.perOrder).replace('.',','))}"></label></div>
   <div class="table-wrap"><table><thead><tr><th>Classificação de rota</th><th>Valor por tonelada (R$)</th><th>Ação</th></tr></thead><tbody id="driverBonusRows">${Object.entries(rules.routes).map(([name,rate])=>driverPayrollSettingsRow(name,rate)).join('')}</tbody></table></div>
   <p>Use as classificações cadastradas nos carregamentos. Rotas sem parâmetro ficam sinalizadas como pendentes. Zero significa que a rota não recebe prêmio por tonelada.</p>
   <p>¹ A contagem segue o modelo de fechamento atual, um registro com cidade informada por linha da base.</p>
   <div class="cargo-actions"><button type="button" class="btn" id="driverBonusAdd">Adicionar rota</button><button type="submit" class="btn primary">Salvar parâmetros</button></div><p role="status" id="driverBonusMessage"></p></form>
   <p>${rules.updatedAt?'Última alteração em '+esc(new Date(rules.updatedAt).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'}))+' por '+esc(rules.updatedBy):rules.configured?'Parâmetros iniciais cadastrados.':'Cadastre os parâmetros para começar o fechamento.'}</p>`;
  const form=$('#driverBonusForm',target),body=$('#driverBonusRows',target),message=$('#driverBonusMessage',target);
  const editable=canLog('formation','edit');
  if(!editable){$$('input,button',form).forEach(el=>el.disabled=true);message.textContent='Seu acesso a estes parâmetros é somente leitura.';return;}
  body.onclick=event=>{const button=event.target.closest('[data-bonus-remove]');if(button)button.closest('tr').remove();};
  $('#driverBonusAdd',target).onclick=()=>{if(body.children.length>=40){message.textContent='Limite de 40 classificações de rota.';return;}body.insertAdjacentHTML('beforeend',driverPayrollSettingsRow());body.lastElementChild.querySelector('input').focus();};
  form.onsubmit=async event=>{
   event.preventDefault();const controls=$$('input,button',form);if(form.dataset.saving)return;
   try{
    const routes=Object.create(null);
    for(const row of [...body.rows]){
     const fields=row.querySelectorAll('input'),name=normalize(fields[0].value);
     if(!name||Object.hasOwn(routes,name))throw new Error('Preencha os nomes das rotas e evite classificações repetidas.');
     routes[name]=driverPayrollAmount(fields[1].value);
    }
    const perOrder=driverPayrollAmount($('#driverBonusPerOrder',target).value);
    form.dataset.saving='1';controls.forEach(el=>el.disabled=true);message.textContent='Salvando parâmetros…';
    const saved=await api('/api/logistics',{body:JSON.stringify({kind:'operations',action:'driverPayrollSave',revision:rules.revision,rules:{routes,perOrder}})});
    LOG.driverRules=saved;Object.assign(rules,saved);
    if(current())message.textContent='Parâmetros salvos. Os indicadores e a prévia para RH usarão estes valores.';
   }catch(error){if(current())message.textContent=error.message;}
   finally{delete form.dataset.saving;controls.forEach(el=>el.disabled=false);}
  };
 }catch(error){if(current()){target.innerHTML=`<h2>Parâmetros indisponíveis</h2><p>${esc(error.message)}</p><button class="btn" id="driverBonusRetry">Tentar novamente</button>`;$('#driverBonusRetry',target).onclick=driverPayrollSettingsShow;}}
}

function cargoSettingsVehicles(vehicles) {
  return `<section class="panel"><div class="cargo-section-heading"><div><h2>Veículos</h2>
    <p>Gerencie placas, tipo de veículo, capacidade e motorista padrão.</p></div>
    <button class="btn primary" id="cargoNewVehicle">Cadastrar veículo</button></div>
    <div class="cargo-fleet-grid">${vehicles.map(v => `<article class="cargo-vehicle">
      <div><h3>${esc(cargoVehicleLabel(v))}</h3><span class="cargo-status ${v.active===false?'inactive':'finished'}">
        ${v.active===false?'Inativo':'Ativo'}</span></div>
      <p>${v.capacityKg ? cargoKg(v.capacityKg)+' de capacidade' : 'Capacidade a cadastrar'}</p>
      <p>Motorista padrão: ${esc(v.defaultDriver || 'Não definido')}</p>
      <p>${esc(v.source || 'Cadastro')}</p>
      ${v.needsReview ? '<p class="cargo-alert">Confira a placa cadastrada no histórico.</p>' : ''}
      <div class="cargo-actions"><button class="btn" data-edit-vehicle="${esc(v.plate)}">Editar</button>
      <button class="btn" data-status-vehicle="${esc(v.plate)}">${v.active===false?'Reativar':'Inativar'}</button></div>
      </article>`).join('') || '<p>Nenhum veículo cadastrado.</p>'}</div></section>`;
}

function cargoSettingsDrivers(drivers) {
  return `<section class="panel"><div class="cargo-section-heading"><div><h2>Motoristas</h2>
    <p>Gerencie a lista usada nas montagens de carga.</p></div>
    <button class="btn primary" id="cargoNewDriver">Cadastrar motorista</button></div>
    <div class="cargo-fleet-grid">${drivers.map(d => `<article class="cargo-vehicle">
      <div><h3>${esc(d.name)}</h3><span class="cargo-status ${d.active===false?'inactive':'finished'}">
        ${d.active===false?'Inativo':'Ativo'}</span></div>
      <div class="cargo-actions"><button class="btn" data-edit-driver="${esc(d.name)}">Editar</button>
      <button class="btn" data-status-driver="${esc(d.name)}">${d.active===false?'Reativar':'Inativar'}</button></div>
      </article>`).join('') || '<p>Nenhum motorista cadastrado.</p>'}</div></section>`;
}

function cargoSettingsUnits(routing) {
  return `<section class="panel"><div class="cargo-section-heading"><div><h2>Unidades de saída</h2>
    <p>Cadastre o endereço completo dos depósitos usados como ponto de partida.</p></div>
    <button class="btn primary" id="cargoNewUnit">Cadastrar unidade</button></div>
    <div class="cargo-fleet-grid">${routing.units.map(u => `<article class="cargo-vehicle">
      <div><h3>${esc(u.name)}</h3>${routing.defaultUnitId===u.id?'<span class="cargo-status finished">Padrão</span>':''}</div>
      <p>${esc(cargoCompanyName(u.company)||'Empresa a definir')} · ${esc(u.address)}</p><button class="btn" data-edit-unit="${esc(u.id)}">Editar</button>
    </article>`).join('') || '<p>Nenhuma unidade cadastrada.</p>'}</div></section>`;
}

function cargoSettingsRouting(d) {
  const r = d.routing;
  return `<section class="panel"><div class="cargo-section-heading"><div><h2>Padrões do roteiro</h2>
    <p>Essas opções são sugeridas ao abrir um roteiro novo.</p></div>
    <button class="btn primary" id="cargoEditPreferences">Editar padrões</button></div>
    <p><strong>Unidade de saída padrão</strong> · ${esc(r.units.find(u => u.id===r.defaultUnitId)?.name || 'Escolher a cada roteiro')}</p>
    <p><strong>Sugerir retorno à unidade</strong> · ${r.returnToUnit?'Sim':'Não'}</p>
    <p><strong>Agrupar endereços iguais</strong> · ${r.groupAddresses?'Sim':'Não'}</p>
    <p><strong>Google Maps na Central</strong> · ${d.googleMapsConfigured?'Chave configurada':'Aguardando ativação'}</p>
    </section>`;
}

function cargoFleetStatusDialog(label, active, payload) {
  const action = active ? 'Reativar' : 'Inativar';
  const dialog = cargoForm(action, `<p><strong>${esc(label)}</strong></p>
    <p>${active ? 'Voltará à seleção de novas montagens.' : 'Sairá da seleção de novas montagens e ficará no histórico.'}</p>`,
    () => ({...payload,active}));
  dialog.querySelector('button[type=submit]').textContent = action;
}

function cargoVehicleDialog(plate = '') {
  const f = CARGO_SETTINGS.data.fleet;
  const v = f.vehicles.find(x => x.plate === plate) || {};
  const drivers = f.drivers.filter(x => x.active!==false || x.name===v.defaultDriver);
  cargoForm(plate?'Editar veículo':'Cadastrar veículo', `
    <label>Placa<input name="plate" maxlength="8" value="${esc(v.plate || '')}" placeholder="ABC1D23" required></label>
    <label>Tipo de veículo<input name="type" list="cargoTypes" value="${esc(v.type || '')}" maxlength="60" required></label>
    <datalist id="cargoTypes"><option>BAÚ</option><option>BITRUCK</option><option>TRUCK</option><option>HILUX</option></datalist>
    <label>Capacidade de carga (kg)<input name="capacity" type="number" min="0.01" max="100000" step="0.01"
      value="${v.capacityKg || ''}" placeholder="Informe a capacidade real"></label>
    <label>Motorista padrão<select name="driver">${cargoOptions(drivers,v.defaultDriver,'Sem motorista padrão')}</select></label>`,
    f => ({operation:'VEICULO_SALVAR', previousPlate:plate, vehicle:{plate:f.elements.plate.value,
      type:f.elements.type.value, capacityKg:f.elements.capacity.value, defaultDriver:f.elements.driver.value}}));
}

function cargoDriverDialog(name = '') {
  cargoForm(name?'Editar motorista':'Cadastrar motorista',
    `<label>Nome do motorista<input name="driverName" value="${esc(name)}" required maxlength="100"></label>`,
    f => ({operation:'MOTORISTA_SALVAR',previousName:name,driver:{name:f.elements.driverName.value}}));
}

function cargoCompanies() {
  return FEXP.data?.assemblyCompanies || [{code:'REB',name:'Rebanho'},{code:'NUT',name:'Nutriranch'}];
}

function cargoCompanyName(code) {
  return cargoCompanies().find(company => company.code === code)?.name || '';
}

function cargoRouteUnits(m) {
  return FEXP.data.routing.units.filter(unit => !m.company || unit.company === m.company);
}

function cargoUnitDialog(id = '') {
  const u = CARGO_SETTINGS.data.routing.units.find(x => x.id===id) || {};
  cargoForm(id?'Editar unidade':'Cadastrar unidade', `
    <label>Empresa da unidade<select name="company" required>${cargoOptions(cargoCompanies(),u.company,'Escolha a empresa','code')}</select></label>
    <label>Nome da unidade<input name="unitName" value="${esc(u.name || '')}" required maxlength="100"></label>
    <label>Endereço completo<textarea name="address" required maxlength="240" rows="3"
      placeholder="Rua, número, município e UF">${esc(u.address || '')}</textarea></label>`,
    f => ({operation:'UNIDADE_SALVAR',unit:{id,company:f.elements.company.value,name:f.elements.unitName.value,address:f.elements.address.value}}));
}

function cargoPreferencesDialog() {
  const r = CARGO_SETTINGS.data.routing;
  cargoForm('Padrões do roteiro', `
    <label>Unidade padrão<select name="unit">${cargoOptions(r.units,r.defaultUnitId,'Escolher a cada roteiro','id')}</select></label>
    <label class="cargo-confirm"><input name="returnToUnit" type="checkbox" ${r.returnToUnit?'checked':''}>Sugerir retorno à unidade</label>
    <label class="cargo-confirm"><input name="groupAddresses" type="checkbox" ${r.groupAddresses?'checked':''}>Agrupar pedidos com endereço igual</label>`,
    f => ({operation:'ROTEIRIZACAO_CONFIGURAR',preferences:{defaultUnitId:f.elements.unit.value,
      returnToUnit:f.elements.returnToUnit.checked,groupAddresses:f.elements.groupAddresses.checked}}));
}

const CARGO_OPEN='Em aberto', CARGO_PENDING='Aguardando roteirização', CARGO_FINAL='Finalizada';

function cargoIncidentLines(m) {
  return (m.overweightOccurrences||[]).map(o=>[
    cargoDate(o.at),o.by,
    o.knownWeightKg==null?'':'Peso '+cargoKg(o.knownWeightKg),
    o.capacityKg==null?'':'Limite '+cargoKg(o.capacityKg),
    o.excessKg==null?'':'Excedente '+cargoKg(o.excessKg),
    o.reason?'Justificativa: '+o.reason:''
  ].filter(Boolean).join(' · '));
}

function cargoStatus(m) {
  const tone=m.status===CARGO_FINAL?'green':m.status===CARGO_PENDING?'orange':'yellow';
  const lines=cargoIncidentLines(m);
  return `<span class="cargo-state-line"><span class="cargo-state"><i class="cargo-state-dot ${tone}" aria-hidden="true"></i>${esc(m.status)}</span>${
    lines.length?`<details class="cargo-incident"><summary title="${esc('Excesso de peso · '+lines.at(-1))}" aria-label="Consultar ocorrência de excesso de peso"><i class="cargo-state-dot red" aria-hidden="true"></i></summary>
      <div class="cargo-incident-info"><strong>Excesso de peso registrado</strong><ul>${lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul></div></details>`:''
  }</span>`;
}

const CARGO_ROUTE = {draft:null, editing:'', map:null, mapBox:null, markers:[], polylines:[], generation:0, timer:null, loader:null};

function cargoRouteOpen(id, edit = false) {
  const m=FEXP.data.montages.find(item=>item.id===id);
  if(!m||m.status===CARGO_OPEN)return;
  FEXP.montage=id;
  FEXP.tab=m.status===CARGO_FINAL?'finished':'routing';
  FEXP.routeExpanded=id;
  CARGO_ROUTE.editing = edit ? id : '';
  formationShow();
}

function cargoRouteDraft(m) {
  const settings = FEXP.data.routing;
  const saved = m.route;
  const readOnly = !canLog('formation','edit') || (m.status===CARGO_FINAL && CARGO_ROUTE.editing!==m.id);
  if (CARGO_ROUTE.draft?.id === m.id && CARGO_ROUTE.draft.routingAt === m.routingAt
    && CARGO_ROUTE.draft.compositionAt === (m.compositionAt || '') && CARGO_ROUTE.draft.baseAt === (saved?.at || '') && CARGO_ROUTE.draft.readOnly === readOnly) return CARGO_ROUTE.draft;
  const units = cargoRouteUnits(m);
  const suggested = units.find(unit => unit.id === settings.defaultUnitId) || (m.company && units.length === 1 ? units[0] : null);
  const orders = FEXP.data.orders.filter(o => o.montageId === m.id);
  orders.sort((a,b) => (a.city || '').localeCompare(b.city || '', 'pt-BR') || a.order.localeCompare(b.order,'pt-BR',{numeric:true}));
  const initial = orders.map(o => ({keys:[o.key], address:o.deliveryAddress || ''}));
  CARGO_ROUTE.draft = {
    id:m.id,
    routingAt:m.routingAt,
    compositionAt:m.compositionAt || '',
    unitSnapshot:saved?.unit||suggested||null,
    readOnly,
    baseAt:saved?.at || '',
    unitId:saved ? saved.unit?.id || '' : suggested?.id || '',
    returnToUnit:saved?.returnToUnit ?? settings.returnToUnit,
    groupAddresses:saved?.groupAddresses ?? settings.groupAddresses,
    stops:saved ? structuredClone(saved.stops) : cargoRouteGroups(initial,settings.groupAddresses),
    dirty:false
  };
  return CARGO_ROUTE.draft;
}

function cargoRouteGroups(stops, groupAddresses) {
  const grouped = new Map();
  const result = [];
  for (const stop of stops) {
    const address = stop.address.trim();
    const key = groupAddresses && address ? normalize(address).replace(/\s+/g,' ') : '';
    if (key && grouped.has(key)) {
      grouped.get(key).keys.push(...stop.keys);
      continue;
    }
    const next = {keys:stop.keys.slice(), address};
    result.push(next);
    if (key) grouped.set(key,next);
  }
  return result;
}

function cargoRouteState(m,draft) {
  if (draft?.dirty) return {label:'Alterações não salvas',tone:'pending'};
  if (m.route?.confirmed) return {label:'Ordem confirmada',tone:'confirmed'};
  if (m.route) return {label:'Rascunho salvo',tone:'draft'};
  return {label:'Roteiro pendente',tone:'pending'};
}

function cargoRouteMissing(stops) {
  return stops.filter(stop => !String(stop.address||'').trim()).length;
}

function cargoRouteMissingLabel(count) {
  if (count === 0) return 'Endereços preenchidos';
  return `${count} ${count===1?'parada sem endereço':'paradas sem endereço'}`;
}

function cargoRouteBadge(m,draft) {
  const state = cargoRouteState(m,draft);
  return `<span class="cargo-route-badge ${state.tone}">${state.label}</span>`;
}

function cargoRouteUpdateReadiness(m,draft) {
  const status = $('#cargoRouteState'), summary = $('#cargoRouteAddressSummary');
  if (status) status.innerHTML = cargoRouteBadge(m,draft);
  if (!summary) return;
  const missing = cargoRouteMissing(draft.stops);
  summary.textContent = draft.stops.length ? cargoRouteMissingLabel(missing) : 'Sem paradas';
  summary.classList.toggle('is-pending',missing>0);
  const jump = $('#cargoRouteFirstMissing');
  if (jump) jump.hidden = missing===0;
}

function cargoRouteMarkup(m) {
  const draft = cargoRouteDraft(m);
  const units = cargoRouteUnits(m);
  const readOnly=draft.readOnly;
  return `<section class="panel cargo-route-panel">
    <header class="cargo-detail-header"><div>${cargoStatus(m)}
    <h3>Roteiro · ${esc(m.name)}</h3><p>${m.orders} pedidos · ${esc(m.vehicle?cargoVehicleLabel(m.vehicle):'Veículo pendente')} · ${esc(m.driver)}</p>
    <div class="cargo-route-state"><span id="cargoRouteState" aria-live="polite">${cargoRouteBadge(m,draft)}</span>
      ${m.route?.at?`<small>Último salvamento · ${cargoDate(m.route.at)}</small>`:''}</div></div>
    <button class="btn" id="cargoRouteBack">Recolher roteiro</button></header>
    ${readOnly?`<div class="cargo-route-settings"><p>Saída <strong>${esc(draft.unitSnapshot?.name||'—')}</strong> · ${esc(draft.unitSnapshot?.address||'')}</p>
      <p>${draft.returnToUnit?'Retorno à unidade previsto':'Trajeto termina na última parada'}</p></div>`:`<div class="cargo-route-settings">
      <label>Unidade de saída${m.company?' · '+esc(cargoCompanyName(m.company)):''}<select id="cargoRouteUnit">${cargoOptions(units,draft.unitId,'Escolha a unidade','id')}</select></label>
      <label class="cargo-confirm"><input id="cargoRouteReturn" type="checkbox" ${draft.returnToUnit?'checked':''}>Retornar à unidade</label>
      <label class="cargo-confirm"><input id="cargoRouteGroup" type="checkbox" ${draft.groupAddresses?'checked':''}>Agrupar endereços iguais</label>
      ${units.length||!logPageAllowed('settings')?'':'<button class="cargo-link" id="cargoRouteNewUnit">Cadastrar unidade de saída</button>'}
    </div>`}
    <div class="cargo-route-layout"><div>
      <div class="cargo-section-heading"><div><h3>Paradas</h3>
      <p>${readOnly?(m.route?.confirmed?'Sequência confirmada.':'Consulta da sequência atual.'):'Arraste pelo ícone ou use as setas para ordenar. Preencha os endereços ou as coordenadas se quiser traçar a rota no mapa.'}</p></div></div>
      <div class="cargo-route-readiness">
        <strong id="cargoRouteAddressSummary" aria-live="polite"></strong>
        ${readOnly?'':`<button type="button" class="cargo-link" id="cargoRouteFirstMissing" hidden>Ir para a primeira parada sem endereço</button>
          <button type="button" class="btn" id="cargoRouteSuggest">Sugerir sequência</button>
          <small id="cargoRouteSuggestStatus" role="status"></small>`}
      </div>
      <ol id="cargoRouteStops" class="cargo-route-stops"></ol>
    </div><div class="cargo-route-map-column"><h3>Google Maps</h3>
      <p id="cargoRouteMapStatus" role="status"></p><div id="cargoRouteMap" hidden aria-label="Mapa do roteiro"></div>
      <div id="cargoRouteLinks" class="cargo-actions"></div>
    </div></div>
    ${readOnly?'':`<footer class="cargo-finalize"><div><strong>${m.route?.confirmed?'Editar roteiro confirmado':'Concluir roteirização'}</strong>
      <p>${m.route?.confirmed?'A Ordem de Entregas usará a nova sequência e os endereços salvos.':'A ordem confirmada fica nos pedidos e a carga passa para Finalizadas.'}</p></div>
      <div class="cargo-actions">${m.route?.confirmed?'':'<button class="btn" id="cargoRouteDraft">Salvar rascunho</button>'}
      <button class="btn primary" id="cargoRouteConfirm">${m.route?.confirmed?'Salvar alterações':'Confirmar roteiro'}</button></div>
    </footer><p id="cargoRouteSaveStatus" role="status"></p>`}</section>`;
}

function cargoRouteRenderStops(m, draft) {
  const orders = new Map(FEXP.data.orders.map(o => [o.key,o]));
  const list = $('#cargoRouteStops');
  list.innerHTML = draft.stops.map((stop, index) => {
    const members = stop.keys.map(k => orders.get(k)).filter(Boolean);
    const labels = [...new Set(members.map(o => o.client))];
    const cities = [...new Set(members.map(o => [o.city,o.uf].filter(Boolean).join(' / ')))].filter(Boolean);
    const missing = !String(stop.address||'').trim();
    const baseAddresses = [...new Set(members.map(o=>o.deliveryAddress).filter(Boolean))];
    return `<li data-route-index="${index}" class="cargo-stop ${missing?'is-address-pending':''}">
      <header><span class="cargo-stop-number">${index+1}</span><div><strong>${esc(labels.join(' · '))}</strong>
      <small>${esc(cities.join(' · '))}</small>
      <small class="cargo-route-missing-label" ${missing?'':'hidden'}>Sem endereço informado</small>
      <div class="cargo-stop-orders">${members.map(o=>`<button type="button" class="cargo-link" data-formation-detail="${esc(o.key)}">Pedido ${esc(o.order)}</button>`).join(' ')}</div></div>
      ${draft.readOnly?'':'<span class="cargo-stop-grip" data-route-grip title="Arrastar parada" aria-hidden="true">⠿</span>'}</header>
      ${draft.readOnly?`<p>${esc(stop.address)}</p>`:`<label>Endereço da parada ${index+1} (opcional)<textarea data-route-address="${index}" rows="2" maxlength="240"
        placeholder="Rua, número, cidade e UF ou coordenadas">${esc(stop.address)}</textarea></label>
      <div class="cargo-actions">${baseAddresses.length===1 && baseAddresses[0]!==stop.address
        ?`<button type="button" class="cargo-link" data-route-source="${index}">Usar endereço da base</button>`:''}
      <button type="button" class="btn" data-route-step="${index},-1" aria-label="Subir parada ${index+1}" ${index===0?'disabled':''}>↑ Subir</button>
      <button type="button" class="btn" data-route-step="${index},1" aria-label="Descer parada ${index+1}" ${index===draft.stops.length-1?'disabled':''}>↓ Descer</button></div>`}
      </li>`;
  }).join('');
  list.querySelectorAll('[data-formation-detail]').forEach(b=>b.onclick=()=>formationDetail(b.dataset.formationDetail));
  cargoRouteUpdateReadiness(m,draft);
  if(draft.readOnly)return;
  const move = (from,to) => {
    if (to<0 || to>=draft.stops.length || from===to) return;
    const [stop] = draft.stops.splice(from,1);
    draft.stops.splice(to,0,stop);
    draft.dirty = true;
    cargoRouteRenderStops(m,draft);
    cargoRoutePreview(draft);
  };
  list.querySelectorAll('[data-route-step]').forEach(b => b.onclick = () => {
    const [i, delta] = b.dataset.routeStep.split(',').map(Number);
    move(i,i+delta);
  });
  list.querySelectorAll('[data-route-source]').forEach(button => button.onclick = () => {
    const stop = draft.stops[Number(button.dataset.routeSource)];
    stop.address = stop.keys.map(key=>orders.get(key)?.deliveryAddress).find(Boolean);
    draft.dirty = true;
    cargoRouteRenderStops(m,draft);
    cargoRoutePreview(draft);
  });
  list.querySelectorAll('[data-route-address]').forEach(input => {
    input.oninput = () => {
      draft.stops[Number(input.dataset.routeAddress)].address = input.value;
      draft.dirty = true;
      const pending = !input.value.trim(), item = input.closest('li');
      item.classList.toggle('is-address-pending',pending);
      item.querySelector('.cargo-route-missing-label').hidden = !pending;
      cargoRouteUpdateReadiness(m,draft);
    };
    input.onchange = () => cargoRoutePreview(draft);
  });
  list.querySelectorAll('[data-route-grip]').forEach(grip => {
    grip.onpointerdown = event => {
      if (event.button !== 0) return;
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      const from = Number(grip.closest('li').dataset.routeIndex);
      let to = from;
      grip.onpointermove = e => {
        const over = document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-route-index]');
        list.querySelector('.drop-target')?.classList.remove('drop-target');
        if (over && list.contains(over)) {
          to = Number(over.dataset.routeIndex);
          over.classList.add('drop-target');
        } else to = from;
      };
      const stop = () => {
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
        list.querySelector('.drop-target')?.classList.remove('drop-target');
      };
      grip.onpointerup = () => {stop();move(from,to);};
      grip.onpointercancel = stop;
    };
  });
}

function cargoRouteBind(m) {
  const d = cargoRouteDraft(m);
  $('#cargoRouteBack').onclick = () => {FEXP.routeExpanded='';CARGO_ROUTE.editing='';formationShow();};
  if(d.readOnly){
    cargoRouteRenderStops(m,d);
    cargoRoutePreview(d);
    return;
  }
  $('#cargoRouteNewUnit')?.addEventListener('click', () => cargoSettingsOpen('units'));
  $('#cargoRouteFirstMissing').onclick = () => $('#cargoRouteStops .is-address-pending [data-route-address]')?.focus();
  const suggestIfNew = () => {
    if (!m.route && !d.autoSuggested && d.unitId && cargoRouteMissing(d.stops) === 0) {
      d.autoSuggested = true;
      cargoRouteSuggest(m,d);
    }
  };
  $('#cargoRouteUnit').onchange = e => {
    const canSuggest = !d.dirty;
    d.unitId=e.target.value;
    d.dirty=true;
    cargoRouteUpdateReadiness(m,d);
    cargoRoutePreview(d);
    if (canSuggest) suggestIfNew();
  };
  $('#cargoRouteReturn').onchange = e => {d.returnToUnit=e.target.checked;d.dirty=true;cargoRouteUpdateReadiness(m,d);cargoRoutePreview(d);};
  $('#cargoRouteGroup').onchange = e => {
    d.groupAddresses = e.target.checked;
    d.stops = d.groupAddresses ? cargoRouteGroups(d.stops,true) : d.stops.flatMap(s=>s.keys.map(key=>({keys:[key],address:s.address})));
    d.dirty = true;
    cargoRouteRenderStops(m,d);
    cargoRoutePreview(d);
  };
  $('#cargoRouteDraft')?.addEventListener('click', () => cargoRouteConfirm(m,d,false));
  $('#cargoRouteConfirm').onclick = () => cargoRouteConfirm(m,d,true);
  $('#cargoRouteSuggest').onclick = () => cargoRouteSuggest(m,d);
  cargoRouteRenderStops(m,d);
  cargoRoutePreview(d);
  if (!d.dirty) suggestIfNew();
}

async function cargoRouteSuggest(m,draft) {
  const button = $('#cargoRouteSuggest'), message = $('#cargoRouteSuggestStatus');
  const unit = cargoRouteUnits(m).find(item => item.id === draft.unitId);
  const stops = cargoRouteGroups(draft.stops,draft.groupAddresses);
  const key = FEXP.data.googleMapsKey;
  if (!unit?.address || cargoRouteMissing(stops)) {
    message.textContent = 'Escolha a unidade de saída e confira os endereços para sugerir a sequência.';
    return;
  }
  if (stops.length < 2) {
    message.textContent = 'Há apenas uma parada no roteiro.';
    return;
  }
  if (stops.length > 25 || !key) {
    message.textContent = stops.length > 25
      ? 'A sugestão aceita até 25 paradas. Ajuste a sequência pelas setas.'
      : 'O Google Maps ainda precisa ser ativado para sugerir a sequência.';
    return;
  }
  const signature = () => JSON.stringify([draft.unitId,draft.returnToUnit,draft.groupAddresses,draft.stops]);
  const before = signature();
  const controls = [button,$('#cargoRouteConfirm'),$('#cargoRouteDraft')].filter(Boolean);
  controls.forEach(control=>control.disabled=true);
  message.textContent = 'Calculando a sequência…';
  try {
    await cargoMapsLoad(key);
    const {Route} = await google.maps.importLibrary('routes');
    const {routes} = await Route.computeRoutes({
      origin:cargoRouteLocation(unit.address),
      // Usar a unidade como destino permite que a API também escolha a última entrega.
      destination:cargoRouteLocation(unit.address),
      intermediates:stops.map(stop=>({location:cargoRouteLocation(stop.address)})),
      travelMode:'DRIVING',region:'br',optimizeWaypointOrder:true,
      fields:['optimizedIntermediateWaypointIndices']
    });
    if (!button.isConnected || CARGO_ROUTE.draft !== draft) return;
    if (signature() !== before) {
      message.textContent = 'As alterações foram mantidas. Clique em Sugerir sequência para recalcular.';
      return;
    }
    const indices = routes?.[0]?.optimizedIntermediateWaypointIndices;
    if (!Array.isArray(indices) || indices.length !== stops.length
      || new Set(indices).size !== indices.length || indices.some(index=>!Number.isInteger(index)||!stops[index])) {
      throw new Error('Sequência indisponível');
    }
    draft.stops = indices.map(index=>stops[index]);
    draft.dirty = true;
    cargoRouteRenderStops(m,draft);
    cargoRoutePreview(draft);
    message.textContent = 'Sequência sugerida. Você pode ajustar pelas setas.';
  } catch {
    message.textContent = 'Não foi possível sugerir a sequência. Confira os endereços ou ajuste pelas setas.';
  } finally {
    controls.forEach(control=>control.disabled=false);
  }
}

function cargoScheduleFields(schedule) {
  return `<label>Data de saída <input type="date" name="departure" value="${esc(schedule?.departure || '')}"></label>
    <label>Previsão de finalização <input type="date" name="expectedEnd" value="${esc(schedule?.expectedEnd || '')}"></label>`;
}

function cargoScheduleValues(form) {
  const departure = form.elements.departure.value;
  const expectedEnd = form.elements.expectedEnd.value;
  if (!!departure !== !!expectedEnd) throw new Error('Informe as duas datas para programar a carga.');
  if (expectedEnd < departure) throw new Error('A previsão de finalização deve ser igual ou posterior à saída.');
  return {departure, expectedEnd};
}

function cargoScheduleDialog(m) {
  const revision = FEXP.data.revision;
  cargoForm('Programação da carga · ' + m.name,
    `<p>Motorista: <strong>${esc(m.driver || 'Não informado')}</strong></p>
    <p class="cargo-help">As datas alimentam a agenda do motorista. Para retirar a programação, deixe as duas datas em branco.</p>
    ${cargoScheduleFields(m.schedule)}`,
    form => ({operation:'CARGA_AGENDA_SALVAR',target:m.id,revision,schedule:cargoScheduleValues(form)}));
}

function cargoRouteConfirm(m,draft,confirmed) {
  const editingConfirmed = m.route?.confirmed === true;
  const stops = cargoRouteGroups(draft.stops,draft.groupAddresses);
  const status = $('#cargoRouteSaveStatus');
  if (confirmed && !draft.unitId) {
    status.textContent = 'Escolha a unidade de saída para confirmar o roteiro.';
    return;
  }
  status.textContent = '';
  const label = editingConfirmed?'Salvar alterações':confirmed?'Confirmar roteiro':'Salvar rascunho';
  const dialog = cargoForm(label,
    `${cargoStatus(m)}<p><strong>${esc(m.name)}</strong> · ${stops.length} paradas · ${m.orders} pedidos</p>
    <p>${confirmed?'A ordem abaixo será gravada nos pedidos.':'Você poderá continuar editando os endereços e a sequência.'}</p>
    ${confirmed&&!editingConfirmed?`<p class="cargo-help">Se as datas já estiverem definidas, preencha as duas para programar o motorista. Você também pode informar depois em Finalizadas.</p>${cargoScheduleFields(m.schedule)}`:''}
    <ol>${stops.map(s=>`<li>${esc(s.address || 'Sem endereço informado')} · ${s.keys.length} pedido(s)</li>`).join('')}</ol>
    ${confirmed&&!editingConfirmed&&m.overCapacity?`<p>A carga excede a capacidade do veículo. A ocorrência ficará no histórico.</p>
      <label>Justificativa da liberação (opcional)<textarea name="overweightReason" maxlength="500" rows="3"></textarea></label>`:''}`,
    form => ({operation:'ROTEIRO_SALVAR',target:m.id,route:{unitId:draft.unitId,returnToUnit:draft.returnToUnit,
      groupAddresses:draft.groupAddresses,stops,confirmed,editingConfirmed,baseAt:draft.baseAt,routingAt:draft.routingAt,
      overweightReason:form.elements.overweightReason?.value || '',
      ...(confirmed&&!editingConfirmed?{schedule:cargoScheduleValues(form)}:{})}}));
  dialog.querySelector('button[type=submit]').textContent = label;
}

function cargoRoutePoints(draft) {
  const unit = draft.readOnly ? draft.unitSnapshot : FEXP.data.routing.units.find(u => u.id===draft.unitId);
  const stops = cargoRouteGroups(draft.stops,draft.groupAddresses);
  if (!unit || !stops.length || stops.some(s=>!s.address)) return null;
  const points = [{address:unit.address,label:'Saída'},...stops.map((s,i)=>({address:s.address,label:String(i+1)}))];
  if (draft.returnToUnit) points.push({address:unit.address,label:'Retorno'});
  return points;
}

function cargoRouteSegments(points, legsPerSegment) {
  const segments = [];
  for (let i=0;i<points.length-1;i+=legsPerSegment) segments.push(points.slice(i,i+legsPerSegment+1));
  return segments;
}

function cargoRouteLink(segment) {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api','1');
  url.searchParams.set('travelmode','driving');
  url.searchParams.set('origin',segment[0].address);
  url.searchParams.set('destination',segment.at(-1).address);
  if (segment.length>2) url.searchParams.set('waypoints',segment.slice(1,-1).map(p=>p.address).join('|'));
  return url.href;
}

function cargoRoutePreview(draft) {
  const message = $('#cargoRouteMapStatus'), box = $('#cargoRouteMap'), links = $('#cargoRouteLinks');
  if (!box) return;
  const sequence = ++CARGO_ROUTE.generation;
  clearTimeout(CARGO_ROUTE.timer);
  const points = cargoRoutePoints(draft);
  const segments = points ? cargoRouteSegments(points,4) : [];
  links.innerHTML = segments.map((segment,i)=>`<a class="btn" target="_blank" rel="noopener noreferrer" href="${esc(cargoRouteLink(segment))}">
    ${segments.length>1?'Abrir trecho '+(i+1):'Abrir no Google Maps'} ↗</a>`).join('');
  const key = FEXP.data.googleMapsKey;
  if (!points) {
    box.hidden = true;
    message.textContent = 'O mapa precisa da unidade de saída e dos endereços de todas as paradas. Você pode confirmar a sequência sem preencher os endereços.';
    return;
  }
  if (!key) {
    box.hidden = true;
    message.textContent = 'Mapa na Central aguardando ativação. O roteiro pode ser salvo e aberto no Google Maps.';
    return;
  }
  box.hidden = false;
  message.textContent = 'Calculando trajeto…';
  CARGO_ROUTE.timer = setTimeout(() => cargoRouteDraw(points,key,box,message,sequence),500);
}

function cargoMapsLoad(key) {
  if (window.google?.maps?.importLibrary) return Promise.resolve();
  if (CARGO_ROUTE.loader) return CARGO_ROUTE.loader;
  CARGO_ROUTE.loader = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    const finish = error => {
      clearTimeout(timeout);
      if (error) {
        script.remove();
        reject(new Error('Não foi possível carregar o Google Maps. Confira a ativação da chave.'));
      } else resolve();
    };
    const timeout = setTimeout(() => finish(true),15000);
    window.cargoGoogleMapsReady = () => finish(false);
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    for (const [k,v] of Object.entries({key,loading:'async',callback:'cargoGoogleMapsReady',v:'weekly',language:'pt-BR',region:'BR',auth_referrer_policy:'origin'})) {
      url.searchParams.set(k,v);
    }
    script.src = url.href;
    script.async = true;
    script.onerror = () => finish(true);
    document.head.append(script);
  }).catch(error => {CARGO_ROUTE.loader=null;throw error;});
  return CARGO_ROUTE.loader;
}

function cargoRouteLocation(address) {
  const match = address.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return address;
  const lat = Number(match[1]), lng = Number(match[2]);
  return Math.abs(lat)<=90 && Math.abs(lng)<=180 ? {lat,lng} : address;
}

async function cargoRouteDraw(points,key,box,message,sequence) {
  const current = () => sequence===CARGO_ROUTE.generation && box.isConnected;
  try {
    await cargoMapsLoad(key);
    if (!current()) return;
    const [{Map:GoogleMap},{Route}] = await Promise.all([google.maps.importLibrary('maps'),google.maps.importLibrary('routes')]);
    if (!current()) return;
    if (CARGO_ROUTE.mapBox!==box) {
      const gestureHandling = window.matchMedia('(any-pointer: fine)').matches ? 'greedy' : 'cooperative';
      CARGO_ROUTE.map = new GoogleMap(box,{center:{lat:-6.2,lng:-39.6},zoom:7,streetViewControl:false,gestureHandling});
      CARGO_ROUTE.mapBox = box;
    }
    const results = [];
    const segments = cargoRouteSegments(points,26);
    for (const segment of segments) {
      if (!current()) return;
      const {routes} = await Route.computeRoutes({
        origin:cargoRouteLocation(segment[0].address),
        destination:cargoRouteLocation(segment.at(-1).address),
        intermediates:segment.slice(1,-1).map(p=>({location:cargoRouteLocation(p.address)})),
        travelMode:'DRIVING',region:'br',fields:['path','legs','distanceMeters','durationMillis']
      });
      if (!routes?.[0]) throw new Error('Trajeto indisponível. Confira os endereços informados.');
      results.push({route:routes[0],segment});
    }
    if (!current()) return;
    CARGO_ROUTE.polylines.forEach(p=>p.setMap(null));
    CARGO_ROUTE.markers.forEach(p=>p.setMap(null));
    CARGO_ROUTE.polylines = [];
    CARGO_ROUTE.markers = [];
    const map = CARGO_ROUTE.map, bounds = new google.maps.LatLngBounds();
    let km=0, millis=0;
    const pin = (position,point) => {
      if (!position || !point) return;
      const pos = {lat:position.lat,lng:position.lng};
      if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lng)) return;
      CARGO_ROUTE.markers.push(new google.maps.Marker({map,position:pos,label:point.label==='Saída'?'S':point.label==='Retorno'?'R':point.label,title:point.label}));
    };
    results.forEach(({route,segment},i) => {
      route.path.forEach(p=>bounds.extend({lat:p.lat,lng:p.lng}));
      route.createPolylines().forEach(p=>{p.setMap(map);CARGO_ROUTE.polylines.push(p);});
      if (!i) pin(route.legs?.[0]?.startLocation,segment[0]);
      (route.legs || []).forEach((leg,j)=>pin(leg.endLocation,segment[j+1]));
      km += Number(route.distanceMeters || 0)/1000;
      millis += Number(route.durationMillis || 0);
    });
    if (!bounds.isEmpty()) map.fitBounds(bounds,36);
    const mins = Math.round(millis/60000);
    message.textContent = logN(km,1)+' km · '+(mins>=60?Math.floor(mins/60)+' h ':'')+(mins%60)+' min estimados';
  } catch (error) {
    if (!current()) return;
    message.textContent = error.message || 'Não foi possível calcular a rota no Google Maps.';
  }
}

function cargoAlertMessages(alerts = []) {
  return alerts.map(a => {
    if (a.code === 'VEICULO_NAO_DEFINIDO') return 'Veículo ainda não definido.';
    if (a.code === 'MOTORISTA_NAO_DEFINIDO') return 'Motorista ainda não definido.';
    if (a.code === 'TIPO_VEICULO_NAO_INFORMADO') return 'Tipo do veículo ainda não cadastrado.';
    if (a.code === 'PEDIDOS_COM_PENDENCIA_NA_ORIGEM') return `${a.orders} pedido(s) com pendência na base comercial. Confira antes de despachar.`;
    if (a.code === 'ORIGEM_NAO_CONFERIDA') return 'Envio feito com os pedidos salvos. A base comercial estava indisponível para conferência.';
    if (a.code === 'PLACA_FORA_DO_PADRAO') return 'Placa '+a.plate+' fora do padrão. Confira o cadastro do veículo.';
    if (a.code === 'PESO_INCOMPLETO') return `${a.orders} pedido(s) sem peso. Peso informado: ${cargoKg(a.knownWeightKg)}.`;
    if (a.code === 'CAPACIDADE_EXCEDIDA') return `Peso informado excede a capacidade em ${cargoKg(a.excessKg)}. Capacidade: ${cargoKg(a.capacityKg)}.`;
    if (a.code === 'CAPACIDADE_NAO_INFORMADA') return 'Capacidade do veículo não informada.';
    return '';
  }).filter(Boolean);
}

function cargoAlertList(alerts, title = '') {
  const lines = cargoAlertMessages(alerts);
  if (!lines.length) return '';
  return `<div class="cargo-weight-alerts">${title?`<strong>${esc(title)}</strong>`:''}
    <ul>${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul></div>`;
}

function cargoCapacityProgress(m) {
  if (!(m.capacityKg > 0)) return {percent:null,message:m.vehicleId || m.vehicle?'Cadastre a capacidade do veículo':'Selecione um veículo'};
  const pending = m.unknownOrders || 0;
  const known = m.knownWeightKg;
  const percent = m.orders > pending || !m.orders ? known / m.capacityKg * 100 : null;
  const remaining = Math.round((m.capacityKg - known) * 1000) / 1000;
  const kg = value => value > 0 && value < 0.1 ? logN(value,3)+' kg' : cargoKg(value);
  const missing = pending ? ` · ${pending} ${pending===1?'pedido sem peso':'pedidos sem peso'}` : '';
  if (remaining < 0) return {percent,message:`Excesso de ${kg(-remaining)}${missing}`};
  if (remaining === 0) return {percent,message:'Capacidade atingida'+missing};
  if (pending) return {percent,message:'Saldo pendente'+missing};
  return {percent,message:`Faltam ${kg(remaining)} para a capacidade`};
}

function cargoCapacity(m) {
  const percent = m.capacityKg ? Math.min(100,m.knownWeightKg/m.capacityKg*100) : 0;
  return `<section class="cargo-capacity ${m.overCapacity?'is-over':''}">
    <div><strong>${cargoKg(m.totalWeightKg)}</strong>
      <span>${m.capacityKg?'de '+cargoKg(m.capacityKg)+' de capacidade':'Capacidade a cadastrar'}</span></div>
    <div class="cargo-capacity-track"><i style="width:${percent}%"></i></div>
    ${cargoAlertList(m.alerts,m.status==='Finalizada'?'Alertas da finalização':'Alertas de conferência')}
    ${m.status===CARGO_OPEN?`<p><strong>${esc(cargoCapacityProgress(m).message)}</strong></p>`:
      m.remainingKg>=0&&m.remainingKg!=null?`<p>${cargoKg(m.remainingKg)} disponíveis no veículo.</p>`:''}
  </section>`;
}

function cargoPlanAge(order, today) {
  const date = order.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return -1;
  const timestamp = Date.parse(date+'T12:00:00Z');
  if (!Number.isFinite(timestamp)) return -1;
  return Math.round((Date.parse(today+'T12:00:00Z')-timestamp)/86400000);
}

function cargoPlanCitySummary(city, orders, today) {
  const bands = [
    {label:'0–2 dias', max:2, count:0},
    {label:'3–7 dias', max:7, count:0},
    {label:'8–14 dias', max:14, count:0},
    {label:'15 dias ou mais', max:Infinity, count:0},
    {label:'Data indisponível', count:0}
  ];
  let known = 0, weight = 0;
  for (const order of orders) {
    if (Number.isFinite(order.weight) && order.weight >= 0 && !order.weightIncomplete) {
      known++;
      weight += order.weight;
    }
    const age = cargoPlanAge(order,today);
    const band = age < 0 ? bands.at(-1) : bands.find(item => age <= item.max);
    band.count++;
  }
  return `<section class="cargo-priority-summary" role="status">
    <div><small>CIDADE SELECIONADA</small><h3>${esc(city.city)}${city.uf?' · '+esc(city.uf):''}</h3>
      <p>${logN(orders.length)} pedidos disponíveis</p></div>
    <div><small>PESO EM ABERTO INFORMADO</small><strong>${known?esc(cargoKg(weight)):'Peso não informado'}</strong>
      <p>${logN(known)} de ${logN(orders.length)} pedidos com peso</p></div>
    <div class="cargo-priority-ages"><small>IDADE DOS PEDIDOS · A PARTIR DA DATA DO PEDIDO</small>
      <ul>${bands.filter(band=>band.count).map(band=>`<li><b>${logN(band.count)}</b> ${band.label}</li>`).join('')}</ul></div>
  </section>`;
}

function cargoMontageIssues(m) {
  const issues = [];
  if (!m.driver) issues.push(['Motorista pendente','']);
  if (!m.vehicle) issues.push(['Veículo pendente','']);
  if (m.unknownOrders) issues.push([`${m.unknownOrders} ${m.unknownOrders===1?'pedido sem peso':'pedidos sem peso'}`,'']);
  if (m.overCapacity) issues.push(['Acima da capacidade','critical']);
  return issues.length ? `<ul class="cargo-board-issues" aria-label="Pendências da montagem">${issues.map(([label,tone])=>
    `<li class="${tone}">${esc(label)}</li>`).join('')}</ul>` : '';
}

function cargoMontageSummary(m) {
  const plate = m.vehicle?.plate || m.vehicleId;
  return `<dl class="cargo-montage-meta">
    <div><dt>Motorista</dt><dd>${esc(m.driver || 'A definir')}</dd></div>
    <div><dt>Placa</dt><dd>${plate?esc(m.vehicle?cargoVehicleLabel(m.vehicle):plate):'A definir'}</dd></div>
    <div><dt>Peso / capacidade</dt><dd>${cargoKg(m.totalWeightKg ?? (m.knownWeightKg>0?m.knownWeightKg:null))}${m.unknownOrders&&m.knownWeightKg>0?' (parcial)':''}${m.capacityKg?' / '+cargoKg(m.capacityKg):''}</dd></div>
    <div><dt>Saldo do veículo</dt><dd>${esc(cargoCapacityProgress(m).message)}</dd></div>
  </dl>`;
}

function cargoMontageBoard(data) {
  const byMontage = new Map();
  for (const order of data.orders) {
    if (!order.montageId) continue;
    if (!byMontage.has(order.montageId)) byMontage.set(order.montageId, []);
    byMontage.get(order.montageId).push(order);
  }
  const open = data.montages.filter(m => m.status === CARGO_OPEN);
  const count = (items, one, many) => items.length + ' ' + (items.length === 1 ? one : many);
  return `<div class="cargo-section-heading"><div><h2>Montagens</h2>
    <p>${open.length} em aberto</p>
    ${canLog('formation','edit')?'<p class="cargo-montage-instruction">Arraste um pedido para outra montagem em aberto ou use o menu ⋯.</p>':''}</div>
    ${canLog('formation','edit')?'<button class="btn primary" id="formationCreateEmpty">Nova montagem</button>':''}</div>
    <div id="cargoMontageBoard" class="cargo-montage-board">
      ${open.map(m => {
        const orders = byMontage.get(m.id) || [];
        return `<section class="panel cargo-montage-panel" data-cargo-drop="${esc(m.id)}">
          <header><div>${cargoStatus(m)}
          <h3>${esc(m.name)}</h3><p>${m.company?esc(cargoCompanyName(m.company))+' · ':''}${count(orders,'pedido','pedidos')}</p></div>
          <button type="button" class="btn" data-formation-montage="${esc(m.id)}">Abrir montagem</button></header>
          ${cargoMontageIssues(m)}
          ${cargoMontageSummary(m)}
          <div class="cargo-montage-orders">
          ${orders.map(o => {
            const movable=canLog('formation','edit')&&!o.blocked;
            const location = [o.city,o.uf].filter(Boolean).join(' / ');
            return `<article class="cargo-montage-order" ${movable?`draggable="true" data-cargo-drag="${esc(o.key)}"`:''}>
              <div><strong>Pedido ${esc(o.order)}</strong><p>${esc(o.client)}</p>
              ${location?`<small>${esc(location)}</small>`:''}
              ${o.sourceIssue?`<small class="cargo-alert">${esc(o.sourceIssue)}</small>`:''}</div>
              <details class="cargo-montage-order-menu" name="cargo-montage-order-menu">
                <summary aria-label="Opções do pedido ${esc(o.order)}">⋯</summary>
                <div class="cargo-montage-order-actions">
                  ${movable?`<button type="button" class="cargo-link" data-cargo-move="${esc(o.key)}">Mover para…</button>`:''}
                  <button type="button" class="cargo-link" data-formation-detail="${esc(o.key)}">Detalhes do pedido</button>
                </div>
              </details></article>`;
          }).join('') || '<p class="cargo-montage-empty">Nenhum pedido nesta montagem.</p>'}
          </div></section>`;
      }).join('') || '<section class="panel cargo-empty">Nenhuma montagem iniciada.</section>'}
    </div>`;
}

function cargoMoveDestinations(order, montages) {
  if (!order || order.blocked) return [];
  const origin = montages.find(m => m.id === order.montageId);
  if (!origin || origin.status !== CARGO_OPEN) return [];
  return montages.filter(m => m.id !== origin.id && m.status === CARGO_OPEN);
}

function cargoMoveOrder(key, targetId = '') {
  if (FEXP.busy || document.querySelector('.formation-dialog[open]')) return;
  const {orders, montages, revision, sourceVersion} = FEXP.data;
  const order = orders.find(item => item.key === key);
  const targets = cargoMoveDestinations(order, montages);
  if (!targets.length) {
    formationNotice('Nenhuma outra montagem em aberto para receber este pedido.');
    return;
  }
  if (targetId && !targets.some(m => m.id === targetId)) return;
  const origin = montages.find(m => m.id === order.montageId);
  const requestId = crypto.randomUUID().replace(/-/g,'');
  const dialog = formationDialog('Mover pedido ' + order.order, `
    <p>${esc(order.client)} · Origem: <strong>${esc(origin.name)}</strong></p>
    <form class="cargo-form">
      <fieldset class="cargo-move-targets"><legend>Escolha a montagem de destino</legend>
        ${targets.map(m => `<label class="cargo-move-target">
          <input type="radio" name="target" value="${esc(m.id)}" ${m.id===targetId?'checked':''} required>
          <span><strong>${esc(m.name)}</strong> · ${m.orders} ${m.orders===1?'pedido':'pedidos'}
          <span class="cargo-move-meta">${esc(m.driver || 'Motorista a definir')} · ${esc(m.vehicle?.plate || m.vehicleId || 'Placa a definir')}</span>
          </span></label>`).join('')}
      </fieldset>
      <p role="status" class="cargo-form-status"></p>
      <footer><button type="submit" class="btn primary">Confirmar transferência</button></footer>
    </form>`);
  dialog.querySelector('form').onsubmit = event => {
    event.preventDefault();
    formationSave({operation:'TRANSFERIR',keys:[key],ordersAtConfirmation:formationOrderContext([order]),target:event.currentTarget.elements.target.value,
      confirmed:true,revision,sourceVersion},dialog,dialog.querySelector('[role=status]'),requestId);
  };
}

function cargoBindMontageBoard(board) {
  let order = null;
  let highlighted = null;
  const highlight = panel => {
    if (highlighted === panel) return;
    highlighted?.classList.remove('drop-target');
    highlighted = panel;
    highlighted?.classList.add('drop-target');
  };
  const finishDrag = () => {
    order = null;
    highlight(null);
    board.classList.remove('is-dragging');
  };
  const destinationAt = event => {
    const panel = event.target.closest('[data-cargo-drop]');
    return panel && order && panel.dataset.cargoDrop !== order.montageId ? panel : null;
  };
  board.addEventListener('click', event => {
    const button = event.target.closest('[data-cargo-move]');
    if (!button) return;
    button.closest('details').open = false;
    cargoMoveOrder(button.dataset.cargoMove);
  });
  board.addEventListener('dragstart', event => {
    const card = event.target.closest('[data-cargo-drag]');
    if (!card) return;
    order = FEXP.data.orders.find(o => o.key === card.dataset.cargoDrag);
    if (FEXP.busy || !cargoMoveDestinations(order,FEXP.data.montages).length) {
      event.preventDefault();
      order = null;
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain','Pedido da montagem');
    board.classList.add('is-dragging');
  });
  board.addEventListener('dragover', event => {
    const panel = destinationAt(event);
    highlight(panel);
    if (!panel) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  });
  board.addEventListener('dragleave', event => {
    if (highlighted && !highlighted.contains(event.relatedTarget)) highlight(null);
  });
  board.addEventListener('drop', event => {
    const panel = destinationAt(event);
    if (!panel) return;
    event.preventDefault();
    const key = order.key;
    finishDrag();
    cargoMoveOrder(key, panel.dataset.cargoDrop);
  });
  board.addEventListener('dragend', finishDrag);
}

function cargoMontageDetail(m) {
  const closed=m.status!==CARGO_OPEN, editable=!closed&&canLog('formation','edit');
  const members = FEXP.data.orders.filter(o => o.montageId===m.id);
  const fleet = FEXP.data.fleet || {vehicles:[],drivers:[]};
  const vehicles = fleet.vehicles.slice(), drivers = fleet.drivers.slice();
  if (m.vehicle && !vehicles.some(v=>v.plate===m.vehicleId)) vehicles.push(m.vehicle);
  if (m.driver && !drivers.some(d=>d.name===m.driver)) drivers.push({name:m.driver});
  const products = formationAggregate(members).products;
  return `<section class="panel cargo-montage-detail">
    <header class="cargo-detail-header"><div>${cargoStatus(m)}
      <h2>${esc(m.name)}</h2><p>${m.company?esc(cargoCompanyName(m.company))+' · ':''}${m.orders} pedidos · ${m.clients} clientes · ${m.cities} cidades${m.volumes==null?'':' · '+cargoVolumes(m.volumes)+' volumes'}</p></div>
      <div class="cargo-actions">${closed
        ? '<button class="btn" id="cargoReopen">Reabrir montagem</button><button class="btn primary" id="cargoOpenRoute">Roteirizar carga</button>'
        : !editable?'':`${m.company?'':'<button class="cargo-link" id="formationRename">Renomear</button>'}<button class="btn primary" id="formationReturnPlan">Adicionar pedidos</button>`}</div></header>
    ${editable?'':'<p class="cargo-help">Consulta da montagem</p>'}
    <div class="cargo-steps"><span>1. Pedidos</span><span>2. Veículo e motorista</span><span>3. Roteirização</span><span>4. Finalização</span></div>
    <section class="cargo-dispatch"><div class="cargo-section-heading"><h3>Veículo e motorista</h3></div>
      ${!editable ? `<p><strong>${esc(m.vehicle?cargoVehicleLabel(m.vehicle):'Veículo não informado')}</strong></p>
        <p>Motorista: ${esc(m.driver)}</p><small>${esc(m.status)} · ${cargoDate(m.statusAt)}</small>`
      : `<form id="cargoDispatchForm">
        <label>Veículo<select name="vehicle" required>${cargoOptions(vehicles,m.vehicleId,'Escolha a placa e o tipo','plate')}</select>
          <small data-selected-label="vehicle">${esc(m.vehicle?cargoVehicleLabel(m.vehicle):'')}</small></label>
        <label>Motorista<select name="driver" required>${cargoOptions(drivers,m.driver,'Escolha o motorista')}</select>
          <small data-selected-label="driver">${esc(m.driver)}</small></label>
        <button class="btn" type="submit">Salvar veículo e motorista</button></form>`}
    </section>
    ${cargoCapacity(m)}
    <div class="cargo-section-heading"><h3>Pedidos desta montagem</h3>${!editable?'':'<button class="btn" id="cargoWeights">Informar pesos</button>'}</div>
    ${editable&&FEXP.assemblySelected.size?`<div class="cargo-selected-actions"><strong>${FEXP.assemblySelected.size} selecionados</strong>
      <button class="btn" id="formationTransfer">Transferir</button><button class="btn" id="formationRemove">Retirar da montagem</button></div>`:''}
    ${formationTable(members,FEXP.assemblySelected,true)}
    <details class="cargo-products"><summary>Produtos consolidados · ${products.length} produtos</summary>${formationProducts(products)}</details>
    ${!editable?'':`<footer class="cargo-finalize">${closed ? `<div><strong>${m.route?.confirmed?'Roteiro confirmado':'Montagem finalizada'}</strong>
      <p>${m.route?.confirmed?`${m.route.stops.length} paradas · Confirmado por ${esc(m.route.by)} em ${cargoDate(m.route.at)}`:'Confira a sequência das paradas.'}</p></div>`
      : `<div><strong>Conferir e enviar para roteirização</strong><p>${m.canFinalize
        ? (m.alerts?.length?'Os alertas serão registrados no histórico ao enviar a montagem.':'Tudo pronto para roteirizar.')
        : esc(m.finishReasons.join(' · '))}</p></div>
        <button class="btn primary" id="cargoFinish" ${m.canFinalize?'':'disabled'}>Enviar para roteirização</button>`}</footer>`}
    </section>`;
}

function cargoDate(date) {
  return new Date(date).toLocaleString('pt-BR',{timeZone:'America/Fortaleza'});
}

function cargoFinalizedInPeriod(m, period, start, end, today=transportToday()) {
  if(!m.finalizedAt)return false;
  const day=transportToday(new Date(m.finalizedAt));
  if(period==='custom')return (!start||day>=start)&&(!end||day<=end);
  let first;
  if(period==='7'||period==='15') first=transportDayShift(today,1-Number(period));
  else {
    const [year,month,date]=today.split('-').map(Number);
    const previous=new Date(Date.UTC(year,month-1-({month:1,'3months':3,'6months':6}[period]||1),1));
    const lastDay=new Date(Date.UTC(previous.getUTCFullYear(),previous.getUTCMonth()+1,0)).getUTCDate();
    previous.setUTCDate(Math.min(date,lastDay));
    first=previous.toISOString().slice(0,10);
  }
  return day>=first&&day<=today;
}

function cargoDeliveryOrderData(m, orders) {
  if (m.status !== CARGO_FINAL || !m.route?.confirmed || !m.route.stops?.length) return null;
  const byKey = new Map(orders.filter(order => order.montageId === m.id).map(order => [order.key,order]));
  const seen = new Set();
  const rows = m.route.stops.flatMap((stop, index) => stop.keys.map(key => {
    const order = byKey.get(key);
    if (!order || seen.has(key)) return null;
    seen.add(key);
    return {
      stop: index + 1,
      order: order.order,
      client: order.client,
      seller: order.deliverySeller,
      city: [order.city,order.uf].filter(Boolean).join(' / '),
      address: stop.address,
      weight: !order.weightIncomplete && Number.isFinite(order.weight) && order.weight >= 0 ? order.weight : null,
      volumes: Number.isFinite(order.volumes) && order.volumes >= 0 ? order.volumes : null
    };
  }));
  if (rows.some(row => row === null) || rows.length !== m.orders || seen.size !== byKey.size) return null;
  const cities = [...new Set(rows.map(row => row.city).filter(Boolean))];
  const confirmedAt = new Date(m.finalizedAt || m.route.at);
  return {
    name: m.name,
    origin: m.route.unit?.name || cargoCompanyName(m.company),
    route: cities.join(' → '),
    plate: m.vehicle?.plate || m.vehicleId,
    driver: m.driver,
    date: Number.isFinite(confirmedAt.getTime()) ? transportDate(transportToday(confirmedAt)) : '',
    stops: m.route.stops.length,
    rows,
    weight: rows.reduce((sum,row) => sum + (row.weight ?? 0), 0),
    unknownWeight: rows.filter(row => row.weight === null).length
  };
}

const CARGO_PRINT_LOGO = 'https://cdn.jsdelivr.net/gh/analistacomercialrbn/dashboardlojas@d5fb43eaa176dbc3a68d0487c42153be84833d26/supervisao-web/assets/rebanho-horizontal-azul.png';

function cargoDeliveryOrderHtml(order) {
  const field = (label, value) => `<div><dt>${label}</dt><dd>${esc(value || 'Não informado')}</dd></div>`;
  const weight = order.unknownWeight === order.rows.length ? 'Não informado' : logN(order.weight / 1000,3)+' t';
  const title = 'Ordem de Entregas · '+order.name;
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(title)}</title><style>
      @page{size:A4;margin:13mm}
      *{box-sizing:border-box}body{font:13px/1.35 system-ui,sans-serif;color:#152542;margin:0}
      main{max-width:184mm;margin:0 auto;padding:0 0 12px}header{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:3px solid #243f78;padding-bottom:12px;margin-bottom:14px;break-inside:avoid}
      .print-logo{display:block;width:min(155px,100%);height:38px;object-fit:contain;object-position:left center}.print-truck{width:clamp(95px,26vw,180px);height:auto;flex:none}
      header small{color:#243f78;font-weight:750;letter-spacing:.12em}h1{margin:4px 0;font-size:27px}
      header p{margin:0;font-weight:650}dl{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:0 0 12px}
      dl div,.summary div{min-width:0;border:1px solid #97a9cb;padding:8px 10px;break-inside:avoid}
      dt,.summary span{color:#294475;font-weight:700}dd{margin:2px 0 0;overflow-wrap:anywhere}
      .route{grid-column:1/-1}.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px}
      .summary strong{display:block;font-size:16px;margin-top:4px}.summary .km{min-height:53px}
      table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid #9dacca;text-align:left;padding:7px 6px;vertical-align:top;overflow-wrap:anywhere}
      th{background:#e1e9f7;color:#152d60;font-size:12px}thead{display:table-header-group}tr{break-inside:avoid}
      td:nth-last-child(-n+2),th:nth-last-child(-n+2){text-align:right}td small{display:block;color:#3b4c69;margin-top:3px}
      .notes{font-size:12px;color:#3b4c69}.actions{padding:12px 0}.actions button{font:inherit;font-weight:650;background:#243f78;color:#fff;border:0;border-radius:6px;padding:9px 14px;cursor:pointer}
      .table-wrap{overflow:auto}table{min-width:610px}
      @media screen{main{padding:12px}}
      @media screen and (max-width:520px){.summary{grid-template-columns:repeat(2,1fr)}}
      @media print{.actions{display:none}table{min-width:0}.table-wrap{overflow:visible}}
    </style><body><main>
    <div class="actions"><button type="button" id="deliveryOrderPrint">Imprimir / salvar PDF</button></div>
    <header><div><img class="print-logo" src="${CARGO_PRINT_LOGO}" alt="Rebanho">
      <h1>Ordem de Entregas</h1><p>Montagem ${esc(order.name)}</p></div>
      <svg class="print-truck" viewBox="0 0 188 82" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
        <path fill="#243f78" d="M6 15h116v46H6zM126 31h32l20 19v11h-52z"/>
        <path fill="#c2d3ee" d="M132 36h23l13 13h-36z"/>
        <path fill="#7294c4" d="M13 24h101v4H13zm0 28h101v4H13z"/>
        <path fill="#243f78" d="M2 59h180v7H2z"/>
        <circle cx="31" cy="67" r="10" fill="#152542"/><circle cx="104" cy="67" r="10" fill="#152542"/>
        <circle cx="154" cy="67" r="10" fill="#152542"/>
        <path fill="#dce7f7" d="M29 65h4v4h-4zm73 0h4v4h-4zm50 0h4v4h-4z"/>
      </svg></header>
    <dl>${field('Origem',order.origin)}${field('Data da ordem',order.date)}
      ${field('Veículo',order.plate)}${field('Motorista',order.driver)}
      <div class="route"><dt>Rota</dt><dd>${esc(order.route || 'Consulte a sequência de destinos abaixo.')}</dd></div></dl>
    <section class="summary" aria-label="Resumo da ordem"><div><span>Paradas de entrega</span><strong>${order.stops}</strong></div>
      <div><span>Peso total</span><strong>${weight}</strong>${order.unknownWeight&&order.unknownWeight<order.rows.length?'<small>Parcial</small>':''}</div>
      <div class="km"><span>KM inicial</span></div><div class="km"><span>KM final</span></div></section>
    <div class="table-wrap"><table aria-label="Entregas na sequência confirmada">
      <colgroup><col style="width:8%"><col style="width:22%"><col style="width:15%"><col style="width:33%"><col style="width:10%"><col style="width:12%"></colgroup>
      <thead><tr><th scope="col">Parada</th><th scope="col">Cliente / pedido</th><th scope="col">Vendedor</th><th scope="col">Destino</th><th scope="col">Volumes</th><th scope="col">Peso (kg)</th></tr></thead>
      <tbody>${order.rows.map(row => `<tr><td>${row.stop}</td><td><strong>${esc(row.client || 'Não informado')}</strong><small>Pedido ${esc(row.order)}</small></td>
        <td>${esc(row.seller || '—')}</td><td>${esc(row.city || '—')}<small>${esc(row.address)}</small></td>
        <td>${cargoVolumes(row.volumes)}</td><td>${row.weight === null ? '—' : logN(row.weight,3)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="notes">${order.rows.length} pedidos na sequência do roteiro confirmado. Campos com “—” estão sem informação na Central.</p>
    </main></body></html>`;
}

function cargoOpenDeliveryOrder(id) {
  const montage = FEXP.data.montages.find(item => item.id === id);
  const order = montage && cargoDeliveryOrderData(montage,FEXP.data.orders);
  if (!order) {
    formationNotice('Não foi possível montar a ordem. Atualize a tela e confira se todos os pedidos estão no roteiro confirmado.');
    return;
  }
  const preview = window.open('', '_blank');
  if (!preview) {
    formationNotice('Permita a abertura de uma nova aba para emitir a Ordem de Entregas.');
    return;
  }
  preview.opener = null;
  preview.document.open();
  preview.document.write(cargoDeliveryOrderHtml(order));
  preview.document.close();
  preview.document.getElementById('deliveryOrderPrint').addEventListener('click', async () => {
    await preview.document.querySelector('.print-logo').decode().catch(() => {});
    preview.print();
  });
}

function cargoRouteQueue(d, finished) {
  const period=FEXP.finalPeriod||'month', start=FEXP.finalStart||'',end=FEXP.finalEnd||'';
  const today=transportToday();
  const candidates=d.montages.filter(m=>finished?
    m.status===CARGO_FINAL&&cargoFinalizedInPeriod(m,period,start,end,today):m.status===CARGO_PENDING);
  const stamp=finished?'finalizedAt':'routingAt', editDelivery=finished&&canLog('formation','edit');
  const stopCounts = new Map();
  for (const order of d.orders) {
    if (!order.montageId) continue;
    const counts = stopCounts.get(order.montageId) || {total:0,missing:0};
    counts.total++;
    if (!String(order.deliveryStop?.address||'').trim()) counts.missing++;
    stopCounts.set(order.montageId,counts);
  }
  candidates.sort((a,b)=>String(b[stamp]).localeCompare(String(a[stamp])));
  return `<section class="cargo-queue"><h2>${finished?'Montagens finalizadas':'Fila de roteirização'}</h2>
    ${finished?`<div class="panel cargo-period"><label>Data de finalização <select id="cargoFinalPeriod">${biOptions({
      '7':'Últimos 7 dias','15':'Últimos 15 dias',month:'Último mês','3months':'Últimos 3 meses','6months':'Últimos 6 meses',custom:'Período personalizado'
    },period)}</select></label>${period==='custom'?`<label>De <input id="cargoFinalStart" type="date" value="${esc(start)}"></label>
      <label>Até <input id="cargoFinalEnd" type="date" value="${esc(end)}"></label>`:''}
      ${editDelivery&&candidates.length?`<button type="button" class="btn" id="cargoBulkDelivery" disabled>Atualizar data das selecionadas</button>`:''}</div>`:''}
    ${candidates.map(m=>{
      const expanded=FEXP.routeExpanded===m.id;
      const counts=stopCounts.get(m.id);
      const missing=m.route?.stops?cargoRouteMissing(m.route.stops):counts?.total===m.orders?counts.missing:null;
      const editable=canLog('formation','edit'), confirmed=Boolean(m.route?.confirmed);
      const routeEdit=editDelivery&&confirmed&&(!expanded||CARGO_ROUTE.editing!==m.id);
      const hasManage=finished||editable;
      const field=(label,value)=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`;
      return `<article class="panel cargo-queue-card cargo-queue-card-v3">
        <header class="cargo-queue-summary">
          <div class="cargo-queue-identity">
            ${editDelivery?`<label class="cargo-queue-select"><input type="checkbox" data-cargo-delivery-select="${esc(m.id)}" aria-label="Selecionar ${esc(m.name)} para alteração em lote"></label>`:''}
            <div><div class="cargo-queue-title"><h3>${esc(m.name)}</h3>${cargoStatus(m)}</div>
              <p class="cargo-queue-count">${orderCount(m.orders)}${m.weight==null?'':' · '+logN(m.weight/1000,3)+' t'}</p></div>
          </div>
          <div class="cargo-queue-primary">
            ${expanded?'':`<button type="button" class="btn primary" data-cargo-route="${esc(m.id)}">${moduleIcon('M3 6h6l6 12h6M6 3v6M18 15v6')}${finished||!editable?'Consultar roteiro':'Roteirizar carga'}</button>`}
            ${finished&&confirmed?`<button type="button" class="btn" data-cargo-delivery-order="${esc(m.id)}">${moduleIcon('M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6z') }Emitir ordem de entregas</button>`:''}
          </div>
        </header>
        <dl class="cargo-queue-facts">
          ${field('Motorista',m.driver||'A definir')}
          ${field('Veículo',m.vehicle?.plate||m.vehicleId||'A definir')}
          ${finished?field('Saída',m.schedule?.departure?transportDate(m.schedule.departure):'Não programada')+field('Previsão de finalização',m.schedule?.expectedEnd?transportDate(m.schedule.expectedEnd):'Não programada')+field('Entrega geral da carga',m.deliveryDate?transportDate(m.deliveryDate):'Não informada'):''}
        </dl>
        <div class="cargo-queue-bottom">
          <span class="cargo-queue-stamp">${finished?'Finalizada':'Enviada para roteirização'} em ${cargoDate(m[stamp])}</span>
          ${expanded?'':`<span class="cargo-queue-route-badge">${cargoRouteBadge(m)}${missing>0?`<small class="cargo-route-missing-label">${cargoRouteMissingLabel(missing)}</small>`:''}</span>`}
        </div>
        ${hasManage?`<details class="cargo-queue-manage"><summary>${moduleIcon('M4 7h16M4 17h16M9 4v6M15 14v6')}<span>${editable?'Gerenciar carga':'Mais informações'}</span><span class="cargo-queue-manage-hint">${finished?'Roteiro, programação e entregas':'Ajustes da montagem'}</span><span class="cargo-queue-chevron" aria-hidden="true">⌄</span></summary>
          <div class="cargo-queue-manage-body">
            <div class="cargo-queue-groups">
              ${routeEdit?`<section><h4>Roteiro</h4><p>Sequência das paradas e endereços.</p><button type="button" class="btn" data-cargo-route-edit="${esc(m.id)}">Editar ordem e endereços</button></section>`:''}
              ${editDelivery&&confirmed?`<section><h4>Programação</h4><p>Saída, previsão e agenda do motorista.</p><button type="button" class="btn" data-cargo-schedule="${esc(m.id)}">${m.schedule?'Editar programação':'Programar carga'}</button></section>`:''}
              ${finished?`<section><h4>Entregas</h4><p>Datas individuais ou uma data geral.</p><button type="button" class="btn" data-cargo-order-dates="${esc(m.id)}">${editable?'Preencher datas por pedido':'Consultar datas por pedido'}</button>${editDelivery?`<button type="button" class="btn" data-cargo-delivery-edit="${esc(m.id)}">Atualizar data geral da carga</button>`:''}</section>`:''}
            </div>
            <footer class="cargo-queue-manage-footer"><small>Registrado por ${esc(finished?m.finalizedBy:m.routingBy)}</small>
              ${editable?`<div class="cargo-queue-reopen"><span>Para alterar os pedidos ou o veículo, volte à montagem.</span><button type="button" class="btn" data-cargo-reopen="${esc(m.id)}">Reabrir montagem</button></div>`:''}
            </footer>
          </div>
        </details>`:''}
        ${expanded?cargoRouteMarkup(m):''}
      </article>`;
    }).join('')||'<div class="panel cargo-empty">Nenhuma montagem neste recorte.</div>'}
  </section>`;
}

function cargoDeliveryDateDialog(ids) {
  if(!ids.length||ids.length>100){formationNotice('Selecione de 1 a 100 montagens.');return;}
  const targets=FEXP.data.montages.filter(m=>ids.includes(m.id));
  const date=targets.length===1?targets[0].deliveryDate||'':'';
  cargoForm('Atualizar data de entrega',`
    <p>${targets.length===1?esc(targets[0].name):targets.length+' montagens selecionadas'}</p>
    <label>Data de entrega <input type="date" name="deliveryDate" value="${esc(date)}" max="${transportToday()}" required></label>`,
    form=>({operation:'ENTREGA_DATA_SALVAR',montageIds:ids,deliveryDate:form.elements.deliveryDate.value}));
}

function cargoOrderDeliveryDialog(id) {
  const montage = FEXP.data.montages.find(m => m.id === id && m.status === CARGO_FINAL);
  if (!montage) return;
  const orders = FEXP.data.orders.filter(order => order.montageId === id);
  const title = 'Datas de entrega por pedido · ' + montage.name;
  const edit = canLog('formation', 'edit');
  if (!orders.length) {
    formationDialog(title, '<p>Nenhum pedido nesta montagem.</p>');
    return;
  }
  const revision = FEXP.data.revision;
  const today = transportToday();
  const rows = orders.map(order => {
    const label = `<span><strong>Pedido ${esc(order.order)}</strong><small>${esc(order.client)}</small></span>`;
    return edit
      ? `<label class="cargo-weight-input">${label}<input type="date" data-delivery-key="${esc(order.key)}"
          value="${esc(order.deliveryDate || '')}" max="${today}" aria-label="Data de entrega do pedido ${esc(order.order)}"></label>`
      : `<div class="cargo-weight-input">${label}<time>${order.deliveryDate ? transportDate(order.deliveryDate) : 'Sem data'}</time></div>`;
  }).join('');
  if (!edit) {
    formationDialog(title, rows);
    return;
  }
  const originalDates = new Map(orders.map(order => [order.key, order.deliveryDate || '']));
  cargoForm(title, `<p class="cargo-help">Preencha a data em que cada pedido foi entregue. Deixe em branco se ainda estiver pendente.</p>${rows}`, form => {
    const changes = Array.from(form.querySelectorAll('[data-delivery-key]'))
      .filter(input => input.value !== originalDates.get(input.dataset.deliveryKey))
      .map(input => [input.dataset.deliveryKey, input.value]);
    if (!changes.length) throw new Error('Altere pelo menos uma data para salvar.');
    return {operation:'ENTREGA_PEDIDOS_SALVAR',target:id,revision,dates:Object.fromEntries(changes)};
  });
}

function cargoBindWorkflow() {
  $$('[data-cargo-schedule]').forEach(button=>button.onclick=()=>{
    const montage = FEXP.data.montages.find(m=>m.id===button.dataset.cargoSchedule);
    if (montage) cargoScheduleDialog(montage);
  });
  $$('[data-cargo-order-dates]').forEach(button=>button.onclick=()=>cargoOrderDeliveryDialog(button.dataset.cargoOrderDates));
  $$('[data-cargo-delivery-edit]').forEach(button=>button.onclick=()=>cargoDeliveryDateDialog([button.dataset.cargoDeliveryEdit]));
  const bulk=$('#cargoBulkDelivery');
  if(bulk){
    const checks=$$('[data-cargo-delivery-select]');
    const selected=()=>checks.filter(input=>input.checked).map(input=>input.dataset.cargoDeliverySelect);
    checks.forEach(input=>input.onchange=()=>{bulk.disabled=!selected().length;});
    bulk.onclick=()=>cargoDeliveryDateDialog(selected());
  }
  $$('[data-cargo-route]').forEach(b=>b.onclick=()=>cargoRouteOpen(b.dataset.cargoRoute));
  $$('[data-cargo-route-edit]').forEach(b=>b.onclick=()=>cargoRouteOpen(b.dataset.cargoRouteEdit,true));
  $$('[data-cargo-delivery-order]').forEach(b=>b.onclick=()=>cargoOpenDeliveryOrder(b.dataset.cargoDeliveryOrder));
  $$('[data-cargo-reopen]').forEach(b=>b.onclick=()=>{
    FEXP.montage=b.dataset.cargoReopen;
    cargoFinishDialog(true);
  });
  $$('[data-cargo-inspect]').forEach(b=>b.onclick=()=>{
    const m=FEXP.data.montages.find(item=>item.id===b.dataset.cargoInspect);
    if(!m)return;
    if(m.status===CARGO_OPEN){
      FEXP.montage=m.id;
      FEXP.assemblySelected.clear();
      FEXP.tab='montages';
      FEXP.montageDetail=true;
      formationShow();
    }else{
      if(m.status===CARGO_FINAL){
        FEXP.finalPeriod='custom';
        FEXP.finalStart=FEXP.finalEnd=transportToday(new Date(m.finalizedAt));
      }
      cargoRouteOpen(m.id);
    }
  });
  $$('[data-cargo-audit]').forEach(b=>b.onclick=async()=>{
    const result=b.nextElementSibling;
    b.disabled=true;
    result.textContent='Consultando movimentações…';
    try {
      const response=await formationApi({action:'montageHistory',target:b.dataset.cargoAudit});
      result.innerHTML=cargoHistoryEvents({montages:FEXP.data.montages,events:response.events});
      b.hidden=true;
    }catch(error){
      result.textContent=error.message;
    }finally{
      b.disabled=false;
    }
  });
  for(const [id,property] of [['cargoFinalPeriod','finalPeriod'],['cargoFinalStart','finalStart'],['cargoFinalEnd','finalEnd']]){
    const control=$('#'+id);
    if(control)control.onchange=()=>{
      FEXP[property]=control.value;
      FEXP.routeExpanded='';
      formationShow();
    };
  }
}

function cargoHistoryEvents(d) {
  const titles = {CRIAR:'Montagem criada',ADICIONAR:'Pedidos adicionados',TRANSFERIR:'Pedidos transferidos',
    REMOVER:'Pedidos retirados',RENOMEAR:'Montagem renomeada',CONFIGURAR_CARGA:'Veículo e motorista definidos',
    PESOS_PEDIDOS:'Pesos informados',FINALIZAR:'Montagem enviada para roteirização',ENVIAR_ROTEIRO:'Montagem enviada para roteirização',REABRIR:'Montagem reaberta',
    VEICULO_SALVAR:'Cadastro de veículo atualizado',MOTORISTA_SALVAR:'Cadastro de motorista atualizado',
    UNIDADE_SALVAR:'Unidade de saída atualizada',ROTEIRIZACAO_CONFIGURAR:'Padrões do roteiro atualizados',ENTREGA_DATA_SALVAR:'Data de entrega atualizada',
    ENTREGA_PEDIDOS_SALVAR:'Datas de entrega dos pedidos atualizadas',
    CARGA_AGENDA_SALVAR:'Programação da carga atualizada'};
  return `<section class="panel"><h2>Histórico de movimentações</h2><div class="cargo-history">${d.events.map(e => {
    const title = e.type==='ROTEIRO_SALVAR' ? (e.routeEdited?'Ordem e endereços editados':e.confirmed?'Roteiro confirmado':'Rascunho do roteiro salvo') : titles[e.type]||e.type;
    const names=e.montageIds?.map(id=>d.montages.find(m=>m.id===id)?.name).filter(Boolean);
    return `<article><strong>${esc(title)}</strong><p>${esc(names?.length?names.join(', '):d.montages.find(m=>m.id===e.to)?.name||'Cadastro')}
      ${e.keys.length?' · '+e.keys.length+' pedidos':''}</p><small>${cargoDate(e.at)} · ${esc(e.by)}</small>
      ${e.capacitySnapshot&&e.alerts?.length?`<p>Peso informado: ${cargoKg(e.capacitySnapshot.knownWeightKg)}
        · Capacidade: ${e.capacitySnapshot.capacityKg==null?'Não informada':cargoKg(e.capacitySnapshot.capacityKg)}</p>`:''}
      ${e.deliveryDate?`<p>Data de entrega · ${transportDate(e.deliveryDate)}</p>`:''}
      ${e.overweight?cargoStatus({status:CARGO_FINAL,overweightOccurrences:[{...e.overweight,at:e.at,by:e.by}]}):''}
      ${cargoAlertList(e.alerts,'Alertas no momento da transição')}</article>`;
  }).join('') || '<p>Nenhuma movimentação registrada.</p>'}</div></section>`;
}

function cargoHistory(d) {
  const rows=d.montages.slice().sort((a,b)=>String(b.statusAt).localeCompare(String(a.statusAt)));
  return `<section class="panel cargo-history-table"><h2>Histórico de montagens</h2>
    <p>Abra uma linha para conferir as etapas registradas.</p>
    ${rows.map(m=>`<details class="cargo-history-row"><summary>
      <strong>${esc(m.name)}</strong><span>${cargoDate(m.statusAt)}</span><span>${m.orders} pedidos</span>
      <span>${esc(m.driver||'Motorista a definir')}</span><span>${esc(m.vehicle?.plate||m.vehicleId||'Placa a definir')}</span>
      <span class="cargo-state">${esc(m.status)}<i class="cargo-state-dot ${m.status===CARGO_FINAL?'green':m.status===CARGO_PENDING?'orange':'yellow'}" aria-hidden="true"></i>
      ${m.overweightOccurrences?.length?`<i class="cargo-state-dot red" title="${esc('Excesso de peso · '+cargoIncidentLines(m).at(-1))}" aria-label="Excesso de peso registrado"></i>`:''}</span>
      </summary><div class="cargo-history-body">${cargoStatus(m)}
      <p>Criada em ${cargoDate(m.createdAt)} · ${esc(m.owner)}</p>
      ${m.routingAt?`<p>Envio para roteirização em ${cargoDate(m.routingAt)} · ${esc(m.routingBy)}</p>`:''}
      ${m.finalizedAt?`<p>Roteiro concluído em ${cargoDate(m.finalizedAt)} · ${esc(m.finalizedBy)}</p>`:''}
      <button type="button" class="btn" data-cargo-inspect="${esc(m.id)}">Consultar detalhes</button> <button type="button" class="btn" data-cargo-audit="${esc(m.id)}">Ver movimentações</button><div aria-live="polite"></div></div></details>`).join('')||'<p>Nenhuma montagem registrada.</p>'}
    </section><details class="panel cargo-history-movements"><summary>Movimentações recentes</summary>${cargoHistoryEvents(d)}</details>`;
}

function cargoPriorityCities(orders, features) {
  const places = new Map();
  for (const feature of features) {
    const {NM_MUN:city,SIGLA_UF:uf} = feature.properties;
    const name = aliasCity(city), state = normalize(uf), key = name+'|'+state;
    places.set(key,{key,city,uf:state,name,matched:true});
  }
  const all = [...places.values()], cache = new Map();
  const location = row => {
    const uf = normalize(row.uf), raw = aliasCity(row.city);
    // Correção conhecida na origem; não aplicar aproximação a nomes semelhantes.
    const city = uf==='CE' && raw==='QUIRERAMOBIM' ? 'QUIXERAMOBIM' : raw;
    const address = normalize(row.deliveryAddress || ''), cacheKey = city+'|'+uf+'|'+address;
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const eligible = all.filter(place=>!uf || place.uf===uf);
    let matches = eligible.filter(place=>place.name===city);
    // MUNICENT chega cortado em 14 caracteres. Só completar prefixos inequívocos na UF.
    if (!matches.length && city.length>=14) matches = eligible.filter(place=>place.name.startsWith(city));
    if (matches.length>1 && address) {
      const full = matches.filter(place=>address.includes(place.name));
      if (full.length===1) matches=full;
      else {
        // CEPs municipais conferidos: prefeituras de Nazaré e dos Remédios (PI).
        const cep = address.match(/\bCEP\s*[:.-]?\s*(\d{5})[- .]?(\d{3})\b/);
        const municipalCep = {64288000:'NOSSA SENHORA DE NAZARE|PI',64140000:'NOSSA SENHORA DOS REMEDIOS|PI'};
        const target = cep && municipalCep[cep[1]+cep[2]];
        const byCep = matches.filter(place=>place.key===target);
        if (byCep.length===1) matches=byCep;
      }
    }
    const place = matches.length===1 ? matches[0] : {key:city+'|'+uf,uf,city:row.city,matched:false};
    cache.set(cacheKey,place);
    return place;
  };
  const cities = new Map();
  for (const order of orders) {
    if (!order.city) continue;
    const place = location(order);
    if (!cities.has(place.key)) cities.set(place.key,{...place,orderCount:0,weightKg:0,knownWeights:0});
    const totals = cities.get(place.key);
    totals.orderCount++;
    if (!order.weightIncomplete && Number.isFinite(order.weight)) {
      totals.weightKg += order.weight;
      totals.knownWeights++;
    }
  }
  const ranked = [...cities.values()].sort((a,b) =>
    b.weightKg-a.weightKg || b.orderCount-a.orderCount || a.city.localeCompare(b.city,'pt-BR') || a.uf.localeCompare(b.uf));
  return {ranked, location};
}

function cargoPriorityWeight(city) {
  if (!city.knownWeights) return 'Sem peso';
  return logN(city.weightKg/1000,3)+' t'+(city.knownWeights<city.orderCount?' · parcial':'');
}

function cargoPriorityMarkup() {
  return `<section id="cargoPriority" class="cargo-priority">
    <div class="cargo-section-heading"><div><h3>Prioridade para montagem</h3>
      <p>Clique nas cidades com pedidos para filtrar. Os demais nomes servem de referência; aproxime o mapa para ver mais cidades.</p></div></div>
    <div class="cargo-priority-layout">
      <div><div id="cargoPriorityMap" class="log-map" aria-label="Mapa de prioridade por cidade"><p>Carregando malha municipal…</p></div>
        <div class="log-map-scale"><span>Menor peso</span><i></i><span>Maior peso</span></div></div>
      <aside aria-label="Cidades prioritárias">
        <div class="cargo-priority-side"><strong>Cidades prioritárias</strong>
          <button type="button" class="cargo-link" id="cargoPriorityClear">Todas as cidades</button></div>
        <div id="cargoPriorityCities" class="cargo-priority-cities"></div>
      </aside>
    </div>
    <p class="cargo-priority-note">A cor e a lista priorizam o peso informado dos pedidos disponíveis. Clique em uma cidade para ver os pedidos e o tempo em aberto.</p>
  </section>`;
}

function cargoPriorityDraw(box, features, cities, pick, view) {
  const locs = new Map(cities.filter(city => city.uf).map(city => [city.key,[city]]));
  const metric = rows => rows[0]?.weightKg ?? 0;
  const max = Math.max(1,...cities.map(city => city.weightKg));
  const ufs = new Set(cities.map(city => city.uf).filter(Boolean));
  const visible = features.filter(feature => !ufs.size || ufs.has(feature.properties.SIGLA_UF));
  box.innerHTML = '';
  const map = L.map(box,{zoomControl:true,attributionControl:false,minZoom:4,maxZoom:12,scrollWheelZoom:true});
  state.map = map;
  const keyOf = feature => aliasCity(feature.properties.NM_MUN)+'|'+feature.properties.SIGLA_UF;
  const layer = L.geoJSON({type:'FeatureCollection',features:visible},{
    style:feature => {
      const key = keyOf(feature), city = locs.get(key)?.[0];
      const weight = city?.weightKg ?? 0;
      const selected = key === FEXP.priorityCity;
      const t = Math.pow(Math.max(0,weight/max),.65);
      const rgb = [255,235,211].map((x,i)=>Math.round(x+([174,69,15][i]-x)*t));
      return {color:selected?'#59300f':city?'#9e633c':'#d9c6b6',weight:selected?3:city?1:.5,
        fillColor:city?.knownWeights?'rgb('+rgb.join(',')+')':'#eee8e2',fillOpacity:city ? .95 : .45};
    },
    onEachFeature:(feature, polygon) => {
      const key = keyOf(feature), city = locs.get(key)?.[0];
      if (!city) {
        polygon.bindTooltip('<b>'+esc(feature.properties.NM_MUN)+' · '+esc(feature.properties.SIGLA_UF)+'</b><br>Sem pedidos disponíveis neste recorte.',{sticky:true});
        return;
      }
      polygon.bindTooltip('<b>'+esc(city.city)+' · '+esc(city.uf)+'</b><br>'+
        cargoPriorityWeight(city)+'<br>'+orderCount(city.orderCount)+(city.orderCount===1?' disponível':' disponíveis'),{sticky:true});
      polygon.on('click',()=>pick(key));
    }
  }).addTo(map);
  const focus = L.featureGroup(layer.getLayers().filter(polygon=>locs.has(keyOf(polygon.feature))));
  if (view) map.setView(view.center,view.zoom);
  else if (focus.getBounds().isValid()) map.fitBounds(focus.getBounds(),{padding:[18,18],maxZoom:8});
  else map.setView([-7.5,-40],5);
  logMapLabels(map,layer,locs,metric,(_,rows)=>cargoPriorityWeight(rows[0]),rows=>orderCount(rows[0].orderCount),true);
  requestAnimationFrame(()=>{if(box.isConnected && state.map===map)map.invalidateSize();});
  return () => layer.setStyle(layer.options.style);
}

function cargoPriorityBind(panel, orders, view) {
  const list = panel.querySelector('#cargoPriorityCities');
  const box = panel.querySelector('#cargoPriorityMap');
  const clear = panel.querySelector('#cargoPriorityClear');
  const results = $('#cargoPlanOrders');
  const selection = $('#cargoPlanSelection');
  const today = transportToday();
  let updateMap = null;
  let model = cargoPriorityCities(orders,LOG.geo?.features || []);
  const syncCity = previousCity => {
    if (!FEXP.priorityCity || model.ranked.some(city=>city.key===FEXP.priorityCity)) return;
    const resolved = previousCity ? model.location(previousCity).key : '';
    FEXP.priorityCity = model.ranked.some(city=>city.key===resolved) ? resolved : '';
    FEXP.page = 0;
  };

  const renderOrders = () => {
    const city = model.ranked.find(item=>item.key===FEXP.priorityCity);
    const filtered = city ? orders.filter(order=>model.location(order).key===city.key) : orders;
    if (FEXP.page*30>=filtered.length) FEXP.page=0;
    results.innerHTML = (city ? cargoPlanCitySummary(city,filtered,today) : '')
      + formationTable(filtered,FEXP.selected);
    formationBindOrders(results,FEXP.selected,renderOrders);
    selection.innerHTML=canLog('formation','edit')?formationSummary(FEXP.data.orders.filter(order=>FEXP.selected.has(order.key))):'';
    formationBindPlanActions(selection,renderOrders);
    results.querySelectorAll('[data-formation-detail]').forEach(button=>button.onclick=()=>formationDetail(button.dataset.formationDetail));
    cargoBindOrderPreviews(results);
  };
  const pick = key => {
    FEXP.priorityCity = FEXP.priorityCity===key ? '' : key;
    FEXP.page = 0;
    for (const button of list.querySelectorAll('[data-cargo-city]')) {
      button.setAttribute('aria-pressed',String(button.dataset.cargoCity===FEXP.priorityCity));
    }
    clear.disabled = !FEXP.priorityCity;
    updateMap?.();
    renderOrders();
  };
  const renderCities = () => {
    list.innerHTML = model.ranked.map(city => `<button type="button" data-cargo-city="${esc(city.key)}" aria-pressed="${city.key===FEXP.priorityCity}">
      <span><strong>${esc(city.city)}${city.uf?' · '+esc(city.uf):''}</strong>${city.matched?'':'<small>Localização a conferir</small>'}</span>
      <span><strong>${cargoPriorityWeight(city)}</strong><small>${orderCount(city.orderCount)}</small></span></button>`).join('') || '<p>Nenhuma cidade no recorte.</p>';
    clear.disabled = !FEXP.priorityCity;
  };
  clear.onclick = () => pick('');
  list.onclick = event => {
    const button = event.target.closest('[data-cargo-city]');
    if (button) pick(button.dataset.cargoCity);
  };

  syncCity();
  renderCities();
  renderOrders();
  Promise.all([logGeo(),centralLeaflet()]).then(([geo]) => {
    if (!panel.isConnected) return;
    const features = geo.features || [];
    const previousCity = model.ranked.find(city=>city.key===FEXP.priorityCity);
    model = cargoPriorityCities(orders,features);
    syncCity(previousCity);
    renderCities();
    renderOrders();
    updateMap = cargoPriorityDraw(box,features,model.ranked,pick,view);
  }).catch(() => {
    if (!panel.isConnected) return;
    if (state.map?.getContainer() === box) { state.map.remove(); state.map = null; }
    box.textContent = 'Mapa indisponível. Use a lista de cidades para filtrar.';
  });
}

function formationOrderFilters() {
  return `<div class="filterbar-main">
    <label class="filter-group">Situação do pedido <select id="formationOrderStatus">${biOptions({
      '':'Em aberto · todos',PENDENTE:'Pendente',LIBERADO:'Liberado',BLOQUEADO:'Bloqueado',FECHADO:'Fechado / faturado'
    },FEXP.orderStatus||'')}</select></label>
    <label class="filter-group">Data do pedido a partir de <input type="date" id="formationOrderFrom" value="${esc(FEXP.orderFrom||'')}"></label>
    <label class="cargo-invoice-filter"><input type="checkbox" id="formationWithoutInvoice" ${FEXP.withoutInvoice?'checked':''}> Somente pedidos sem nota fiscal</label>
  </div>`;
}

function formationClosedPanel() {
  return `<section class="panel"><div id="formationClosedResults" aria-live="polite"></div></section>`;
}

async function formationLoadClosed() {
  const box=$('#formationClosedResults');
  if(!box)return;
  if(!FEXP.orderFrom){
    box.textContent='Selecione a data inicial da consulta.';
    return;
  }
  box.textContent='Consultando a base de vendas…';
  try{
    const result=await formationApi({action:'closedOrders',from:FEXP.orderFrom,query:FEXP.query,withoutInvoice:FEXP.withoutInvoice});
    const orders=result.orders;
    if(!box.isConnected)return;
    const render=()=>{
      const start=FEXP.page*30;
      box.innerHTML=`<div class="table-wrap"><table class="log-table"><thead><tr>
        <th>Pedido</th><th>Cliente</th><th>Cidade</th><th>Data do pedido</th><th>NF</th><th>Faturamento</th>
        </tr></thead><tbody>${orders.slice(start,start+30).map(o=>`<tr><td>${esc(o.order)}</td><td>${esc(o.client)}</td>
        <td>${esc([o.city,o.uf].filter(Boolean).join(' / '))}</td><td>${esc(transportDate(o.date))}</td>
        <td>${esc(o.invoices.join(' / ')||'—')}</td><td>${esc(transportDate(o.billingDate))}</td></tr>`).join('')
        ||'<tr><td colspan="6">Nenhum pedido fechado neste recorte.</td></tr>'}</tbody></table></div>
        <div class="cargo-pagination"><button class="btn" id="formationClosedPrev" ${start?'':'disabled'}>Anterior</button>
        <span>${orders.length?start+1:0}–${Math.min(start+30,orders.length)} de ${result.total}</span>
        <button class="btn" id="formationClosedNext" ${start+30>=orders.length?'disabled':''}>Próxima</button></div>
        ${result.total>orders.length?'<p>Exibindo os 1.000 mais recentes. Refine a data ou a busca para ver outros pedidos.</p>':''}`;
      $('#formationClosedPrev',box).onclick=()=>{FEXP.page--;render();};
      $('#formationClosedNext',box).onclick=()=>{FEXP.page++;render();};
    };
    FEXP.page=0;
    render();
  }catch(error){
    if(box.isConnected)box.textContent=error.message;
  }
}

function formationShow({keepFilters=false}={}) {
  if (state.module!=='logistics' || LOG.page!=='formation') return;
  LOG.epoch++;
  const oldMap = state.map;
  const priorityView = oldMap?.getContainer?.().id === 'cargoPriorityMap'
    ? {center:oldMap.getCenter(),zoom:oldMap.getZoom()} : null;
  destroyCharts();
  if (state.map) {
    state.map.remove();
    state.map = null;
  }
  LOG.kind = 'operations';
  $('#refreshData').hidden = true;
  $('#content').className = 'visual-page logistics-content formation-workspace-v2';
  $('.filterbar:not(#logFilters)')?.classList.add('hidden');
  $('#dataStatus').classList.add('hidden');
  $('#pageTitle').textContent = 'Montagem de cargas';
  $('#pageSubtitle').textContent = 'Selecione pedidos, confira o peso e organize as entregas.';
  $('#activeMenuLabel').textContent = 'Logística · Montagem de cargas';
  logNav();
  if (!FEXP.data) {
    $('#content').innerHTML='<section class="panel cargo-empty">Consultando os pedidos e as montagens…</section>';
    formationReload();
    return;
  }
  const d = FEXP.data;
  if (!FEXP.directInitialized) {
    if(!LOG.periodSelected){
      LOG.filters.year='Todos';
      LOG.filters.month='Todos';
    }
    FEXP.directInitialized=true;
  }
  if(FEXP.tab==='plan'){
    if(FEXP.orderStatus==='FECHADO')$('#logFilters')?.classList.add('hidden');
    else if(!keepFilters)logFilters(d.mapRows);
  }else $('#logFilters')?.classList.add('hidden');
  $('#lastBaseUpdate').textContent = 'Consulta: '+cargoDate(d.updatedAt);
  $('#periodChip').textContent = FEXP.tab==='plan'?logPeriodLabel():'Força de Vendas';

  const tabs = [['plan','Pedidos disponíveis'],['montages','Montagens',CARGO_OPEN],['routing','Roteirização',CARGO_PENDING],['finished','Finalizadas',CARGO_FINAL],['history','Histórico']];
  let html = `<div class="cargo-workspace-top"><nav class="cargo-tabs" aria-label="Montagem de cargas">${tabs.map(([k,l,status]) =>
    `<button type="button" data-formation-tab="${k}" class="${FEXP.tab===k?'active':''}">
      ${l}${status?` <span>${d.montages.filter(m=>m.status===status).length}</span>`:''}</button>`
  ).join('')}</nav><button class="btn" id="formationRefresh">Atualizar</button></div>`;
  let m = d.montages.find(x => x.id===FEXP.montage);
  let orders = [];
  if (FEXP.tab==='plan') {
    const closed=FEXP.orderStatus==='FECHADO';
    if(!closed)orders = formationOrderRows();
    html += `<section class="panel cargo-plan"><div class="cargo-section-heading"><div><h2>${closed?'Consultar pedidos fechados':'Escolha os pedidos da carga'}</h2>
      <p>${closed?'Consulte pedidos pela data de emissão do pedido.':'Use a cidade ou a busca para localizar clientes e produtos.'}</p></div>
      ${!closed&&canLog('formation','edit')?'<button class="cargo-link" id="formationCreateEmpty">Criar montagem vazia</button>':''}</div>
      <label class="cargo-search">Buscar pedido, cliente ou produto<input type="search" id="formationQuery" value="${esc(FEXP.query)}"
       placeholder="Digite o pedido, nome do cliente ou produto"></label>
      ${formationOrderFilters()}
      ${closed?formationClosedPanel():cargoPriorityMarkup()+'<div id="cargoPlanOrders"></div>'}
      </section>${closed?'':'<div id="cargoPlanSelection"></div>'}`;
  } else if (['routing','finished'].includes(FEXP.tab)) {
    html += cargoRouteQueue(d,FEXP.tab==='finished');
    m = d.montages.find(item=>item.id===FEXP.routeExpanded);
  } else if (FEXP.tab==='montages') {
    if (m?.status===CARGO_OPEN && FEXP.montageDetail) {
      html += '<button type="button" class="cargo-link" id="cargoBackToBoard">← Todas as montagens</button>';
      html += cargoMontageDetail(m);
    } else {
      html += cargoMontageBoard(d);
    }
  } else html += cargoHistory(d);

  $('#content').innerHTML = html;
  formationBind();
  $('#formationRefresh').onclick = () => {
    if (['routing','finished'].includes(FEXP.tab)) CARGO_ROUTE.draft = null;
    formationReload(true);
  };
  cargoBind(m);
  cargoBindOrderPreviews();
  const board = $('#cargoMontageBoard');
  if (board) cargoBindMontageBoard(board);
  $('#cargoBackToBoard')?.addEventListener('click', () => cargoSwitchFormationTab('montages'));
  cargoBindWorkflow();
  if (FEXP.tab==='plan') {
    if(FEXP.orderStatus==='FECHADO')formationLoadClosed();
    else cargoPriorityBind($('#cargoPriority'),orders,priorityView);
    for(const [id,key] of Object.entries({formationOrderStatus:'orderStatus',formationOrderFrom:'orderFrom',formationWithoutInvoice:'withoutInvoice'})){
      $('#'+id).onchange = event => {
        const input=event.currentTarget;
        FEXP[key]=input.type==='checkbox'?input.checked:input.value;
        FEXP.page=0;
        formationShow();
        $('#'+id)?.focus({preventScroll:true});
      };
    }
  }
  if (!FEXP.timer) FEXP.timer = setInterval(()=>{
    if (state.module==='logistics' && LOG.page==='formation' && (['plan','montages','history','finished'].includes(FEXP.tab)||FEXP.tab==='routing'&&!FEXP.routeExpanded)
        && FEXP.orderStatus!=='FECHADO' && !document.hidden && !document.querySelector('.formation-dialog[open], .cargo-montage-board.is-dragging, .cargo-montage-order-menu[open]') && !FEXP.busy) {
      formationReload();
    }
  },120000);
}

async function cargoSave(payload,dialog,status) {
  if(FEXP.busy)return;
  FEXP.busy=true;
  const requestId=dialog.dataset.requestId||(dialog.dataset.requestId=crypto.randomUUID().replace(/-/g,''));
  const settings=LOG.page==='settings';
  const revision=settings?CARGO_SETTINGS.data.revision:FEXP.data.revision;
  dialog.querySelectorAll('button').forEach(button=>button.disabled=true);
  status.textContent='Salvando na planilha…';
  let result;
  try{
    result=await formationApi({action:'fleetSave',revision,requestId,...payload});
  }catch(error){
    status.textContent=error.message;
    dialog.querySelectorAll('button').forEach(button=>button.disabled=false);
    FEXP.busy=false;
    return;
  }
  dialog.close();
  cargoOverviewInvalidate();
  const message=result.message+(result.projectionWarning?' O histórico foi salvo; as abas auxiliares estão pendentes.':'');
  try{
    if(settings){
      if(result.settings){
        CARGO_SETTINGS.data=result.settings;
        cargoSettingsShow();
      }else await cargoSettingsLoad();
      // Ao voltar para montagens, recarrega as configurações alteradas.
      FEXP.data=null;
      formationNotice(message);
      return;
    }
    if(payload.operation==='ENVIAR_ROTEIRO'){
      CARGO_ROUTE.draft=null;
      FEXP.tab='routing';
      FEXP.montage=result.montageId||payload.target;
      FEXP.routeExpanded='';
    }
    if(['ROTEIRO_SALVAR','REABRIR'].includes(payload.operation))CARGO_ROUTE.draft=null;
    if(payload.operation==='ROTEIRO_SALVAR' && payload.route.confirmed){
      FEXP.tab='finished';
      CARGO_ROUTE.editing='';
      if(!payload.route.editingConfirmed)FEXP.finalPeriod='7';
      FEXP.routeExpanded=payload.target;
    }
    if(payload.operation==='REABRIR'){
      FEXP.tab='montages';
      FEXP.montage=payload.target;
      FEXP.montageDetail=true;
      FEXP.assemblySelected.clear();
      FEXP.routeExpanded='';
    }
    if(result.view){
      formationApplyView(result.view);
      formationShow();
      formationNotice(message);
    }else{
      formationNotice(message+' Atualizando a tela…');
      if(FEXP.pending)await FEXP.pending;
      const updated=await formationReload();
      formationNotice(message+(updated?'':' Atualize a tela para ver a alteração.'));
    }
  }finally{
    FEXP.busy=false;
  }
}

function cargoFinishDialog(reopen=false) {
  const m = FEXP.data.montages.find(x=>x.id===FEXP.montage);
  const dialog = cargoForm(reopen?'Reabrir montagem':'Enviar para roteirização',`
    ${cargoStatus(m)}<h3>${esc(m.name)}</h3><p>${m.orders} pedidos · ${cargoKg(m.totalWeightKg)}</p>
    <p>${esc(m.vehicle?cargoVehicleLabel(m.vehicle):'')} · ${esc(m.driver)}</p>
    ${reopen?'':cargoAlertList(m.alerts,'Alertas que ficarão no histórico')}
    <p class="cargo-help">${reopen?'A composição poderá ser editada novamente. O roteiro anterior fica no histórico e a nova composição precisa ser roteirizada.':'A composição será concluída e a carga entrará na fila de roteirização.'}</p>
    <label class="cargo-confirm"><input name="confirmed" type="checkbox" required>Confirmo ${reopen?'a reabertura':'o envio para roteirização'} desta montagem.</label>`,
    f=>({operation:reopen?'REABRIR':'ENVIAR_ROTEIRO',target:m.id,confirmed:f.elements.confirmed.checked}));
  dialog.querySelector('button[type=submit]').textContent=reopen?'Reabrir montagem':'Enviar para roteirização';
}

function cargoBind(m) {
  $('#cargoWeights')?.addEventListener('click',cargoWeightsDialog);
  $('#cargoFinish')?.addEventListener('click',()=>cargoFinishDialog());
  $('#cargoReopen')?.addEventListener('click',()=>cargoFinishDialog(true));
  $('#cargoOpenRoute')?.addEventListener('click',()=>cargoRouteOpen(m.id));
  if ($('#cargoRouteStops')) cargoRouteBind(m);

  const form = $('#cargoDispatchForm');
  if (!form) return;
  const vehicle = form.elements.vehicle, driver = form.elements.driver;
  const labels = () => {
    $('[data-selected-label="vehicle"]').textContent=vehicle.value?vehicle.selectedOptions[0]?.textContent||'':'';
    $('[data-selected-label="driver"]').textContent=driver.value?driver.selectedOptions[0]?.textContent||'':'';
  };
  vehicle.onchange = () => {
    const v = FEXP.data.fleet.vehicles.find(v=>v.plate===vehicle.value);
    if (v?.defaultDriver && [...driver.options].some(o=>o.value===v.defaultDriver)) driver.value=v.defaultDriver;
    labels();
  };
  driver.onchange = labels;
  form.onsubmit = event => {
    event.preventDefault();
    cargoForm('Confirmar veículo e motorista', `<p>${esc(vehicle.selectedOptions[0]?.textContent)}</p><p>Motorista: ${esc(driver.value)}</p>`,
      () => ({operation:'CONFIGURAR_CARGA',target:m.id,vehicleId:vehicle.value,driver:driver.value}));
  };
}

const AGENDA = {month:'',week:'',ranges:new Map(),pending:new Map(),options:null,revision:0};
const CARGO_OVERVIEW = {data:null,pending:null};

function canLog(key,mode='view') {
  const p=state.user?.permissions?.[key];
  if(p)return p[mode]===true;
  if(key==='sac')return mode==='view'?logAllowed():state.user?.editTransport===true;
  return logAllowed()&&!state.user?.transportOnly&&(mode==='view'||key==='formation');
}

function logPageAllowed(page) {
  if(page==='overview'&&logOverviewArea())return canLog(logOverviewArea());
  if(page==='formation')return canLog('formation');
  if(page==='agenda')return canLog('agenda');
  if(page==='transport')return canLog('sac');
  if(page==='settings')return !state.user?.transportOnly&&canLog('formation');
  if(state.user?.formationOnly||state.user?.transportOnly)return false;
  if(page==='sources')return state.user?.perfil==='ADMIN';
  return logAllowed()&&(page==='overview'||canLog('formation')&&Object.hasOwn(LOG_PAGES,page));
}

function agendaApi(action,p={}) {
  return api('/api/logistics',{body:JSON.stringify({kind:'agenda',action,...p})});
}

function agendaWeek(date) {
  return transportDayShift(date,-new Date(date+'T12:00:00Z').getUTCDay());
}

function agendaMonthShift(month,delta) {
  const [year,n]=month.split('-').map(Number);
  return new Date(Date.UTC(year,n-1+delta,1)).toISOString().slice(0,7);
}

function agendaMonthDays(month) {
  const first=month+'-01',last=transportDayShift(agendaMonthShift(month,1)+'-01',-1);
  const start=agendaWeek(first),end=transportDayShift(agendaWeek(last),6);
  return {start,end,days:Array.from({length:1+Math.round((Date.parse(end)-Date.parse(start))/86400000)},(_,i)=>transportDayShift(start,i))};
}

function agendaDateLabel(date,long=false) {
  return new Intl.DateTimeFormat('pt-BR',long?
    {timeZone:'UTC',weekday:'long',day:'numeric',month:'long'}:
    {timeZone:'UTC',day:'2-digit',month:'2-digit'}).format(new Date(date+'T12:00:00Z'));
}

async function agendaRange(from,to,force=false) {
  if(!force){
    for(const range of AGENDA.ranges.values()){
      if(range.from<=from&&range.to>=to&&Date.now()-range.at<90000)return range.rows.filter(r=>r.date>=from&&r.date<=to);
    }
  }
  const revision=AGENDA.revision,key=from+'|'+to+'|'+revision;
  if(AGENDA.pending.has(key))return AGENDA.pending.get(key);
  const request=agendaApi('read',{from,to}).then(({rows})=>{
    if(revision!==AGENDA.revision)return agendaRange(from,to);
    AGENDA.ranges.set(key,{from,to,rows,at:Date.now()});
    if(AGENDA.ranges.size>16)AGENDA.ranges.delete(AGENDA.ranges.keys().next().value);
    return rows;
  }).finally(()=>AGENDA.pending.delete(key));
  AGENDA.pending.set(key,request);
  return request;
}

function agendaMontageLink(m) {
  return `<button type="button" class="cargo-link" data-agenda-montage="${esc(m.id)}">${esc(m.name)}</button> ${cargoStatus(m)}`;
}

function agendaActivity(item) {
  const activity=String(item.activity||'').trim();
  const destination=String(item.destination||'').trim();
  const generic=/^programa[cç][aã]o$/iu.test(activity);
  return generic||!activity?destination||'Atividade a definir':activity;
}

function agendaCalendarItem(item) {
  const activity=agendaActivity(item);
  const incident=item.montage?cargoIncidentLines(item.montage):[];
  const title=[item.time,item.driver,activity,item.destination!==activity?item.destination:''].filter(Boolean).join(' · ');
  return `<div class="driver-calendar-entry"><button type="button" class="driver-calendar-event" data-agenda-program="${esc(item.id)}"
    title="${esc(title)}">${esc([item.time,item.driver].filter(Boolean).join(' '))}<small>${esc(activity)}</small></button>
    ${incident.length?`<button type="button" class="driver-calendar-alert" data-agenda-incident="${esc(item.id)}"
      title="${esc('Excesso de peso · '+incident.at(-1))}" aria-label="Consultar ocorrência da carga de ${esc(item.driver)}"><i class="cargo-state-dot red" aria-hidden="true"></i></button>`:''}</div>`;
}

function agendaCompactWeek(groups,model,today) {
  const days=Array.from({length:7},(_,i)=>transportDayShift(model.start,i));
  const day=days.includes(AGENDA.overviewDay)?AGENDA.overviewDay:days.includes(today)?today:days.find(d=>groups.has(d))||days[0];
  const items=groups.get(day)||[];
  const labels=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  return `<div class="overview-agenda-days" role="group" aria-label="Dia da semana">${days.map((date,i)=>`<button type="button"
    data-agenda-overview-day="${date}" aria-pressed="${date===day}" aria-label="${esc(agendaDateLabel(date,true))}">
    ${labels[i]} <strong>${Number(date.slice(8))}</strong></button>`).join('')}</div>
    ${items.length?`<div class="overview-scroll overview-agenda-items" tabindex="0" aria-label="Programações do dia">${items.map(agendaProgram).join('')}</div>`:'<p>Nenhuma programação neste dia.</p>'}`;
}

function agendaProgram(item) {
  const activity=agendaActivity(item);
  return `<article class="driver-program"><button type="button" class="driver-program-link" data-agenda-program="${esc(item.id)}">
    ${item.time?`<time>${esc(item.time)}</time>`:''}<strong>${esc(item.driver)}</strong><span>${esc(activity)}</span>
    ${item.destination&&item.destination!==activity?`<small>${esc(item.destination)}</small>`:''}${item.vehicle?`<small>${esc(item.vehicle)}</small>`:''}</button>
    ${item.montage?`<div class="driver-program-montage">${agendaMontageLink(item.montage)}</div>`:''}</article>`;
}

function agendaBindPrograms(root,rows) {
  const items=new Map(rows.map(r=>[r.id,r]));
  root.querySelectorAll('[data-agenda-program]').forEach(button=>button.onclick=()=>{
    button.closest('dialog')?.close();
    agendaItemDialog(items.get(button.dataset.agendaProgram));
  });
  root.querySelectorAll('[data-agenda-montage]').forEach(button=>button.onclick=()=>openLogMontage(button.dataset.agendaMontage));
  root.querySelectorAll('[data-agenda-incident]').forEach(button=>button.onclick=()=>{
    const item=items.get(button.dataset.agendaIncident);
    if(!item?.montage)return;
    const lines=cargoIncidentLines(item.montage);
    formationDialog('Ocorrência da carga',`<p><strong>${esc(item.montage.name)}</strong> · ${esc(item.driver)}</p>
      <p>Excesso de peso registrado</p><ul>${lines.map(line=>`<li>${esc(line)}</li>`).join('')}</ul>`);
  });
}

function agendaSelectedDay(period,today) {
  const selected = AGENDA.monthDay;
  return selected?.slice(0,7)===period ? selected : today.startsWith(period) ? today : period+'-01';
}

function agendaListDay(groups,period,date,editable,today) {
  const items = groups.get(date) || [];
  const first = period+'-01', last = transportDayShift(agendaMonthShift(period,1)+'-01',-1);
  return `<section class="driver-agenda-day-list" aria-label="Programação por dia">
    <div class="driver-day-list-toolbar">
      <button class="btn" type="button" data-agenda-list-shift="-1" ${date===first?'disabled':''} aria-label="Dia anterior">←</button>
      <label>Data da programação<input type="date" data-agenda-list-date value="${date}" min="${first}" max="${last}"></label>
      <button class="btn" type="button" data-agenda-list-shift="1" ${date===last?'disabled':''} aria-label="Dia seguinte">→</button>
    </div>
    <div class="driver-day-list-header"><div><h3>${esc(agendaDateLabel(date,true))}${date===today?' · Hoje':''}</h3>
      <p>${logN(items.length)} ${items.length===1?'programação':'programações'}</p></div>
      ${editable?`<button type="button" class="btn" data-agenda-create-day="${date}">Adicionar neste dia</button>`:''}</div>
    <div class="driver-program-grid">${items.map(agendaProgram).join('')||'<p>Nenhuma programação nesta data.</p>'}</div>
  </section>`;
}

async function agendaRender(root,monthly,force=false) {
  if(!root)return;
  const today=transportToday();
  const compact=!monthly&&LOG.page==='overview',editable=canLog('agenda','edit');
  AGENDA.month ||= today.slice(0,7);
  if(monthly)AGENDA.monthView ||= globalThis.matchMedia?.('(max-width:700px)')?.matches?'list':'calendar';
  AGENDA.week ||= agendaWeek(today);
  const period=monthly?AGENDA.month:AGENDA.week;
  const model=monthly?agendaMonthDays(period):{start:period,end:transportDayShift(period,6)};
  const label=monthly?new Intl.DateTimeFormat('pt-BR',{timeZone:'UTC',month:'long',year:'numeric'}).format(new Date(period+'-01T12:00:00Z')):'Programação da semana';
  const render=(rows=null,error='')=>{
    const groups=new Map();
    for(const row of rows||[]){
      if(!groups.has(row.date))groups.set(row.date,[]);
      groups.get(row.date).push(row);
    }
    const listView=monthly&&AGENDA.monthView==='list';
    const day=monthly?agendaSelectedDay(period,today):'';
    const mode=monthly?`<div class="driver-agenda-mode" role="group" aria-label="Visualização da agenda">
      ${[['calendar','Calendário'],['list','Por dia']].map(([value,text])=>`<button type="button" class="btn ${AGENDA.monthView===value?'active':''}"
        data-agenda-mode="${value}" aria-pressed="${AGENDA.monthView===value}">${text}</button>`).join('')}</div>`:'';
    const arrows=`<button type="button" class="btn" data-agenda-shift="-1" aria-label="${monthly?'Mês anterior':'Semana anterior'}">←</button>
      <button type="button" class="btn" data-agenda-shift="1" aria-label="${monthly?'Mês seguinte':'Semana seguinte'}">→</button>`;
    const calendar=()=>`<div class="driver-calendar">${['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].map(day=>`<div class="driver-calendar-weekday">${day}</div>`).join('')}
      ${model.days.map(date=>{
        const items=groups.get(date)||[];
        return `<div class="driver-calendar-day ${date.slice(0,7)!==period?'is-adjacent':''} ${date===today?'is-today':''}">
          <button type="button" class="driver-day-number" aria-label="${esc(agendaDateLabel(date,true))}" ${date===today?'aria-current="date"':''} data-agenda-day="${date}">${Number(date.slice(8))}</button>
          ${editable?`<button type="button" class="driver-calendar-create" data-agenda-create-day="${date}" aria-label="Criar programação para ${esc(agendaDateLabel(date,true))}"></button>`:''}
          ${items.slice(0,2).map(agendaCalendarItem).join('')}
          ${items.length>2?`<button type="button" class="driver-calendar-more" data-agenda-day="${date}">+${items.length-2}</button>`:''}</div>`;
      }).join('')}</div>`;
    const week=()=>[...groups].map(([date,items])=>`<section class="driver-week-day"><h3>${esc(agendaDateLabel(date,true))}</h3>
      <div class="driver-program-grid">${items.map(agendaProgram).join('')}</div></section>`).join('')||'<p>Nenhuma programação nesta semana.</p>';
    root.innerHTML=`<header class="driver-agenda-heading"><div><h2>${esc(label)}</h2><p>${monthly?(listView?'Selecione um dia para ver os motoristas, destinos e veículos.':editable?'Clique no espaço livre de um dia para criar uma programação.':'Selecione um dia para consultar a programação.'):
      `<strong>${agendaDateLabel(model.start)} a ${agendaDateLabel(model.end)}</strong> · domingo a sábado`}</p></div>
      <div class="driver-agenda-actions">${arrows}
      ${monthly?'<button type="button" class="btn" data-agenda-today>Hoje</button>':''}
      ${monthly&&canLog('agenda','edit')?'<button type="button" class="btn primary" data-agenda-new>Nova programação</button>':''}
      ${!monthly&&LOG.page==='overview'?'<button type="button" class="btn" data-agenda-open>Abrir agenda</button>':''}</div></header>
      ${mode}${error?`<p role="status">${esc(error)} <button type="button" class="btn" data-agenda-retry>Tentar novamente</button></p>`:
        rows===null?'<p role="status">Consultando programação…</p>':
        monthly?(listView?agendaListDay(groups,period,day,editable,today):calendar()):compact?agendaCompactWeek(groups,model,today):week()}`;
    root.querySelectorAll('[data-agenda-mode]').forEach(button=>button.onclick=()=>{
      AGENDA.monthView=button.dataset.agendaMode;
      render(rows,error);
      root.querySelector('[data-agenda-mode][aria-pressed="true"]')?.focus();
    });
    const selectDay=value=>{
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!value.startsWith(period)||!model.days.includes(value))return;
      AGENDA.monthDay=value;
      render(rows,error);
      root.querySelector('[data-agenda-list-date]')?.focus();
    };
    const dateField=root.querySelector('[data-agenda-list-date]');
    if(dateField)dateField.onchange=()=>selectDay(dateField.value);
    root.querySelectorAll('[data-agenda-list-shift]').forEach(button=>button.onclick=()=>{
      selectDay(transportDayShift(day,Number(button.dataset.agendaListShift)));
    });
    root.querySelectorAll('[data-agenda-shift]').forEach(b=>b.onclick=()=>{
      const delta=Number(b.dataset.agendaShift);
      if(monthly)AGENDA.month=agendaMonthShift(period,delta);
      else AGENDA.week=transportDayShift(period,delta*7);
      AGENDA.overviewDay='';
      agendaRender(root,monthly);
    });
    const todayButton=root.querySelector('[data-agenda-today]');
    if(todayButton)todayButton.onclick=()=>{AGENDA.month=today.slice(0,7);AGENDA.monthDay=today;AGENDA.week=agendaWeek(today);agendaRefreshVisible();};
    const add=root.querySelector('[data-agenda-new]');
    if(add)add.onclick=()=>agendaEditDialog({date:listView?day:today.startsWith(period)?today:period+'-01'});
    const retry=root.querySelector('[data-agenda-retry]');
    if(retry)retry.onclick=()=>agendaRender(root,monthly,true);
    const open=root.querySelector('[data-agenda-open]');
    if(open)open.onclick=()=>{AGENDA.month=period.slice(0,7);LOG.page='agenda';logShow();};
    root.querySelectorAll('[data-agenda-day]').forEach(b=>b.onclick=()=>agendaDayDialog(b.dataset.agendaDay,groups.get(b.dataset.agendaDay)||[]));
    root.querySelectorAll('[data-agenda-create-day]').forEach(b=>b.onclick=()=>agendaEditDialog({date:b.dataset.agendaCreateDay}));
    root.querySelectorAll('[data-agenda-overview-day]').forEach(b=>b.onclick=()=>{
      AGENDA.overviewDay=b.dataset.agendaOverviewDay;
      render(rows);
      root.querySelector('[aria-pressed="true"]')?.focus();
    });
    agendaBindPrograms(root,rows||[]);
  };
  render();
  const current=()=>root.isConnected&&(monthly?AGENDA.month:AGENDA.week)===period;
  try{
    const rows=await agendaRange(model.start,model.end,force);
    if(current())render(rows);
  }catch(error){if(current())render(null,error.message);}
}

function agendaDayDialog(date,items) {
  const dialog=formationDialog(agendaDateLabel(date,true),`<div class="driver-program-grid">${items.map(agendaProgram).join('')||'<p>Nenhuma programação neste dia.</p>'}</div>
    ${canLog('agenda','edit')?'<footer><button type="button" class="btn primary" data-agenda-new>Nova programação</button></footer>':''}`);
  agendaBindPrograms(dialog,items);
  const add=dialog.querySelector('[data-agenda-new]');
  if(add)add.onclick=()=>{dialog.close();agendaEditDialog({date});};
}

function agendaItemDialog(item) {
  if(!item)return;
  const dialog=formationDialog(agendaActivity(item),`<div class="driver-agenda-details">
    <strong>${esc(item.driver)}</strong><p>${esc(agendaDateLabel(item.date,true))}${item.time?' · '+esc(item.time):''}</p>
    ${item.destination?`<p><strong>Destino</strong> ${esc(item.destination)}</p>`:''}
    ${item.vehicle?`<p><strong>Veículo</strong> ${esc(item.vehicle)}</p>`:''}
    ${item.notes?`<p class="driver-agenda-notes"><strong>Observações</strong> ${esc(item.notes)}</p>`:''}
    ${item.schedule?`<p><strong>Saída</strong> ${transportDate(item.schedule.departure)} · <strong>Previsão de finalização</strong> ${transportDate(item.schedule.expectedEnd)}</p>`:''}
    ${item.montage?`<div>${agendaMontageLink(item.montage)}</div>`:''}</div>
    ${!item.automatic&&canLog('agenda','edit')?'<footer><button type="button" class="btn" data-agenda-edit>Editar programação</button></footer>':''}`);
  agendaBindPrograms(dialog,[item]);
  const edit=dialog.querySelector('[data-agenda-edit]');
  if(edit)edit.onclick=()=>{dialog.close();agendaEditDialog(item);};
}

async function agendaEditDialog(item) {
  if(!canLog('agenda','edit'))return;
  const dialog=formationDialog(item.id?'Editar programação':'Nova programação',`<form class="cargo-form driver-agenda-form">
    <label>Motorista<input name="driver" list="agendaDriverOptions" value="${esc(item.driver||'')}" required maxlength="120"><datalist id="agendaDriverOptions"></datalist></label>
    <div class="driver-agenda-form-pair"><label>Data<input name="date" type="date" value="${esc(item.date)}" required></label>
    <label>Horário<input name="time" type="time" value="${esc(item.time||'')}"></label></div>
    <label>Atividade<input name="activity" value="${esc(item.activity||'')}" required maxlength="180"></label>
    <label>Destino ou destinos<textarea name="destination" rows="2" maxlength="500">${esc(item.destination||'')}</textarea></label>
    <label>Veículo ou placa<input name="vehicle" list="agendaVehicleOptions" value="${esc(item.vehicle||'')}" maxlength="120"><datalist id="agendaVehicleOptions"></datalist></label>
    ${canLog('formation')?`<label>Montagem vinculada<select name="montageId" disabled><option value="${esc(item.montageId||'')}">${esc(item.montage?.name||'Nenhuma')}</option></select></label>`:''}
    <label>Observações<textarea name="notes" rows="3" maxlength="1200">${esc(item.notes||'')}</textarea></label>
    <small data-agenda-options></small><p role="status" class="cargo-form-status"></p>
    <footer><button type="submit" class="btn primary">Salvar programação</button></footer></form>`);
  const form=dialog.querySelector('form'),status=dialog.querySelector('[role=status]'),button=form.querySelector('[type=submit]');
  let pending=false,requestId='',signature='';
  form.onsubmit=async e=>{
    e.preventDefault();
    if(pending)return;
    const values=Object.fromEntries(new FormData(form));
    if(!Object.hasOwn(values,'montageId'))values.montageId=item.montageId||'';
    const nextSignature=JSON.stringify(values);
    if(signature!==nextSignature){signature=nextSignature;requestId=crypto.randomUUID().replace(/-/g,'');}
    pending=true;button.disabled=true;status.textContent='Salvando na planilha…';
    try{
      const result=await agendaApi('save',{requestId,item:{id:item.id,version:item.version,...values}});
      AGENDA.revision++;
      for(const range of AGENDA.ranges.values()){
        range.rows=range.rows.filter(r=>r.id!==result.item.id);
        if(result.item.date>=range.from&&result.item.date<=range.to){
          range.rows.push(result.item);
          range.rows.sort((a,b)=>a.date.localeCompare(b.date)||a.time.localeCompare(b.time)||a.driver.localeCompare(b.driver,'pt-BR'));
        }
      }
      if(LOG.page==='agenda'){AGENDA.month=result.item.date.slice(0,7);AGENDA.week=agendaWeek(result.item.date);}
      dialog.close();
      agendaRefreshVisible();
      formationNotice(result.message);
    }catch(error){status.textContent=error.message;}
    finally{pending=false;button.disabled=false;}
  };
  try{
    AGENDA.options ||= agendaApi('options').catch(error=>{AGENDA.options=null;throw error;});
    const data=await AGENDA.options;
    if(!dialog.open)return;
    const option=(value,label=value)=>`<option value="${esc(value)}">${esc(label)}</option>`;
    form.querySelector('#agendaDriverOptions').innerHTML=data.drivers.map(v=>option(v)).join('');
    form.querySelector('#agendaVehicleOptions').innerHTML=data.vehicles.map(v=>option(v.plate,cargoVehicleLabel(v))).join('');
    const montages=form.elements.montageId;
    if(montages){
      montages.innerHTML=option('','Nenhuma')+data.montages.map(m=>option(m.id,m.name+' · '+m.status)).join('');
      montages.value=item.montageId||'';
      montages.disabled=false;
    }
  }catch(error){form.querySelector('[data-agenda-options]').textContent='Sugestões indisponíveis. Você pode preencher os campos de texto.';}
}

function agendaRefreshVisible(force=false) {
  agendaRender($('#driverAgendaMonth'),true,force);
  agendaRender($('#driverAgendaWeek'),false,force);
}

function agendaShow() {
  ++LOG.epoch;
  destroyCharts();
  if(state.map){state.map.remove();state.map=null;}
  $('#content').className='visual-page logistics-content';
  $('#logFilters')?.classList.add('hidden');
  $('.filterbar:not(#logFilters)')?.classList.add('hidden');
  $('#dataStatus').classList.add('hidden');
  $('#pageTitle').textContent='Agenda de motoristas';
  $('#pageSubtitle').textContent='Calendário e programação de saídas, atividades e destinos.';
  $('#activeMenuLabel').textContent='Logística · Agenda de motoristas';
  $('#refreshData').hidden=true;
  $('#lastBaseUpdate').textContent='';
  $('#periodChip').textContent='Programação';
  logNav();
  $('#content').innerHTML=`${logPageAllowed('fleet')?'<div class="city-view-switch"><button type="button" id="logFleet">Motoristas e frota</button><button type="button" class="active" aria-current="page">Agenda de motoristas</button></div>':''}
    <section class="panel driver-agenda" id="driverAgendaMonth"></section><section class="panel driver-agenda" id="driverAgendaWeek"></section>`;
  $('#logFleet')?.addEventListener('click',()=>{LOG.page='fleet';logShow();});
  agendaRefreshVisible();
}

function cargoOverviewInvalidate() {
  CARGO_OVERVIEW.data=null;
  AGENDA.options=null;
  AGENDA.revision++;
  AGENDA.ranges.clear();
}

async function cargoOverviewRender(root,force=false) {
  if(!root)return;
  const render=(items,problem='')=>{
    root.innerHTML=`<header class="driver-agenda-heading"><div><h2>Cargas em Montagem</h2><p>Composição atual das cargas em aberto.</p></div></header>
      ${problem?`<p role="status">${esc(problem)} <button type="button" class="btn" data-cargo-overview-retry>Tentar novamente</button></p>`:items===null?
      '<p role="status">Consultando montagens…</p>':items.length?`<ul class="overview-scroll" tabindex="0" aria-label="Cargas em montagem">${items.map(m=>{
        const {percent,message}=cargoCapacityProgress(m);
        return `<li class="overview-cargo-row"><strong><button type="button" class="cargo-link" data-agenda-montage="${esc(m.id)}">${esc(m.name)}</button></strong>
          ${cargoStatus(m)}<span>${m.orders} pedido${m.orders===1?'':'s'}</span>
          ${percent===null?'':`<span class="overview-cargo-capacity">
            <meter min="0" max="100" value="${Math.min(100,percent)}" aria-label="Ocupação da capacidade" class="${percent>100?'is-exceeded':''}"></meter>
            <strong>${logN(percent,1)}%${m.unknownOrders?' <small>parcial</small>':''}</strong></span>`}
          <small class="overview-cargo-balance">${esc(message)}</small></li>`;
      }).join('')}</ul>`:'<p>Nenhuma carga em aberto.</p>'}`;
    agendaBindPrograms(root,[]);
    const retry=root.querySelector('[data-cargo-overview-retry]');
    if(retry)retry.onclick=()=>cargoOverviewRender(root,true);
  };
  if(!force&&CARGO_OVERVIEW.data&&Date.now()-CARGO_OVERVIEW.data.at<90000){render(CARGO_OVERVIEW.data.items);return;}
  if(!CARGO_OVERVIEW.data)render(null);
  CARGO_OVERVIEW.pending ||= api('/api/logistics',{body:JSON.stringify({kind:'formationSummary'})}).then(result=>{
    CARGO_OVERVIEW.data={...result,at:Date.now()};return result.items;
  }).finally(()=>CARGO_OVERVIEW.pending=null);
  try{const items=await CARGO_OVERVIEW.pending;if(root.isConnected)render(items);}
  catch(error){if(root.isConnected)render(null,error.message);}
}

function logOverviewExtras(overdue='') {
  const area=logOverviewArea();
  const compact=(area!=='sac'&&canLog('agenda')?'<section class="panel driver-agenda overview-compact" id="driverAgendaWeek"></section>':'')+
    (area!=='sac'&&canLog('formation')?'<section class="panel driver-agenda overview-compact" id="cargoOverview"></section>':'');
  return (compact?'<div class="overview-grid overview-widgets">'+compact+'</div>':'')+overdue;
}

function logBindOverviewExtras(force=false) {
  agendaRender($('#driverAgendaWeek'),false,force);
  cargoOverviewRender($('#cargoOverview'),force);
}

async function openLogMontage(id) {
  if(!logPageAllowed('formation'))return;
  document.querySelector('.formation-dialog[open]')?.close();
  if(!FEXP.data||!FEXP.data.montages.some(m=>m.id===id)||CARGO_OVERVIEW.data?.revision>FEXP.data.revision){
    const ok=await formationReload();
    if(!ok){formationNotice('Não foi possível consultar a montagem.');return;}
  }
  const m=FEXP.data?.montages.find(item=>item.id===id);
  if(!m){formationNotice('Montagem indisponível no seu recorte.');return;}
  LOG.page='formation';
  FEXP.view='experimental';
  FEXP.montage=id;
  FEXP.assemblySelected.clear();
  if(m.status===CARGO_OPEN){
    FEXP.tab='montages';FEXP.montageDetail=true;logShow();
  }else{
    if(m.status===CARGO_FINAL){FEXP.finalPeriod='custom';FEXP.finalStart=FEXP.finalEnd=transportToday(new Date(m.finalizedAt));}
    cargoRouteOpen(id);
  }
}

// ===== Área de Representação (antes num arquivo separado; agora junto, para carregar sempre com a tela) =====
/* Central Rebanho — área de Representação (De Heus e outras representadas).
   Só para ADMIN. Lê XML de NF-e e a planilha de comissão da De Heus no navegador,
   guarda tudo na planilha privada do Apps Script e calcula conciliação e divisão entre RCAs.
   Não contém dados de clientes: tudo vem da planilha privada. */
(function () {
  'use strict';
  if (typeof openModule !== 'function' || typeof showModules !== 'function') return;

  const REP = { data: null, tab: 'painel', sub: 'xml', ocp: '', month: '', busy: false, charts: [], q: '', pf: { mes: '', linha: '', cli: '' } };
  const qs = (s, el) => (el || document).querySelector(s);
  const qsa = (s, el) => Array.from((el || document).querySelectorAll(s));
  const h = v => String(v == null ? '' : v).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const num = v => { const n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; };
  const r2 = v => Math.round(v * 100) / 100;
  const brl = v => (num(v) < 0 ? '-' : '') + 'R$ ' + Math.abs(num(v)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = v => num(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
  const dbr = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s).split('-').reverse().join('/') : String(s || '');
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const linhaOf = cat => String(cat || '').split('_')[0].toUpperCase();
  const nfKey = s => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const monthLabel = m => /^\d{4}-\d{2}$/.test(m) ? MONTHS[+m.slice(5) - 1] + '/' + m.slice(0, 4) : (m || 'sem mês');
  const addMonths = (d, k) => { const x = new Date(d.getFullYear(), d.getMonth() + k, 1); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'); };
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const daysBetween = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
  const excelDate = v => { if (v == null || v === '') return ''; if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return String(v).slice(0, 10); const n = Number(v); if (!isFinite(n) || n < 20000) return ''; const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return d.toISOString().slice(0, 10); };
  const call = (op, extra) => api('/api/representation', { method: 'POST', body: JSON.stringify(Object.assign({ op }, extra || {})) });

  /* ───────── leitura de arquivos no navegador ───────── */
  async function unzip(buf) {
    const dv = new DataView(buf); let e = buf.byteLength - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Arquivo não é uma planilha Excel (.xlsx) válida.');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const files = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl));
      const lnl = dv.getUint16(off + 26, true), lel = dv.getUint16(off + 28, true);
      files[name] = { method, data: new Uint8Array(buf, off + 30 + lnl + lel, csize) }; p += 46 + nl + el + cl;
    }
    return files;
  }
  async function zipText(f) {
    if (!f) return '';
    if (f.method === 0) return new TextDecoder().decode(f.data);
    if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não consegue abrir planilhas. Use o Chrome ou o Edge atualizados.');
    return await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  const xmlDecode = s => String(s).replace(/&#x([0-9a-f]+);/gi, (a, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (a, x) => String.fromCodePoint(+x)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  async function readXlsx(file) {
    const z = await unzip(await file.arrayBuffer());
    const ss = [...(await zipText(z['xl/sharedStrings.xml'])).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => xmlDecode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')));
    const wb = await zipText(z['xl/workbook.xml']), rels = await zipText(z['xl/_rels/workbook.xml.rels']);
    const relList = [...rels.matchAll(/<Relationship [^>]*>/g)].map(x => x[0]);
    const sheets = [];
    for (const m of wb.matchAll(/<sheet [^>]*>/g)) {
      const name = xmlDecode((m[0].match(/name="([^"]*)"/) || [])[1] || ''), rid = (m[0].match(/r:id="([^"]*)"/) || [])[1];
      const rel = relList.find(x => x.includes('Id="' + rid + '"')); if (!rel) continue;
      const target = 'xl/' + rel.match(/Target="([^"]+)"/)[1].replace(/^\/?xl\//, '');
      const xml = await zipText(z[target]); const rows = [];
      for (const r of xml.matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
        const row = {};
        for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const t = (c[2].match(/t="(\w+)"/) || [])[1]; let v = ((c[3] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1];
          if (t === 's') v = ss[+v]; else if (t === 'inlineStr') v = xmlDecode(((c[3] || '').match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || ''); else if (v != null) v = xmlDecode(v);
          if (v != null) row[c[1]] = v;
        }
        rows.push(row);
      }
      sheets.push({ name, rows });
    }
    return sheets;
  }
  async function parseDeHeus(file) {
    const sheets = await readXlsx(file);
    let sheet = null, head = -1, cols = {};
    for (const s of sheets) {
      for (let i = 0; i < Math.min(s.rows.length, 30); i++) {
        const map = {}; Object.entries(s.rows[i]).forEach(([k, v]) => { map[norm(v)] = k; });
        if (map['FATURA'] && map['COMISSAO REPRESENTANTE']) { sheet = s; head = i; cols = map; break; }
      }
      if (sheet) break;
    }
    if (!sheet) throw new Error('Não encontrei a aba de relatório (com as colunas "Fatura" e "Comissão Representante") nesta planilha.');
    const g = (row, name) => row[cols[norm(name)]];
    const lines = [];
    sheet.rows.slice(head + 1).forEach(row => {
      const fatura = nfKey(g(row, 'Fatura')); if (!fatura) return;
      lines.push({ fatura, emissao: excelDate(g(row, 'Data')), conta: g(row, 'Conta') || '', cliente: g(row, 'Nome') || '', valor_fatura: num(g(row, 'Valor da fatura')),
        pagamento: excelDate(g(row, 'Data Pagamento')), vencimento: excelDate(g(row, 'Data Vencimento')), valor_pago: num(g(row, 'Valor Pago Fatura')),
        item: g(row, 'Número do item') || '', produto: g(row, 'Item') || '', categoria: g(row, 'Categoria de venda') || '', valor_item: num(g(row, 'Valor Item')),
        comissao: num(g(row, 'Comissão Representante')), pct: num(g(row, '% Comissão do rep.vendas')), ocp: g(row, 'Ordem de compra') || '' });
    });
    let ocp = (lines.find(l => /OCP-\d+/i.test(l.ocp)) || {}).ocp || '';
    if (!ocp) for (const s of sheets) for (const row of s.rows) for (const v of Object.values(row)) { const m = String(v).match(/OCP-\d+/i); if (m && !ocp) ocp = m[0]; }
    if (!ocp) { const m = file.name.match(/OCP-\d+/i); if (m) ocp = m[0]; }
    const pagos = lines.map(l => l.pagamento).filter(Boolean).sort();
    return { ocp: String(ocp).toUpperCase(), representada: 'De Heus', arquivo: file.name, periodo: pagos.length ? dbr(pagos[0]) + ' a ' + dbr(pagos[pagos.length - 1]) : '', lines };
  }
  /* Outras representadas: não têm XML de nota, entram só as comissões.
     Vetanco manda Excel; DeLaval e Danbred mandam PDF (lido aqui no navegador, sem programas externos). */
  const brNum = v => { const t = String(v == null ? '' : v).trim(); return t.includes(',') ? num(t.replace(/\./g, '').replace(',', '.')) : num(t); };
  const brDate = v => { const m = String(v || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
  const MES_N = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };
  const refFromText = t => { const s2 = norm(t); let m = s2.match(/\b(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-Z]*\s*(20\d{2})\b/); if (m) return m[2] + '-' + String(MES_N[m[1]]).padStart(2, '0'); m = s2.match(/\b(\d{1,2})\s(20\d{2})\b/); return m && +m[1] >= 1 && +m[1] <= 12 ? m[2] + '-' + m[1].padStart(2, '0') : ''; };
  async function inflatePart(u8) {
    const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(); w.write(u8).catch(() => { }); w.close().catch(() => { });
    const r = ds.readable.getReader(), ch = []; try { for (; ;) { const x = await r.read(); if (x.done) break; ch.push(x.value); } } catch (e) { }
    let n = 0; ch.forEach(c => n += c.length); const o = new Uint8Array(n); let p = 0; ch.forEach(c => { o.set(c, p); p += c.length; }); return o;
  }
  async function pdfText(file) {
    const u8 = new Uint8Array(await file.arrayBuffer()), s2 = new TextDecoder('latin1').decode(u8), streams = [], re = /(?<!end)stream\r?\n/g; let m;
    while ((m = re.exec(s2))) { const st = m.index + m[0].length, en = s2.indexOf('endstream', st); if (en < 0) break; const dict = s2.slice(s2.lastIndexOf('<<', m.index), m.index); const raw = u8.subarray(st, en); const d = /FlateDecode/.test(dict) ? await inflatePart(raw) : raw; streams.push(new TextDecoder('latin1').decode(d)); re.lastIndex = en + 9; }
    const map = {};
    streams.forEach(t => {
      for (const b of t.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const x of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map[parseInt(x[1], 16)] = String.fromCodePoint(parseInt(x[2].slice(0, 4), 16));
      for (const b of t.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const x of b[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) { const a = parseInt(x[1], 16), e = parseInt(x[2], 16), c = parseInt(x[3], 16); for (let k = a; k <= e && k - a < 2000; k++) map[k] = String.fromCodePoint(c + k - a); }
    });
    const dec = hx => { let o = ''; const w2 = hx.length % 4 === 0 ? 4 : 2; for (let i = 0; i < hx.length; i += w2) { const c = parseInt(hx.slice(i, i + w2), 16); o += map[c] != null ? map[c] : String.fromCharCode(c + (w2 === 4 ? 29 : 0)); } return o; };
    const lit = x => x.replace(/\\(\d{3})/g, (a, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1');
    const out = [];
    streams.filter(t => /T[jJ]/.test(t) && !/begincmap/.test(t)).forEach(t => {
      for (const x of t.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9A-Fa-f]+)>\s*Tj|\(((?:[^)\\]|\\.)*)\)\s*Tj/g)) {
        let o = '';
        if (x[1] != null) { for (const q of x[1].matchAll(/<([0-9A-Fa-f]+)>|\(((?:[^)\\]|\\.)*)\)|(-?[\d.]+)/g)) { if (q[1]) o += dec(q[1]); else if (q[2] != null) o += lit(q[2]); else if (+q[3] < -1500) o += ' | '; } }
        else if (x[2]) o = dec(x[2]); else o = lit(x[3]);
        out.push(o);
      }
    });
    return out.join('\n');
  }
  function parseDeLaval(text, file) {
    const ref = refFromText((text.match(/RELAT\S*RIO DE COMISS\S*\s*-\s*[^\n]+/i) || [''])[0]) || refFromText(file.name);
    const lines = [];
    text.split('\n').forEach(row => {
      const m = row.match(/^(\d{8})\s*\|\s*(.*?)\s*\|?\s*(\d{8})\s*\|\s*(.+?)\s*\|\s*(\d{6,12})\s*\|\s*([\d.]+,\d{2})(\d{6,12})?\s*\|\s*([\d.,]+)\s*\|\s*([\d.]+,\d{2})/);
      if (!m) return;
      lines.push({ fatura: nfKey(m[5]), emissao: '', conta: m[3], cliente: m[4].trim(), valor_fatura: brNum(m[6]), pagamento: ref ? ref + '-01' : '', vencimento: '', valor_pago: brNum(m[6]),
        item: m[7] || '', produto: 'Revenda ' + m[2].trim(), categoria: 'DELAVAL', valor_item: brNum(m[6]), comissao: brNum(m[9]), pct: brNum(m[8]) });
    });
    if (!lines.length) throw new Error(file.name + ': não encontrei as linhas do relatório da DeLaval.');
    return { ocp: 'DELAVAL-' + (ref || todayIso().slice(0, 7)), representada: 'DeLaval', arquivo: file.name, periodo: ref ? monthLabel(ref) : '', lines };
  }
  function parseDanbred(text, file) {
    const lines = [], d = '([\\d.]+,\\d{2})';
    const re = new RegExp('(\\d+)\\n(\\d+)\\n([^\\n]+)\\n([A-Z]{2})\\n(\\d\\d/\\d\\d/\\d{4})\\n(\\d\\d/\\d\\d/\\d{4})\\n(\\d+)\\n' + d + '\\n' + d + '\\n' + d + '\\n' + d + '\\n' + d + '\\n' + d + '\\n' + d + '\\n([^\\n]+)', 'g');
    for (const m of text.matchAll(re)) {
      const coms = [m[9], m[10], m[11]].map(brNum), pcts = [m[12], m[13], m[14]].map(brNum);
      lines.push({ fatura: nfKey(m[7]), emissao: brDate(m[5]), conta: m[2], cliente: m[3].trim(), valor_fatura: brNum(m[8]), pagamento: brDate(m[6]), vencimento: brDate(m[6]), valor_pago: brNum(m[8]),
        item: m[1], produto: m[15].trim(), categoria: 'DANBRED', valor_item: brNum(m[8]), comissao: Math.max.apply(null, coms), pct: Math.max.apply(null, pcts) });
    }
    if (!lines.length) throw new Error(file.name + ': não encontrei as linhas do relatório da Danbred.');
    const pagos = lines.map(l => l.pagamento).filter(Boolean).sort(), ref = pagos.length ? pagos[pagos.length - 1].slice(0, 7) : todayIso().slice(0, 7);
    const vend = (text.match(/Vendedor:\n\d+\n([A-ZÀ-Ú ]+)/) || [])[1];
    return { ocp: 'DANBRED-' + ref + (vend ? '-' + norm(vend).replace(/\s+/g, '') : ''), representada: 'Danbred', arquivo: file.name, periodo: dbr(pagos[0]) + ' a ' + dbr(pagos[pagos.length - 1]), lines };
  }
  async function parseVetanco(file) {
    const sheets = await readXlsx(file);
    let sheet = null, head = -1, cols = {};
    for (const s2 of sheets) { for (let i = 0; i < Math.min(s2.rows.length, 20); i++) { const map = {}; Object.entries(s2.rows[i]).forEach(([k, v]) => { map[norm(v)] = k; }); if (map['NF'] && (map['COMISSAO AJUSTADA'] || map['COMISSAO R']) && map['NOME DO CLIENTE FORNECEDOR']) { sheet = s2; head = i; cols = map; break; } } if (sheet) break; }
    if (!sheet) return null;
    const g = (row, name) => row[cols[norm(name)]], lines = [];
    sheet.rows.slice(head + 1).forEach(row => {
      const fatura = nfKey(g(row, 'NF')); if (!fatura) return;
      const total = num(g(row, 'Total R$')), aj = g(row, 'Comissão Ajustada');
      lines.push({ fatura, emissao: excelDate(g(row, 'Data de lançamento')), conta: g(row, 'Código do cliente/fornecedor') || '', cliente: g(row, 'Nome do cliente/fornecedor') || '', valor_fatura: total,
        pagamento: excelDate(g(row, 'Data de lançamento')), vencimento: excelDate(g(row, 'Data de vencimento')), valor_pago: 0, item: g(row, 'Nº do item') || '', produto: g(row, 'Descrição do item/serviço') || '',
        categoria: 'VETANCO', valor_item: total, comissao: r2(num(aj != null && aj !== '' ? aj : g(row, 'Comissão R$'))), pct: num(g(row, '% Comissão')) });
    });
    if (!lines.length) return null;
    const lanc = lines.map(l => l.emissao).filter(Boolean).sort(), ref = refFromText(file.name.replace(/\.xlsx$/i, '')) || (lanc.length ? lanc[lanc.length - 1].slice(0, 7) : todayIso().slice(0, 7));
    return { ocp: 'VETANCO-' + ref, representada: 'Vetanco', arquivo: file.name, periodo: monthLabel(ref), lines };
  }
  // Descobre de qual representada é o arquivo e lê.
  async function parseAnyReport(file) {
    if (/\.pdf$/i.test(file.name)) {
      const t = await pdfText(file);
      if (/CONTAS RECEBIDAS SOBRE VENDAS/i.test(t)) return parseDanbred(t, file);
      if (/Dealer/i.test(t) && /RELAT\S*RIO DE COMISS/i.test(t)) return parseDeLaval(t, file);
      throw new Error(file.name + ': não reconheci este PDF (ex.: Datamars). Digite o valor em "Repasse aos RCAs" > Outras representadas.');
    }
    const v = await parseVetanco(file); if (v) return v;
    return parseDeHeus(file);
  }
  async function parseNFe(file) {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error(file.name + ': XML inválido.');
    const one = (el, tag) => { const x = (el || doc).getElementsByTagName(tag)[0]; return x ? x.textContent.trim() : ''; };
    const inf = doc.getElementsByTagName('infNFe')[0]; if (!inf) throw new Error(file.name + ': não é um XML de NF-e.');
    const ide = inf.getElementsByTagName('ide')[0], emit = inf.getElementsByTagName('emit')[0], dest = inf.getElementsByTagName('dest')[0];
    const chave = (inf.getAttribute('Id') || '').replace(/\D/g, '') || one(doc, 'chNFe');
    const dups = Array.from(inf.getElementsByTagName('dup')).map((d, i) => ({ parcela: one(d, 'nDup') || String(i + 1), vencimento: one(d, 'dVenc').slice(0, 10), valor: num(one(d, 'vDup')) }));
    const emissao = (one(ide, 'dhEmi') || one(ide, 'dEmi')).slice(0, 10), valor = num(one(inf.getElementsByTagName('ICMSTot')[0], 'vNF'));
    if (!dups.length && emissao) dups.push({ parcela: '1', vencimento: emissao, valor, semDuplicata: true });
    return { chave, numero: nfKey(one(ide, 'nNF')), serie: one(ide, 'serie'), emissao, emitente_cnpj: one(emit, 'CNPJ'), emitente: one(emit, 'xNome'),
      cliente_doc: one(dest, 'CNPJ') || one(dest, 'CPF'), cliente: one(dest, 'xNome'), valor, parcelas: dups, arquivo: file.name };
  }

  /* ───────── cálculos ───────── */
  function cadastroFor(cliente, categoria) {
    const rows = (REP.data.cadastro || []), c = norm(cliente), lin = linhaOf(categoria);
    const same = rows.filter(r => { const rc = norm(r.cliente); return rc && (rc === c || c.startsWith(rc) || rc.startsWith(c)); });
    const specific = same.filter(r => String(r.linha || '*').toUpperCase() === lin);
    const res = specific.length ? specific : same.filter(r => !r.linha || r.linha === '*');
    if (res.length || lin === 'SEMREPASSE') return res;
    // Regra com cliente "*": vale para todos os clientes de uma linha/representada (ex.: * + VETANCO → Raiane).
    return rows.filter(r => String(r.cliente || '').trim() === '*' && lin && String(r.linha || '').toUpperCase() === lin);
  }
  // Relatórios da De Heus são os únicos com XML de nota; as outras representadas entram só no repasse.
  const isDH = r => !r || !r.representada || norm(r.representada) === 'DE HEUS';
  function dhLines() { const ok = new Set((REP.data.relatorios || []).filter(isDH).map(r => String(r.ocp))); return (REP.data.linhas || []).filter(l => ok.has(String(l.ocp))); }
  function linesOf(ocp) { return (REP.data.linhas || []).filter(l => String(l.ocp) === String(ocp)); }
  function parcelsOfLines(lines) {
    const m = new Map();
    lines.forEach(l => {
      const k = l.fatura + '|' + l.vencimento + '|' + l.pagamento + '|' + r2(num(l.valor_pago));
      if (!m.has(k)) m.set(k, { fatura: String(l.fatura), cliente: l.cliente, emissao: l.emissao, vencimento: l.vencimento, pagamento: l.pagamento, valor_fatura: num(l.valor_fatura), valor_pago: num(l.valor_pago), comissao: 0, ocp: l.ocp });
      m.get(k).comissao += num(l.comissao);
    });
    return Array.from(m.values());
  }
  // Liga cada pagamento dos relatórios a uma parcela do XML da mesma nota:
  // 1º pela data (±5 dias) e valor; 2º só pelo valor (vencimento renegociado ou venda à vista);
  // o que sobrar é pagamento parcial e abate as parcelas em aberto, da mais antiga para a mais nova.
  const payKey = l => l.ocp + '|' + l.vencimento + '|' + l.pagamento + '|' + r2(num(l.valor_pago));
  function noteMatches() {
    if (REP._nm && REP._nm.d === REP.data) return REP._nm.m;
    const pays = new Map();
    dhLines().forEach(l => {
      const k = nfKey(l.fatura), v = num(l.valor_pago); if (!k || v <= 0) return;
      const mp = pays.get(k) || new Map(), key = payKey(l);
      if (!mp.has(key)) mp.set(key, { key, ocp: l.ocp, vencimento: l.vencimento, pagamento: l.pagamento, valor: v });
      pays.set(k, mp);
    });
    const m = new Map(), close = (a, b) => Math.abs(a - b) <= Math.max(1, b * 0.002);
    (REP.data.notas || []).forEach(n => {
      const k = nfKey(n.numero), ps = (REP.data.parcelas || []).filter(p => String(p.chave) === String(n.chave)).sort((x, y) => String(x.vencimento).localeCompare(String(y.vencimento)));
      const pp = Array.from((pays.get(k) || new Map()).values()), used = new Set(), par = new Map(), byPay = new Map();
      const link = (p, x, how) => { used.add(x.key); par.set(p, { how, pago: x.valor }); byPay.set(x.key, { p, how, total: ps.length }); };
      ps.forEach(p => { const x = pp.find(x => !used.has(x.key) && Math.abs(daysBetween(x.vencimento, p.vencimento)) <= 5 && close(x.valor, num(p.valor))); if (x) link(p, x, 'exato'); });
      ps.forEach(p => { if (par.has(p)) return; const x = pp.find(x => !used.has(x.key) && close(x.valor, num(p.valor))); if (x) link(p, x, 'valor'); });
      const rest = pp.filter(x => !used.has(x.key)), quitada = pp.reduce((s2, x) => s2 + x.valor, 0) >= num(n.valor) - 1;
      let pool = rest.reduce((s2, x) => s2 + x.valor, 0);
      ps.forEach(p => {
        if (par.has(p)) return;
        if (quitada) { par.set(p, { how: 'quitada', pago: num(p.valor) }); return; }
        if (pool > 0.009) { const v = Math.min(pool, num(p.valor)); pool -= v; par.set(p, { how: 'parcial', pago: v }); }
      });
      rest.forEach(x => byPay.set(x.key, { p: null, how: quitada ? 'quitada' : 'parcial', total: ps.length }));
      m.set(k, { note: n, ps, par, byPay });
    });
    REP._nm = { d: REP.data, m }; return m;
  }
  function conciliation(ocp) {
    const repo = (REP.data.relatorios || []).find(r => String(r.ocp) === String(ocp));
    if (!isDH(repo)) return parcelsOfLines(linesOf(ocp)).map(p => Object.assign(p, linhaOf((linesOf(ocp).find(l => l.fatura === p.fatura) || {}).categoria) === 'SEMREPASSE' ? { status: 'info', msg: 'Fora do repasse (venda direta)' } : { status: 'nx', msg: (repo.representada || 'Representada') + ' · sem nota para conferir' }));
    const nm = noteMatches();
    return parcelsOfLines(linesOf(ocp)).map(p => {
      const mt = nm.get(nfKey(p.fatura)), note = mt && mt.note;
      let status = 'ok', msg = 'Confere';
      if (p.valor_pago < 0 || p.valor_fatura < 0) { status = 'info'; msg = 'Devolução / estorno'; }
      else if (!note) { status = 'nx'; msg = 'Pago · não precisa de XML'; }
      else if (Math.abs(num(note.valor) - p.valor_fatura) > Math.max(1, p.valor_fatura * 0.01)) { status = 'bad'; msg = 'Valor da NF diferente (XML ' + brl(note.valor) + ')'; }
      else {
        const bp = mt.byPay.get(payKey(p)), lab = x => 'parcela ' + x.p.parcela + ' de ' + x.total;
        if (!bp) { status = 'warn'; msg = 'Pagamento sem valor para conferir'; }
        else if (bp.how === 'exato') msg = 'Confere · ' + lab(bp);
        else if (bp.how === 'valor') msg = 'Confere · ' + lab(bp) + ' (vencimento diferente no XML)';
        else if (bp.how === 'quitada') msg = 'Confere · nota quitada (pagamentos somados)';
        else { status = 'bad'; msg = 'Pagamento parcial · não bate com nenhuma parcela do XML (' + mt.ps.map(x => brl(x.valor)).filter((v, i, a) => a.indexOf(v) === i).join(' / ') + ')'; }
      }
      return Object.assign(p, { status, msg });
    }).sort((a, b) => ({ bad: 0, warn: 1, info: 2, nx: 3, ok: 4 }[a.status] - { bad: 0, warn: 1, info: 2, nx: 3, ok: 4 }[b.status]) || a.fatura.localeCompare(b.fatura));
  }
  function paidMap() {
    const m = new Map();
    dhLines().forEach(l => { const k = nfKey(l.fatura); const o = m.get(k) || { pago: 0, com: 0, venc: new Map() }; const key = l.vencimento + '|' + r2(num(l.valor_pago)); if (!o.venc.has(key)) { o.venc.set(key, { vencimento: l.vencimento, valor: num(l.valor_pago), ocp: l.ocp }); o.pago += num(l.valor_pago); } o.com += num(l.comissao); m.set(k, o); });
    return m;
  }
  // Situação de uma parcela sem pagamento, conforme o período coberto pelos relatórios enviados.
  function parcelSituation(venc, today, cov) {
    const ini = cov.have.length ? cov.have[0] + '-01' : '', fimM = cov.have.length ? cov.have[cov.have.length - 1] : '';
    if (venc >= today) return { situacao: 'A vencer', tag: 'info' };
    if (ini && venc < ini) return { situacao: 'Anterior aos relatórios enviados', tag: 'nx' };
    if (cov.missing.includes(venc.slice(0, 7))) return { situacao: 'Mês sem relatório da De Heus', tag: 'warn' };
    if (fimM && venc.slice(0, 7) > fimM) return { situacao: 'Aguardando o próximo relatório', tag: 'warn' };
    return { situacao: 'Vencida, sem pagamento nos relatórios', tag: 'bad', alerta: true };
  }
  function openParcels() {
    const nm = noteMatches(), paid = paidMap(), today = todayIso(), cov = coverage(), out = [];
    const clientPct = new Map(); dhLines().forEach(l => { const k = norm(l.cliente); const o = clientPct.get(k) || { c: 0, v: 0, seen: new Set() }; o.c += num(l.comissao); const key = l.fatura + '|' + l.vencimento + '|' + l.valor_pago; if (!o.seen.has(key)) { o.seen.add(key); o.v += num(l.valor_pago); } clientPct.set(k, o); });
    nm.forEach(mt => {
      const n = mt.note, info = paid.get(nfKey(n.numero)), cp = clientPct.get(norm(n.cliente));
      const rate = info && info.pago > 0 ? info.com / info.pago : (cp && cp.v > 0 ? cp.c / cp.v : null);
      mt.ps.forEach(p => {
        const r = mt.par.get(p); if (r && r.how !== 'parcial') return;
        const valor = r2(num(p.valor) - (r ? r.pago : 0)); if (valor <= 0.009) return;
        out.push(Object.assign({ nf: n.numero, cliente: n.cliente, emissao: n.emissao, parcela: p.parcela + '/' + mt.ps.length + (r ? ' (pago em parte: ' + brl(r.pago) + ')' : ''), vencimento: p.vencimento, valor, comissao: rate == null ? null : valor * rate }, parcelSituation(String(p.vencimento), today, cov)));
      });
    });
    return out.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  }

  // Repasse parcelado: um relatório pode ser pago aos RCAs em vários meses seguidos.
  const parcelasOf = r => { const n = Math.floor(num(r && r.parcelas_rca)); return n >= 1 ? Math.min(24, n) : 1; };
  const monthPlus = (m, k) => { const y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; return (y + Math.floor(mo / 12)) + '-' + String(((mo % 12) + 12) % 12 + 1).padStart(2, '0'); };
  const repMonths = r => /^\d{4}-\d{2}$/.test(String(r.pagamento_rca || '')) ? Array.from({ length: parcelasOf(r) }, (_, i) => monthPlus(String(r.pagamento_rca), i)) : [];
  const parcelaLabel = (r, month) => { const n = parcelasOf(r); return n > 1 ? ' (' + (repMonths(r).indexOf(month) + 1) + '/' + n + ')' : ''; };
  function division(month) {
    const reps = (REP.data.relatorios || []).filter(r => repMonths(r).includes(month));
    const people = new Map(), semRca = new Map(), reprs = new Set(); let fora = 0;
    // Soma a base de comissão por pessoa/representada/percentual e só no fim aplica o % e arredonda (como na planilha do Guilherme).
    const get = pessoa => { const o = people.get(pessoa) || { pessoa, por: {}, bases: {}, total: 0 }; people.set(pessoa, o); return o; };
    const addBase = (pessoa, repr, base, p) => { reprs.add(repr); const o = get(pessoa), k = repr + '|' + p; o.bases[k] = (o.bases[k] || 0) + base; };
    const add = (pessoa, repr, v) => { reprs.add(repr); const o = get(pessoa); o.por[repr] = (o.por[repr] || 0) + v; };
    reps.forEach(rep => {
      const repr = rep.representada || 'De Heus', nParc = parcelasOf(rep);
      if (nParc > 1) {
        // Calcula o valor cheio de cada pessoa neste relatório e paga uma parte por mês; a última parte leva a sobra dos centavos.
        const idx = repMonths(rep).indexOf(month), full = new Map();
        linesOf(rep.ocp).forEach(l => {
          if (linhaOf(l.categoria) === 'SEMREPASSE') { fora += num(l.comissao) / nParc; return; }
          const rows = cadastroFor(l.cliente, l.categoria), c = num(l.comissao);
          if (!rows.length) { const k = l.cliente + ' [' + (linhaOf(l.categoria) || '—') + ']'; semRca.set(k, (semRca.get(k) || 0) + c / nParc); return; }
          rows.forEach(r => [[r.rca, r.pct_rca], [r.supervisor, r.pct_supervisor]].forEach(([pes, pc]) => { if (pes && num(pc)) { const k = pes + '|' + num(pc); full.set(k, (full.get(k) || 0) + c); } }));
        });
        const tot = new Map(); full.forEach((base, k) => { const pes = k.slice(0, k.lastIndexOf('|')), pc = num(k.slice(k.lastIndexOf('|') + 1)); tot.set(pes, (tot.get(pes) || 0) + Math.round(base * pc + 1e-7) / 100); });
        tot.forEach((v, pes) => { const parte = r2(v / nParc); add(pes, repr, idx < nParc - 1 ? parte : r2(v - parte * (nParc - 1))); });
        return;
      }
      linesOf(rep.ocp).forEach(l => {
        if (linhaOf(l.categoria) === 'SEMREPASSE') { fora += num(l.comissao); return; }
        const rows = cadastroFor(l.cliente, l.categoria), c = num(l.comissao);
        if (!rows.length) { const k = l.cliente + ' [' + (linhaOf(l.categoria) || '—') + ']'; semRca.set(k, (semRca.get(k) || 0) + c); return; }
        rows.forEach(r => {
          if (r.rca && num(r.pct_rca)) addBase(r.rca, repr, c, num(r.pct_rca));
          if (r.supervisor && num(r.pct_supervisor)) addBase(r.supervisor, repr, c, num(r.pct_supervisor));
        });
      });
    });
    (REP.data.outras || []).filter(o => String(o.pagamento_rca) === month).forEach(o => add(o.pessoa, o.representada, num(o.valor)));
    people.forEach(o => {
      Object.entries(o.bases).forEach(([k, base]) => { const [repr, p] = [k.slice(0, k.lastIndexOf('|')), num(k.slice(k.lastIndexOf('|') + 1))]; o.por[repr] = (o.por[repr] || 0) + Math.round(base * p + 1e-7) / 100; });
      Object.keys(o.por).forEach(r => { o.por[r] = r2(o.por[r]); }); o.total = r2(Object.values(o.por).reduce((s, v) => s + v, 0));
    });
    return { reps, people: Array.from(people.values()).sort((a, b) => b.total - a.total), semRca: Array.from(semRca.entries()).sort((a, b) => b[1] - a[1]), reprs: Array.from(reprs), fora: r2(fora) };
  }

  /* ───────── análises da tela nova ───────── */
  const monthsBetween = (a, b) => { const out = []; let [y, m] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number); while (y < yb || (y === yb && m <= mb)) { out.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } } return out; };
  function reportMonth(ocp) {
    const c = new Map(); linesOf(ocp).forEach(l => { const m = String(l.pagamento || '').slice(0, 7); if (/^\d{4}-\d{2}$/.test(m)) c.set(m, (c.get(m) || 0) + 1); });
    let best = '', n = -1; c.forEach((v, k) => { if (v > n) { n = v; best = k; } }); return best;
  }
  // Meses (pela data de pagamento) que têm relatório e os que faltam entre o primeiro e o mês passado.
  function coverage() {
    const map = new Map(); (REP.data.relatorios || []).filter(isDH).forEach(r => { const m = reportMonth(r.ocp); if (m) map.set(m, r.ocp); });
    const have = Array.from(map.keys()).sort(); if (!have.length) return { map, have, missing: [] };
    const prev = addMonths(new Date(), -1), last = have[have.length - 1] > prev ? have[have.length - 1] : prev;
    return { map, have, missing: monthsBetween(have[0], last).filter(m => !map.has(m)) };
  }
  // Notas que aparecem nos relatórios com saldo a pagar, mas cujo XML ainda não foi enviado.
  function openWithoutXml() {
    const notes = new Set((REP.data.notas || []).map(n => nfKey(n.numero))), by = new Map(), cov = coverage();
    dhLines().forEach(l => {
      const k = nfKey(l.fatura); if (!k) return;
      const o = by.get(k) || { nf: k, cliente: l.cliente, emissao: l.emissao, valor: num(l.valor_fatura), parc: new Map(), com: 0 };
      const key = l.vencimento + '|' + r2(num(l.valor_pago));
      if (!o.parc.has(key)) o.parc.set(key, { venc: l.vencimento, pag: l.pagamento, valor: num(l.valor_pago) });
      o.com += num(l.comissao); by.set(k, o);
    });
    const out = [];
    by.forEach(o => {
      if (notes.has(o.nf) || o.valor <= 0) return;
      const ps = Array.from(o.parc.values()).filter(p => p.valor > 0), pago = ps.reduce((s, p) => s + p.valor, 0), saldo = r2(o.valor - pago);
      if (saldo <= 1 || !ps.length) return;
      const min = Math.min.apply(null, ps.map(p => p.valor)), raw = min > 0 ? Math.round(o.valor / min) : ps.length, est = raw > 12 ? null : Math.max(ps.length, raw);
      const ultimo = ps.map(p => p.pag || p.venc).filter(Boolean).sort().pop() || '';
      // Estima quando vencem as parcelas que faltam (mesmo intervalo das parcelas vistas) para separar
      // "a vencer", "pode ter sido paga em mês sem relatório" e "vencida sem pagamento".
      const vs = Array.from(new Set(ps.map(p => p.venc).filter(Boolean))).sort(), gaps = vs.slice(1).map((v, i) => daysBetween(v, vs[i])).filter(d => d > 0);
      const first = vs.length ? daysBetween(vs[0], o.emissao) : 30, step = gaps.length ? Math.min.apply(null, gaps) : (first >= 5 && first <= 35 ? first : 30);
      const faltam = Math.max(1, Math.min(12, est == null ? 1 : est - ps.length)), lastCov = cov.have[cov.have.length - 1] || '';
      const proximas = []; for (let k = 1; k <= faltam; k++) { const d = new Date(Date.parse((vs[vs.length - 1] || o.emissao) + 'T12:00:00') + step * k * 86400000); proximas.push(d.toISOString().slice(0, 7)); }
      const futuro = proximas.some(m => m > lastCov), gap = Array.from(new Set(proximas.filter(m => cov.missing.includes(m))));
      const situ = futuro ? 'aberto' : gap.length ? 'conferir' : 'vencida';
      out.push({ nf: o.nf, cliente: o.cliente, emissao: o.emissao, valor: o.valor, pago: r2(pago), saldo, vistas: ps.length, estimadas: est, ultimo, comissao: pago > 0 ? saldo * o.com / pago : null, situ, conferir: situ === 'conferir' ? gap : [] });
    });
    const ord = { vencida: 0, aberto: 1, conferir: 2 }; return out.sort((a, b) => ord[a.situ] - ord[b.situ] || b.saldo - a.saldo);
  }
  function missingRules() {
    const seen = new Map(); (REP.data.linhas || []).filter(l => linhaOf(l.categoria) !== 'SEMREPASSE').forEach(l => { const k = l.cliente + '|' + linhaOf(l.categoria); seen.set(k, (seen.get(k) || 0) + num(l.comissao)); });
    return Array.from(seen.entries()).filter(([k]) => { const [c, lin] = k.split('|'); return !cadastroFor(c, lin + '_').length; }).sort((a, b) => b[1] - a[1]);
  }
  function pendencias() {
    const out = [], cov = coverage(), nox = openWithoutXml(), op = openParcels(), venc = op.filter(r => r.alerta), miss = missingRules();
    let div = 0; (REP.data.relatorios || []).forEach(r => { div += conciliation(r.ocp).filter(x => x.status === 'bad').length; });
    if (cov.missing.length) out.push({ cor: '#fbbf24', n: cov.missing.length, t: cov.missing.length + (cov.missing.length > 1 ? ' meses' : ' mês') + ' sem relatório da De Heus', d: 'Faltam: ' + cov.missing.map(monthLabel).join(', ') + '. Parcelas pagas nesses meses aparecem como em aberto.', go: 'relatorios' });
    const noxF = nox.filter(r => r.situ !== 'conferir'); if (noxF.length) out.push({ cor: '#fb7185', n: noxF.length, t: noxF.length + ' nota(s) com saldo em aberto sem XML', d: 'Saldo de ' + brl(noxF.reduce((s, r) => s + r.saldo, 0)) + ' pelos relatórios. Suba o XML para acompanhar as parcelas.', go: 'receber', sub: 'semxml' });
    if (venc.length) out.push({ cor: '#fb7185', n: venc.length, t: venc.length + ' parcela(s) vencida(s) sem pagamento nos relatórios', d: brl(venc.reduce((s, r) => s + r.valor, 0)) + ' · confira com a De Heus.', go: 'receber', sub: 'xml' });
    if (div) out.push({ cor: '#fb7185', n: div, t: div + ' divergência(s) entre relatório e XML', d: 'Pagamento ou valor da nota diferente do XML (todos os relatórios).', go: 'conferencia', f: 'bad' });
    if (miss.length) out.push({ cor: '#22d3ee', n: miss.length, t: miss.length + ' cliente(s) dos relatórios sem regra de divisão', d: 'A comissão deles não entra no repasse aos RCAs.', go: 'regras' });
    return out;
  }

  /* ───────── cadastros (pré-cadastro) ───────── */
  const TABLES = {
    clientes: { title: 'Clientes', sub: 'Pré-cadastro dos clientes da representação. O nome deve ficar igual ao que vem no relatório da De Heus. Marque "Ocultar" para tirar o cliente de todas as contas sem apagar os dados (ex.: compras diretas da Rebanho).', key: 'nome',
      cols: [{ f: 'conta', t: 'Código De Heus', w: 110 }, { f: 'nome', t: 'Nome (como vem no relatório)', w: 240 }, { f: 'documento', t: 'CNPJ / CPF', w: 140 }, { f: 'cidade', t: 'Cidade', w: 130 }, { f: 'uf', t: 'UF', w: 50 }, { f: 'rca', t: 'RCA', list: 'rpPessoas', w: 130 }, { f: 'supervisor', t: 'Supervisor', list: 'rpSup', w: 130 }, { f: 'observacao', t: 'Observação', w: 160 }, { f: 'ativo', t: 'Ativo', type: 'check' }, { f: 'ocultar', t: 'Ocultar', type: 'check', off: true }] },
    pessoas: { title: 'RCAs e supervisores', sub: 'Quem recebe parte da comissão. O % padrão já vem preenchido quando você cria uma regra de divisão.', key: 'nome',
      cols: [{ f: 'nome', t: 'Nome', w: 180 }, { f: 'funcao', t: 'Função', type: 'select', opts: ['RCA', 'Supervisor', 'Outro'] }, { f: 'supervisor', t: 'Supervisor (do RCA)', list: 'rpSup', w: 150 }, { f: 'pct_padrao', t: '% padrão', type: 'num' }, { f: 'observacao', t: 'Observação', w: 200 }, { f: 'ativo', t: 'Ativo', type: 'check' }] },
    representadas: { title: 'Representadas', sub: 'Empresas que a Rebanho representa. Aparecem na lista de valores do repasse.', key: 'nome',
      cols: [{ f: 'nome', t: 'Nome', w: 180 }, { f: 'cnpj', t: 'CNPJ', w: 150 }, { f: 'pct_padrao', t: '% comissão típica', type: 'num' }, { f: 'observacao', t: 'Observação', w: 240 }, { f: 'ativo', t: 'Ativo', type: 'check' }] }
  };
  const isOn = v => !/^(nao|não|n|0|false|inativo)$/i.test(String(v == null ? '' : v).trim());
  const pessoasAll = () => REP.data.pessoas || [];
  function names() {
    const p = pessoasAll().filter(x => isOn(x.ativo)), rc = REP.data.rcas || [], cad = REP.data.cadastro || [];
    const all = Array.from(new Set(p.map(x => x.nome).concat(rc.map(r => r.name), rc.map(r => r.supervisor), cad.map(r => r.rca), cad.map(r => r.supervisor)).filter(Boolean))).sort();
    const sup = Array.from(new Set(p.filter(x => x.funcao === 'Supervisor').map(x => x.nome).concat(rc.map(r => r.supervisor), cad.map(r => r.supervisor)).filter(Boolean))).sort();
    const cli = Array.from(new Set((REP.data.clientes || []).map(c => c.nome).concat((REP.data.linhas || []).map(l => l.cliente), (REP.data.notas || []).map(n => n.cliente)).filter(Boolean))).sort();
    const repr = Array.from(new Set((REP.data.representadas || []).filter(x => isOn(x.ativo)).map(x => x.nome).concat(['De Heus', 'Vetanco', 'DeLaval', 'Farenzena', 'Danbred']))).sort();
    return { all, sup, cli, repr };
  }
  function datalists() {
    const n = names(), dl = (id, arr) => `<datalist id="${id}">${arr.map(x => `<option value="${h(x)}">`).join('')}</datalist>`;
    return dl('rpPessoas', n.all) + dl('rpSup', n.sup) + dl('rpCli', n.cli) + dl('rpRepr', n.repr);
  }
  function pctPadrao(nome, fallback) { const p = pessoasAll().find(x => norm(x.nome) === norm(nome)); return p && String(p.pct_padrao) !== '' ? num(p.pct_padrao) : fallback; }
  function clienteInfo(nome) { const c = norm(nome); return (REP.data.clientes || []).find(x => { const k = norm(x.nome); return k && (k === c || c.startsWith(k) || k.startsWith(c)); }); }

  /* ───────── tela ───────── */
  const ICONS = {
    painel: 'M4 13h6V4H4zM14 20h6v-9h-6zM14 4v4h6V4zM4 20h6v-4H4z', conferencia: 'M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h11',
    receber: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0', repasse: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8',
    notas: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6', relatorios: 'M3 3v18h18M7 15l4-4 3 3 5-6',
    clientes: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6', pessoas: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0',
    representadas: 'M4 7h16v12H4zM8 7V4h8v3M4 12h16', regras: 'M4 6h16M4 12h10M4 18h6M17 13l3 3-4 4h-3v-3z',
    xml: 'M12 3v12M7 8l5-5 5 5M4 17v3h16v-3', rel: 'M12 3v12M7 8l5-5 5 5M4 17v3h16v-3'
  };
  const icon = p => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`;
  const SECTIONS = [
    ['Acompanhamento', [['painel', 'Painel'], ['conferencia', 'Conferência'], ['receber', 'A receber'], ['repasse', 'Repasse aos RCAs']]],
    ['Arquivos', [['notas', 'Notas fiscais (XML)'], ['relatorios', 'Relatórios de comissão']]],
    ['Cadastros', [['clientes', 'Clientes'], ['pessoas', 'RCAs e supervisores'], ['representadas', 'Representadas'], ['regras', 'Regras de divisão']]]
  ];
  const PAL = ['#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#60a5fa', '#f472b6', '#2dd4bf', '#c084fc', '#94a3b8'];
  const hexA = (hex, a) => { const m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const grad = (color, horiz) => c => { const ch = c.chart, a = ch.chartArea; if (!a || typeof color !== 'string' || color[0] !== '#') return color; const g = horiz ? ch.ctx.createLinearGradient(a.left, 0, a.right, 0) : ch.ctx.createLinearGradient(0, a.bottom, 0, a.top); g.addColorStop(0, hexA(color, .18)); g.addColorStop(1, color); return g; };
  const GLOW = { id: 'rpGlow', beforeDatasetsDraw(c) { c.ctx.save(); c.ctx.shadowColor = 'rgba(34,211,238,.35)'; c.ctx.shadowBlur = 14; }, afterDatasetsDraw(c) { c.ctx.restore(); } };
  const cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const shortMoney = v => { v = num(v); const a = Math.abs(v); return 'R$ ' + (a >= 1e6 ? (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi' : a >= 1e3 ? (v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil' : v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })); };
  function killCharts() { (REP.charts || []).forEach(c => { try { c.destroy(); } catch (e) { } }); REP.charts = []; }
  function chart(id, type, labels, datasets, opts) {
    opts = opts || {};
    const el = qs('#' + id); if (!el) return;
    const box = el.closest('.rp-chart');
    if (!labels.length) { box.innerHTML = '<div class="rp-empty">Sem dados ainda.</div>'; return; }
    if (typeof Chart !== 'function') { box.innerHTML = '<div class="rp-empty">Gráfico indisponível neste navegador.</div>'; return; }
    const round = type === 'doughnut', horiz = !!opts.horizontal, multi = datasets.length > 1;
    const axis = money => ({ grid: { display: money, color: 'rgba(148,163,255,.08)', drawTicks: false }, border: { display: false }, stacked: !!opts.stacked, ticks: { color: '#7f8fb8', padding: 6, maxRotation: 0, autoSkipPadding: 14, font: { size: 10, family: 'Consolas, ui-monospace, monospace' }, ...(money ? { callback: shortMoney } : {}) } });
    const c = new Chart(el, {
      type: round ? 'doughnut' : 'bar',
      data: { labels, datasets: datasets.map((d, i) => { const o = Object.assign({ backgroundColor: round ? labels.map((_, k) => PAL[k % PAL.length]) : PAL[i % PAL.length], borderColor: round ? '#0a1128' : 'transparent', borderWidth: round ? 3 : 0, borderRadius: round ? 0 : 8, borderSkipped: false, maxBarThickness: 38, hoverOffset: round ? 10 : 0 }, d); if (!round) { const base = o.backgroundColor; o.hoverBackgroundColor = base; o.backgroundColor = grad(base, horiz); } return o; }) },
      plugins: [GLOW],
      options: { responsive: true, maintainAspectRatio: false, indexAxis: horiz ? 'y' : 'x',
        animation: { duration: 900, easing: 'easeOutQuart' },
        plugins: { legend: { display: round || multi, position: round ? 'right' : 'bottom', labels: { boxWidth: 8, usePointStyle: true, color: '#b8c4e8', padding: 14, font: { size: 11 }, generateLabels: ch => Chart.defaults.plugins.legend.labels.generateLabels(ch).map(l => { const d = ch.data.datasets[l.datasetIndex]; if (!round && d && typeof d.hoverBackgroundColor === 'string') l.fillStyle = l.strokeStyle = d.hoverBackgroundColor; return l; }) } },
          tooltip: { backgroundColor: 'rgba(8,13,32,.96)', titleColor: '#ffffff', bodyColor: '#cbd5ff', borderColor: 'rgba(34,211,238,.45)', borderWidth: 1, padding: 12, cornerRadius: 10, titleFont: { weight: '700' }, bodyFont: { family: 'Consolas, ui-monospace, monospace' }, callbacks: { label: ctx => (multi ? ctx.dataset.label + ': ' : (round ? ctx.label + ': ' : '')) + brl(ctx.raw) } } },
        ...(round ? { cutout: '70%' } : { scales: { x: axis(horiz), y: axis(!horiz) } }),
        ...(opts.pick ? { onClick: (e, els) => { const i = els && els.length ? els[0].index : -1; if (i >= 0 && opts.pick.values[i] != null) opts.pick.set(opts.pick.values[i]); }, onHover: (e, els) => { const t = e && e.native && e.native.target; if (t) t.style.cursor = els && els.length ? 'pointer' : 'default'; } } : {}) }
    });
    if (opts.pick && opts.pick.sel) { const k = opts.pick.values.indexOf(opts.pick.sel); if (k >= 0) { c.data.datasets.forEach(d => { const fade = col => typeof col === 'string' && /^#[0-9a-f]{6}$/i.test(col) ? col + '40' : 'rgba(127,143,184,.25)'; const base = Array.isArray(d.backgroundColor) ? d.backgroundColor : labels.map(() => d.hoverBackgroundColor || d.backgroundColor); d.backgroundColor = base.map((col, j) => j === k ? (typeof col === 'string' ? col : (d.hoverBackgroundColor || col)) : fade(typeof col === 'string' ? col : d.hoverBackgroundColor)); }); c.update('none'); } }
    REP.charts.push(c);
  }

  function css() {
    if (qs('#repStyle3')) return; const old = qs('#repStyle2'); if (old) old.remove();
    const s = document.createElement('style'); s.id = 'repStyle3';
    s.textContent = `.rp{--c1:#22d3ee;--c2:#a78bfa;--c3:#34d399;--c4:#fbbf24;--c5:#fb7185;--ink:#e6ecff;--mut:#8ea0c8;--line:rgba(148,163,255,.14);--glass:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.018));--mono:"JetBrains Mono","SF Mono","Cascadia Mono",Consolas,ui-monospace,monospace;
position:relative;display:grid;gap:16px;color:var(--ink);color-scheme:dark;padding:18px;border-radius:24px;isolation:isolate;overflow:hidden;
background:radial-gradient(900px 420px at 8% -8%,rgba(34,211,238,.16),transparent 60%),radial-gradient(800px 480px at 100% 0%,rgba(167,139,250,.18),transparent 60%),radial-gradient(700px 500px at 50% 110%,rgba(52,211,153,.08),transparent 60%),linear-gradient(180deg,#070c1d,#0a1128 55%,#070c1d);
box-shadow:0 30px 80px -30px rgba(7,12,29,.75),inset 0 0 0 1px rgba(148,163,255,.10)}
.rp:before{content:"";position:absolute;inset:0;z-index:-1;pointer-events:none;background-image:linear-gradient(rgba(148,163,255,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(148,163,255,.05) 1px,transparent 1px);background-size:36px 36px;-webkit-mask-image:radial-gradient(ellipse at 50% 0%,#000 30%,transparent 78%);mask-image:radial-gradient(ellipse at 50% 0%,#000 30%,transparent 78%)}
.rp ::selection{background:rgba(34,211,238,.35)}
.rp *::-webkit-scrollbar{width:10px;height:10px}.rp *::-webkit-scrollbar-track{background:transparent}.rp *::-webkit-scrollbar-thumb{background:rgba(148,163,255,.22);border-radius:10px;border:2px solid transparent;background-clip:padding-box}.rp *::-webkit-scrollbar-thumb:hover{background-color:rgba(34,211,238,.45)}
.rp a{color:var(--c1);text-decoration:none}.rp a:hover{text-shadow:0 0 12px rgba(34,211,238,.6)}
/* hero */
.rp-hero{position:relative;overflow:hidden;border-radius:20px;padding:24px 26px;display:grid;gap:20px;color:#fff;
background:radial-gradient(500px 220px at 85% 0%,rgba(167,139,250,.28),transparent 70%),radial-gradient(420px 220px at 0% 100%,rgba(34,211,238,.22),transparent 70%),linear-gradient(135deg,rgba(17,27,64,.92),rgba(11,18,44,.92));
border:1px solid rgba(148,163,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.08),0 20px 50px -25px rgba(34,211,238,.35)}
.rp-hero:after{content:"";position:absolute;left:-30%;right:-30%;top:0;height:1px;background:linear-gradient(90deg,transparent,rgba(34,211,238,.9),rgba(167,139,250,.9),transparent);animation:rpScan 6s ease-in-out infinite;opacity:.8;pointer-events:none}
@keyframes rpScan{0%{transform:translateY(0)}50%{transform:translateY(240px);opacity:.15}100%{transform:translateY(0)}}
.rp-hero-head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start;position:relative;z-index:1}
.rp-eyebrow{font:600 11px/1 var(--mono);letter-spacing:.18em;text-transform:uppercase;color:var(--c1);display:inline-flex;gap:8px;align-items:center}
.rp-eyebrow:before{content:"";width:8px;height:8px;border-radius:50%;background:var(--c3);box-shadow:0 0 0 4px rgba(52,211,153,.15),0 0 12px var(--c3);animation:rpPulse 2s ease-in-out infinite}
@keyframes rpPulse{50%{box-shadow:0 0 0 7px rgba(52,211,153,0),0 0 18px var(--c3)}}
.rp-hero h1{margin:10px 0 6px;font-size:34px;font-weight:850;letter-spacing:-.04em;line-height:1;background:linear-gradient(90deg,#fff 0%,#c7d2fe 45%,var(--c1) 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.rp-hero p{margin:0;color:#aab6dc;font-size:13px}
.rp-live{display:inline-block;margin-top:10px;font:500 11px var(--mono);color:#7f8fb8;letter-spacing:.04em}
.rp-actions{display:flex;gap:10px;flex-wrap:wrap}
.rp-hero-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;position:relative;z-index:1}
.rp-hk{--a:var(--c1);position:relative;overflow:hidden;background:var(--glass);border:1px solid var(--line);border-radius:16px;padding:14px 16px 13px;backdrop-filter:blur(8px);transition:transform .25s ease,border-color .25s ease,box-shadow .25s ease}
.rp-hk:nth-child(2){--a:var(--c2)}.rp-hk:nth-child(3){--a:var(--c3)}.rp-hk:nth-child(4){--a:var(--c4)}
.rp-hk:before{content:"";position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,var(--a),transparent);box-shadow:0 0 14px var(--a)}
.rp-hk:after{content:"";position:absolute;width:120px;height:120px;right:-50px;top:-60px;border-radius:50%;background:radial-gradient(circle,var(--a),transparent 70%);opacity:.18}
.rp-hk:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--a) 55%,transparent);box-shadow:0 12px 30px -16px var(--a)}
.rp-hk small{display:block;font:600 10.5px var(--mono);color:#9fb0d6;text-transform:uppercase;letter-spacing:.1em}
.rp-hk b{display:block;font:700 24px/1.15 var(--mono);margin:8px 0 4px;letter-spacing:-.02em;color:#fff;text-shadow:0 0 22px color-mix(in srgb,var(--a) 45%,transparent);font-variant-numeric:tabular-nums}
.rp-hk span{font-size:12px;color:#8ea0c8}
/* botões */
.rp-btn{position:relative;border:0;border-radius:11px;padding:9px 15px;font:700 13px inherit;cursor:pointer;display:inline-flex;gap:8px;align-items:center;line-height:1.1;transition:transform .15s ease,box-shadow .2s ease,background .2s ease,border-color .2s ease;color:var(--ink)}
.rp-btn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.rp-btn:hover{transform:translateY(-1px)}.rp-btn:active{transform:translateY(0)}
.rp-btn.light{background:rgba(255,255,255,.06);color:#fff;border:1px solid rgba(148,163,255,.3);backdrop-filter:blur(6px)}.rp-btn.light:hover{border-color:var(--c1);box-shadow:0 0 0 3px rgba(34,211,238,.12),0 0 20px -4px rgba(34,211,238,.6)}
.rp-btn.gold{background:linear-gradient(135deg,#fcd34d,#f0b43c 55%,#f59e0b);color:#1b1505;box-shadow:0 8px 24px -10px rgba(251,191,36,.8)}.rp-btn.gold:hover{box-shadow:0 10px 30px -8px rgba(251,191,36,.95)}
.rp-btn.pri{background:linear-gradient(135deg,#06b6d4,#6366f1 60%,#8b5cf6);color:#fff;box-shadow:0 8px 24px -10px rgba(99,102,241,.9)}.rp-btn.pri:hover{box-shadow:0 10px 30px -8px rgba(34,211,238,.9)}
.rp-btn.ghost{background:rgba(255,255,255,.04);color:#cdd7f5;border:1px solid var(--line)}.rp-btn.ghost:hover{border-color:rgba(34,211,238,.6);color:#fff;background:rgba(34,211,238,.08)}
.rp-btn.mini{padding:5px 9px;font-size:12px;border-radius:8px}.rp-btn:disabled{opacity:.45;cursor:default;transform:none;box-shadow:none}
/* status e mensagens */
.rp-status{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.rp-status:empty{display:none}
.rep-tag{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:650;white-space:nowrap;border:1px solid transparent}
.rep-ok{background:rgba(52,211,153,.12);color:#6ee7b7;border-color:rgba(52,211,153,.28)}
.rep-warn{background:rgba(251,191,36,.12);color:#fcd34d;border-color:rgba(251,191,36,.3)}
.rep-bad{background:rgba(251,113,133,.12);color:#fda4af;border-color:rgba(251,113,133,.3)}
.rep-info{background:rgba(34,211,238,.10);color:#67e8f9;border-color:rgba(34,211,238,.28)}
.rep-nx{background:rgba(148,163,184,.10);color:#cbd5e1;border-color:rgba(148,163,184,.28)}
.rep-table .rep-tag{white-space:normal;line-height:1.3}
body.rp-full .main{max-width:none!important;padding:14px 18px 40px!important}body.rp-full .topbar{display:none!important}body.rp-full #content{max-width:none!important;width:100%}body.rp-full .rp{border-radius:20px}
@media(min-width:1600px){body.rp-full .rp-layout{grid-template-columns:260px minmax(0,1fr)}body.rp-full .rp-chart{height:320px}body.rp-full .rep-scroll{max-height:72vh}}
#repBusy:not([hidden]):before{content:"";width:10px;height:10px;border-radius:50%;border:2px solid rgba(103,232,249,.3);border-top-color:#67e8f9;animation:rpSpin .8s linear infinite}
@keyframes rpSpin{to{transform:rotate(360deg)}}
.rep-msg{font-size:13px}.rep-note{font-size:12px;color:var(--mut);margin-top:6px}
/* layout e menu */
.rp-layout{display:grid;grid-template-columns:236px minmax(0,1fr);gap:16px;align-items:start}
.rp-nav{background:var(--glass);border:1px solid var(--line);border-radius:18px;padding:10px;position:sticky;top:12px;display:grid;gap:3px;backdrop-filter:blur(10px)}
.rp-nav h6{margin:12px 10px 5px;font:600 10px var(--mono);letter-spacing:.18em;text-transform:uppercase;color:#6576a3}.rp-nav h6:first-child{margin-top:4px}
.rp-nav button{position:relative;display:flex;align-items:center;gap:10px;border:1px solid transparent;background:none;border-radius:11px;padding:9px 10px;font:600 13px inherit;color:#aebbe0;cursor:pointer;text-align:left;width:100%;transition:background .2s ease,color .2s ease,border-color .2s ease}
.rp-nav button svg{width:17px;height:17px;flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;opacity:.85}
.rp-nav button:hover{background:rgba(148,163,255,.07);color:#fff}
.rp-nav button.on{color:#fff;background:linear-gradient(90deg,rgba(34,211,238,.16),rgba(167,139,250,.10));border-color:rgba(34,211,238,.3);box-shadow:inset 0 0 18px -8px rgba(34,211,238,.6)}
.rp-nav button.on:before{content:"";position:absolute;left:-1px;top:8px;bottom:8px;width:3px;border-radius:3px;background:var(--c1);box-shadow:0 0 12px var(--c1)}
.rp-nav button.on svg{color:var(--c1);opacity:1;filter:drop-shadow(0 0 6px rgba(34,211,238,.7))}
.rp-badge{margin-left:auto;background:rgba(251,113,133,.16);color:#fda4af;border:1px solid rgba(251,113,133,.35);border-radius:999px;font:700 10.5px var(--mono);padding:1px 7px}
.rp-nav button.on .rp-badge{background:rgba(251,191,36,.18);color:#fcd34d;border-color:rgba(251,191,36,.4)}
.rp-nav .rep-note{color:#6576a3}
.rp-main{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;min-width:0;animation:rpIn .35s ease both}
@keyframes rpIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.rp-main>*,.rp-grid>*,.rep-card{min-width:0}.rp select{max-width:100%;min-width:0}.rp .rep-row label{flex-wrap:wrap;max-width:100%;min-width:0}
/* cartões */
.rep-card{position:relative;background:var(--glass);border:1px solid var(--line);border-radius:18px;padding:18px 20px;backdrop-filter:blur(10px);box-shadow:inset 0 1px 0 rgba(255,255,255,.05),0 18px 40px -28px rgba(0,0,0,.8);transition:border-color .25s ease}
.rep-card:hover{border-color:rgba(148,163,255,.24)}
.rep-card h3{margin:0 0 4px;font-size:16px;font-weight:750;letter-spacing:-.01em;color:#fff;display:flex;align-items:center;gap:9px}
.rep-card h3:before{content:"";width:6px;height:16px;border-radius:3px;background:linear-gradient(180deg,var(--c1),var(--c2));box-shadow:0 0 10px rgba(34,211,238,.6);flex:none}
.rep-card p.rep-sub,.rep-sub{margin:0 0 12px;color:var(--mut);font-size:13px}.rep-sub b{color:#cdd7f5}
.rp-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start;margin-bottom:12px}.rp-head h3{margin:0 0 4px}.rp-head p{margin:0!important}
.rp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.rp-grid .wide{grid-column:1/-1}
.rp-chart{position:relative;height:280px}
.rep-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}
.rep-kpi{position:relative;border:1px solid var(--line);border-radius:14px;padding:12px 14px 12px 16px;background:rgba(255,255,255,.025);overflow:hidden}
.rep-kpi:before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:2px;border-radius:2px;background:linear-gradient(180deg,var(--c1),var(--c2))}
.rep-kpi small{display:block;color:#9fb0d6;font:600 10.5px var(--mono);text-transform:uppercase;letter-spacing:.08em}
.rep-kpi b{display:block;margin-top:6px;font:700 20px var(--mono);color:#fff;font-variant-numeric:tabular-nums}
/* abas */
.rep-tabs{display:inline-flex;gap:4px;flex-wrap:wrap;padding:4px;border-radius:12px;background:rgba(255,255,255,.035);border:1px solid var(--line)}
.rep-tabs button{border:0;background:transparent;border-radius:9px;padding:7px 13px;font:600 13px inherit;cursor:pointer;color:#aebbe0;transition:all .2s ease}
.rep-tabs button:hover{color:#fff;background:rgba(148,163,255,.08)}
.rep-tabs button.on{background:linear-gradient(135deg,rgba(34,211,238,.22),rgba(167,139,250,.22));color:#fff;box-shadow:inset 0 0 0 1px rgba(34,211,238,.35),0 0 16px -6px rgba(34,211,238,.8)}
/* tabelas */
.rep-scroll{max-height:560px;overflow:auto;border:1px solid var(--line);border-radius:14px;background:rgba(5,9,24,.35)}
.rep-table{width:100%;border-collapse:collapse;font-size:13px;background:transparent;color:#d5ddf7}
.rep-table th{position:sticky;top:0;z-index:1;background:#0e1633;text-align:left;padding:10px;border-bottom:1px solid rgba(34,211,238,.22);color:#8ea0c8;white-space:nowrap;font:600 10.5px var(--mono);text-transform:uppercase;letter-spacing:.08em}
.rep-table td{padding:8px 10px;border-bottom:1px solid rgba(148,163,255,.07);vertical-align:middle;white-space:normal}
.rep-table tbody tr{transition:background .15s ease}.rep-table tbody tr:hover td{background:rgba(34,211,238,.05)}
.rep-table tbody tr:hover td:first-child{box-shadow:inset 2px 0 0 var(--c1)}
.rep-table td.n,.rep-table th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.rep-table td.n{font-family:var(--mono);font-size:12.5px;color:#e6ecff}
.rep-table tfoot td{font-weight:700;background:#101a3a;position:sticky;bottom:0;border-top:1px solid rgba(34,211,238,.25);color:#fff}
.rep-table tbody td[colspan]{color:var(--mut)!important;text-align:center;padding:22px}
/* campos */
.rep-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.rep-row label,.rp label{font-size:13px;color:#aebbe0;display:flex;gap:8px;align-items:center}
.rp select,.rp input:not([type=checkbox]):not([type=file]),.rp-search{height:auto;border:1px solid rgba(148,163,255,.2);border-radius:9px;padding:7px 10px;font:inherit;font-size:13px;background:rgba(255,255,255,.045);color:var(--ink);outline:none;transition:border-color .2s ease,box-shadow .2s ease,background .2s ease}
.rp select:focus,.rp input:focus,.rp-search:focus{border-color:var(--c1);background:rgba(34,211,238,.06);box-shadow:0 0 0 3px rgba(34,211,238,.14)}
.rp select option{background:#0e1633;color:var(--ink)}
.rp input::placeholder{color:#5f6f99}
.rep-table input:not([type=checkbox]){width:100%;box-sizing:border-box;background:rgba(255,255,255,.03);border-color:rgba(148,163,255,.12)}
.rep-table input.rep-num{max-width:84px;text-align:right;font-family:var(--mono)}
.rp input[type=checkbox]{width:16px;height:16px;accent-color:#22d3ee}
.rp-toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0 12px}
.rp-search{flex:1 1 240px;padding:9px 12px 9px 34px;border-radius:11px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238ea0c8' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-3.5-3.5'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:11px center}
.rp-dirty{color:#fcd34d;font:700 12px var(--mono);letter-spacing:.04em;padding:4px 10px;border-radius:999px;background:rgba(251,191,36,.1);border:1px solid rgba(251,191,36,.3);animation:rpPulse2 1.6s ease-in-out infinite}
@keyframes rpPulse2{50%{box-shadow:0 0 14px -2px rgba(251,191,36,.6)}}
/* alertas */
.rp-alerts{display:grid;gap:8px}
.rp-alert{display:flex;gap:14px;align-items:center;border:1px solid var(--line);border-radius:14px;padding:12px 14px;cursor:pointer;background:rgba(255,255,255,.025);text-align:left;font:inherit;width:100%;color:var(--ink);transition:all .2s ease}
.rp-alert:hover{border-color:rgba(34,211,238,.45);background:rgba(34,211,238,.05);transform:translateX(2px)}
.rp-alert i{width:10px;height:10px;border-radius:50%;flex:none;box-shadow:0 0 0 4px rgba(255,255,255,.04),0 0 14px currentColor}
.rp-alert b{color:#fff;font-size:14px}.rp-alert span{color:var(--mut);font-size:12px;display:block;margin-top:2px}
.rp-alert em{margin-left:auto;font-style:normal;color:var(--c1);font:700 12px var(--mono);white-space:nowrap;letter-spacing:.03em}
.rp-ok-box{display:flex;gap:10px;align-items:center;padding:14px 16px;border-radius:14px;background:rgba(52,211,153,.08);border:1px solid rgba(52,211,153,.3);color:#6ee7b7;font-weight:650;box-shadow:inset 0 0 24px -12px rgba(52,211,153,.6)}
.rp-months{display:flex;flex-wrap:wrap;gap:6px}.rp-chip{padding:4px 11px;border-radius:999px;font:600 11.5px var(--mono);letter-spacing:.02em}
.rp-drag{outline:2px dashed var(--c1);outline-offset:-8px;box-shadow:0 0 0 6px rgba(34,211,238,.1),0 30px 80px -30px rgba(34,211,238,.6)}
.rp-empty{padding:30px;text-align:center;color:var(--mut);font-size:13px}
.rp-warnbox{background:rgba(251,191,36,.05)!important;border-color:rgba(251,191,36,.28)!important}
@media(prefers-reduced-motion:reduce){.rp *,.rp:before,.rp-hero:after{animation:none!important;transition:none!important}}
@media(max-width:900px){.rp{padding:12px;border-radius:18px}.rp-layout{grid-template-columns:1fr}.rp-nav{position:static;display:flex;overflow-x:auto;gap:4px}.rp-nav h6,.rp-nav .rep-note{display:none}.rp-nav button{white-space:nowrap;width:auto}.rp-nav button.on:before{display:none}.rp-grid{grid-template-columns:1fr}.rp-hero{padding:18px}.rp-hero h1{font-size:26px}}
.rep-wrap{display:grid;gap:16px}.rp [hidden]{display:none!important}.rp input.rp-search{padding-left:34px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%238ea0c8' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-3.5-3.5'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:11px center}.rep-table tbody tr:hover{background:transparent}`;
    document.head.append(s);
  }
  function setBusy(on, text) { REP.busy = on; const b = qs('#repBusy'); if (b) { b.hidden = !on; b.textContent = text || 'Processando…'; } qsa('.rp button, .rp input, .rp select').forEach(x => { if (x.dataset.keep !== '1') x.disabled = on; }); }
  function msg(text, kind) { const m = qs('#repMsg'); if (m) { m.className = 'rep-msg rep-tag rep-' + (kind || 'info'); m.textContent = text; m.hidden = !text; } }
  function table(headers, rows, foot) {
    return `<div class="rep-scroll"><table class="rep-table"><thead><tr>${headers.map(x => `<th class="${x.n ? 'n' : ''}">${h(x.t || x)}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${headers.length}" style="color:#8ea0c8">Nada para mostrar.</td></tr>`}</tbody>${foot ? `<tfoot><tr>${foot}</tr></tfoot>` : ''}</table></div>`;
  }
  function copyTsv(rows) { const t = rows.map(r => r.map(v => typeof v === 'number' ? String(r2(v)).replace('.', ',') : String(v == null ? '' : v)).join('\t')).join('\n'); navigator.clipboard?.writeText(t).then(() => msg('Tabela copiada. É só colar no Excel.', 'ok'), () => msg('Não consegui copiar automaticamente.', 'warn')); }
  function go(sec, sub) { REP.tab = sec; if (sub) REP.sub = sub; render(); const m = qs('.rp-main'); if (m && m.scrollIntoView) m.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  // Clientes ocultos: os dados continuam salvos na planilha, mas saem de todas as contas e telas.
  // As compras diretas da própria Rebanho já vêm ocultas, a não ser que o cadastro diga o contrário.
  const HIDE_DEFAULT = ['REBANHO SOLUCOES'];
  const sameName = (a, b) => a && b && (a === b || a.startsWith(b) || b.startsWith(a));
  const yes = v => /^(sim|s|1|true|x)$/i.test(String(v == null ? '' : v).trim());
  function isHidden(nome) {
    const n = norm(nome); if (!n) return false;
    const row = ((REP.raw || REP.data || {}).clientes || []).find(c => sameName(norm(c.nome), n));
    if (row && String(row.ocultar || '').trim() !== '') return yes(row.ocultar);
    return HIDE_DEFAULT.some(k => n.startsWith(k));
  }
  function applyHidden() {
    const raw = REP.raw, hid = new Map();
    const keep = nome => { if (!isHidden(nome)) return true; hid.set(nome, true); return false; };
    const linhas = (raw.linhas || []).filter(l => keep(l.cliente)), notas = (raw.notas || []).filter(n => keep(n.cliente));
    const chaves = new Set(notas.map(n => String(n.chave)));
    REP.hidden = Array.from(hid.keys()).sort();
    REP.data = REP.showHidden ? raw : Object.assign({}, raw, { linhas, notas, parcelas: (raw.parcelas || []).filter(p => chaves.has(String(p.chave))) });
  }
  const repTotal = r => (REP.data.linhas || []).filter(l => String(l.ocp) === String(r.ocp)).reduce((s, l) => s + num(l.comissao), 0);
  async function load() {
    setBusy(true, 'Carregando dados da representação…');
    try { REP.raw = await call('load'); applyHidden(); }
    catch (e) { qs('#content').innerHTML = `<div class="panel">Não foi possível abrir a Representação: ${h(e.message)}</div>`; return false; }
    finally { setBusy(false); }
    const reps = (REP.data.relatorios || []).slice().sort((a, b) => String(b.enviado_em).localeCompare(String(a.enviado_em)));
    if (!REP.ocp || !reps.find(r => r.ocp === REP.ocp)) REP.ocp = reps[0] ? reps[0].ocp : '';
    const months = Array.from(new Set([].concat(...reps.map(repMonths)).concat((REP.data.outras || []).map(o => o.pagamento_rca)))).sort();
    if (!REP.month) REP.month = months.includes(addMonths(new Date(), 0)) ? addMonths(new Date(), 0) : (months[months.length - 1] || addMonths(new Date(), 1));
    return true;
  }
  async function reload(sec) { REP.data = null; if (sec) REP.tab = sec; await load(); await render(); }

  async function render() {
    css(); killCharts(); document.body.classList.add('rp-full');
    // Tela inteira só enquanto a Representação estiver aberta: se outra tela ocupar o conteúdo, volta ao normal.
    if (!REP.obs && window.MutationObserver && qs('#content')) { REP.obs = new MutationObserver(() => { const on = !!qs('#rpRoot') || state.page === 'representation'; document.body.classList.toggle('rp-full', on); }); REP.obs.observe(qs('#content'), { childList: true }); }
    const c = qs('#content'); if (!c) return;
    if (!REP.data) { c.innerHTML = '<div class="panel">Carregando…</div>'; if (!(await load())) return; }
    if (!R[REP.tab]) REP.tab = 'painel';
    const P = pendencias(), badge = {}; P.forEach(p => { badge[p.go] = (badge[p.go] || 0) + p.n; });
    const fut = openParcels().filter(r => r.situacao === 'A vencer'), div = division(REP.month);
    const yr = String(new Date().getFullYear()), linhas = REP.data.linhas || [];
    const comAno = linhas.filter(l => String(l.pagamento).startsWith(yr)).reduce((s, l) => s + num(l.comissao), 0);
    const totalRep = div.people.reduce((s, p) => s + p.total, 0);
    c.innerHTML = `<div class="rp" id="rpRoot">
      <section class="rp-hero"><div class="rp-hero-head"><div><span class="rp-eyebrow">Comissões de representação</span><h1>Representação</h1><p>De Heus e outras representadas · conferência, parcelas a receber e repasse aos RCAs</p><span class="rp-live">● dados carregados às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${(REP.data.notas || []).length} NFs · ${(REP.data.linhas || []).length} linhas de relatório</span></div>
        <div class="rp-actions"><button class="rp-btn light" id="rpUpXml" title="Pode escolher vários XMLs de uma vez">${icon(ICONS.xml)} Enviar XML das notas</button><button class="rp-btn gold" id="rpUpRel">${icon(ICONS.rel)} Enviar relatório de comissão</button>
        <input type="file" id="repXml" accept=".xml,text/xml" multiple hidden><input type="file" id="repRel" accept=".xlsx,.pdf" multiple hidden></div></div>
        <div class="rp-hero-kpis">
          <div class="rp-hk"><small>Comissão recebida em ${yr}</small><b data-count="${comAno}">${brl(comAno)}</b><span>${(REP.data.relatorios || []).length} relatório(s) enviados</span></div>
          <div class="rp-hk"><small>A repassar em ${h(monthLabel(REP.month))}</small><b data-count="${totalRep}">${brl(totalRep)}</b><span>${div.people.length} pessoa(s)</span></div>
          <div class="rp-hk"><small>Parcelas a receber (XML)</small><b data-count="${fut.reduce((s, r) => s + r.valor, 0)}">${brl(fut.reduce((s, r) => s + r.valor, 0))}</b><span>comissão estimada ${brl(fut.reduce((s, r) => s + (r.comissao || 0), 0))}</span></div>
          <div class="rp-hk"><small>Pendências</small><b data-count="${P.length}" data-int="1">${P.length}</b><span>${P.length ? 'veja no Painel' : 'tudo em dia'}</span></div>
        </div></section>
      <div class="rp-status">${REP.hidden.length || REP.showHidden ? `<span class="rep-tag ${REP.showHidden ? 'rep-warn' : 'rep-info'}" title="${h(REP.hidden.join(' · '))}">${REP.showHidden ? 'Mostrando também os clientes ocultos' : 'Ocultando ' + REP.hidden.length + ' cliente(s) (ex.: compras diretas da Rebanho). Os dados continuam salvos.'}</span><button class="rp-btn ghost mini" id="rpToggleHidden" data-keep="1">${REP.showHidden ? 'Ocultar de novo' : 'Mostrar ocultos'}</button>` : ''}<span id="repBusy" class="rep-msg rep-tag rep-info" hidden></span><span id="repMsg" class="rep-msg" hidden></span></div>
      <div class="rp-layout"><nav class="rp-nav">${SECTIONS.map(([g, items]) => `<h6>${g}</h6>` + items.map(([k, t]) => `<button data-sec="${k}" class="${REP.tab === k ? 'on' : ''}">${icon(ICONS[k])}<span>${t}</span>${badge[k] ? `<span class="rp-badge">${badge[k]}</span>` : ''}</button>`).join('')).join('')}
        <p class="rep-note" style="margin:10px">Dica: arraste XMLs ou a planilha da De Heus para qualquer lugar desta tela.</p></nav>
      <main class="rp-main" id="repBody"></main></div>${datalists()}</div>`;
    qsa('.rp-nav button').forEach(b => b.onclick = () => go(b.dataset.sec));
    const th = qs('#rpToggleHidden'); if (th) th.onclick = () => { REP.showHidden = !REP.showHidden; applyHidden(); render(); };
    const ix = qs('#repXml'), ir = qs('#repRel');
    qs('#rpUpXml').onclick = () => { if (!REP.busy) ix.click(); }; qs('#rpUpRel').onclick = () => { if (!REP.busy) ir.click(); };
    ix.onchange = () => { if (ix.files.length) uploadXml(Array.from(ix.files)); ix.value = ''; };
    ir.onchange = () => { if (ir.files.length) uploadReport(Array.from(ir.files)); ir.value = ''; };
    const root = qs('#rpRoot');
    root.ondragover = e => { e.preventDefault(); root.classList.add('rp-drag'); };
    root.ondragleave = e => { if (e.target === root) root.classList.remove('rp-drag'); };
    root.ondrop = e => {
      e.preventDefault(); root.classList.remove('rp-drag'); if (REP.busy) return;
      const fs = Array.from(e.dataTransfer.files || []), xml = fs.filter(f => /\.xml$/i.test(f.name)), xl = fs.filter(f => /\.(xlsx|pdf)$/i.test(f.name));
      if (xml.length) uploadXml(xml); else if (xl.length) uploadReport(xl); else msg('Arraste arquivos .xml (notas) ou o relatório de comissão (.xlsx ou .pdf).', 'warn');
    };
    R[REP.tab](qs('#repBody'), P);
    countUp();
  }
  // Números do topo sobem de zero até o valor (só na primeira abertura, para não cansar a vista).
  function countUp() {
    if (REP.counted || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return; REP.counted = true;
    qsa('.rp-hk b[data-count]').forEach(el => { const end = num(el.dataset.count), isInt = el.dataset.int === '1', t0 = performance.now(), dur = 1100;
      const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3), v = end * e; el.textContent = isInt ? String(Math.round(v)) : brl(v); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step); });
  }

  async function uploadXml(files) {
    setBusy(true, 'Lendo ' + files.length + ' arquivo(s)…'); const notes = [], errors = [];
    for (const f of files) { try { notes.push(await parseNFe(f)); } catch (e) { errors.push(e.message); } }
    try {
      if (!notes.length) throw new Error(errors[0] || 'Nenhuma nota válida.');
      const r = await call('saveNotes', { notes });
      await reload('notas');
      msg(`${r.added} nota(s) nova(s) e ${r.updated} atualizada(s).` + (errors.length ? ` ${errors.length} arquivo(s) com problema: ${errors.slice(0, 3).join('; ')}` : ''), errors.length ? 'warn' : 'ok');
    } catch (e) { setBusy(false); msg(e.message, 'bad'); }
  }
  async function uploadReport(files) {
    const done = [];
    for (const file of files) {
      setBusy(true, 'Lendo ' + file.name + '…');
      try {
        const rep = await parseAnyReport(file);
        if (!rep.ocp) rep.ocp = (prompt(file.name + '\nNão encontrei a ordem de compra (OCP) no arquivo. Digite o número (ex.: OCP-364507):') || '').trim().toUpperCase();
        if (!rep.ocp) throw new Error('Envio cancelado: falta a ordem de compra.');
        const exists = (REP.data.relatorios || []).find(r => r.ocp === rep.ocp);
        const sug = exists && exists.pagamento_rca ? exists.pagamento_rca : addMonths(new Date(), 1);
        const fora = rep.lines.filter(l => linhaOf(l.categoria) === 'SEMREPASSE').reduce((s2, l) => s2 + num(l.comissao), 0);
        const mes = (prompt(`${rep.representada}: relatório ${rep.ocp} (${rep.periodo || file.name}) com ${rep.lines.length} linhas e comissão de ${brl(rep.lines.reduce((s2, l) => s2 + num(l.comissao), 0))}.` + (fora ? `\n${brl(fora)} é venda direta da Rebanho e fica fora do repasse.` : '') + `\nEm que mês ele será pago aos RCAs? (formato AAAA-MM)\nObs.: o relatório de outubro da De Heus foi pago aos RCAs em dezembro.`, sug) || '').trim();
        if (!/^\d{4}-\d{2}$/.test(mes)) throw new Error('Envio cancelado: mês de pagamento inválido.');
        if (exists && !confirm(`O relatório ${rep.ocp} já foi enviado antes. Substituir pelo arquivo novo?`)) throw new Error('Envio cancelado.');
        rep.pagamento_rca = mes;
        const parc = (prompt('Dividir o repasse deste relatório em quantos meses?\n1 = paga tudo em ' + monthLabel(mes) + '. Ex.: 4 = paga um quarto por mês, a partir de ' + monthLabel(mes) + '.', '1') || '1').trim();
        rep.parcelas_rca = Math.max(1, Math.min(24, Math.floor(num(parc)) || 1));
        const r = await call('saveReport', { report: rep });
        done.push(`${r.ocp}: ${r.linhas} linhas, comissão ${brl(r.total)}`); REP.ocp = r.ocp; REP.month = mes;
      } catch (e) { setBusy(false); msg(file.name + ': ' + e.message, 'bad'); if (!done.length) return; break; }
    }
    if (done.length) { await reload('conferencia'); msg('Relatório(s) salvo(s) · ' + done.join(' · '), 'ok'); }
  }

  /* ───────── seções ───────── */
  function renderPainel(body, P) {
    const PF = REP.pf || (REP.pf = { mes: '', linha: '', cli: '' });
    const all = REP.data.linhas || [], cov = coverage();
    const mesOf = l => String(l.pagamento || '').slice(0, 7), linOf = l => linhaOf(l.categoria) || 'Outros';
    const keep = skip => l => (skip === 'mes' || !PF.mes || mesOf(l) === PF.mes) && (skip === 'linha' || !PF.linha || linOf(l) === PF.linha) && (skip === 'cli' || !PF.cli || l.cliente === PF.cli);
    const linhas = all.filter(keep('mes'));
    const byMonth = new Map(); linhas.forEach(l => { const m = String(l.pagamento || '').slice(0, 7); if (/^\d{4}-\d{2}$/.test(m)) byMonth.set(m, (byMonth.get(m) || 0) + num(l.comissao)); });
    const months = Array.from(byMonth.keys()).sort();
    const byLine = new Map(); all.filter(keep('linha')).forEach(l => { const k = linOf(l); byLine.set(k, (byLine.get(k) || 0) + num(l.comissao)); });
    const LN = { SUI: 'Suínos', RUM: 'Ruminantes', AVE: 'Aves', AQU: 'Aquicultura', ADT: 'Aditivos', MP: 'Matéria-prima', PET: 'Pet', EQU: 'Equinos', VETANCO: 'Vetanco', DELAVAL: 'DeLaval', DANBRED: 'Danbred', SEMREPASSE: 'Fora do repasse' };
    const lines = Array.from(byLine.entries()).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const byCli = new Map(); all.filter(keep('cli')).forEach(l => byCli.set(l.cliente, (byCli.get(l.cliente) || 0) + num(l.comissao)));
    const top = Array.from(byCli.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
    const fut = openParcels().filter(r => r.situacao === 'A vencer'), fm = new Map(); fut.forEach(r => { const m = r.vencimento.slice(0, 7); const o = fm.get(m) || { v: 0, c: 0 }; o.v += r.valor; o.c += r.comissao || 0; fm.set(m, o); });
    const fMonths = Array.from(fm.keys()).sort().slice(0, 8);
    const div = division(REP.month);
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>O que precisa de atenção</h3><p class="rep-sub">Clique num item para ir direto ao lugar certo.</p></div></div>
        ${P.length ? `<div class="rp-alerts">${P.map((p, i) => `<button class="rp-alert" data-i="${i}"><i style="background:${p.cor};color:${p.cor}"></i><div><b>${h(p.t)}</b><span>${h(p.d)}</span></div><em>Resolver →</em></button>`).join('')}</div>` : '<div class="rp-ok-box">✓ Tudo em dia: relatórios, notas e cadastros conferem.</div>'}
        ${cov.have.length ? `<div style="margin-top:14px"><small class="rep-note" style="display:block;margin-bottom:6px">Meses com relatório da De Heus (pela data de pagamento)</small><div class="rp-months">${monthsBetween(cov.have[0], cov.missing.length ? [cov.have[cov.have.length - 1]].concat(cov.missing).sort().pop() : cov.have[cov.have.length - 1]).map(m => cov.map.has(m) ? `<span class="rp-chip rep-ok">✓ ${monthLabel(m)}</span>` : `<span class="rp-chip rep-warn">falta ${monthLabel(m)}</span>`).join('')}</div></div>` : ''}</div>
      ${(() => { const ch = [['mes', 'Mês', PF.mes && monthLabel(PF.mes)], ['linha', 'Linha', PF.linha && (LN[PF.linha] || PF.linha)], ['cli', 'Cliente', PF.cli]].filter(x => x[2]); return `<div class="xf-bar rp-xf">${ch.length ? `<span class="xf-k">Filtrado por</span>${ch.map(x => `<span class="xf-chip is-click">${h(x[1])}: <b>${h(x[2])}</b><button type="button" class="xf-x" data-rp-xf="${x[0]}" aria-label="Tirar filtro">×</button></span>`).join('')}<button type="button" class="xf-clear" data-rp-xf="*">Limpar filtros</button>` : '<span class="xf-hint">Dica: clique numa barra ou fatia para filtrar os gráficos de comissão. Clique de novo para desfazer.</span>'}</div>`; })()}
      <div class="rp-grid">
        <div class="rep-card wide"><h3>Comissão recebida por mês</h3><p class="rep-sub">Comissão da De Heus pela data em que o cliente pagou.</p><div class="rp-chart"><canvas id="rpChMes"></canvas></div></div>
        <div class="rep-card"><h3>Comissão por linha</h3><p class="rep-sub">Todos os relatórios enviados.</p><div class="rp-chart"><canvas id="rpChLinha"></canvas></div></div>
        <div class="rep-card"><h3>Maiores clientes</h3><p class="rep-sub">Top 10 em comissão recebida.</p><div class="rp-chart"><canvas id="rpChCli"></canvas></div></div>
        <div class="rep-card"><h3>Parcelas a receber</h3><p class="rep-sub">Pelos XMLs enviados, por mês de vencimento.</p><div class="rp-chart"><canvas id="rpChRec"></canvas></div></div>
        <div class="rep-card"><h3>Repasse de ${h(monthLabel(REP.month))}</h3><p class="rep-sub">Quanto cada pessoa recebe no mês.</p><div class="rp-chart"><canvas id="rpChRep"></canvas></div></div>
      </div>`;
    qsa('.rp-alert', body).forEach(b => b.onclick = () => { const p = P[+b.dataset.i]; if (p.f) REP.concFilter = p.f; go(p.go, p.sub); });
    const redraw = () => { REP.charts.forEach(c => { try { c.destroy(); } catch (e) { } }); REP.charts = []; renderPainel(body, P); };
    const pick = (key, values) => ({ key, values, sel: PF[key], set: v => { PF[key] = PF[key] === v ? '' : v; redraw(); } });
    qsa('[data-rp-xf]', body).forEach(b => b.onclick = () => { const k = b.dataset.rpXf; if (k === '*') PF.mes = PF.linha = PF.cli = ''; else PF[k] = ''; redraw(); });
    chart('rpChMes', 'bar', months.map(monthLabel), [{ label: 'Comissão', data: months.map(m => r2(byMonth.get(m))) }], { pick: pick('mes', months) });
    chart('rpChLinha', 'doughnut', lines.map(x => LN[x[0]] || x[0]), [{ data: lines.map(x => r2(x[1])) }], { pick: pick('linha', lines.map(x => x[0])) });
    chart('rpChCli', 'bar', top.map(x => cut(x[0], 26)), [{ label: 'Comissão', data: top.map(x => r2(x[1])), backgroundColor: '#22d3ee' }], { horizontal: true, pick: pick('cli', top.map(x => x[0])) });
    chart('rpChRec', 'bar', fMonths.map(monthLabel), [{ label: 'Valor das parcelas', data: fMonths.map(m => r2(fm.get(m).v)), backgroundColor: '#6366f1' }, { label: 'Comissão estimada', data: fMonths.map(m => r2(fm.get(m).c)), backgroundColor: '#22d3ee' }]);
    chart('rpChRep', 'bar', div.people.slice(0, 12).map(p => cut(p.pessoa, 22)), [{ label: 'Repasse', data: div.people.slice(0, 12).map(p => p.total), backgroundColor: '#34d399' }], { horizontal: true });
  }

  function reportSelect(id) {
    const reps = (REP.data.relatorios || []).slice().sort((a, b) => String(b.enviado_em).localeCompare(String(a.enviado_em)));
    return `<label>Relatório <select id="${id}">${reps.map(r => `<option value="${h(r.ocp)}" ${r.ocp === REP.ocp ? 'selected' : ''}>${h(r.ocp)} · ${h(monthLabel(reportMonth(r.ocp)))} · pago aos RCAs em ${h(monthLabel(r.pagamento_rca))}</option>`).join('') || '<option value="">nenhum enviado</option>'}</select></label>`;
  }
  function renderResumo(body) {
    const months = Array.from(new Set([].concat(...(REP.data.relatorios || []).map(repMonths)).concat((REP.data.outras || []).map(o => o.pagamento_rca)).concat([REP.month, addMonths(new Date(), 0), addMonths(new Date(), 1)]))).sort();
    const d = division(REP.month), reprs = d.reprs;
    const totalGeral = d.people.reduce((s, p) => s + p.total, 0), totalSem = d.semRca.reduce((s, x) => s + x[1], 0), totalRel = d.reps.reduce((s, r) => s + repTotal(r) / parcelasOf(r), 0);
    const rows = d.people.map(p => `<tr><td>${h(p.pessoa)}</td>${reprs.map(r => `<td class="n">${p.por[r] ? brl(p.por[r]) : '-'}</td>`).join('')}<td class="n"><b>${brl(p.total)}</b></td></tr>`);
    const outras = (REP.data.outras || []).filter(o => String(o.pagamento_rca) === REP.month);
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>Repasse aos RCAs e supervisores</h3><p class="rep-sub">Soma dos relatórios marcados para pagamento no mês + valores digitados das outras representadas.</p></div>
      <label class="rep-row">Pagamento em <select id="repMonth">${months.map(m => `<option value="${m}" ${m === REP.month ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select></label></div>
      <div class="rep-kpis"><div class="rep-kpi"><small>Relatórios no mês</small><b>${d.reps.length}</b><div class="rep-note">${d.reps.map(r => h(r.ocp + parcelaLabel(r, REP.month))).join(', ') || 'nenhum'}</div></div><div class="rep-kpi"><small>Comissão recebida (relatórios)</small><b>${brl(totalRel)}</b></div><div class="rep-kpi"><small>Total a repassar</small><b>${brl(totalGeral)}</b></div><div class="rep-kpi"><small>Clientes sem RCA</small><b>${brl(totalSem)}</b><div class="rep-note">comissão De Heus sem dono nas regras</div></div></div>
      <div class="rp-grid" style="margin-top:14px"><div>${table([{ t: 'Pessoa' }].concat(reprs.map(r => ({ t: r, n: 1 }))).concat([{ t: 'Total', n: 1 }]), rows, `<td>Total</td>${reprs.map(r => `<td class="n">${brl(d.people.reduce((s, p) => s + (p.por[r] || 0), 0))}</td>`).join('')}<td class="n">${brl(totalGeral)}</td>`)}</div>
      <div class="rp-chart"><canvas id="rpChDiv"></canvas></div></div>
      ${d.fora ? `<p class="rep-note">${brl(d.fora)} de comissão de venda direta da Rebanho ficou fora do repasse.</p>` : ''}<div class="rep-row" style="margin-top:10px"><button class="rp-btn ghost" id="repCopyDiv">Copiar para o Excel</button></div></div>
      <div class="rep-card"><h3>Outras representadas (valores digitados)</h3><p class="rep-sub">Digite o valor que cada pessoa recebe de cada representada em ${h(monthLabel(REP.month))}. As listas vêm dos cadastros.</p>
      ${table(['Pessoa', 'Representada', { t: 'Valor (R$)', n: 1 }, 'Observação', ''], outras.concat([{}]).map(o => `<tr><td><input list="rpPessoas" data-f="pessoa" value="${h(o.pessoa || '')}"></td><td><input list="rpRepr" data-f="representada" value="${h(o.representada || '')}"></td><td><input class="rep-num" data-f="valor" value="${o.valor != null && o.valor !== '' ? String(num(o.valor)).replace('.', ',') : ''}"></td><td><input data-f="observacao" value="${h(o.observacao || '')}"></td><td><button class="rp-btn ghost mini rep-del">×</button></td></tr>`), null).replace('rep-scroll', 'rep-scroll" id="repOutras')}
      <div class="rep-row" style="margin-top:10px"><button class="rp-btn ghost" id="repAddOutra">+ Linha</button><button class="rp-btn pri" id="repSaveOutras">Salvar valores de ${h(monthLabel(REP.month))}</button></div></div>
      ${d.semRca.length ? `<div class="rep-card"><h3>Comissão sem RCA</h3><p class="rep-sub">Esses clientes não estão em nenhuma regra de divisão. <a href="#" id="rpGoRegras">Criar regras →</a></p>${table(['Cliente [linha]', { t: 'Comissão De Heus', n: 1 }], d.semRca.map(x => `<tr><td>${h(x[0])}</td><td class="n">${brl(x[1])}</td></tr>`), `<td>Total</td><td class="n">${brl(totalSem)}</td>`)}</div>` : ''}`;
    chart('rpChDiv', 'bar', d.people.map(p => cut(p.pessoa, 22)), reprs.map((r, i) => ({ label: r, data: d.people.map(p => p.por[r] || 0), backgroundColor: PAL[i % PAL.length] })), { horizontal: true, stacked: true });
    qs('#repMonth').onchange = e => { REP.month = e.target.value; render(); };
    qs('#repCopyDiv').onclick = () => copyTsv([['Pessoa'].concat(reprs).concat(['Total'])].concat(d.people.map(p => [p.pessoa].concat(reprs.map(r => p.por[r] || 0)).concat([p.total]))));
    const gr = qs('#rpGoRegras'); if (gr) gr.onclick = e => { e.preventDefault(); go('regras'); };
    const tbody = qs('#repOutras tbody');
    const bindDel = () => qsa('.rep-del', tbody).forEach(b => b.onclick = () => b.closest('tr').remove()); bindDel();
    qs('#repAddOutra').onclick = () => { tbody.insertAdjacentHTML('beforeend', `<tr><td><input list="rpPessoas" data-f="pessoa"></td><td><input list="rpRepr" data-f="representada"></td><td><input class="rep-num" data-f="valor"></td><td><input data-f="observacao"></td><td><button class="rp-btn ghost mini rep-del">×</button></td></tr>`); bindDel(); };
    qs('#repSaveOutras').onclick = async () => {
      const rows = qsa('tr', tbody).map(tr => { const o = {}; qsa('input', tr).forEach(i => o[i.dataset.f] = i.value.trim()); o.valor = num(String(o.valor || '').replace(/\./g, '').replace(',', '.')); return o; }).filter(o => o.pessoa && o.representada && o.valor);
      setBusy(true, 'Salvando…'); try { await call('saveOutras', { pagamento_rca: REP.month, rows }); await reload(); msg('Valores salvos.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); }
    };
  }
  function renderConc(body) {
    if (!REP.ocp) { body.innerHTML = '<div class="rep-card rp-empty">Nenhum relatório enviado ainda. Use o botão "Enviar relatório De Heus" no topo.</div>'; return; }
    const rep = (REP.data.relatorios || []).find(r => r.ocp === REP.ocp) || {}, all = conciliation(REP.ocp);
    const allBad = []; (REP.data.relatorios || []).forEach(r => conciliation(r.ocp).filter(x => x.status === 'bad').forEach(x => allBad.push(x)));
    const f = REP.concFilter || 'todos', rows = f === 'todos' ? all : f === 'bad' ? allBad : all.filter(r => r.status === f), wide = f === 'bad';
    const cnt = k => all.filter(r => r.status === k).length, total = all.reduce((s, r) => s + r.comissao, 0);
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>Conferência do relatório</h3><p class="rep-sub">Cada parcela paga no relatório da De Heus comparada com o XML da nota.</p></div><div class="rep-row">${reportSelect('repOcp')}</div></div>
      <div class="rep-kpis"><div class="rep-kpi"><small>Comissão do relatório</small><b>${brl(total)}</b><div class="rep-note">${h(rep.periodo || '')} · ${num(rep.linhas)} linhas</div></div><div class="rep-kpi"><small>Conferem</small><b style="color:#6ee7b7">${cnt('ok')}</b></div><div class="rep-kpi"><small>Pagas sem XML (não precisa)</small><b>${cnt('nx')}</b></div><div class="rep-kpi"><small>Divergências</small><b style="color:#fda4af">${cnt('bad')}</b><div class="rep-note">${allBad.length} em todos os relatórios</div></div></div>
      <div class="rep-tabs" style="margin:14px 0 10px">${[['todos', 'Todas'], ['bad', 'Divergências (' + allBad.length + ')'], ['warn', 'A revisar'], ['ok', 'Conferem'], ['nx', 'Pagas sem XML'], ['info', 'Devoluções']].filter(([k]) => k !== 'warn' || cnt('warn')).map(([k, t]) => `<button data-f="${k}" class="${f === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      ${wide ? '<p class="rep-note" style="margin:0 0 10px">Mostrando as divergências de <b>todos os relatórios</b>, sem filtro.</p>' : ''}
      ${table((wide ? ['Relatório'] : []).concat(['NF', 'Cliente', 'Emissão', { t: 'Valor NF', n: 1 }, 'Vencimento', 'Pagamento', { t: 'Valor pago', n: 1 }, { t: 'Comissão', n: 1 }, 'Situação']), rows.map(r => `<tr>${wide ? `<td>${h(r.ocp)}</td>` : ''}<td>${h(r.fatura)}</td><td>${h(r.cliente)}</td><td>${dbr(r.emissao)}</td><td class="n">${brl(r.valor_fatura)}</td><td>${dbr(r.vencimento)}</td><td>${dbr(r.pagamento)}</td><td class="n">${brl(r.valor_pago)}</td><td class="n">${brl(r.comissao)}</td><td><span class="rep-tag rep-${r.status}">${h(r.msg)}</span></td></tr>`), `<td colspan="${wide ? 8 : 7}">Total</td><td class="n">${brl(rows.reduce((s, r) => s + r.comissao, 0))}</td><td></td>`)}
      <div class="rep-row" style="margin-top:10px"><button class="rp-btn ghost" id="repCopyConc">Copiar para o Excel</button></div></div>`;
    qs('#repOcp').onchange = e => { REP.ocp = e.target.value; render(); };
    qsa('.rep-tabs button', body).forEach(b => b.onclick = () => { REP.concFilter = b.dataset.f; render(); });
    qs('#repCopyConc').onclick = () => copyTsv([['Relatório', 'NF', 'Cliente', 'Emissão', 'Valor NF', 'Vencimento', 'Pagamento', 'Valor pago', 'Comissão', 'Situação']].concat(rows.map(r => [r.ocp, r.fatura, r.cliente, dbr(r.emissao), r.valor_fatura, dbr(r.vencimento), dbr(r.pagamento), r.valor_pago, r.comissao, r.msg])));
  }
  function renderReceber(body) {
    const sub = REP.sub === 'semxml' ? 'semxml' : 'xml', sum = (a, k) => a.reduce((s, r) => s + (num(r[k]) || 0), 0);
    const tabs = `<div class="rep-tabs" style="margin-bottom:4px"><button data-s="xml" class="${sub === 'xml' ? 'on' : ''}">Parcelas dos XMLs</button><button data-s="semxml" class="${sub === 'semxml' ? 'on' : ''}">Notas com saldo sem XML</button></div>`;
    if (sub === 'xml') {
      const rows = openParcels(), venc = rows.filter(r => r.alerta), fut = rows.filter(r => r.situacao === 'A vencer'), outras = rows.filter(r => !r.alerta && r.situacao !== 'A vencer');
      const byMonth = new Map(); fut.forEach(r => { const m = r.vencimento.slice(0, 7); const o = byMonth.get(m) || { v: 0, c: 0, n: 0 }; o.v += r.valor; o.c += r.comissao || 0; o.n++; byMonth.set(m, o); });
      const ms = Array.from(byMonth.keys()).sort();
      body.innerHTML = `${tabs}<div class="rep-card"><h3>Parcelas a receber</h3><p class="rep-sub">Parcelas dos XMLs que ainda não apareceram pagas em nenhum relatório. O sistema liga os pagamentos às parcelas pela data e valor, pelo valor (vencimento renegociado) e soma pagamentos parciais. A comissão é estimada com o percentual que a nota (ou o cliente) já teve.</p>
        <div class="rep-kpis"><div class="rep-kpi"><small>A vencer</small><b>${brl(sum(fut, 'valor'))}</b><div class="rep-note">${fut.length} parcelas · comissão est. ${brl(sum(fut, 'comissao'))}</div></div><div class="rep-kpi"><small>Vencidas sem pagamento</small><b style="color:#fda4af">${brl(sum(venc, 'valor'))}</b><div class="rep-note">${venc.length} parcelas · confira com a De Heus</div></div><div class="rep-kpi"><small>Sem como conferir ainda</small><b>${brl(sum(outras, 'valor'))}</b><div class="rep-note">${outras.length} parcelas · anteriores aos relatórios ou aguardando o próximo</div></div></div>
        <div class="rp-chart" style="margin-top:14px;height:230px"><canvas id="rpChRec2"></canvas></div>
        <div style="margin-top:14px">${table(['NF', 'Cliente', 'Parcela', 'Vencimento', { t: 'Valor', n: 1 }, { t: 'Comissão est.', n: 1 }, 'Situação'], rows.map(r => `<tr><td>${h(r.nf)}</td><td>${h(r.cliente)}</td><td>${h(r.parcela)}</td><td>${dbr(r.vencimento)}</td><td class="n">${brl(r.valor)}</td><td class="n">${r.comissao == null ? '—' : brl(r.comissao)}</td><td><span class="rep-tag rep-${r.tag || 'info'}">${h(r.situacao)}</span></td></tr>`))}</div>
        <div class="rep-row" style="margin-top:10px"><button class="rp-btn ghost" id="repCopyParc">Copiar para o Excel</button></div></div>`;
      chart('rpChRec2', 'bar', ms.map(monthLabel), [{ label: 'Valor das parcelas', data: ms.map(m => r2(byMonth.get(m).v)), backgroundColor: '#6366f1' }, { label: 'Comissão estimada', data: ms.map(m => r2(byMonth.get(m).c)), backgroundColor: '#22d3ee' }]);
      qs('#repCopyParc').onclick = () => copyTsv([['NF', 'Cliente', 'Parcela', 'Vencimento', 'Valor', 'Comissão estimada', 'Situação']].concat(rows.map(r => [r.nf, r.cliente, r.parcela, dbr(r.vencimento), r.valor, r.comissao == null ? '' : r.comissao, r.situacao])));
    } else {
      const rows = openWithoutXml(), firm = rows.filter(r => r.situ === 'aberto'), late = rows.filter(r => r.situ === 'vencida'), doubt = rows.filter(r => r.situ === 'conferir');
      body.innerHTML = `${tabs}<div class="rep-card"><h3>Notas com saldo em aberto sem XML</h3><p class="rep-sub">Notas que aparecem nos relatórios da De Heus com parte ainda não paga, mas cujo XML não foi enviado. Suba o XML delas para acompanhar cada parcela.</p>
        <div class="rep-kpis"><div class="rep-kpi"><small>A vencer</small><b>${brl(sum(firm, 'saldo'))}</b><div class="rep-note">${firm.length} nota(s) · comissão est. ${brl(sum(firm, 'comissao'))}</div></div><div class="rep-kpi"><small>Vencidas sem pagamento</small><b style="color:#fda4af">${brl(sum(late, 'saldo'))}</b><div class="rep-note">${late.length} nota(s) · confira com a De Heus</div></div><div class="rep-kpi"><small>A conferir</small><b style="color:#fcd34d">${brl(sum(doubt, 'saldo'))}</b><div class="rep-note">${doubt.length} nota(s) que podem ter sido pagas em meses sem relatório</div></div></div>
        <div style="margin-top:14px">${table(['NF', 'Cliente', 'Emissão', { t: 'Valor NF', n: 1 }, { t: 'Pago nos relatórios', n: 1 }, { t: 'Saldo', n: 1 }, { t: 'Parcelas vistas', n: 1 }, 'Último pagamento', { t: 'Comissão est.', n: 1 }, 'Situação'], rows.map(r => `<tr><td>${h(r.nf)}</td><td>${h(r.cliente)}</td><td>${dbr(r.emissao)}</td><td class="n">${brl(r.valor)}</td><td class="n">${brl(r.pago)}</td><td class="n"><b>${brl(r.saldo)}</b></td><td class="n">${r.estimadas == null ? r.vistas + ' (parcial)' : r.vistas + ' de ~' + r.estimadas}</td><td>${dbr(r.ultimo)}</td><td class="n">${r.comissao == null ? '—' : brl(r.comissao)}</td><td>${r.situ === 'conferir' ? `<span class="rep-tag rep-warn" title="Pode ter sido paga nesse mês">Conferir: falta relatório de ${h(r.conferir.map(monthLabel).join(', '))}</span>` : r.situ === 'vencida' ? '<span class="rep-tag rep-bad">Vencida sem pagamento · falta XML</span>' : '<span class="rep-tag rep-info">A vencer · falta XML</span>'}</td></tr>`))}</div>
        <div class="rep-row" style="margin-top:10px"><button class="rp-btn ghost" id="repCopyNox">Copiar para o Excel</button><button class="rp-btn pri" id="repNoxUp">${icon(ICONS.xml)} Enviar XMLs</button></div></div>`;
      qs('#repCopyNox').onclick = () => copyTsv([['NF', 'Cliente', 'Emissão', 'Valor NF', 'Pago nos relatórios', 'Saldo', 'Parcelas vistas', 'Último pagamento', 'Comissão estimada', 'Situação']].concat(rows.map(r => [r.nf, r.cliente, dbr(r.emissao), r.valor, r.pago, r.saldo, r.estimadas == null ? r.vistas + ' (parcial)' : r.vistas + ' de ~' + r.estimadas, dbr(r.ultimo), r.comissao == null ? '' : r.comissao, r.situ === 'conferir' ? 'Conferir: falta relatório de ' + r.conferir.map(monthLabel).join(', ') : r.situ === 'vencida' ? 'Vencida sem pagamento' : 'A vencer'])));
      qs('#repNoxUp').onclick = () => qs('#repXml').click();
    }
    qsa('.rep-tabs button[data-s]', body).forEach(b => b.onclick = () => { REP.sub = b.dataset.s; render(); });
  }
  function renderNotas(body) {
    const paid = paidMap(), q = norm(REP.q || ''), all = (REP.data.notas || []).slice().sort((a, b) => String(b.emissao).localeCompare(String(a.emissao)));
    const notes = q ? all.filter(n => norm(n.numero + ' ' + n.cliente + ' ' + n.emitente).includes(q)) : all;
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>Notas fiscais enviadas</h3><p class="rep-sub">${all.length} nota(s). Para corrigir uma nota, envie o XML de novo: ele substitui o anterior.</p></div><button class="rp-btn pri" id="rpNotasUp">${icon(ICONS.xml)} Enviar XMLs</button></div>
      <div class="rp-toolbar"><input class="rp-search" id="rpQ" placeholder="Buscar por número, cliente ou emitente…" value="${h(REP.q || '')}" data-keep="1"></div>
      ${table(['NF', 'Emissão', 'Cliente', 'Emitente', { t: 'Valor', n: 1 }, { t: 'Parcelas', n: 1 }, { t: 'Já pago (relatórios)', n: 1 }, { t: 'Comissão recebida', n: 1 }, ''], notes.map(n => { const p = paid.get(nfKey(n.numero)); return `<tr><td>${h(n.numero)}</td><td>${dbr(n.emissao)}</td><td>${h(n.cliente)}</td><td>${h(cut(n.emitente, 30))}</td><td class="n">${brl(n.valor)}</td><td class="n">${h(n.parcelas)}</td><td class="n">${p ? brl(p.pago) : '-'}</td><td class="n">${p ? brl(p.com) : '-'}</td><td><button class="rp-btn ghost mini rep-del-nf" data-k="${h(n.chave)}" title="Remover nota">×</button></td></tr>`; }), `<td colspan="4">Total (${notes.length})</td><td class="n">${brl(notes.reduce((s, n) => s + num(n.valor), 0))}</td><td colspan="4"></td>`)}</div>`;
    qs('#rpNotasUp').onclick = () => qs('#repXml').click();
    const qi = qs('#rpQ'); qi.oninput = () => { clearTimeout(REP.qt); REP.qt = setTimeout(() => { REP.q = qi.value; render(); const n = qs('#rpQ'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    qsa('.rep-del-nf', body).forEach(b => b.onclick = async () => { if (!confirm('Remover esta nota e as parcelas dela?')) return; setBusy(true, 'Removendo…'); try { await call('deleteNote', { chave: b.dataset.k }); await reload(); msg('Nota removida.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); } });
  }
  function renderRelatorios(body) {
    const cov = coverage(), reps = (REP.data.relatorios || []).slice().sort((a, b) => String(reportMonth(b.ocp)).localeCompare(String(reportMonth(a.ocp))));
    const opts = cur => Array.from(new Set([addMonths(new Date(), -2), addMonths(new Date(), -1), addMonths(new Date(), 0), addMonths(new Date(), 1), addMonths(new Date(), 2), cur].filter(Boolean))).sort();
    const end = cov.have.length ? [cov.have[cov.have.length - 1]].concat(cov.missing).sort().pop() : '';
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>Relatórios de comissão</h3><p class="rep-sub">De Heus (Excel), Vetanco (Excel), DeLaval e Danbred (PDF). Um relatório por mês de cada representada. O mês de referência é o mês em que os clientes pagaram; o mês de repasse é quando os RCAs recebem.</p></div><button class="rp-btn gold" id="rpRelUp">${icon(ICONS.rel)} Enviar relatório</button></div>
      ${cov.have.length ? `<div class="rp-months" style="margin-bottom:14px">${monthsBetween(cov.have[0], end).map(m => cov.map.has(m) ? `<span class="rp-chip rep-ok">✓ ${monthLabel(m)}</span>` : `<span class="rp-chip rep-warn">falta ${monthLabel(m)}</span>`).join('')}</div>` : ''}
      ${table(['Ordem de compra', 'Mês de referência', 'Período', 'Repasse aos RCAs', 'Dividir em', { t: 'Linhas', n: 1 }, { t: 'Comissão', n: 1 }, 'Enviado em', ''], reps.map(r => `<tr><td><a href="#" class="rp-open" data-o="${h(r.ocp)}">${h(r.ocp)}</a></td><td>${h(monthLabel(reportMonth(r.ocp)))}</td><td>${h(r.periodo)}</td><td><select class="rp-paymonth" data-o="${h(r.ocp)}">${opts(r.pagamento_rca).map(m => `<option value="${m}" ${m === r.pagamento_rca ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select></td><td><select class="rp-parc" data-o="${h(r.ocp)}" data-m="${h(r.pagamento_rca)}">${Array.from({ length: 12 }, (_, i) => i + 1).map(n => `<option value="${n}" ${n === parcelasOf(r) ? 'selected' : ''}>${n === 1 ? 'De uma vez' : n + ' meses'}</option>`).join('')}</select>${parcelasOf(r) > 1 ? `<div class="rep-note">${monthLabel(repMonths(r)[0])} a ${monthLabel(repMonths(r).slice(-1)[0])} · ${brl(repTotal(r) / parcelasOf(r))}/mês de comissão</div>` : ''}</td><td class="n">${num(r.linhas)}</td><td class="n">${brl(repTotal(r))}</td><td>${h(r.enviado_em)}</td><td><button class="rp-btn ghost mini rp-delrep" data-o="${h(r.ocp)}" title="Remover relatório">×</button></td></tr>`), `<td colspan="6">Total</td><td class="n">${brl(reps.reduce((s, r) => s + repTotal(r), 0))}</td><td colspan="2"></td>`)}</div>`;
    qs('#rpRelUp').onclick = () => qs('#repRel').click();
    qsa('.rp-open', body).forEach(a => a.onclick = e => { e.preventDefault(); REP.ocp = a.dataset.o; go('conferencia'); });
    qsa('.rp-paymonth', body).forEach(s => s.onchange = async () => { setBusy(true, 'Salvando…'); try { await call('setReportMonth', { ocp: s.dataset.o, pagamento_rca: s.value }); await reload(); msg('Mês de repasse atualizado.', 'ok'); } catch (er) { setBusy(false); msg(er.message, 'bad'); } });
    qsa('.rp-parc', body).forEach(s => s.onchange = async () => { setBusy(true, 'Salvando…'); try { await call('setReportMonth', { ocp: s.dataset.o, pagamento_rca: s.dataset.m, parcelas_rca: +s.value }); await reload(); msg(+s.value > 1 ? 'Repasse dividido em ' + s.value + ' meses.' : 'Repasse de uma vez.', 'ok'); } catch (er) { setBusy(false); msg(er.message, 'bad'); } });
    qsa('.rp-delrep', body).forEach(b => b.onclick = async () => { if (!confirm('Remover o relatório ' + b.dataset.o + '? As notas fiscais continuam salvas.')) return; setBusy(true, 'Removendo…'); try { await call('deleteReport', { ocp: b.dataset.o }); if (REP.ocp === b.dataset.o) REP.ocp = ''; await reload(); msg('Relatório removido.', 'ok'); } catch (er) { setBusy(false); msg(er.message, 'bad'); } });
  }

  // Editor genérico dos pré-cadastros (clientes, pessoas, representadas).
  function renderTable(body, kind) {
    const T = TABLES[kind], rows = (REP.data[kind] || []).slice().sort((a, b) => String(a[T.key]).localeCompare(String(b[T.key]), 'pt-BR'));
    const cell = (c, r) => {
      const v = r[c.f] == null ? '' : r[c.f];
      if (c.type === 'check') { const on = c.off ? (String(v).trim() === '' ? isHidden(r.nome) && !!r.nome : yes(v)) : (r[c.f] === undefined || isOn(v)); return `<td style="text-align:center"><input type="checkbox" data-f="${c.f}" ${on ? 'checked' : ''}></td>`; }
      if (c.type === 'select') return `<td><select data-f="${c.f}">${c.opts.map(o => `<option ${String(v) === o ? 'selected' : ''}>${o}</option>`).join('')}</select></td>`;
      if (c.type === 'num') return `<td><input class="rep-num" data-f="${c.f}" value="${v === '' ? '' : h(String(num(v)).replace('.', ','))}"></td>`;
      return `<td><input data-f="${c.f}" ${c.list ? `list="${c.list}"` : ''} value="${h(v)}" style="min-width:${c.w || 90}px"></td>`;
    };
    const extra = kind === 'clientes' ? r => { const b = norm(r.nome), has = b && (REP.data.cadastro || []).some(x => { const a = norm(x.cliente); return a && (a === b || a.startsWith(b) || b.startsWith(a)); }); return `<td>${r.nome ? (has ? '<span class="rep-tag rep-ok">tem regra</span>' : '<span class="rep-tag rep-warn">sem regra</span>') : ''}</td>`; } : () => '';
    const line = r => `<tr>${T.cols.map(c => cell(c, r)).join('')}${extra(r)}<td><button class="rp-btn ghost mini rep-del" title="Remover">×</button></td></tr>`;
    const imp = { clientes: 'Trazer clientes dos relatórios e notas', pessoas: 'Trazer RCAs da base comercial', representadas: 'Adicionar representadas padrão' }[kind];
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>${T.title}</h3><p class="rep-sub">${T.sub}</p></div><span class="rp-dirty" id="rpDirty" hidden>Alterações não salvas</span></div>
      <div class="rp-toolbar"><input class="rp-search" id="rpFilter" placeholder="Filtrar…" data-keep="1"><button class="rp-btn ghost" id="rpImport">${imp}</button><button class="rp-btn ghost" id="rpAdd">+ Novo</button><button class="rp-btn pri" id="rpSave">Salvar</button></div>
      <div id="rpTab">${table(T.cols.map(c => ({ t: c.t })).concat(kind === 'clientes' ? [{ t: 'Divisão' }] : []).concat(['']), rows.map(line))}</div>
      <p class="rep-note">${rows.length} registro(s). Desmarque "Ativo" para esconder das listas sem apagar.</p></div>`;
    const tbody = qs('#rpTab tbody'), empty = tbody.querySelector('td[colspan]'); if (empty) empty.parentElement.remove();
    const dirty = () => { const d = qs('#rpDirty'); if (d) d.hidden = false; };
    const bind = () => { qsa('.rep-del', tbody).forEach(b => b.onclick = () => { b.closest('tr').remove(); dirty(); }); qsa('input,select', tbody).forEach(i => i.oninput = i.onchange = dirty); };
    bind();
    qs('#rpFilter').oninput = e => { const q = norm(e.target.value); qsa('tr', tbody).forEach(tr => { tr.hidden = q && !norm(qsa('input,select', tr).map(i => i.value).join(' ')).includes(q); }); };
    qs('#rpAdd').onclick = () => { tbody.insertAdjacentHTML('afterbegin', line(kind === 'pessoas' ? { funcao: 'RCA', pct_padrao: 25 } : {})); bind(); dirty(); tbody.querySelector('input').focus(); };
    qs('#rpImport').onclick = () => {
      const have = new Set(qsa('tr', tbody).map(tr => norm((tr.querySelector(`[data-f="${T.key}"]`) || {}).value)));
      const add = r => { if (!r[T.key] || have.has(norm(r[T.key]))) return 0; have.add(norm(r[T.key])); tbody.insertAdjacentHTML('beforeend', line(r)); return 1; };
      let n = 0;
      if (kind === 'clientes') {
        const RAW = REP.raw || REP.data, docs = new Map((RAW.notas || []).map(x => [norm(x.cliente), x.cliente_doc]));
        const seen = new Map(); (RAW.linhas || []).forEach(l => { if (!seen.has(l.cliente)) seen.set(l.cliente, l.conta); }); (RAW.notas || []).forEach(x => { if (!seen.has(x.cliente)) seen.set(x.cliente, ''); });
        seen.forEach((conta, nome) => { const rule = (REP.data.cadastro || []).find(x => norm(x.cliente) === norm(nome)) || {}; n += add({ conta, nome, documento: docs.get(norm(nome)) || '', rca: rule.rca || '', supervisor: rule.supervisor || '', ocultar: isHidden(nome) ? 'sim' : '' }); });
      } else if (kind === 'pessoas') {
        (REP.data.rcas || []).filter(r => r.active !== false).forEach(r => { n += add({ nome: r.name, funcao: 'RCA', supervisor: r.supervisor || '', pct_padrao: 25 }); });
        Array.from(new Set((REP.data.rcas || []).map(r => r.supervisor).concat((REP.data.cadastro || []).map(r => r.supervisor)).filter(Boolean))).forEach(s => { n += add({ nome: s, funcao: 'Supervisor', pct_padrao: 5 }); });
        (REP.data.cadastro || []).forEach(r => { n += add({ nome: r.rca, funcao: 'RCA', pct_padrao: num(r.pct_rca) || 25 }); });
      } else {
        [['De Heus', 1], ['Vetanco', ''], ['DeLaval', ''], ['Farenzena', ''], ['Danbred', '']].forEach(([nome, p]) => { n += add({ nome, pct_padrao: p }); });
      }
      bind(); if (n) dirty(); msg(n ? n + ' registro(s) adicionados. Confira e clique em Salvar.' : 'Nada novo para trazer.', n ? 'info' : 'ok');
    };
    qs('#rpSave').onclick = async () => {
      const out = qsa('tr', tbody).map(tr => { const o = {}; qsa('input,select', tr).forEach(i => { o[i.dataset.f] = i.type === 'checkbox' ? (i.checked ? 'sim' : 'não') : i.value.trim(); }); T.cols.filter(c => c.type === 'num').forEach(c => { o[c.f] = o[c.f] === '' ? '' : num(String(o[c.f]).replace(',', '.')); }); return o; }).filter(o => o[T.key]);
      const dup = out.map(o => norm(o[T.key])).find((k, i, a) => a.indexOf(k) !== i);
      if (dup) { msg('Há nomes repetidos no cadastro: ' + dup + '. Ajuste antes de salvar.', 'warn'); return; }
      setBusy(true, 'Salvando…'); try { await call('saveTable', { kind, rows: out }); await reload(); msg(T.title + ': cadastro salvo.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); }
    };
  }

  function renderCadastro(body) {
    const rows = (REP.data.cadastro || []).slice(), missing = missingRules();
    const line = r => `<tr><td><input list="rpCli" data-f="cliente" value="${h(r.cliente || '')}" style="min-width:200px"></td><td><input data-f="linha" value="${h(r.linha || '*')}" style="max-width:70px"></td><td><input list="rpPessoas" data-f="rca" value="${h(r.rca || '')}" style="min-width:130px"></td><td><input class="rep-num" data-f="pct_rca" value="${r.pct_rca != null && r.pct_rca !== '' ? h(String(num(r.pct_rca)).replace('.', ',')) : '25'}"></td><td><input list="rpSup" data-f="supervisor" value="${h(r.supervisor || '')}" style="min-width:130px"></td><td><input class="rep-num" data-f="pct_supervisor" value="${r.pct_supervisor != null && r.pct_supervisor !== '' ? h(String(num(r.pct_supervisor)).replace('.', ',')) : ''}"></td><td><input data-f="observacao" value="${h(r.observacao || '')}"></td><td><button class="rp-btn ghost mini rep-del">×</button></td></tr>`;
    body.innerHTML = `<div class="rep-card"><div class="rp-head"><div><h3>Regras de divisão: cliente + linha → RCA e supervisor</h3><p class="rep-sub">É o que define o repasse. <b>Linha</b> é o começo da "Categoria de venda" do relatório (SUI = suínos, RUM = ruminantes…); use <b>*</b> para todas. Uma linha específica vale no lugar do "*". Se o mesmo cliente e linha tiverem mais de um RCA, todos recebem. Use <b>*</b> no cliente para valer em todos os clientes de uma representada (ex.: cliente * + linha VETANCO → Raiane). Linhas "SEMREPASSE" (venda direta da Rebanho) ficam fora do repasse.</p></div><span class="rp-dirty" id="rpDirty" hidden>Alterações não salvas</span></div>
      ${missing.length ? `<div class="rep-card rp-warnbox" style="margin-bottom:14px"><h3>Clientes dos relatórios sem regra (${missing.length})</h3><p class="rep-sub">Clique em "Adicionar" para criar a regra. RCA, supervisor e % vêm do pré-cadastro do cliente e das pessoas, quando existirem.</p>${table(['Cliente', 'Linha', { t: 'Comissão De Heus (todos os relatórios)', n: 1 }, ''], missing.map(([k, v]) => { const [c, lin] = k.split('|'); return `<tr><td>${h(c)}</td><td>${h(lin || '—')}</td><td class="n">${brl(v)}</td><td><button class="rp-btn ghost mini rep-addmiss" data-c="${h(c)}" data-l="${h(lin || '*')}">Adicionar</button></td></tr>`; }))}<div class="rep-row" style="margin-top:8px"><button class="rp-btn ghost" id="rpAddAll">Adicionar todos (linha *)</button></div></div>` : ''}
      <div class="rp-toolbar"><input class="rp-search" id="rpFilter" placeholder="Filtrar por cliente, RCA ou supervisor…" data-keep="1"><button class="rp-btn ghost" id="repAddCad">+ Nova regra</button><button class="rp-btn pri" id="repSaveCad">Salvar regras</button></div>
      <div id="repCad">${table(['Cliente (como vem no relatório)', 'Linha', 'RCA', { t: '% RCA', n: 1 }, 'Supervisor', { t: '% Superv.', n: 1 }, 'Observação', ''], rows.map(line))}</div></div>`;
    const tbody = qs('#repCad tbody'), empty = tbody.querySelector('td[colspan]'); if (empty) empty.parentElement.remove();
    const dirty = () => { const d = qs('#rpDirty'); if (d) d.hidden = false; };
    const bind = () => { qsa('.rep-del', tbody).forEach(b => b.onclick = () => { b.closest('tr').remove(); dirty(); }); qsa('input', tbody).forEach(i => i.oninput = dirty); }; bind();
    const fromPre = (cliente, linha) => { const ci = clienteInfo(cliente) || {}; return { cliente, linha, rca: ci.rca || '', pct_rca: ci.rca ? pctPadrao(ci.rca, 25) : 25, supervisor: ci.supervisor || '', pct_supervisor: ci.supervisor ? pctPadrao(ci.supervisor, 5) : '' }; };
    qs('#rpFilter').oninput = e => { const q = norm(e.target.value); qsa('tr', tbody).forEach(tr => { tr.hidden = q && !norm(qsa('input', tr).map(i => i.value).join(' ')).includes(q); }); };
    qs('#repAddCad').onclick = () => { tbody.insertAdjacentHTML('afterbegin', line({})); bind(); dirty(); tbody.querySelector('input').focus(); };
    qsa('.rep-addmiss', body).forEach(b => b.onclick = () => { tbody.insertAdjacentHTML('afterbegin', line(fromPre(b.dataset.c, b.dataset.l))); bind(); dirty(); b.closest('tr').remove(); const f = tbody.querySelector('[data-f=rca]'); if (f && !f.value) f.focus(); });
    const all = qs('#rpAddAll'); if (all) all.onclick = () => { const done = new Set(); qsa('.rep-addmiss', body).forEach(b => { if (done.has(b.dataset.c)) { b.closest('tr').remove(); return; } done.add(b.dataset.c); tbody.insertAdjacentHTML('afterbegin', line(fromPre(b.dataset.c, '*'))); b.closest('tr').remove(); }); bind(); dirty(); msg('Regras adicionadas. Preencha o RCA das que ficaram em branco e clique em Salvar regras.', 'info'); };
    // RCA escolhido puxa o % padrão do cadastro de pessoas.
    tbody.addEventListener('change', e => { const f = e.target.dataset.f; if (f !== 'rca' && f !== 'supervisor') return; const tr = e.target.closest('tr'), p = tr.querySelector(`[data-f="pct_${f === 'rca' ? 'rca' : 'supervisor'}"]`), v = pctPadrao(e.target.value, null); if (p && v != null) p.value = String(v).replace('.', ','); });
    qs('#repSaveCad').onclick = async () => {
      const out = qsa('tr', tbody).map(tr => { const o = {}; qsa('input', tr).forEach(i => o[i.dataset.f] = i.value.trim()); o.pct_rca = num(String(o.pct_rca || '').replace(',', '.')); o.pct_supervisor = num(String(o.pct_supervisor || '').replace(',', '.')); o.linha = (o.linha || '*').toUpperCase(); return o; }).filter(o => o.cliente);
      setBusy(true, 'Salvando regras…'); try { await call('saveCadastro', { rows: out }); await reload(); msg('Regras de divisão salvas.', 'ok'); } catch (e) { setBusy(false); msg(e.message, 'bad'); }
    };
  }
  const R = { painel: renderPainel, conferencia: renderConc, receber: renderReceber, repasse: renderResumo, notas: renderNotas, relatorios: renderRelatorios, clientes: b => renderTable(b, 'clientes'), pessoas: b => renderTable(b, 'pessoas'), representadas: b => renderTable(b, 'representadas'), regras: renderCadastro };

  /* ───────── encaixe no menu inicial (sem alterar o resto do sistema) ───────── */
  const baseShow = showModules, baseOpen = openModule;
  // O arquivo pode chegar depois que a tela de áreas já foi montada: o cartão entra também nesse caso.
  function addCard() {
    try {
      if (state.user && state.user.perfil === 'ADMIN' && !qs('#openRepresentation') && qs('.module-cards')) {
        qs('.module-cards').insertAdjacentHTML('beforeend', `<button class="module-card admin-module" id="openRepresentation"><span class="module-card-icon">${moduleIcon('M4 7h16v12H4zM8 7V4h8v3M4 12h16M12 11v3')}</span><small>COMISSÕES DE REPRESENTAÇÃO</small><h2>Representação</h2><p>Painel com gráficos, conferência da De Heus, parcelas a receber, repasse aos RCAs e cadastros.</p><span class="module-card-link">Abrir Representação →</span></button>`);
        qs('#openRepresentation').onclick = () => openModule('representation');
      }
    } catch (e) { console.warn('Representação: cartão não inserido.', e); }
  }
  showModules = function () { document.body.classList.remove('rp-full'); const r = baseShow.apply(this, arguments); addCard(); return r; };
  if (state.module === 'hub') addCard();
  // Login concluído depois que o arquivo chegou também passa pelo showModules acima.
  openModule = async function (which) {
    if (which !== 'representation') { document.body.classList.remove('rp-full'); return baseOpen.apply(this, arguments); }
    if (!state.user || state.user.perfil !== 'ADMIN') { alert('Seu usuário não tem acesso a esta área.'); return; }
    await baseOpen.call(this, 'administration');
    state.page = 'representation';
    document.title = 'Rebanho · Representação';
    const set = (sel, t) => { const el = qs(sel); if (el) el.textContent = t; };
    set('#pageTitle', 'Representação'); set('#pageSubtitle', 'Comissões De Heus e outras representadas'); set('#activeMenuLabel', 'Representação');
    REP.data = null; REP.tab = 'painel'; REP.q = ''; REP.counted = false;
    await render();
  };
})();

// ===== Fechamento da semana (programação e atendimentos da plataforma Força de Vendas) =====
// Só leitura. Os números vêm da plataforma pelo Apps Script (ação "planning"), já filtrados pelo recorte do usuário.
// Conversão = atendimento realizado com pedido ligado na plataforma; "declarou venda" é o que o vendedor marcou.
const PL={data:null,week:'',sups:[],loading:false,view:'geral',rca:'',charts:[]};
function plStyle(){
 if($('#plStyle2'))return;
 const s=document.createElement('style');s.id='plStyle2';
 s.textContent=`.pl{color:var(--tv-ink,#24354d)}.pl-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 14px}.pl-bar label{font-size:12px;color:var(--tv-soft,#6f7f94);font-weight:600}.pl-bar select{padding:7px 10px;border-radius:10px;border:1px solid var(--tv-line,#e3e9f1);background:#fff;font:inherit;font-size:13px}.pl-chip{padding:7px 12px;border-radius:999px;border:1px solid var(--tv-line,#e3e9f1);background:#fff;cursor:pointer;font:inherit;font-size:13px;color:var(--tv-ink,#24354d)}.pl-chip.on{background:var(--tv-navy,#223d75);border-color:var(--tv-navy,#223d75);color:#fff}.pl-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:0 0 14px}.pl-kpi{background:#fff;border:1px solid var(--tv-line,#e3e9f1);border-radius:14px;padding:14px 16px}.pl-kpi small{display:block;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--tv-soft,#6f7f94);font-weight:700}.pl-kpi b{display:block;font-size:26px;margin:6px 0 2px;color:var(--tv-navy,#223d75)}.pl-kpi span{font-size:12px;color:var(--tv-soft,#6f7f94)}.pl-good{color:var(--tv-green,#23a570)!important}.pl-warn{color:var(--tv-yellow,#d6a51f)!important}.pl-bad{color:var(--tv-red,#cd5b58)!important}.pl-table{width:100%;border-collapse:collapse;font-size:13px}.pl-table th{position:sticky;top:0;background:#f4f6fa;text-align:right;font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:var(--tv-soft,#6f7f94);padding:9px 8px;border-bottom:1px solid var(--tv-line,#e3e9f1);white-space:nowrap}.pl-table th:first-child,.pl-table td:first-child{text-align:left}.pl-table td{text-align:right;padding:8px;border-bottom:1px solid var(--tv-line,#e3e9f1);white-space:nowrap}.pl-table tr.pl-sup td{background:#eef2f8;font-weight:700}.pl-table tr.pl-total td{background:var(--tv-navy,#223d75);color:#fff;font-weight:700}.pl-tag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700}.pl-tag.ok{background:#e3f6ee;color:var(--tv-green,#23a570)}.pl-tag.no{background:#fbe9e8;color:var(--tv-red,#cd5b58)}.pl-note{font-size:12px;color:var(--tv-soft,#6f7f94);margin:10px 2px 0;line-height:1.5}.pl-missing{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.pl-missing span{background:#fbe9e8;color:var(--tv-red,#cd5b58);border-radius:999px;padding:4px 10px;font-size:12px;font-weight:600}.pl-weeks{margin-top:-4px}.pl-seg{display:inline-flex;border:1px solid var(--tv-line,#e3e9f1);border-radius:999px;overflow:hidden;background:#fff}.pl-seg button{border:0;background:transparent;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;color:var(--tv-soft,#6f7f94);cursor:pointer}.pl-seg button.on{background:var(--tv-navy,#223d75);color:#fff}.pl-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px;margin-bottom:14px}.pl-grid2 .panel{margin-bottom:0}.pl-panel{min-width:0}.pl-sub{font-size:12px;color:var(--tv-soft,#6f7f94);margin:-4px 0 10px}.pl-box{position:relative;width:100%}.pl-acc{background:var(--tv-navy,#223d75);color:#fff;border-radius:16px;padding:14px 18px;margin:0 0 14px}.pl-acc-title{font-size:11px;letter-spacing:.05em;text-transform:uppercase;opacity:.75;font-weight:700;margin-bottom:8px}.pl-acc-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}.pl-acc-row small{display:block;font-size:11px;opacity:.75}.pl-acc-row b{display:block;font-size:22px;margin-top:2px}.pl-acc-row span{font-size:12px;opacity:.8}.pl-details summary{cursor:pointer;font-weight:700;color:var(--tv-navy,#223d75)}.pl-details[open] summary{margin-bottom:12px}.pl-head{display:flex;align-items:center;gap:14px;margin:0 0 14px}.pl-head h2{margin:0;font-size:20px;color:var(--tv-navy,#223d75)}.pl-head span{font-size:12px;color:var(--tv-soft,#6f7f94)}.pl-empty{color:var(--tv-soft,#6f7f94)}.pl-group{display:flex;align-items:baseline;gap:10px;margin:18px 2px 8px}.pl-group h3{margin:0;font-size:15px;color:var(--tv-navy,#223d75)}.pl-group span{font-size:12px;color:var(--tv-soft,#6f7f94)}.pl-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}@media(max-width:760px){.pl-cards{grid-template-columns:minmax(0,1fr)}}.pl-card{background:#fff;border:1px solid var(--tv-line,#e3e9f1);border-radius:14px;padding:14px;cursor:pointer;transition:box-shadow .15s,border-color .15s}.pl-card:hover,.pl-card:focus{border-color:var(--tv-navy,#223d75);box-shadow:0 4px 14px rgba(34,61,117,.12);outline:none}.pl-card-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px}.pl-card-top b{font-size:14px;color:var(--tv-ink,#24354d)}.pl-nums{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}.pl-nums small{display:block;font-size:10px;color:var(--tv-soft,#6f7f94);text-transform:uppercase;letter-spacing:.03em}.pl-nums b{font-size:17px;color:var(--tv-navy,#223d75);white-space:nowrap}.pl-prog{margin:6px 0}.pl-prog div{display:flex;justify-content:space-between;font-size:12px;color:var(--tv-soft,#6f7f94);margin-bottom:3px}.pl-prog i{display:block;height:6px;border-radius:999px;background:#eef1f6;overflow:hidden}.pl-prog em{display:block;height:100%;border-radius:999px;background:var(--tv-navy,#223d75)}.pl-prog em.pl-good{background:var(--tv-green,#23a570)}.pl-prog em.pl-warn{background:var(--tv-yellow,#d6a51f)}.pl-prog em.pl-bad{background:var(--tv-red,#cd5b58)}.pl-spark{position:relative;height:90px;margin-top:10px}.pl-spark-note{font-size:10px;color:var(--tv-soft,#6f7f94);text-align:right;margin-top:2px}`;
 document.head.append(s);
}
function plAddDays(iso,n){const d=new Date(iso+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function plWeekLabel(iso){const a=iso.split('-'),b=plAddDays(iso,6).split('-');return `${a[2]}/${a[1]} a ${b[2]}/${b[1]}`;}
function plSum(rows){
 const keys=['programados','pelo_rca','pela_gestao','programados_antes_da_semana','previsto','realizados','pendentes','reagendados','cancelados','futuros','presencial','ligacao','cotacao','online','com_resultado','declarou_venda','valor_negociado','com_pedido','valor_pedidos','valor_faturado'];
 const t={};keys.forEach(k=>t[k]=0);rows.forEach(r=>keys.forEach(k=>t[k]+=Number(r[k]||0)));return t;
}
const plRate=(a,b)=>b>0?a/b*100:null;
function plRateCls(v,good,warn){return v===null?'':v>=good?'pl-good':v>=warn?'pl-warn':'pl-bad';}
async function plLoad(force){
 PL.loading=true;
 try{PL.data=await api('/api/planning',{method:'POST',body:JSON.stringify({weeks:8,force:force===true})});}
 finally{PL.loading=false;}
 const d=PL.data,cur=d.semana_atual,dow=(new Date((d.hoje||cur)+'T12:00:00Z').getUTCDay()+6)%7;
 // Da sexta em diante abre a semana atual; antes disso, o fechamento da semana passada.
 if(!PL.week||PL.week>cur)PL.week=dow>=4?cur:plAddDays(cur,-7);
}
// Gráficos do Fechamento da semana. Cada desenho entra em PL.charts e em state.charts, para sumir ao trocar de página.
const PL_C={navy:'#223d75',blue:'#5b8def',sky:'#b9cff5',green:'#23a570',yellow:'#d6a51f',red:'#cd5b58',gray:'#c3cbd8',purple:'#7c6bd6'};
const PL_TIP={backgroundColor:'#fff',titleColor:'#1E285F',bodyColor:'#4D556B',borderColor:'#D9DDEA',borderWidth:1,padding:10};
const PL_TICK={color:'#7A8294',font:{size:10}};
function plKill(){
 const old=PL.charts||[];old.forEach(ch=>{try{ch.destroy()}catch{}});
 state.charts=state.charts.filter(ch=>!old.includes(ch));PL.charts=[];
}
function plChart(id,cfg){
 const el=document.getElementById(id);if(!el||typeof Chart==='undefined')return null;
 cfg.options=Object.assign({responsive:true,maintainAspectRatio:false,animation:{duration:350}},cfg.options||{});
 const ch=new Chart(el,cfg);PL.charts.push(ch);state.charts.push(ch);return ch;
}
const plShort=iso=>{const a=iso.split('-');return `${a[2]}/${a[1]}`;};
function plSeries(rows,weeks){return weeks.map(w=>plSum(rows.filter(l=>l.semana===w)));}
function plPanel(title,body,sub=''){return `<div class="panel pl-panel"><div class="panel-title-row"><h3>${title}</h3></div>${sub?`<p class="pl-sub">${sub}</p>`:''}${body}</div>`;}
function plKpis(t,extra){
 const visited=plRate(t.realizados,t.realizados+t.pendentes),conv=plRate(t.com_pedido,t.realizados);
 const kpi=(label,value,note,cls='')=>`<div class="pl-kpi"><small>${label}</small><b class="${cls}">${value}</b><span>${note}</span></div>`;
 return `<div class="pl-kpis">
  ${kpi('Programados',integer(t.programados),`${integer(t.pelo_rca)} pelo vendedor · ${integer(t.pela_gestao)} pela gestão · ${integer(t.programados_antes_da_semana)} antes da semana começar`)}
  ${kpi('Atendidos',integer(t.realizados),`${pct(visited)} dos que já passaram da data · ${integer(t.pendentes)} sem registro`,plRateCls(visited,85,70))}
  ${kpi('Viraram pedido',integer(t.com_pedido),`${pct(conv)} dos atendidos · ${money(t.valor_pedidos,true)} em pedidos`,plRateCls(conv,30,15))}
  ${kpi('Vendedor marcou venda',integer(t.declarou_venda),`${pct(plRate(t.declarou_venda,t.realizados))} dos atendidos · ${money(t.valor_negociado,true)} negociado`)}
  ${kpi('Cancelados e reagendados',integer(t.cancelados+t.reagendados),`${integer(t.cancelados)} cancelados · ${integer(t.reagendados)} reagendados`)}
  ${extra||''}
 </div>`;
}
// Bloco de gráficos usado na visão geral e no detalhe de um vendedor (p = prefixo dos ids).
function plChartsHtml(p,acc){
 const box=(id,h=260)=>`<div class="pl-box" style="height:${h}px"><canvas id="${p}${id}"></canvas></div>`;
 return `<div class="pl-grid2">
  ${plPanel('Do programado ao pedido',box('Funnel',230),'Quantos clientes passaram por cada etapa na semana escolhida.')}
  ${plPanel('Situação dos programados',box('Status',230),'O que aconteceu com cada cliente programado.')}
 </div>
 <div class="pl-acc">${acc}</div>
 <div class="pl-grid2">
  ${plPanel('Semana a semana',box('Weeks'),'Barras com as quantidades e linha com a % que virou pedido. Clique numa semana para abrir ela.')}
  ${plPanel('Acumulado das 8 semanas',box('Acc'),'Quanto foi somando de uma semana para a outra.')}
 </div>
 <div class="pl-grid2">
  ${plPanel('Como os clientes foram atendidos',box('Types',220))}
  ${plPanel('Quem programou e quando',box('Who',220))}
 </div>`;
}
function plAccStrip(series){
 const a=plSum([]);series.forEach(s=>Object.keys(a).forEach(k=>a[k]+=s[k]));
 const item=(label,value,note='')=>`<div><small>${label}</small><b>${value}</b>${note?`<span>${note}</span>`:''}</div>`;
 return `<div class="pl-acc-title">No acumulado das 8 semanas</div><div class="pl-acc-row">
  ${item('Programados',integer(a.programados))}
  ${item('Atendidos',integer(a.realizados),pct(plRate(a.realizados,a.realizados+a.pendentes)))}
  ${item('Viraram pedido',integer(a.com_pedido),pct(plRate(a.com_pedido,a.realizados))+' dos atendidos')}
  ${item('Valor em pedidos',money(a.valor_pedidos,true))}
  ${item('Faturado',money(a.valor_faturado,true))}
 </div>`;
}
function plDrawCharts(p,t,series,weeks){
 const sel=weeks.indexOf(PL.week);
 plChart(p+'Funnel',{type:'bar',data:{labels:['Programados','Atendidos','Marcou venda','Viraram pedido'],datasets:[{data:[t.programados,t.realizados,t.declarou_venda,t.com_pedido],backgroundColor:[PL_C.sky,PL_C.navy,PL_C.blue,PL_C.green],borderRadius:6,barThickness:30}]},
  options:{indexAxis:'y',layout:{padding:{right:40}},plugins:{legend:{display:false},tooltip:PL_TIP,barValueLabels:{display:true,formatter:v=>{const pc=t.programados>0?Math.round(v/t.programados*100):0;return `${integer(v)} (${pc}%)`;}}},scales:{x:{display:false,beginAtZero:true},y:{grid:{display:false},border:{display:false},ticks:{color:'#24354d',font:{size:12,weight:'600'}}}}}});
 const st=[t.realizados,t.pendentes,t.futuros,t.reagendados,t.cancelados];
 plChart(p+'Status',{type:'doughnut',data:{labels:['Atendidos','Sem registro','Ainda vão acontecer','Reagendados','Cancelados'],datasets:[{data:st,backgroundColor:[PL_C.green,PL_C.yellow,PL_C.sky,PL_C.purple,PL_C.red],borderWidth:2,borderColor:'#fff'}]},
  options:{cutout:'62%',plugins:{legend:{position:'right',labels:{boxWidth:10,usePointStyle:true,font:{size:11}}},tooltip:PL_TIP}}});
 const labels=weeks.map(w=>plShort(w)),fade=(c,i)=>i===sel?c:c+'99';
 plChart(p+'Weeks',{data:{labels,datasets:[
   {type:'bar',label:'Programados',data:series.map(s=>s.programados),backgroundColor:weeks.map((w,i)=>fade(PL_C.sky,i)),borderRadius:4,order:2},
   {type:'bar',label:'Atendidos',data:series.map(s=>s.realizados),backgroundColor:weeks.map((w,i)=>fade(PL_C.navy,i)),borderRadius:4,order:2},
   {type:'bar',label:'Viraram pedido',data:series.map(s=>s.com_pedido),backgroundColor:weeks.map((w,i)=>fade(PL_C.green,i)),borderRadius:4,order:2},
   {type:'line',label:'% virou pedido',data:series.map(s=>plRate(s.com_pedido,s.realizados)),yAxisID:'y2',borderColor:PL_C.yellow,backgroundColor:PL_C.yellow,tension:.3,pointRadius:3,order:1}]},
  options:{interaction:{mode:'index',intersect:false},onClick:(e,els)=>{if(els.length){const w=weeks[els[0].index];setTimeout(()=>{PL.week=w;renderPlanning();},0);}},
   plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:Object.assign({},PL_TIP,{callbacks:{label:ctx=>ctx.dataset.yAxisID==='y2'?`${ctx.dataset.label}: ${pct(ctx.raw)}`:`${ctx.dataset.label}: ${integer(ctx.raw)}`}})},
   scales:{x:{grid:{display:false},ticks:PL_TICK},y:{beginAtZero:true,grid:{color:'#EEF0F5'},border:{display:false},ticks:PL_TICK},y2:{position:'right',beginAtZero:true,suggestedMax:50,grid:{display:false},border:{display:false},ticks:Object.assign({},PL_TICK,{callback:v=>v+'%'})}}}});
 const run=k=>{let s=0;return series.map(x=>s+=x[k]);};
 plChart(p+'Acc',{type:'line',data:{labels,datasets:[
   {label:'Programados',data:run('programados'),borderColor:PL_C.blue,backgroundColor:PL_C.sky+'55',fill:true,tension:.3,pointRadius:2},
   {label:'Atendidos',data:run('realizados'),borderColor:PL_C.navy,backgroundColor:PL_C.navy+'22',fill:true,tension:.3,pointRadius:2},
   {label:'Viraram pedido',data:run('com_pedido'),borderColor:PL_C.green,backgroundColor:PL_C.green+'33',fill:true,tension:.3,pointRadius:2}]},
  options:{interaction:{mode:'index',intersect:false},plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:Object.assign({},PL_TIP,{callbacks:{label:ctx=>`${ctx.dataset.label}: ${integer(ctx.raw)}`,afterBody:items=>{const i=items[0]?.dataIndex;return i==null?'':`Valor em pedidos: ${money(run('valor_pedidos')[i],true)}`;}}})},
   scales:{x:{grid:{display:false},ticks:PL_TICK},y:{beginAtZero:true,grid:{color:'#EEF0F5'},border:{display:false},ticks:PL_TICK}}}});
 plChart(p+'Types',{type:'doughnut',data:{labels:['Presencial','Ligação','Cotação','Online'],datasets:[{data:[t.presencial,t.ligacao,t.cotacao,t.online],backgroundColor:[PL_C.navy,PL_C.blue,PL_C.yellow,PL_C.purple],borderWidth:2,borderColor:'#fff'}]},
  options:{cutout:'62%',plugins:{legend:{position:'right',labels:{boxWidth:10,usePointStyle:true,font:{size:11}}},tooltip:PL_TIP}}});
 const during=Math.max(t.programados-t.programados_antes_da_semana,0);
 plChart(p+'Who',{type:'bar',data:{labels:['Quem programou','Quando programou'],datasets:[
   {label:'Pelo vendedor',data:[t.pelo_rca,null],backgroundColor:PL_C.navy,stack:'s'},
   {label:'Pela gestão',data:[t.pela_gestao,null],backgroundColor:PL_C.sky,stack:'s'},
   {label:'Antes da semana começar',data:[null,t.programados_antes_da_semana],backgroundColor:PL_C.green,stack:'s'},
   {label:'Durante a semana',data:[null,during],backgroundColor:PL_C.yellow,stack:'s'}]},
  options:{indexAxis:'y',plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:Object.assign({},PL_TIP,{filter:i=>i.raw!=null})},
   scales:{x:{stacked:true,beginAtZero:true,grid:{color:'#EEF0F5'},border:{display:false},ticks:PL_TICK},y:{stacked:true,grid:{display:false},border:{display:false},ticks:{color:'#24354d',font:{size:12,weight:'600'}}}}}});
}
async function renderPlanning(force){
 plStyle();plKill();
 const c=$('#content');if(!c)return;
 c.classList.remove('visual-page');delete c.dataset.presentation;
 $('#pageTitle').textContent='Fechamento da semana';$('#pageSubtitle').textContent='Programação, atendimentos e pedidos dos vendedores na plataforma de atendimento';$('#periodChip').textContent='';
 if(!PL.data||force){
  c.innerHTML='<div class="panel">Carregando o fechamento da semana…</div>';
  try{await plLoad(force);}catch(e){if(state.page==='planejamento')c.innerHTML=`<div class="panel">Não foi possível carregar o fechamento da semana: ${esc(e.message)}</div>`;return;}
 }
 if(state.page!=='planejamento')return;
 const d=PL.data,cur=d.semana_atual,next=plAddDays(PL.week,7);
 const all=d.linhas||[];
 const roster=Array.isArray(d.vendedores)?d.vendedores:[];
 const sups=[...new Set(all.map(l=>l.supervisor).concat(roster.map(v=>v.supervisor)))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
 // Supervisão: dá pra marcar mais de uma; lista vazia = todas.
 PL.sups=PL.sups.filter(x=>sups.includes(x));
 const inSup=l=>!PL.sups.length||PL.sups.includes(l.supervisor);
 const scoped=all.filter(inSup);
 const week=scoped.filter(l=>l.semana===PL.week),nextRows=scoped.filter(l=>l.semana===next);
 // Vendedores: todos os ativos da aba RCA (mesmo quem nunca programou) mais quem aparece em alguma semana do período.
 const people=new Map();roster.filter(inSup).forEach(v=>{people.set(String(v.cod_rca),{cod_rca:String(v.cod_rca),rca_nome:v.rca_nome,supervisor:v.supervisor});});
 scoped.forEach(l=>{if(!people.has(String(l.cod_rca)))people.set(String(l.cod_rca),{cod_rca:String(l.cod_rca),rca_nome:l.rca_nome,supervisor:l.supervisor});});
 if(PL.rca&&!people.has(PL.rca))PL.rca='';
 if(PL.rca)PL.view='rca';
 const byRca=new Map(week.map(l=>[String(l.cod_rca),l])),nextBy=new Map(nextRows.map(l=>[String(l.cod_rca),l]));
 const t=plSum(week),tn=plSum(nextRows);
 const nextQty=code=>nextBy.get(String(code))?.programados||0;
 const weeks=[];for(let w=plAddDays(cur,-49);w<=cur;w=plAddDays(w,7))weeks.push(w);
 const missing=[...people.values()].filter(p=>!(nextQty(p.cod_rca)>0)).sort((a,b)=>a.rca_nome.localeCompare(b.rca_nome,'pt-BR'));
  const chips=weeks.map(w=>`<button type="button" class="pl-chip ${w===PL.week?'on':''}" data-week="${w}">${w===cur?'Esta semana':w===plAddDays(cur,-7)?'Semana passada':plWeekLabel(w)}</button>`).join('');
 const seg=`<div class="pl-seg"><button type="button" data-view="geral" class="${PL.view!=='rca'?'on':''}">Visão geral</button><button type="button" data-view="rca" class="${PL.view==='rca'?'on':''}">Vendedor a vendedor</button></div>`;
 const bar=`<div class="pl-bar">${seg}<button type="button" class="pl-chip" id="plReload">↻ Atualizar</button></div><div class="pl-bar pl-sups"><label>Supervisão</label><button type="button" class="pl-chip ${PL.sups.length?'':'on'}" data-sup="all">Todas</button>${sups.map((s,i)=>`<button type="button" class="pl-chip ${PL.sups.includes(s)?'on':''}" data-sup="${i}">${esc(s)}</button>`).join('')}</div><div class="pl-bar pl-weeks">${chips}</div>`;
 const updated=`Dados de ${fmtDate(d.atualizado_em)} às ${new Date(d.atualizado_em).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}.`;
 const note=`<p class="pl-note">% atendido conta só os clientes cuja data já passou. "Viraram pedido" = atendimentos com pedido ligado na plataforma (mesmo cliente e vendedor no mês); a ligação de alguns pedidos pode chegar depois. "Marcou venda" é o que o vendedor informou no resultado. Programações recusadas e de treinamento não entram. ${updated}</p>`;
 const pctBar=(label,v,good,warn)=>{const w=v===null?0:Math.min(v,100);return `<div class="pl-prog"><div><span>${label}</span><b class="${plRateCls(v,good,warn)}">${pct(v)}</b></div><i><em class="${plRateCls(v,good,warn)}" style="width:${w}%"></em></i></div>`;};
 let html='',draw=()=>{};
 if(PL.view==='rca'&&PL.rca){
  // Detalhe de um vendedor
  const p=people.get(PL.rca),mine=scoped.filter(l=>String(l.cod_rca)===PL.rca),r=byRca.get(PL.rca)||plSum([]),series=plSeries(mine,weeks),q=nextQty(PL.rca);
  const extra=`<div class="pl-kpi"><small>Semana seguinte</small><b class="${q>0?'pl-good':'pl-bad'}">${q>0?integer(q):'Não'}</b><span>${q>0?'clientes já programados':'ainda não programou'} para ${plWeekLabel(next)}</span></div>`;
  html=`${bar}<div class="pl-head"><button type="button" class="pl-chip" id="plBack">← Todos os vendedores</button><div><h2>${esc(p.rca_nome)}</h2><span>${esc(p.supervisor)} · semana de ${plWeekLabel(PL.week)}</span></div></div>
   ${plKpis(r,extra)}${r.programados?'':`<div class="panel pl-empty">Sem programação na semana de ${plWeekLabel(PL.week)}.</div>`}
   ${plChartsHtml('plR',plAccStrip(series))}${note}`;
  draw=()=>plDrawCharts('plR',r,series,weeks);
 }else if(PL.view==='rca'){
  // Cartões, um por vendedor, agrupados por supervisão
  const groups=new Map();[...people.values()].forEach(p=>{if(!groups.has(p.supervisor))groups.set(p.supervisor,[]);groups.get(p.supervisor).push(p);});
  const sparks=[];let body='';
  [...groups.keys()].sort((a,b)=>a.localeCompare(b,'pt-BR')).forEach(sup=>{
   const list=groups.get(sup).sort((a,b)=>a.rca_nome.localeCompare(b.rca_nome,'pt-BR')),ok=list.filter(p=>nextQty(p.cod_rca)>0).length;
   body+=`<div class="pl-group"><h3>${esc(sup)}</h3><span>${ok} de ${list.length} já programaram a semana seguinte</span></div><div class="pl-cards">`;
   list.forEach(p=>{
    const r=byRca.get(p.cod_rca)||plSum([]),q=nextQty(p.cod_rca),id='plSp'+String(p.cod_rca).replace(/\W/g,'');
    sparks.push({id,series:plSeries(scoped.filter(l=>String(l.cod_rca)===p.cod_rca),weeks)});
    body+=`<div class="pl-card" data-rca="${esc(p.cod_rca)}" role="button" tabindex="0">
     <div class="pl-card-top"><b>${esc(p.rca_nome)}</b>${q>0?`<span class="pl-tag ok">Próx. semana: ${integer(q)}</span>`:'<span class="pl-tag no">Não programou</span>'}</div>
     <div class="pl-nums"><div><small>Programados</small><b>${integer(r.programados)}</b></div><div><small>Atendidos</small><b>${integer(r.realizados)}</b></div><div><small>Pedidos</small><b>${integer(r.com_pedido)}</b></div><div><small>Valor</small><b>${money(r.valor_pedidos,true)}</b></div></div>
     ${pctBar('Atendido',plRate(r.realizados,r.realizados+r.pendentes),85,70)}${pctBar('Virou pedido',plRate(r.com_pedido,r.realizados),30,15)}
     <div class="pl-spark"><canvas id="${id}"></canvas></div><div class="pl-spark-note">Últimas 8 semanas · clique para ver detalhes</div></div>`;
   });
   body+='</div>';
  });
  const rank=[...people.values()].map(p=>({p,r:byRca.get(p.cod_rca)||plSum([])})).filter(x=>x.r.programados>0).sort((a,b)=>b.r.programados-a.r.programados);
  html=`${bar}${missing.length?`<div class="panel"><div class="panel-title-row"><h3>Ainda não programaram a semana de ${plWeekLabel(next)}</h3></div><div class="pl-missing">${missing.map(p=>`<span>${esc(p.rca_nome)}</span>`).join('')}</div></div>`:''}
   ${plPanel(`Comparativo da semana de ${plWeekLabel(PL.week)}`,`<div class="pl-box" style="height:${Math.max(rank.length*30+70,160)}px"><canvas id="plRank"></canvas></div>`,'O que aconteceu com os clientes de cada vendedor. Clique numa barra para abrir o vendedor.')}
   ${body||'<div class="panel">Nenhum vendedor com programação no período.</div>'}${note}`;
  draw=()=>{
   plChart('plRank',{type:'bar',data:{labels:rank.map(x=>x.p.rca_nome),datasets:[
     {label:'Viraram pedido',data:rank.map(x=>x.r.com_pedido),backgroundColor:PL_C.green},
     {label:'Atendidos sem pedido',data:rank.map(x=>Math.max(x.r.realizados-x.r.com_pedido,0)),backgroundColor:PL_C.navy},
     {label:'Sem registro',data:rank.map(x=>x.r.pendentes),backgroundColor:PL_C.yellow},
     {label:'Ainda vão acontecer',data:rank.map(x=>x.r.futuros),backgroundColor:PL_C.sky},
     {label:'Cancelados e reagendados',data:rank.map(x=>x.r.cancelados+x.r.reagendados),backgroundColor:PL_C.red}]},
    options:{indexAxis:'y',onClick:(e,els)=>{if(els.length){const code=rank[els[0].index].p.cod_rca;setTimeout(()=>{PL.rca=code;renderPlanning();},0);}},
     interaction:{mode:'index',axis:'y',intersect:false},plugins:{legend:{display:true,position:'bottom',labels:{boxWidth:9,usePointStyle:true,font:{size:10}}},tooltip:PL_TIP},
     scales:{x:{stacked:true,beginAtZero:true,grid:{color:'#EEF0F5'},border:{display:false},ticks:PL_TICK},y:{stacked:true,grid:{display:false},border:{display:false},ticks:{color:'#24354d',font:{size:11}}}}}});
   sparks.forEach(s=>{const sel=weeks.indexOf(PL.week);plChart(s.id,{data:{labels:weeks.map(plShort),datasets:[
     {type:'bar',label:'Programados',data:s.series.map(x=>x.programados),backgroundColor:weeks.map((w,i)=>i===sel?PL_C.blue:PL_C.sky),borderRadius:3,order:2},
     {type:'line',label:'Viraram pedido',data:s.series.map(x=>x.com_pedido),borderColor:PL_C.green,backgroundColor:PL_C.green,pointRadius:2,tension:.3,order:1}]},
    options:{animation:false,plugins:{legend:{display:false},tooltip:Object.assign({},PL_TIP,{mode:'index',intersect:false})},scales:{x:{display:false},y:{display:false,beginAtZero:true}}}});});
  };
 }else{
  // Visão geral
  const series=plSeries(scoped,weeks);
  const extra=`<div class="pl-kpi"><small>Semana seguinte</small><b class="${missing.length?'pl-warn':'pl-good'}">${integer(people.size-missing.length)} de ${integer(people.size)}</b><span>vendedores já programaram · ${integer(tn.programados)} clientes</span></div>`;
  let body='';
  const groups=new Map();[...people.values()].forEach(p=>{if(!groups.has(p.supervisor))groups.set(p.supervisor,[]);groups.get(p.supervisor).push(p);});
  const row=(name,r,n,cls='')=>{const vis=plRate(r.realizados,r.realizados+r.pendentes),cv=plRate(r.com_pedido,r.realizados);return `<tr class="${cls}"><td>${esc(name)}</td><td>${integer(r.programados)}</td><td>${integer(r.programados_antes_da_semana)}</td><td>${money(r.previsto,true)}</td><td>${integer(r.realizados)}</td><td class="${cls?'':plRateCls(vis,85,70)}">${pct(vis)}</td><td>${integer(r.pendentes)}</td><td>${integer(r.cancelados+r.reagendados)}</td><td>${integer(r.com_pedido)}</td><td class="${cls?'':plRateCls(cv,30,15)}">${pct(cv)}</td><td>${money(r.valor_pedidos,true)}</td><td>${integer(r.declarou_venda)}</td><td>${n}</td></tr>`;};
  const nextCell=code=>{const q=nextQty(code);return q>0?`<span class="pl-tag ok">${integer(q)} clientes</span>`:'<span class="pl-tag no">Não programou</span>';};
  [...groups.keys()].sort((a,b)=>a.localeCompare(b,'pt-BR')).forEach(sup=>{
   const list=groups.get(sup).sort((a,b)=>a.rca_nome.localeCompare(b.rca_nome,'pt-BR'));
   const rows=list.map(p=>byRca.get(p.cod_rca)).filter(Boolean),ok=list.filter(p=>nextQty(p.cod_rca)>0).length;
   body+=row(sup,plSum(rows),`${ok} de ${list.length} programaram`,'pl-sup');
   list.forEach(p=>{const r=byRca.get(p.cod_rca)||plSum([]);body+=row(p.rca_nome,r,nextCell(p.cod_rca));});
  });
  body+=row('Total',t,`${people.size-missing.length} de ${people.size} programaram`,'pl-total');
  html=`${bar}${plKpis(t,extra)}
   ${missing.length?`<div class="panel"><div class="panel-title-row"><h3>Ainda não programaram a semana de ${plWeekLabel(next)}</h3></div><div class="pl-missing">${missing.map(p=>`<span>${esc(p.rca_nome)}</span>`).join('')}</div></div>`:''}
   ${plChartsHtml('plG',plAccStrip(series))}
   <details class="panel pl-details"><summary>Ver a tabela completa da semana de ${plWeekLabel(PL.week)}</summary><div class="table-wrap"><table class="pl-table"><thead><tr><th>Supervisão / vendedor</th><th>Programados</th><th>Antes da semana</th><th>Previsto</th><th>Atendidos</th><th>% atendido</th><th>Sem registro</th><th>Canc./reag.</th><th>Com pedido</th><th>% conversão</th><th>Valor pedidos</th><th>Marcou venda</th><th>Semana seguinte</th></tr></thead><tbody>${body}</tbody></table></div></details>${note}`;
  draw=()=>plDrawCharts('plG',t,series,weeks);
 }
 c.innerHTML=`<div class="pl">${html}</div>`;
 draw();
 $$('[data-week]',c).forEach(b=>b.onclick=()=>{PL.week=b.dataset.week;renderPlanning();});
 $$('[data-view]',c).forEach(b=>b.onclick=()=>{PL.view=b.dataset.view;PL.rca='';renderPlanning();});
 $$('[data-rca]',c).forEach(b=>{const open=()=>{PL.rca=b.dataset.rca;renderPlanning();};b.onclick=open;b.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}};});
 const back=$('#plBack',c);if(back)back.onclick=()=>{PL.rca='';renderPlanning();};
 $$('[data-sup]',c).forEach(b=>b.onclick=()=>{const k=b.dataset.sup;if(k==='all')PL.sups=[];else{const v=sups[Number(k)];PL.sups=PL.sups.includes(v)?PL.sups.filter(x=>x!==v):PL.sups.concat(v);if(PL.sups.length===sups.length)PL.sups=[];}PL.rca='';renderPlanning();});
 $('#plReload',c).onclick=()=>renderPlanning(true);
}
