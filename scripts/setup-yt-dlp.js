import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const BIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../bin");
const YT_DLP_VERSION = "2026.10.26";
const YT_DLP_SHA256 = "767ba9dce7052aa196f8b12652f433d76de128ba168966fa84b6394d5e6c6795";
const YT_DLP_URL = `https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}/yt-dlp_linux`;
const FFMPEG_RELEASE = "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest";
const FFMPEG_ARCHIVE = "ffmpeg-master-latest-linux64-gpl.tar.xz";

const download = (url, file) =>
  execFileSync("curl", ["-fsSL", "--proto", "=https", "--retry", "3", url, "-o", file], { stdio: "inherit" });
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const verify = (file, expected) => {
  const actual = sha256(file);
  if (actual !== expected) {
    rmSync(file, { force: true });
    throw new Error(`Checksum mismatch for ${path.basename(file)}: ${actual}`);
  }
};

mkdirSync(BIN_DIR, { recursive: true });

const ytDlp = path.join(BIN_DIR, "yt-dlp");
rmSync(ytDlp, { force: true });
download(YT_DLP_URL, ytDlp);
verify(ytDlp, YT_DLP_SHA256);
chmodSync(ytDlp, 0o755);
console.log("yt-dlp", execFileSync(ytDlp, ["--version"]).toString().trim());

const ffmpeg = path.join(BIN_DIR, "ffmpeg");
const ffprobe = path.join(BIN_DIR, "ffprobe");
if (!existsSync(ffmpeg) || !existsSync(ffprobe)) {
  const archive = path.join(BIN_DIR, FFMPEG_ARCHIVE);
  const sums = path.join(BIN_DIR, "checksums.sha256");
  download(`${FFMPEG_RELEASE}/checksums.sha256`, sums);
  const line = readFileSync(sums, "utf8").split("\n").find((entry) => entry.trim().endsWith(FFMPEG_ARCHIVE));
  unlinkSync(sums);
  if (!line) throw new Error("ffmpeg checksum not published");
  download(`${FFMPEG_RELEASE}/${FFMPEG_ARCHIVE}`, archive);
  verify(archive, line.trim().split(/\s+/)[0]);
  execFileSync("tar", ["-xJf", archive, "-C", BIN_DIR, "--strip-components=2", "--wildcards", "*/bin/ffmpeg", "*/bin/ffprobe"], { stdio: "inherit" });
  unlinkSync(archive);
  chmodSync(ffmpeg, 0o755);
  chmodSync(ffprobe, 0o755);
}
console.log(execFileSync(ffmpeg, ["-version"]).toString().split("\n")[0]);
