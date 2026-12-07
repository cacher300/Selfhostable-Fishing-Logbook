"""Optional Windows entry point; server.py remains the self-hosted default."""

from backend.desktop_launcher import main


if __name__ == "__main__":
    raise SystemExit(main())
