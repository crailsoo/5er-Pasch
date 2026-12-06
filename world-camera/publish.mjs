import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.argv[2]);
const previousPath = join(root, "camera.json");
const output = new URL("../world-camera-output/", import.meta.url);
const { waypoints } = JSON.parse(await readFile(new URL("waypoints.json", import.meta.url), "utf8"));
const captures = JSON.parse(await readFile(new URL("capture.json", output), "utf8"));
let previous = [];
try {
  previous = JSON.parse(await readFile(previousPath, "utf8")).shots;
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const files = new Set();
const shots = [];
await mkdir(join(root, "shots"), { recursive: true });
for (const { id, title, view } of waypoints) {
  const capture = captures.find(shot => shot.id === id);
  let filename, capturedAt;
  if (capture) {
    capturedAt = capture.capturedAt;
    filename = id + "-" + Date.parse(capturedAt) + ".jpg";
    await copyFile(new URL(id + ".jpg", output), join(root, "shots", filename));
  } else {
    const old = previous.find(shot => shot.id === id && shot.view === view);
    if (!old) continue;
    ({ filename, capturedAt } = old);
  }
  files.add(filename);
  shots.push({ id, title, view, filename, capturedAt });
}

for (const filename of await readdir(join(root, "shots"))) {
  const timestamp = /^([a-z0-9-]+)-(\d{13})\.jpg$/.exec(filename)?.[2];
  // Give cached manifests time to expire before deleting their image files.
  if (timestamp && !files.has(filename) && Date.now() - Number(timestamp) > 48 * 60 * 60 * 1000) {
    await rm(join(root, "shots", filename));
  }
}
await writeFile(previousPath, JSON.stringify({ shots }, null, 2) + "\n");
