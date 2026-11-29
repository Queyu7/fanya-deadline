import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parseHTML} from 'linkedom';
import {deadline,sorted,mergeCourse,schedule,synchronize,fresh,HOUR,visibleItems,removeLocal} from '../web/core.mjs';
const now=Date.UTC(2026,0,1), course={name:'示例课程',key:'2:3',url:'https://mooc1.chaoxing.com/course'};
test('remaining, absolute (Shanghai), and unknown deadlines',()=>{
  assert.equal(deadline('剩余154小时14分钟',now).due,now+154*HOUR+840000);assert.equal(deadline('截止：2026-01-01 08:00',now).due,now);assert.equal(deadline('不限时',now).due,null);
});
test('stable identity, sorting and eligible notifications',()=>{
  const raw=[{id:'7',title:'练习',status:'未交',timer:'剩余2小时'}];const items=mergeCourse(course,raw,[],now);
  assert.equal(mergeCourse(course,raw,items,now+60000)[0].due,items[0].due);
  const unknown={...items[0],due:null}, expired={...items[0],due:now-1};
  assert.equal(sorted([unknown,...items,expired])[0],expired);assert.equal(sorted([unknown,...items],true).at(-1),unknown);
  const state={enabled:true,items:[unknown,...items,expired],hours:1};assert.equal(schedule(state,now)[0].at,now+HOUR);assert.equal(schedule(state,now).length,1);assert.equal(schedule({...state,enabled:false},now).length,0);
});
test('partial sync preserves stale courses but removes submitted work from successful courses',async()=>{
  const second={...course,key:'4:5',url:course.url+'2'};let page;const host={go:url=>{page=url;},probe:()=>page===course.url?{type:'work',items:[],issues:[]}:page===second.url?{type:'unsupported'}:{type:'courses',courses:[course,second]}};
  const state={...fresh(),items:[{key:'old',courseKey:course.key},{key:'keep',courseKey:second.key}]};const result=await synchronize(host,state,()=>{},async()=>{});assert.deepEqual(result.items,[{key:'keep',courseKey:second.key,stale:true}]);assert.equal(result.errors.length,1);
});
test('login expiry never replaces cache',async()=>{await assert.rejects(synchronize({go:()=>{},probe:()=>({type:'login'})},fresh(),()=>{},async()=>{}),/完成登录/);});
test('local deletion survives sync and restart, suppresses reminders and never hides matching titles in other classes',async()=>{
  const raw={id:'7',title:'周练',status:'未交',timer:'剩余2小时'};
  const other={...course,key:'2:4',url:course.url+'2'};
  const state={...fresh(),enabled:true,items:[...mergeCourse(course,[raw],[],now),...mergeCourse(other,[raw],[],now)]};
  state.removed=removeLocal(state,state.items[0]);let page;
  const host={go:url=>{page=url;},probe:()=>page.includes('/course')?{type:'work',items:[raw],issues:[]}:{type:'courses',courses:[course,other]}};
  Object.assign(state,await synchronize(host,state,()=>{},async()=>{}));const restored=JSON.parse(JSON.stringify(state));
  assert.deepEqual(visibleItems(restored).map(item=>item.key),['2:4:7']);assert.equal(schedule(restored).length,1);
  restored.removed=[];assert.equal(visibleItems(restored).length,2);assert.equal(schedule(restored).length,2);
});
test('transient unreadable room gets one fresh navigation; permanent timeouts preserve prior state',async()=>{
  for(const permanent of [false,true]){
    let opened=0,url;const state={...fresh(),items:[{key:'old'}],synced:25};
    const host={go:val=>{url=val;if(val===course.url)opened++;},probe:()=>url!==course.url?{type:'courses',courses:[course]}:opened===1||permanent?{type:'waiting',stage:'course-room'}:{type:'work',items:[],issues:[]}};
    const result=synchronize(host,state,()=>{},async()=>{});
    if(permanent){await assert.rejects(result,/未能读取任何作业列表/);assert.equal(state.synced,25);assert.equal(state.items.length,1);}else{assert.equal((await result).readCount,1);}assert.equal(opened,2);
  }
});
test('additional assignment pages are merged and overlapping rows deduplicated',async()=>{
  const raw=id=>({id,title:'练习',status:'未交',timer:'剩余2小时'});
  const queue=[{type:'courses',courses:[course]},{type:'work',items:[raw('1')],issues:[],more:true},{type:'work',items:[raw('1'),raw('2')],issues:[]}];
  const result=await synchronize({go:()=>{},probe:()=>queue.shift()},fresh(),()=>{},async()=>{});assert.equal(result.items.length,2);assert.deepEqual(result.errors,[]);
});
const probe=readFileSync(new URL('../web/probe.js',import.meta.url),'utf8')+'()';
function sample(body){const {document}=parseHTML(`<html><body>${body}</body></html>`);return runInNewContext(probe,{document,location:new URL('https://mooc1.chaoxing.com/mooc2/work/list'),URL});}
test('streaming and partially populated cards are not prematurely accepted',()=>{
  const {document}=parseHTML('<html><body><div class="bottomList"><li data="/work?workId=12"></li></div></body></html>');
  const inspect=()=>runInNewContext(probe,{document,location:new URL('https://mooc1.chaoxing.com/mooc2/work/list'),URL});
  document.readyState='loading';assert.equal(inspect().type,'waiting');document.readyState='complete';assert.equal(inspect().type,'waiting');
  document.querySelector('li').innerHTML='<div class="right-content"><p>周练</p><p class="status">未交</p></div>';
  assert.equal(inspect().items[0].id,'12');
});
test('actual card structure: skip submitted, retain pending without a deadline',()=>{
  const card=(id,status,timer)=>`<li role="link" data="https://mooc1.chaoxing.com/work?workId=${id}"><div class="right-content"><p>周练</p><p class="status">${status}</p><div class="time">${timer}</div></div></li>`;
  const result=sample(`<div class="bottomList"><ul>${card(1,'未交','剩余4小时')}${card(2,'已完成','')}${card(3,'打回重做','')}</ul></div>`);assert.equal(result.type,'work');assert.deepEqual(Array.from(result.items,item=>item.id),['1','3']);
  assert.equal(sample('<p>加载中</p>').type,'waiting');assert.equal(sample('<p>暂无作业</p>').type,'work');
});
