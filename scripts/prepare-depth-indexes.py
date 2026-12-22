"""Prepare bundled contour indexes without starting the app or contacting NOAA."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.bathymetry_service import LOCAL_CONTOUR_INDEX_DIR, prepare_local_contour_indexes


if __name__ == "__main__":
    cache_directory = None
    if len(sys.argv) == 3 and sys.argv[1] == "--cache-dir":
        cache_directory = Path(sys.argv[2])
    elif len(sys.argv) != 1:
        raise SystemExit("usage: prepare-depth-indexes.py [--cache-dir PATH]")

    prepare_local_contour_indexes(LOCAL_CONTOUR_INDEX_DIR, cache_directory=cache_directory)
    print(f"Prepared depth indexes in {LOCAL_CONTOUR_INDEX_DIR}")
