(() => {
  "use strict";
  const cfg = window.SITE_CONFIG || {};
  let original;
  try { original = new URL(String(cfg.bluemapUrl || "").trim()); } catch { original = null; }
  const proxy = "/bluemap/index.html";
  const defaultId = original?.hash.slice(1).split(":")[0] || "world";
  const worlds = [
    { key: "overworld", label: "Oberwelt", match: id => id === defaultId || /^(world|overworld)$/.test(id) },
    { key: "nether", label: "Nether", match: id => /(?:^|[_-])(?:the[_-])?nether$/.test(id) },
    { key: "end", label: "End", match: id => /(?:^|[_-])(?:the[_-])?end$/.test(id) }
  ];
  function mapIds(settings) {
    const maps = settings?.maps;
    if (Array.isArray(maps)) return maps.map(m => typeof m === "string" ? m : m?.id).filter(id => typeof id === "string");
    if (maps && typeof maps === "object") return Object.keys(maps);
    throw new Error("Missing map list");
  }
  function worldHash(id) {
    if (id === defaultId && original?.hash) return original.hash;
    return "#" + encodeURIComponent(id) + ":0:0:0:900:-0.05:0:0:0:perspective";
  }
  async function getSettings(signal) {
    const response = await fetch("/bluemap/settings.json", { signal, cache: "no-store" });
    if (!response.ok || !(response.headers.get("content-type") || "").includes("json")) throw new Error("BlueMap unavailable");
    return mapIds(await response.json());
  }
  for (const el of document.querySelectorAll("[data-bluemap]")) {
    const iframe = el.querySelector(".bluemap-iframe");
    const overlay = el.querySelector("[data-map-overlay]");
    const message = el.querySelector("[data-map-message]");
    const direct = el.querySelector("[data-map-direct]");
    const retry = el.querySelector("[data-map-retry]");
    if (!iframe || !overlay || !message || !direct || !retry) continue;
    const bar = document.createElement("div");
    bar.className = "map-worldbar";
    const buttons = document.createElement("div");
    buttons.className = "map-worldbuttons";
    buttons.setAttribute("role", "group");
    buttons.setAttribute("aria-label", "Minecraft-Dimension auswählen");
    const open = document.createElement("a");
    open.textContent = "Karte im neuen Tab öffnen ↗";
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.hidden = true;
    bar.append(buttons, open);
    el.before(bar);
    const status = document.createElement("p");
    status.className = "map-worldstatus";
    status.setAttribute("role", "status");
    status.hidden = true;
    el.after(status);
    let busy = false, loaded = false, observer, activeId = defaultId;
    let available = new Map();
    const controls = new Map();
    function sync(id) {
      activeId = id;
      for (const w of worlds) {
        const button = controls.get(w.key);
        button.setAttribute("aria-pressed", String(available.get(w.key) === id));
      }
      open.href = proxy + worldHash(id);
      if (original) {
        const link = new URL(original.href);
        link.hash = worldHash(id);
        direct.href = link.href;
      }
    }
    function select(id) {
      if (!loaded || !id || id === activeId) return;
      try {
        // BlueMap handles hash changes itself; retain a single WebGL viewer.
        iframe.contentWindow.location.hash = worldHash(id);
        sync(id);
      } catch {
        loaded = false;
        connect();
      }
    }
    for (const w of worlds) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.world = w.key;
      button.textContent = w.label;
      button.setAttribute("aria-pressed", "false");
      button.disabled = true;
      button.addEventListener("click", () => select(available.get(w.key)));
      buttons.append(button);
      controls.set(w.key, button);
    }
    if (original && /^https?:$/.test(original.protocol)) direct.href = original.href;
    else direct.hidden = true;
    iframe.hidden = true;
    retry.hidden = false;
    retry.textContent = "Karte laden";
    message.textContent = "Interaktive 3D-Weltkarte";
    function waitForViewer(url, signal) {
      return new Promise((resolve, reject) => {
        function cleanup() {
          iframe.removeEventListener("load", onLoad);
          signal.removeEventListener("abort", onAbort);
        }
        function onAbort() { cleanup(); reject(new Error("Viewer timeout")); }
        function onLoad() {
          try {
            if (iframe.contentWindow.location.pathname !== proxy) return;
            const doc = iframe.contentDocument;
            if (!doc || doc.contentType !== "text/html") throw new Error("Invalid viewer");
            cleanup();
            resolve();
          } catch (error) { cleanup(); reject(error); }
        }
        iframe.addEventListener("load", onLoad);
        signal.addEventListener("abort", onAbort, { once: true });
        iframe.loading = "eager";
        iframe.hidden = false;
        iframe.src = url;
      });
    }
    async function connect() {
      if (busy || loaded) return;
      observer?.disconnect();
      busy = true;
      retry.disabled = true;
      retry.hidden = true;
      overlay.hidden = false;
      status.hidden = true;
      el.setAttribute("aria-busy", "true");
      message.textContent = "Weltkarte wird geladen …";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        if (!original) throw new Error("No BlueMap address");
        // Request the viewer and the availability manifest at the same time.
        const [ids] = await Promise.all([
          getSettings(controller.signal),
          waitForViewer(proxy + worldHash(defaultId), controller.signal)
        ]);
        if (!ids.length) throw new Error("No available maps");
        available = new Map(worlds.map(w => [w.key, ids.find(w.match)]));
        const first = available.get("overworld") || ids[0];
        if (first !== defaultId) iframe.contentWindow.location.hash = worldHash(first);
        loaded = true;
        sync(first);
        for (const w of worlds) {
          const button = controls.get(w.key);
          button.disabled = !available.get(w.key);
          button.title = button.disabled ? "Diese Dimension wird von BlueMap noch nicht bereitgestellt." : w.label + " ansehen";
        }
        const missing = worlds.filter(w => !available.get(w.key)).map(w => w.label);
        status.textContent = missing.length ? "Noch nicht von BlueMap bereitgestellt: " + missing.join(", ") + "." : "";
        status.hidden = !missing.length;
        open.hidden = false;
        overlay.hidden = true;
        iframe.contentWindow.addEventListener("hashchange", () => {
          try {
            const id = decodeURIComponent(iframe.contentWindow.location.hash.slice(1).split(":")[0]);
            if (ids.includes(id)) sync(id);
          } catch {}
        });
      } catch (error) {
        controller.abort();
        loaded = false;
        iframe.hidden = true;
        iframe.removeAttribute("src");
        open.hidden = true;
        for (const button of controls.values()) button.disabled = true;
        message.textContent = "Die Kartenverbindung ist gerade nicht erreichbar.";
        retry.textContent = "Erneut versuchen";
        retry.hidden = false;
      } finally {
        clearTimeout(timer);
        busy = false;
        retry.disabled = false;
        el.removeAttribute("aria-busy");
      }
    }
    retry.addEventListener("click", connect);
    if (el.closest(".map-standalone-viewport")) connect();
    else if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) connect();
      }, { rootMargin: "350px 0px", threshold: 0 });
      observer.observe(el);
    } else connect();
  }
})();
