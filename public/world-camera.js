(() => {
  "use strict";
  const gallery = document.querySelector("#world-camera-shots");
  const status = document.querySelector("#world-camera-status");
  if (!gallery || !status) return;

  const media = "https://raw.githubusercontent.com/crailsoo/5er-Pasch/world-camera/";
  const format = new Intl.DateTimeFormat("de-DE", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin"
  });

  function figure(shot) {
    if (!shot || typeof shot.title !== "string" ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d{13}\.jpg$/.test(shot.filename) ||
        !/^[A-Za-z0-9._%~-]+(?::-?\d+(?:\.\d+)?){8}:(?:perspective|flat|freeflight)$/.test(shot.view)) return null;

    const date = new Date(shot.capturedAt);
    if (!Number.isFinite(date.getTime())) return null;
    const card = document.createElement("figure");
    const link = document.createElement("a");
    link.href = media + "shots/" + shot.filename;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const image = document.createElement("img");
    image.src = link.href;
    image.alt = "BlueMap-Aufnahme: " + shot.title;
    image.loading = "lazy";
    image.decoding = "async";
    link.append(image);

    const caption = document.createElement("figcaption");
    const heading = document.createElement("strong");
    heading.textContent = shot.title;
    const time = document.createElement("time");
    time.dateTime = date.toISOString();
    time.textContent = format.format(date) + " Uhr";
    const mapLink = document.createElement("a");
    mapLink.href = "/bluemap/index.html#" + shot.view;
    mapLink.textContent = "Auf der Karte ↗";
    caption.append(heading, time, mapLink);
    card.append(link, caption);
    return card;
  }

  async function load() {
    try {
      const response = await fetch(media + "camera.json");
      if (response.status === 404) {
        status.textContent = "Die erste Aufnahme erscheint nach dem ersten erfolgreichen Kameralauf.";
        return;
      }
      if (!response.ok) throw new Error("Gallery unavailable");
      const data = await response.json();
      const cards = Array.isArray(data.shots) ? data.shots.map(figure).filter(Boolean) : [];
      gallery.replaceChildren(...cards);
      status.textContent = cards.length ? "" : "Es sind noch keine Aufnahmen verfügbar.";
    } catch {
      status.textContent = "Die Aufnahmen konnten gerade nicht geladen werden.";
    }
  }

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    }, { rootMargin: "250px" });
    observer.observe(gallery);
  } else {
    void load();
  }
})();
