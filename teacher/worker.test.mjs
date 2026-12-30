// Run with node --test teacher/worker.test.mjs. Never contacts GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('worker.mjs',import.meta.url),'utf8').replace(
  /^import (\w+) from '([^']+)';$/gm, (_, name, path) =>
    'const '+name+'='+JSON.stringify(readFileSync(new URL(path, import.meta.url),'utf8'))+';'
);
const {default:worker, QuizPublication}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const env={COURSE_CLIENT_ID:'fixture',COURSE_CLIENT_SECRET:'test',SESSION_KEY:Buffer.alloc(32,11).toString('base64')};
const base='https://test.example.com';
const gh='/repos/QiuzhenCourse/middle101-26fall';
const path='source/lecture-02.ipynb', sha='b'.repeat(40);
const content=JSON.stringify({nbformat:4,metadata:{},cells:[{cell_type:'markdown',source:'hello'}]});
const msg={path,sha,content,message:'更新讲义'};
function request(path,init,config=env){return worker.fetch(new Request(base+path,init),config)}
test('login, authorization, optimistic concurrency and explicit publication',async t=>{
  let owner="QiuzhenCourse",repoId=1513775316,truncated=false,concurrent=false,current=sha,write=true,posted=0,target='selected', count=1, permissions={contents:'write',metadata:'read'};
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(options.redirect,'manual');
    const {pathname,host}=new URL(url);
    if(host==='github.com' && pathname==='/login/oauth/access_token'){
      assert.equal(JSON.parse(options.body).code_verifier.length,43);
      return Response.json({access_token:'mock-user-access',expires_in:3600});
    }
    assert.equal(host,'api.github.com');
    assert.equal(options.headers.Authorization,'Bearer mock-user-access');
    if(pathname==='/user')return Response.json({id:999,login:'teacher'});
    if(pathname==='/user/installations')return Response.json({installations:[{id:1,account:{login:owner},repository_selection:target,permissions}]});
    if(pathname==='/user/installations/1/repositories')return Response.json({total_count:count,repositories:[{full_name:'QiuzhenCourse/middle101-26fall',id:repoId,permissions:{push:write}}]});
    if(pathname===gh+'/git/trees/main')return Response.json({truncated,tree:current===null?[]:[{path,sha:current,type:'blob',mode:'100644'}]});
    if(pathname===gh+'/contents/'+path && options.method==='PUT'){
      if(concurrent)return new Response(null,{status:409});
      const data=JSON.parse(options.body);
      assert.equal(data.branch,'main');assert.equal(data.sha,current);
      assert.equal(Buffer.from(data.content,'base64').toString(),content);
      posted++; current='c'.repeat(40);
      return Response.json({content:{sha:current},commit:{sha:'d'.repeat(40)}});
    }
    throw new Error('unexpected route');
  });
  const start=await request('/login?nonce='+crypto.randomUUID());
  assert.equal(start.status,303);
  const u=new URL(start.headers.get('Location'));
  assert.equal(u.origin,'https://github.com');
  assert.equal(u.searchParams.get('code_challenge_method'),'S256');
  const cookie=r=>r.headers.getSetCookie()[0].split(';')[0];
  const callbackHeaders={headers:{Cookie:cookie(start)}};
  assert.equal((await request('/callback?code=fake&state=bad',callbackHeaders)).status,400);
  const finish=await request('/callback?code=fake&state='+u.searchParams.get('state'),callbackHeaders);
  assert.equal(finish.status,303);
  assert.ok(finish.headers.get('Location').startsWith('https://qiuzhencourse.github.io/middle101-26fall/teacher-login.html#'));
  assert.ok(!JSON.stringify([...finish.headers]).includes('mock-user-access'));
  assert.match(finish.headers.getSetCookie()[0],/HttpOnly; Secure; SameSite=Lax/);
  const courseNonce=crypto.randomUUID();
  const courseStart=await request('/login?site=course&nonce='+courseNonce);
  const courseState=new URL(courseStart.headers.get('Location')).searchParams.get('state');
  const courseFinish=await request('/callback?code=fake&site=other&state='+courseState,
    {headers:{Cookie:cookie(courseStart)}});
  const destination=new URL(courseFinish.headers.get('Location'));
  assert.equal(destination.origin,'https://qiuzhencourse.github.io');
  assert.equal(destination.pathname,'/middle101-26fall/teacher-login.html');
  assert.equal(new URLSearchParams(destination.hash.slice(1)).get('nonce'),courseNonce);
  assert.ok(!destination.href.includes('mock-user-access'));
  const post=(action,data={},session=cookie(finish),origin=base)=>request('/api/'+action,{method:'POST',
    headers:{'Content-Type':'application/json','X-Middle101':'1',Cookie:session,Origin:origin},body:JSON.stringify(data)});
  assert.equal((await post('me',{},'')).status,401);
  assert.equal((await post('me',{},cookie(finish)+'error')).status,401);
  assert.equal((await post('commit',msg,cookie(finish),'https://other.example')).status,403);
  assert.equal((await post('commit',msg)).status,403);
  const me=await (await post('me')).json();
  assert.equal(me.login,'teacher');
  const valid={...msg,csrf:me.csrf};
  for(const bad of ['source/../a.py','.github/workflows/pages.yml','index.html','source/extra/sub.py','source/evil.html','source/a.ipynb?ref=fake'])
    assert.equal((await post('commit',{...valid,path:bad})).status,400);
  assert.equal((await post('check',valid)).status,200);
  assert.equal((await post('commit',{...valid,content:'{}'})).status,400);
  assert.equal((await post('commit',{...valid,content:content.replace('hello','![x](attachment:missing.png)')})).status,400);
  assert.equal((await post('commit',{...valid,sha:null})).status,409);
  assert.equal((await post('commit',{...valid,sha:'a'.repeat(40)})).status,409);
  target='all';assert.equal((await post('commit',valid)).status,403);target='selected';
  permissions.issues='write';assert.equal((await post('commit',valid)).status,403);delete permissions.issues;
  count=2;assert.equal((await post('commit',valid)).status,403);count=1;
  write=false;assert.equal((await post('commit',valid)).status,403);write=true;
  owner='archive';assert.equal((await post('me')).status,403);owner='QiuzhenCourse';
  repoId=0;assert.equal((await post('me')).status,403);repoId=1513775316;
  truncated=true;assert.equal((await post('commit',valid)).status,409);truncated=false;
  current=null;assert.equal((await post('commit',valid)).status,409);
  assert.equal((await post('check',{...valid,sha:null})).status,200);current=sha;
  concurrent=true;assert.equal((await post('commit',valid)).status,409);concurrent=false;
  assert.equal(posted,0);
  assert.equal((await post('commit',valid)).status,200);
  assert.equal((await post('commit',valid)).status,409);
  assert.equal(posted,1);

  const kv = new Map();
  kv.put = kv.set;
  const store = new QuizPublication({storage:{kv,transactionSync:fn=>fn()}},
    {QUIZ_02_INBOX:'https://send2me.cn/fixture'});
  env.QUIZ_PUBLICATION = {
    idFromName: name=>name,
    get: () => ({fetch:(url,opts)=>store.fetch(new Request(url,opts))})
  };
  const homework='/assignments/26fall/hw-12/';
  for (const mode of ['upload','preview']) {
    assert.equal((await request(homework+mode)).status,401);
    const res=await request(homework+mode,{headers:{Cookie:cookie(finish)}});
    assert.equal(res.status,200);
    assert.match(await res.text(),/第 12 讲课后作业 · 模块与包/);
  }
  const exercise={id:'hw-12',csrf:me.csrf,previous:'',description:'四道题',filename:'test.ipynb',inbox:'',
    content:JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[{cell_type:'markdown',metadata:{},source:['test']}]})};
  const hw=(op,fields={})=>post(homework.slice(1)+op,{...exercise,...fields});
  assert.equal((await hw('draft',{id:'hw-09'})).status,400);
  assert.equal((await hw('draft',{csrf:''})).status,403);
  assert.equal((await hw('draft')).status,200);
  const stagedHW=await (await hw('read')).json();
  assert.equal(stagedHW.content,exercise.content);
  assert.equal(stagedHW.title,'模块与包');
  assert.equal(stagedHW.visible,false);
  assert.equal((await hw('release',{previous:stagedHW.revision})).status,400);
  assert.equal((await hw('draft',{previous:stagedHW.revision,inbox:'https://send2me.cn/sample/test',reuse:true})).status,200);
  const quiz = '/exams/quiz-02';
  const status = async () => (await request(quiz+'/status')).json();
  const file = () => request(quiz+'/file');
  const teacherPage = path => request(quiz+path,{headers:{Cookie:cookie(finish)}});
  const preview = () => teacherPage('/preview');
  assert.equal((await request(quiz+'/upload')).status,401);
  assert.equal((await request(quiz+'/withdraw')).status,401);
  assert.match(await (await teacherPage('/upload')).text(),/data-operation="upload"/);
  assert.equal((await teacherPage('/withdraw')).status,409);
  assert.equal((await request(quiz+'/preview')).status,303);
  assert.equal((await request(quiz+'/preview?download=1')).status,303);
  assert.match(await (await preview()).text(),/上传试题/);
  const upload = {csrf:me.csrf, previous:null, filename:'试卷.ipynb',
    content:JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},
      cells:[{cell_type:'markdown',source:['<b>第一稿</b>'],metadata:{}}]})};
  assert.equal((await post('quiz-02',upload,'')).status,401);
  assert.equal((await post('quiz-02',{...upload,csrf:''})).status,403);
  assert.equal((await post('quiz-02',upload,cookie(finish),'https://other.example')).status,403);
  write=false;
  assert.equal((await post('quiz-02',upload)).status,403);
  assert.equal((await preview()).status,403);
  write=true;
  for (const bad of [{content:'{}'},{filename:'题目.md'},{content:'invalid'}]) {
    assert.equal((await post('quiz-02',{...upload,...bad})).status,400);
  }
  t.mock.method(Date,'now',()=>Date.parse('2030-01-01T00:00:00Z'));
  assert.deepEqual(await status(),{available:false});
  assert.equal((await file()).status,404);
  Date.now.mock.restore();

  const initial=await post('quiz-02',upload);
  assert.equal(initial.status,200);
  const {version,revision:firstRevision}=await initial.json();
  assert.match(version,/^[\da-f]{64}$/);
  const released=await status();
  assert.equal(released.available,true);
  assert.equal(released.version,version);
  const closeUrl='/withdraw?version='+version;
  assert.match(await (await teacherPage(closeUrl)).text(),/确认撤回/);
  assert.match(await (await teacherPage('/upload')).text(),/id="withdraw" hidden/);
  write=false;
  assert.equal((await teacherPage(closeUrl)).status,403);
  assert.equal((await teacherPage('/upload')).status,403);
  write=true;
  assert.match(released.uploadUrl,/^https:\/\/send2me\.cn\//);
  assert.equal(await (await file()).text(),upload.content);
  assert.match(await (await preview()).text(),/&lt;b&gt;第一稿/);
  assert.equal((await post('quiz-02',upload)).status,200);
  const revision={...upload,previous:firstRevision,content:upload.content.replace('第一稿','第二稿')};
  const second=await post('quiz-02',revision);
  assert.equal(second.status,200);
  const {revision:secondRevision}=await second.json();
  assert.notEqual((await status()).version,version);
  assert.equal((await teacherPage(closeUrl)).status,409);
  assert.equal((await post('quiz-02',{...upload,previous:firstRevision})).status,409);
  assert.equal((await post('quiz-02',{...revision,content:'{}'})).status,400);
  assert.equal(await (await file()).text(),revision.content);
  const withdraw='quiz-02/withdraw';
  const targetQuiz={csrf:me.csrf,previous:secondRevision};
  assert.equal((await post(withdraw,targetQuiz,'')).status,401);
  assert.equal((await post(withdraw,{...targetQuiz,csrf:'wrong'})).status,403);
  assert.equal((await post(withdraw,targetQuiz,cookie(finish),'https://other.example')).status,403);
  write=false;
  assert.equal((await post(withdraw,targetQuiz)).status,403);
  write=true;
  assert.equal((await post(withdraw,{csrf:me.csrf})).status,400);
  assert.equal((await post(withdraw,{...targetQuiz,previous:firstRevision})).status,409);
  assert.equal(await (await file()).text(),revision.content);
  assert.match(await (await preview()).text(),/id="withdraw"\s*>撤回试题/);
  assert.equal((await post(withdraw,targetQuiz)).status,200);
  assert.equal((await post(withdraw,targetQuiz)).status,200);
  assert.deepEqual(await status(),{available:false});
  assert.equal((await file()).status,404);
  assert.equal((await request(quiz+'/file?review=1')).status,404);
  assert.equal((await request(quiz+'/review')).status,404);
  assert.equal((await request(quiz+'/preview?download=1')).status,303);
  const after=await (await preview()).text();
  assert.match(after,/试题已撤回/);
  assert.match(after,/第二稿/);
  assert.match(after,/id="withdraw" hidden/);
  const teacherCopy=await request(quiz+'/preview?download=1',{headers:{Cookie:cookie(finish)}});
  assert.equal(await teacherCopy.text(),revision.content);
  assert.equal((await post('quiz-02',upload)).status,409);
  const previous=after.match(/data-revision="([^"]+)"/)[1];
  assert.equal((await post('quiz-02',{...revision,previous})).status,200);
  assert.equal((await post(withdraw,targetQuiz)).status,409);
  assert.equal(await (await file()).text(),revision.content);
  assert.equal((await status()).available,true);
  assert.equal(posted,1);
  // The new private staging area never shares the legacy public object.
  const drafts = new Map();
  drafts.put = drafts.set;
  const isolated = new QuizPublication({storage:{kv:drafts,transactionSync:fn=>fn()}},{});
  const priorBinding=env.QUIZ_PUBLICATION;
  env.QUIZ_PUBLICATION={idFromName:name=>name,get:name=>{
    assert.equal(name,'26fall/quiz-03');
    return {fetch:(url,opts)=>isolated.fetch(new Request(url,opts))};
  }};
  const url='/exams/26fall/quiz-03';
  const manageDraft=()=>request(url+'/preview',{headers:{Cookie:cookie(finish)}});
  const draft={...upload,inbox:'https://send2me.cn/fake/test',previous:''};
  assert.equal((await request(url+'/preview')).status,401);
  assert.equal((await request(url+'/preview?download=1')).status,401);
  assert.equal((await request(url+'/file')).status,404);
  assert.equal((await request(url+'/status')).status,404);
  assert.equal((await post('exam/quiz-03/draft',draft,'')).status,401);
  assert.equal((await post('exam/quiz-03/draft',{...draft,csrf:'invalid'})).status,403);
  assert.equal((await post('exam/quiz-03/draft',{...draft,inbox:'https://example.com'})).status,400);
  assert.equal((await post('exam/quiz-03/hide',draft,'')).status,401);
  assert.equal((await post('exam/quiz-03/hide',{...draft,csrf:'invalid'})).status,403);
  const staged=await post('exam/quiz-03/draft',draft);
  assert.equal(staged.status,200);
  const draftRev=(await staged.json()).revision;
  assert.match(await (await manageDraft()).text(),/&lt;b&gt;第一稿/);
  assert.equal((await post('exam/quiz-03/draft',draft)).status,409);
  const changed=await post('exam/quiz-03/draft',{...draft,previous:draftRev,content:draft.content.replace('第一稿','第二稿')});
  assert.equal(changed.status,200);
  const rev=(await changed.json()).revision;
  assert.equal((await post('exam/quiz-03/release',{...draft,previous:draftRev})).status,409);
  assert.equal((await post('exam/quiz-03/release',{...draft,previous:rev})).status,503);
  assert.match(await (await manageDraft()).text(),/已暂存/);
  assert.equal(posted,1);
  env.QUIZ_PUBLICATION=priorBinding;
  const signout=await post('logout');
  assert.match(signout.headers.getSetCookie()[0],/Max-Age=0/);
});

test('private homework drafts, publication, correction and withdrawal',async t=>{
  const kv=new Map();kv.put=(k,v)=>kv.set(k,structuredClone(v));
  const library=new QuizPublication({storage:{kv,transactionSync:fn=>fn()}},{});
  const call=async(action,id='hw-10',data={})=>library.fetch(new Request('https://quiz.internal/homework',{method:'POST',body:JSON.stringify({action,id,data})}));
  const draft={title:'求和',description:'模拟',inbox:'https://send2me.cn/a/b',content:JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[{cell_type:'markdown',metadata:{},source:['课堂演练']}]}),filename:'example.ipynb',previous:''};
  for(const id of ['quiz-03','hw-0','hw-00','hw-10/../quiz-03'])assert.equal((await call('draft',id,draft)).status,400);
  assert.equal((await call('draft','hw-10',{...draft,inbox:'https://example.org'})).status,400);
  const first=await (await call('draft','hw-10',draft)).json();
  assert.equal(first.visible,false);
  assert.equal((await call('draft','hw-11',draft)).status,200);
  assert.equal((await call('draft','hw-10',draft)).status,409);
  assert.equal((await (await call('list')).json()).length,2);
  assert.equal((await (await call('read')).json()).content,draft.content);
  assert.equal((await call('release','hw-10',{previous:first.revision})).status,503);
  assert.equal((await call('hide','hw-10',{previous:first.revision})).status,409);
  const tree=new Map();let counter=0;
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    const path=new URL(url).pathname.split('/git/')[1];
    const body=opts.body?JSON.parse(opts.body):{};
    if(!path && url.endsWith('/installation'))return Response.json({id:1,account:{login:'QiuzhenCourse'},repository_selection:'selected'});
    if(!path && url.endsWith('/access_tokens'))return Response.json({token:'fixture'});
    if(path==='ref/heads/main')return Response.json({object:{sha:'head'}});
    if(path==='trees/head')return Response.json({tree:[...tree.keys()].map(key=>({path:key,sha:'entry'})),sha:'base'});
    if(path==='blobs/entry')return Response.json({content:Buffer.from(tree.get('public/26fall/homework/hw-10.json')).toString('base64')});
    if(path==='trees'){for(const f of body.tree)tree.set(f.path,f.content);return Response.json({sha:'tree'})}
    if(path==='commits')return Response.json({sha:'revision'+ ++counter});
    if(path==='refs/heads/main')return Response.json({});
    throw Error('unexpected path');
  });
  const {privateKey}=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  library.examApp=JSON.stringify({id:1,key:Buffer.from(await crypto.subtle.exportKey('pkcs8',privateKey)).toString('base64')});
  const change=async(action,params={})=>{
    const r=await call(action,'hw-10',{previous:kv.get('hw-10').revision,...params});
    assert.equal(r.status,200);return r.json();
  };
  const item=await change('release');
  assert.equal(item.visible,true);
  assert.equal(tree.get('public/26fall/homework/hw-10-'+item.hash+'.ipynb'),draft.content);
  assert.equal((await change('draft',{title:'修订',description:'',inbox:draft.inbox,reuse:true})).hash,item.hash);
  const changed=await change('release');assert.equal(changed.title,'修订');
  assert.equal((await change('hide')).visible,false);
  assert.equal((await change('release')).visible,true);
  assert.equal(counter,4);
  const ninth=await (await call('draft','hw-09',draft)).json();
  assert.equal(ninth.number,'09');
  const migrated=await call('release','hw-09',{previous:ninth.revision});
  assert.equal(migrated.status,200);
  assert.equal(tree.get('public/26fall/homework/hw-09-'+ninth.hash+'.ipynb'),draft.content);
});

test('retired homework UI and submission routes do not reach the publication service',async()=>{
  for(const route of ['/homework/26fall','/homework-ui.js']){
    const res=await request(route);
    assert.equal(res.status,410);
    assert.match(await res.text(),/已停用/);
  }
  for(const action of ['list','read','draft','release','hide']){
    const res=await request('/api/homework/'+action,{method:'POST'});
    assert.equal(res.status,410);
    assert.match((await res.json()).message,/已停用/);
  }
});

// Exercise the teacher's private state against a local Git tree with immutable snapshots.
test('exam: optional inbox, revision, withdrawal, reopening and interrupted requests',async t=>{
  const kv=new Map();
  kv.put=(k,v)=>kv.set(k,structuredClone(v));
  const store=new QuizPublication({storage:{kv,transactionSync:fn=>fn()}},{});
  const {privateKey}=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
  store.examApp=JSON.stringify({id:1,key:Buffer.from(await crypto.subtle.exportKey('pkcs8',privateKey)).toString('base64')});
  const folder='public/26fall/',paper=folder+'quiz-03.ipynb',meta=folder+'quiz-03.json';
  const archived=folder+'quiz-02.ipynb';
  let head='c0',writes=0,loseResponse=false,proposed;
  const history=new Map([[head,{[archived]:'unchanged'}]]);
  const live=()=>history.get(head);
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const path=new URL(url).pathname.split('/git/')[1];
    if(!path&&url.endsWith('/installation'))return Response.json({id:1,account:{login:'QiuzhenCourse'},repository_selection:'selected'});
    if(!path&&url.endsWith('/access_tokens'))return Response.json({token:'fixture'});
    const body=opts.body?JSON.parse(opts.body):{};
    if(path==='ref/heads/main')return Response.json({object:{sha:head}});
    if(path.startsWith('trees/')){
      const id=path.split('/')[1],files=history.get(id);
      return Response.json({sha:'tree-'+id,tree:Object.entries(files).map(([path,sha])=>({path,sha}))});
    }
    if(path==='trees'){
      assert.equal(body.base_tree,'tree-'+head);
      proposed={...live()};
      for(const f of body.tree){
        assert([paper,meta,folder+'demo-test.ipynb'].includes(f.path));
        if(f.sha===null){assert(f.path in proposed);delete proposed[f.path]}
        else proposed[f.path]=f.content;
      }
      return Response.json({sha:JSON.stringify(proposed)===JSON.stringify(live())?'tree-'+head:'new-tree'});
    }
    if(path==='commits'){
      assert.deepEqual(body.parents,[head]);
      const sha='c'+(writes+1);history.set(sha,proposed);
      return Response.json({sha});
    }
    if(path==='refs/heads/main'){
      assert.equal(body.force,false);writes++;head=body.sha;
      if(loseResponse){loseResponse=false;throw Error('response lost after commit')}
      return Response.json({});
    }
    throw Error('unexpected path');
  });
  const read=async()=> (await store.fetch(new Request('https://quiz.internal/draft'))).json();
  const act=async(action,fields={},status=200,id='quiz-03')=>{
    const data={previous:kv.get('draft')?.revision||'',...fields};
    const result=await store.fetch(new Request('https://quiz.internal/draft',{method:'POST',body:JSON.stringify({id,action,data})}));
    const r=await result.json();assert.equal(result.status,status,action+': '+r.message);return r;
  };
  const file={filename:'paper.ipynb',content:JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{},cells:[{cell_type:'markdown',metadata:{},source:'version 1'}]})};
  const inbox='https://send2me.cn/example/first';
  await act('draft',{reuse:true},400);
  const v1=await act('draft',file);
  await act('release',{},400);
  await act('hide',{},409);
  await act('draft',{reuse:true,inbox:'https://example.org'},400);
  assert.equal(writes,0);assert.equal((await read()).content,file.content);
  const linked=await act('draft',{reuse:true,inbox});
  assert.equal(v1.hash,linked.hash);
  await act('release',{previous:v1.revision},409);
  await act('release');
  assert.equal(live()[paper],file.content);assert.equal(JSON.parse(live()[meta]).uploadUrl,inbox);
  await act('hide',{previous:linked.revision},409);
  await act('draft',{previous:linked.revision,reuse:true},409);
  const v2=file.content.replace('version 1','version 2');
  await act('draft',{...file,content:v2,inbox});
  assert.equal(live()[paper],file.content);assert.equal((await read()).visible,true);
  loseResponse=true;
  await act('release',{},502);
  assert.equal(live()[paper],v2);
  await act('hide',{},409);await act('draft',file,409);
  await act('release');assert.equal(writes,2);
  await act('draft',{reuse:true,inbox:inbox+'-corrected'});
  assert.equal(JSON.parse(live()[meta]).uploadUrl,inbox);
  await act('release');
  assert.equal(live()[paper],v2);assert.equal(JSON.parse(live()[meta]).uploadUrl,inbox+'-corrected');
  await act('draft',{...file,inbox:''});
  await act('release',{},400);assert.equal(live()[paper],v2);
  loseResponse=true;await act('hide',{},502);
  await act('hide');assert.equal(writes,4);
  assert.deepEqual(live(),{[archived]:'unchanged'});
  assert.equal((await read()).visible,false);assert.equal((await read()).content,file.content);
  await act('release',{},400);
  await act('draft',{reuse:true,inbox});
  await act('release');await act('hide');await act('release');
  assert.equal(writes,7);assert.equal(live()[paper],file.content);
  const rec=kv.get('draft');delete rec.visible; // Legacy sent records only carried their commit.
  assert.equal((await read()).visible,true);
  history.set('external',{...live(),[paper]:'external revision'});head='external';
  await act('hide',{},409);
  assert.equal(live()[paper],'external revision');assert.equal(writes,7);
  kv.clear();
  await act('draft',file,200,'demo-test');
  await act('release',{},200,'demo-test');
  assert.equal(live()[folder+'demo-test.ipynb'],file.content);
  assert(!(folder+'demo-test.json' in live()));
  await act('hide',{},200,'demo-test');
  assert.equal(live()[archived],'unchanged');
});
