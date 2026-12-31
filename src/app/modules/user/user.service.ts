import ApiError from "../../../errors/ApiError";
import IUser from "./user.interface";
import { User } from "./user.model";
import jwt, { Secret } from "jsonwebtoken";
import bcrypt from "bcrypt";
import { config } from "../../../config";
import {
  generateAccessToken,
  generateRefreshToken,
  hashToken,
  ITokenPayload,
} from "../../../utils/tokenGenerate";
import { Response } from "express";

const REFRESH_TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;

// Create user account with tokens
const createUserAccountService = async (
  payload: IUser,
  res: Response,
  secretKey?: string,
) => {
  const { email, role, password } = payload;

  const existingUser = await User.findOne({ email });
  if (existingUser) {
    throw new ApiError(400, "User already exists with this email");
  }

  // This endpoint is public: it may only bootstrap the first superadmin, and
  // only with the server-side key. Admins are promoted through PATCH /:id.
  if (role === "superadmin") {
    const superAdminExist = await User.findOne({ role: "superadmin" });
    if (superAdminExist) {
      throw new ApiError(403, "Only one superadmin is allowed");
    }
    if (!process.env.SUPER_SECRET || secretKey !== process.env.SUPER_SECRET) {
      throw new ApiError(403, "Invalid or missing key for superadmin creation");
    }
  } else if (role && role !== "user") {
    throw new ApiError(403, "Only an admin can assign this role");
  }

  // Hash password
  const hashedPassword = await bcrypt.hash(password, 10);
  payload.password = hashedPassword;

  // Create user
  const user = await User.create(payload);

  // Generate tokens
  const tokenPayload: ITokenPayload = {
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
  };

  const accessToken = generateAccessToken(tokenPayload);
  const refreshToken = generateRefreshToken(tokenPayload);

  // Store hashed refresh token
  const hashedRefreshToken = await hashToken(refreshToken);
  user.refreshToken = hashedRefreshToken;
  user.refreshTokenExpiry = new Date(Date.now() + REFRESH_TOKEN_TTL);
  await user.save({});

  // Return response
  const userObject = user.toObject();
  const { password: _, refreshToken: __, ...userResponse } = userObject;

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    maxAge: REFRESH_TOKEN_TTL,
  });

  return {
    user: userResponse,
    accessToken,
  };
};

// Get all users
const getAllUsersService = async (query: any) => {
  const {
    page = 1,
    limit = 10,
    sortBy = "createdAt",
    sortOrder = "desc",
    role,
    search,
    isActive,
  } = query;

  const filter: any = {};

  if (role) filter.role = role;
  if (isActive !== undefined) filter.isActive = isActive;
  if (search) {
    filter.$or = [
      { email: { $regex: search, $options: "i" } },
      { name: { $regex: search, $options: "i" } },
    ];
  }

  const skip = (page - 1) * limit;

  const users = await User.find(filter)
    .select("-password -refreshToken")
    .sort({ [sortBy]: sortOrder === "asc" ? 1 : -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const total = await User.countDocuments(filter);

  return {
    users,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
};

// Get single user
const getSingleUserService = async (
  userId: string,
  requestingUserId: string,
  requestingUserRole: string,
) => {
  if (
    userId !== requestingUserId &&
    !["admin", "superadmin"].includes(requestingUserRole)
  ) {
    throw new ApiError(403, "You are not authorized to fetch this user");
  }

  const user = await User.findById(userId).select(
    "-password -refreshToken",
  );

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  return user;
};

// Update user
const updateUserService = async (
  userId: string,
  payload: Partial<IUser>,
  requestingUserId: string,
  requestingUserRole: string,
) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  if (
    userId !== requestingUserId &&
    !["admin", "superadmin"].includes(requestingUserRole)
  ) {
    throw new ApiError(403, "You are not authorized to update this user");
  }

  if (
    payload.role &&
    userId === requestingUserId &&
    requestingUserRole !== "superadmin"
  ) {
    throw new ApiError(403, "You cannot change your own role");
  }

  if (
    user.role === "superadmin" &&
    payload.role &&
    payload.role !== "superadmin"
  ) {
    throw new ApiError(403, "Cannot change superadmin role");
  }

  if (payload.role === "superadmin" && user.role !== "superadmin") {
    const superAdminExist = await User.findOne({ role: "superadmin" });
    if (superAdminExist) {
      throw new ApiError(403, "Only one superadmin is allowed");
    }
  }

  if (payload.email && payload.email !== user.email) {
    const emailExists = await User.findOne({ email: payload.email });
    if (emailExists) {
      throw new ApiError(400, "Email already in use");
    }
  }

  // Update user
  Object.assign(user, payload);
  await user.save({});

  const updatedUser = user.toObject();
  const { password: _, refreshToken: __, ...userResponse } = updatedUser;

  return userResponse;
};

// Soft delete user
const deleteUserService = async (
  userId: string,
  requestingUserId: string,
  requestingUserRole: string,
) => {
  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  if (!["admin", "superadmin"].includes(requestingUserRole)) {
    throw new ApiError(403, "You are not authorized to delete users");
  }

  if (userId === requestingUserId) {
    throw new ApiError(403, "You cannot delete your own account");
  }

  if (user.role === "superadmin") {
    throw new ApiError(403, "Cannot delete superadmin account");
  }

  user.isActive = false;
  user.deletedAt = new Date();
  await user.save({});

  return { message: "User deleted successfully" };
};

// Permanent delete
const permanentDeleteUserService = async (
  userId: string,
  requestingUserRole: string,
) => {
  if (requestingUserRole !== "superadmin") {
    throw new ApiError(403, "Only superadmin can permanently delete users");
  }

  const user = await User.findById(userId);

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  if (user.role === "superadmin") {
    throw new ApiError(403, "Cannot delete superadmin account");
  }

  await User.findByIdAndDelete(userId);

  return { message: "User permanently deleted" };
};

// Refresh token
const refreshAccessTokenService = async (refreshToken: string) => {
  if (!refreshToken) {
    throw new ApiError(401, "Refresh token is required");
  }

  let decoded: any;
  try {
    decoded = jwt.verify(refreshToken, config.jwt_refresh_secret as Secret);
  } catch (error) {
    throw new ApiError(401, "Invalid or expired refresh token");
  }

  const user = await User.findById(decoded.userId).select(
    "+refreshToken +refreshTokenExpiry",
  );

  if (!user) {
    throw new ApiError(404, "User not found");
  }

  if (!user.isActive) {
    throw new ApiError(403, "User account is deactivated");
  }

  if (!user.refreshTokenExpiry || user.refreshTokenExpiry < new Date()) {
    throw new ApiError(401, "Refresh token has expired");
  }

  const isValidToken = await bcrypt.compare(refreshToken, user.refreshToken!);
  if (!isValidToken) {
    throw new ApiError(401, "Invalid refresh token");
  }

  const tokenPayload: ITokenPayload = {
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
  };

  const newAccessToken = generateAccessToken(tokenPayload);

  return { accessToken: newAccessToken };
};

export const userService = {
  createUserAccountService,
  getAllUsersService,
  getSingleUserService,
  updateUserService,
  deleteUserService,
  permanentDeleteUserService,
  refreshAccessTokenService,
};