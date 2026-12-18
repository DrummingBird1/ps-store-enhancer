#!/usr/bin/env python3
"""Build the store packages from extension/ into dist/<target>/ (git-ignored).

  python scripts/build.py                    all three stores
  python scripts/build.py --target chrome    one of: chrome, firefox, edge, all

For each target it writes
  dist/<target>/ps-store-enhancer-vX.Y.Z-<target>.zip   ready to upload: manifest.json is at the root of the zip
  build/<target>/                                      the same files unpacked, for "Load unpacked" testing

dist/ holds only the packages to upload, one folder per browser. A package of an older version found in
dist/<target>/ is moved to archive/<version>/packages/ (never overwritten there) before the new one is written.

and then opens the zip again and checks it: the version, that every file the manifest and the pages name is inside,
that nothing that does not belong there is, and that the permissions are exactly the approved ones below.

The code is the same everywhere. Firefox differs only in the manifest (event page instead of a service worker, an
add-on id, the data-collection declaration) and in the URL scheme the content-script font CSS needs.
"""
import argparse
import hashlib
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_SRC = ROOT / "extension"
DIST = ROOT / "dist"
STAGE = ROOT / "build"
ARCHIVE = ROOT / "archive"
TARGETS = ("chrome", "firefox", "edge")
MAX_ZIP_BYTES = 600 * 1024

# Adding one here is a decision for the owner: the stores show it to every user as a new warning.
APPROVED_PERMISSIONS = {"storage", "alarms", "cookies", "notifications", "contextMenus", "declarativeNetRequestWithHostAccess"}
APPROVED_OPTIONAL = {"webRequest"}
APPROVED_HOSTS = {
    "https://store.playstation.com/*", "https://ca.account.sony.com/*", "https://m.np.playstation.com/*",
    "https://www.cheapshark.com/*", "https://api.frankfurter.dev/*",
}
DEV_ONLY = {"types.d.ts"}


def source_manifest() -> dict:
    return json.loads((EXT_SRC / "manifest.json").read_text(encoding="utf-8"))


def worker_scripts() -> list:
    """The files background.js imports, in order, then background.js itself."""
    src = (EXT_SRC / "background.js").read_text(encoding="utf-8")
    call = re.search(r"importScripts\(([^)]*)\)", src)
    if not call:
        raise SystemExit("background.js has no importScripts(...) call")
    return re.findall(r'"([^"]+)"', call.group(1)) + ["background.js"]


def firefox_manifest(manifest: dict) -> dict:
    m = json.loads(json.dumps(manifest))
    m.pop("minimum_chrome_version", None)
    m["background"] = {"scripts": worker_scripts()}
    # data_collection_permissions needs Firefox 140. CheapShark gets a game name or the search text
    # (browsingActivity, searchTerms); Sony gets the PSN token only on a user-started action (optional).
    m["browser_specific_settings"] = {
        "gecko": {
            "id": "ps-store-enhancer@drummingbird1.github.io",
            "strict_min_version": "140.0",
            "data_collection_permissions": {
                "required": ["browsingActivity", "searchTerms"],
                "optional": ["authenticationInfo"],
            },
        }
    }
    return m


def referenced_files(folder: Path, manifest: dict) -> set:
    """Every packaged file named by the manifest, the pages, the worker and the style sheets."""
    out = {"manifest.json"}
    for icons in (manifest["icons"], manifest["action"]["default_icon"]):
        out |= set(icons.values())
    out.add(manifest["action"]["default_popup"])
    out.add(manifest["options_ui"]["page"])
    bg = manifest["background"]
    out |= set(bg.get("scripts", [])) | ({bg["service_worker"]} if "service_worker" in bg else set()) | set(worker_scripts())
    for cs in manifest["content_scripts"]:
        out |= set(cs["js"]) | set(cs.get("css", []))
    for page in folder.glob("*.html"):
        out.add(page.name)
        for ref in re.findall(r'(?:src|href)="([^"#?]+)', page.read_text(encoding="utf-8")):
            if not re.match(r"[a-z-]+:|//", ref):
                out.add(ref)
    for css in folder.glob("*.css"):
        for ref in re.findall(r"url\([\"']?([^\"')]+)", css.read_text(encoding="utf-8")):
            ref = ref.replace("chrome-extension://__MSG_@@extension_id__/", "").replace("moz-extension://__MSG_@@extension_id__/", "")
            if not re.match(r"[a-z-]+:|#", ref):
                out.add(ref)
    out.add(f"_locales/{manifest['default_locale']}/messages.json")
    return out


def verify(zip_path: Path, target: str, version: str) -> None:
    def check(ok, message):
        if not ok:
            raise SystemExit(f"{zip_path.name}: {message}")

    with zipfile.ZipFile(zip_path) as zf:
        check(zf.testzip() is None, "damaged zip")
        names = set(zf.namelist())
        check("manifest.json" in names, "manifest.json is not at the root of the zip")
        m = json.loads(zf.read("manifest.json"))
        check(m["version"] == version, f"manifest version {m['version']} is not {version}")
        missing = sorted(referenced_files(STAGE / target, m) - names)
        check(not missing, f"missing files: {missing}")
        strays = sorted(n for n in names if n in DEV_ONLY or n.startswith(".") or n.endswith((".md", ".map", ".ts")))
        check(not strays, f"files that do not belong in a package: {strays}")
        check(set(m["permissions"]) <= APPROVED_PERMISSIONS, "a permission that was not approved")
        check(set(m.get("optional_permissions", [])) <= APPROVED_OPTIONAL, "an optional permission that was not approved")
        check(set(m["host_permissions"]) <= APPROVED_HOSTS, "a host permission that was not approved")
        check(("service_worker" in m["background"]) == (target != "firefox"), "wrong kind of background for this browser")
        for n in names:
            if n.endswith((".js", ".html", ".css", ".json")):
                check(not re.search(rb"[A-Za-z]:[\\/]Users[\\/]|/home/[a-z]+/", zf.read(n)), f"a local path in {n}")
    size = zip_path.stat().st_size
    check(size <= MAX_ZIP_BYTES, f"{size} bytes is more than the {MAX_ZIP_BYTES} limit")


def archive_older(out_dir: Path, target: str, version: str) -> None:
    """Move packages of other versions out of dist/<target>/ into archive/<their version>/packages/."""
    for old in sorted(out_dir.glob(f"ps-store-enhancer-v*-{target}.zip")):
        old_version = old.name[len("ps-store-enhancer-v"):-len(f"-{target}.zip")]
        if old_version == version:
            continue
        dest = ARCHIVE / old_version / "packages" / old.name
        if dest.exists():
            raise SystemExit(f"{old} is from {old_version}, and {dest} already exists: move one of them by hand")
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(old), str(dest))
        print(f"moved {old.name} to {dest.relative_to(ROOT).as_posix()}")


def build(target: str) -> Path:
    manifest = source_manifest()
    version = manifest["version"]
    folder = STAGE / target
    out_dir = DIST / target
    out_dir.mkdir(parents=True, exist_ok=True)
    archive_older(out_dir, target, version)
    if folder.exists():
        shutil.rmtree(folder)
    shutil.copytree(EXT_SRC, folder, ignore=shutil.ignore_patterns(*DEV_ONLY))
    if target == "firefox":
        (folder / "manifest.json").write_text(
            json.dumps(firefox_manifest(manifest), indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
        )
        # content-script CSS names the extension by its own URL scheme
        fonts_css = folder / "fonts-content.css"
        fonts_css.write_text(fonts_css.read_text(encoding="utf-8").replace("chrome-extension://", "moz-extension://"), encoding="utf-8", newline="\n")

    zip_path = out_dir / f"ps-store-enhancer-v{version}-{target}.zip"
    zip_path.unlink(missing_ok=True)
    files = sorted(p for p in folder.rglob("*") if p.is_file())
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for path in files:
            # a fixed date, so the same source always gives the same zip
            info = zipfile.ZipInfo(path.relative_to(folder).as_posix(), (2020, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, path.read_bytes())
    verify(zip_path, target, version)
    digest = hashlib.sha256(zip_path.read_bytes()).hexdigest()
    print(f"OK  {zip_path.name}: {len(files)} files, {zip_path.stat().st_size} bytes, sha256 {digest}")
    return zip_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the store packages into dist/<target>/")
    parser.add_argument("--target", choices=[*TARGETS, "all"], default="all")
    args = parser.parse_args()
    for target in TARGETS if args.target == "all" else [args.target]:
        build(target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
