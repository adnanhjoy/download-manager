import { execSync } from "child_process";
import { existsSync, mkdirSync, chmodSync } from "fs";
import path from "path";
import https from "https";
import fs from "fs";

const BIN_DIR = path.resolve(process.cwd(), "bin");
const BINARY_PATH = path.join(BIN_DIR, "yt-dlp");
const YT_DLP_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";

const size = fs.statSync(BINARY_PATH).size;
console.log("Binary size:", size, "bytes");
if (size < 1000000) {
  console.error("Binary too small, re-downloading...");
  fs.unlinkSync(BINARY_PATH);
}

async function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);

    const request = (urlToFetch) => {
      https
        .get(urlToFetch, (res) => {
          if (res.statusCode === 302 || res.statusCode === 301) {
            file.close();
            request(res.headers.location);
            return;
          }
          res.pipe(file);
          file.on("finish", () => file.close(resolve));
        })
        .on("error", (err) => {
          fs.unlinkSync(dest);
          reject(err);
        });
    };

    request(url);
  });
}

async function setup() {
  if (!existsSync(BIN_DIR)) {
    mkdirSync(BIN_DIR, { recursive: true });
  }

  if (existsSync(BINARY_PATH)) {
    console.log("yt-dlp already exists, re-applying permissions...");
  } else {
    console.log("Downloading yt-dlp for Linux...");
    await download(YT_DLP_URL, BINARY_PATH);
    console.log("Download complete.");
  }

  // chmod দুইভাবে apply করো — chmodSync + execSync
  chmodSync(BINARY_PATH, 0o755);
  execSync(`chmod 755 "${BINARY_PATH}"`);

  // Verify করো
  const result = execSync(`ls -la "${BINARY_PATH}"`).toString();
  console.log("Permission check:", result);

  // Test run করো
  try {
    const version = execSync(`"${BINARY_PATH}" --version`).toString().trim();
    console.log("yt-dlp version:", version);
  } catch (e) {
    console.error("yt-dlp test failed:", e.message);
    process.exit(1);
  }
}

setup().catch((err) => {
  console.error("Failed to setup yt-dlp:", err);
  process.exit(1);
});
