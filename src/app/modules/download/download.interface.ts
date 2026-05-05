export interface IVideoInfo {
  title: string;
  thumbnail: string;
  duration: number;
  directUrl: string;
  formats: {
    quality: string;
    url: string;
    ext: string;
    filesize: number | null;
  }[];
}
