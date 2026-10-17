import { execSync } from "child_process";
import { lookup } from "dns/promises";
import { existsSync } from "fs";
import { writeFile } from "fs/promises";
import net from "net";
import os from "os";
import path from "path";
import httpStatus from "http-status";
import ApiError from "../../../errors/ApiError.js";

let cookiesPathPromise: Promise<string | null> | null = null;

export const getBinaryPath = (): string => {
  const binaryName = process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const binaryPath = path.resolve(process.cwd(), "bin", binaryName);

  if (process.platform !== "win32" && existsSync(binaryPath)) {
    try {
      execSync(`chmod 755 "${binaryPath}"`, { stdio: "ignore" });
    } catch {}
  }

  return binaryPath;
};

export const assertBinary = () => {
  const binary = getBinaryPath();
  if (!existsSync(binary)) {
    throw new ApiError(
      httpStatus.INTERNAL_SERVER_ERROR,
      "yt-dlp binary not found.",
    );
  }
  return binary;
};

// Bundled ffmpeg (from setup script) takes priority over the system one
export const getFfmpegArgs = () => {
  const binDir = path.resolve(process.cwd(), "bin");
  const ffmpegName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  return existsSync(path.join(binDir, ffmpegName))
    ? ["--ffmpeg-location", binDir]
    : [];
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

export const getCookieArgs = async () => {
  const cookiesPath = await getCookiesPath();
  return cookiesPath ? ["--cookies", cookiesPath] : [];
};

const getRestrictionMessage = () =>
  "This video is restricted by the provider. For YouTube/TikTok protected, age-restricted, private, region-blocked, or bot-check videos, configure YT_DLP_COOKIES_BASE64 on Render with a Netscape cookies.txt export from an account that can access the video.";

export const toApiError = (error: any) => {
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
  if (lowerMessage.includes("larger than max-filesize")) {
    return new ApiError(
      httpStatus.BAD_REQUEST,
      "File is larger than the server's maximum allowed size.",
    );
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

export const sanitizeFilename = (value: string, fallback = "video.mp4") => {
  const sanitized = value
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

  return sanitized || fallback;
};

const PLATFORMS: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/, "YouTube"],
  [/(^|\.)(facebook\.com|fb\.watch|fb\.com)$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)(twitter\.com|x\.com)$/, "X (Twitter)"],
  [/(^|\.)(reddit\.com|redd\.it)$/, "Reddit"],
  [/(^|\.)vimeo\.com$/, "Vimeo"],
  [/(^|\.)dailymotion\.com$/, "Dailymotion"],
  [/(^|\.)(twitch\.tv)$/, "Twitch"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)pinterest\.[a-z.]+$/, "Pinterest"],
  [/(^|\.)snapchat\.com$/, "Snapchat"],
  [/(^|\.)threads\.(net|com)$/, "Threads"],
  [/(^|\.)soundcloud\.com$/, "SoundCloud"],
  [/(^|\.)bilibili\.com$/, "Bilibili"],
  [/(^|\.)likee\.video$/, "Likee"],
];

export const detectPlatform = (url: string, extractor?: string) => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const match = PLATFORMS.find(([pattern]) => pattern.test(host));
    if (match) return match[1];
  } catch {}

  if (extractor && extractor.toLowerCase() !== "generic") return extractor;
  return "Web";
};

const isPrivateAddress = (address: string) => {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }

  const lower = address.toLowerCase();
  if (lower.startsWith("::ffff:")) return isPrivateAddress(lower.slice(7));
  return (
    lower === "::" ||
    lower === "::1" ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("fe80")
  );
};

// Blocks requests to localhost / internal networks (SSRF protection)
export const assertPublicUrl = async (value: string) => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new ApiError(httpStatus.BAD_REQUEST, "Invalid URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      "Only http and https URLs are supported.",
    );
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
  const addresses = net.isIP(hostname)
    ? [{ address: hostname }]
    : await lookup(hostname, { all: true }).catch(() => {
        throw new ApiError(httpStatus.BAD_REQUEST, "Could not resolve host.");
      });

  if (addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new ApiError(
      httpStatus.BAD_REQUEST,
      "Private or local network URLs are not allowed.",
    );
  }

  return parsed;
};
