"use strict";

const quizService = "https://middle101-teacher.qiuzhenpython.workers.dev/exams/quiz-02";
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
  control.title = "该作业已过期，收件箱入口已关闭";
  return control;
}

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
    const actions = actionsFor(card);
    if (entry.notebook) {
      const download = button("下载题目", "materials/" + encodeURIComponent(entry.notebook), true);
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
  const entries = [...catalog.homework, ...catalog.exams].filter((entry) => entry.uploadUrl);
  if (catalog.uploadUrl) {
    entries.push({ id: "shared-upload", title: "统一收件箱", uploadUrl: catalog.uploadUrl });
  }
  list.prepend(...entries.map((entry) => {
    const card = releaseCard(entry);
    card.id = entry.id;
    actionsFor(card).append(entry.expired
      ? disabledButton("打开坚果云收件箱")
      : button("打开坚果云收件箱", entry.uploadUrl, true));
    return card;
  }));

  const current = entries.find((entry) => location.hash === "#" + entry.id);
  if (current) document.getElementById(current.id).scrollIntoView();
}

const quiz = document.getElementById("quiz-02");
const quizActions = quiz?.querySelector(".lesson-actions");
const closedButtons = quizActions ? Array.from(quizActions.children) : [];
let activeVersion = "";
let checking = false;
let nextCheck;

// The login module moves this group in and out of the template as the session changes.
const teacherControls = quiz?.querySelector(".quiz-teacher") ||
  quiz?.querySelector("template[data-teacher-only]")?.content.firstElementChild;
const withdraw = teacherControls?.querySelector('[data-operation="withdraw"]');

function setWithdrawEnabled(enabled) {
  if (!withdraw) return;
  withdraw.disabled = !enabled;
  withdraw.classList.toggle("button-disabled", !enabled);
}

teacherControls?.addEventListener("click", event => {
  const button = event.target.closest("button[data-operation]");
  if (!button || button.disabled || !teacherControls.isConnected) return;
  const operation = button.dataset.operation;
  const url = new URL(quizService + "/" + operation);
  if (operation === "withdraw") url.searchParams.set("version", activeVersion);
  const popup = window.open(url.href, "_blank", "popup=yes,width=600,height=540");
  if (!popup) window.alert("请允许本课程网站打开操作窗口，再点击一次。");
});

async function readQuizStatus() {
  const response = await fetch(quizService + "/status", {
    credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) throw new Error("暂时无法查询试题。");
  const data = await response.json();
  if (data.available === false) return null;
  if (data.available !== true || !/^[a-f0-9]{64}$/.test(data.version) ||
      new URL(data.uploadUrl).origin !== "https://send2me.cn") {
    throw new Error("试题发布信息不完整。");
  }
  return data;
}

function disableQuiz(message) {
  if (activeVersion) quizActions.replaceChildren(...closedButtons);
  activeVersion = "";
  setWithdrawEnabled(false);
  quiz.querySelector('[role="status"]').textContent = message;
}

function enableQuiz(data) {
  if (activeVersion === data.version) return;
  if (uploads) {
    quizActions.replaceChildren(button("打开坚果云收件箱", data.uploadUrl, true));
  } else {
    const download = button("下载试题", quizService + "/file", true);
    download.download = "quiz-02.ipynb";
    const query = new URLSearchParams({exam: "quiz-02", v: data.version});
    quizActions.replaceChildren(download,
      button("用 JupyterLite 打开", "../lite/lab/index.html?" + query),
      button("前往上传页", "upload.html#quiz-02"));
  }
  activeVersion = data.version;
  setWithdrawEnabled(true);
  quiz.querySelector('[role="status"]').textContent = "";
}

async function checkQuiz() {
  if (checking || document.hidden) return;
  clearTimeout(nextCheck);
  checking = true;
  try {
    const data = await readQuizStatus();
    if (data) enableQuiz(data);
    else disableQuiz("试题尚未发布。");
  } catch {
    disableQuiz("暂时无法确认发布状态，正在重试。");
  } finally {
    checking = false;
    nextCheck = setTimeout(checkQuiz, 5000);
  }
}

async function renderCoursework() {
  try {
    const response = await fetch("catalog.json", { cache: "no-cache" });
    if (!response.ok) throw new Error("Catalog request failed");
    const catalog = await response.json();
    if (homework) showReleases(homework, catalog.homework, "暂无已发布的课后作业。", catalog.uploadUrl);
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

renderCoursework();
if (quiz) {
  checkQuiz();
  window.addEventListener("pageshow", checkQuiz);
  window.addEventListener("focus", checkQuiz);
  document.addEventListener("visibilitychange", checkQuiz);
}
