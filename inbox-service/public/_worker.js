// Public read-only deadline lookup. No bindings, tokens, student files or account cookies.
const origin = "https://qiuzhencourse.github.io";
const root = origin + "/middle101-26fall/coursework/";
const short = /^https:\/\/send2me\.cn\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\/?$/;
const submit = /^https:\/\/workspace\.jianguoyun\.com\/inbox\/collect\/([a-fA-F0-9]{32})\/submit\/?$/;
const response = (body, status = 200) => Response.json(body, {status, headers:{
  "Cache-Control":"no-store", "Access-Control-Allow-Origin":origin,
  "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer"
}});

async function read(url, signal) {
  const r = await fetch(url, {redirect:"manual",cache:"no-store",signal});
  if (!r.ok) throw Error("unavailable");
  return r.json();
}

// Resolve an ID only against already published GitHub Pages records.
async function publishedUrl(id, signal) {
  if (/^quiz-\d{2}$/.test(id)) {
    const record = await read(origin + "/middle101-exams/26fall/" + id + ".json", signal);
    return record.uploadUrl;
  }
  if (/^hw-(?:demo|(?!00|09)\d{2})$/.test(id)) {
    const items=await read(origin+"/middle101-exams/26fall/homework/index.json?check="+crypto.randomUUID(),signal);
    const item=items.find(entry=>entry.id===id&&entry.visible);
    if(item)return item.uploadUrl;
  }
  const catalog = await read(root + "catalog.json",signal);
  if (id === "shared-upload") return catalog.uploadUrl;
  return [...catalog.homework,...catalog.exams].find(entry=>entry.id===id)?.uploadUrl;
}

async function lookup(url, signal) {
  let target = url;
  if (short.test(url)) {
    const redirect = await fetch(url, {redirect:"manual",cache:"no-store",signal});
    target = redirect.headers.get("location");
    if (redirect.body) await redirect.body.cancel();
    if (![301,302,303,307,308].includes(redirect.status)) throw Error("short link");
  }
  const match = submit.exec(target);
  if (!match) throw Error("not a collection");
  const meta = await read("https://workspace.jianguoyun.com/inbox/v2/homeworks/" + match[1] + "/meta_info",signal);
  const raw = meta.data?.duedate;
  if (meta.status !== "ok" || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(raw)) throw Error("no date");
  const deadline = raw.replace(" ","T") + "Z";
  if (new Date(deadline).toISOString() !== deadline.replace("Z",".000Z")) throw Error("invalid date");
  return deadline;
}

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method !== "GET") return response({},405);
    if (request.headers.get("origin") !== origin) return response({},403);
    const match = /^\/26fall\/([a-z0-9-]{1,64})$/.exec(path);
    if (!match) return response({},404);
    const signal = AbortSignal.timeout(6500);
    let stage = "published";
    try {
      const url = await publishedUrl(match[1], signal);
      if (!url) return response({},404);
      stage = "collection";
      const deadline = await lookup(url,signal);
      return response({url, deadline, checkedAt: Date.now()});
    } catch {
      return response({unavailable:stage},503);
    }
  }
};
