import { Request, Response } from "express";
import { createReadStream } from "fs";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import httpStatus from "http-status";
import { createVideoDownload, getVideoInfo } from "./download.service.js";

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
    const { url, formatId, audioFormatId } = req.query;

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

    const download = await createVideoDownload(url, fmtId, audioFmtId);

    if (download.type === "stream") {
      setDownloadHeaders(res, download.filename, download.mimeType);
      download.stream.pipe(res);

      download.stream.on("error", (err) => {
        console.error("[Stream error]:", err.message);
        if (!res.headersSent) {
          res.status(500).json({
            success: false,
            message: "Download failed. Please try again.",
          });
        } else {
          res.destroy();
        }
      });

      req.on("close", () => {
        if (!download.process.killed) download.process.kill("SIGTERM");
        download.stream.destroy();
      });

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

export const downloadController = {
  getVideoInfo: getVideoInfoController,
  downloadVideo: downloadVideoController,
  healthCheck,
};
