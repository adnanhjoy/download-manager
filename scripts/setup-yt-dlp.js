import { execSync } from "child_process";
import { existsSync, mkdirSync, chmodSync, statSync } from "fs";
import path from "path";
import https from "https";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BIN_DIR = path.resolve(__dirname, "../bin");
const BINARY_PATH = path.join(BIN_DIR, "yt-dlp");
const YT_DLP_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";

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
          if (existsSync(dest)) fs.unlinkSync(dest);
          reject(err);
        });
    };

    request(url);
  });
}

async function setup() {
  // bin directory বানাও
  if (!existsSync(BIN_DIR)) {
    mkdirSync(BIN_DIR, { recursive: true });
    console.log("Created bin directory:", BIN_DIR);
  }

  // আগে থাকলে size check করো, corrupt হলে re-download
  if (existsSync(BINARY_PATH)) {
    const size = statSync(BINARY_PATH).size;
    console.log("Existing binary size:", size, "bytes");

    if (size < 1000000) {
      console.log("Binary too small (corrupt), re-downloading...");
      fs.unlinkSync(BINARY_PATH);
    } else {
      console.log("Binary already exists and looks good.");
      // permission re-apply করো
      chmodSync(BINARY_PATH, 0o755);
      execSync(`chmod 755 "${BINARY_PATH}"`);
      const version = execSync(`"${BINARY_PATH}" --version`).toString().trim();
      console.log("yt-dlp version:", version);
      return;
    }
  }

  // Download করো
  console.log("Downloading yt-dlp from:", YT_DLP_URL);
  await download(YT_DLP_URL, BINARY_PATH);
  console.log("Download complete.");

  // Permission দাও
  chmodSync(BINARY_PATH, 0o755);
  execSync(`chmod 755 "${BINARY_PATH}"`);

  // Verify
  const result = execSync(`ls -la "${BINARY_PATH}"`).toString();
  console.log("Permission check:", result);

  const version = execSync(`"${BINARY_PATH}" --version`).toString().trim();
  console.log("yt-dlp version:", version);
}

setup().catch((err) => {
  console.error("Failed to setup yt-dlp:", err);
  process.exit(1);
});
