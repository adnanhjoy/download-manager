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

async function setup() {
  console.log("=== yt-dlp Setup Starting ===");
  console.log("BIN_DIR:", BIN_DIR);
  console.log("BINARY_PATH:", BINARY_PATH);

  // bin directory বানাও
  if (!existsSync(BIN_DIR)) {
    mkdirSync(BIN_DIR, { recursive: true });
    console.log("Created bin directory.");
  }

  // আগে থাকলে size check করো
  if (existsSync(BINARY_PATH)) {
    const size = statSync(BINARY_PATH).size;
    console.log("Existing binary size:", size, "bytes");

    if (size < 1000000) {
      console.log(
        "Binary corrupt or too small, deleting and re-downloading...",
      );
      unlinkSync(BINARY_PATH);
    } else {
      console.log("Binary already exists and is valid.");
      applyPermissions();
      verifyBinary();
      return;
    }
  }

  // curl দিয়ে download — redirect automatically handle করে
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
  console.log("=== yt-dlp Setup Complete ===");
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
