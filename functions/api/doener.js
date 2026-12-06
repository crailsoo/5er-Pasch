const NAME = /^[A-Za-z0-9_-]{3,16}$/;
const BROWSER_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PREFIX = "5erpasch:doener:v1:";
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short" });

function reply(data, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function available(env) {
  return env.PLAYER_DATA && typeof env.PLAYER_SYNC_TOKEN === "string" && env.PLAYER_SYNC_TOKEN.length >= 32;
}

export async function onRequestGet({ request, env }) {
  if (!available(env)) return reply({ error: "Rangliste ist gerade nicht verfügbar." }, 503);
  const day = dayFormat.format(new Date());
  const params = new URL(request.url).searchParams;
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

  const day = dayFormat.format(new Date());
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encoder.encode(env.PLAYER_SYNC_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(PREFIX + day + ":" + id.toLowerCase())));
    const score = 1 + new DataView(digest.buffer).getUint32(0) % 100;
    const publicId = Array.from(digest.subarray(4, 16), byte => byte.toString(16).padStart(2, "0")).join("");
    // KV sorts keys lexicographically, so the first page contains the highest scores.
    const storageKey = PREFIX + day + ":" + String(100 - score).padStart(2, "0") + ":" + publicId;
    const existing = await env.PLAYER_DATA.get(storageKey, "json");
    if (existing) return reply({ day, entry: existing });

    const entry = { id: publicId, name, score };
    await env.PLAYER_DATA.put(storageKey, JSON.stringify(entry), { metadata: entry, expirationTtl: 172800 });
    return reply({ day, entry });
  } catch {
    return reply({ error: "Wertung konnte nicht gespeichert werden. Versuch es gleich nochmal." }, 503);
  }
}
