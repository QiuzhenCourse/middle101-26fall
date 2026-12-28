import api from './site/_worker.js';
import assert from 'node:assert/strict';
const base='https://qiuzhencourse-middle101.pages.dev/exams/quiz-02/';
let active=false, hits=0;
const env={QUIZ:{async fetch(url, init){
  hits++;
  assert.equal(init.method,'GET');
  assert.equal(init.headers,undefined);
  assert(!url.includes('?'));
  if(url.endsWith('/status'))return Response.json({available:active});
  if(!active)return new Response(null,{status:404});
  return new Response('test-file',{headers:{'Set-Cookie':'ignored'}});
}}};
const get=(path,method='GET')=>api.fetch(new Request(base+path,{method,headers:{cookie:'test'}}),env);
for (const path of ['preview','upload','withdraw','../../api/me','../../login','review','quiz.js'])assert.equal((await get(path)).status,404);
assert.equal((await get('file','POST')).status,404);
assert.equal(hits,0);
for (active of [false,true,false]){
 const status=await get('status');
 assert.equal((await status.json()).available,active);
 assert.match(status.headers.get('cache-control'),/no-store/);
 const res=await get('file?review=1');
 assert.equal(res.status,active?200:404);
 assert(!res.headers.has('set-cookie'));
 if(active)assert.equal(await res.text(),'test-file');
}
console.log('Read-only paths, no forwarded credentials, status and withdrawal checks passed.');
