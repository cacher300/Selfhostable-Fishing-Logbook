"""Build public-only browser demo artifacts; never opens runtime databases."""
from pathlib import Path
import json
import shutil
import subprocess
import importlib.util
root = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("standalone", root / "scripts/build-standalone.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
out = root / "dist/demo"
if out.exists():
    shutil.rmtree(out)
out.mkdir(parents=True)
(out / "index.html").write_text(module.rendered_document(demo_mode=True), encoding="utf-8")
shutil.copytree(root / "static/dist", out / "static/dist", ignore=shutil.ignore_patterns("*.map"))
boat = Path("static/img/boat_rotated_90ccw_bg_223_243_251.png")
(out / boat.parent).mkdir(parents=True, exist_ok=True)
shutil.copyfile(root / boat, out / boat)
shutil.copyfile(root / "demo/runtime.js", out / "demo-runtime.js")
for photo in (root / "demo/photos").glob("*/*.webp"):
    destination = out / "uploads" / photo.parent.name / photo.name
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(photo, destination)
# Only public bathymetry assets referenced by the desktop manifest.
shutil.copytree(root / "static/data/bathymetry", out / "static/data/bathymetry")
sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
(out / "demo-build.json").write_text(json.dumps({"desktopCommit": sha}), encoding="utf-8")
(out / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")
print(out)

