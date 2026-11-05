import { z } from "zod";

const ASPECTS = ["original", "9:16", "16:9", "1:1", "4:5", "4:3"] as const;
const FILTERS = ["none", "vivid", "mono", "warm", "cool", "vintage", "dramatic", "fade"] as const;
const TRANSITIONS = ["none", "fade", "dissolve", "wipe", "slide"] as const;

const unit = z.number().min(0).max(1);
const seconds = z.number().min(0).max(86400);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const clip = z
  .strictObject({
    sourceId: z.uuid(),
    in: seconds,
    out: seconds,
    speed: z.number().min(0.25).max(4).default(1),
    volume: z.number().min(0).max(3).default(1),
    mute: z.boolean().default(false),
    rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
    flipH: z.boolean().default(false),
    flipV: z.boolean().default(false),
    fit: z.enum(["contain", "cover"]).default("contain"),
    cropX: unit.default(0.5),
    cropY: unit.default(0.5),
    filter: z.enum(FILTERS).default("none"),
    adjust: z
      .strictObject({
        brightness: z.number().min(-1).max(1).default(0),
        contrast: z.number().min(0).max(2).default(1),
        saturation: z.number().min(0).max(3).default(1),
      })
      .default({ brightness: 0, contrast: 1, saturation: 1 }),
    transition: z
      .strictObject({ type: z.enum(TRANSITIONS).default("none"), duration: z.number().min(0).max(2).default(0.5) })
      .default({ type: "none", duration: 0.5 }),
  })
  .refine((c) => c.out > c.in, "Clip end must be after its start");

const timed = { start: seconds, end: seconds };
const afterStart = (item: { start: number; end: number }) => item.end > item.start;

const renderBody = z.strictObject({
  canvas: z
    .strictObject({ aspect: z.enum(ASPECTS).default("original"), background: hexColor.default("#000000") })
    .default({ aspect: "original", background: "#000000" }),
  clips: z.array(clip).min(1).max(50),
  texts: z
    .array(
      z
        .strictObject({
          ...timed,
          content: z.string().trim().min(1).max(120),
          x: unit.default(0.5),
          y: unit.default(0.85),
          size: z.enum(["S", "M", "L"]).default("M"),
          color: hexColor.default("#FFFFFF"),
          background: z.boolean().default(true),
        })
        .refine(afterStart, "Text end must be after its start"),
    )
    .max(20)
    .default([]),
  overlays: z
    .array(
      z
        .strictObject({
          ...timed,
          sourceId: z.uuid(),
          x: unit.default(0.5),
          y: unit.default(0.5),
          scale: z.number().min(0.05).max(1).default(0.3),
          opacity: unit.default(1),
        })
        .refine(afterStart, "Overlay end must be after its start"),
    )
    .max(10)
    .default([]),
  audio: z
    .array(
      z
        .strictObject({
          sourceId: z.uuid(),
          start: seconds,
          in: seconds,
          out: seconds,
          volume: z.number().min(0).max(3).default(1),
          fadeIn: z.number().min(0).max(10).default(0),
          fadeOut: z.number().min(0).max(10).default(0),
        })
        .refine((a) => a.out > a.in, "Audio end must be after its start"),
    )
    .max(6)
    .default([]),
  output: z
    .strictObject({
      format: z.enum(["mp4", "mp3"]).default("mp4"),
      quality: z.enum(["original", "1080", "720", "480"]).default("original"),
    })
    .default({ format: "mp4", quality: "original" }),
});

const renderSchema = z.object({ body: renderBody });

export const editorValidation = { renderBody, renderSchema };
