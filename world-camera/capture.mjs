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

// Screen-space cinematic grade for the farm. This changes lighting and color,
// not the recorded terrain. Other waypoints retain their original render.
async function gradeFarm(jpeg) {
  const page = await context.newPage();
  try {
    const encoded = await page.evaluate(async input => {
      const source = new Image();
      source.src = "data:image/jpeg;base64," + input;
      await source.decode();
      const canvas = document.createElement("canvas");
      canvas.width = source.naturalWidth;
      canvas.height = source.naturalHeight;
      const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, alpha: false, antialias: false });
      if (!gl) throw new Error("WebGL is unavailable for the farm grade");
      function compile(type, code) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, code);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
      }
      const vertex = compile(gl.VERTEX_SHADER, `
        attribute vec2 position;
        varying vec2 uv;
        void main() {
          uv = position * 0.5 + 0.5;
          gl_Position = vec4(position, 0.0, 1.0);
        }`);
      const fragment = compile(gl.FRAGMENT_SHADER, `
        precision mediump float;
        varying vec2 uv;
        uniform sampler2D scene;
        uniform vec2 texel;
        float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        vec3 bright(vec2 p) {
          vec3 c = texture2D(scene, clamp(p, 0.0, 1.0)).rgb;
          return c * smoothstep(0.58, 0.93, lum(c));
        }
        void main() {
          // A modest crop emphasizes the farm without changing the saved viewpoint.
          vec2 p = (uv - 0.5) * 0.90 + 0.5;
          vec3 c = texture2D(scene, p).rgb;
          float y = lum(c);
          // Lift dense shadows; give sunlit blocks a warm natural highlight.
          c = pow(max(c, vec3(0.0)), vec3(0.91));
          c = mix(vec3(lum(c)), c, 1.13);
          c = (c - 0.5) * 1.08 + 0.5;
          float light = smoothstep(0.25, 0.85, y);
          c *= mix(vec3(0.98, 1.025, 1.055), vec3(1.095, 1.045, 0.94), light);
          // Wide, subtle bloom from real bright pixels only.
          vec2 d = texel * 5.0;
          vec3 bloom = (bright(p + vec2(d.x, 0.0)) + bright(p - vec2(d.x, 0.0))
                      + bright(p + vec2(0.0, d.y)) + bright(p - vec2(0.0, d.y))) * 0.25;
          c += bloom * 0.065;
          // Soft distance haze and directional warm light in the upper frame.
          float haze = smoothstep(0.64, 0.99, uv.y) * 0.17;
          c = mix(c, vec3(0.73, 0.82, 0.88), haze);
          float warmth = exp(-4.0 * dot(uv - vec2(0.13, 0.91), uv - vec2(0.13, 0.91)));
          c += vec3(0.060, 0.038, 0.011) * warmth;
          vec2 edge = (uv - 0.5) * vec2(1.1, 0.85);
          c *= 1.0 - 0.20 * smoothstep(0.27, 0.73, length(edge));
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`);
      const program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, "position");
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program, "scene"), 0);
      gl.uniform2f(gl.getUniformLocation(program, "texel"), 1 / canvas.width, 1 / canvas.height);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.finish();
      if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error("Farm shader rendering failed");
      return canvas.toDataURL("image/jpeg", 0.92).split(",")[1];
    }, jpeg.toString("base64"));
    const graded = Buffer.from(encoded, "base64");
    if (!await hasTerrain(graded)) throw new Error("Graded image is blank");
    return graded;
  } finally {
    await page.close();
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
      const raw = await capture(waypoint);
      const image = waypoint.id === "creeper-farm" ? await gradeFarm(raw) : raw;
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
