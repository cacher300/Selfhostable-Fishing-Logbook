// Loaded before the shared desktop bundle. Never forwards local backend requests.
(() => {
  const nativeFetch = window.fetch.bind(window);
  function gallery(category) {
    let book;
    try {
      const saved = sessionStorage.getItem("fishing-logbook-v2");
      book = saved ? JSON.parse(saved) : null;
    } catch {
      return [];
    }
    if (!book || !Array.isArray(book.trips)) return [];
    const photos = new Map();
    function add(items = []) {
      for (const item of items) {
        if (!category || category === "all" || item.category === category) {
          photos.set(`${item.category}/${item.filename}`, item);
        }
      }
    }
    for (const trip of book.trips) {
      add(trip.notePhotos);
      for (const fish of [...(trip.catches || []), ...(trip.lostFish || [])]) add(fish.photos);
    }
    for (const item of [...(book.lures || []), ...(book.flashers || []), ...(book.rods || []), ...(book.reels || [])]) add(item.media);
    return [...photos.values()];
  }
  window.fetch = async (input, options = {}) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const method = String(options.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) return Response.json({ error: "Unavailable in the demo" }, { status: 405 });
    if (url.origin === location.origin && url.pathname.startsWith("/api/")) {
      if (url.pathname.startsWith("/api/bathymetry/contours/")) {
        return nativeFetch("https://greatlakestrolling.com/api/v1/bathymetry/" + url.pathname.split("/").pop() + "-contours" + url.search, { credentials: "omit" });
      }
      if (url.pathname === "/api/gallery") return Response.json({ media: gallery(url.searchParams.get("category")) });
      if (["/api/orphaned-media", "/api/photo-queue"].includes(url.pathname)) return Response.json({ media: [], photos: [] });
      if (["/api/sync", "/api/sync/status"].includes(url.pathname)) return Response.json({ configured: false, connected: false });
      return Response.json({ error: "This feature requires the desktop server and is unavailable in the demo." }, { status: 503 });
    }
    if (url.pathname.startsWith("/api/v1/sync")) return Response.json({ error: "Sync is disabled in the demo" }, { status: 403 });
    return nativeFetch(input, options);
  };
  const unavailable = 'Unavailable in this browser session';
  const blocked = '[download],input[type="file"],[id*="exportDatabase"],[id*="importDatabase"],[id*="importSharedTrip"],[id^="shareTrip"],[data-report-action="share"],[id^="logbookSync"],#photoQueueButton,#galleryBatchDownloadButton,#galleryBatchDeleteButton,#galleryOrphanScanButton,[data-gallery-action="download"]';
  document.addEventListener('click', event => {
    if (event.target.closest('#resetDemo')) { sessionStorage.clear(); location.reload(); return; }
    if (event.target.closest(blocked)) { event.preventDefault(); event.stopImmediatePropagation(); document.querySelector('#demoStatus').textContent = unavailable; }
  }, true);
  function disable() {
    document.querySelectorAll(blocked).forEach(el => { if ('disabled' in el) el.disabled = true; el.setAttribute('aria-disabled', 'true'); el.title = unavailable; });
  }
  document.addEventListener('DOMContentLoaded', () => {
    disable(); new MutationObserver(disable).observe(document.body, { childList: true, subtree: true });
  });
  window.print = () => { document.querySelector('#demoStatus').textContent = unavailable; };
})();
