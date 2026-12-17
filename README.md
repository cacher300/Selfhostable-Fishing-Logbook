# Statistical Angler Desktop

Statistical Angler is the Fishing Logbook desktop/web app without the Great
Lakes Trolling conditions integration (no conditions map layers, forecasts,
buoys, rivers, webcams, catch current readouts, or water-temperature autofill).
Logbook sync still uses the Great Lakes Trolling relay (`GREAT_LAKES_API_URL`).

Maintainers: Lucas Pijl and Zion Koudijs.
Current release: `1.0.0`.

## Self-hosted (default)

Python 3.13 and Node.js 22+:

```powershell
.\scripts\run-local.ps1
```

Docker and production instructions: [Deployment](docs/DEPLOYMENT.md).

## Windows application

Download `FishingLogbook.exe` from the optional `build_windows_executable` GitLab
job's artifacts, or build it on Windows:

```powershell
.\scripts\build-windows.ps1
```

The executable bundles Python, Flask, and the same frontend in a native window.
Users do not need Python, Node.js, or Docker; Windows 10/11 (64-bit) and Microsoft
Edge WebView2 Runtime are required. Self-hosting remains unchanged.

See [Windows distribution](docs/WINDOWS_APP.md) for downloads, build requirements,
data locations, backups, and verification.

## MCP server

Connect an MCP client to search saved trips, look up catches and lures, or
summarize landed and lost fish. The server is opt-in and read-only, and works
with the local database in either edition. See [MCP setup](docs/MCP.md).
