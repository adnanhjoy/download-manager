import { ChildProcess, execFile, spawn } from "child_process";
import { randomUUID } from "crypto";
import { createWriteStream, existsSync, mkdirSync } from "fs";
import { copyFile, link, rm, stat, writeFile } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { promisify } from "util";
import httpStatus from "http-status";
import { config } from "../../../config/index.js";
import ApiError from "../../../errors/ApiError.js";
import { logger } from "../../../utils/logger.js";
import { downloadEngine } from "../download/download.engine.js";
import { sanitizeFilename } from "../download/download.utils.js";
import { buildRenderArgs, INPUT_FORMATS, RenderSource } from "./editor.ffmpeg.js";
import { IEditorRender, IEditorSource, IProject, SourceKind } from "./editor.interface.js";

const execFileAsync = promisify(execFile);

const limits = config.editor;
const EDITOR_DIR = path.resolve(process.cwd(), config.downloadDir, "editor");
const UPLOAD_LIMIT = limits.maxUploadMb * 1024 * 1024;
const DISK_LIMIT = limits.maxDiskMb * 1024 * 1024;
const TTL = limits.ttlMinutes * 60 * 1000;
const MAX_DIMENSION = 8192;
const IMAGE_FORMATS = ["png_pipe", "jpeg_pipe", "webp_pipe", "image2"];
const FONT_FILE = path.resolve(process.cwd(), "assets", "fonts", "Anton-Regular.ttf");
const allowedFormats = new Set(INPUT_FORMATS.split(","));

const binary = (name: "ffmpeg" | "ffprobe") => {
  const bundled = path.resolve(process.cwd(), "bin", process.platform === "win32" ? `${name}.exe` : name);
  return existsSync(bundled) ? bundled : name;
};

interface InternalRender {
  render: IEditorRender;
  project: IProject;
  dir: string;
  outputPath: string;
  process: ChildProcess | null;
}

const tooLarge = () => new ApiError(httpStatus.REQUEST_ENTITY_TOO_LARGE, `File is larger than ${limits.maxUploadMb} MB.`);
const noSpace = () => new ApiError(httpStatus.INSUFFICIENT_STORAGE, "The server is out of editing space. Try again later.");

class EditorEngine {
  private sources = new Map<string, RenderSource>();
  private renders = new Map<string, InternalRender>();
  private queue: string[] = [];
  private running = 0;
  private uploading = 0;
  private reserved = 0;

  constructor() {
    mkdirSync(EDITOR_DIR, { recursive: true });
    setInterval(() => this.cleanupExpired(), 60 * 1000).unref();
  }

  getLimits() {
    return {
      maxUploadMb: limits.maxUploadMb,
      maxRenderHeight: limits.maxRenderHeight,
      maxOutputSeconds: limits.maxOutputSeconds,
      maxClips: limits.maxClips,
    };
  }

  private usedBytes() {
    let used = this.reserved;
    for (const source of this.sources.values()) used += source.size;
    for (const { render } of this.renders.values()) used += render.size || 0;
    return used;
  }

  async upload(stream: Readable, rawName: string, declaredSize: number | null): Promise<IEditorSource> {
    if (declaredSize && declaredSize > UPLOAD_LIMIT) throw tooLarge();
    if (declaredSize && this.usedBytes() + declaredSize > DISK_LIMIT) throw noSpace();
    if (this.uploading >= limits.maxConcurrentUploads) {
      throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, "The server is busy. Try again shortly.");
    }

    const id = randomUUID();
    const dir = path.join(EDITOR_DIR, "sources", id);
    const filePath = path.join(dir, "source");
    mkdirSync(dir, { recursive: true });

    this.uploading++;
    let received = 0;
    stream.on("data", (chunk: Buffer) => {
      received += chunk.length;
      this.reserved += chunk.length;
      if (received > UPLOAD_LIMIT) stream.destroy(tooLarge());
      else if (this.usedBytes() > DISK_LIMIT) stream.destroy(noSpace());
    });

    try {
      await pipeline(stream, createWriteStream(filePath, { mode: 0o600 }));
      return await this.register(id, filePath, rawName);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      if (error instanceof ApiError) throw error;
      throw new ApiError(httpStatus.BAD_REQUEST, "Upload failed or the file is not a supported video, audio or image file.");
    } finally {
      this.uploading--;
      this.reserved -= received;
    }
  }

  async fromJob(jobId: string): Promise<IEditorSource> {
    const { filePath: jobFile, filename } = await downloadEngine.getFile(jobId);
    const { size } = await stat(jobFile);
    if (size > UPLOAD_LIMIT) throw tooLarge();
    if (this.usedBytes() + size > DISK_LIMIT) throw noSpace();

    const id = randomUUID();
    const dir = path.join(EDITOR_DIR, "sources", id);
    const filePath = path.join(dir, "source");
    mkdirSync(dir, { recursive: true });
    try {
      await link(jobFile, filePath).catch(() => copyFile(jobFile, filePath));
      return await this.register(id, filePath, filename);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      if (error instanceof ApiError) throw error;
      throw new ApiError(httpStatus.BAD_REQUEST, "This download can't be edited.");
    }
  }

  private async register(id: string, filePath: string, rawName: string) {
    const probe = await this.probe(filePath);
    const now = Date.now();
    const source: RenderSource = {
      id,
      filename: sanitizeFilename(rawName || "media"),
      size: (await stat(filePath)).size,
      ...probe,
      createdAt: now,
      expiresAt: now + TTL,
      path: filePath,
    };
    this.sources.set(id, source);
    return this.publicSource(source);
  }

  private async probe(filePath: string) {
    const { stdout } = await execFileAsync(
      binary("ffprobe"),
      ["-v", "error", "-protocol_whitelist", "file", "-format_whitelist", INPUT_FORMATS, "-print_format", "json", "-show_format", "-show_streams", filePath],
      { maxBuffer: 10 * 1024 * 1024, timeout: 30000 },
    );
    const data = JSON.parse(stdout);
    const formats = String(data.format?.format_name || "").split(",");
    if (!formats.some((format) => allowedFormats.has(format))) throw new Error("Unsupported container");

    const streams: any[] = data.streams || [];
    const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
    const audio = streams.find((s) => s.codec_type === "audio");
    const isImage = formats.some((format) => IMAGE_FORMATS.includes(format));
    const duration = Number(data.format?.duration) || Number(video?.duration) || Number(audio?.duration) || 0;
    if (!video && !audio) throw new Error("No media streams");
    if (!isImage && !duration) throw new Error("No duration");

    const rotation = Number(video?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation) || 0;
    const swap = Math.abs(rotation) % 180 === 90;
    const width = Number(swap ? video?.height : video?.width) || 0;
    const height = Number(swap ? video?.width : video?.height) || 0;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION) throw new Error("Dimensions too large");

    const kind: SourceKind = isImage ? "image" : video ? "video" : "audio";
    return { kind, duration: isImage ? 0 : duration, width, height, hasVideo: !!video, hasAudio: !!audio };
  }

  removeSource(id: string) {
    const source = this.sources.get(id);
    if (!source) return;
    const inUse = [...this.renders.values()].some(
      ({ render, project }) =>
        (render.status === "queued" || render.status === "rendering") &&
        [...project.clips, ...project.overlays, ...project.audio].some((item) => item.sourceId === id),
    );
    if (inUse) return;
    this.sources.delete(id);
    rm(path.dirname(source.path), { recursive: true, force: true }).catch(() => {});
  }

  private buildArgs(project: IProject, textFiles: string[], outputPath: string) {
    return buildRenderArgs({
      project,
      sources: this.sources,
      textFiles,
      fontFile: existsSync(FONT_FILE) ? FONT_FILE : null,
      outputPath,
      limits: {
        maxRenderHeight: limits.maxRenderHeight,
        maxOutputSeconds: limits.maxOutputSeconds,
        maxClips: limits.maxClips,
        preset: limits.preset,
        maxOutputBytes: Math.max(1024 * 1024, DISK_LIMIT - this.usedBytes()),
      },
    });
  }

  render(project: IProject): IEditorRender {
    const id = randomUUID();
    const dir = path.join(EDITOR_DIR, "renders", id);
    const ext = project.output.format;
    const outputPath = path.join(dir, `output.${ext}`);
    const { duration } = this.buildArgs(project, project.texts.map(() => ""), outputPath);

    if (this.queue.length >= 10) throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, "The export queue is full. Try again shortly.");

    mkdirSync(dir, { recursive: true });
    const first = this.sources.get(project.clips[0].sourceId)!;
    const base = path.parse(first.filename).name.slice(0, 120) || "video";
    const now = Date.now();

    const internal: InternalRender = {
      render: {
        id,
        status: "queued",
        progress: 0,
        duration,
        filename: `${base} (edited).${ext}`,
        size: null,
        error: null,
        createdAt: now,
        completedAt: null,
        expiresAt: now + TTL,
      },
      project,
      dir,
      outputPath,
      process: null,
    };
    for (const { sourceId } of [...project.clips, ...project.overlays, ...project.audio]) {
      const source = this.sources.get(sourceId)!;
      source.expiresAt = Math.max(source.expiresAt, internal.render.expiresAt);
    }

    this.renders.set(id, internal);
    this.queue.push(id);
    this.pump();
    return { ...internal.render };
  }

  getRender(id: string): IEditorRender {
    return { ...this.requireRender(id).render };
  }

  cancel(id: string): IEditorRender {
    const internal = this.requireRender(id);
    if (internal.render.status === "queued" || internal.render.status === "rendering") {
      internal.render.status = "cancelled";
      this.queue = this.queue.filter((queued) => queued !== id);
      internal.process?.kill("SIGKILL");
    }
    return { ...internal.render };
  }

  removeRender(id: string) {
    const internal = this.renders.get(id);
    if (!internal) return;
    this.cancel(id);
    this.renders.delete(id);
    rm(internal.dir, { recursive: true, force: true }).catch(() => {});
  }

  getRenderFile(id: string) {
    const internal = this.requireRender(id);
    if (internal.render.status !== "completed") throw new ApiError(httpStatus.CONFLICT, "Render is not finished yet.");
    if (!existsSync(internal.outputPath)) throw new ApiError(httpStatus.GONE, "Rendered file has expired on the server.");
    return { filePath: internal.outputPath, filename: internal.render.filename };
  }

  private pump() {
    while (this.running < limits.maxConcurrentRenders && this.queue.length) {
      const internal = this.renders.get(this.queue.shift()!);
      if (!internal || internal.render.status !== "queued") continue;
      this.running++;
      this.run(internal).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async run(internal: InternalRender) {
    const { render, project } = internal;
    render.status = "rendering";

    try {
      // drawtext reads captions from files, so user text never passes through filter escaping.
      const textFiles = await Promise.all(
        project.texts.map(async (text, i) => {
          const file = path.join(internal.dir, `text${i}.txt`);
          await writeFile(file, text.content, "utf8");
          return file;
        }),
      );
      const { args, duration } = this.buildArgs(project, textFiles, internal.outputPath);

      await new Promise<void>((resolve, reject) => {
        const child = spawn(binary("ffmpeg"), args);
        internal.process = child;
        let stderr = "";
        const timeout = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error(`timed out after ${limits.renderTimeoutMinutes} minutes`));
        }, limits.renderTimeoutMinutes * 60 * 1000);

        child.stdout.on("data", (chunk: Buffer) => {
          const matches = [...chunk.toString().matchAll(/out_time_us=(\d+)/g)];
          const last = matches[matches.length - 1];
          if (last && duration > 0) render.progress = Math.min(99, (Number(last[1]) / 1e6 / duration) * 100);
        });
        child.stderr.on("data", (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-4000);
        });
        child.on("error", reject);
        child.on("close", (code) => {
          clearTimeout(timeout);
          internal.process = null;
          if (code === 0) resolve();
          else reject(new Error(stderr.slice(-800) || `ffmpeg exited with code ${code}`));
        });
      });

      if ((render.status as string) === "cancelled") return;
      render.size = (await stat(internal.outputPath)).size;
      render.progress = 100;
      render.status = "completed";
      render.completedAt = Date.now();
    } catch (error: any) {
      if ((render.status as string) === "cancelled") return;
      logger.error(`render ${render.id} failed: ${error.message}`);
      render.status = "failed";
      render.error = error instanceof ApiError ? error.message : "Export failed. Try a shorter or simpler project.";
    }
  }

  private requireRender(id: string) {
    const internal = this.renders.get(id);
    if (!internal) throw new ApiError(httpStatus.NOT_FOUND, "Render not found or expired.");
    return internal;
  }

  private publicSource({ path: _, ...source }: RenderSource): IEditorSource {
    return source;
  }

  private cleanupExpired() {
    const now = Date.now();
    for (const [id, internal] of this.renders) {
      if (internal.render.expiresAt <= now) this.removeRender(id);
    }
    for (const [id, source] of this.sources) {
      if (source.expiresAt <= now) this.removeSource(id);
    }
  }
}

export const editorEngine = new EditorEngine();
