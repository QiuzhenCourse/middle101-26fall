"""Only refresh public deadlines. Teaching material is committed directly to this repository."""
import os
import subprocess
from inbox_deadlines import CACHE, refresh


def main():
    if (os.environ["GITHUB_REPOSITORY"] != "QiuzhenCourse/middle101-26fall"
            or os.environ["GITHUB_REF"] != "refs/heads/main"):
        raise ValueError("Only the course main branch may publish")
    changed = refresh()
    if changed:
        subprocess.run(["git", "add", "--", "coursework/" + CACHE], check=True)
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        print("changed=" + ("true" if changed else "false"), file=out)


if __name__ == "__main__":
    main()
