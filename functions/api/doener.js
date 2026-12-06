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

export async function onRequestGet({ env }) {
  if (!available(env)) return reply({ error: "Rangliste ist gerade nicht verfügbar." }, 503);
  const day = dayFormat.format(new Date());
  const entries = [];
  let cursor;
  try {
    do {
      const page = await env.PLAYER_DATA.list({ prefix: PREFIX + day + ":", limit: 10 - entries.length, cursor });
      for (const { metadata } of page.keys) {
        if (metadata) entries.push(metadata);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && entries.length < 10);
    return reply({ day, entries });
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
