import { Request, Response } from "express";
import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/sendResponse";
import { authService } from "./auth.service";
import httpStatus from "http-status";

const loginUserController = catchAsync(async (req: Request, res: Response) => {
  const payload = req.body;
  const result = await authService.loginUserService(payload, res);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "User logged in successfully",
    data: result,
  });
});

export const authController = {
  loginUserController,
};
