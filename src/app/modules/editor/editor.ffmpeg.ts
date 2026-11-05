import httpStatus from "http-status";
import ApiError from "../../../errors/ApiError.js";
import { IClip, IEditorSource, IProject } from "./editor.interface.js";

export type RenderSource = IEditorSource & { path: string };

export interface RenderLimits {
  maxRenderHeight: number;
  maxOutputSeconds: number;
  maxClips: number;
  preset: string;
  maxOutputBytes: number;
}

export interface BuildInput {
  project: IProject;
  sources: Map<string, RenderSource>;
  textFiles: string[];
  fontFile: string | null;
  outputPath: string;
  limits: RenderLimits;
}

const FPS = 30;
const SAMPLE_RATE = 48000;
const MIN_TRANSITION = 0.05;
const ASPECT_RATIO: Record<string, number> = { "9:16": 9 / 16, "16:9": 16 / 9, "1:1": 1, "4:5": 4 / 5, "4:3": 4 / 3 };
const TEXT_SIZE = { S: 0.06, M: 0.085, L: 0.115 };
const XFADE = { fade: "fade", dissolve: "dissolve", wipe: "wipeleft", slide: "slideleft" };
export const INPUT_FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,aac,flac,ogg,wav,avi,mpegts,flv,png_pipe,jpeg_pipe,webp_pipe,image2";
const INPUT_GUARD = ["-protocol_whitelist", "file", "-format_whitelist", INPUT_FORMATS];

const round = (n: number) => Math.round(n * 1000) / 1000;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const invalid = (message: string) => new ApiError(httpStatus.BAD_REQUEST, message);

const clipDuration = (clip: IClip) => (clip.out - clip.in) / clip.speed;

// The transition after clip i, clamped so it never exceeds half of either neighbouring clip.
export const transitionLengths = (clips: IClip[]) =>
  clips.slice(0, -1).map((clip, i) => {
    if (clip.transition.type === "none") return 0;
    const length = Math.min(clip.transition.duration, clipDuration(clip) / 2, clipDuration(clips[i + 1]) / 2);
    return length >= MIN_TRANSITION ? length : 0;
  });

export const projectDuration = (clips: IClip[]) =>
  clips.reduce((sum, clip) => sum + clipDuration(clip), 0) - transitionLengths(clips).reduce((sum, t) => sum + t, 0);

const atempoChain = (speed: number) => {
  const parts: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    parts.push("atempo=2");
    remaining /= 2;
  }
  while (remaining < 0.5) {
    parts.push("atempo=0.5");
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.001) parts.push(`atempo=${round(remaining)}`);
  return parts;
};

const colorFilters = (clip: IClip) => {
  let { contrast, saturation } = clip.adjust;
  const { brightness } = clip.adjust;
  const extra: string[] = [];

  switch (clip.filter) {
    case "vivid":
      saturation *= 1.45;
      contrast *= 1.08;
      break;
    case "mono":
      saturation = 0;
      contrast *= 1.1;
      break;
    case "warm":
      extra.push("colorbalance=rs=0.12:gs=0.03:bs=-0.12:rm=0.06:bm=-0.06");
      break;
    case "cool":
      extra.push("colorbalance=rs=-0.1:bs=0.14:rm=-0.04:bm=0.08");
      break;
    case "vintage":
      extra.push("curves=preset=vintage");
      saturation *= 0.85;
      break;
    case "dramatic":
      contrast *= 1.35;
      saturation *= 0.8;
      extra.push("vignette=PI/4");
      break;
    case "fade":
      extra.push("curves=preset=lighter");
      contrast *= 0.85;
      saturation *= 0.75;
      break;
  }

  const filters: string[] = [];
  if (brightness !== 0 || contrast !== 1 || saturation !== 1) {
    filters.push(`eq=brightness=${round(brightness * 0.3)}:contrast=${round(contrast)}:saturation=${round(saturation)}`);
  }
  return [...filters, ...extra];
};

const orientedSize = (clip: IClip, source: RenderSource) =>
  clip.rotate % 180 === 90 ? { width: source.height, height: source.width } : { width: source.width, height: source.height };

export const canvasSize = (project: IProject, sources: Map<string, RenderSource>, maxHeight: number) => {
  const firstVisual = project.clips.find((clip) => sources.get(clip.sourceId)?.hasVideo);
  const base = firstVisual
    ? orientedSize(firstVisual, sources.get(firstVisual.sourceId)!)
    : { width: 1280, height: 720 };
  const ratio = ASPECT_RATIO[project.canvas.aspect] ?? base.width / base.height;

  const requested = project.output.quality === "original" ? Infinity : Number(project.output.quality);
  const nativeShort = ratio >= 1 ? Math.min(base.height, base.width / ratio) : Math.min(base.width, base.height * ratio);
  const short = Math.min(nativeShort, requested, maxHeight);
  return ratio >= 1 ? { width: even(short * ratio), height: even(short) } : { width: even(short), height: even(short / ratio) };
};

export const buildRenderArgs = ({ project, sources, textFiles, fontFile, outputPath, limits }: BuildInput) => {
  const { clips, texts, overlays, audio, output, canvas } = project;
  if (clips.length > limits.maxClips) throw invalid(`A project can have at most ${limits.maxClips} clips.`);

  const audioOnly = output.format === "mp3";
  const total = projectDuration(clips);
  if (total <= 0) throw invalid("Nothing to export.");
  if (total > limits.maxOutputSeconds) throw invalid(`Exports are limited to ${limits.maxOutputSeconds} seconds.`);

  const lookup = (id: string) => {
    const source = sources.get(id);
    if (!source) throw new ApiError(httpStatus.NOT_FOUND, "Source file not found or expired. Please upload it again.");
    return source;
  };
  clips.forEach((clip) => {
    const source = lookup(clip.sourceId);
    if (source.kind !== "image" && clip.out > source.duration + 0.5) throw invalid("A clip extends past the end of its file.");
  });
  overlays.forEach((overlay) => {
    if (lookup(overlay.sourceId).kind !== "image") throw invalid("Overlays must be images.");
  });
  audio.forEach((track) => {
    if (!lookup(track.sourceId).hasAudio) throw invalid("An audio track has no sound.");
  });

  const hasClipAudio = clips.some((clip) => lookup(clip.sourceId).hasAudio && !clip.mute && clip.volume > 0);
  const hasAudio = hasClipAudio || audio.length > 0;
  if (audioOnly && !hasAudio) throw invalid("This project has no sound to export as MP3.");

  const { width: W, height: H } = canvasSize(project, sources, limits.maxRenderHeight);
  const inputs: string[] = [];
  let inputCount = 0;
  const addInput = (path: string, before: string[] = []) => {
    inputs.push("-threads", "1", ...before, ...INPUT_GUARD, "-i", path);
    return inputCount++;
  };

  const graph: string[] = [];
  const clipInputs = clips.map((clip) => {
    const source = lookup(clip.sourceId);
    if (source.kind === "image") {
      if (audioOnly) return -1;
      return addInput(source.path, ["-loop", "1", "-framerate", String(FPS), "-t", String(round(clipDuration(clip)))]);
    }
    const needsVideo = !audioOnly && source.hasVideo;
    const needsAudio = source.hasAudio && !clip.mute && clip.volume > 0 && hasClipAudio;
    // Seeking at the input means a clip never decodes frames outside its range, which keeps memory and CPU low.
    return needsVideo || needsAudio ? addInput(source.path, ["-ss", String(round(clip.in)), "-t", String(round(clip.out - clip.in))]) : -1;
  });

  clips.forEach((clip, i) => {
    const source = lookup(clip.sourceId);
    const index = clipInputs[i];
    const length = round(clipDuration(clip));

    if (!audioOnly) {
      if (source.hasVideo) {
        const v: string[] = [];
        if (source.kind !== "image") v.push("setpts=PTS-STARTPTS");
        if (clip.rotate === 90) v.push("transpose=1");
        if (clip.rotate === 180) v.push("hflip", "vflip");
        if (clip.rotate === 270) v.push("transpose=2");
        if (clip.flipH) v.push("hflip");
        if (clip.flipV) v.push("vflip");
        if (clip.fit === "cover") {
          v.push(
            `scale=${W}:${H}:force_original_aspect_ratio=increase`,
            `crop=${W}:${H}:'(iw-ow)*${round(clip.cropX)}':'(ih-oh)*${round(clip.cropY)}'`,
          );
        } else {
          v.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${canvas.background}`);
        }
        v.push("setsar=1", ...colorFilters(clip));
        if (clip.speed !== 1 && source.kind !== "image") v.push(`setpts=PTS/${round(clip.speed)}`);
        v.push(`fps=${FPS}`, "format=yuv420p", `settb=1/${FPS}`);
        graph.push(`[${index}:v]${v.join(",")}[v${i}]`);
      } else {
        graph.push(`color=c=${canvas.background}:s=${W}x${H}:r=${FPS}:d=${length},format=yuv420p,settb=1/${FPS}[v${i}]`);
      }
    }

    if (hasClipAudio) {
      if (source.hasAudio && !clip.mute && clip.volume > 0) {
        const a = ["asetpts=PTS-STARTPTS", ...atempoChain(clip.speed)];
        if (clip.volume !== 1) a.push(`volume=${round(clip.volume)}`);
        a.push(`aresample=${SAMPLE_RATE}`, "aformat=channel_layouts=stereo", `apad=whole_dur=${length}`, `atrim=duration=${length}`);
        graph.push(`[${index}:a]${a.join(",")}[a${i}]`);
      } else {
        graph.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${length}[a${i}]`);
      }
    }
  });

  const transitions = transitionLengths(clips);
  let videoLabel = "[v0]";
  let audioLabel = hasClipAudio ? "[a0]" : "";
  let elapsed = clipDuration(clips[0]);
  for (let i = 1; i < clips.length; i++) {
    const t = transitions[i - 1];
    const type = clips[i - 1].transition.type;
    if (!audioOnly) {
      const next = `[vj${i}]`;
      graph.push(
        t > 0
          ? `${videoLabel}[v${i}]xfade=transition=${XFADE[type as keyof typeof XFADE]}:duration=${round(t)}:offset=${round(elapsed - t)}${next}`
          : `${videoLabel}[v${i}]concat=n=2:v=1:a=0${next}`,
      );
      videoLabel = next;
    }
    if (hasClipAudio) {
      const next = `[aj${i}]`;
      graph.push(
        t > 0 ? `${audioLabel}[a${i}]acrossfade=d=${round(t)}${next}` : `${audioLabel}[a${i}]concat=n=2:v=0:a=1${next}`,
      );
      audioLabel = next;
    }
    elapsed += clipDuration(clips[i]) - t;
  }

  if (!audioOnly) {
    overlays.forEach((overlay, i) => {
      const index = addInput(lookup(overlay.sourceId).path);
      const opacity = overlay.opacity < 1 ? `,colorchannelmixer=aa=${round(overlay.opacity)}` : "";
      graph.push(`[${index}:v]format=rgba,scale=${even(W * overlay.scale)}:-2${opacity}[ov${i}]`);
      const next = `[vo${i}]`;
      graph.push(
        `${videoLabel}[ov${i}]overlay=x='main_w*${round(overlay.x)}-overlay_w/2':y='main_h*${round(overlay.y)}-overlay_h/2':enable='between(t,${round(overlay.start)},${round(overlay.end)})'${next}`,
      );
      videoLabel = next;
    });

    const short = Math.min(W, H);
    const pad = Math.max(4, Math.round(short * 0.02));
    texts.forEach((text, i) => {
      const font = fontFile ? `fontfile='${fontFile}':` : "";
      const box = text.background
        ? `:box=1:boxcolor=black@0.45:boxborderw=${pad}`
        : `:borderw=${Math.max(1, Math.round(pad / 5))}:bordercolor=black@0.8`;
      const next = `[vt${i}]`;
      graph.push(
        `${videoLabel}drawtext=${font}textfile='${textFiles[i]}':expansion=none:fontsize='min(${short}*${TEXT_SIZE[text.size]},w*1.7/${Math.max(1, text.content.length)})':fontcolor=${text.color}:x='w*${round(text.x)}-text_w/2':y='h*${round(text.y)}-text_h/2':enable='between(t,${round(text.start)},${round(text.end)})'${box}${next}`,
      );
      videoLabel = next;
    });
  }

  if (audio.length) {
    if (!audioLabel) {
      graph.push(`anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=duration=${round(total)}[abase]`);
      audioLabel = "[abase]";
    }
    const labels = audio.map((track, i) => {
      const length = track.out - track.in;
      const index = addInput(lookup(track.sourceId).path, ["-ss", String(round(track.in)), "-t", String(round(length))]);
      const a = ["asetpts=PTS-STARTPTS"];
      if (track.volume !== 1) a.push(`volume=${round(track.volume)}`);
      if (track.fadeIn > 0) a.push(`afade=t=in:st=0:d=${round(Math.min(track.fadeIn, length))}`);
      if (track.fadeOut > 0) {
        const d = Math.min(track.fadeOut, length);
        a.push(`afade=t=out:st=${round(length - d)}:d=${round(d)}`);
      }
      a.push(`aresample=${SAMPLE_RATE}`, "aformat=channel_layouts=stereo", `adelay=${Math.round(track.start * 1000)}:all=1`);
      graph.push(`[${index}:a]${a.join(",")}[mu${i}]`);
      return `[mu${i}]`;
    });
    graph.push(`${audioLabel}${labels.join("")}amix=inputs=${labels.length + 1}:duration=first:normalize=0[mixed]`);
    audioLabel = "[mixed]";
  }

  const args = ["-hide_banner", "-nostdin", "-y", "-filter_threads", "1", "-filter_complex_threads", "1", ...inputs, "-filter_complex", graph.join(";")];
  if (!audioOnly) args.push("-map", videoLabel);
  if (audioLabel) args.push("-map", audioLabel);

  if (audioOnly) {
    args.push("-c:a", "libmp3lame", "-q:a", "4");
  } else {
    args.push("-c:v", "libx264", "-preset", limits.preset, "-crf", "24", "-threads", "1", "-bf", "0", "-refs", "1", "-rc-lookahead", "0", "-movflags", "+faststart");
    if (audioLabel) args.push("-c:a", "aac", "-b:a", "128k");
    else args.push("-an");
  }
  args.push("-t", String(round(total)), "-fs", String(limits.maxOutputBytes), "-progress", "pipe:1", "-nostats", outputPath);

  return { args, duration: total, width: W, height: H };
};
