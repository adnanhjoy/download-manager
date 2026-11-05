import { execFile } from "child_process";
import { promisify } from "util";
import path from "path";
import ApiError from "../../../errors/ApiError.js";
import httpStatus from "http-status";
import {
  assertBinary,
  assertPublicUrl,
  detectPlatform,
  getCookieArgs,
  toApiError,
} from "./download.utils.js";
import {
  isDirectFileType,
  probeDirect,
  sniffMediaUrls,
} from "./download.direct.js";
import { getEgressProxyArgs } from "./download.guard.js";
import { IMediaInfo, IQualityOption } from "./download.interface.js";

const execFilePromise = promisify(execFile);

interface CacheEntry {
  data: any;
  expiresAt: number;
}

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
  const { stdout } = await execFilePromise(
    binary,
    [
      "--dump-single-json",
      "--no-playlist",
      "--flat-playlist",
      "--no-warnings",
      "--ignore-config",
      "--no-cache-dir",
      ...getEgressProxyArgs(),
      "--extractor-retries",
      "1",
      "--retries",
      "1",
      "--socket-timeout",
      "10",
      ...cookieArgs,
      "--",
      url,
    ],
    { timeout: 60000, maxBuffer: 50 * 1024 * 1024 },
  );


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
      bestFormatId: "best",
      entries,
    };
  }

  const duration = data.duration || 0;
  const allFormats: any[] = data.formats || (data.url ? [data] : []);
  const options = buildQualityOptions(allFormats, duration);

  return {
    ...base,
    kind: "video",
    duration,
    options,
    bestFormatId: options[0]?.id || "best",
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
  bestFormatId: "file",
  file: {
    filename: probe.filename,
    size: probe.size,
    mimeType: probe.mimeType,
    resumable: probe.resumable,
  },
});

const isKnownPlatform = (url: string) => detectPlatform(url) !== "Web";

const analyze = async (url: string, allowSniff: boolean): Promise<IMediaInfo> => {
  if (!isKnownPlatform(url)) {
    const probe = await probeDirect(url).catch(() => null);
    if (probe && isDirectFileType(probe.mimeType)) return toFileInfo(url, probe);
  }

  try {
    return toMediaInfo(url, await runInfo(url));
  } catch (error: any) {
    if (!allowSniff || isKnownPlatform(url)) throw toApiError(error);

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
  if (cached) return cached;

  await assertPublicUrl(url);
  const result = await analyze(url, true);
  setCache(url, result);
  return result;
};
