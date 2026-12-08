import {parseClock,timeLabel,entrances} from './community.js';

// 直达地址契约：
//   /?service=care&feature=route&day=1&time=10:00&mode=stepfree&from=gate&people=1
// 也兼容短参数别名与 /go/<service>/<feature> 形式的路径地址。
// 该模块不依赖 DOM，浏览器与观测脚本共用同一份解析/构造规则。

export const DIRECT_FEATURES=['route','slots'];
export const DIRECT_MODES=['walk','stepfree'];
export const DIRECT_SERVICE_PATTERN=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DEFAULT_DIRECT={day:1,minutes:600,mode:'walk',from:'gate',people:1};

export class DeepLinkError extends Error {
  constructor(code,message) {
    super(message);
    this.name='DeepLinkError';
    this.code=code;
  }
}

const PARAM_ALIASES={
  service:['service','s','facility','facilityId','id'],
  feature:['feature','f','view','target','action','type','kind'],
  day:['day','d','weekday','weekDay','date','visitDate'],
  time:['time','t','clock','at','visitTime'],
  minutes:['minutes','minute','mins'],
  mode:['mode','m','travelMode'],
  from:['from','origin','entrance','start','o'],
  people:['people','p','group','persons','count','party'],
};

const FEATURE_ALIASES={
  route:'route',wayfinding:'route',path:'route','路线':'route',
  slots:'slots',slot:'slots',timetable:'slots',schedule:'slots','时段':'slots',
};

function pick(params,keys) {
  for(const key of keys) {
    const value=params.get(key);
    if(value!==null&&value!=='') return value;
  }
  return null;
}

function asInteger(value,field,min,max,code) {
  if(!/^-?\d+$/.test(String(value).trim())) {
    throw new DeepLinkError(code,'参数 '+field+' 必须是 '+min+'–'+max+' 的整数');
  }
  const number=Number(value);
  if(!Number.isInteger(number)||number<min||number>max) {
    throw new DeepLinkError(code,'参数 '+field+' 超出范围（'+min+'–'+max+'）');
  }
  return number;
}

function isFeatureSegment(part) {
  return Object.hasOwn(FEATURE_ALIASES,String(part).trim().toLowerCase());
}

function pathRoute(pathname) {
  const parts=decodeURIComponent(pathname).split('/').filter(Boolean);
  // /<service>/<feature>，如 /care/route
  if(parts.length===2&&isFeatureSegment(parts[1])) {
    return {service:parts[0],feature:parts[1]};
  }
  // /<前缀>/<service>/<feature>，前缀可为 go、direct、link、d、service、s 等
  if(parts.length===3&&isFeatureSegment(parts[2])) {
    return {service:parts[1],feature:parts[2]};
  }
  return null;
}

function normalizeSource(source) {
  if(source===null||source===undefined) return {params:new URLSearchParams(),pathname:'/',hash:''};
  if(source instanceof URL) {
    return {params:source.searchParams,pathname:source.pathname,hash:source.hash};
  }
  if(source instanceof URLSearchParams) {
    return {params:source,pathname:'/',hash:''};
  }
  if(typeof source==='string') {
    let text=source;
    let hash='';
    const hashIndex=text.indexOf('#');
    if(hashIndex>=0) { hash=text.slice(hashIndex); text=text.slice(0,hashIndex); }
    if(/^[a-z][a-z0-9+.-]*:/.test(text)||text.startsWith('/')) {
      const url=new URL(text,text.startsWith('/')?'http://guide.local/':'http://guide.local/');
      // 哈希路由 #/care/route?.. 也尝试解析
      const hashMatch=hash.match(/^#\/?([^?]+)(?:\?(.*))?$/);
      let hashParams=new URLSearchParams();
      let hashPath='';
      if(hashMatch) {
        hashPath='/'+hashMatch[1];
        if(hashMatch[2]) hashParams=new URLSearchParams(hashMatch[2]);
      }
      return {params:url.searchParams,pathname:url.pathname,hash,hashParams,hashPath};
    }
    return {params:new URLSearchParams(text.startsWith('?')?text.slice(1):text),pathname:'/',hash};
  }
  if(typeof source==='object') {
    if(source.searchParams instanceof URLSearchParams) {
      return {params:source.searchParams,pathname:source.pathname??'/',hash:source.hash??''};
    }
    if(typeof source.search==='string') {
      const url=new URL(source.search,'http://guide.local/'+(source.pathname?.replace(/^\//,'')??''));
      return {params:url.searchParams,pathname:source.pathname??url.pathname,hash:source.hash??''};
    }
  }
  throw new DeepLinkError('invalid-address','无法识别的直达地址');
}

export function parseDirectParams(params,options={}) {
  const path=options.pathRoute??null;
  const serviceRaw=path?.service??pick(params,PARAM_ALIASES.service);
  if(serviceRaw===null) {
    throw new DeepLinkError('missing-service','直达地址缺少服务标识（service）');
  }
  const service=String(serviceRaw).trim();
  if(service.length>48||!DIRECT_SERVICE_PATTERN.test(service)) {
    throw new DeepLinkError('invalid-service','服务标识无效：'+service);
  }
  if(options.services&&!options.services.has(service)) {
    throw new DeepLinkError('unknown-service','未找到服务：'+service);
  }

  const featureRaw=path?.feature??pick(params,PARAM_ALIASES.feature);
  if(featureRaw===null) {
    throw new DeepLinkError('missing-feature','直达地址缺少功能标识（feature=route 或 slots）');
  }
  const feature=FEATURE_ALIASES[String(featureRaw).trim().toLowerCase()];
  if(!feature) {
    throw new DeepLinkError('unknown-feature','未知功能：'+featureRaw+'（仅支持 route 路线、slots 时段）');
  }

  const dayRaw=pick(params,PARAM_ALIASES.day);
  const day=dayRaw===null?DEFAULT_DIRECT.day:asInteger(dayRaw,'day',1,7,'invalid-day');

  let minutes;
  const minutesRaw=pick(params,PARAM_ALIASES.minutes);
  const timeRaw=pick(params,PARAM_ALIASES.time);
  if(minutesRaw!==null) {
    minutes=asInteger(minutesRaw,'minutes',0,1439,'invalid-time');
  } else {
    const clock=timeRaw===null?timeLabel(DEFAULT_DIRECT.minutes):String(timeRaw).trim();
    try {
      minutes=parseClock(clock);
    } catch {
      throw new DeepLinkError('invalid-time','到访时间无效：'+clock+'（应为 HH:MM）');
    }
  }

  const modeRaw=pick(params,PARAM_ALIASES.mode);
  const mode=modeRaw===null?DEFAULT_DIRECT.mode:String(modeRaw).trim().toLowerCase();
  if(!DIRECT_MODES.includes(mode)) {
    throw new DeepLinkError('invalid-mode','出行模式无效：'+mode+'（仅支持 walk 步行、stepfree 无台阶）');
  }

  const fromRaw=pick(params,PARAM_ALIASES.from);
  const from=fromRaw===null?DEFAULT_DIRECT.from:String(fromRaw).trim();
  const entranceIds=new Set((options.entrances??entrances).map(item=>item.id));
  if(!entranceIds.has(from)) {
    throw new DeepLinkError('invalid-from','出发入口无效：'+from+'（可选 '+[...entranceIds].join('、')+'）');
  }

  const peopleRaw=pick(params,PARAM_ALIASES.people);
  const people=peopleRaw===null?DEFAULT_DIRECT.people:asInteger(peopleRaw,'people',1,12,'invalid-people');

  return {service,feature,day,minutes,time:timeLabel(minutes),mode,from,people};
}

// 读取直达地址；普通目录地址（没有任何直达信号）返回 null。
export function readDirectLink(source,options={}) {
  const normalized=normalizeSource(source);
  const queryRoute=pathRoute(normalized.pathname);
  const hashRoute=normalized.hashPath?pathRoute(normalized.hashPath):null;
  const path=queryRoute??hashRoute;
  const params=new URLSearchParams(normalized.params);
  // 哈希内参数与主查询参数合并，哈希优先
  if(normalized.hashParams) for(const [key,value] of normalized.hashParams) params.set(key,value);
  const hasSignal=path||pick(params,PARAM_ALIASES.service)||pick(params,PARAM_ALIASES.feature);
  if(!hasSignal) return null;
  return parseDirectParams(params,{...options,pathRoute:path});
}

export function directQuery(link) {
  const params=new URLSearchParams();
  params.set('service',link.service);
  params.set('feature',link.feature);
  params.set('day',String(link.day));
  params.set('time',link.time??timeLabel(link.minutes));
  params.set('mode',link.mode??DEFAULT_DIRECT.mode);
  params.set('from',link.from??DEFAULT_DIRECT.from);
  params.set('people',String(link.people??DEFAULT_DIRECT.people));
  return params;
}

// 规范的相对地址，如 /?service=care&feature=route&...
export function buildDirectHref(link) {
  return '/?'+directQuery(link).toString();
}

// 结合服务来源（如 http://127.0.0.1:port）生成完整可分享地址。
export function buildDirectUrl(base,link) {
  const origin=String(base).replace(/\/+$/,'');
  return origin+buildDirectHref(link);
}

export function featureLabel(feature) {
  return feature==='route'?'路线规划':feature==='slots'?'服务时段':String(feature);
}

// 常用别名，方便不同入口复用同一份契约。
export const parseDeepLink=readDirectLink;
export const parseDirectUrl=readDirectLink;
export const buildDeepLinkUrl=buildDirectUrl;
