// Compatibility for old course pages and JupyterLite tabs still importing this module.
const stem = "/middle101-exams/26fall/quiz-02";
async function get(suffix) {
  const response = await fetch(stem + suffix, {
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error("未能读取第二次测试，请刷新课程页面。");
  return response;
}
export async function readQuizStatus() {
  const {hash, uploadUrl} = await (await get(".json")).json();
  return {version:hash, uploadUrl, fileUrl:stem + ".ipynb", reader:0};
}
export async function readQuizFile() {
  return (await get(".ipynb")).arrayBuffer();
}
