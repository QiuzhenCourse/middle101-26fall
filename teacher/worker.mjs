import assignmentPage from './assignment.html';
import assignmentScript from './assignment.js.txt';
import examTemplate from './exam.html';
import examScript from './exam.js.txt';
import panel from './panel.html';
import client from './panel.js.txt';
import quizPage from './quiz.html';
import quizClient from './quiz.js.txt';

const REPO = 'QiuzhenCourse/middle101-26fall';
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
  const installation=apps.installations.find(i=>i.account.login==='QiuzhenCourse' &&
    i.permissions.contents==='write' && i.permissions.metadata==='read' &&
    Object.keys(i.permissions).every(key=>['metadata','contents'].includes(key)) && i.repository_selection==='selected' && !i.suspended_at);
  requireThat(installation,403,'请重新登录并授权 QiuzhenCourse Middle101 Teacher，确认账号有主站仓库写入权限。浏览器草稿会保留。');
  const access=await git(token,'/user/installations/'+installation.id+'/repositories');
  const repo=access.repositories.find(r=>r.id===1513775316 && r.full_name===REPO);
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
  requireThat(!tree.truncated,409,'无法核对完整目录，本次未提交。请稍后重试。');
  requireThat(!file || (file.type==='blob' && file.mode==='100644'),409,'此路径不是普通文件，本次未覆盖。');
  if (sha===null) {
    requireThat(!file,409,'QiuzhenCourse 已有同名文件。请先下载草稿并核对原稿，本次未覆盖。');
  } else {
    requireThat(file,409,'QiuzhenCourse 中找不到原稿。请先下载草稿并确认文件名，本次未提交。');
    requireThat(file.sha===sha,409,'QiuzhenCourse 上的原稿已更新。请先下载自己的草稿，再对照最新版合并修改。本次未覆盖。');
  }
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
    this.examApp = env.EXAM_APP;
    this.inbox = env.QUIZ_02_INBOX;
  }

  revision() {
    const {kv} = this.storage;
    // Previously published notebooks have only a content hash.
    return kv.get('revision') ?? kv.get('version') ?? null;
  }

  async draft(request){
    const {kv}=this.storage;
    const readContent=record=>{
      const d=new TextDecoder();
      let text='';
      for(let i=0;i<record.chunks;i++)text+=d.decode(kv.get('part'+i),{stream:true});
      return text+d.decode();
    };
    const current=()=> {
      const r=kv.get('draft');
      if(!r)return;
      // Previously published records used only phase=sent and the Git commit.
      r.visible ??= r.phase==='sent';
      if(r?.phase==='sending' && Date.now()-r.start>210000) r.phase='uncertain';
      return r;
    };
    if(request.method==='GET'){
      const rec=current();
      return json(rec?{...rec,content:readContent(rec)}:{});
    }
    const {id,data,action}=await request.json();
    requireThat(examAction.test('/api/exam/'+id+'/'+action),400,'无效考试编号。');
    const demo=id.startsWith('demo-');
    const rec=current();
    requireThat((rec?.revision||'')===data.previous,409,'试卷已更新，请刷新窗口核对新版本。');
    requireThat(rec?.phase!=='sending',409,'正在处理，请稍后刷新。');
    if(action==='draft'){
      requireThat(rec?.phase!=='uncertain',409,'请先核对并重试上次操作。');
      const reuse=data.reuse===true && rec;
      const filename=reuse?rec.filename:data.filename;
      const content=reuse?readContent(rec):data.content;
      const inbox=data.inbox??'';
      requireThat(typeof filename==='string' && filename.length<=255 && /\.ipynb$/i.test(filename),400,'请选择试卷文件。');
      requireThat(inbox===''||(!demo && typeof inbox==='string' && inboxPattern.test(inbox)),400,'请填写有效的坚果云收件箱链接。');
      const hash=await validateQuiz({filename,content});
      const bytes=enc.encode(content),size=512*1024;
      const next={filename,inbox,phase:'draft',saved:Date.now(),revision:crypto.randomUUID(),hash,
        chunks:Math.ceil(bytes.length/size),visible:!!rec?.visible,commit:rec?.commit||''};
      this.storage.transactionSync(()=>{
        const old=current();
        requireThat((old?.revision||'')===data.previous && old?.phase===rec?.phase,409,'试卷状态已改变，请刷新窗口。');
        if(!reuse){
          for(let i=0;i<next.chunks;i++)kv.put('part'+i,bytes.slice(i*size,(i+1)*size));
          for(let i=next.chunks;i<(old?.chunks||0);i++)kv.delete('part'+i);
        }
        kv.put('draft',next);
      });
      return json({revision:next.revision,hash});
    }
    requireThat(rec,400,'请先暂存试卷。');
    const hide=action==='hide';
    if(!hide&&!demo)requireThat(inboxPattern.test(rec.inbox),400,'开放前请先补充本次考试的坚果云收件箱并暂存。');
    const retry=rec.phase==='uncertain';
    if(retry)requireThat((rec.pending||'release')===action,409,'请重试上次操作。');
    else requireThat(hide?rec.visible:!rec.visible||rec.phase==='draft',409,'状态已改变，请刷新窗口。');
    const attempt=crypto.randomUUID();
    const sending={...rec,phase:'sending',start:Date.now(),attempt,pending:action};
    kv.put('draft',sending);
    let submitting=false;
    try {
      const token=await examToken(this.examApp);
      const content=hide?null:readContent(rec);
      requireThat(current()?.attempt===attempt,409,'请重新核对试卷状态。');
      submitting=true;
      const commit=await sendPaper(token,id,rec,content);
      requireThat(current()?.attempt===attempt,409,'请重新核对试卷状态。');
      // Withdrawing never overwrites a private revision, even one without an inbox.
      const next={...rec,phase:hide?'hidden':'sent',visible:!hide,revision:crypto.randomUUID(),commit};
      delete next.pending;delete next.attempt;delete next.start;
      kv.put('draft',next);
      return json({commit,revision:next.revision,visible:next.visible});
    }catch(err){
      if(current()?.attempt===attempt)kv.put('draft',submitting?{...sending,phase:'uncertain'}:rec);
      throw err;
    }
  }

  async fetch(request) {
    if(new URL(request.url).pathname==='/homework'){
      try{return await homeworkService(this.storage,this.examApp,request)}
      catch(e){return json({message:e instanceof Failure?e.message:'作业操作未完成，请重新打开窗口核对。'},e instanceof Failure?e.status:502)}
    }
    if(new URL(request.url).pathname==='/draft') {
      try{return await this.draft(request)}
      catch(e){return json({message:e instanceof Failure?e.message:'未能完成考试操作，请刷新窗口核对。'},e instanceof Failure?e.status:502)}
    }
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

// Separate object per paper. Only authenticated teacher routes below can reach these methods.
const examRepo = 'QiuzhenCourse/middle101-exams';
const examPath = /^\/exams\/26fall\/(quiz-03|demo-[a-z0-9-]{1,32})\/(upload|preview)$/;
const examAction = /^\/api\/exam\/(quiz-03|demo-[a-z0-9-]{1,32})\/(draft|release|hide)$/;
const inboxPattern = /^https:\/\/send2me\.cn\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/;
function draftObject(env,id){
  const ns=env.QUIZ_PUBLICATION;
  return ns.get(ns.idFromName('26fall/'+id));
}
function title(id){return id==='quiz-03'?'第三次测试':'模拟测试 · '+id}
async function examPage(req,env,key,id,operation,download){
  const session=await read(req,key,'m101');
  const user=await identity(session.token);
  requireThat(user.id===session.id,403,'教师账号已切换。');
  const response=await draftObject(env,id).fetch('https://quiz.internal/draft');
  requireThat(response.ok,503,'未能读取暂存稿。');
  const draft=await response.json();
  const {filename='',revision='',hash='',inbox='',content='',phase='empty'}=draft;
  if(download){
    requireThat(content,404,'尚未暂存。');
    const r=quizFile(content);
    r.headers.set('Content-Disposition','attachment; filename="'+id+'.ipynb"');
    return r;
  }
  const demo=id.startsWith('demo-'),retry=phase==='uncertain',sending=phase==='sending';
  const visible=!!draft.visible;
  const canRelease=!!content && (demo||!!inbox) && !sending && phase!=='sent' && (!retry||draft.pending!=='hide');
  const canHide=visible && !sending && (!retry||draft.pending==='hide');
  const edit=(!content||operation==='upload')&&!retry&&!sending;
  const preview=content?JSON.parse(content).cells.map(c=>[].concat(c.source).join('')).join('\n\n'):'';
  const hidden=flag=>flag?'hidden':'';
  const values={
    id,login:user.login,csrf:session.csrf,name:title(id),phase,hash,revision,filename,preview,inbox,
    pending:hidden(env.EXAM_APP),disabled:env.EXAM_APP?'':'disabled',
    query:demo?'?exam='+id:'#'+id,demo:hidden(demo),required:content?'':'required',
    editor:hidden(!edit),review:hidden(edit||!content),noFile:hidden(!content),
    mayEdit:hidden(retry||sending),releaseHidden:hidden(!canRelease),hideHidden:hidden(!canHide),
    verifyHidden:hidden(!['sent','hidden'].includes(phase)),noLink:hidden(!inbox),noStudent:hidden(!visible),
    state:({empty:'尚未上传试卷。',draft:visible?'新稿已暂存，学生仍看到上次开放的版本。':'已暂存，学生不可见。',
      sending:'正在提交，请稍后刷新本窗口。',sent:'试卷已提交开放，请核对学生入口。',
      hidden:'已提交撤回，教师仍可修改并重新开放。',uncertain:'上次操作结果未确认，请重试同一操作。'})[phase],
    save:content?'重新暂存':'上传并暂存',
    tip:visible?'暂存不会改变学生看到的版本。':'暂存内容仅教师可见。',
    info:content?'版本 '+hash.slice(0,12)+' · '+new Date(draft.saved).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+' 北京时间\n'+
      (demo?'模拟考试不收取答卷。':inbox||'请点击「修改试题」，补充收件箱并重新暂存后再开放。'):''
  };
  const result=reply(examTemplate.replace(/\{\{(\w+)\}\}/g,(_,k)=>String(values[k]).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')),'text/html');
  result.headers.set('Content-Security-Policy',headers['Content-Security-Policy'].replace("connect-src 'self'","connect-src 'self' https://qiuzhencourse.github.io"));
  return result;
}
async function examToken(secret){
  requireThat(secret,503,'考试仓库尚未授权。');
  const {id,key}=JSON.parse(secret);
  const part=o=>url64(enc.encode(JSON.stringify(o)));
  const message=part({alg:'RS256',typ:'JWT'})+'.'+part({iat:now()-60,exp:now()+480,iss:id});
  const signer=await crypto.subtle.importKey('pkcs8',decode(key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const jwt=message+'.'+url64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',signer,enc.encode(message))));
  const headers={'User-Agent':'Middle101-Exams',Authorization:'Bearer '+jwt,Accept:'application/vnd.github+json','Content-Type':'application/json'};
  const installation=await githubRequest(API+'/repos/'+examRepo+'/installation',{headers},'验证考试仓库');
  requireThat(installation.ok,403,'请检查考试仓库的专用应用安装状态。');
  const app=await installation.json();
  requireThat(app.account?.login==='QiuzhenCourse' && app.repository_selection==='selected',403,'请仅授权考试仓库。');
  const token=await githubRequest(API+'/app/installations/'+app.id+'/access_tokens',{headers,method:'POST',
    body:JSON.stringify({repository_ids:[1515206887],permissions:{contents:'write'}})},'申请考试发布授权');
  requireThat(token.ok,403,'考试仓库未授予内容写入权限。');
  return (await token.json()).token;
}
// One authenticated homework library per term. Keep private revisions separate
// from the public manifest. Only a release/withdrawal can write to GitHub.
const homeworkId = /^hw-(?:demo|(?!00)\d{2})$/;
function homeworkSummary(r) {
  const {id,number,title,description,inbox,filename,hash,revision,phase,visible,releaseId}=r;
  return {id,number,title,description,inbox,filename,hash,revision,phase,visible,releaseId,pending:r.pending?.action};
}
async function homeworkService(storage,secret,req){
  const {kv}=storage;
  const {action,id,data={}}=await req.json();
  const read=key=>{
    const r=kv.get(key);
    if(r?.phase==='sending' && Date.now()-r.started>210000)r.phase='uncertain';
    return r;
  };
  if(action==='list')return json((kv.get('ids')||[]).map(key=>homeworkSummary(read(key))));
  requireThat(homeworkId.test(id),400,'请选择 01 至 99 讲。');
  const current=read(id);
  const contentOf=r=>{
    const d=new TextDecoder();
    let text='';
    for(let i=0;i<r.chunks;i++)text+=d.decode(kv.get(id+':'+i),{stream:true});
    return text+d.decode();
  };
  if(action==='read')return json(current?{...homeworkSummary(current),content:contentOf(current)}:{});
  requireThat((current?.revision||'')===data.previous,409,'作业已更新，请重新打开并核对。');
  requireThat(current?.phase!=='sending',409,'正在发布，请稍后检查。');
  if(action==='draft'){
    requireThat(current?.phase!=='uncertain',409,'请先重试未确认的操作。');
    const {title,description,inbox}=data;
    requireThat(typeof title==='string' && title.trim() && title.length<=80 && typeof description==='string' && description.length<=500,400,'请填写作业标题并检查文字长度。');
    requireThat(typeof inbox==='string' && (inboxPattern.test(inbox) ||
      (id==='hw-12' && inbox==='')),400,'请填写面向学生的坚果云收集链接。');
    const reuse=data.reuse===true && current;
    const content=reuse?contentOf(current):data.content;
    const filename=reuse?current.filename:data.filename;
    requireThat(typeof filename==='string' && filename.length<=255 && /\.ipynb$/i.test(filename),400,'请选择作业文件。');
    const hash=await validateQuiz({filename,content});
    const bytes=enc.encode(content),size=512*1024;
    const r={id,number:id.slice(3),title:title.trim(),description:description.trim(),filename,hash,
      inbox,chunks:Math.ceil(bytes.length/size),revision:crypto.randomUUID(),phase:'draft',
      visible:!!current?.visible,releaseId:current?.releaseId||''};
    storage.transactionSync(()=>{
      requireThat((read(id)?.revision||'')===data.previous && read(id)?.phase===current?.phase,409,'作业已变动，请刷新后再试。');
      for(let i=0;i<r.chunks;i++)kv.put(id+':'+i,bytes.slice(i*size,(i+1)*size));
      for(let i=r.chunks;i<(current?.chunks||0);i++)kv.delete(id+':'+i);
      kv.put(id,r);kv.put('ids',[id,...(kv.get('ids')||[]).filter(key=>key!==id)]);
    });
    return json(homeworkSummary(r));
  }
  requireThat(current && ['release','hide'].includes(action),400,'请先暂存作业。');
  if(action==='release')requireThat(inboxPattern.test(current.inbox),400,'开放前请先填写本讲的坚果云收件箱并暂存。');
  const r=current;
  if(r.phase==='uncertain')requireThat(r.pending.action===action,409,'请重试上次操作。');
  else {
    requireThat(action==='hide'?r.visible:r.phase==='draft'||!r.visible,409,'状态已改变，请刷新。');
    r.pending={action,time:Date.now(),key:crypto.randomUUID(),before:r.phase};
  }
  r.phase='sending';r.started=Date.now();r.attempt=crypto.randomUUID();
  kv.put(id,r);
  let sending=false;
  try {
    const token=await examToken(secret);
    const visible=action==='release';
    const published=visible?{id,title:r.title,description:r.description,hash:r.hash,uploadUrl:r.inbox}:r.published;
    const next={...published,visible,publishedAt:r.pending.time,releaseId:r.pending.key};
    sending=true;
    const commit=await sendPaper(token,id,r,visible?contentOf(r):null,next);
    requireThat(read(id).attempt===r.attempt,409,'请重新检查作业状态。');
    r.phase=visible?'public':(r.pending.before==='draft'?'draft':'hidden');
    r.visible=visible;r.published=next;r.releaseId=next.releaseId;
    r.revision=crypto.randomUUID();
    delete r.pending;
    kv.put(id,r);
    return json({commit,...next});
  }catch(e){
    if(read(id).attempt===r.attempt){
      r.phase=sending?'uncertain':r.pending.before;
      kv.put(id,r);
    }
    throw e;
  }
}

async function sendPaper(token,id,record,content,homework=null){
  const base=API+'/repos/'+examRepo+'/git/';
  async function call(path,method='GET',data){
    const r=await githubRequest(base+path,{method,headers:{'User-Agent':'Middle101-Exams',Authorization:'Bearer '+token,
      Accept:'application/vnd.github+json','Content-Type':'application/json'},body:data?JSON.stringify(data):undefined},'提交试卷');
    requireThat(r.ok,502,'GitHub 未能完成发布，请核对仓库或重试。');
    return r.json();
  }
  const head=(await call('ref/heads/main')).object.sha;
  const snapshot=await call('trees/'+head+'?recursive=1');
  requireThat(!snapshot.truncated,409,'请核对考试目录。');
  const stem='public/26fall/'+(homework?'homework/':'')+id;
  const files=[];
  if(homework){
    requireThat(homeworkId.test(id) && homework.id===id,400,'作业编号错误。');
    const entry=snapshot.tree.find(f=>f.path===stem+'.json');
    if(entry){
      const prior=JSON.parse(new TextDecoder().decode(decode((await call('blobs/'+entry.sha)).content)));
      if(prior.releaseId===homework.releaseId)return head;
      requireThat(prior.releaseId===record.releaseId,409,'已发布的作业发生变化，请核对版本。');
    }else requireThat(!record.releaseId,409,'原作业记录缺失，请检查仓库。');
    if(homework.visible)files.push({path:stem+'-'+record.hash+'.ipynb',content});
    files.push({path:stem+'.json',content:JSON.stringify(homework)});
  }else{
    // Only replace files belonging to the last publication, never an unrelated paper.
    // A single tree change switches or removes both student entry points together.
    const paths=[stem+'.ipynb'];
    if(!id.startsWith('demo-'))paths.push(stem+'.json');
    const versions=tree=>paths.map(path=>tree.tree.find(f=>f.path===path)?.sha);
    const live=versions(snapshot);
    if(content===null && !live.some(Boolean))return head;
    if(content===null){
      for(const path of paths)files.push({path,sha:null});
    }else{
      files.push({path:paths[0],content});
      if(paths[1])files.push({path:paths[1],content:JSON.stringify({hash:record.hash,uploadUrl:record.inbox})});
    }
    if(record.visible){
      requireThat(record.commit,409,'缺少已发布试卷的版本，请核对仓库。');
      const previous=await call('trees/'+record.commit+'?recursive=1');
      const expected=versions(previous);
      if(previous.truncated||!expected.every((sha,i)=>sha&&sha===live[i])){
        // A lost response may mean that the exact requested release is already live.
        if(content!==null && record.phase==='uncertain'){
          const check=await call('trees','POST',{base_tree:snapshot.sha,tree:files.map(f=>({...f,type:'blob',mode:'100644'}))});
          if(check.sha===snapshot.sha)return head;
        }
        throw new Failure(409,'公开试卷或链接已在其他地方变更，请先核对仓库。');
      }
    }else if(live.some(Boolean)){
      requireThat(record.phase==='uncertain',409,'已有其他公开试卷，请核对仓库。');
    }
  }
  const entries=files.map(file=>({...file,type:'blob',mode:'100644'}));
  const tree=await call('trees','POST',{base_tree:snapshot.sha,tree:entries});
  if(snapshot.sha===tree.sha)return head;
  if(!homework&&!record.visible)requireThat(!snapshot.tree.some(f=>files.some(x=>x.path===f.path)),409,'公开目录中已有其他版本，已停止覆盖。');
  const commit=await call('commits','POST',{tree:tree.sha,parents:[head],message:(content===null?'Withdraw':'Publish')+' 26fall '+id+' · '+record.hash.slice(0,12)});
  await call('refs/heads/main','PATCH',{sha:commit.sha,force:false});
  return commit.sha;
}

async function validateQuiz(data) {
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
  return version;
}

async function uploadQuiz(data,env){
  const {content,previous}=data;
  const version=await validateQuiz(data);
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
  // Old bookmarks and already-open forms must not change static assignments.
  if(path==='/homework/26fall' || path==='/homework-ui.js' || path.startsWith('/api/homework/')){
    throw new Failure(410,'在线发布作业功能已停用。请返回课程网站查看已发布的作业。');
  }
  const ready=Boolean(env.SESSION_KEY && env.COURSE_CLIENT_ID && env.COURSE_CLIENT_SECRET);
  if(req.method==='GET' && [QUIZ+'/status',QUIZ+'/file'].includes(path))return publicQuiz(path,env);
  if(req.method==='GET' && path==='/health')return json({ready});
  if(req.method==='GET' && path===QUIZ+'/quiz.js')return reply(quizClient,'application/javascript');
  if(req.method==='GET' && path==='/panel.js')return reply(client,'application/javascript');
  if(req.method==='GET' && ['/publish','/logout'].includes(path))return reply(panel,'text/html');
  requireThat(ready,503,'教师授权服务尚未配置完成。学生本地保存不受影响。');
  const key=await crypto.subtle.importKey('raw',decode(env.SESSION_KEY),'AES-GCM',false,['encrypt','decrypt']);
  if(req.method==='GET' && path==='/exam-ui.js')return reply(examScript,'application/javascript');
  // A single, named assignment. Retired general-purpose routes stay disabled.
  if(req.method==='GET' && path==='/assignment-12.js')return reply(assignmentScript,'application/javascript');
  if(req.method==='GET' && ['/assignments/26fall/hw-12/upload','/assignments/26fall/hw-12/preview'].includes(path)){
    const session=await read(req,key,'m101');
    const user=await identity(session.token);
    requireThat(user.id===session.id,403,'教师账号已切换。');
    const page=reply(assignmentPage.replace('{{csrf}}',session.csrf).replace('{{login}}',user.login),'text/html');
    page.headers.set('Content-Security-Policy',headers['Content-Security-Policy'].replace("connect-src 'self'","connect-src 'self' https://qiuzhencourse.github.io"));
    return page;
  }
  const manage=path.match(examPath);
  if(req.method==='GET' && manage)return examPage(req,env,key,manage[1],manage[2],query.get('download')==='1');
  if(req.method==='GET' && [QUIZ+'/preview',QUIZ+'/upload',QUIZ+'/withdraw'].includes(path)) {
    return manageQuiz(req,env,key,origin,query,path.split('/').pop());
  }
  if(path==='/login' && req.method==='GET') {
    const nonce=query.get('nonce');
    requireThat(/^[0-9a-f-]{36}$/.test(nonce||''),400,'请从课程网站点击教师登录。');
    const state=random(), verifier=random();
    const auth=new URL('https://github.com/login/oauth/authorize');
    auth.search=new URLSearchParams({client_id:env.COURSE_CLIENT_ID,redirect_uri:origin+'/callback',state,
      code_challenge:url64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(verifier)))),
      code_challenge_method:'S256'});
    const login = {state,verifier,nonce,
      preview:query.get('preview')==='quiz-02',exp:now()+600};
    return redirect(auth.href,cookie('m101-login',await seal(key,'m101-login',login),600));
  }
  if(path==='/callback' && req.method==='GET') {
    const login=await read(req,key,'m101-login');
    requireThat(login.state===query.get('state') && query.get('code'),400,'登录取消或验证已过期，请从课程页重新登录。');
    const result=await githubRequest('https://github.com/login/oauth/access_token',{
      method:'POST',headers:{Accept:'application/json','Content-Type':'application/json','User-Agent':'Middle101-Teacher'},
      body:JSON.stringify({client_id:env.COURSE_CLIENT_ID,client_secret:env.COURSE_CLIENT_SECRET,code:query.get('code'),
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
    const site = COURSE_ORIGIN+'/middle101-26fall/';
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
    const assignment=path.match(/^\/api\/assignments\/26fall\/hw-12\/(read|draft|release|hide)$/);
    if(assignment){
      requireThat(data.id==='hw-12',400,'请核对作业编号。');
      return draftObject(env,'hw-12').fetch('https://quiz.internal/homework',{
        method:'POST',body:JSON.stringify({id:'hw-12',action:assignment[1],data:{...data,title:'模块与包'}})
      });
    }
    const exam=path.match(examAction);
    if(exam)return draftObject(env,exam[1]).fetch('https://quiz.internal/draft',{
      method:'POST',body:JSON.stringify({id:exam[1],action:exam[2],data})
    });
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
