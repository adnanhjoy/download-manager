import { z } from "zod";
import { editorValidation } from "./editor.validation.js";

export type SourceKind = "video" | "audio" | "image";

export interface IEditorSource {
  id: string;
  filename: string;
  kind: SourceKind;
  size: number;
  duration: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
  createdAt: number;
  expiresAt: number;
}

export type RenderStatus = "queued" | "rendering" | "completed" | "failed" | "cancelled";

export interface IEditorRender {
  id: string;
  status: RenderStatus;
  progress: number;
  duration: number;
  filename: string;
  size: number | null;
  error: string | null;
  createdAt: number;
  completedAt: number | null;
  expiresAt: number;
}

export type IProject = z.infer<typeof editorValidation.renderBody>;
export type IClip = IProject["clips"][number];
