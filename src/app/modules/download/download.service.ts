import { existsSync } from "fs";
import { exec, spawn, execSync } from "child_process";
import { promisify } from "util";
import { PassThrough } from "stream";
import path from "path";
import ApiError from "../../../errors/ApiError.js";
import httpStatus from "http-status";

const execPromise = promisify(exec);

// Windows = yt-dlp.exe, Linux/Mac = yt-dlp
// const getBinaryPath = (): string => {
//   // const isWindows = process.platform === "win32";
//   // const binaryName = isWindows ? "yt-dlp.exe" : "yt-dlp";
//   // return path.resolve(process.cwd(), "bin", binaryName);
//   const platform = process.platform;

//   let binaryName: string;

//   if (platform === "win32") {
//     binaryName = "yt-dlp.exe";
//   } else {
//     binaryName = "yt-dlp";
//   }

//   return path.resolve(process.cwd(), "bin", binaryName);
// };
const getBinaryPath = (): string => {
  const binaryName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const binaryPath = path.resolve(process.cwd(), "bin", binaryName);

  // Production-এ runtime-এ permission ensure করো
  if (process.platform !== "win32" && existsSync(binaryPath)) {
    try {
      execSync(`chmod 755 "${binaryPath}"`);
    } catch {
      // ignore
    }
  }

  return binaryPath;
};

export const getVideoInfo = async (url: string): Promise<any> => {
  const binary = getBinaryPath();

  try {
    const { stdout } = await execPromise(
      `"${binary}" --dump-single-json --no-playlist --no-warnings "${url}"`,
      {
        timeout: 30000,
        maxBuffer: 10 * 1024 * 1024,
      },
    );

    const data = JSON.parse(stdout.trim());

    const formats = (data.formats || [])
      .filter((f: any) => f.vcodec && f.vcodec !== "none")
      .map((f: any) => ({
        formatId: f.format_id,
        quality: f.format_note || (f.height ? `${f.height}p` : "unknown"),
        ext: f.ext,
        filesize: f.filesize || f.filesize_approx || null,
        hasVideo: f.vcodec !== "none" && !!f.vcodec,
        hasAudio: f.acodec !== "none" && !!f.acodec,
        tbr: f.tbr || 0,
      }))
      .sort((a: any, b: any) => b.tbr - a.tbr);

    const videoFormats = formats.filter((f: any) => f.hasVideo && f.hasAudio);
    const bestFormat = videoFormats[0] || formats[0];

    return {
      title: data.title || "Unknown",
      thumbnail: data.thumbnail || "",
      duration: data.duration || 0,
      uploader: data.uploader || data.channel || "",
      viewCount: data.view_count || 0,
      bestFormatId: bestFormat?.formatId || "best",
      formats: videoFormats.length > 0 ? videoFormats : formats,
    };
  } catch (error: any) {
    if (error.killed || error.signal === "SIGTERM") {
      throw new ApiError(httpStatus.REQUEST_TIMEOUT, "Request timeout.");
    }

    // binary না থাকলে
    if (error.code === "ENOENT") {
      throw new ApiError(
        httpStatus.INTERNAL_SERVER_ERROR,
        `yt-dlp binary not found at: ${binary}`,
      );
    }

    const errMsg = (error.stderr || error.message || "").split("\n")[0];

    if (errMsg.includes("Unsupported URL")) {
      throw new ApiError(httpStatus.BAD_REQUEST, "This URL is not supported.");
    }
    if (
      errMsg.includes("Video unavailable") ||
      errMsg.includes("Private video")
    ) {
      throw new ApiError(
        httpStatus.NOT_FOUND,
        "Video is unavailable or private.",
      );
    }
    if (errMsg.includes("Sign in") || errMsg.includes("age")) {
      throw new ApiError(httpStatus.FORBIDDEN, "This video requires login.");
    }

    throw new ApiError(
      httpStatus.BAD_REQUEST,
      `Failed to extract video info: ${errMsg}`,
    );
  }
};

export const streamVideoDownload = async (
  url: string,
  formatId: string = "best",
  onStream: (stream: PassThrough, filename: string, mimeType: string) => void,
): Promise<void> => {
  const binary = getBinaryPath();

  const formatArg =
    formatId === "best"
      ? "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best"
      : `${formatId}+bestaudio/best`;

  // filename বের করা
  let filename = "video.mp4";
  try {
    const { stdout } = await execPromise(
      `"${binary}" --print filename -o "%(title)s.%(ext)s" --no-playlist "${url}"`,
      { timeout: 10000 },
    );
    filename = stdout.trim().replace(/[^\w\s.-]/g, "_") || "video.mp4";
  } catch {
    // default রাখব
  }

  const passThrough = new PassThrough();

  const ytProcess = spawn(binary, [
    "--no-playlist",
    "--no-warnings",
    "-f",
    formatArg,
    "--merge-output-format",
    "mp4",
    "-o",
    "-",
    url,
  ]);

  ytProcess.stdout.pipe(passThrough);

  ytProcess.stderr.on("data", (data: Buffer) => {
    process.stderr.write(`[yt-dlp] ${data.toString()}`);
  });

  ytProcess.on("error", (err: any) => {
    if (err.code === "ENOENT") {
      passThrough.destroy(new Error(`yt-dlp.exe not found at: ${binary}`));
    } else {
      passThrough.destroy(err);
    }
  });

  ytProcess.on("close", (code) => {
    if (code !== 0 && code !== null) {
      passThrough.destroy(new Error(`Download failed with code ${code}`));
    } else {
      passThrough.end();
    }
  });

  onStream(passThrough, filename, "video/mp4");
};
