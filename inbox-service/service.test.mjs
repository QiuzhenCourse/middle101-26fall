import test from "node:test";
import assert from "node:assert/strict";
import service from "./public/_worker.js";
const origin = "https://qiuzhencourse.github.io";
const request = (id, headers={origin}) => new Request("https://example.org/26fall/"+id, {headers});
const uploadUrl = "https://send2me.cn/course/demo";
const target = "https://workspace.jianguoyun.com/inbox/collect/" + "1".repeat(32) + "/submit";
test("resolve published records afresh without returning form contents",async t=>{
  const due = ["2026-12-28 11:30:00","2026-12-29 13:30:00"];
  const mock = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.redirect, "manual");
    assert.equal(opts.cache, "no-store");
    if (url.endsWith("/quiz-02.json")) return Response.json({uploadUrl});
    if (url === uploadUrl) return Response.redirect(target,301);
    assert.equal(url,"https://workspace.jianguoyun.com/inbox/v2/homeworks/"+"1".repeat(32)+"/meta_info");
    return Response.json({status:"ok", data:{duedate:due.shift(),subject:"ignored"}});
  });
  for(const time of ["2026-12-28T11:30:00Z","2026-12-29T13:30:00Z"]){
    const response=await service.fetch(request("quiz-02"));
    assert.equal(response.headers.get("Cache-Control"),"no-store");
    const {checkedAt,...result}=await response.json();
    assert(Number.isSafeInteger(checkedAt));
    assert.deepEqual(result,{url:uploadUrl,deadline:time});
  }
  assert.equal(mock.mock.callCount(),6);
});
test("only accept course origins and known collection redirects",async t=>{
  const mock=t.mock.method(globalThis,"fetch",async url=>url===uploadUrl
    ? Response.redirect("https://example.invalid/") : Response.json({homework:[{id:"legacy-entry",uploadUrl}],exams:[]}));
  assert.equal((await service.fetch(request("legacy-entry",{}))).status,403);
  assert.equal((await service.fetch(request("legacy-entry"))).status,503);
  assert.equal(mock.mock.callCount(),2);
});

test("read the migrated homework 09 inbox from the homework index",async t=>{
  const mock=t.mock.method(globalThis,"fetch",async url=>{
    if(url.startsWith(origin+"/middle101-exams/26fall/homework/index.json?"))
      return Response.json([{id:"hw-09",visible:true,uploadUrl}]);
    if(url===uploadUrl)return Response.redirect(target,301);
    if(url.endsWith("/meta_info"))return Response.json({status:"ok",data:{duedate:"2026-12-21 13:45:49"}});
    throw Error("unexpected resource");
  });
  const reply=await service.fetch(request("hw-09"));
  assert.equal(reply.status,200);
  assert.equal((await reply.json()).url,uploadUrl);
  assert.equal(mock.mock.callCount(),3);
});
