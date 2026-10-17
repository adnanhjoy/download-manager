import { Request, Response } from "express";
import { createReadStream } from "fs";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import httpStatus from "http-status";
import { createVideoDownload, getVideoInfo } from "./download.service.js";
import { downloadEngine } from "./download.engine.js";
import { IDownloadJob } from "./download.interface.js";

const toAsciiFilename = (filename: string) =>
  filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

const setDownloadHeaders = (
  res: Response,
  filename: string,
  mimeType: string,
  size?: number,
) => {
  const asciiFilename = toAsciiFilename(filename);

  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.setHeader("Content-Type", mimeType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  if (size !== undefined) res.setHeader("Content-Length", String(size));
};

const getVideoInfoController = catchAsync(
  async (req: Request, res: Response) => {
    const { url } = req.query;

    if (!url || typeof url !== "string") {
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

const downloadVideoController = catchAsync(
  async (req: Request, res: Response) => {
    const { url, formatId, audioFormatId, proxy } = req.query;

    if (!url || typeof url !== "string") {
      return sendResponse(res, {
        success: false,
        statusCode: httpStatus.BAD_REQUEST,
        message: "URL is required",
        data: null,
      });
    }

    const fmtId = typeof formatId === "string" ? formatId : "best";
    const audioFmtId =
      typeof audioFormatId === "string" ? audioFormatId : undefined;
    const preferRedirect = proxy !== "true";

    const download = await createVideoDownload(
      url,
      fmtId,
      audioFmtId,
      preferRedirect,
    );

    if (download.type === "redirect") {
      res.redirect(302, download.url);
      return;
    }

    setDownloadHeaders(res, download.filename, download.mimeType, download.size);
    const fileStream = createReadStream(download.filePath);

    fileStream.pipe(res);
    fileStream.on("error", (err) => {
      console.error("[File stream error]:", err.message);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Download failed. Please try again.",
        });
      } else {
        res.destroy();
      }
    });

    res.on("close", () => {
      fileStream.destroy();
      download.cleanup().catch((err) => {
        console.error("[Temp cleanup error]:", err.message);
      });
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
    .filter(Boolean)
    .slice(0, 200);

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

// Server-Sent Events: pushes live progress for the jobs this client owns
const jobEvents = (req: Request, res: Response) => {
  const ids = new Set(parseIds(req.query.ids));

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

// res.download supports Range requests, so browsers can resume the save too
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
  downloadVideo: downloadVideoController,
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
