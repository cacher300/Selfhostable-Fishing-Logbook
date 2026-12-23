# Windows executable

The default distribution remains the self-hosted Flask web app. The optional
Windows distribution wraps that same app in a pywebview/WebView2 window with a
Waitress loopback server. There is no separate frontend or database format.

## Download and use

In GitLab, run the manual `build_windows_executable` job and download
`dist/windows/FishingLogbook.exe` from its artifacts. This requires a Windows
shell runner tagged `windows`, with Git, Python 3.13 (64-bit), and Node.js 22+.
Existing Linux runners cannot cross-compile this executable.

Double-click `FishingLogbook.exe`. No Python, Node.js, Docker, installation, or
administrator access is needed. The supported target is Windows 10/11 x64 with
Microsoft Edge WebView2 Evergreen Runtime. If missing, install it from
[Microsoft](https://developer.microsoft.com/en-us/microsoft-edge/webview2/).
The app explicitly requests WebView2; it does not fall back to Internet Explorer.

The one-file executable extracts bundled libraries to Windows temporary storage
at startup. It never keeps the logbook in that temporary directory or beside the
executable. The first launch can take a little longer.

The current build is unsigned. Windows SmartScreen may warn about an unrecognized
publisher. Verify the download source and supplied SHA-256 checksum. Public
releases should be Authenticode-signed with a protected signing certificate;
no certificate or signing key is stored in this repository. There is no automatic
updater or public website download link in this change.

## Data and backups

User data is under `%LOCALAPPDATA%\Fishing Logbook`:

- `logbook.sqlite3`: existing v2 database format.
- `uploads\`: photos and videos.
- `sync\`: private account token and short-lived OAuth state.
- `trip-transfers\`: this installation's transfer secret and any unfinished upload archive.
- `webview\`: persistent browser profile and cached browser data.
- `cache\`: disposable environmental cache.
- `desktop.log`: rotating local diagnostics.

Keep the database and matching uploads together. Prefer Settings' whole-logbook
archive export/import to transfer data between this app, self-hosted Desktop,
and Mobile. Never copy a sync device token to another computer.

Replacing the executable preserves the data directory. Existing self-hosted
logbooks are not discovered, copied, or migrated automatically. Export/import
explicitly to bring one over. Account sign-in uses the same website account as
self-hosted Desktop and returns browser authorization to the local loopback
server with PKCE. Signed-in devices can exchange selected `.trip` archives
through manual transfer. Local fishing data works without a network; maps,
weather, friend sharing, and trip transfer use external services.

Only one executable instance may use a data directory at a time. Closing the
window asks for confirmation, stops the server, and releases the instance lock.
This does not turn the app into a background service.

## Build from source

On Windows, from the repository root:

```powershell
.\scripts\build-windows.ps1
# Or select an existing Python 3.13 interpreter:
.\scripts\build-windows.ps1 -Python C:\Python313\python.exe
```

The script creates a separate `.venv-windows`, installs pinned Windows packaging
requirements, restores npm dependencies, builds the production frontend, and runs
PyInstaller. Output:

```text
dist\windows\FishingLogbook.exe
dist\windows\FishingLogbook.exe.sha256
```

The Windows app starts a Streamable HTTP MCP endpoint on loopback while its
window is open. Settings → Data & backups → MCP & AI shows the exact URL and a setup prompt, so
clients that support HTTP need no executable path. The existing `--mcp-stdio`
mode remains available for clients that require a local process. Enable trip
preview and save tools in Desktop Settings > Data & backups > MCP & AI. See [MCP setup](MCP.md).

The spec includes tracked templates, schema, public map/image resources, the
generated frontend bundle, and dependency license metadata. It does not collect
`data\`, uploads, `.env`, source maps, or local runtime caches.

For source debugging after installing `requirements-windows.txt` and building the
frontend, run `.venv-windows\Scripts\python.exe windows_app.py`.

## Runtime boundary

The executable uses local storage even when the shell environment contains
self-hosted cloud-storage settings. The web app binds only to `127.0.0.1:17861`,
rejects incorrect Host/Origin values, and requires a per-launch private cookie
bootstrapped only by the native window. The MCP endpoint binds only to loopback
on port `17862` by default, uses the same local database, and does not require
the WebView cookie. Both servers stop when the app closes. Existing Flask CSRF
protection stays on. Do not expose or proxy these private servers as a hosted
website.

Advanced/disposable runs may set `FISH_DATA_DIR` to a separate data directory and
`FISH_DESKTOP_PORT` to another port (`0` selects an available ephemeral port),
and `FISH_DESKTOP_MCP_PORT` for the MCP endpoint (`0` selects an available
ephemeral port). If the default MCP port is occupied, the app selects an
available loopback port and displays its URL in Settings.
`HOST`, `PORT`, and cloud-storage environment variables do not change the
executable's bind/storage mode. `GREAT_LAKES_API_URL` retains its existing role.

## Verification

Run the launcher tests using the packaging environment with pytest installed:

```powershell
.\.venv-windows\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv-windows\Scripts\python.exe -m pytest tests\test_desktop_launcher.py -q
node scripts\smoke-windows.mjs
```

To run the MCP protocol tests against the packaged app instead of the
Python entry point:

```powershell
$env:FISH_TEST_MCP_EXE = (Resolve-Path .\dist\windows\FishingLogbook.exe).Path
.\.venv-windows\Scripts\python.exe -m pytest tests\test_mcp_server.py -q
Remove-Item Env:\FISH_TEST_MCP_EXE
```

The smoke script launches the actual executable with a disposable logbook and
temporary WebView2 debugging port, checks navigation/saving, photo upload, archive
export/import, and persistence across a forced restart, then stops only its own
process tree and removes its temporary data. It requires an interactive Windows
session with WebView2 available; it never uses the normal data folder.

Verify the built executable with disposable `FISH_DATA_DIR`: open the app, navigate
to Trips/Stats/Settings, save a change, close and reopen, upload a photo, and
export/import a whole-logbook archive. Verify downloads prompt for a destination,
external links open in the browser, and closing the window releases the port.
Never use a real logbook for destructive packaging tests.
