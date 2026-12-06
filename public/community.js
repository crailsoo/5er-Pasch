(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const shortDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "UTC" });
  const dateLabel = week => shortDate.format(new Date(week + "T12:00:00Z"));

  function node(tag, value) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    return element;
  }

  async function json(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Die Anfrage ist fehlgeschlagen.");
    return data;
  }

  function whenVisible(element, load) {
    if (!element) return;
    if (!("IntersectionObserver" in window)) {
      void load();
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: "200px" });
    observer.observe(element);
  }

  const cup = $("#doener-pokal");
  if (cup) {
    const leader = $("#cup-current");
    const history = $("#cup-history");
    const more = $("#cup-more");
    const status = $("#cup-history-status");
    let offset = null;
    let generation = 0;
    let latestRoll;
    let shownWeek;
    const weekOf = day => {
      const date = new Date(day + "T00:00:00Z");
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      return date.toISOString().slice(0, 10);
    };

    async function loadCup(nextOffset = 0) {
      const request = ++generation;
      more.disabled = true;
      try {
        const { currentWeek, weeks, next } = await json("/api/doener?cup=1&offset=" + nextOffset);
        if (request !== generation) return;
        if (nextOffset && shownWeek !== currentWeek) {
          void loadCup();
          return;
        }
        if (!nextOffset) {
          shownWeek = currentWeek;
          let winner = weeks.find(item => item.week === currentWeek)?.winner;
          if (latestRoll && weekOf(latestRoll.day) === currentWeek && (!winner || latestRoll.entry.score > winner.score)) {
            winner = latestRoll.entry;
          }
          leader.textContent = winner ? winner.name + " führt mit " + winner.score + " / 100" : "Diese Woche gibt es noch keinen gewerteten Wurf.";
          history.replaceChildren();
        }
        for (const { week, winner } of weeks) {
          if (week === currentWeek || !winner) continue;
          history.append(node("li", "Woche ab " + dateLabel(week) + " · " + winner.name + " · " + winner.score + " / 100"));
        }
        offset = next;
        more.hidden = next === null;
        status.textContent = history.children.length ? "" : "Bisher keine Sieger eingetragen.";
      } catch {
        if (request === generation) {
          if (nextOffset) status.textContent = "Ältere Wochen konnten nicht geladen werden.";
          else leader.textContent = "Wochenpokal konnte nicht geladen werden.";
        }
      } finally {
        if (request === generation) more.disabled = false;
      }
    }

    more.addEventListener("click", () => { if (offset !== null) void loadCup(offset); });
    window.addEventListener("doener:roll", event => {
      latestRoll = event.detail;
      void loadCup();
    });
    whenVisible(cup, loadCup);
  }

  const community = $("#community");
  if (community) {
    const form = $("#build-form");
    const status = $("#build-status");
    const gallery = $("#build-entries");
    let browserId;
    let week;
    let builds = [];
    let busy = false;

    function saved(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    }

    function remember(key, value) {
      try { localStorage.setItem(key, value); } catch { /* The server still enforces the browser's entry. */ }
    }

    function post(action, headers, body) {
      if (!browserId) {
        browserId = saved("pasch-community-id") || crypto.randomUUID();
        remember("pasch-community-id", browserId);
      }
      return json("/api/community?action=" + action, {
        method: "POST",
        headers: { "x-pasch-id": browserId, ...headers },
        body
      });
    }

    function makeCard(build) {
      const figure = node("figure");
      const image = node("img");
      image.src = "/api/community?image=" + encodeURIComponent(build.week + "/" + build.id);
      image.alt = "Minecraft-Screenshot · " + build.title;
      image.loading = "lazy";
      const caption = node("figcaption", build.title);
      figure.append(image, caption);
      return figure;
    }

    function renderBuilds() {
      const alreadyVoted = saved("pasch-build-vote:" + week);
      gallery.replaceChildren(...builds.map(build => {
        const card = makeCard(build);
        const vote = node("button", alreadyVoted === build.id ? "Deine Stimme" : "Abstimmen");
        vote.className = "btn btn-outline";
        vote.type = "button";
        vote.disabled = Boolean(alreadyVoted) || busy;
        const count = node("span", build.votes + (build.votes === 1 ? " Stimme" : " Stimmen"));
        count.className = "pasch-votes";
        card.append(count, vote);
        vote.addEventListener("click", async () => {
          if (busy || saved("pasch-build-vote:" + week)) return;
          busy = true;
          renderBuilds();
          try {
            const result = await post("vote", { "x-pasch-target": build.id });
            remember("pasch-build-vote:" + result.week, result.target);
            build.votes++;
            builds.sort((a, b) => b.votes - a.votes || a.submittedAt.localeCompare(b.submittedAt));
            status.textContent = "Deine Stimme zählt.";
          } catch (error) {
            status.textContent = error.message;
          } finally {
            busy = false;
            renderBuilds();
          }
        });
        return card;
      }));
      form.querySelector("button").disabled = busy || !week || Boolean(saved("pasch-build-upload:" + week));
    }

    async function prepareImage(file) {
      if (!file || file.size > 20 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
        throw new Error("Wähle einen PNG-, JPG- oder WebP-Screenshot bis 20 MB.");
      }
      const bitmap = await createImageBitmap(file);
      const canvas = node("canvas");
      try {
        const scale = Math.min(1, 960 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d", { alpha: false });
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.8, 0.6, 0.4]) {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
          if (blob?.size <= 600 * 1024) return blob;
        }
      } finally {
        bitmap.close();
      }
      throw new Error("Der Screenshot konnte nicht verkleinert werden.");
    }

    form.querySelector("button").disabled = true;
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (busy || !week) return;
      busy = true;
      renderBuilds();
      status.textContent = "Screenshot wird vorbereitet …";
      try {
        const title = $("#build-name").value.trim();
        const image = await prepareImage($("#build-image").files[0]);
        const { build } = await post("build", { "x-build-title": encodeURIComponent(title), "content-type": "image/jpeg" }, image);
        if (week !== build.week) builds = [];
        week = build.week;
        builds.push(build);
        remember("pasch-build-upload:" + week, "1");
        form.reset();
        status.textContent = "Dein Bauwerk steht zur Abstimmung.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = false;
        renderBuilds();
      }
    });

    whenVisible(community, async () => {
      try {
        ({ week, builds } = await json("/api/community"));
        status.textContent = builds.length ? "" : "Diese Woche wurde noch kein Bauwerk eingereicht.";
        renderBuilds();
      } catch {
        status.textContent = "Bauwerke konnten nicht geladen werden.";
      }
    });

    const archive = $("#build-hall");
    const archiveMore = $("#build-history-more");
    let archiveOffset = 1;

    async function loadBuildHistory() {
      archiveMore.disabled = true;
      try {
        const { winners, next } = await json("/api/community?history=1&offset=" + archiveOffset);
        const cards = $("#build-winners");
        cards.append(...winners.map(build => {
          const card = makeCard(build);
          card.append(node("small", "Woche ab " + dateLabel(build.week) + " · " + build.votes + " Stimmen"));
          return card;
        }));
        archiveOffset = next;
        archiveMore.hidden = next === null;
        archive.hidden = !cards.children.length && next === null;
      } catch { /* The existing world chronicle remains usable. */ }
      finally { archiveMore.disabled = false; }
    }

    archiveMore.addEventListener("click", () => { if (archiveOffset !== null) void loadBuildHistory(); });
    whenVisible($("#chronik"), loadBuildHistory);
  }

  const creeper = $("#hidden-creeper");
  if (creeper) {
    const title = $("#creeper-title");
    const unlock = () => {
      title.textContent = "Creeper-Flüsterer freigeschaltet!";
      creeper.classList.add("is-found");
    };
    try { if (localStorage.getItem("pasch-creeper-found")) unlock(); }
    catch { /* The Easter egg still works for the open page. */ }
    creeper.addEventListener("click", () => {
      unlock();
      try { localStorage.setItem("pasch-creeper-found", "1"); }
      catch { /* The title stays visible in the open page. */ }
    });
  }
})();
