import { ChildProcess, spawn } from "child_process";
import { randomUUID } from "crypto";
import { EventEmitter } from "events";
import { existsSync, mkdirSync, rmSync } from "fs";
import { rm, stat } from "fs/promises";
import path from "path";
import httpStatus from "http-status";
import ApiError from "../../../errors/ApiError.js";
import {
  DirectProbe,
  DirectState,
  downloadDirect,
  probeDirect,
} from "./download.direct.js";
import { getCached } from "./download.service.js";
import {
  ICreateJobInput,
  IDownloadJob,
  JobStatus,
} from "./download.interface.js";
import {
  assertBinary,
  assertPublicUrl,
  detectPlatform,
  getCookieArgs,
  getFfmpegArgs,
  sanitizeFilename,
  toApiError,
} from "./download.utils.js";

const DOWNLOAD_DIR =
  process.env.DOWNLOAD_DIR || path.resolve(process.cwd(), "downloads");
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT_DOWNLOADS) || 3;
const DIRECT_CONNECTIONS = Number(process.env.DIRECT_CONNECTIONS) || 8;
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB) || 4096;
const FILE_TTL = (Number(process.env.FILE_TTL_MINUTES) || 60) * 60 * 1000;
const MAX_JOBS = 1000;
const EMIT_INTERVAL = 300;

const ACTIVE: JobStatus[] = ["starting", "downloading", "processing"];
const FINISHED: JobStatus[] = ["completed", "failed", "cancelled"];

const POSTPROCESSOR_STAGES: Record<string, string> = {
  Merger: "Merging video & audio",
  ExtractAudio: "Converting audio",
  EmbedThumbnail: "Embedding cover art",
  EmbedSubtitle: "Embedding subtitles",
  FFmpegMetadata: "Writing metadata",
  Metadata: "Writing metadata",
  VideoRemuxer: "Converting container",
  MoveFiles: "Finalizing",
};

interface InternalJob {
  job: IDownloadJob;
  dir: string;
  subtitles: boolean;
  filePath: string | null;
  process: ChildProcess | null;
  abort: AbortController | null;
  stopReason: "pause" | "cancel" | null;
  direct: { probe: DirectProbe; state: DirectState } | null;
  streams: Map<string, { downloaded: number; total: number | null }>;
  expected: { id: string; size: number | null }[];
  lastEmit: number;
}

const toNumber = (value: string | undefined) => {
  const parsed = Number(value);
  return value && value !== "NA" && Number.isFinite(parsed) ? parsed : null;
};

// yt-dlp format selection for each quality option shown in the UI
const buildMediaArgs = (optionId: string, subtitles: boolean) => {
  const sort = ["-S", "res,fps,vcodec:h264,acodec:m4a"];
  const merge = ["--merge-output-format", "mp4/mkv"];
  const subs = subtitles
    ? ["--write-subs", "--sub-langs", "en.*,bn.*,-live_chat", "--embed-subs"]
    : [];

  if (optionId === "a:mp3" || optionId === "a:m4a") {
    return [
      "-f",
      optionId === "a:m4a" ? "ba[ext=m4a]/ba/b" : "ba/b",
      "-x",
      "--audio-format",
      optionId.slice(2),
      "--audio-quality",
      "0",
      "--embed-thumbnail",
    ];
  }

  const height = optionId.match(/^v:(\d+)$/)?.[1];
  if (height) {
    return [
      "-f",
      `bv*[height<=${height}]+ba/b[height<=${height}]/bv*+ba/b`,
      ...sort,
      ...merge,
      ...subs,
    ];
  }

  return ["-f", "bv*+ba/b", ...sort, ...merge, ...subs];
};

class DownloadEngine extends EventEmitter {
  private jobs = new Map<string, InternalJob>();

  constructor() {
    super();
    this.setMaxListeners(0);

    // Files from a previous server run have no job attached anymore
    rmSync(DOWNLOAD_DIR, { recursive: true, force: true });
    mkdirSync(DOWNLOAD_DIR, { recursive: true });

    setInterval(() => this.cleanupExpired(), 60 * 1000).unref();
  }

  async create(input: ICreateJobInput): Promise<IDownloadJob> {
    if (this.jobs.size >= MAX_JOBS) this.cleanupExpired(true);
    if (this.jobs.size >= MAX_JOBS) {
      throw new ApiError(
        httpStatus.SERVICE_UNAVAILABLE,
        "Server download queue is full. Please try again later.",
      );
    }

    await assertPublicUrl(input.url);
    const cached = getCached(input.url);
    const id = randomUUID();
    const now = Date.now();
    const kind = input.optionId === "file" ? "file" : "media";

    const job: IDownloadJob = {
      id,
      url: input.url,
      optionId: input.optionId,
      title: (input.title || cached?.title || "Download").slice(0, 300),
      thumbnail: (input.thumbnail || cached?.thumbnail || "").slice(0, 2000),
      platform: detectPlatform(input.url),
      kind,
      status: "queued",
      stage: "Waiting in queue",
      progress: 0,
      downloadedBytes: 0,
      totalBytes: null,
      speed: 0,
      eta: null,
      connections: 0,
      filename: null,
      error: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      expiresAt: null,
    };

    this.jobs.set(id, {
      job,
      dir: path.join(DOWNLOAD_DIR, id),
      subtitles: !!input.subtitles,
      filePath: null,
      process: null,
      abort: null,
      stopReason: null,
      direct: null,
      streams: new Map(),
      expected: [],
      lastEmit: 0,
    });

    this.emitUpdate(this.jobs.get(id)!, true);
    this.schedule();
    return job;
  }

  list(ids: string[]) {
    return ids
      .map((id) => this.jobs.get(id)?.job)
      .filter((job): job is IDownloadJob => !!job);
  }

  pause(id: string) {
    const internal = this.require(id);
    const { status } = internal.job;

    if (status === "queued") {
      this.set(internal, {
        status: "paused",
        stage: "Paused",
        speed: 0,
        expiresAt: Date.now() + FILE_TTL,
      });
    } else if (ACTIVE.includes(status)) {
      this.stop(internal, "pause");
    }
    return internal.job;
  }

  resume(id: string) {
    const internal = this.require(id);
    if (["paused", "failed"].includes(internal.job.status)) {
      this.set(internal, {
        status: "queued",
        stage: "Waiting in queue",
        error: null,
        expiresAt: null,
      });
      this.schedule();
    }
    return internal.job;
  }

  cancel(id: string) {
    const internal = this.require(id);
    if (ACTIVE.includes(internal.job.status)) {
      this.stop(internal, "cancel");
    } else if (internal.job.status !== "completed") {
      this.finishCancelled(internal);
    }
    return internal.job;
  }

  remove(id: string) {
    const internal = this.jobs.get(id);
    if (!internal) return;
    if (ACTIVE.includes(internal.job.status)) this.stop(internal, "cancel");
    this.jobs.delete(id);
    rm(internal.dir, { recursive: true, force: true }).catch(() => {});
    this.emit("removed", id);
  }

  async getFile(id: string) {
    const internal = this.require(id);
    if (internal.job.status !== "completed" || !internal.filePath) {
      throw new ApiError(httpStatus.CONFLICT, "Download is not finished yet.");
    }
    if (!existsSync(internal.filePath)) {
      throw new ApiError(httpStatus.GONE, "File has expired on the server.");
    }
    return {
      filePath: internal.filePath,
      filename: internal.job.filename || path.basename(internal.filePath),
    };
  }

  private require(id: string) {
    const internal = this.jobs.get(id);
    if (!internal) {
      throw new ApiError(httpStatus.NOT_FOUND, "Download job not found or expired.");
    }
    return internal;
  }

  private set(internal: InternalJob, patch: Partial<IDownloadJob>, force = true) {
    Object.assign(internal.job, patch, { updatedAt: Date.now() });
    this.emitUpdate(internal, force);
  }

  private emitUpdate(internal: InternalJob, force = false) {
    const now = Date.now();
    if (!force && now - internal.lastEmit < EMIT_INTERVAL) return;
    internal.lastEmit = now;
    this.emit("update", internal.job);
  }

  private stop(internal: InternalJob, reason: "pause" | "cancel") {
    internal.stopReason = reason;
    internal.abort?.abort();

    const child = internal.process;
    if (child?.pid) {
      // Kill the whole process group so ffmpeg children stop too
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
    }
  }

  private finishCancelled(internal: InternalJob) {
    internal.direct = null;
    rm(internal.dir, { recursive: true, force: true }).catch(() => {});
    this.set(internal, {
      status: "cancelled",
      stage: "Cancelled",
      speed: 0,
      eta: null,
      expiresAt: Date.now() + FILE_TTL,
    });
  }

  private schedule() {
    const running = [...this.jobs.values()].filter((j) =>
      ACTIVE.includes(j.job.status),
    ).length;
    const queued = [...this.jobs.values()]
      .filter((j) => j.job.status === "queued")
      .sort((a, b) => a.job.createdAt - b.job.createdAt);

    for (const internal of queued.slice(0, Math.max(0, MAX_CONCURRENT - running))) {
      this.run(internal);
    }
  }

  private async run(internal: InternalJob) {
    internal.stopReason = null;
    this.set(internal, { status: "starting", stage: "Connecting", error: null });
    mkdirSync(internal.dir, { recursive: true });

    try {
      if (internal.job.kind === "file") {
        await this.runDirect(internal);
      } else {
        await this.runMedia(internal);
      }

      if (internal.stopReason) throw new Error("stopped");
      if (!internal.filePath || !existsSync(internal.filePath)) {
        throw new Error("Downloaded file was not created.");
      }

      const { size } = await stat(internal.filePath);
      this.set(internal, {
        status: "completed",
        stage: "Ready to save",
        progress: 100,
        downloadedBytes: size,
        totalBytes: size,
        speed: 0,
        eta: 0,
        connections: 0,
        filename: path.basename(internal.filePath),
        completedAt: Date.now(),
        expiresAt: Date.now() + FILE_TTL,
      });
    } catch (error: any) {
      internal.process = null;
      internal.abort = null;

      if (internal.stopReason === "cancel") {
        this.finishCancelled(internal);
      } else if (internal.stopReason === "pause") {
        this.set(internal, {
          status: "paused",
          stage: "Paused",
          speed: 0,
          eta: null,
          connections: 0,
          expiresAt: Date.now() + FILE_TTL,
        });
      } else {
        console.error("[download job failed]", internal.job.id, error.message);
        this.set(internal, {
          status: "failed",
          stage: "Failed",
          speed: 0,
          eta: null,
          connections: 0,
          error:
            internal.job.kind === "file" && !(error instanceof ApiError)
              ? `Download failed: ${error.message}`
              : toApiError(error).message,
          expiresAt: Date.now() + FILE_TTL,
        });
      }
    } finally {
      internal.process = null;
      internal.abort = null;
      this.schedule();
    }
  }

  private async runMedia(internal: InternalJob) {
    const binary = assertBinary();
    const cookieArgs = await getCookieArgs();
    internal.streams.clear();

    const args = [
      "--no-playlist",
      "--newline",
      "--progress",
      "--no-warnings",
      "--no-check-certificates",
      "--continue",
      "--retries",
      "10",
      "--fragment-retries",
      "10",
      "--extractor-retries",
      "3",
      "--socket-timeout",
      "20",
      // Parallel fragment downloads (HLS/DASH) + chunked HTTP to dodge throttling
      "--concurrent-fragments",
      "8",
      "--http-chunk-size",
      "10M",
      "--max-filesize",
      `${MAX_FILE_SIZE_MB}M`,
      "--embed-metadata",
      "--windows-filenames",
      "--trim-filenames",
      "180",
      ...getFfmpegArgs(),
      ...buildMediaArgs(internal.job.optionId, internal.subtitles),
      "-P",
      internal.dir,
      "-o",
      "%(title).150B.%(ext)s",
      "--no-simulate",
      "--print",
      "before_dl:[meta]%(requested_formats.:.{format_id,filesize,filesize_approx})j|%(format_id)s|%(filesize,filesize_approx)s",
      "--print",
      "after_move:[file]%(filepath)s",
      "--progress-template",
      "download:[dl]%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.format_id)s",
      "--progress-template",
      "postprocess:[pp]%(progress.postprocessor)s|%(progress.status)s",
      ...cookieArgs,
      "--",
      internal.job.url,
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, args, { detached: process.platform !== "win32" });
      internal.process = child;
      let errorLines: string[] = [];
      let buffer = "";

      child.stdout.on("data", (data: Buffer) => {
        buffer += data.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const line of lines) this.handleMediaLine(internal, line.trim());
      });
      child.stderr.on("data", (data: Buffer) => {
        const lines = data.toString().split(/\r?\n/).filter(Boolean);
        errorLines = [...errorLines, ...lines].slice(-20);
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (buffer) this.handleMediaLine(internal, buffer.trim());
        if (code === 0 || internal.stopReason) return resolve();

        const message =
          errorLines.find((line) => line.startsWith("ERROR:")) ||
          errorLines[errorLines.length - 1] ||
          `yt-dlp exited with code ${code}`;
        reject(new Error(message.replace(/^ERROR:\s*/, "")));
      });
    });
  }

  private handleMediaLine(internal: InternalJob, line: string) {
    if (line.startsWith("[meta]")) {
      const [requested, formatId, size] = line.slice(6).split("|");
      try {
        const parsed = JSON.parse(requested);
        if (Array.isArray(parsed)) {
          internal.expected = parsed.map((f: any) => ({
            id: String(f.format_id),
            size: f.filesize || f.filesize_approx || null,
          }));
          return;
        }
      } catch {}
      internal.expected = [{ id: formatId, size: toNumber(size) }];
      return;
    }

    if (line.startsWith("[file]")) {
      internal.filePath = line.slice(6);
      return;
    }

    if (line.startsWith("[pp]")) {
      const [name, status] = line.slice(4).split("|");
      if (status !== "started") return;
      const key = Object.keys(POSTPROCESSOR_STAGES).find((k) => name.includes(k));
      this.set(internal, {
        status: "processing",
        stage: key ? POSTPROCESSOR_STAGES[key] : "Processing",
        speed: 0,
        eta: null,
        progress: 99,
      });
      return;
    }

    if (!line.startsWith("[dl]")) return;

    const [, downloaded, total, estimate, speed, eta, formatId] = line
      .slice(4)
      .split("|");
    internal.streams.set(formatId, {
      downloaded: toNumber(downloaded) || 0,
      total: toNumber(total) ?? toNumber(estimate),
    });

    // Combined progress across the video + audio streams
    const expected = internal.expected.length
      ? internal.expected
      : [...internal.streams.keys()].map((id) => ({ id, size: null }));
    let downloadedBytes = 0;
    let totalBytes = 0;
    let totalKnown = true;
    for (const { id, size } of expected) {
      const stream = internal.streams.get(id);
      downloadedBytes += stream?.downloaded || 0;
      const streamTotal = stream?.total ?? size;
      if (streamTotal) totalBytes += streamTotal;
      else totalKnown = false;
    }

    const index = Math.max(0, expected.findIndex((e) => e.id === formatId));
    const label =
      expected.length > 1
        ? `Downloading ${index === 0 ? "video" : "audio"} (${index + 1}/${expected.length})`
        : "Downloading";
    const progress =
      totalKnown && totalBytes > 0
        ? Math.min(98, (downloadedBytes / totalBytes) * 100)
        : internal.job.progress;
    const speedValue = toNumber(speed) || 0;

    Object.assign(internal.job, {
      status: "downloading",
      stage: label,
      downloadedBytes,
      totalBytes: totalBytes || null,
      progress,
      speed: speedValue,
      eta:
        totalKnown && speedValue > 0
          ? Math.round((totalBytes - downloadedBytes) / speedValue)
          : toNumber(eta),
      connections: 8,
      updatedAt: Date.now(),
    });
    this.emitUpdate(internal);
  }

  private async runDirect(internal: InternalJob) {
    if (!internal.direct) {
      const probe = await probeDirect(internal.job.url);
      if (probe.size && probe.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
        throw new ApiError(
          httpStatus.BAD_REQUEST,
          "File is larger than the server's maximum allowed size.",
        );
      }
      internal.direct = { probe, state: { segments: [], downloadedBytes: 0 } };
      internal.filePath = path.join(
        internal.dir,
        sanitizeFilename(probe.filename, "download"),
      );
    }

    const { probe, state } = internal.direct;
    const connections = probe.resumable ? DIRECT_CONNECTIONS : 1;
    const abort = new AbortController();
    internal.abort = abort;

    let lastBytes = state.downloadedBytes;
    let lastTime = Date.now();
    let speed = 0;

    const report = (force = false) => {
      const total = probe.size;
      Object.assign(internal.job, {
        status: "downloading",
        stage: probe.resumable
          ? `Downloading with ${connections} connections`
          : "Downloading (single connection)",
        downloadedBytes: state.downloadedBytes,
        totalBytes: total,
        progress: total
          ? Math.min(99, (state.downloadedBytes / total) * 100)
          : 0,
        speed,
        eta: total && speed > 0 ? Math.round((total - state.downloadedBytes) / speed) : null,
        connections: probe.resumable
          ? state.segments.filter((s) => s.active).length
          : 1,
        updatedAt: Date.now(),
      });
      this.emitUpdate(internal, force);
    };

    // Speed is a smoothed average sampled once per second
    const ticker = setInterval(() => {
      const now = Date.now();
      const instant = ((state.downloadedBytes - lastBytes) * 1000) / (now - lastTime);
      speed = speed ? speed * 0.6 + instant * 0.4 : instant;
      lastBytes = state.downloadedBytes;
      lastTime = now;
      report(true);
    }, 1000);

    try {
      await downloadDirect({
        url: probe.finalUrl,
        filePath: internal.filePath!,
        size: probe.size,
        resumable: probe.resumable,
        connections,
        state,
        signal: abort.signal,
        onProgress: () => report(),
      });
    } finally {
      clearInterval(ticker);
    }
  }

  private cleanupExpired(aggressive = false) {
    const now = Date.now();
    for (const [id, internal] of this.jobs) {
      const { status, expiresAt } = internal.job;
      const expired = expiresAt !== null && expiresAt <= now;
      if (expired || (aggressive && FINISHED.includes(status))) this.remove(id);
    }
  }
}

export const downloadEngine = new DownloadEngine();
