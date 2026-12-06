import { today, monday, moveDays } from "../lib/community.js";

const NAME = /^[A-Za-z0-9_-]{3,16}$/;
const BROWSER_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PREFIX = "5erpasch:doener:v1:";
const CUP_PREFIX = "5erpasch:doener-cup:v1:";
const FIRST_CUP_WEEK = "2026-11-30";

function weeklyScoreKey(week, day, { id, score }) {
  const rank = String(100 - score).padStart(2, "0");
  return CUP_PREFIX + week + ":" + rank + ":" + day + ":" + id;
}

async function weeklyWinner(kv, week, recentDays) {
  const [stored, ...dailyPages] = await Promise.all([
    kv.list({ prefix: CUP_PREFIX + week + ":", limit: 1 }),
    ...recentDays.map(day => kv.list({ prefix: PREFIX + day + ":", limit: 1 }))
  ]);

  let best = stored.keys[0];
  let needsBackfill = false;
  dailyPages.forEach((page, index) => {
    const entry = page.keys[0]?.metadata;
    if (!entry) return;
    const name = weeklyScoreKey(week, recentDays[index], entry);
    if (!best || name < best.name) {
      best = { name, metadata: { name: entry.name, score: entry.score } };
      needsBackfill = true;
    }
  });

  // Preserve a daily winner that predates the cup before its daily KV entry expires.
  if (needsBackfill) {
    await kv.put(best.name, "1", { metadata: best.metadata }).catch(() => {});
  }
  return { week, winner: best?.metadata || null };
}

async function cupPage(kv, before, day) {
  const currentWeek = monday(day);
  // Daily records expire after 48 hours. Include the extra date around a clock change.
  const recentDays = [0, -1, -2, -3].map(offset => moveDays(day, offset));
  const weeks = [];
  let week = before ? moveDays(currentWeek, -7 * before) : currentWeek;
  for (let index = 0; index < 5 && week >= FIRST_CUP_WEEK; index++) {
    weeks.push(week);
    week = moveDays(week, -7);
  }
  return {
    currentWeek,
    weeks: await Promise.all(weeks.map(value => weeklyWinner(kv, value, recentDays.filter(date => monday(date) === value)))),
    next: week >= FIRST_CUP_WEEK ? before + weeks.length : null
  };
}

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function available(env) {
  return env.PLAYER_DATA && typeof env.PLAYER_SYNC_TOKEN === "string" && env.PLAYER_SYNC_TOKEN.length >= 32;
}

export async function onRequestGet({ request, env }) {
  if (!available(env)) return reply({ error: "Rangliste ist gerade nicht verfügbar." }, 503);
  const day = today();
  const params = new URL(request.url).searchParams;
  if (params.get("cup") === "1") {
    const offset = Number(params.get("offset") || 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > 5200) return reply({ error: "Ungültige Woche." }, 400);
    try { return reply(await cupPage(env.PLAYER_DATA, offset, day)); }
    catch { return reply({ error: "Wochenpokal konnte nicht geladen werden." }, 503); }
  }
  const cursor = params.get("day") === day ? params.get("cursor") || undefined : undefined;
  if (cursor && cursor.length > 2048) return reply({ error: "Ungültige Seite." }, 400);
  try {
    const page = await env.PLAYER_DATA.list({ prefix: PREFIX + day + ":", limit: 25, cursor });
    const entries = page.keys.map(key => key.metadata).filter(Boolean);
    return reply({ day, entries, nextCursor: page.list_complete ? null : page.cursor });
  } catch {
    return reply({ error: "Rangliste konnte nicht geladen werden." }, 503);
  }
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return reply({ error: "Ungültige Anfrage." }, 403);

  const id = request.headers.get("x-doener-id") || "";
  const name = request.headers.get("x-doener-name") || "";
  if (!NAME.test(name) || !BROWSER_ID.test(id)) return reply({ error: "Ungültiger Spitzname oder Browser." }, 400);
  if (!available(env)) return reply({ error: "Rangliste ist gerade nicht verfügbar." }, 503);

  const day = today();
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(env.PLAYER_SYNC_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(PREFIX + day + ":" + id.toLowerCase())));
    const score = 1 + new DataView(digest.buffer).getUint32(0) % 100;
    const publicId = Array.from(digest.subarray(4, 16), byte => byte.toString(16).padStart(2, "0")).join("");
    // KV sorts keys lexicographically, so the first page contains the highest scores.
    const storageKey = PREFIX + day + ":" + String(100 - score).padStart(2, "0") + ":" + publicId;
    const existing = await env.PLAYER_DATA.get(storageKey, "json");
    const entry = existing || { id: publicId, name, score };
    if (!existing) {
      await env.PLAYER_DATA.put(storageKey, JSON.stringify(entry), { metadata: entry, expirationTtl: 172800 });
    }
    const weeklyKey = weeklyScoreKey(monday(day), day, entry);
    if (!await env.PLAYER_DATA.get(weeklyKey)) {
      await env.PLAYER_DATA.put(weeklyKey, "1", { metadata: { name: entry.name, score: entry.score } });
    }
    return reply({ day, entry });
  } catch {
    return reply({ error: "Wertung konnte nicht gespeichert werden. Versuch es gleich nochmal." }, 503);
  }
}
