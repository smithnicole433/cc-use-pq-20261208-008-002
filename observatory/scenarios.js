import {createCommunity,pointInDay,entrances,categories} from '../domain/community.js';

const validFacilities=new Set(createCommunity().services.map(item=>item.id));

function bounded(value,min,max,field,integer=true) {
  if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value))) {
    throw new Error('无效工况 '+field);
  }
  return value;
}

// 轨迹入口：
//   catalog（默认）= 普通首页 → 筛选查询 → 选服务 → 选功能（原有轨迹）
//   home           = 普通首页，仅核验目录准备完成
//   direct         = 直达地址，首屏直接呈现 route 或 slots 业务结果
// 也接受 trajectory/entry/kind 写作 direct-route、direct-slots、home 等形式。
export function resolveTrajectory(raw) {
  const explicit=raw.entry??raw.trajectory??raw.kind??raw.track;
  if(explicit===null||explicit===undefined) return {entry:'catalog',feature:null};
  const compact=String(explicit).toLowerCase().replace(/[^a-z]/g,'');
  if(compact==='home'||compact==='homepage'||compact==='index'||compact==='root') {
    return {entry:'home',feature:null};
  }
  if(compact==='catalog'||compact==='list'||compact==='directory'||compact==='normal'||compact==='default') {
    return {entry:'catalog',feature:null};
  }
  if(compact==='route'||compact==='wayfinding') return {entry:'direct',feature:'route'};
  if(compact==='slots'||compact==='slot'||compact==='timetable') return {entry:'direct',feature:'slots'};
  if(compact.startsWith('direct')||compact.startsWith('deeplink')||compact.startsWith('link')) {
    let feature=raw.feature??raw.view??raw.target??null;
    if(!feature) {
      if(compact.includes('route')||compact.includes('wayfinding')) feature='route';
      else if(compact.includes('slot')||compact.includes('timetable')) feature='slots';
    }
    if(!feature&&Array.isArray(raw.actions)&&raw.actions.length===1) feature=raw.actions[0];
    if(!['route','slots'].includes(feature)) throw new Error('直达轨迹必须指定 route 或 slots 功能');
    return {entry:'direct',feature};
  }
  throw new Error('无效轨迹入口 '+explicit);
}

export function scenario(raw) {
  if(!raw||!/^[-a-z0-9]{1,48}$/.test(raw.name)) throw new Error('无效工况名称');
  const trajectory=resolveTrajectory(raw);
  const entry=trajectory.entry;
  const service=raw.service??'care';
  const requestedActions=raw.actions??(entry==='direct'?[trajectory.feature]:['route','slots']);
  const actions=entry==='home'?[]:[...requestedActions];
  if(!validFacilities.has(service)||!Array.isArray(actions)||
      (entry!=='home'&&(!actions.length||actions.some(action=>!['route','slots'].includes(action))||
        new Set(actions).size!==actions.length))) {
    throw new Error('无效功能轨迹');
  }
  if(entry==='catalog'&&actions.includes('route')&&actions.includes('slots')&&actions[0]!=='route') {
    throw new Error('组合轨迹需先规划路线');
  }
  if(entry==='direct'&&(actions.length!==1||actions[0]!==trajectory.feature)) {
    throw new Error('直达轨迹只能包含一个功能');
  }
  const day=raw.day??1, minutes=raw.minutes??600;
  pointInDay(day,minutes);
  const mode=raw.mode??'stepfree';
  if(!['walk','stepfree'].includes(mode)) throw new Error('无效路线模式');
  const from=raw.from??'gate';
  if(!entrances.some(item=>item.id===from)) throw new Error('未知入口');
  const category=raw.category??'';
  if(category&&!categories.includes(category)) throw new Error('未知服务类别');
  const closedEdges=raw.closedEdges??[];
  if(!Array.isArray(closedEdges)||new Set(closedEdges).size!==closedEdges.length) throw new Error('无效关闭通道');
  createCommunity({closedEdges});
  return {
    name:raw.name,entry,feature:trajectory.feature,service,actions:[...actions],
    day,minutes,mode,from,category,closedEdges:[...closedEdges],
    extra:bounded(raw.extra??0,0,500,'extra'),
    people:bounded(raw.people??1,1,12,'people'),
    samples:bounded(raw.samples??1,1,5,'samples'),
    latency:bounded(raw.latency??15,0,2000,'latency'),
    throughput:bounded(raw.throughput??20000,64,1000000,'throughput'),
    cpu:bounded(raw.cpu??1,1,8,'cpu',false),
    servicesDelay:bounded(raw.servicesDelay??0,0,5000,'servicesDelay'),
    serviceDelay:bounded(raw.serviceDelay??0,0,5000,'serviceDelay'),
    graphDelay:bounded(raw.graphDelay??0,0,5000,'graphDelay'),
    windowsDelay:bounded(raw.windowsDelay??0,0,5000,'windowsDelay'),
    width:bounded(raw.width??1100,320,1920,'width'),
    height:bounded(raw.height??800,400,1440,'height'),
    textScale:bounded(raw.textScale??1,1,1.6,'textScale',false),
  };
}

export function scenarioList(raw) {
  if(!Array.isArray(raw)||!raw.length||raw.length>10) throw new Error('工况数量无效');
  const list=raw.map(scenario);
  if(new Set(list.map(item=>item.name)).size!==list.length) throw new Error('重复工况');
  return list;
}

export const defaultScenarios=[
  {name:'desk-care',service:'care',mode:'stepfree',samples:1},
  {name:'small-meal',service:'canteen',actions:['slots'],width:390,height:844,textScale:1.3,
    cpu:3,latency:65,throughput:3000,windowsDelay:150,samples:1,minutes:620},
  {name:'stair-alternative',service:'care',mode:'stepfree',actions:['route'],closedEdges:['edge-8'],
    graphDelay:100,width:390,height:800,samples:1},
  {name:'direct-route-care',entry:'direct',feature:'route',service:'care',mode:'stepfree',from:'gate',
    day:1,minutes:600,width:390,height:844,textScale:1.3,cpu:2,latency:45,throughput:6000,graphDelay:100,samples:1},
  {name:'direct-slots-care',entry:'direct',feature:'slots',service:'care',day:1,minutes:600,people:1,
    width:390,height:844,textScale:1.3,cpu:2,latency:45,throughput:6000,windowsDelay:140,samples:1},
  {name:'home-catalog',entry:'home',width:390,height:844,textScale:1.3,cpu:2,latency:45,throughput:6000,samples:1},
];
