import panel from './panel.html';
import client from './panel.js.txt';
import quizPage from './quiz.html';
import quizClient from './quiz.js.txt';

const LEGACY_COURSE = 'https://qiuzhenpython.github.io/middle101-26fall/';
const REPO = 'QiuzhenPython/middle101-26fall';
const API = 'https://api.github.com';
const LIFE = 8 * 60 * 60;
const MAX = 5 * 1024 * 1024;
const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const headers = {
  'Cache-Control':'private, no-store',
  'X-Frame-Options':'DENY',
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};

class Failure extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function requireThat(ok, status, message) {
  if (!ok) throw new Failure(status, message);
}
function reply(body, type='text/plain', status=200) {
  return new Response(body, {status, headers:{...headers,'Content-Type':type+'; charset=utf-8'}});
}
function json(data, status=200) {return reply(JSON.stringify(data),'application/json',status)}
function base64(bytes) {
  let s='';
  for(let i=0;i<bytes.length;i+=16384) s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
function decode(s) {return Uint8Array.from(atob(s), c=>c.charCodeAt(0))}
const url64 = bytes=>base64(bytes).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const random = ()=>url64(crypto.getRandomValues(new Uint8Array(32)));
const cookie = (name, value, seconds)=>'__Host-'+name+'='+value+'; Max-Age='+seconds+'; Path=/; HttpOnly; Secure; SameSite=Lax';
// Never return an access token to notebook code. Use separate authenticated
// contexts for the short login round trip and the signed-in teacher session.
async function seal(key, label, value) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(label)},key,enc.encode(JSON.stringify(value)));
  return base64(iv)+'.'+base64(new Uint8Array(bytes));
}
async function read(req,key,label) {
  const prefix='__Host-'+label+'=';
  try {
    const raw=(req.headers.get('Cookie')||'').split(/;\s*/).find(v=>v.startsWith(prefix)).slice(prefix.length);
    const [a,b]=raw.split('.');
    const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(a),additionalData:enc.encode(label)},key,decode(b));
    const obj=JSON.parse(new TextDecoder().decode(bytes));
    if(obj.exp>now()) return obj;
  } catch {}
  throw new Failure(401,'登录已过期，请关闭窗口并重新登录。');
}
function redirect(url, ...cookies) {
  const h=new Headers({...headers,Location:url});
  for(const c of cookies) h.append('Set-Cookie',c);
  return new Response(null,{status:303,headers:h});
}
// The course uses workerd's 2026-07-01 compatibility date. Reject every
// redirect here, without forwarding a credential to a second destination.
async function githubRequest(url,init,stage) {
  let response;
  try {
    response=await fetch(url,{...init,redirect:'manual',signal:AbortSignal.timeout(20000)});
  } catch {
    throw new Failure(502,stage+'时无法连接 GitHub，请稍后重试。');
  }
  requireThat(response.status<300 || response.status>=400,502,stage+'时 GitHub 返回了重定向，已停止请求。');
  return response;
}
async function git(token,path,body) {
  const response=await githubRequest(API+path,{
    method:body?'PUT':'GET',
    headers:{Authorization:'Bearer '+token,'User-Agent':'Middle101-Teacher','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined
  },body?'提交讲义':path.startsWith('/user')?'检查账号权限':'读取仓库版本');
  if(response.status===401) throw new Failure(401,'GitHub 授权已失效，请重新登录。');
  if(response.status===403) throw new Failure(403,'GitHub 拒绝了操作，请检查仓库权限、分支规则或 API 限额。');
  if(response.status===409 || response.status===422) throw new Failure(409,'提交冲突或文件不符合仓库规则。请核对 main 最新版本。');
  requireThat(response.ok,502,'GitHub 暂时无法完成操作，请稍后检查仓库状态。');
  return response.json();
}
async function identity(token) {
  const [user,apps]=await Promise.all([git(token,'/user'),git(token,'/user/installations')]);
  const installation=apps.installations.find(i=>i.account.login==='QiuzhenPython' &&
    i.permissions.contents==='write' && i.permissions.metadata==='read' &&
    Object.keys(i.permissions).every(key=>['metadata','contents'].includes(key)) && i.repository_selection==='selected' && !i.suspended_at);
  requireThat(installation,403,'此账号未获得课程应用的写入授权，请继续使用学生模式。');
  const access=await git(token,'/user/installations/'+installation.id+'/repositories');
  const repo=access.repositories.find(r=>r.id===1493541720 && r.full_name===REPO);
  requireThat(access.total_count===1 && repo && !repo.archived && repo.permissions?.push===true,
    403,'请确认应用仅安装于本课程，且此账号拥有写入权限。学生可直接使用本地保存。');
  return {id:user.id,login:user.login};
}
function validatePath(path,sha) {
  requireThat(typeof path==='string' && (path==='assets/lecture.css' ||
    /^source\/(?:coursework\/)?[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,120}\.(?:ipynb|py|md|txt|csv)$/u.test(path)) &&
    !path.includes('..') && (sha===null || (typeof sha==='string' && /^[a-f0-9]{40}$/.test(sha))),
    400,'仅允许提交课程源文件，请检查文件名。');
}
async function version(token,path,sha) {
  validatePath(path,sha);
  const tree=await git(token,'/repos/'+REPO+'/git/trees/main?recursive=1');
  const file=tree.tree.find(f=>f.path===path);
  requireThat(!tree.truncated && (!file || (file.type==='blob' && file.mode==='100644')) &&
    (file?.sha??null)===sha,409,'main 上的版本已改变或已有同名文件。本次未覆盖，请先备份并对照最新版本。');
}
function validateBody(path,text) {
  requireThat(typeof text==='string' && enc.encode(text).length<=MAX,413,'文件不能超过 5 MiB。');
  if(!path.endsWith('.ipynb'))return;
  let nb;
  try {nb=JSON.parse(text)} catch {}
  requireThat(nb?.nbformat===4 && Array.isArray(nb.cells) && nb.cells.length &&
    nb.metadata && nb.cells.every(c=>c && ['code','markdown','raw'].includes(c.cell_type) &&
      (typeof c.source==='string'||Array.isArray(c.source))),400,'Notebook 格式错误，已停止发布。');
  if(/^source\/lecture-\d+\.ipynb$/.test(path)) {
    for(const cell of nb.cells) {
      if(cell.cell_type!=='markdown')continue;
      const source=[].concat(cell.source).join('');
      requireThat(!source.includes('/lite/files/assets/'),400,'尚有未还原的网页配图。');
      for(const m of source.matchAll(/\]\(attachment:([^)\n]+)\)/g)) {
        requireThat(Object.hasOwn(cell.attachments||{},m[1]),400,'存在缺失的图片附件，无法发布。');
      }
      for(const obj of Object.values(cell.attachments||{})) {
        requireThat(['image/png','image/jpeg','image/gif'].some(k=>typeof obj[k]==='string'),400,'课程配图仅支持 PNG、JPEG 或 GIF。');
      }
    }
  }
}


const QUIZ = '/exams/quiz-02';
const QUIZ_HASH = '4a3b16582a70a5161fb2990dfeb5e715a5b3ebc77cd5b63f5adcb06a6407e6d6';
const COURSE_ORIGIN = 'https://qiuzhencourse.github.io';

async function privateDraft(env) {
  const parts = [env.QUIZ_02_1, env.QUIZ_02_2, env.QUIZ_02_3, env.QUIZ_02_4];
  requireThat(parts.every(part => typeof part === 'string' && part.length),503,'试卷暂时不可用。');
  const text = parts.join('');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(text)));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2,'0')).join('');
  requireThat(hex === QUIZ_HASH,503,'试卷校验失败。');
  return text;
}

function quizFile(text) {
  const response = reply(text,'application/x-ipynb+json');
  response.headers.set('Content-Disposition','attachment; filename="quiz-02.ipynb"');
  return response;
}

// A version identifies the notebook bytes. A private revision also changes
// when a teacher withdraws and republishes the same file.
export class QuizPublication {
  constructor(ctx,env) {
    this.storage = ctx.storage;
    this.inbox = env.QUIZ_02_INBOX;
  }

  revision() {
    const {kv} = this.storage;
    // Previously published notebooks have only a content hash.
    return kv.get('revision') ?? kv.get('version') ?? null;
  }

  async fetch(request) {
    const {kv} = this.storage;
    if (request.method === 'PUT') {
      if (!this.inbox?.startsWith('https://send2me.cn/')) {
        return json({message:'收件箱配置不可用，请联系课程管理员。'},503);
      }
      const {previous, version, content} = await request.json();
      const revision = this.storage.transactionSync(() => {
        if (kv.get('version') === version) return this.revision();
        if (this.revision() !== previous) return null;
        const next = crypto.randomUUID();
        kv.put('file', content);
        kv.put('version', version);
        kv.put('revision', next);
        return next;
      });
      return revision ? json({version,revision}) : json({message:'试题状态已改变，请刷新页面核对后再上传。'},409);
    }
    if (request.method === 'DELETE') {
      const {previous} = await request.json();
      const closed = this.storage.transactionSync(() => {
        if (!kv.get('version')) return true;
        if (this.revision() !== previous) return false;
        // Keep the teacher's copy private and invalidate every prior management page.
        kv.delete('version');
        kv.put('revision', crypto.randomUUID());
        return true;
      });
      return closed ? json({available:false}) : json({message:'当前试题已更新，请刷新页面核对后再撤回。'},409);
    }
    const path = new URL(request.url).pathname;
    const version = kv.get('version');
    if (path === '/status') {
      return json(version ? {available:true, version, uploadUrl:this.inbox} : {available:false});
    }
    const review = path === '/review';
    if (!version && !(review && this.revision())) return reply('试题尚未发布。','text/plain',404);
    const file = quizFile(kv.get('file'));
    if (version) file.headers.set('X-Quiz-Version',version);
    if (review) file.headers.set('X-Quiz-Revision',this.revision());
    return file;
  }
}

function publication(env) {
  const binding = env.QUIZ_PUBLICATION;
  return binding.get(binding.idFromName('quiz-02'));
}

async function publicQuiz(path, env) {
  const response = await publication(env).fetch('https://quiz.internal'+path.slice(QUIZ.length));
  const result = new Response(response.body, response);
  result.headers.set('Access-Control-Allow-Origin', COURSE_ORIGIN);
  return result;
}

async function uploadQuiz(data, env) {
  const {filename, content, previous} = data;
  requireThat(typeof filename === 'string' && /\.ipynb$/i.test(filename),400,'请选择 .ipynb 试卷文件。');
  validateBody('quiz-02.ipynb',content);
  const nb = JSON.parse(content);
  const spec = nb.metadata.kernelspec;
  const language = spec?.language || nb.metadata.language_info?.name || spec?.name || 'python';
  requireThat(/^python(?:[0-9.]+)?$/i.test(language),400,'请选择使用 Python 的试卷。');
  requireThat(Number.isInteger(nb.nbformat_minor) && nb.nbformat_minor >= 0 &&
    !Array.isArray(nb.metadata) && typeof nb.metadata === 'object' &&
    nb.cells.every(c => c.metadata && typeof c.metadata === 'object' && !Array.isArray(c.metadata) &&
      [].concat(c.source).every(line => typeof line === 'string') &&
      (c.cell_type !== 'code' || (Array.isArray(c.outputs) &&
        (c.execution_count === null || Number.isInteger(c.execution_count))))),400,'试卷格式不完整，请用 Jupyter 重新保存后上传。');
  const digest = await crypto.subtle.digest('SHA-256',enc.encode(content));
  const version = Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  return publication(env).fetch('https://quiz.internal/file',{
    method:'PUT', body:JSON.stringify({previous,version,content})
  });
}

async function manageQuiz(req,env,key,origin,query,operation) {
  let session, user;
  try {
    session = await read(req,key,'m101');
    user = await identity(session.token);
    requireThat(user.id === session.id,403,'教师账号已切换。');
  } catch (error) {
    if (error.status !== 401) throw error;
    if (operation !== 'preview') {
      return reply('教师登录已过期，请回到课程首页点击教师姓名重新登录。','text/plain',401);
    }
    return redirect(origin+'/login?preview=quiz-02&nonce='+crypto.randomUUID());
  }
  const response = await publication(env).fetch('https://quiz.internal/review');
  requireThat(response.ok || response.status === 404,503,'暂时无法读取试题，请稍后重试。');
  const published = response.headers.has('X-Quiz-Version');
  const withdrawn = response.ok && !published;
  const withdrawing = operation === 'withdraw';
  if (withdrawing) {
    requireThat(published && response.headers.get('X-Quiz-Version') === query.get('version'),
      409,'当前试题已改变，请回到课程页刷新并核对试题。');
  }
  let content;
  if (response.ok) {
    content = await response.text();
  } else if (env.QUIZ_02_1) {
    // The previously staged draft is accessible only to an authenticated teacher.
    content = await privateDraft(env);
  }
  if (query.get('download') === '1') {
    requireThat(content,404,'尚未上传试题。');
    return quizFile(content);
  }
  const preview = content ? JSON.parse(content).cells.map(cell=>[].concat(cell.source).join('')).join('\n\n') : '';
  let state = '试题尚未发布，学生端的三个按钮均已停用。';
  let previewLabel = '查看原暂存稿（仅教师可见）';
  if (published) {
    state = '试题已发布，学生可以下载和作答。';
    previewLabel = '查看已发布的试题';
  } else if (withdrawn) {
    state = '试题已撤回，学生端的三个按钮均已停用。可重新上传试题。';
    previewLabel = '查看已撤回的试题（仅教师可见）';
  }
  const values = {
    login:user.login, csrf:session.csrf, revision:response.headers.get('X-Quiz-Revision') || '',
    state, previewLabel, operation,
    heading:{preview:'试题管理',upload:'上传试题',withdraw:'撤回试题'}[operation],
    label:published ? '上传并替换试题' : '上传试题',
    withdrawLabel:withdrawing ? '确认撤回' : '撤回试题',
    withdrawVisibility:published && operation !== 'upload' ? '' : 'hidden',
    visibility:content ? '' : 'hidden',
    preview
  };
  const html = quizPage.replace(/\{\{(\w+)\}\}/g,(_,name)=>String(values[name])
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'));
  return reply(html,'text/html');
}

async function handle(req,env) {
  const {origin,pathname:path,searchParams:query}=new URL(req.url);
  const ready=Boolean(env.SESSION_KEY && env.CLIENT_ID && env.CLIENT_SECRET);
  if(req.method==='GET' && [QUIZ+'/status',QUIZ+'/file'].includes(path))return publicQuiz(path,env);
  if(req.method==='GET' && path==='/health')return json({ready});
  if(req.method==='GET' && path===QUIZ+'/quiz.js')return reply(quizClient,'application/javascript');
  if(req.method==='GET' && path==='/panel.js')return reply(client,'application/javascript');
  if(req.method==='GET' && ['/publish','/logout'].includes(path))return reply(panel,'text/html');
  requireThat(ready,503,'教师授权服务尚未配置完成。学生本地保存不受影响。');
  const key=await crypto.subtle.importKey('raw',decode(env.SESSION_KEY),'AES-GCM',false,['encrypt','decrypt']);
  if(req.method==='GET' && [QUIZ+'/preview',QUIZ+'/upload',QUIZ+'/withdraw'].includes(path)) {
    return manageQuiz(req,env,key,origin,query,path.split('/').pop());
  }
  if(path==='/login' && req.method==='GET') {
    const nonce=query.get('nonce');
    requireThat(/^[0-9a-f-]{36}$/.test(nonce||''),400,'请从课程网站点击教师登录。');
    const state=random(), verifier=random();
    const auth=new URL('https://github.com/login/oauth/authorize');
    auth.search=new URLSearchParams({client_id:env.CLIENT_ID,redirect_uri:origin+'/callback',state,
      code_challenge:url64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier)))),
      code_challenge_method:'S256'});
    // Bind the return site to this login. Only the two course hosts are eligible.
    const login = {state,verifier,nonce,course:query.get('site')==='course',
      preview:query.get('preview')==='quiz-02',exp:now()+600};
    return redirect(auth.href,cookie('m101-login',await seal(key,'m101-login',login),600));
  }
  if(path==='/callback' && req.method==='GET') {
    const login=await read(req,key,'m101-login');
    requireThat(login.state===query.get('state') && query.get('code'),400,'登录取消或验证已过期，请从课程页重新登录。');
    const result=await githubRequest('https://github.com/login/oauth/access_token',{
      method:'POST',headers:{Accept:'application/json','Content-Type':'application/json','User-Agent':'Middle101-Teacher'},
      body:JSON.stringify({client_id:env.CLIENT_ID,client_secret:env.CLIENT_SECRET,code:query.get('code'),
        redirect_uri:origin+'/callback',code_verifier:login.verifier})
    },'验证教师登录');
    const grant=await result.json().catch(()=>null);
    requireThat(result.ok && grant?.access_token,401,'GitHub 未能完成授权，请重新登录。');
    const token=grant.access_token;
    const user=await identity(token);
    const duration=Math.min(LIFE,grant.expires_in||LIFE);
    const exp=now()+duration;
    const session=await seal(key,'m101',{id:user.id,token,exp,csrf:random()});
    if(login.preview) return redirect(origin+QUIZ+'/preview',cookie('m101',session,duration),cookie('m101-login','',0));
    // Only a non-authorizing UI indicator reaches the static course origin.
    const fragment=new URLSearchParams({nonce:login.nonce,login:user.login,exp});
    const site = login.course ? COURSE_ORIGIN+'/middle101-26fall/' : LEGACY_COURSE;
    return redirect(site+'teacher-login.html#'+fragment,cookie('m101',session,duration),cookie('m101-login','',0));
  }
  if(req.method==='POST' && path.startsWith('/api/')) {
    requireThat(req.headers.get('Origin')===origin && req.headers.get('Content-Type')==='application/json'
      && req.headers.get('X-Middle101')==='1',403,'请求来源无效。');
    if(path==='/api/logout') {
      const r=json({ok:true});
      r.headers.append('Set-Cookie',cookie('m101','',0));
      r.headers.append('Set-Cookie',cookie('m101-login','',0));
      return r;
    }
    const session=await read(req,key,'m101');
    requireThat(Number(req.headers.get('Content-Length')||0)<MAX*3,413,'文件过大。');
    const data=await req.json();
    const user=await identity(session.token);
    requireThat(user.id===session.id,403,'GitHub 账号已切换，请重新登录。');
    if(path==='/api/me')return json({login:user.login,csrf:session.csrf,exp:session.exp});
    requireThat(data.csrf===session.csrf,403,'请重新打开发布窗口。');
    if(path==='/api/quiz-02')return uploadQuiz(data,env);
    if(path==='/api/quiz-02/withdraw') {
      requireThat(typeof data.previous === 'string' && data.previous,400,'请刷新页面并核对要撤回的试题。');
      return publication(env).fetch('https://quiz.internal/file',{
        method:'DELETE',body:JSON.stringify({previous:data.previous})
      });
    }
    await version(session.token,data.path,data.sha);
    if(path==='/api/check')return json({ok:true});
    if(path==='/api/commit') {
      requireThat(typeof data.message==='string' && data.message.trim() && data.message.length<=160,400,'请填写提交说明。');
      validateBody(data.path,data.content);
      const filename=data.path.split('/').map(encodeURIComponent).join('/');
      const result=await git(session.token,'/repos/'+REPO+'/contents/'+filename,{
        branch:'main',message:data.message.trim(),content:base64(enc.encode(data.content)),...(data.sha?{sha:data.sha}:{})
      });
      return json({sha:result.content.sha,commit:result.commit.sha});
    }
  }
  throw new Failure(404,'请通过课程网站进入教师模式。');
}
export default {
  async fetch(request,env) {
    try {return await handle(request,env)}
    catch(e) {
      const status=e instanceof Failure?e.status:502;
      const message=e instanceof Failure?e.message:'暂时无法连接 GitHub，请检查网络和仓库提交记录。';
      return new URL(request.url).pathname.startsWith('/api/')?json({message},status):reply(message,'text/plain',status);
    }
  }
};
