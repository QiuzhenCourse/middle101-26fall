// Only the two anonymous, read-only resources can be requested here.
// Never pass caller credentials, query strings or headers to the teacher service.
const root = "/exams/quiz-02/";
const cors = {
  "Access-Control-Allow-Origin": "https://qiuzhencourse.github.io",
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer"
};
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method !== "GET" || ![root + "file", root + "status"].includes(pathname)) {
      return new Response(null, { status: 404, headers: cors });
    }
    try {
      const result = await env.QUIZ.fetch("https://middle101-teacher.qiuzhencourse.workers.dev" + pathname,
        { method: "GET", redirect: "manual" });
      if (result.status !== 200) {
        return new Response(null, { status: result.status === 404 ? 404 : 503, headers: cors });
      }
      const headers = new Headers(cors);
      if (pathname === root + "file") {
        headers.set("Content-Type", "application/x-ipynb+json; charset=utf-8");
        headers.set("Content-Disposition", 'attachment; filename="quiz-02.ipynb"');
      } else {
        headers.set("Content-Type", "application/json; charset=utf-8");
      }
      return new Response(result.body, { headers });
    } catch {
      return new Response(null, { status: 503, headers: cors });
    }
  }
};
