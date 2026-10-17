import { execFile, spawn } from "child_process";
import { promisify } from "util";
import path from "path";
import os from "os";
import { mkdtemp, readdir, rm, stat } from "fs/promises";
import ApiError from "../../../errors/ApiError.js";
import httpStatus from "http-status";
import {
  assertBinary,
  assertPublicUrl,
  detectPlatform,
  getCookieArgs,
  getFfmpegArgs,
  sanitizeFilename,
  toApiError,
} from "./download.utils.js";
import {
  isDirectFileType,
  probeDirect,
  sniffMediaUrls,
} from "./download.direct.js";
import { IMediaInfo, IQualityOption } from "./download.interface.js";

const execFilePromise = promisify(execFile);

interface CacheEntry {
  data: any;
  expiresAt: number;
}

export type VideoDownload =
  | {
      type: "redirect";
      url: string;
    }
  | {
      type: "file";
      filePath: string;
      filename: string;
      mimeType: string;
      size: number;
      cleanup: () => Promise<void>;
    };

const infoCache = new Map<string, CacheEntry>();
const CACHE_TTL = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 100;
const MAX_PLAYLIST_ENTRIES = 500;

export const getCached = (url: string) => {
  const entry = infoCache.get(url);
  if (entry && entry.expiresAt > Date.now()) return entry.data;
  infoCache.delete(url);
  return null;
};

const setCache = (url: string, data: any) => {
  if (infoCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = infoCache.keys().next().value;
    if (firstKey) infoCache.delete(firstKey);
  }
  infoCache.set(url, { data, expiresAt: Date.now() + CACHE_TTL });
};

const estimateSize = (tbr: number, duration: number): number =>
  tbr && duration ? Math.round((tbr * 1000 * duration) / 8) : 0;

const formatSize = (f: any, duration: number) =>
  f?.filesize || f?.filesize_approx || estimateSize(f?.tbr || 0, duration);

const resolutionLabel = (height: number) => {
  if (height >= 4320) return "8K";
  if (height >= 2160) return "4K";
  if (height >= 1440) return "2K";
  if (height >= 720) return "HD";
  return "";
};

const pickThumbnail = (data: any) =>
  data.thumbnail ||
  (Array.isArray(data.thumbnails) && data.thumbnails.length > 0
    ? data.thumbnails[data.thumbnails.length - 1].url
    : "");

// One option per resolution (best stream of that height + best audio), plus audio extraction
const buildQualityOptions = (
  allFormats: any[],
  duration: number,
): IQualityOption[] => {
  const audioOnly = allFormats.filter(
    (f) => f.acodec && f.acodec !== "none" && (!f.vcodec || f.vcodec === "none"),
  );
  const bestAudio = [...audioOnly].sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];
  const audioSize = formatSize(bestAudio, duration);

  const byHeight = new Map<number, any>();
  for (const f of allFormats) {
    if (!f.vcodec || f.vcodec === "none" || !f.height) continue;
    const current = byHeight.get(f.height);
    const score = (x: any) => (x.fps || 0) * 1e6 + (x.tbr || 0);
    if (!current || score(f) > score(current)) byHeight.set(f.height, f);
  }

  const videoOptions: IQualityOption[] = [...byHeight.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([height, f]) => {
      const hasAudio = f.acodec && f.acodec !== "none";
      const size = formatSize(f, duration) + (hasAudio ? 0 : audioSize);
      const fps = f.fps && f.fps > 30 ? Math.round(f.fps) : null;
      const hdr = !!f.dynamic_range && f.dynamic_range !== "SDR";

      return {
        id: `v:${height}`,
        kind: "video" as const,
        label: `${height}p${fps ? fps : ""}`,
        badge: resolutionLabel(height),
        ext: "mp4",
        height,
        fps,
        hdr,
        filesize: size || null,
        note: [f.vcodec?.split(".")[0], hdr ? "HDR" : ""]
          .filter(Boolean)
          .join(" · "),
      };
    });

  // Sites without height info (some TikTok/Instagram/generic) still get a "best" option
  if (videoOptions.length === 0 && allFormats.some((f) => f.vcodec !== "none")) {
    const best = [...allFormats].sort((a, b) => (b.tbr || 0) - (a.tbr || 0))[0];
    videoOptions.push({
      id: "best",
      kind: "video",
      label: "Best quality",
      badge: "",
      ext: best?.ext === "webm" ? "webm" : "mp4",
      height: null,
      fps: null,
      hdr: false,
      filesize: formatSize(best, duration) || null,
      note: "",
    });
  }

  const audioOptions: IQualityOption[] =
    bestAudio || videoOptions.length > 0
      ? [
          {
            id: "a:mp3",
            kind: "audio",
            label: "MP3",
            badge: "320k",
            ext: "mp3",
            height: null,
            fps: null,
            hdr: false,
            filesize: duration ? Math.round((320 * 1000 * duration) / 8) : null,
            note: "Best compatibility",
          },
          {
            id: "a:m4a",
            kind: "audio",
            label: "M4A",
            badge: "AAC",
            ext: "m4a",
            height: null,
            fps: null,
            hdr: false,
            filesize: audioSize || null,
            note: "Original quality",
          },
        ]
      : [];

  return [...videoOptions, ...audioOptions];
};

const runInfo = async (url: string) => {
  const binary = assertBinary();
  const cookieArgs = await getCookieArgs();
  const { stdout, stderr } = await execFilePromise(
    binary,
    [
      "--dump-single-json",
      "--no-playlist",
      "--flat-playlist",
      "--no-warnings",
      "--no-check-certificates",
      "--extractor-retries",
      "1",
      "--retries",
      "1",
      "--socket-timeout",
      "10",
      ...cookieArgs,
      url,
    ],
    { timeout: 60000, maxBuffer: 50 * 1024 * 1024 },
  );

  if (stderr) console.warn("[yt-dlp stderr]", stderr.split("\n")[0]);

  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new ApiError(httpStatus.BAD_REQUEST, "yt-dlp returned empty output.");
  }
  return JSON.parse(trimmed);
};

const toMediaInfo = (url: string, data: any): IMediaInfo => {
  const platform = detectPlatform(url, data.extractor_key);
  const base = {
    url,
    platform,
    title: data.title || "Untitled",
    thumbnail: pickThumbnail(data),
    uploader: data.uploader || data.channel || "",
    viewCount: data.view_count || 0,
  };

  if (data._type === "playlist") {
    const entries = (data.entries || [])
      .filter((entry: any) => entry && (entry.url || entry.webpage_url))
      .slice(0, MAX_PLAYLIST_ENTRIES)
      .map((entry: any, index: number) => ({
        id: entry.id || String(index),
        url: entry.webpage_url || entry.url,
        title: entry.title || `Item ${index + 1}`,
        duration: entry.duration || 0,
        thumbnail: pickThumbnail(entry),
      }));

    return {
      ...base,
      kind: "playlist",
      duration: entries.reduce((sum: number, e: any) => sum + e.duration, 0),
      thumbnail: base.thumbnail || entries[0]?.thumbnail || "",
      options: [],
      formats: [],
      bestFormatId: "best",
      bestAudioFormatId: null,
      entries,
    };
  }

  const duration = data.duration || 0;
  const allFormats: any[] = data.formats || (data.url ? [data] : []);
  const options = buildQualityOptions(allFormats, duration);

  // Legacy per-format list, kept for the /stream endpoint
  const formats = allFormats
    .filter((f) => f.vcodec && f.vcodec !== "none")
    .map((f) => ({
      formatId: f.format_id,
      quality: f.format_note || (f.height ? `${f.height}p` : "unknown"),
      ext: f.ext,
      filesize: formatSize(f, duration) || null,
      hasVideo: true,
      hasAudio: !!f.acodec && f.acodec !== "none",
      tbr: f.tbr || 0,
    }));

  return {
    ...base,
    kind: "video",
    duration,
    options,
    formats,
    bestFormatId: options[0]?.id || "best",
    bestAudioFormatId: null,
  };
};

const toFileInfo = (
  url: string,
  probe: Awaited<ReturnType<typeof probeDirect>>,
): IMediaInfo => ({
  url,
  kind: "file",
  platform: detectPlatform(url),
  title: probe.filename,
  thumbnail: "",
  uploader: new URL(probe.finalUrl).hostname,
  viewCount: 0,
  duration: 0,
  options: [
    {
      id: "file",
      kind: "file",
      label: "Original file",
      badge: probe.resumable ? "Multi-connection" : "",
      ext: path.extname(probe.filename).slice(1) || "bin",
      height: null,
      fps: null,
      hdr: false,
      filesize: probe.size,
      note: probe.mimeType,
    },
  ],
  formats: [],
  bestFormatId: "file",
  bestAudioFormatId: null,
  file: {
    filename: probe.filename,
    size: probe.size,
    mimeType: probe.mimeType,
    resumable: probe.resumable,
  },
});

const isKnownPlatform = (url: string) => detectPlatform(url) !== "Web";

const analyze = async (url: string, allowSniff: boolean): Promise<IMediaInfo> => {
  // Direct links (zip, exe, mp4 on a CDN...) skip yt-dlp and use the segmented downloader
  if (!isKnownPlatform(url)) {
    const probe = await probeDirect(url).catch(() => null);
    if (probe && isDirectFileType(probe.mimeType)) return toFileInfo(url, probe);
  }

  try {
    return toMediaInfo(url, await runInfo(url));
  } catch (error: any) {
    if (!allowSniff || isKnownPlatform(url)) throw toApiError(error);

    // yt-dlp couldn't handle the page: try media links embedded in its HTML
    for (const candidate of await sniffMediaUrls(url)) {
      try {
        const info = await analyze(candidate, false);
        return { ...info, platform: detectPlatform(url) };
      } catch {}
    }
    throw toApiError(error);
  }
};

export const getVideoInfo = async (url: string): Promise<IMediaInfo> => {
  const cached = getCached(url);
  if (cached) {
    console.log("[Cache HIT]", url);
    return cached;
  }

  await assertPublicUrl(url);
  const result = await analyze(url, true);
  setCache(url, result);
  return result;
};

const buildMergeFormat = (formatId: string, audioFormatId?: string) => {
  if (formatId === "best") {
    return "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4][vcodec!=none][acodec!=none]/best";
  }

  if (audioFormatId) return `${formatId}+${audioFormatId}`;

  return `${formatId}+bestaudio[ext=m4a]/${formatId}/best[ext=mp4][vcodec!=none][acodec!=none]/best`;
};

const buildDownloadFormat = (formatId: string, audioFormatId?: string) => {
  if (formatId === "best") {
    return "best[ext=mp4][vcodec!=none][acodec!=none]/best[vcodec!=none][acodec!=none]/best";
  }

  if (audioFormatId) return buildMergeFormat(formatId, audioFormatId);

  return `${formatId}+bestaudio[ext=m4a]/${formatId}/best[ext=mp4][vcodec!=none][acodec!=none]/best`;
};

const buildFastFormat = (formatId: string) => {
  if (formatId === "best") {
    return "best[ext=mp4][vcodec!=none][acodec!=none]/best[vcodec!=none][acodec!=none]";
  }

  return formatId;
};

const getMimeType = (filename: string) => {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".webm") return "video/webm";
  if (ext === ".mkv") return "video/x-matroska";
  if (ext === ".mov") return "video/quicktime";
  return "video/mp4";
};
export const createVideoDownload = async (
  url: string,
  formatId = "best",
  audioFormatId?: string,
  preferRedirect = true,
): Promise<VideoDownload> => {
  const binary = assertBinary();
  await assertPublicUrl(url);

  const cachedInfo = getCached(url);
  const filename = sanitizeFilename(
    cachedInfo?.title ? `${cachedInfo.title}.mp4` : "video.mp4",
  );
  const cookieArgs = await getCookieArgs();

  if (preferRedirect && !audioFormatId) {
    try {
      const { stdout } = await execFilePromise(
        binary,
        [
          "--get-url",
          "--no-playlist",
          "--no-warnings",
          "--no-check-certificates",
          "--extractor-retries",
          "0",
          "--retries",
          "1",
          "--fragment-retries",
          "1",
          "--socket-timeout",
          "8",
          "-f",
          buildFastFormat(formatId),
          ...cookieArgs,
          url,
        ],
        { timeout: 20000, maxBuffer: 2 * 1024 * 1024 },
      );
      const directUrl = stdout
        .trim()
        .split(/\r?\n/)
        .find((line) => /^https?:\/\//.test(line));

      if (directUrl) {
        return { type: "redirect", url: directUrl };
      }
    } catch (error: any) {
      console.warn(
        "[yt-dlp fast redirect failed]",
        (error.stderr || error.message || "").split("\n")[0],
      );
    }
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "download-manager-"));
  const outputTemplate = path.join(tempDir, "download.%(ext)s");
  const formatArg = buildDownloadFormat(formatId, audioFormatId);

  await new Promise<void>((resolve, reject) => {
    const ytProcess = spawn(binary, [
      "--no-playlist",
      "--no-warnings",
      "--no-check-certificates",
      "--extractor-retries",
      "1",
      "--retries",
      "1",
      "--fragment-retries",
      "1",
      "--socket-timeout",
      "15",
      "--concurrent-fragments",
      "4",
      ...getFfmpegArgs(),
      "-f",
      formatArg,
      "--merge-output-format",
      "mp4",
      "--remux-video",
      "mp4",
      "-o",
      outputTemplate,
      ...cookieArgs,
      url,
    ]);
    let stderr = "";

    ytProcess.stderr.on("data", (data: Buffer) => {
      const value = data.toString();
      stderr += value;
      process.stderr.write(`[yt-dlp] ${value}`);
    });
    ytProcess.on("error", reject);
    ytProcess.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          `yt-dlp exited with code ${code}: ${stderr.split("\n")[0] || "download failed"}`,
        ),
      );
    });
  }).catch(async (error) => {
    await rm(tempDir, { recursive: true, force: true });
    throw toApiError(error);
  });

  const files = await readdir(tempDir);
  const fileName = files.find((file) => file.endsWith(".mp4")) || files[0];
  if (!fileName) {
    await rm(tempDir, { recursive: true, force: true });
    throw new ApiError(httpStatus.BAD_REQUEST, "Downloaded file was not created.");
  }

  const filePath = path.join(tempDir, fileName);
  const fileStats = await stat(filePath);
  if (fileStats.size === 0) {
    await rm(tempDir, { recursive: true, force: true });
    throw new ApiError(httpStatus.BAD_REQUEST, "Downloaded file is empty.");
  }

  return {
    type: "file",
    filePath,
    filename,
    mimeType: "video/mp4",
    size: fileStats.size,
    cleanup: () => rm(tempDir, { recursive: true, force: true }),
  };
};
