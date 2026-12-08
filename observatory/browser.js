import {chromium} from 'playwright-core';
import {access} from 'node:fs/promises';
import {openGuide} from '../delivery/http.js';
import {listServices,timeLabel} from '../domain/community.js';
import {makeNetwork,eligibleJourney} from '../domain/journey.js';
import {availableWindows} from '../domain/appointments.js';
import {buildDirectUrl} from '../domain/deeplink.js';
import {observationInit,readObservation,calculateTrace} from './trace.js';

const executable='/ms-playwright/chromium-1194/chrome-linux/chrome';

function equal(received,expected,label) {
  if(JSON.stringify(received)!==JSON.stringify(expected)) {
    throw new Error(label+'：'+JSON.stringify(received)+' != '+JSON.stringify(expected));
  }
}

export async function startChromium() {
  await access(executable);
  return chromium.launch({executablePath:executable,headless:true,
    args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking'],timeout:15000});
}

async function visualSettled(page) {
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
}

async function visibleList(page) {
  const ids=await page.locator('[data-facility]').evaluateAll(items=>items.map(item=>item.dataset.facility));
  const total=Number(await page.locator('#facility-count').getAttribute('data-total'));
  return {ids,total};
}

async function runSearch(page,spec,community) {
  await page.locator('#day').selectOption(String(spec.day));
  await page.locator('#clock').fill(timeLabel(spec.minutes));
  await page.locator('#category').selectOption(spec.category);
  await page.locator('#search').click();
  const expected=listServices(community.services,{day:spec.day,minutes:spec.minutes,category:spec.category});
  const result=await visibleList(page);
  equal(result.total,expected.length,'查询总数');
  equal(result.ids,expected.map(item=>item.id),'查询服务结果');
  if(!result.ids.includes(spec.service)) throw new Error('工况请求的服务已被过滤');
  await page.locator('[data-service="'+spec.service+'"]').click();
  await visualSettled(page);
  return result;
}

async function openFeature(page,kind) {
  await page.locator('#'+kind+'-view').click();
  await page.waitForFunction(kind=>document.querySelector('#feature-panel').dataset.ready==='true'&&
    document.querySelector('[data-feature="'+kind+'"]')!==null,kind);
  await visualSettled(page);
}

async function assertRouteResult(page,spec,community,service) {
  const route=eligibleJourney(makeNetwork(community.graph),service,{...spec,from:spec.from});
  const result=page.locator('#route-result');
  equal(await result.getAttribute('data-route-status'),route.status,'路线资格');
  if(route.status==='reachable') {
    equal(Number(await result.getAttribute('data-seconds')),route.seconds,'路程秒数');
    equal(await result.getAttribute('data-path'),route.nodes.map(item=>item.id).join(','),'路线节点');
    const kinds=await result.locator('[data-kind]').evaluateAll(items=>items.map(item=>item.dataset.kind));
    if(spec.mode==='stepfree'&&kinds.includes('stairs')) throw new Error('无台阶路线包含楼梯');
    equal(await page.locator('[data-floor]').count(),new Set(route.nodes.map(item=>item.floor)).size,'路线楼层');
    if(route.serviceOpen) {
      if(!(await result.textContent()).includes('届时开放')) throw new Error('服务开放结果不符');
    }
  } else {
    equal(await page.locator('[data-floor]').count(),0,'不可达时路线清空');
  }
  return {
    status:route.status,
    seconds:route.seconds,
    path:route.nodes?.map(item=>item.id)??[],
    arrivalOpen:route.serviceOpen??false,
  };
}

async function recalcRoute(page,spec) {
  await page.locator('#origin').selectOption(spec.from);
  await page.locator('#mode').selectOption(spec.mode);
  await page.locator('#calculate-route').click();
  await visualSettled(page);
}

async function routeInteraction(page,spec,community,service) {
  await openFeature(page,'route');
  await recalcRoute(page,spec);
  return assertRouteResult(page,spec,community,service);
}

async function directRouteCheck(page,spec,community,service) {
  // 直达首屏的自动计算必须已经是地址条件对应的结果，无需先进列表或重复选择。
  await visualSettled(page);
  const first=await assertRouteResult(page,spec,community,service);
  await recalcRoute(page,spec);
  const again=await assertRouteResult(page,spec,community,service);
  equal(again,first,'直达路线刷新/重算结果一致');
  return again;
}

async function assertSlotsResult(page,spec,community,service,route) {
  const items=availableWindows(community.windows,service,{
    ...spec,travelSeconds:route?.status==='reachable'?route.seconds:0,
  });
  const rows=await page.locator('[data-slot]').evaluateAll(items=>items.map(item=>({
    id:item.dataset.slot,available:item.dataset.available==='true',disabled:item.querySelector('button').disabled,
  })));
  equal(rows,items.map(item=>({id:item.id,available:item.available,disabled:!item.available})),'预约时段');
  const expected=items.find(item=>item.available);
  if(expected) {
    await page.locator('[data-choose="'+expected.id+'"]').click();
    equal(await page.locator('#slot-result').getAttribute('data-selected'),expected.id,'已选时段');
  } else equal(await page.locator('#slot-result').getAttribute('data-selected'),'','不可办理时段');
  await visualSettled(page);
  return {rows,selected:expected?.id??null};
}

async function timetableInteraction(page,spec,community,service,route) {
  await openFeature(page,'slots');
  await page.locator('#people').fill(String(spec.people));
  await page.locator('#refresh-slots').click();
  return assertSlotsResult(page,spec,community,service,route);
}

async function directSlotsCheck(page,spec,community,service) {
  await page.locator('#people').fill(String(spec.people));
  await page.locator('#refresh-slots').click();
  return assertSlotsResult(page,spec,community,service,null);
}

async function configure(context,page,spec) {
  const session=await context.newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled',{cacheDisabled:true});
  await session.send('Network.emulateNetworkConditions',{
    offline:false,latency:spec.latency,
    downloadThroughput:spec.throughput*125,uploadThroughput:spec.throughput*125,
  });
  await session.send('Emulation.setCPUThrottlingRate',{rate:spec.cpu});
  await page.addInitScript(observationInit);
  await page.addInitScript(scale=>{
    const apply=()=>{
      document.documentElement.style.fontSize=(16*scale)+'px';
      if(document.body) document.body.style.fontSize=(16*scale)+'px';
    };
    if(document.documentElement) apply();
    document.addEventListener('DOMContentLoaded',apply,{once:true});
  },spec.textScale);
}

async function geometry(page) {
  return page.evaluate(()=>{
    const panel=document.getElementById('feature-panel');
    const box=panel.getBoundingClientRect();
    return {
      width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,
      visibleCards:document.querySelectorAll('[data-facility]').length,
      panelHeight:box.height,
      controls:document.getElementById('view-controls').getBoundingClientRect().height,
      textSize:Number.parseFloat(getComputedStyle(document.body).fontSize),
    };
  });
}

async function waitCatalogReady(page) {
  await page.waitForFunction(()=>document.body.dataset.ready==='true');
  await visualSettled(page);
}

async function waitDirectReady(page,feature) {
  await page.waitForFunction(kind=>document.querySelector('#feature-panel')?.dataset.ready==='true'&&
    document.querySelector('[data-feature="'+kind+'"]')!==null,feature);
  await visualSettled(page);
}

export async function examinePage(browser,directory,spec,sample) {
  const server=await openGuide(directory,spec);
  let context;
  try {
    context=await browser.newContext({viewport:{width:spec.width,height:spec.height},serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===server.url?route.continue():route.abort());
    const page=await context.newPage();
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('requestfailed',request=>errors.push(request.url()+' '+request.failure()?.errorText));
    await configure(context,page,spec);
    const entry=spec.entry??'catalog';
    const targetUrl=entry==='direct'?buildDirectUrl(server.url,spec):server.url;
    const response=await page.goto(targetUrl,{waitUntil:'domcontentloaded'});
    equal(response.status(),200,'首页状态');
    equal(await response.headerValue('x-guide-identity'),server.manifest.identity,'页面版本');

    let observed;
    const views={};
    if(entry==='catalog') {
      await waitCatalogReady(page);
      const initial=await visibleList(page);
      equal(initial.ids,server.community.services.map(item=>item.id),'首页服务');
      equal(initial.total,server.community.services.length,'首页数量');
      views.home=await geometry(page);
      const search=await runSearch(page,spec,server.community);
      const service=server.community.services.find(item=>item.id===spec.service);
      let route;
      let slots;
      for(const action of spec.actions) {
        if(action==='route') route=await routeInteraction(page,spec,server.community,service);
        if(action==='slots') slots=await timetableInteraction(page,spec,server.community,service,route);
        views[action]=await geometry(page);
      }
      observed={initial,search,route:route??null,slots:slots??null};
    } else if(entry==='home') {
      await waitCatalogReady(page);
      const initial=await visibleList(page);
      equal(initial.ids,server.community.services.map(item=>item.id),'普通首页服务');
      equal(initial.total,server.community.services.length,'普通首页数量');
      views.home=await geometry(page);
      observed={entry:'home',initial};
    } else {
      await waitDirectReady(page,spec.feature);
      const service=server.community.services.find(item=>item.id===spec.service);
      if(!service) throw new Error('工况服务不存在 '+spec.service);
      views.home=await geometry(page);
      views.direct=views.home;
      let route=null;
      let slots=null;
      if(spec.feature==='route') route=await directRouteCheck(page,spec,server.community,service);
      if(spec.feature==='slots') slots=await directSlotsCheck(page,spec,server.community,service);
      observed={entry:'direct',feature:spec.feature,route,slots};
    }
    await visualSettled(page);
    const raw=await page.evaluate(readObservation);
    if(errors.length) throw new Error('浏览器运行错误 '+errors.join(' / '));
    const traceActions=entry==='catalog'?spec.actions:entry==='direct'?[spec.feature]:[];
    const trace=calculateTrace(raw,server.url,server.manifest,traceActions,{includeSearch:entry==='catalog'});
    return {
      schema:1,identity:server.manifest.identity,layout:server.manifest.layout,
      name:spec.name,sample,browser:browser.version(),origin:server.url,entry,
      trace,observed,views,
      requests:server.requests.map(item=>({
        path:item.path,status:item.status,length:item.length,elapsed:item.ended===null?null:item.ended-item.started,
      })),
    };
  } finally {
    try {
      if(context) await context.close();
    } finally {
      await server.stop();
    }
  }
}
