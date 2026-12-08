import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {compileGuide,staticClosure} from '../delivery/compiler.js';
import {openGuide} from '../delivery/http.js';
import {startChromium,examinePage} from '../observatory/browser.js';
import {scenario} from '../observatory/scenarios.js';
import {buildDirectUrl} from '../domain/deeplink.js';

let dir,lazyManifest,eagerManifest,browser,server;
const specs={
  route:scenario({name:'dl-route',entry:'direct',feature:'route',service:'care',mode:'stepfree',from:'gate',
    day:1,minutes:600,people:1,samples:1,width:390,height:844,textScale:1.2,cpu:2,latency:30,throughput:8000}),
  slots:scenario({name:'dl-slots',entry:'direct',feature:'slots',service:'care',day:1,minutes:600,people:1,
    samples:1,width:390,height:844,textScale:1.2,cpu:2,latency:30,throughput:8000}),
  home:scenario({name:'dl-home',entry:'home',samples:1,width:390,height:844,textScale:1.2,cpu:2,latency:30,throughput:8000}),
  eagerRoute:scenario({name:'dl-eager-route',entry:'direct',feature:'route',service:'care',mode:'stepfree',from:'gate',samples:1}),
};

before(async()=>{
  dir=await fs.mkdtemp(path.join(os.tmpdir(),'guide-deeplink-'));
  lazyManifest=await compileGuide(path.join(dir,'lazy'));
  eagerManifest=await compileGuide(path.join(dir,'eager'),'eager');
  browser=await startChromium();
  server=await openGuide(path.join(dir,'lazy'));
});

after(async()=>{
  try { if(server) await server.stop(); } finally {
    try { if(browser) await browser.close(); } finally { await fs.rm(dir,{recursive:true,force:true}); }
  }
});

test('direct route trajectory loads only shell+route boundary and renders the care lift route',async()=>{
  const sample=await examinePage(browser,path.join(dir,'lazy'),specs.route,1);
  assert.equal(sample.entry,'direct');
  assert.equal(sample.layout,'lazy');
  assert.equal(sample.identity,lazyManifest.identity);
  assert.deepEqual(sample.trace.segments.map(item=>item.phase),['home','route']);
  assert.ok(Number.isFinite(sample.trace.directReady)&&sample.trace.directReady>0);
  assert.deepEqual(sample.observed,{
    entry:'direct',feature:'route',slots:null,
    route:{status:'reachable',seconds:sample.observed.route.seconds,
      path:sample.observed.route.path,arrivalOpen:true},
  });
  const route=sample.observed.route;
  assert.equal(route.status,'reachable');
  assert.ok(route.path.includes('lift2'),'无台阶路线经电梯');
  assert.ok(!route.path.includes('stairs2'),'无台阶路线不含楼梯');
  // 首屏脚本严格等于入口静态闭包，且不含任何功能块
  const homeScripts=[...sample.trace.groups.home.scriptNames].sort();
  const entryClosure=[...staticClosure(lazyManifest,lazyManifest.entrance)].sort();
  assert.deepEqual(homeScripts,entryClosure);
  assert.ok(!sample.trace.groups.home.scriptNames.includes(lazyManifest.features.route));
  assert.ok(!sample.trace.groups.home.scriptNames.includes(lazyManifest.features.slots));
  // 路线阶段只取路线功能块，绝不带时段块
  assert.ok(sample.trace.groups.route.scriptNames.includes(lazyManifest.features.route));
  assert.ok(!sample.trace.groups.route.scriptNames.includes(lazyManifest.features.slots));
  assert.ok(!sample.trace.resources.some(item=>item.name===lazyManifest.features.slots));
  assert.ok(sample.trace.groups.route.dataBytes>0);
  // 只取单个服务记录与路线图，不下载完整目录
  assert.ok(sample.requests.some(r=>r.path==='/data/services/care'&&r.status===200));
  assert.ok(sample.requests.some(r=>r.path==='/data/graph'&&r.status===200));
  assert.ok(!sample.requests.some(r=>r.path==='/data/services'),'直达路线不得请求完整目录');
  assert.ok(sample.requests.every(r=>[200,204].includes(r.status)));
});

test('direct slots trajectory loads only timetable boundary and selects care-am',async()=>{
  const sample=await examinePage(browser,path.join(dir,'lazy'),specs.slots,1);
  assert.deepEqual(sample.trace.segments.map(item=>item.phase),['home','slots']);
  assert.equal(sample.observed.entry,'direct');
  assert.equal(sample.observed.feature,'slots');
  assert.equal(sample.observed.route,null);
  assert.equal(sample.observed.slots.selected,'care-am');
  assert.ok(sample.observed.slots.rows.some(row=>row.id==='care-am'&&row.available));
  const homeScripts=[...sample.trace.groups.home.scriptNames].sort();
  assert.deepEqual(homeScripts,[...staticClosure(lazyManifest,lazyManifest.entrance)].sort());
  assert.ok(sample.trace.groups.slots.scriptNames.includes(lazyManifest.features.slots));
  assert.ok(!sample.trace.groups.slots.scriptNames.includes(lazyManifest.features.route));
  assert.ok(!sample.trace.resources.some(item=>item.name===lazyManifest.features.route));
  assert.equal(sample.trace.groups.route.scriptNames.length,0);
  assert.equal(sample.trace.groups.route.dataBytes,0);
  assert.ok(sample.trace.groups.slots.dataBytes>0);
  assert.ok(sample.requests.some(r=>r.path==='/data/services/care'&&r.status===200));
  assert.ok(sample.requests.some(r=>r.path==='/data/windows/care'&&r.status===200));
  assert.ok(!sample.requests.some(r=>r.path==='/data/services'));
  assert.ok(sample.requests.every(r=>[200,204].includes(r.status)));
});

test('ordinary home trajectory still loads the full catalog and no feature scripts',async()=>{
  const sample=await examinePage(browser,path.join(dir,'lazy'),specs.home,1);
  assert.deepEqual(sample.trace.segments.map(item=>item.phase),['home']);
  assert.equal(sample.observed.entry,'home');
  assert.equal(sample.observed.initial.total,7);
  assert.deepEqual(sample.observed.initial.ids,
    server.community.services.map(item=>item.id));
  assert.ok(sample.trace.groups.home.dataBytes>0);
  assert.ok(sample.requests.some(r=>r.path==='/data/services'&&r.status===200));
  assert.equal(sample.trace.groups.route.scriptNames.length,0);
  assert.equal(sample.trace.groups.slots.scriptNames.length,0);
  assert.equal(sample.trace.groups.route.dataBytes,0);
  assert.equal(sample.trace.groups.slots.dataBytes,0);
  assert.ok(!sample.trace.resources.some(item=>item.name===lazyManifest.features.route));
  assert.ok(!sample.trace.resources.some(item=>item.name===lazyManifest.features.slots));
});

test('eager whole-package direct route yields identical business result',async()=>{
  const lazy=await examinePage(browser,path.join(dir,'lazy'),specs.route,1);
  const eager=await examinePage(browser,path.join(dir,'eager'),specs.eagerRoute,1);
  assert.equal(eager.layout,'eager');
  assert.equal(eager.identity,eagerManifest.identity);
  assert.deepEqual(eager.observed.route,lazy.observed.route);
  // 整包模式只有一个入口脚本，功能块不产生独立请求边界
  assert.deepEqual(eager.trace.groups.home.scriptNames.sort(),[eagerManifest.entrance]);
  assert.equal(eager.trace.groups.route.scriptNames.length,0);
});

test('single-service contract and path fallback serve the direct entry',async()=>{
  const ok=await fetch(server.url+'/data/services/care');
  assert.equal(ok.status,200);
  assert.equal((await ok.json()).id,'care');
  const missing=await fetch(server.url+'/data/services/ghost');
  assert.equal(missing.status,404);
  const fallback=await fetch(server.url+'/go/care/route?day=1&time=10:00');
  assert.equal(fallback.status,200);
  assert.match(fallback.headers.get('content-type'),/text\/html/);
  assert.equal(fallback.headers.get('x-guide-identity'),lazyManifest.identity);
  const unknownAsset=await fetch(server.url+'/unknown.js');
  assert.equal(unknownAsset.status,404);
});

test('invalid addresses show explicit status and return to the catalog; refresh keeps conditions',async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  const listRequests=[];
  page.on('request',request=>{
    try { if(new URL(request.url()).pathname==='/data/services') listRequests.push(request.url()); } catch {}
  });
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  try {
    // 未知服务标识
    await page.goto(server.url+'/?service=ghost&feature=route&day=1&time=10:00',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('section.direct-error[data-direct-error="unknown-service"]');
    assert.equal(await page.locator('#back-catalog').count(),1);
    // 无效时间与日期、未知功能
    await page.goto(server.url+'/?service=care&feature=route&time=25:00',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('section.direct-error[data-direct-error="invalid-time"]');
    await page.goto(server.url+'/?service=care&feature=route&day=9',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('section.direct-error[data-direct-error="invalid-day"]');
    await page.goto(server.url+'/?service=care&feature=bogus',{waitUntil:'domcontentloaded'});
    await page.waitForSelector('section.direct-error[data-direct-error="unknown-feature"]');
    assert.equal(listRequests.length,0,'直达与错误地址不得请求完整目录');

    // 不可进入的无台阶功能给出明确状态
    const terraceUrl=buildDirectUrl(server.url,{service:'terrace',feature:'route',day:1,minutes:600,
      time:'10:00',mode:'stepfree',from:'gate',people:1});
    await page.goto(terraceUrl,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#route-result')?.dataset.routeStatus);
    assert.equal(await page.locator('#route-result').getAttribute('data-route-status'),'inaccessible');
    assert.ok((await page.locator('#route-result p').first().textContent()).includes('没有无台阶入口'));
    // 在直达页内切换步行模式后得到可行路线，业务不与地址错位
    await page.locator('#mode').selectOption('walk');
    await page.locator('#calculate-route').click();
    await page.waitForFunction(()=>document.querySelector('#route-result')?.dataset.routeStatus==='reachable');
    const walkPath=await page.locator('#route-result').getAttribute('data-path');
    assert.ok(walkPath.split(',').includes('garden'));
    assert.ok(walkPath.split(',').at(-1)==='terrace');
    assert.ok((await page.locator('[data-kind="stairs"]').count())>0,'步行路线经台阶');

    // 照料中心无台阶路线的首屏结果保持电梯边界
    const careUrl=buildDirectUrl(server.url,{service:'care',feature:'route',day:1,minutes:600,
      time:'10:00',mode:'stepfree',from:'gate',people:1});
    await page.goto(careUrl,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#feature-panel')?.dataset.ready==='true'
      &&document.querySelector('[data-feature=route]'));
    const pathBefore=await page.locator('#route-result').getAttribute('data-path');
    assert.equal(await page.locator('#route-result').getAttribute('data-route-status'),'reachable');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.querySelector('#feature-panel')?.dataset.ready==='true'
      &&document.querySelector('[data-feature=route]'));
    assert.equal(await page.locator('#route-result').getAttribute('data-path'),pathBefore);
    assert.match(page.url(),/service=care/);
    assert.match(page.url(),/mode=stepfree/);

    // 直达页内切换到时段地址，只加载时段边界
    await page.locator('#direct-slots-link').click();
    await page.waitForFunction(()=>document.querySelector('#feature-panel')?.dataset.ready==='true'
      &&document.querySelector('[data-feature=slots]'));
    assert.match(page.url(),/feature=slots/);
    assert.ok(await page.locator('[data-slot="care-am"]').count()>0);

    // 返回正常入口：完整目录恢复，直达状态不残留
    await page.locator('#back-catalog').click();
    await page.waitForFunction(()=>document.body.dataset.ready==='true');
    assert.equal(await page.locator('[data-facility]').count(),7);
    assert.equal(await page.locator('#feature-panel').isHidden(),true);
    assert.equal(await page.evaluate(()=>document.body.dataset.entry||''),'');
    assert.ok(listRequests.length>=1,'返回目录后应加载完整目录');
    assert.deepEqual(pageErrors,[],'直达交互不应产生页面错误');
    await page.close();
  } finally {
    await context.close();
  }
});
