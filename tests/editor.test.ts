import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const tmp = mkdtempSync(path.join(os.tmpdir(), "vidora-test-"));
process.env.DOWNLOAD_DIR = path.join(tmp, "dl");
process.env.CORS_ORIGINS = "https://web.example";

const ffmpeg = path.resolve("bin/ffmpeg");
const ffprobe = path.resolve("bin/ffprobe");
let server: http.Server;
let base = "";

const make = (name: string, args: string[]) => {
  const file = path.join(tmp, name);
  execFileSync(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args, file]);
  return file;
};

const upload = async (file: string, name = path.basename(file)) => {
  const response = await fetch(`${base}/editor/sources`, {
    method: "PUT",
    body: readFileSync(file),
    headers: { "content-type": "application/octet-stream", "x-filename": name },
  });
  return { status: response.status, body: (await response.json()) as any };
};

const uploadOk = async (file: string) => {
  const { status, body } = await upload(file);
  assert.equal(status, 201, JSON.stringify(body));
  return body.data;
};

const post = (project: unknown) =>
  fetch(`${base}/editor/renders`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(project) });

const render = async (project: unknown) => {
  const response = await post(project);
  const created = (await response.json()) as any;
  assert.equal(response.status, 201, JSON.stringify(created));
  const id = created.data.id;
  for (;;) {
    const state = ((await (await fetch(`${base}/editor/renders/${id}`)).json()) as any).data;
    if (state.status === "failed") assert.fail(state.error);
    if (state.status === "completed") break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const output = path.join(tmp, `${id}.out`);
  writeFileSync(output, Buffer.from(await (await fetch(`${base}/editor/renders/${id}/file`)).arrayBuffer()));
  return JSON.parse(execFileSync(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", output]).toString());
};

let red: any, blue: any, photo: any, tone: any;

before(async () => {
  const { default: app } = await import("../src/app");
  const { startEgressProxy } = await import("../src/app/modules/download/download.guard");
  await startEgressProxy();
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;

  const av = (color: string, name: string) =>
    make(name, ["-f", "lavfi", "-i", `color=${color}:s=640x360:r=25:d=4`, "-f", "lavfi", "-i", "sine=f=440:d=4", "-shortest", "-pix_fmt", "yuv420p"]);
  red = await uploadOk(av("red", "red.mp4"));
  blue = await uploadOk(av("blue", "blue.mp4"));
  photo = await uploadOk(make("photo.png", ["-f", "lavfi", "-i", "color=green:s=200x200", "-frames:v", "1"]));
  tone = await uploadOk(make("tone.m4a", ["-f", "lavfi", "-i", "sine=f=880:d=5"]));
});

after(() => {
  server?.closeAllConnections();
  server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

const clip = (id: string, extra = {}) => ({ sourceId: id, in: 0, out: 3, ...extra });
const stream = (data: any, type: string) => data.streams.find((s: any) => s.codec_type === type);

test("source kinds are detected", () => {
  assert.equal(red.kind, "video");
  assert.equal(photo.kind, "image");
  assert.equal(tone.kind, "audio");
});

test("multi-clip export with transition, text, overlay and audio track", async () => {
  const data = await render({
    canvas: { aspect: "9:16", background: "#101010" },
    clips: [
      clip(red.id, { speed: 2, filter: "warm", transition: { type: "fade", duration: 0.5 } }),
      clip(blue.id, { fit: "cover", rotate: 90, transition: { type: "wipe", duration: 0.5 } }),
      { sourceId: photo.id, in: 0, out: 2 },
    ],
    texts: [
      { content: "Hello 100% 'world': [x]; drawtext=evil", start: 0, end: 2 },
      { content: "Second", start: 2, end: 4, x: 0.5, y: 0.2, background: false },
    ],
    overlays: [{ sourceId: photo.id, start: 1, end: 3, scale: 0.25, opacity: 0.8 }],
    audio: [{ sourceId: tone.id, start: 0.5, in: 0, out: 3, volume: 0.5, fadeIn: 0.5, fadeOut: 0.5 }],
    output: { format: "mp4", quality: "original" },
  });
  assert.equal(stream(data, "video").width % 2, 0);
  assert.ok(stream(data, "video").height > stream(data, "video").width, "9:16 canvas is portrait");
  assert.ok(stream(data, "video").height <= 640);
  assert.ok(stream(data, "audio"));
  assert.ok(Math.abs(Number(data.format.duration) - 5.5) < 0.3, `duration ${data.format.duration}`);
});

test("output height is capped by MAX_RENDER_HEIGHT and quality", async () => {
  const data = await render({ clips: [clip(red.id, { out: 1 })], output: { quality: "1080" } });
  assert.equal(stream(data, "video").height, 360);
  assert.equal(stream(data, "video").width, 640);
});

test("mp3 export skips video entirely", async () => {
  const data = await render({ clips: [clip(red.id), clip(blue.id)], output: { format: "mp3" } });
  assert.equal(stream(data, "video"), undefined);
  assert.equal(stream(data, "audio").codec_name, "mp3");
  assert.ok(Math.abs(Number(data.format.duration) - 6) < 0.3);
});

test("muted clips with no audio track export silently", async () => {
  const data = await render({ clips: [clip(red.id, { mute: true, out: 1 })] });
  assert.equal(stream(data, "audio"), undefined);
});

test("playlist and concat files are rejected on upload", async () => {
  const canary = path.join(tmp, "canary.txt");
  writeFileSync(canary, "CANARY");
  const payloads: Record<string, string> = {
    "lfi.m3u8": `#EXTM3U\n#EXTINF:10.0,\nfile://${canary}\n#EXT-X-ENDLIST\n`,
    "ssrf.m3u8": "#EXTM3U\n#EXTINF:10.0,\nhttp://127.0.0.1:1/x.ts\n#EXT-X-ENDLIST\n",
    "lfi.ffconcat": `ffconcat version 1.0\nfile '${canary}'\n`,
    "not-media.mp4": "<script>alert(1)</script>",
  };
  for (const [name, content] of Object.entries(payloads)) {
    const file = path.join(tmp, name);
    writeFileSync(file, content);
    const { status } = await upload(file);
    assert.equal(status, 400, name);
  }
});

test("hostile upload filenames are neutralised", async () => {
  const file = path.join(tmp, "red.mp4");
  const { status, body } = await upload(file, encodeURIComponent("../../../etc/..\\passwd\r\nX-Evil: 1.mp4"));
  assert.equal(status, 201);
  assert.ok(!/[/\\\r\n]/.test(body.data.filename), body.data.filename);
  assert.ok(!body.data.path, "internal path is not exposed");
});

test("limits and bad input are rejected", async () => {
  const seven = Array.from({ length: 7 }, () => clip(red.id, { out: 1 }));
  assert.equal((await post({ clips: seven })).status, 400);
  assert.equal((await post({ clips: [clip(red.id, { out: 100 })] })).status, 400);
  assert.equal((await post({ clips: [clip(red.id)], canvas: { background: "red;drawtext" } })).status, 400);
  assert.equal((await post({ clips: [clip(red.id)], extra: 1 })).status, 400);
  assert.equal((await post({ clips: [clip("00000000-0000-4000-8000-000000000000")] })).status, 404);
  assert.equal((await post({ clips: [clip(red.id)], overlays: [{ sourceId: red.id, start: 0, end: 1 }] })).status, 400);
  assert.equal((await fetch(`${base}/editor/renders/not-a-uuid`)).status, 404);
});

test("errors do not leak internals", async () => {
  const response = await fetch(`${base}/editor/renders`, { method: "POST", headers: { "content-type": "application/json" }, body: "{bad" });
  const text = await response.text();
  assert.equal(response.status, 400);
  assert.ok(!/node_modules|SyntaxError|at /.test(text), text);
});

test("CORS only allows the configured origin and security headers are set", async () => {
  const evil = await fetch(`${base}/editor/limits`, { headers: { origin: "https://evil.example" } });
  assert.equal(evil.headers.get("access-control-allow-origin"), null);
  const good = await fetch(`${base}/editor/limits`, { headers: { origin: "https://web.example" } });
  assert.equal(good.headers.get("access-control-allow-origin"), "https://web.example");
  assert.equal(good.headers.get("x-powered-by"), null);
  assert.equal(good.headers.get("x-content-type-options"), "nosniff");
  assert.ok(good.headers.get("strict-transport-security"));
});

test("removed routes are gone", async () => {
  for (const route of ["/auth/login", "/user", "/blog", "/download/stream?url=https://example.com"]) {
    assert.equal((await fetch(`${base}${route}`)).status, 404, route);
  }
});
