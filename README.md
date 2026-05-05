# Download Manager API

A production-ready Node.js backend API for video downloading with Express.js and TypeScript.

## Features

- **Video Info Extraction**: Get metadata without downloading
- **Video Download**: Download videos in specified formats
- **Health Check**: Monitor server status
- **Rate Limiting**: Protect against abuse
- **Automatic Cleanup**: Remove old files automatically
- **Swagger Documentation**: Interactive API docs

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

### POST /api/v1/download
Downloads video
```json
{
  "url": "https://youtube.com/watch?v=...",
  "format": "best"
}
```

### GET /api/v1/download/health
Returns server health status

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
