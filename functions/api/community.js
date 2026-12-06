import { json, listKeys, monday, moveDays } from "../lib/community.js";

const PREFIX = "5erpasch:community:v1:";
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const IMAGE_KEY = /^\d{4}-\d{2}-\d{2}\/[a-f0-9]{24}$/;
const MAX_IMAGE = 600 * 1024;
const GOAL = {
  title: "Nether-Hub fertig bauen",
  tasks: [
    { id: "zentrum", label: "Zentrum und Hauptportal bauen" },
    { id: "wege", label: "Hauptwege zu den Basen verbinden" },
    { id: "schilder", label: "Wege beschildern" },
    { id: "schutz", label: "Wege beleuchten und absichern" }
  ]
};
const REQUIRED = 2;

function buildPrefix(week) { return PREFIX + "build:" + week + ":"; }
function votePrefix(week) { return PREFIX + "vote:" + week + ":"; }
function taskPrefix(id) { return PREFIX + "goal:nether-hub:" + id + ":"; }

function available(env) {
  return env.PLAYER_DATA && typeof env.PLAYER_SYNC_TOKEN === "string" && env.PLAYER_SYNC_TOKEN.length >= 32;
}

async function entryId(id, env) {
  const codec = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", codec.encode(env.PLAYER_SYNC_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, codec.encode(PREFIX + id.toLowerCase())));
  return Array.from(bytes.subarray(0, 12), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function weekBuilds(kv, week) {
  const [builds, votes] = await Promise.all([listKeys(kv, buildPrefix(week)), listKeys(kv, votePrefix(week))]);
  const counts = new Map();
  for (const vote of votes) {
    const target = vote.metadata?.target;
    if (target) counts.set(target, (counts.get(target) || 0) + 1);
  }
  return builds.map(key => key.metadata).filter(Boolean)
    .map(build => ({ ...build, week, votes: counts.get(build.id) || 0 }))
    .sort((a, b) => b.votes - a.votes || a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
}

async function goalState(kv) {
  const tasks = await Promise.all(GOAL.tasks.map(async task => {
    const page = await kv.list({ prefix: taskPrefix(task.id), limit: REQUIRED });
    return { ...task, confirmations: page.keys.length, done: page.keys.length >= REQUIRED };
  }));
  return { title: GOAL.title, required: REQUIRED, tasks };
}

async function readImage(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(MAX_IMAGE);
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (length + part.value.length > MAX_IMAGE) {
        await reader.cancel();
        return null;
      }
      bytes.set(part.value, length);
      length += part.value.length;
    }
  } finally {
    reader.releaseLock();
  }
  if (length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[length - 2] !== 255 || bytes[length - 1] !== 217) return null;
  return bytes.buffer.slice(0, length);
}

export async function onRequestGet({ request, env }) {
  if (!available(env)) return json({ error: "Community-Daten sind gerade nicht verfügbar." }, 503);
  const params = new URL(request.url).searchParams;
  const kv = env.PLAYER_DATA;
  try {
    if (params.has("image")) {
      const image = params.get("image");
      if (!IMAGE_KEY.test(image)) return json({ error: "Bild nicht gefunden." }, 404);
      const [week, id] = image.split("/");
      const blob = await kv.get(buildPrefix(week) + id, "arrayBuffer");
      if (!blob) return json({ error: "Bild nicht gefunden." }, 404);
      return new Response(blob, {
        headers: {
          "content-type": "image/jpeg",
          "x-content-type-options": "nosniff",
          "cache-control": "public, max-age=3600"
        }
      });
    }
    const week = monday();
    if (params.get("history") === "1") {
      const offset = Number(params.get("offset") || 1);
      if (!Number.isInteger(offset) || offset < 1 || offset > 5200) return json({ error: "Ungültige Woche." }, 400);
      const weeks = [0, 1, 2, 3].map(index => moveDays(week, -(offset + index) * 7)).filter(value => value >= "2026-11-30");
      const archived = await Promise.all(weeks.map(async value => {
        const [winner] = await weekBuilds(kv, value);
        return winner?.votes > 0 ? winner : null;
      }));
      return json({
        winners: archived.filter(Boolean),
        next: moveDays(week, -(offset + 4) * 7) >= "2026-11-30" ? offset + 4 : null
      });
    }
    const [builds, goal] = await Promise.all([weekBuilds(kv, week), goalState(kv)]);
    return json({ week, builds, goal });
  } catch {
    return json({ error: "Community-Daten konnten nicht geladen werden." }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return json({ error: "Ungültige Anfrage." }, 403);
  const id = request.headers.get("x-pasch-id") || "";
  if (!ID.test(id)) return json({ error: "Browser konnte nicht erkannt werden." }, 400);
  if (!available(env)) return json({ error: "Community-Daten sind gerade nicht verfügbar." }, 503);

  const kv = env.PLAYER_DATA;
  const action = url.searchParams.get("action");
  const week = monday();
  try {
    const author = await entryId(id, env);
    if (action === "build") {
      const key = buildPrefix(week) + author;
      if (await kv.get(key, "arrayBuffer")) return json({ error: "Du hast diese Woche bereits ein Bauwerk eingereicht." }, 409);
      let title;
      try { title = decodeURIComponent(request.headers.get("x-build-title") || "").trim(); }
      catch { return json({ error: "Ungültiger Titel." }, 400); }
      if (title.length < 3 || title.length > 50 || /[\u0000-\u001f\u007f]/.test(title)) {
        return json({ error: "Der Titel muss aus 3 bis 50 Zeichen bestehen." }, 400);
      }
      if (request.headers.get("content-type") !== "image/jpeg") return json({ error: "Bitte lade ein Bild hoch." }, 415);
      const data = await readImage(request);
      if (!data) return json({ error: "Bild ungültig oder größer als 600 KB." }, 400);
      const build = { id: author, title, submittedAt: new Date().toISOString() };
      await kv.put(key, data, { metadata: build });
      return json({ build: { ...build, week, votes: 0 } });
    }
    if (action === "vote") {
      const target = request.headers.get("x-pasch-target") || "";
      if (!/^[a-f0-9]{24}$/.test(target) || !await kv.get(buildPrefix(week) + target, "arrayBuffer")) {
        return json({ error: "Bauwerk wurde nicht gefunden." }, 404);
      }
      const key = votePrefix(week) + author;
      const previous = await kv.get(key);
      if (previous && previous !== target) return json({ error: "Du hast diese Woche bereits abgestimmt." }, 409);
      if (!previous) await kv.put(key, target, { metadata: { target } });
      return json({ week, target });
    }
    if (action === "goal") {
      const task = GOAL.tasks.find(({ id: taskId }) => taskId === request.headers.get("x-pasch-target"));
      if (!task) return json({ error: "Aufgabe wurde nicht gefunden." }, 404);
      const key = taskPrefix(task.id) + author;
      const recorded = await kv.get(key);
      if (!recorded) await kv.put(key, "1");
      return json({ task: task.id, added: !recorded });
    }
    return json({ error: "Ungültige Aktion." }, 400);
  } catch {
    return json({ error: "Änderung konnte nicht gespeichert werden. Versuch es gleich nochmal." }, 503);
  }
}
