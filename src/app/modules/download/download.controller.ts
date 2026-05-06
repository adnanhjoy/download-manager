import { Request, Response } from "express";
import { catchAsync } from "../../../utils/catchAsync.js";
import { sendResponse } from "../../../utils/sendResponse.js";
import httpStatus from "http-status";
import { getVideoInfo, streamVideoDownload } from "./download.service.js";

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

    await streamVideoDownload(
      url,
      fmtId,
      audioFmtId,
      (stream, filename, mimeType) => {
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${encodeURIComponent(filename)}"`,
        );
        res.setHeader("Content-Type", mimeType);
        res.setHeader("Transfer-Encoding", "chunked");

        stream.pipe(res);

        stream.on("error", (err) => {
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
          console.log("[Client disconnected] destroying stream.");
          stream.destroy();
        });
      },
    );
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
