(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const number = new Intl.NumberFormat("de-DE");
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

  const duel = $("#spielerduell");
  if (duel) {
    const first = $("#duel-first");
    const second = $("#duel-second");
    const status = $("#duel-status");
    const table = $("#duel-table");
    const found = $("#duel-results");
    const decimal = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
    const stats = new Map();
    const metrics = [
      { label: "Spielzeit", field: "playTicks", format: value => decimal.format(value / 72000) + " h" },
      { label: "Mob-Kills", field: "mobKills", format: value => number.format(value) },
      { label: "Tode", field: "deaths", title: "Respawn-König", format: value => number.format(value) },
      { label: "Gelaufene Strecke", field: "walkedCm", title: "Wanderlegende", format: value => decimal.format(value / 100000) + " km" }
    ];

    function compare() {
      const left = stats.get(first.value);
      const right = stats.get(second.value);
      if (!left || !right || left === right) {
        table.hidden = true;
        status.textContent = "Wähle zwei verschiedene Spieler aus.";
        return;
      }
      status.textContent = "";
      $("#duel-first-name").textContent = left.username;
      $("#duel-second-name").textContent = right.username;
      found.replaceChildren(...metrics.map(metric => {
        const row = node("tr");
        const heading = node("th", metric.label);
        heading.scope = "row";
        const a = left[metric.field];
        const b = right[metric.field];
        const cellA = node("td", Number.isFinite(a) ? metric.format(a) : "–");
        const cellB = node("td", Number.isFinite(b) ? metric.format(b) : "–");
        if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
          const winner = a > b ? cellA : cellB;
          winner.classList.add("duel-high");
          if (metric.title) winner.append(node("small", metric.title));
          else winner.setAttribute("aria-label", winner.textContent + ", höherer Wert");
        }
        row.append(heading, cellA, cellB);
        return row;
      }));
      table.hidden = false;
    }

    whenVisible(duel, async () => {
      try {
        const data = await json("/api/players");
        for (const player of data.stats || []) stats.set(player.username, player);
        if (stats.size < 2) {
          status.textContent = "Sobald zwei Spieler Statistiken haben, startet das Duell.";
          return;
        }
        for (const select of [first, second]) {
          for (const name of stats.keys()) select.append(new Option(name, name));
          select.disabled = false;
          select.addEventListener("change", compare);
        }
        second.selectedIndex = 1;
        compare();
      } catch {
        status.textContent = "Spielerstatistiken konnten nicht geladen werden.";
      }
    });
  }

  const community = $("#community");
  if (community) {
    const form = $("#build-form");
    const status = $("#build-status");
    const goalStatus = $("#goal-status");
    const gallery = $("#build-entries");
    const goals = $("#goal-tasks");
    const progress = $("#goal-progress");
    let browserId;
    let week;
    let builds = [];
    let goal;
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

    function renderGoal() {
      const done = goal.tasks.filter(task => task.done).length;
      $("#goal-title").textContent = goal.title;
      progress.max = goal.tasks.length;
      progress.value = done;
      goalStatus.textContent = done + " von " + goal.tasks.length + " Aufgaben fertig · " + goal.required + " Bestätigungen pro Aufgabe";
      goals.replaceChildren(...goal.tasks.map(task => {
        const row = node("li");
        const title = node("span", task.label + " (" + task.confirmations + "/" + goal.required + ")");
        const confirmed = saved("pasch-goal:" + task.id);
        const button = node("button", task.done ? "Fertig" : confirmed ? "Bestätigt" : "Fertig melden");
        button.className = "btn btn-outline";
        button.type = "button";
        button.disabled = task.done || Boolean(confirmed);
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const result = await post("goal", { "x-pasch-target": task.id });
            remember("pasch-goal:" + task.id, "1");
            const confirmedCount = Math.min(goal.required, task.confirmations + (result.added ? 1 : 0));
            try { goal = (await json("/api/community")).goal; } catch { /* Keep the last known shared state. */ }
            const updated = goal.tasks.find(item => item.id === task.id);
            updated.confirmations = Math.max(updated.confirmations, confirmedCount);
            updated.done = updated.confirmations >= goal.required;
            renderGoal();
          } catch (error) {
            goalStatus.textContent = error.message;
            button.disabled = false;
          }
        });
        row.append(title, button);
        return row;
      }));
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
        ({ week, builds, goal } = await json("/api/community"));
        status.textContent = builds.length ? "" : "Diese Woche wurde noch kein Bauwerk eingereicht.";
        renderBuilds();
        renderGoal();
      } catch {
        status.textContent = "Bauwerke konnten nicht geladen werden.";
        goalStatus.textContent = "Fortschritt konnte nicht geladen werden.";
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
