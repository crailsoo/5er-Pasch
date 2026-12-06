import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const output = new URL("../world-camera-output/", import.meta.url);
const { mapUrl, waypoints } = JSON.parse(await readFile(new URL("waypoints.json", import.meta.url), "utf8"));
const base = new URL(mapUrl);
const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const viewPattern = /^[A-Za-z0-9._%~-]+(?::-?\d+(?:\.\d+)?){8}:(?:perspective|flat|freeflight)$/;
if (!["http:", "https:"].includes(base.protocol) || base.username || base.password) throw new Error("Invalid BlueMap URL");
if (!Array.isArray(waypoints) || !waypoints.length) throw new Error("Add at least one waypoint");
const ids = new Set();
for (const { id, title, view } of waypoints) {
  if (!idPattern.test(id) || id.length > 50 || ids.has(id) || !title?.trim() || !viewPattern.test(view)) {
    throw new Error("Invalid waypoint: " + id);
  }
  ids.add(id);
}

const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
});
const context = await browser.newContext({
  viewport: { width: 1400, height: 900 },
  serviceWorkers: "block"
});
await context.route("**/*", route => {
  const url = new URL(route.request().url());
  const liveData = /\/(?:live(?:\/|\.json$)|players\.json$|markers\.json$)/i.test(url.pathname);
  return url.origin === base.origin && !liveData ? route.continue() : route.abort();
});

async function hasTerrain(jpeg) {
  const inspection = await context.newPage();
  try {
    return await inspection.evaluate(async input => {
      const image = new Image();
      image.src = "data:image/jpeg;base64," + input;
      await image.decode();
      const sample = document.createElement("canvas");
      sample.width = 48;
      sample.height = 32;
      const paint = sample.getContext("2d");
      paint.drawImage(image, 0, 0, 48, 32);
      const rgba = paint.getImageData(0, 0, 48, 32).data;
      const colors = new Set();
      for (let pixel = 0; pixel < rgba.length; pixel += 4) {
        colors.add((rgba[pixel] >> 4) * 256 + (rgba[pixel + 1] >> 4) * 16 + (rgba[pixel + 2] >> 4));
      }
      return colors.size >= 16;
    }, jpeg.toString("base64"));
  } finally {
    await inspection.close();
  }
}

async function capture(waypoint) {
  const page = await context.newPage();
  const url = new URL(base);
  url.hash = waypoint.view;
  const mapId = decodeURIComponent(waypoint.view.split(":")[0]);
  const pendingTiles = new Set();
  let lastTileActivity = 0;
  let receivedTile = false;
  function isTile(request) {
    const path = new URL(request.url()).pathname.split("/").map(decodeURIComponent);
    const mapsIndex = path.indexOf("maps");
    return mapsIndex >= 0 && path[mapsIndex + 1] === mapId && path[mapsIndex + 2] === "tiles";
  }
  page.on("request", request => {
    if (isTile(request)) pendingTiles.add(request);
  });
  const tileDone = request => {
    if (pendingTiles.delete(request)) lastTileActivity = Date.now();
  };
  page.on("requestfinished", tileDone);
  page.on("requestfailed", tileDone);
  page.on("response", response => {
    if (response.ok() && isTile(response.request())) receivedTile = true;
  });
  try {
    const response = await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 35000 });
    if (!response?.ok()) throw new Error("BlueMap HTTP " + (response?.status() ?? "unknown"));
    await page.waitForFunction(() => [...document.querySelectorAll("canvas")].some(canvas => {
      const bounds = canvas.getBoundingClientRect();
      return bounds.width >= 500 && bounds.height >= 300;
    }), null, { timeout: 30000 });
    const deadline = Date.now() + 55000;
    while ((!receivedTile || pendingTiles.size || Date.now() - lastTileActivity < 2200) && Date.now() < deadline) {
      await page.waitForTimeout(300);
    }
    if (!receivedTile) throw new Error("No successful map tiles for " + mapId);
    if (pendingTiles.size) throw new Error("BlueMap terrain did not finish loading");
    await page.locator("canvas").evaluateAll(canvases => {
      const area = canvas => canvas.clientWidth * canvas.clientHeight;
      const canvas = canvases.sort((a, b) => area(b) - area(a))[0];
      canvas.dataset.worldCamera = "";
    });
    const jpeg = await page.locator("canvas[data-world-camera]").screenshot({
      type: "jpeg",
      quality: 87,
      timeout: 15000,
      style: "body * { visibility: hidden !important; } canvas[data-world-camera] { visibility: visible !important; }"
    });
    if (!await hasTerrain(jpeg)) throw new Error("BlueMap image is blank");
    return jpeg;
  } finally {
    await page.close();
  }
}

const shots = [];
await mkdir(output, { recursive: true });
try {
  for (const waypoint of waypoints) {
    try {
      const image = await capture(waypoint);
      await writeFile(new URL(waypoint.id + ".jpg", output), image);
      shots.push({ id: waypoint.id, capturedAt: new Date().toISOString() });
      console.log("Captured " + waypoint.id);
    } catch (error) {
      console.error("Skipped " + waypoint.id + ": " + error.message);
    }
  }
  if (!shots.length) throw new Error("No valid capture. Published images are unchanged.");
  await writeFile(new URL("capture.json", output), JSON.stringify(shots));
} finally {
  await browser.close();
}
