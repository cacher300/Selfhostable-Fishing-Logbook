# Fishing Logbook Desktop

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

Connect an MCP client to query saved trips, fish, and setups in either edition.
The Windows app bundles its MCP server; the self-hosted Docker image and Python
setup include it with the application dependencies. Enable trip creation in
Settings > MCP & AI.
See [MCP setup](docs/MCP.md).
