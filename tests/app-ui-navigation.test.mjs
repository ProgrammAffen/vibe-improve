import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

async function load(path) {
  const {outputText}=ts.transpileModule(await readFile(path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}});
  return import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
}
const {installHashNavigation}=await load('apps/local-ui/src/hash-navigation.ts');
const {guardLessonBackspace,registerLessonLeaveGuard,requestLessonLeave}=await load('apps/local-ui/src/lesson/leave-guard.ts');
const {formFieldForError}=await load('apps/local-ui/src/form-error.ts');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return {resolve,promise}};

function harness(canLeave) {
  const host=new EventTarget(), entries=[{href:'https://example.invalid/#/',state:null}];
  const commits=[];
  let index=0;
  host.setTimeout=setTimeout;
  host.clearTimeout=clearTimeout;
  host.location={get href(){return entries[index].href},get hash(){return new URL(this.href).hash},get pathname(){return new URL(this.href).pathname},get search(){return new URL(this.href).search}};
  function writeEntry(state,url,push) {
    const href=new URL(url,host.location.href).href;
    if (push) {index++;entries.splice(index);entries.push({href,state});}
    else entries[index]={href,state};
  }
  function event(name){host.dispatchEvent(new Event(name))}
  host.history={
    get state(){return entries[index].state},
    replaceState:(state,_,url)=>writeEntry(state,url,false),
    pushState:(state,_,url)=>writeEntry(state,url,true),
    go(delta){const next=index+delta;if(next<0||next>=entries.length)return;const old=host.location.hash;index=next;event('popstate');if(old!==host.location.hash)event('hashchange')}
  };
  const controller=installHashNavigation({
    host,readPage:()=>host.location.hash.slice(2)||'home',
    hashFor:page=>page==='home'?'#/':'#/'+page,
    onCommit:page=>commits.push(page),canLeave
  });
  return {host,entries,commits,controller,get index(){return index},externalHash(hash){writeEntry(null,hash,true);event('hashchange')}};
}

test('cancelled browser Back from a lesson keeps its mounted route and restores the actual history entry',async()=>{
  let allow=false,checks=0;
  const state=harness(async page=>{checks++;assert.equal(page,'lesson');return allow});
  const {controller,host,commits,entries}=state;
  try {
    controller.navigate('map');controller.navigate('lesson');
    assert.equal(checks,0);
    const before=entries.map(item=>item.href);
    host.history.go(-1);await tick();
    assert.deepEqual(commits,['map','lesson']);
    assert.equal(state.index,2);
    assert.equal(host.location.hash,'#/lesson');
    assert.deepEqual(entries.map(item=>item.href),before);
    assert.equal(checks,1,'popstate and hashchange share one confirmation');
    allow=true;
    host.history.go(-1);await tick();
    assert.equal(host.location.hash,'#/map');
    assert.deepEqual(commits,['map','lesson','map']);
    assert.equal(checks,2);
  } finally {controller.dispose()}
});

test('async leave guard uses the latest browser destination; a failed or rejected guard never leaves the lesson',async()=>{
  const confirm=deferred();
  let checks=0;
  const state=harness(async()=>{checks++;return confirm.promise});
  const {controller,host,commits}=state;
  try {
    controller.navigate('map');controller.navigate('lesson');
    host.history.go(-1);host.history.go(-1);
    assert.equal(checks,1);
    assert.deepEqual(commits,['map','lesson']);
    confirm.resolve(true);await tick();
    assert.equal(host.location.hash,'#/');
    assert.deepEqual(commits,['map','lesson','home']);
  } finally {controller.dispose()}
  const manual=harness(async()=>{throw Error('save unavailable')});
  try {
    manual.controller.navigate('lesson');manual.externalHash('#/settings');await tick();
    assert.equal(manual.host.location.hash,'#/lesson');
    assert.deepEqual(manual.commits,['lesson']);
  } finally {manual.controller.dispose()}
});

test('trusted application navigation does not request a second confirmation, even with delayed external events',async()=>{
  const confirm=deferred();
  let checks=0;
  const {host,controller,commits}=harness(async()=>{checks++;return confirm.promise});
  try {
    controller.navigate('map');controller.navigate('lesson');
    host.history.go(-1);
    controller.navigate('home');
    confirm.resolve(false);await tick();
    assert.deepEqual(commits,['map','lesson','home']);
    assert.equal(host.location.hash,'#/');
    assert.equal(checks,1);
  } finally {controller.dispose()}
});

test('Backspace on lesson controls cannot traverse history, but editing and explicit navigation still work',async()=>{
  const {host,controller}=harness(async()=>true);
  function key(target,options={}) {
    const event=Object.assign(new Event('keydown',{cancelable:true}),{key:'Backspace',...options});
    Object.defineProperty(event,'target',{value:target});
    return host.dispatchEvent(event); // true means the browser can perform its default action
  }
  const button={matches:()=>false};
  controller.navigate('map');
  controller.navigate('lesson');
  const dispose=guardLessonBackspace(host);
  try {
    if (key(button)) host.history.go(-1); // Default browser action after clicking a diagram.
    await tick();
    assert.equal(host.location.hash,'#/lesson');
    assert.equal(key(host,{repeat:true}),false);
    assert.equal(key(button,{shiftKey:true}),false);
    assert.equal(key({isContentEditable:true}),true);
    for (const tag of ['input','textarea']) {
      assert.equal(key({matches:selector=>selector.split(', ').includes(tag+':read-write')}),true);
    }
    assert.equal(key(button,{isComposing:true}),true);
    assert.equal(key(button,{keyCode:229}),true);
    assert.equal(key(button,{key:'ArrowLeft',altKey:true}),true);
    host.history.go(-1);
    await tick();
    assert.equal(host.location.hash,'#/map');
  } finally {dispose();controller.dispose()}
  assert.equal(key(button),true,'Leaving a lesson removes the keyboard guard.');
});

test('mounted lesson guard registration is replaced safely and save failure blocks departure',async()=>{
  const old=registerLessonLeaveGuard(async()=>false);
  const fresh=registerLessonLeaveGuard(async()=>true);
  old();assert.equal(await requestLessonLeave(),true);
  fresh();
  const failed=registerLessonLeaveGuard(async()=>{throw Error('disk')});
  assert.equal(await requestLessonLeave(),false);
  failed();
  assert.equal(await requestLessonLeave(),true,'No mounted lesson means no dirty workspace.');
});

test('field-specific service failures map to the right enabled auth field and generic failures stay at form level',()=>{
  assert.equal(formFieldForError('auth','register','AUTH_EMAIL_EXISTS'),'email');
  assert.equal(formFieldForError('auth','login','INVALID_CREDENTIALS'),'password');
  assert.equal(formFieldForError('auth','change','INVALID_CREDENTIALS'),'current-password');
  for (const mode of ['reset','verify','change']) assert.equal(formFieldForError('auth',mode,'AUTH_CODE_EXPIRED'),'email-code');
  assert.equal(formFieldForError('auth','reset','AUTH_PASSWORD_WEAK'),'password');
  assert.equal(formFieldForError('activation',null,'ACTIVATION_CODE_UNAVAILABLE'),'activation-code');
  assert.equal(formFieldForError('auth','verify','AUTH_EMAIL_INVALID'),null);
  assert.equal(formFieldForError('auth','login','NETWORK_TIMEOUT'),null);
  assert.equal(formFieldForError('activation',null,'DEVICE_LIMIT_REACHED'),null);
});
