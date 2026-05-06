// import { exec, spawn, execSync } from "child_process";
// import { promisify } from "util";
// import { PassThrough } from "stream";
// import path from "path";
// import { existsSync } from "fs";
// import ApiError from "../../../errors/ApiError.js";
// import httpStatus from "http-status";

// const execPromise = promisify(exec);

// const getBinaryPath = (): string => {
//   const binaryName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
//   const binaryPath = path.resolve(process.cwd(), "bin", binaryName);

//   // Production (Linux) এ runtime-এ permission ensure করো
//   if (process.platform !== "win32" && existsSync(binaryPath)) {
//     try {
//       execSync(`chmod 755 "${binaryPath}"`);
//     } catch {
//       // ignore
//     }
//   }

//   return binaryPath;
// };

// // tbr (kbps) + duration (sec) থেকে bytes estimate
// const estimateSize = (tbr: number, duration: number): number =>
//   tbr && duration ? Math.round((tbr * 1000 * duration) / 8) : 0;

// export const getVideoInfo = async (url: string): Promise<any> => {
//   const binary = getBinaryPath();

//   if (!existsSync(binary)) {
//     throw new ApiError(
//       httpStatus.INTERNAL_SERVER_ERROR,
//       "yt-dlp binary not found. Server misconfiguration.",
//     );
//   }

//   try {
//     const { stdout, stderr } = await execPromise(
//       `"${binary}" --dump-single-json --no-playlist --no-warnings "${url}"`,
//       {
//         timeout: 60000,
//         maxBuffer: 20 * 1024 * 1024,
//       },
//     );

//     if (stderr) {
//       console.warn("[yt-dlp stderr]", stderr.split("\n")[0]);
//     }

//     const trimmed = stdout.trim();

//     if (!trimmed) {
//       throw new ApiError(
//         httpStatus.BAD_REQUEST,
//         "yt-dlp returned empty output. URL may be invalid or unsupported.",
//       );
//     }

//     const data = JSON.parse(trimmed);
//     const duration = data.duration || 0;
//     const allFormats: any[] = data.formats || [];

//     // Video-only, audio-only, muxed আলাদা করো
//     const videoOnlyFormats = allFormats.filter(
//       (f) =>
//         f.vcodec && f.vcodec !== "none" && (!f.acodec || f.acodec === "none"),
//     );
//     const audioOnlyFormats = allFormats.filter(
//       (f) =>
//         f.acodec && f.acodec !== "none" && (!f.vcodec || f.vcodec === "none"),
//     );
//     const muxedFormats = allFormats.filter(
//       (f) => f.vcodec && f.vcodec !== "none" && f.acodec && f.acodec !== "none",
//     );

//     // Best audio format (highest tbr)
//     const bestAudio = [...audioOnlyFormats].sort(
//       (a, b) => (b.tbr || 0) - (a.tbr || 0),
//     )[0];

//     const audioTbr = bestAudio?.tbr || 0;
//     const audioSize =
//       bestAudio?.filesize ||
//       bestAudio?.filesize_approx ||
//       estimateSize(audioTbr, duration);

//     // Video formats build করো
//     const formats = [...videoOnlyFormats, ...muxedFormats]
//       .map((f) => {
//         const isMuxed = muxedFormats.includes(f);
//         const videoTbr = f.tbr || 0;
//         const videoSize =
//           f.filesize || f.filesize_approx || estimateSize(videoTbr, duration);

//         const combinedSize = isMuxed ? videoSize : videoSize + audioSize;
//         const combinedTbr = isMuxed ? videoTbr : videoTbr + audioTbr;

//         return {
//           formatId: f.format_id,
//           quality: f.format_note || (f.height ? `${f.height}p` : "unknown"),
//           ext: f.ext,
//           filesize: combinedSize || null,
//           hasVideo: true,
//           hasAudio: isMuxed ? true : !!bestAudio,
//           tbr: combinedTbr,
//           audioFormatId: isMuxed ? null : bestAudio?.format_id || null,
//         };
//       })
//       .sort((a, b) => b.tbr - a.tbr);

//     const bestFormat = formats[0];

//     return {
//       title: data.title || "Unknown",
//       thumbnail: data.thumbnail || "",
//       duration,
//       uploader: data.uploader || data.channel || "",
//       viewCount: data.view_count || 0,
//       bestFormatId: bestFormat?.formatId || "best",
//       bestAudioFormatId: bestFormat?.audioFormatId || null,
//       formats,
//     };
//   } catch (error: any) {
//     // Re-throw ApiErrors directly
//     if (error instanceof ApiError) throw error;

//     if (error.killed || error.signal === "SIGTERM") {
//       throw new ApiError(httpStatus.REQUEST_TIMEOUT, "Request timed out.");
//     }

//     if (error.code === "ENOENT") {
//       throw new ApiError(
//         httpStatus.INTERNAL_SERVER_ERROR,
//         "yt-dlp binary not found.",
//       );
//     }

//     if (error instanceof SyntaxError) {
//       throw new ApiError(
//         httpStatus.BAD_REQUEST,
//         "Failed to parse video info. URL may be unsupported.",
//       );
//     }

//     const errMsg = (error.stderr || error.message || "").split("\n")[0];

//     if (errMsg.includes("Unsupported URL")) {
//       throw new ApiError(httpStatus.BAD_REQUEST, "This URL is not supported.");
//     }
//     if (
//       errMsg.includes("Video unavailable") ||
//       errMsg.includes("Private video")
//     ) {
//       throw new ApiError(
//         httpStatus.NOT_FOUND,
//         "Video is unavailable or private.",
//       );
//     }
//     if (errMsg.includes("Sign in") || errMsg.includes("age")) {
//       throw new ApiError(httpStatus.FORBIDDEN, "This video requires login.");
//     }

//     throw new ApiError(
//       httpStatus.BAD_REQUEST,
//       `Failed to extract video info: ${errMsg || "Unknown error"}`,
//     );
//   }
// };

// export const streamVideoDownload = async (
//   url: string,
//   formatId: string = "best",
//   audioFormatId: string | undefined,
//   onStream: (stream: PassThrough, filename: string, mimeType: string) => void,
// ): Promise<void> => {
//   const binary = getBinaryPath();

//   if (!existsSync(binary)) {
//     throw new ApiError(
//       httpStatus.INTERNAL_SERVER_ERROR,
//       "yt-dlp binary not found.",
//     );
//   }

//   // Format argument build করো
//   let formatArg: string;
//   if (formatId === "best") {
//     formatArg = "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best";
//   } else if (audioFormatId) {
//     formatArg = `${formatId}+${audioFormatId}`;
//   } else {
//     formatArg = `${formatId}+bestaudio/best`;
//   }

//   // Filename বের করো
//   let filename = "video.mp4";
//   try {
//     const { stdout } = await execPromise(
//       `"${binary}" --print filename -o "%(title)s.%(ext)s" --no-playlist "${url}"`,
//       { timeout: 15000 },
//     );
//     const raw = stdout.trim();
//     if (raw) {
//       filename = raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") + ".mp4";
//     }
//   } catch {
//     // default রাখো
//   }

//   const passThrough = new PassThrough();

//   const args = [
//     "--no-playlist",
//     "--no-warnings",
//     "-f",
//     formatArg,
//     "--merge-output-format",
//     "mp4",
//     "-o",
//     "-",
//     url,
//   ];

//   console.log("[yt-dlp] spawning with args:", args.join(" "));

//   const ytProcess = spawn(binary, args);

//   ytProcess.stdout.pipe(passThrough);

//   ytProcess.stderr.on("data", (data: Buffer) => {
//     process.stderr.write(`[yt-dlp] ${data.toString()}`);
//   });

//   ytProcess.on("error", (err: any) => {
//     console.error("[yt-dlp] process error:", err.message);
//     passThrough.destroy(err);
//   });

//   ytProcess.on("close", (code) => {
//     if (code !== 0 && code !== null) {
//       passThrough.destroy(new Error(`yt-dlp exited with code ${code}`));
//     } else {
//       passThrough.end();
//     }
//   });

//   onStream(passThrough, filename, "video/mp4");
// };

import { exec, spawn, execSync } from "child_process";
import { promisify } from "util";
import { PassThrough } from "stream";
import path from "path";
import { existsSync } from "fs";
import ApiError from "../../../errors/ApiError.js";
import httpStatus from "http-status";

const execPromise = promisify(exec);

// ─── In-Memory Cache ────────────────────────────────────────────────
interface CacheEntry {
  data: any;
  expiresAt: number;
}
const infoCache = new Map<string, CacheEntry>();
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

const getCached = (url: string) => {
  const entry = infoCache.get(url);
  if (entry && entry.expiresAt > Date.now()) return entry.data;
  infoCache.delete(url);
  return null;
};

const setCache = (url: string, data: any) => {
  if (infoCache.size >= 100) {
    const firstKey = infoCache.keys().next().value;
    if (firstKey) infoCache.delete(firstKey);
  }
  infoCache.set(url, { data, expiresAt: Date.now() + CACHE_TTL });
};

// ─── Binary Path ─────────────────────────────────────────────────────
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

// ─── Size Estimator ──────────────────────────────────────────────────
const estimateSize = (tbr: number, duration: number): number =>
  tbr && duration ? Math.round((tbr * 1000 * duration) / 8) : 0;

// ─── Get Video Info ──────────────────────────────────────────────────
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
    const cmd = [
      `"${binary}"`,
      "--dump-single-json",
      "--no-playlist",
      "--no-warnings",
      "--no-check-certificates",
      "--extractor-retries 1",
      "--socket-timeout 15",
      "--no-call-home",
      `"${url}"`,
    ].join(" ");

    const { stdout, stderr } = await execPromise(cmd, {
      timeout: 60000,
      maxBuffer: 20 * 1024 * 1024,
    });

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

    const formats = [...videoOnlyFormats, ...muxedFormats]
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
          tbr: isMuxed ? videoTbr : videoTbr + audioTbr,
          audioFormatId: isMuxed ? null : bestAudio?.format_id || null,
        };
      })
      .sort((a, b) => b.tbr - a.tbr);

    const bestFormat = formats[0];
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
    if (error instanceof ApiError) throw error;
    if (error.killed || error.signal === "SIGTERM") {
      throw new ApiError(httpStatus.REQUEST_TIMEOUT, "Request timed out.");
    }
    if (error.code === "ENOENT") {
      throw new ApiError(
        httpStatus.INTERNAL_SERVER_ERROR,
        "yt-dlp binary not found.",
      );
    }
    if (error instanceof SyntaxError) {
      throw new ApiError(httpStatus.BAD_REQUEST, "Failed to parse video info.");
    }
    const errMsg = (error.stderr || error.message || "").split("\n")[0];
    if (errMsg.includes("Unsupported URL"))
      throw new ApiError(httpStatus.BAD_REQUEST, "This URL is not supported.");
    if (
      errMsg.includes("Video unavailable") ||
      errMsg.includes("Private video")
    )
      throw new ApiError(
        httpStatus.NOT_FOUND,
        "Video is unavailable or private.",
      );
    if (errMsg.includes("Sign in") || errMsg.includes("age"))
      throw new ApiError(httpStatus.FORBIDDEN, "This video requires login.");
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Failed to extract video info: ${errMsg || "Unknown error"}`,
    );
  }
};

// ─── Stream Video Download ───────────────────────────────────────────
export const streamVideoDownload = async (
  url: string,
  formatId: string = "best",
  audioFormatId: string | undefined,
  onStream: (stream: PassThrough, filename: string, mimeType: string) => void,
): Promise<void> => {
  const binary = getBinaryPath();
  if (!existsSync(binary)) {
    throw new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "yt-dlp binary not found.",
    );
  }

  let formatArg: string;
  if (formatId === "best") {
    formatArg = "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best";
  } else if (audioFormatId) {
    formatArg = `${formatId}+${audioFormatId}`;
  } else {
    formatArg = `${formatId}+bestaudio/best`;
  }

  let filename = "video.mp4";
  try {
    const { stdout } = await execPromise(
      `"${binary}" --print filename -o "%(title)s.%(ext)s" --no-playlist --no-warnings "${url}"`,
      { timeout: 15000 },
    );
    const raw = stdout.trim();
    if (raw)
      filename =
        raw.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 200) + ".mp4";
  } catch {}

  const passThrough = new PassThrough();

  const args = [
    "--no-playlist",
    "--no-warnings",
    "--no-check-certificates",
    "--no-call-home",
    "--concurrent-fragments",
    "4",
    "-f",
    formatArg,
    "--merge-output-format",
    "mp4",
    "-o",
    "-",
    url,
  ];

  console.log("[yt-dlp] format:", formatArg);
  const ytProcess = spawn(binary, args);
  ytProcess.stdout.pipe(passThrough);
  ytProcess.stderr.on("data", (data: Buffer) =>
    process.stderr.write(`[yt-dlp] ${data.toString()}`),
  );
  ytProcess.on("error", (err: any) => {
    console.error("[yt-dlp] error:", err.message);
    passThrough.destroy(err);
  });
  ytProcess.on("close", (code) => {
    if (code !== 0 && code !== null)
      passThrough.destroy(new Error(`yt-dlp exited with code ${code}`));
    else passThrough.end();
  });

  onStream(passThrough, filename, "video/mp4");
};
