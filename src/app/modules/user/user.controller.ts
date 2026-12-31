import { Request, Response } from "express";
import { userService } from "./user.service";
import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/sendResponse";
import httpStatus from "http-status";

// Create user account
const createUserAccount = catchAsync(async (req: Request, res: Response) => {
  const payload = req.body;
  const secretKey = req.get("secretkey");
  const result = await userService.createUserAccountService(
    payload,
    res,
    secretKey,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.CREATED,
    message: "Account created successfully",
    data: result,
  });
});

// Get all users with filters
const getAllUsers = catchAsync(async (req: Request, res: Response) => {
  const query = {
    page: req.query.page ? Number(req.query.page) : 1,
    limit: req.query.limit ? Number(req.query.limit) : 10,
    sortBy: req.query.sortBy as string,
    sortOrder: req.query.sortOrder as "asc" | "desc",
    role: req.query.role as string,
    search: req.query.search as string,
    isActive: req.query.isActive ? req.query.isActive === "true" : undefined,
  };

  const result = await userService.getAllUsersService(query);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Users retrieved successfully",
    data: result.users,
  });
});

// Get single user id
const getSingleUser = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const requestingUserId = req.user!.userId;
  const requestingUserRole = req.user!.role;
  const result = await userService.getSingleUserService(
    id,
    requestingUserId,
    requestingUserRole,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "User retrieved successfully",
    data: result,
  });
});

// Update user
const updateUser = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const requestingUserId = req.user!.userId;
  const requestingUserRole = req.user!.role;

  const result = await userService.updateUserService(
    id,
    req.body,
    requestingUserId,
    requestingUserRole,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "User updated successfully",
    data: result,
  });
});

// Soft delete user
const deleteUser = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const requestingUserId = req.user!.userId;
  const requestingUserRole = req.user!.role;

  const result = await userService.deleteUserService(
    id,
    requestingUserId,
    requestingUserRole,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: null,
  });
});

// Permanent delete user (superadmin only)
const permanentDeleteUser = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const requestingUserRole = req.user!.role;

  const result = await userService.permanentDeleteUserService(
    id,
    requestingUserRole,
  );

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: result.message,
    data: null,
  });
});

// Refresh access token
const refreshAccessToken = catchAsync(async (req: Request, res: Response) => {
  const { refreshToken } = req.body;

  const result = await userService.refreshAccessTokenService(refreshToken);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Access token refreshed successfully",
    data: result,
  });
});

export const userController = {
  createUserAccount,
  getAllUsers,
  getSingleUser,
  updateUser,
  deleteUser,
  permanentDeleteUser,
  refreshAccessToken,
};
