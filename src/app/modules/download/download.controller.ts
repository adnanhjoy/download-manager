import { Request, Response } from "express";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import httpStatus from "http-status";
import { getVideoInfo, streamVideoDownload } from "./download.service.js";

const getVideoInfoController = catchAsync(async (req: Request, res: Response) => {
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
});

// এই endpoint টাই real download করবে — proxy হিসেবে কাজ করে
const downloadVideoController = catchAsync(async (req: Request, res: Response) => {
  const { url, formatId } = req.query;

  if (!url || typeof url !== "string") {
    return sendResponse(res, {
      success: false,
      statusCode: httpStatus.BAD_REQUEST,
      message: "URL is required",
      data: null,
    });
  }

  const fmtId = typeof formatId === "string" ? formatId : "best";

  await streamVideoDownload(url, fmtId, (stream, filename, mimeType) => {
    // Download headers
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Transfer-Encoding", "chunked");

    stream.pipe(res);

    stream.on("error", (err) => {
      console.error("Stream error:", err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "Download failed" });
      } else {
        res.destroy();
      }
    });

    req.on("close", () => {
      // Client disconnect হলে stream বন্ধ করা
      stream.destroy();
    });
  });
});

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