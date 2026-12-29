"""Synchronize only public collection deadlines, never submissions or form contents."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess

COURSE = Path(__file__).resolve().parents[1] / "coursework"
CACHE = "inbox-deadlines.json"
SHORT = re.compile(r"https://send2me\.cn/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+/?")
SUBMIT = re.compile(r"https://workspace\.jianguoyun\.com/inbox/collect/([a-fA-F0-9]{32})/submit/?")
EXAMS = "https://qiuzhencourse.github.io/middle101-exams/26fall/"


def get(url, *, redirect=False):
    # Never follow arbitrary redirects or send account credentials.
    args = ["curl", "-q", "-fsS", "--max-time", "6", "--max-filesize", "1048576"]
    if redirect:
        args.extend(["-o", "/dev/null", "-w", "%{redirect_url}"])
    return subprocess.check_output([*args, url], stderr=subprocess.DEVNULL, timeout=8).decode()


def deadline(url):
    target = get(url, redirect=True) if SHORT.fullmatch(url) else url
    match = SUBMIT.fullmatch(target)
    if not match:
        raise ValueError("Unknown collection URL")
    info = json.loads(get("https://workspace.jianguoyun.com/inbox/v2/homeworks/" +
                          match[1] + "/meta_info"))
    if info["status"] != "ok":
        raise ValueError("Unavailable collection")
    # Nutstore's submission page interprets this timestamp as UTC.
    stamp = datetime.strptime(info["data"]["duedate"], "%Y-%m-%d %H:%M:%S")
    return stamp.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def refresh(folder=COURSE):
    catalog = json.loads((folder / "catalog.json").read_text())
    html = (folder / "upload.html").read_text()
    cache = folder / CACHE
    previous = json.loads(cache.read_text()) if cache.exists() else {}
    links = {e.get("uploadUrl") for e in [catalog, *catalog["homework"], *catalog["exams"]]}
    links.update(re.findall(r'data-inbox="([^"]+)"', html))
    # Public exam records are created independently of the course website.
    for exam in re.findall(r'data-live-inbox="(quiz-[0-9]{2})"', html):
        try:
            links.add(json.loads(get(EXAMS + exam + ".json"))["uploadUrl"])
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
            # An unpublished exam normally returns 404. Keep known deadlines.
            links.update(previous)
    urls = sorted(url for url in links if url and (SHORT.fullmatch(url) or SUBMIT.fullmatch(url)))

    def read(url):
        try:
            return deadline(url)
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
            print("Inbox deadline unavailable. Keeping the last known value.")
            return previous.get(url)

    with ThreadPoolExecutor(max_workers=4) as workers:
        result = {u: v for u, v in zip(urls, workers.map(read, urls)) if v}
    if result != previous or not cache.exists():
        cache.write_text(json.dumps(result, indent=2, sort_keys=True) + "\n")
        return True
    return False


def stage_page(folder):
    # Embed the snapshot so the upload page needs no external status request.
    html = folder / "upload.html"
    data = (folder / CACHE).read_text().strip().replace("<", r"\u003c")
    marker = '<script type="application/json" id="inbox-deadlines"></script>'
    page = html.read_text()
    assert page.count(marker) == 1
    html.write_text(page.replace(marker, marker.replace("></script>", ">" + data + "</script>")))


if __name__ == "__main__":
    refresh()
