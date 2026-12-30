"use strict";

const originalDownloadLabel = "下载原题（不含作答）";
const teacherOrigin = "https://middle101-teacher.qiuzhencourse.workers.dev";
const homework = document.getElementById("homework");
const exams = document.getElementById("exams");
const uploads = document.getElementById("uploads");

function resetWithMessage(list, message, isError = false) {
  const paragraph = document.createElement("p");
  paragraph.className = "coursework-status";
  paragraph.textContent = message;
  if (isError) paragraph.setAttribute("role", "alert");
  list.replaceChildren(paragraph);
}

function button(label, href, primary = false) {
  const link = document.createElement("a");
  link.className = "button button-" + (primary ? "primary" : "secondary");
  link.textContent = label;
  link.href = href;
  return link;
}

function disabledButton(label) {
  const control = document.createElement("button");
  control.type = "button";
  control.className = "button button-primary button-disabled";
  control.textContent = label;
  control.disabled = true;
  control.setAttribute("aria-disabled", "true");
  control.title = "该收件箱已关闭，无法提交";
  return control;
}

function renderInbox(actions, url, closed = false) {
  const id = actions.closest("article").id;
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  actions.after(note);
  let deadline;
  let checkId = 0;
  let offset = 0;
  let state = closed ? "manual" : "checking";
  let timer;
  let wasDisabled;
  // Stale dates must never block navigation, including in the click guard.
  const remaining = () => state === "live" ? deadline - (Date.now() + offset) : Infinity;

  function update() {
    clearTimeout(timer);
    const known = state === "live";
    const left = remaining();
    const expired = known && left <= 0;
    const disabled = closed || expired;
    if (wasDisabled !== disabled) {
      wasDisabled = disabled;
      actions.replaceChildren(disabled ? disabledButton("打开坚果云收件箱")
        : button("打开坚果云收件箱", url, true));
    }
    const due = known ? new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", month: "numeric", day: "numeric",
      year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      ...(deadline % 60000 ? {second: "2-digit"} : {})
    }).format(deadline) + "（北京时间）" : "";
    let message = expired ? "已截止 · " + due : known ? "提交截止时间为 " + due : "";
    if (closed) message = "收件箱已关闭";
    else if (state === "checking") message = "正在核对截止时间，可直接打开收件箱。";
    else if (state === "offline") message = "暂时无法核对截止时间。请直接打开收件箱，以坚果云显示为准。";
    note.textContent = message;
    if (!disabled && known) timer = setTimeout(update, Math.min(left, 2147483647));
  }

  async function checkDeadline() {
    const current = ++checkId;
    state = "checking";
    update();
    try {
      const response = await fetch("https://qiuzhencourse-inbox.pages.dev/26fall/" + encodeURIComponent(id), {
        credentials: "omit", cache: "no-store", redirect: "error",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(10500)
      });
      if (!response.ok) throw Error();
      const record = await response.json();
      if (current !== checkId) return;
      const fresh = Date.parse(record.deadline);
      // A replacement exam may have a different inbox. Never apply another inbox's date.
      if (record.url !== url || !Number.isFinite(fresh) || !Number.isSafeInteger(record.checkedAt)) throw Error();
      deadline = fresh;
      offset = record.checkedAt - Date.now();
      state = "live";
    } catch {
      if (current !== checkId) return;
      state = "offline";
    }
    update();
  }

  if (closed) return update();
  // Recheck on navigation, not on a timer or on every change of tab.
  window.addEventListener("pageshow", event => {
    if (event.persisted) checkDeadline();
    else update();
  });
  document.addEventListener("visibilitychange", update);
  actions.addEventListener("click", event => {
    if (remaining() <= 0) {
      event.preventDefault();
      update();
    }
  }, true);
  checkDeadline();
}

uploads?.querySelectorAll("[data-inbox]").forEach(actions => renderInbox(actions, actions.dataset.inbox));

function releaseCard(entry) {
  const article = document.createElement("article");
  article.className = "coursework-item";

  const title = document.createElement("h3");
  title.textContent = entry.title;
  article.append(title);

  if (entry.description) {
    const detail = document.createElement("p");
    detail.textContent = entry.description;
    article.append(detail);
  }
  return article;
}

function actionsFor(article) {
  const actions = document.createElement("div");
  actions.className = "lesson-actions";
  article.append(actions);
  return actions;
}

function showReleases(list, entries, emptyMessage, sharedUpload) {
  if (entries.length === 0) {
    resetWithMessage(list, emptyMessage);
    return;
  }

  const cards = entries.map((entry) => {
    const card = releaseCard(entry);
    card.id = entry.id;
    const actions = actionsFor(card);
    if (entry.notebook) {
      const download = button(originalDownloadLabel, "materials/" + encodeURIComponent(entry.notebook), true);
      download.download = entry.notebook;
      actions.append(download);
      actions.append(button("用 JupyterLite 打开",
        "../lite/lab/index.html?path=" + encodeURIComponent("coursework/" + entry.notebook)));
    } else if (entry.downloadUrl) {
      actions.append(button("打开题目", entry.downloadUrl, true));
    }
    if (entry.uploadUrl || sharedUpload) {
      const target = entry.uploadUrl ? entry.id : "shared-upload";
      actions.append(button("前往上传页", "upload.html#" + encodeURIComponent(target)));
    }
    if (!actions.hasChildNodes()) actions.remove();
    return card;
  });
  if (list === exams) list.append(...cards);
  else list.replaceChildren(...cards);
}

function showUploads(list, catalog) {
  function inboxCard(entry) {
    const card = releaseCard(entry);
    card.id = entry.id;
    renderInbox(actionsFor(card), entry.uploadUrl, entry.expired);
    return card;
  }

  // Only homework may move into the collapsible homework archive.
  original.replaceChildren(...catalog.homework.filter(entry => entry.uploadUrl).map(inboxCard));
  list.querySelector("#exam-inboxes").append(...catalog.exams.filter(entry => entry.uploadUrl).map(inboxCard));
  if (catalog.uploadUrl) {
    list.append(inboxCard({ id: "shared-upload", title: "统一收件箱", uploadUrl: catalog.uploadUrl }));
  }
}

async function renderCoursework() {
  try {
    const response = await fetch("catalog.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("Catalog request failed");
    const catalog = await response.json();
    if (homework) {
      if (catalog.homework.length) showReleases(homework, catalog.homework, "", catalog.uploadUrl);
      else homework.replaceChildren();
    }
    if (exams && catalog.exams.length) showReleases(exams, catalog.exams, "", catalog.uploadUrl);
    if (uploads) showUploads(uploads, catalog);
  } catch {
    if (homework) resetWithMessage(homework, "暂时无法读取作业目录。请刷新页面重试。", true);
    if (uploads) {
      const message = document.createElement("p");
      message.textContent = "暂时无法读取其他收件箱，请刷新页面重试。";
      uploads.append(message);
    }
  }
}

const params = new URLSearchParams(location.search);
const practice = params.get("practice")==="1";
const hwFolder = "/middle101-exams/26fall/homework/";
const newWork = document.getElementById("new-homework");
const oldWork = document.getElementById("old-homework");
const original = homework || document.getElementById("original-inboxes");

function revealAssignment(){
  const id=location.hash.slice(1);
  const target=document.getElementById(id);
  if (!id.startsWith("hw-") && !(uploads && uploads.contains(target) && target.matches("article"))) return;
  if(target){
    if(oldWork.contains(target))oldWork.open=true;
    target.scrollIntoView({block:"nearest"});
  }
}
window.addEventListener("hashchange",revealAssignment);
// The announced lesson stays visible while its private draft is being prepared.
const lesson12 = document.getElementById("hw-12");
function fillLesson12(card) {
  const status = lesson12.querySelector('[role="status"]');
  const actions = lesson12.querySelector(".lesson-actions");
  status.textContent = card.querySelector("p")?.textContent ||
    (uploads ? "请提交完成的 .ipynb 文件。" : "作业已开放。");
  const active = card.querySelector(".lesson-actions");
  actions.replaceWith(active);
  // renderInbox installs a live deadline immediately after its action group.
  if (uploads) {
    const deadline = card.querySelector('[role="status"]');
    if (deadline) active.after(deadline);
  }
}
function publishedCard(item){
  const isDemo=item.id==="hw-demo";
  const title=(isDemo?"模拟作业":"第 "+item.id.slice(3)+" 讲课后作业")+" · "+item.title;
  const card=releaseCard({title,description:item.description});
  card.id=item.id;
  const actions=actionsFor(card);
  if(uploads){
    renderInbox(actions,item.uploadUrl);
  }else{
    const download=button(originalDownloadLabel,hwFolder+item.id+"-"+item.hash+".ipynb",true);
    download.download="homework-"+item.id.slice(3)+".ipynb";
    const query=new URLSearchParams({exam:item.id,v:item.hash});
    actions.append(download,button("用 JupyterLite 打开","../lite/lab/index.html?"+query),
      button("前往上传页","upload.html"+(isDemo?"?practice=1":"")+"#"+item.id));
  }
  return card;
}
async function renderPublished(){
  if(!newWork)return;
  try{
    const r=await fetch(hwFolder+"index.json?check="+crypto.randomUUID(),{
      cache:"no-store",credentials:"omit",redirect:"error",signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error();
    const items=(await r.json()).filter(item=>item.visible && (practice||item.id!=="hw-demo"));
    if(practice)items.sort((a,b)=>Number(b.id==="hw-demo")-Number(a.id==="hw-demo"));
    const cards=items.map(item=>{
      if(!/^hw-(?:demo|(?!00)\d{2})$/.test(item.id)||!/^[a-f0-9]{64}$/.test(item.hash)
        ||!/^https:\/\/send2me\.cn\/[\w-]+\/[\w-]+\/?$/.test(item.uploadUrl))throw Error();
      return publishedCard(item);
    });
    const current = cards.findIndex(card=>card.id==="hw-12");
    if (lesson12 && current >= 0) fillLesson12(cards.splice(current,1)[0]);
    if(cards.length || lesson12){
      if (!lesson12 || practice) {
        const first=cards.shift();
        if (first) newWork.replaceChildren(first);
      }
      oldWork.querySelector(".coursework-list").replaceChildren(...cards);
      oldWork.append(original);
    }
    revealAssignment();
  }catch{
    if (lesson12) lesson12.querySelector('[role="status"]').textContent="暂时无法核对开放状态，请刷新页面重试。";
    else resetWithMessage(newWork,"暂时无法读取新作业，请刷新页面重试。",true);
  }
}
// While one of the static catalogs is cached, a migrated assignment may
// appear in both. Prefer the publisher's version, including its inbox.
Promise.all([renderCoursework(),renderPublished()]).then(()=>{
  const ids=new Set([...document.querySelectorAll("#hw-12, #new-homework article, #old-homework > .coursework-list:first-of-type article")].map(card=>card.id));
  for(const card of original.querySelectorAll("article"))if(ids.has(card.id))card.remove();
  oldWork.hidden=!oldWork.querySelector("article");
  if(!lesson12 && !newWork.childElementCount && !original.childElementCount)
    resetWithMessage(newWork, uploads ? "暂无课后作业收件箱。" : "暂无已发布的课后作业。");
  revealAssignment();
});
const demo = /^demo-[a-z0-9-]{1,32}$/.test(params.get("exam") || "") ? params.get("exam") : "";
// Keep deep links to an archived paper and its submission page working.
const historyPanel = document.getElementById("previous-exams");
function revealLinkedExam() {
  const target = location.hash.slice(1) || params.get("exam");
  const paper = target && document.getElementById(target);
  if (paper && historyPanel?.contains(paper)) {
    historyPanel.open = true;
    paper.scrollIntoView({block:"nearest"});
  }
}
revealLinkedExam();
window.addEventListener("hashchange", revealLinkedExam);

async function showStaticExam(card) {
  const id = demo || card.id;
  if (demo) {
    card.id = demo;
    card.querySelector("h3").textContent = "模拟测试 · 仅用于验证发卷流程";
  }
  const status = card.querySelector('[role="status"]');
  const actions = card.querySelector(".lesson-actions");
  const stem = "/middle101-exams/26fall/" + id;
  const paper = stem + ".ipynb";
  const read = url => fetch(url + "?check=" + crypto.randomUUID(), {
    cache:"no-store", credentials:"omit", redirect:"error", signal:AbortSignal.timeout(15000)
  });
  card.addEventListener("click", event => {
    const op = event.target.closest("[data-exam-op]")?.dataset.examOp;
    if (!op) return;
    const target = new URL("/exams/26fall/" + id + "/" + op, teacherOrigin);
    window.open(target.href, "_blank", "popup=yes,width=680,height=790,noopener");
  });
  try {
    const response = await read(paper);
    if (response.status === 404) {
      status.textContent = "试题尚未开放，请在教师通知后刷新页面。";
      return;
    }
    if (!response.ok) throw Error();
    const bytes = await response.arrayBuffer();
    const nb = JSON.parse(new TextDecoder().decode(bytes));
    if (nb.nbformat !== 4 || !Array.isArray(nb.cells) || !nb.cells.length) throw Error();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      n => n.toString(16).padStart(2, "0")).join("");
    if (uploads) {
      if (demo) {
        status.textContent = "模拟测试不收取答卷。请勿提交个人资料。";
        actions.replaceChildren();
        return;
      }
      const record = await read(stem + ".json");
      if (!record.ok) throw Error();
      const info = await record.json();
      if (info.hash !== hash || !/^https:\/\/send2me\.cn\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/.test(info.uploadUrl)) throw Error();
      renderInbox(actions, info.uploadUrl);
      status.textContent = "请提交填写好姓名的 .ipynb 答卷。";
    } else {
      const download = button(originalDownloadLabel,URL.createObjectURL(new Blob([bytes],{type:"application/x-ipynb+json"})),true);
      download.download = id + ".ipynb";
      const query = new URLSearchParams({exam:id,v:hash});
      actions.replaceChildren(download, button("用 JupyterLite 打开","../lite/lab/index.html?"+query),
        button("前往上传页","upload.html"+(demo?"?exam="+demo:"")+"#"+id));
      status.textContent = demo ? "模拟试题已开放，不收取答卷。" : "试题已开放。在线作答后，请从 JupyterLite 左侧文件栏下载自己的答卷。";
    }
  } catch {
    status.textContent = "暂时无法读取考试文件，请检查网络并刷新页面。";
  }
}
const currentExam = document.getElementById("quiz-03");
if (currentExam) showStaticExam(currentExam);
