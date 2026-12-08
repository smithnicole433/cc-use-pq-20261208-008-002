import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readDirectLink,parseDirectParams,buildDirectHref,buildDirectUrl,directQuery,DeepLinkError,
  DIRECT_FEATURES,DIRECT_MODES} from '../domain/deeplink.js';
import {createCommunity,entrances} from '../domain/community.js';

const base='http://127.0.0.1:4100';
const canonicalRoute='/?service=care&feature=route&day=1&time=10%3A00&mode=stepfree&from=gate&people=1';

test('canonical direct address round-trips every condition',()=>{
  const link=readDirectLink(base+'/?service=care&feature=route&day=3&time=09:05&mode=stepfree&from=north&people=2');
  assert.deepEqual(link,{service:'care',feature:'route',day:3,minutes:545,time:'09:05',mode:'stepfree',from:'north',people:2});
  assert.equal(buildDirectUrl(base,link),base+buildDirectHref(link));
  assert.equal(buildDirectUrl(base+'/',link),base+buildDirectHref(link));
  assert.match(buildDirectHref(link),/^\/\?service=care&feature=route&day=3&time=09%3A05&mode=stepfree&from=north&people=2$/);
  // 再解析规范地址，条件全部保留
  const again=readDirectLink(buildDirectUrl(base,link));
  assert.deepEqual(again,link);
});

test('slots address carries people and time and defaults travel conditions',()=>{
  const link=readDirectLink('/?service=canteen&feature=slots&day=6&time=12:20&people=12');
  assert.equal(link.service,'canteen');
  assert.equal(link.feature,'slots');
  assert.equal(link.day,6);
  assert.equal(link.minutes,740);
  assert.equal(link.people,12);
  assert.equal(link.mode,'walk');
  assert.equal(link.from,'gate');
  assert.equal(buildDirectHref(link).includes('people=12'),true);
});

test('plain catalog addresses are not direct links',()=>{
  assert.equal(readDirectLink(base+'/'),null);
  assert.equal(readDirectLink(base+'/?category=%E8%B4%A7%E9%A3%9F'),null);
  assert.equal(readDirectLink('/index.html'),null);
  assert.equal(readDirectLink(new URL(base+'/')),null);
  assert.equal(readDirectLink(new URLSearchParams({q:'care'})),null);
});

test('short aliases and path-style addresses resolve to the same contract',()=>{
  const viaAlias=readDirectLink('/?s=care&f=route&d=2&t=08:30&m=walk&o=parking&p=3');
  assert.deepEqual(viaAlias,{service:'care',feature:'route',day:2,minutes:510,time:'08:30',mode:'walk',from:'parking',people:3});
  const viaGoPath=readDirectLink('/go/care/route?day=1&time=10:00&mode=stepfree&from=gate');
  assert.equal(viaGoPath.service,'care');
  assert.equal(viaGoPath.feature,'route');
  assert.equal(viaGoPath.mode,'stepfree');
  const viaBarePath=readDirectLink('/care/slots?day=5&time=15:00&people=4');
  assert.equal(viaBarePath.feature,'slots');
  assert.equal(viaBarePath.day,5);
  assert.equal(viaBarePath.people,4);
  const viaHash=readDirectLink(base+'/#/care/route?day=4&time=11:00');
  assert.equal(viaHash.service,'care');
  assert.equal(viaHash.feature,'route');
  assert.equal(viaHash.day,4);
});

test('malformed direct parameters raise typed errors with clear codes',()=>{
  const cases=[
    ['/?feature=route','missing-service'],
    ['/?service=care','missing-feature'],
    ['/?service=care&feature=weather','unknown-feature'],
    ['/?service=care&feature=route&day=0','invalid-day'],
    ['/?service=care&feature=route&day=8','invalid-day'],
    ['/?service=care&feature=route&day=1.5','invalid-day'],
    ['/?service=care&feature=route&time=10:60','invalid-time'],
    ['/?service=care&feature=route&time=abc','invalid-time'],
    ['/?service=care&feature=route&minutes=1440','invalid-time'],
    ['/?service=care&feature=route&mode=bike','invalid-mode'],
    ['/?service=care&feature=route&from=lobby','invalid-from'],
    ['/?service=care&feature=slots&people=0','invalid-people'],
    ['/?service=care&feature=slots&people=13','invalid-people'],
    ['/?service=bad%20id&feature=route','invalid-service'],
    ['/?service='+'a'.repeat(49)+'&feature=route','invalid-service'],
  ];
  for(const [path,code] of cases) {
    assert.throws(()=>readDirectLink(base+path),error=>error instanceof DeepLinkError&&error.code===code,path);
  }
});

test('known service set can reject unknown identifiers before network',()=>{
  const ids=new Set(createCommunity().services.map(item=>item.id));
  assert.equal(readDirectLink('/?service=care&feature=route',{services:ids}).service,'care');
  assert.throws(()=>parseDirectParams(new URLSearchParams('service=ghost&feature=route'),{services:ids}),
    error=>error instanceof DeepLinkError&&error.code==='unknown-service');
  // 默认入口集合来自领域数据，与路线图入口一致
  assert.deepEqual([...entrances].map(item=>item.id),['gate','north','parking']);
  assert.throws(()=>readDirectLink('/?service=care&feature=route&from=elevator'),
    error=>error instanceof DeepLinkError&&error.code==='invalid-from');
});

test('feature and mode vocabularies stay bounded for the two independent boundaries',()=>{
  assert.deepEqual(DIRECT_FEATURES,['route','slots']);
  assert.deepEqual(DIRECT_MODES,['walk','stepfree']);
  // 规范地址始终只声明一个功能，保证首屏只加载对应功能脚本
  for(const feature of DIRECT_FEATURES) {
    const href=buildDirectHref({service:'care',feature,day:1,minutes:600,time:'10:00',mode:'walk',from:'gate',people:1});
    assert.equal(new URL(href,base).searchParams.get('feature'),feature);
  }
  assert.equal(canonicalRoute.includes('feature=route'),true);
});
