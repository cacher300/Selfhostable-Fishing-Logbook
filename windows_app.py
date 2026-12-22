"""Windows app entry point with its bundled stdio MCP server mode."""

from __future__ import annotations

import io
import os
import sys


MCP_STDIO_ARGUMENT = "--mcp-stdio"


def _attach_mcp_stdio() -> None:
    """Restore the inherited pipe streams omitted by PyInstaller's windowed bootloader."""
    import ctypes
    import msvcrt

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetStdHandle.argtypes = [ctypes.c_ulong]
    kernel32.GetStdHandle.restype = ctypes.c_void_p
    invalid_handle = ctypes.c_void_p(-1).value

    def stream(handle_id: int, mode: int) -> io.TextIOWrapper:
        handle = kernel32.GetStdHandle(handle_id)
        if handle in (None, 0, invalid_handle):
            raise OSError("The MCP client did not provide a standard stream handle.")
        descriptor = msvcrt.open_osfhandle(handle, mode | os.O_BINARY)
        binary = os.fdopen(descriptor, "rb" if mode == os.O_RDONLY else "wb", buffering=0)
        return io.TextIOWrapper(binary, encoding="utf-8", errors="replace", write_through=mode != os.O_RDONLY)

    sys.stdin = sys.__stdin__ = stream(-10, os.O_RDONLY)
    sys.stdout = sys.__stdout__ = stream(-11, os.O_WRONLY)
    sys.stderr = sys.__stderr__ = stream(-12, os.O_WRONLY)


def main() -> int:
    if MCP_STDIO_ARGUMENT in sys.argv[1:]:
        sys.argv.remove(MCP_STDIO_ARGUMENT)
        _attach_mcp_stdio()
        from mcp_server import main as mcp_server_main

        mcp_server_main()
        return 0

    from backend.desktop_launcher import main as desktop_main

    return desktop_main()


if __name__ == "__main__":
    raise SystemExit(main())
