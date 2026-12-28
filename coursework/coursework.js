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
let activeVersion = "";
let checking = false;
let nextCheck;

async function readQuizStatus(url) {
  const response = await fetch(url, {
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

function enableQuiz(data, mirror) {
  const versionKey = data.version + (mirror ? "-mirror" : "");
  if (activeVersion === versionKey) return;
  const actions = quiz.querySelector(".lesson-actions");
  if (uploads) {
    actions.replaceChildren(button("打开坚果云收件箱", data.uploadUrl, true));
  } else {
    const file = mirror ? "materials/quiz-02.ipynb?v=" + data.version : quizService + "/file";
    const download = button("下载试题", file, true);
    download.download = "quiz-02.ipynb";
    const query = new URLSearchParams({exam: "quiz-02", v: data.version});
    if (mirror) query.set("mirror", "1");
    actions.replaceChildren(download,
      button("用 JupyterLite 打开", "../lite/lab/index.html?" + query),
      button("前往上传页", "upload.html#quiz-02"));
  }
  activeVersion = versionKey;
  quiz.querySelector('[role="status"]').textContent = mirror ? "当前使用课程站备份。" : "";
}

async function checkQuiz() {
  if (checking || document.hidden) return;
  clearTimeout(nextCheck);
  checking = true;
  const state = quiz.querySelector('[role="status"]');
  try {
    const data = await readQuizStatus(quizService + "/status");
    if (data) enableQuiz(data, false);
    else if (!activeVersion) state.textContent = "试题尚未发布。";
  } catch {
    // The site can mirror only versions already published by the teacher.
    if (!activeVersion || activeVersion.endsWith("-mirror")) {
      const backup = await readQuizStatus("quiz-02.json").catch(() => null);
      if (backup) enableQuiz(backup, true);
      else state.textContent = "暂时无法确认是否已发布，正在重试。";
    }
  } finally {
    checking = false;
    nextCheck = setTimeout(checkQuiz, activeVersion ? 30000 : 6000);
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
