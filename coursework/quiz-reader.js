// Both endpoints read the same publication. Only remember which one responded,
// never the quiz contents or publication status.
const endpoints = [
  "https://middle101-teacher.qiuzhenpython.workers.dev/exams/quiz-02",
  "https://qiuzhencourse-middle101.pages.dev/exams/quiz-02"
];
let preferred = 0;

async function read(resource, first) {
  for (const index of [first, 1 - first]) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), resource === "status" ?
      (index === first ? 3000 : 8500) : (index === first ? 7000 : 20000));
    try {
      const response = await fetch(endpoints[index] + "/" + resource, {
        credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal
      });
      if (resource === "file" && response.status === 404) return null;
      if (!response.ok) continue;
      if (resource === "file") {
        const bytes = await response.arrayBuffer();
        if (!bytes.byteLength || !response.headers.get("Content-Type")?.includes("ipynb")) continue;
        return bytes;
      }
      const data = await response.json();
      if (data.available === false) {
        preferred = index;
        return null;
      }
      if (data.available !== true || !/^[a-f0-9]{64}$/.test(data.version) ||
          new URL(data.uploadUrl).origin !== "https://send2me.cn") continue;
      preferred = index;
      return {version: data.version, uploadUrl: data.uploadUrl, reader: index,
              fileUrl: endpoints[index] + "/file"};
    } catch {
      // A transport failure or an invalid response is not a withdrawal.
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error("暂时无法连接考试服务，请检查网络后重试。");
}

export function readQuizStatus() {
  return read("status", preferred);
}

export function readQuizFile(reader) {
  return read("file", reader === "1" ? 1 : 0);
}
