# Download Manager API

A production-ready Node.js backend API for video downloading with Express.js and TypeScript.

## Features

- **Video Info Extraction**: Get metadata without downloading
- **Video Download**: Download videos in specified formats
- **Health Check**: Monitor server status
- **Rate Limiting**: Protect against abuse
- **Automatic Cleanup**: Remove old files automatically
- **Swagger Documentation**: Interactive API docs

## Download Engine (IDM-style)

Downloads run as server-side **jobs** in a queue. The browser gets live progress over
Server-Sent Events and saves the finished file with a normal (resumable) download.

- **Social media / video sites** — yt-dlp (1800+ sites: YouTube, Facebook, Instagram, TikTok, X, Reddit, Vimeo...), up to 8K/4K/HDR/60fps with video + audio merged by ffmpeg, MP3/M4A extraction, playlists, optional embedded subtitles.
- **Direct files** (zip, exe, pdf, iso, mp4 on a CDN...) — multi-connection segmented downloader (default 8 connections) with dynamic segment splitting, retries, stall detection and pause/resume.
- **Unknown pages** — falls back to scanning the page for embedded `<video>`, `og:video`, `.m3u8` and `.mp4` links.
- Private/internal network URLs are blocked (SSRF protection); finished files are deleted after `FILE_TTL_MINUTES`.

`npm run setup:yt-dlp` installs both `bin/yt-dlp` and a static `bin/ffmpeg` (required for HD merging).

| Method | Endpoint | Description |
| ------ | -------- | ----------- |
| GET | `/api/v1/download/info?url=` | Media info, quality options, playlist entries or direct-file details |
| POST | `/api/v1/download/jobs` | `{ items: [{ url, optionId, title?, thumbnail?, subtitles? }] }` (max 50) |
| GET | `/api/v1/download/jobs?ids=a,b` | Job status |
| GET | `/api/v1/download/jobs/events?ids=a,b` | Live progress (SSE) |
| POST | `/api/v1/download/jobs/:id/pause \| resume \| cancel` | Control a job |
| DELETE | `/api/v1/download/jobs/:id` | Remove job and its file |
| GET | `/api/v1/download/jobs/:id/file` | Save the finished file (supports Range) |

`optionId`: `v:<height>` (e.g. `v:1080`), `best`, `a:mp3`, `a:m4a`, or `file` for direct files.

## Tech Stack

- **Runtime**: Node.js (ES Modules)
- **Language**: TypeScript
- **Framework**: Express.js
- **Video Processing**: yt-dlp
- **Validation**: Zod
- **Documentation**: Swagger/OpenAPI
- **Logging**: Winston

## Quick Start

### 1. Prerequisites

Install yt-dlp and ffmpeg:

**Windows:**
```powershell
# Install yt-dlp
pip install yt-dlp

# Install ffmpeg (using chocolatey)
choco install ffmpeg
```

**macOS:**
```bash
brew install yt-dlp ffmpeg
```

**Linux:**
```bash
sudo apt install yt-dlp ffmpeg
```

### 2. Installation

```bash
npm install
```

### 3. Configuration

Edit `.env` file with your settings:
```
PORT=5000
DATABASE_URL=your_mongodb_url
SUPERADMIN_EMAIL=admin@example.com
SUPERADMIN_PASSWORD=secure_password
```

### 4. Run the Application

Development:
```bash
npm run dev
```

Production:
```bash
npm run build
npm start
```

## API Endpoints

### GET /api/v1/download/info?url={video_url}
Returns video metadata (title, thumbnail, duration, formats)

### GET /api/v1/download/stream?url={video_url}
Fastest download mode. Redirects the browser to the provider's signed media URL
when possible.

### GET /api/v1/download/stream?url={video_url}&proxy=true
Server-side download mode. The API downloads/remuxes to a finalized MP4 in the
temporary directory, streams it to the browser, then deletes the temp file.

### GET /api/v1/download/health
Returns server health status

## Production Notes for YouTube/TikTok

Some providers block anonymous server downloads, especially YouTube and TikTok
requests from datacenter IPs. For protected, age-restricted, private,
region-blocked, or bot-check videos, configure one of these Render environment
variables:

```env
YT_DLP_COOKIES_BASE64=<base64 encoded Netscape cookies.txt>
```

or:

```env
YT_DLP_COOKIES_PATH=/path/to/cookies.txt
```

For best performance, call `/download/stream` directly when the user clicks
download. Only call `/download/info` when the UI needs metadata/format choices.

## API Documentation

Visit `http://localhost:5000/api/docs` for interactive Swagger documentation.

## Project Structure

```
src/
├── app/
│   ├── modules/
│   │   └── download/          # Download module
│   │       ├── download.interface.ts
│   │       ├── download.validation.ts
│   │       ├── download.service.ts
│   │       ├── download.controller.ts
│   │       ├── download.routes.ts
│   │       └── download.swagger.ts
│   └── routes/
│       └── index.ts           # Route aggregator
├── app.ts                     # Express app setup
└── server.ts                  # Server entry point
```

## Rate Limiting

- Info endpoint: 30 requests/15 min
- Download endpoint: 10 requests/15 min

## File Cleanup

Downloaded files are automatically deleted after 60 minutes. Cleanup runs every hour.

## License

MIT
