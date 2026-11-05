import { Request, Response } from "express";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import httpStatus from "http-status";
import { getVideoInfo } from "./download.service.js";
import { downloadEngine } from "./download.engine.js";
import { IDownloadJob } from "./download.interface.js";
import { isUuid } from "../../middleware/uuidParam";

const getVideoInfoController = catchAsync(
  async (req: Request, res: Response) => {
    const { url } = req.query;

    if (!url || typeof url !== "string" || url.length > 4000) {
      return sendResponse(res, {
        success: false,
        statusCode: httpStatus.BAD_REQUEST,
        message: "URL is required",
        data: null,
      });
    }

    const result = await getVideoInfo(url);

    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: "Video info extracted successfully",
      data: result,
    });
  },
);

const healthCheck = catchAsync(async (_req: Request, res: Response) => {
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Server is running",
    data: { status: "healthy", timestamp: new Date().toISOString() },
  });
});

const parseIds = (value: unknown) =>
  (typeof value === "string" ? value.split(",") : [])
    .map((id) => id.trim())
    .filter(isUuid)
    .slice(0, 100);

const createJobs = catchAsync(async (req: Request, res: Response) => {
  const jobs: IDownloadJob[] = [];
  for (const item of req.body.items) {
    jobs.push(await downloadEngine.create(item));
  }

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.CREATED,
    message: `${jobs.length} download(s) added to queue`,
    data: jobs,
  });
});

const listJobs = catchAsync(async (req: Request, res: Response) => {
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Jobs retrieved",
    data: downloadEngine.list(parseIds(req.query.ids)),
  });
});

const MAX_STREAMS_PER_IP = 4;
const openStreams = new Map<string, number>();

const jobEvents = (req: Request, res: Response) => {
  const ids = new Set(parseIds(req.query.ids));
  const ip = req.ip || "unknown";
  const open = openStreams.get(ip) || 0;
  if (open >= MAX_STREAMS_PER_IP) {
    res.status(httpStatus.TOO_MANY_REQUESTS).json({
      success: false,
      statusCode: httpStatus.TOO_MANY_REQUESTS,
      message: "Too many open connections.",
    });
    return;
  }
  openStreams.set(ip, open + 1);

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 3000\n\n");

  const send = (event: string, data: unknown) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  send("snapshot", downloadEngine.list([...ids]));

  const onUpdate = (job: IDownloadJob) => {
    if (ids.has(job.id)) send("job", job);
  };
  const onRemoved = (id: string) => {
    if (ids.has(id)) send("removed", { id });
  };
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);

  downloadEngine.on("update", onUpdate);
  downloadEngine.on("removed", onRemoved);
  req.on("close", () => {
    const remaining = (openStreams.get(ip) || 1) - 1;
    if (remaining > 0) openStreams.set(ip, remaining);
    else openStreams.delete(ip);
    clearInterval(heartbeat);
    downloadEngine.off("update", onUpdate);
    downloadEngine.off("removed", onRemoved);
  });
};

const jobAction = (action: "pause" | "resume" | "cancel") =>
  catchAsync(async (req: Request, res: Response) => {
    const job = downloadEngine[action](String(req.params.id));
    sendResponse(res, {
      success: true,
      statusCode: httpStatus.OK,
      message: `Job ${action} requested`,
      data: job,
    });
  });

const removeJob = catchAsync(async (req: Request, res: Response) => {
  downloadEngine.remove(String(req.params.id));
  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Job removed",
    data: null,
  });
});

const downloadJobFile = catchAsync(async (req: Request, res: Response) => {
  const { filePath, filename } = await downloadEngine.getFile(
    String(req.params.id),
  );

  await new Promise<void>((resolve, reject) => {
    res.download(
      filePath,
      filename,
      { headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
      (err) => (err && !res.headersSent ? reject(err) : resolve()),
    );
  });
});

export const downloadController = {
  getVideoInfo: getVideoInfoController,
  healthCheck,
  createJobs,
  listJobs,
  jobEvents,
  pauseJob: jobAction("pause"),
  resumeJob: jobAction("resume"),
  cancelJob: jobAction("cancel"),
  removeJob,
  downloadJobFile,
};
