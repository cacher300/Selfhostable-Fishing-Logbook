"""Build only application resources, never runtime logbooks or uploads."""

from pathlib import Path
import subprocess

from PyInstaller.utils.hooks import copy_metadata


root = Path(SPECPATH).parent
tracked = subprocess.check_output(
    ["git", "-C", str(root), "ls-files", "-z", "templates", "schema", "static/data", "static/img", "LICENSE"],
).decode("utf-8").split("\0")
datas = [(str(root / name), str(Path(name).parent)) for name in tracked if name]
datas += [(str(path), str(Path("static/dist") / path.relative_to(root / "static/dist").parent))
          for path in (root / "static/dist").rglob("*") if path.is_file() and path.suffix != ".map"]
for package in ("Flask", "jsonschema", "Pillow", "pillow-heif", "waitress", "pywebview"):
    datas += copy_metadata(package, recursive=True)

analysis = Analysis(
    [str(root / "windows_app.py")],
    pathex=[str(root)],
    binaries=[],
    datas=datas,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["gunicorn", "pytest", "tkinter", "PyQt5", "PyQt6", "PySide2", "PySide6", "gi"],
    noarchive=False,
)
pyz = PYZ(analysis.pure)
exe = EXE(
    pyz,
    analysis.scripts,
    analysis.binaries,
    analysis.datas,
    [],
    name="FishingLogbook",
    debug=False,
    strip=False,
    upx=False,
    console=False,
)

mcp_analysis = Analysis(
    [str(root / "mcp_server.py")],
    pathex=[str(root)],
    datas=[(str(root / name), str(Path(name).parent))
           for name in tracked if name.startswith("schema/") or name == "LICENSE"]
          + copy_metadata("mcp", recursive=True),
    excludes=["pytest"],
)
mcp_exe = EXE(
    PYZ(mcp_analysis.pure),
    mcp_analysis.scripts,
    mcp_analysis.binaries,
    mcp_analysis.datas,
    [],
    name="FishingLogbookMCP",
    debug=False,
    strip=False,
    upx=False,
    console=True,
)
