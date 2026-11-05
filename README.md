# Vidora API

Express + TypeScript backend for the Vidora web and mobile apps: a yt-dlp/direct download queue and a server-side, multi-clip video editor built on ffmpeg.

## Run

```
npm install
npm run setup:yt-dlp
npm run dev
```

Configuration is documented in `.env.example`. Defaults fit a 512 MB Render Free instance.

## API (`/api/v1`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/download/info?url=` | Media info and quality options |
| POST | `/download/jobs` | Queue downloads |
| GET | `/download/jobs?ids=` / `/download/jobs/events?ids=` | Job status / live SSE |
| POST | `/download/jobs/:id/{pause,resume,cancel}` | Control a job |
| GET, DELETE | `/download/jobs/:id/file`, `/download/jobs/:id` | Save / remove |
| GET | `/editor/limits` | Server export limits |
| PUT | `/editor/sources` | Upload raw bytes, named by `X-Filename` |
| POST | `/editor/sources/from-job/:id` | Use a finished download as a source |
| POST | `/editor/renders` | Queue an export of a project |
| GET | `/editor/renders/:id`, `/editor/renders/:id/file` | Poll / save |

## Test

`npm test` builds real exports with the bundled ffmpeg.

## Deploy

`render.yaml` is a Render Blueprint for this API and the web frontend.
