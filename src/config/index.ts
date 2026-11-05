import dotenv from "dotenv";
dotenv.config();

const num = (key: string, fallback: number) => {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const config = {
  port: num("PORT", 5050),
  trustProxy: num("TRUST_PROXY_HOPS", 1),
  corsOrigins: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean),
  downloadDir: process.env.DOWNLOAD_DIR || "downloads",
  download: {
    maxConcurrent: num("MAX_CONCURRENT_DOWNLOADS", 1),
    directConnections: num("DIRECT_CONNECTIONS", 4),
    maxFileSizeMb: num("MAX_FILE_SIZE_MB", 500),
    fileTtlMinutes: num("FILE_TTL_MINUTES", 30),
  },
  editor: {
    maxUploadMb: num("MAX_UPLOAD_MB", 100),
    maxDiskMb: num("MAX_EDITOR_DISK_MB", 1024),
    maxConcurrentRenders: num("MAX_CONCURRENT_RENDERS", 1),
    maxConcurrentUploads: num("MAX_CONCURRENT_UPLOADS", 3),
    maxRenderHeight: num("MAX_RENDER_HEIGHT", 480),
    maxOutputSeconds: num("MAX_OUTPUT_SECONDS", 60),
    maxClips: num("MAX_CLIPS", 6),
    renderTimeoutMinutes: num("RENDER_TIMEOUT_MINUTES", 15),
    ttlMinutes: num("EDITOR_TTL_MINUTES", 60),
    preset: process.env.RENDER_PRESET === "veryfast" ? "veryfast" : "ultrafast",
  },
};
