export interface IQualityOption {
  id: string; // "v:1080" | "best" | "a:mp3" | "a:m4a" | "file"
  kind: "video" | "audio" | "file";
  label: string;
  badge: string;
  ext: string;
  height: number | null;
  fps: number | null;
  hdr: boolean;
  filesize: number | null;
  note: string;
}

export interface IPlaylistEntry {
  id: string;
  url: string;
  title: string;
  duration: number;
  thumbnail: string;
}

export interface IMediaInfo {
  url: string;
  kind: "video" | "playlist" | "file";
  platform: string;
  title: string;
  thumbnail: string;
  duration: number;
  uploader: string;
  viewCount: number;
  options: IQualityOption[];
  formats: {
    formatId: string;
    quality: string;
    ext: string;
    filesize: number | null;
    hasVideo: boolean;
    hasAudio: boolean;
    tbr: number;
  }[];
  bestFormatId: string;
  bestAudioFormatId: string | null;
  entries?: IPlaylistEntry[];
  file?: {
    filename: string;
    size: number | null;
    mimeType: string;
    resumable: boolean;
  };
}

export type JobStatus =
  | "queued"
  | "starting"
  | "downloading"
  | "processing"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface IDownloadJob {
  id: string;
  url: string;
  optionId: string;
  title: string;
  thumbnail: string;
  platform: string;
  kind: "media" | "file";
  status: JobStatus;
  stage: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speed: number;
  eta: number | null;
  connections: number;
  filename: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  expiresAt: number | null;
}

export interface ICreateJobInput {
  url: string;
  optionId: string;
  title?: string;
  thumbnail?: string;
  subtitles?: boolean;
}
