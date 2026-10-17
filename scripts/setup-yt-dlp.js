import { execSync } from "child_process";
import { existsSync, mkdirSync, chmodSync, statSync, unlinkSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BIN_DIR = path.resolve(__dirname, "../bin");
const BINARY_PATH = path.join(BIN_DIR, "yt-dlp");
const YT_DLP_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";
const FFMPEG_PATH = path.join(BIN_DIR, "ffmpeg");
const FFPROBE_PATH = path.join(BIN_DIR, "ffprobe");
// Static ffmpeg build maintained for yt-dlp; needed to merge HD video + audio streams
const FFMPEG_URL =
  "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz";

async function setup() {
  console.log("=== yt-dlp Setup Starting ===");
  console.log("BIN_DIR:", BIN_DIR);
  console.log("BINARY_PATH:", BINARY_PATH);

  // bin directory বানাও
  if (!existsSync(BIN_DIR)) {
    mkdirSync(BIN_DIR, { recursive: true });
    console.log("Created bin directory.");
  }

  if (existsSync(BINARY_PATH)) {
    const size = statSync(BINARY_PATH).size;
    console.log("Existing binary size:", size, "bytes");
    console.log("Removing existing binary to install latest yt-dlp...");
    unlinkSync(BINARY_PATH);
  }

  console.log("Downloading yt-dlp via curl...");
  execSync(
    `curl -L --retry 3 --retry-delay 2 "${YT_DLP_URL}" -o "${BINARY_PATH}"`,
    { stdio: "inherit" },
  );

  const size = statSync(BINARY_PATH).size;
  console.log("Downloaded binary size:", size, "bytes");

  if (size < 1000000) {
    console.error("Downloaded binary is too small — download may have failed.");
    process.exit(1);
  }

  applyPermissions();
  verifyBinary();
  setupFfmpeg();
  console.log("=== yt-dlp Setup Complete ===");
}

function setupFfmpeg() {
  if (existsSync(FFMPEG_PATH) && existsSync(FFPROBE_PATH)) {
    console.log("ffmpeg already installed, skipping.");
    return;
  }

  console.log("Downloading ffmpeg static build...");
  const archivePath = path.join(BIN_DIR, "ffmpeg.tar.xz");
  execSync(
    `curl -L --retry 3 --retry-delay 2 "${FFMPEG_URL}" -o "${archivePath}"`,
    { stdio: "inherit" },
  );
  execSync(
    `tar -xJf "${archivePath}" -C "${BIN_DIR}" --strip-components=2 --wildcards "*/bin/ffmpeg" "*/bin/ffprobe"`,
    { stdio: "inherit" },
  );
  unlinkSync(archivePath);
  chmodSync(FFMPEG_PATH, 0o755);
  chmodSync(FFPROBE_PATH, 0o755);

  const version = execSync(`"${FFMPEG_PATH}" -version`).toString().split("\n")[0];
  console.log("ffmpeg version:", version);
}

function applyPermissions() {
  chmodSync(BINARY_PATH, 0o755);
  execSync(`chmod 755 "${BINARY_PATH}"`);
  const result = execSync(`ls -la "${BINARY_PATH}"`).toString().trim();
  console.log("Permissions:", result);
}

function verifyBinary() {
  try {
    const version = execSync(`"${BINARY_PATH}" --version`).toString().trim();
    console.log("yt-dlp version:", version);
  } catch (e) {
    console.error("yt-dlp verification failed:", e.message);
    process.exit(1);
  }
}

setup().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
