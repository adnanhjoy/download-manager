# Download Manager Setup Guide

## Prerequisites

Before running this project, ensure you have the following installed:

### 1. Node.js
- Version: 18.x or higher
- Download: https://nodejs.org/

### 2. yt-dlp
yt-dlp is required for downloading videos.

**Windows:**
```powershell
# Using pip (recommended)
pip install yt-dlp

# Or download the executable from:
# https://github.com/yt-dlp/yt-dlp/releases
# Place yt-dlp.exe in your PATH
```

**macOS:**
```bash
brew install yt-dlp
```

**Linux:**
```bash
sudo apt install yt-dlp  # Debian/Ubuntu
# or
sudo pacman -S yt-dlp    # Arch Linux
# or
pip install yt-dlp
```

Verify installation:
```bash
yt-dlp --version
```

### 3. FFmpeg (for video/audio merging)

**Windows:**
```powershell
# Using chocolatey
choco install ffmpeg

# Or download from: https://ffmpeg.org/download.html
# Extract and add to your PATH
```

**macOS:**
```bash
brew install ffmpeg
```

**Linux:**
```bash
sudo apt install ffmpeg  # Debian/Ubuntu
```

Verify installation:
```bash
ffmpeg -version
```

## Installation Steps

1. **Clone the repository:**
```bash
git clone <repository-url>
cd download-manager
```

2. **Install dependencies:**
```bash
npm install
```

3. **Configure environment variables:**
```bash
cp .env.example .env
# Edit .env with your configuration
```

4. **Build the project:**
```bash
npm run build
```

5. **Start the server:**

Development mode:
```bash
npm run dev
```

Production mode:
```bash
npm start
```

## API Endpoints

### 1. Get Video Info
```
GET /api/v1/download/info?url=<video_url>
```

Returns video metadata including title, thumbnail, duration, and available formats.

### 2. Download Video
```
POST /api/v1/download
Content-Type: application/json

{
  "url": "<video_url>",
  "format": "best"  // or specific format id
}
```

Downloads the video and returns download URL.

### 3. Health Check
```
GET /api/v1/download/health
```

Returns server status.

## Rate Limiting

- Info endpoint: 30 requests per 15 minutes
- Download endpoint: 10 requests per 15 minutes

## File Cleanup

Downloaded files are automatically cleaned up after 60 minutes. The cleanup runs every hour.

## API Documentation

Swagger UI is available at:
```
http://localhost:<PORT>/api/docs
```

## Troubleshooting

### yt-dlp not found
Ensure yt-dlp is installed and in your PATH:
```bash
yt-dlp --version
```

### FFmpeg errors
Ensure FFmpeg is installed for merging video/audio streams:
```bash
ffmpeg -version
```

### Permission errors on downloads folder
Ensure the application has write permissions to the `downloads/` directory.

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| PORT | Server port (default: 5000) | No |
| DATABASE_URL | MongoDB connection string | Yes |
| SUPERADMIN_EMAIL | Superadmin email | Yes |
| SUPERADMIN_PASSWORD | Superadmin password | Yes |
