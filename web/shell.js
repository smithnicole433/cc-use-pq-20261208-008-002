import {categories,listServices,isOpen,parseClock,timeLabel} from '../domain/community.js';
import {readDirectLink,DeepLinkError,buildDirectHref,featureLabel} from '../domain/deeplink.js';
import {make,field,button,select,getJson,alertText,marker} from './dom.js';

const list=document.getElementById('facility-list');
const panel=document.getElementById('feature-panel');
const filter=document.getElementById('filters');
const status=document.getElementById('status');
const controls=document.getElementById('view-controls');
const count=document.getElementById('facility-count');
const title=document.getElementById('selected-title');

const state={
  services:[],
  criteria:{day:1,minutes:600,category:'',text:'',openOnly:false,accessibleOnly:false},
  service:null,
  feature:null,
  route:null,
  direct:null,
  generation:0,
};

const day=select(Array.from({length:7},(_,i)=>({value:i+1,label:'周'+['一','二','三','四','五','六','日'][i]})),'day',1);
const clock=make('input','',{type:'time',id:'clock',value:'10:00'});
const category=select([{value:'',label:'全部'},...categories.map(value=>({value,label:value}))],'category','');
const query=make('input','',{type:'search',id:'query',placeholder:'搜索服务'});
const openOnly=make('input','',{type:'checkbox',id:'open-only'});
const accessibleOnly=make('input','',{type:'checkbox',id:'accessible-only'});
filter.append(field('日期',day),field('计划到访',clock),field('服务类别',category),
  field('关键词',query),field('仅开放',openOnly),field('无台阶服务',accessibleOnly),
  make('button','查询',{type:'submit',id:'search'}));

function setStatus(text) {
  status.textContent=text;
}

function updateControls() {
  controls.replaceChildren();
  if (!state.service) return;
  controls.append(button('路线规划','route-view'),button('服务时段','slots-view'),button('返回列表','close-view'));
}

function drawCards() {
  const all=listServices(state.services,state.criteria);
  count.textContent=all.length+' 处服务';
  count.dataset.total=all.length;
  const fragment=document.createDocumentFragment();
  for (const service of all) {
    const card=make('article','',{class:'facility','data-facility':service.id});
    const open=isOpen(service,state.criteria.day,state.criteria.minutes);
    card.append(make('span',service.category,{class:'category'}),make('h2',service.title),
      make('p',service.description),make('p',timeLabel(service.opens)+'–'+timeLabel(service.closes)),
      make('span',open?'开放中':'未开放',{class:open?'badge open':'badge','data-open':open}),
      button('查看服务',undefined,{'data-service':service.id}));
    fragment.append(card);
  }
  if (!all.length) fragment.append(make('p','没有符合条件的服务'));
  list.replaceChildren(fragment);
  return all;
}

function closeFeature() {
  state.generation++;
  state.feature=null;
  state.service=null;
  state.route=null;
  panel.hidden=true;
  panel.replaceChildren();
  controls.replaceChildren();
  title.textContent='';
}

function selectService(id) {
  const service=state.services.find(item=>item.id===id);
  if (!service) return;
  state.generation++;
  state.feature=null;
  state.service=service;
  state.route=null;
  title.textContent=service.title;
  panel.hidden=false;
  panel.replaceChildren(make('p','请选择路线规划或服务时段。'));
  updateControls();
  setStatus('已选择 '+service.title);
}

async function displayFeature(feature) {
  const service=state.service;
  if (!service) return;
  const generation=++state.generation;
  state.feature=feature;
  panel.hidden=false;
  panel.replaceChildren(make('p','正在加载…',{role:'status',class:'loading'}));
  panel.dataset.ready='false';
  marker(feature+'-load-begin');
  try {
    if (feature==='route') {
      const [module,graph]=await Promise.all([
        import('./features/wayfinding.js'),
        getJson('/data/graph'),
      ]);
      if (state.generation!==generation) return;
      module.mountWayfinding(panel,{service,criteria:state.criteria,graph,onCalculated(result){state.route=result;}});
    } else if (feature==='slots') {
      const [module,windows]=await Promise.all([
        import('./features/timetable.js'),
        getJson('/data/windows/'+encodeURIComponent(service.id)),
      ]);
      if (state.generation!==generation) return;
      module.mountTimetable(panel,{service,criteria:state.criteria,windows,
        travelSeconds:state.route?.status==='reachable'?state.route.seconds:null});
    } else throw new Error('未知服务功能');
    panel.dataset.ready='true';
    marker(feature+'-load-end');
  } catch(error) {
    if (state.generation!==generation) return;
    panel.dataset.ready='error';
    alertText(panel,error.message);
    setStatus('加载失败，可重新选择功能');
  }
}

filter.addEventListener('submit',event=>{
  event.preventDefault();
  marker('search-begin');
  try {
    state.criteria={day:Number(day.value),minutes:parseClock(clock.value),category:category.value,text:query.value,
      openOnly:openOnly.checked,accessibleOnly:accessibleOnly.checked};
    drawCards();
    closeFeature();
    setStatus('已更新查询结果');
    marker('search-end');
  } catch(error) {
    setStatus(error.message);
  }
});

list.addEventListener('click',event=>{
  const id=event.target.closest('[data-service]')?.dataset.service;
  if (id) selectService(id);
});

controls.addEventListener('click',event=>{
  const action=event.target.closest('button')?.id;
  if (action==='route-view') void displayFeature('route');
  else if (action==='slots-view') void displayFeature('slots');
  else if (action==='close-view') closeFeature();
});

// ---- 可分享直达地址：?service=..&feature=route|slots&day=..&time=..&mode=..&from=..&people=.. ----

function catalogBackLink() {
  return make('a','返回服务目录',{class:'button-link',id:'back-catalog',href:'/'});
}

function directSwitchControls(link) {
  controls.replaceChildren();
  for (const feature of ['route','slots']) {
    const current=link.feature===feature;
    const anchor=make('a',featureLabel(feature),{
      class:current?'button-link current':'button-link',
      id:'direct-'+feature+'-link',
      href:buildDirectHref({...link,feature}),
    });
    if (current) anchor.setAttribute('aria-current','page');
    controls.append(anchor);
  }
  controls.append(catalogBackLink());
}

function showDirectError(error) {
  const code=error?.code??'invalid-address';
  const message=error?.message??'直达地址无效。';
  document.body.classList.add('direct-entry');
  document.body.dataset.entry='direct';
  document.body.dataset.ready='error';
  document.body.dataset.directState='invalid';
  panel.hidden=false;
  panel.dataset.ready='error';
  panel.dataset.directError=code;
  title.textContent='直达地址无法打开';
  if (state.direct) directSwitchControls(state.direct);
  else {
    controls.replaceChildren();
    controls.append(catalogBackLink());
  }
  const root=make('section','',{class:'feature direct-error','data-direct-error':code,role:'alert'});
  root.append(make('h2','无法打开该服务地址'));
  root.append(make('p',message,{class:'direct-error-message'}));
  root.append(make('p','请返回服务目录，重新选择日期、时间、服务与功能。',{class:'direct-error-hint'}));
  if (state.direct) {
    root.append(button('重试打开','direct-retry',{'data-direct-retry':'1'}));
  }
  panel.replaceChildren(root);
  setStatus('直达地址无效：'+message);
}

panel.addEventListener('click',event=>{
  if (event.target.closest('[data-direct-retry]')&&state.direct) void bootDirect(state.direct);
});

async function fetchServiceRecord(id) {
  const response=await fetch('/data/services/'+encodeURIComponent(id),{cache:'no-store'});
  if (response.status===404) {
    throw new DeepLinkError('unknown-service','未找到服务标识为「'+id+'」的设施，请返回目录核对');
  }
  if (!response.ok) throw new Error('服务信息暂不可用 '+response.status);
  return response.json();
}

function syncDirectUrl(patch) {
  if (!state.direct) return;
  state.direct={...state.direct,...patch};
  try { history.replaceState(null,'',buildDirectHref(state.direct)); } catch { /* 地址同步不可用时忽略 */ }
}

async function bootDirect(link) {
  const generation=++state.generation;
  state.direct=link;
  state.feature=link.feature;
  state.route=null;
  document.body.classList.add('direct-entry');
  document.body.dataset.entry='direct';
  document.body.dataset.feature=link.feature;
  document.body.dataset.directState='loading';
  document.body.dataset.ready='false';
  try { history.replaceState(null,'',buildDirectHref(link)); } catch { /* 忽略 */ }
  title.textContent='正在打开「'+link.service+'」的'+featureLabel(link.feature)+'…';
  directSwitchControls(link);
  panel.hidden=false;
  panel.dataset.ready='false';
  panel.dataset.directError='';
  panel.replaceChildren(make('p','正在打开直达地址…',{role:'status',class:'loading'}));
  setStatus('正在打开直达服务地址');
  // 直达外壳就绪：home 阶段到此为止，随后的功能脚本与业务数据计入功能阶段。
  marker('guide-ready');
  marker(link.feature+'-load-begin');
  try {
    const featureModule=link.feature==='route'
      ? import('./features/wayfinding.js')
      : import('./features/timetable.js');
    const serviceRecord=fetchServiceRecord(link.service);
    const featureData=link.feature==='route'
      ? getJson('/data/graph')
      : getJson('/data/windows/'+encodeURIComponent(link.service));
    const [module,service,data]=await Promise.all([featureModule,serviceRecord,featureData]);
    if (state.generation!==generation) return;
    const criteria={day:link.day,minutes:link.minutes,category:'',text:'',
      openOnly:false,accessibleOnly:false,from:link.from,mode:link.mode,people:link.people};
    if (link.feature==='route') {
      module.mountWayfinding(panel,{service,criteria,graph:data,
        onCalculated(result){state.route=result;syncDirectUrl({from:result.from??link.from,mode:result.mode??link.mode});}});
    } else {
      module.mountTimetable(panel,{service,criteria,windows:data,travelSeconds:null,
        onUpdate(snapshot){syncDirectUrl({people:snapshot.people});}});
    }
    if (state.generation!==generation) return;
    panel.dataset.ready='true';
    delete panel.dataset.directError;
    document.body.dataset.ready='true';
    document.body.dataset.directState='ready';
    title.textContent=service.title;
    setStatus('已直达 '+service.title+' · '+featureLabel(link.feature));
    marker(link.feature+'-load-end');
    marker('direct-ready');
  } catch(error) {
    if (state.generation!==generation) return;
    showDirectError(error instanceof DeepLinkError?error:new DeepLinkError('load-failed',error.message||'直达内容加载失败'));
  }
}

async function bootCatalog() {
  try {
    const data=await getJson('/data/services');
    state.services=data.services;
    drawCards();
    document.body.dataset.ready='true';
    setStatus('服务信息已载入');
    marker('guide-ready');
  } catch(error) {
    document.body.dataset.ready='error';
    alertText(list,error.message);
    setStatus('无法加载服务');
  }
}

async function start() {
  marker('guide-begin');
  let link=null;
  try {
    link=readDirectLink(location.href);
  } catch(error) {
    if (error instanceof DeepLinkError) {
      showDirectError(error);
      return;
    }
    throw error;
  }
  if (link) await bootDirect(link);
  else await bootCatalog();
}
void start();
