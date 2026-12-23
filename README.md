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

### Ask AI about your Desktop logbook

Connect ChatGPT or Claude Desktop to look up past trips, compare landed and
lost fish, and review recorded tackle and setups. **Settings → MCP & AI** has a
copyable local MCP URL and setup prompt with client-specific steps. AI trip
creation is optional and requires your review before saving. See [MCP features
and examples](docs/MCP.md).
