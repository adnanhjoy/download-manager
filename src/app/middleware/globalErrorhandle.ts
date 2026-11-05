import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { ZodError } from "zod";
import ApiError from "../../errors/ApiError";
import { sendResponse } from "../../utils/sendResponse";
import { logger } from "../../utils/logger";

const globalErrorHandler = (err: any, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(err);

  if (err instanceof ApiError) {
    return sendResponse(res, { success: false, statusCode: err.statusCode, message: err.message });
  }
  if (err instanceof ZodError) {
    return sendResponse(res, { success: false, statusCode: httpStatus.BAD_REQUEST, message: "Invalid request." });
  }

  const status = Number(err.status || err.statusCode);
  if (status >= 400 && status < 500) {
    return sendResponse(res, { success: false, statusCode: status, message: "Invalid request." });
  }

  logger.error(err.stack || err.message);
  return sendResponse(res, {
    success: false,
    statusCode: httpStatus.INTERNAL_SERVER_ERROR,
    message: "Something went wrong.",
  });
};

export default globalErrorHandler;
