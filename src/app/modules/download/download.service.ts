import { execFile, spawn, execSync } from "child_process";
import { promisify } from "util";
import path from "path";
import os from "os";
import { existsSync } from "fs";
import { mkdtemp, readdir, rm, stat, writeFile } from "fs/promises";
import ApiError from "../../../errors/ApiError.js";
import httpStatus from "http-status";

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
let cookiesPathPromise: Promise<string | null> | null = null;

const getCached = (url: string) => {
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

const getBinaryPath = (): string => {
  const binaryName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const binaryPath = path.resolve(process.cwd(), "bin", binaryName);

  if (process.platform !== "win32" && existsSync(binaryPath)) {
    try {
      execSync(`chmod 755 "${binaryPath}"`, { stdio: "ignore" });
    } catch {}
  }

  return binaryPath;
};

const getCookiesPath = async () => {
  if (cookiesPathPromise) return cookiesPathPromise;

  cookiesPathPromise = (async () => {
    const configuredPath = process.env.YT_DLP_COOKIES_PATH;
    if (configuredPath && existsSync(configuredPath)) return configuredPath;

    const encodedCookies = process.env.YT_DLP_COOKIES_BASE64;
    if (!encodedCookies) return null;

    const cookiesPath = path.join(os.tmpdir(), "yt-dlp-cookies.txt");
    await writeFile(cookiesPath, Buffer.from(encodedCookies, "base64"), {
      mode: 0o600,
    });

    return cookiesPath;
  })();

  return cookiesPathPromise;
};

const getCookieArgs = async () => {
  const cookiesPath = await getCookiesPath();
  return cookiesPath ? ["--cookies", cookiesPath] : [];
};

const getRestrictionMessage = () =>
  "This video is restricted by the provider. For YouTube/TikTok protected, age-restricted, private, region-blocked, or bot-check videos, configure YT_DLP_COOKIES_BASE64 on Render with a Netscape cookies.txt export from an account that can access the video.";

const toApiError = (error: any) => {
  if (error instanceof ApiError) return error;

  const errMsg = (error.stderr || error.message || "").split("\n")[0];
  const lowerMessage = (error.stderr || error.message || "").toLowerCase();

  if (error.killed || error.signal === "SIGTERM") {
    return new ApiError(httpStatus.REQUEST_TIMEOUT, "Request timed out.");
  }
  if (error.code === "ENOENT") {
    return new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "yt-dlp binary not found.",
    );
  }
  if (error instanceof SyntaxError) {
    return new ApiError(httpStatus.BAD_REQUEST, "Failed to parse video info.");
  }
  if (lowerMessage.includes("unsupported url")) {
    return new ApiError(httpStatus.BAD_REQUEST, "This URL is not supported.");
  }
  if (
    lowerMessage.includes("sign in") ||
    lowerMessage.includes("login") ||
    lowerMessage.includes("cookies") ||
    lowerMessage.includes("private video") ||
    lowerMessage.includes("age-restricted") ||
    lowerMessage.includes("age restricted") ||
    lowerMessage.includes("confirm your age") ||
    lowerMessage.includes("not a bot") ||
    lowerMessage.includes("robot") ||
    lowerMessage.includes("forbidden") ||
    lowerMessage.includes("http error 403")
  ) {
    return new ApiError(httpStatus.FORBIDDEN, getRestrictionMessage());
  }
  if (
    lowerMessage.includes("video unavailable") ||
    lowerMessage.includes("not available")
  ) {
    return new ApiError(
      httpStatus.NOT_FOUND,
      "Video is unavailable, removed, or not accessible from this server region.",
    );
  }

  return new ApiError(
    httpStatus.BAD_REQUEST,
    `Failed to process video: ${errMsg || "Unknown error"}`,
  );
};

const estimateSize = (tbr: number, duration: number): number =>
  tbr && duration ? Math.round((tbr * 1000 * duration) / 8) : 0;

const sanitizeFilename = (value: string, fallback = "video.mp4") => {
  const sanitized = value
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

  return sanitized || fallback;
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

export const getVideoInfo = async (url: string): Promise<any> => {
  const cached = getCached(url);
  if (cached) {
    console.log("[Cache HIT]", url);
    return cached;
  }

  const binary = getBinaryPath();
  if (!existsSync(binary)) {
    throw new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "yt-dlp binary not found.",
    );
  }

  try {
    const cookieArgs = await getCookieArgs();
    const { stdout, stderr } = await execFilePromise(
      binary,
      [
        "--dump-single-json",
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
        ...cookieArgs,
        url,
      ],
      { timeout: 60000, maxBuffer: 20 * 1024 * 1024 },
    );

    if (stderr) console.warn("[yt-dlp stderr]", stderr.split("\n")[0]);

    const trimmed = stdout.trim();
    if (!trimmed) {
      throw new ApiError(
        httpStatus.BAD_REQUEST,
        "yt-dlp returned empty output.",
      );
    }

    const data = JSON.parse(trimmed);
    const duration = data.duration || 0;
    const allFormats: any[] = data.formats || [];

    const videoOnlyFormats = allFormats.filter(
      (f) =>
        f.vcodec && f.vcodec !== "none" && (!f.acodec || f.acodec === "none"),
    );
    const audioOnlyFormats = allFormats.filter(
      (f) =>
        f.acodec && f.acodec !== "none" && (!f.vcodec || f.vcodec === "none"),
    );
    const muxedFormats = allFormats.filter(
      (f) => f.vcodec && f.vcodec !== "none" && f.acodec && f.acodec !== "none",
    );

    const bestAudio = [...audioOnlyFormats].sort(
      (a, b) => (b.tbr || 0) - (a.tbr || 0),
    )[0];
    const audioTbr = bestAudio?.tbr || 0;
    const audioSize =
      bestAudio?.filesize ||
      bestAudio?.filesize_approx ||
      estimateSize(audioTbr, duration);

    const formats = [...muxedFormats, ...videoOnlyFormats]
      .map((f) => {
        const isMuxed = muxedFormats.includes(f);
        const videoTbr = f.tbr || 0;
        const videoSize =
          f.filesize || f.filesize_approx || estimateSize(videoTbr, duration);

        return {
          formatId: f.format_id,
          quality: f.format_note || (f.height ? `${f.height}p` : "unknown"),
          ext: f.ext,
          filesize: isMuxed ? videoSize : videoSize + audioSize || null,
          hasVideo: true,
          hasAudio: isMuxed ? true : !!bestAudio,
          requiresMerge: !isMuxed,
          tbr: isMuxed ? videoTbr : videoTbr + audioTbr,
          audioFormatId: isMuxed ? null : bestAudio?.format_id || null,
        };
      })
      .sort((a, b) => {
        if (a.requiresMerge !== b.requiresMerge) return a.requiresMerge ? 1 : -1;
        return b.tbr - a.tbr;
      });

    const bestMuxed = formats.find((format) => !format.requiresMerge);
    const bestFormat = bestMuxed || formats[0];
    const result = {
      title: data.title || "Unknown",
      thumbnail: data.thumbnail || "",
      duration,
      uploader: data.uploader || data.channel || "",
      viewCount: data.view_count || 0,
      bestFormatId: bestFormat?.formatId || "best",
      bestAudioFormatId: bestFormat?.audioFormatId || null,
      formats,
    };

    setCache(url, result);
    return result;
  } catch (error: any) {
    throw toApiError(error);
  }
};

export const createVideoDownload = async (
  url: string,
  formatId = "best",
  audioFormatId?: string,
  preferRedirect = true,
): Promise<VideoDownload> => {
  const binary = getBinaryPath();
  if (!existsSync(binary)) {
    throw new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "yt-dlp binary not found.",
    );
  }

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
