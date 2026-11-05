import { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import { editorEngine } from "./editor.engine.js";
import { editorValidation } from "./editor.validation.js";

const reply = (res: Response, statusCode: number, message: string, data: unknown = null) =>
  sendResponse(res, { success: true, statusCode, message, data });

const limits = catchAsync(async (_req: Request, res: Response) => {
  reply(res, httpStatus.OK, "Editor limits", editorEngine.getLimits());
});

const uploadSource = catchAsync(async (req: Request, res: Response) => {
  const header = req.header("x-filename") || "";
  let filename = header;
  try {
    filename = decodeURIComponent(header);
  } catch {}
  const length = Number(req.header("content-length")) || null;
  reply(res, httpStatus.CREATED, "Source uploaded", await editorEngine.upload(req, filename, length));
});

const sourceFromJob = catchAsync(async (req: Request, res: Response) => {
  reply(res, httpStatus.CREATED, "Source created", await editorEngine.fromJob(String(req.params.id)));
});

const removeSource = catchAsync(async (req: Request, res: Response) => {
  editorEngine.removeSource(String(req.params.id));
  reply(res, httpStatus.OK, "Source removed");
});

const createRender = catchAsync(async (req: Request, res: Response) => {
  const project = editorValidation.renderBody.parse(req.body);
  reply(res, httpStatus.CREATED, "Render queued", editorEngine.render(project));
});

const getRender = catchAsync(async (req: Request, res: Response) => {
  reply(res, httpStatus.OK, "Render status", editorEngine.getRender(String(req.params.id)));
});

const cancelRender = catchAsync(async (req: Request, res: Response) => {
  reply(res, httpStatus.OK, "Render cancelled", editorEngine.cancel(String(req.params.id)));
});

const removeRender = catchAsync(async (req: Request, res: Response) => {
  editorEngine.removeRender(String(req.params.id));
  reply(res, httpStatus.OK, "Render removed");
});

const downloadRender = catchAsync(async (req: Request, res: Response) => {
  const { filePath, filename } = editorEngine.getRenderFile(String(req.params.id));
  await new Promise<void>((resolve, reject) => {
    res.download(
      filePath,
      filename,
      { headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
      (err) => (err && !res.headersSent ? reject(err) : resolve()),
    );
  });
});

export const editorController = {
  limits,
  uploadSource,
  sourceFromJob,
  removeSource,
  createRender,
  getRender,
  cancelRender,
  removeRender,
  downloadRender,
};
