import { execSync } from "child_process";
import { existsSync, mkdirSync, chmodSync } from "fs";
import path from "path";
import https from "https";
import fs from "fs";

const BIN_DIR = path.resolve(process.cwd(), "bin");
const BINARY_PATH = path.join(BIN_DIR, "yt-dlp");
const YT_DLP_URL =
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";

async function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);

    const request = (urlToFetch) => {
      https
        .get(urlToFetch, (res) => {
          // redirect handle
          if (res.statusCode === 302 || res.statusCode === 301) {
            file.close();
            request(res.headers.location);
            return;
          }
          res.pipe(file);
          file.on("finish", () => {
            file.close(resolve);
          });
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
    console.log("✅ yt-dlp already exists, skipping download.");
    return;
  }

  console.log("⬇️ Downloading yt-dlp for Linux...");
  await download(YT_DLP_URL, BINARY_PATH);

  // Executable permission দাও
  chmodSync(BINARY_PATH, "755");
  console.log("✅ yt-dlp installed successfully at:", BINARY_PATH);
}

setup().catch((err) => {
  console.error("❌ Failed to setup yt-dlp:", err);
  process.exit(1);
});
