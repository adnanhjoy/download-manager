import ApiError from "../../../errors/ApiError";
import IUser from "../user/user.interface";
import { User } from "../user/user.model";
import bcrypt from "bcrypt";
import {
  generateAccessToken,
  generateRefreshToken,
  hashToken,
  ITokenPayload,
} from "../../../utils/tokenGenerate";
import { Response } from "express";

const MAX_FAILED_ATTEMPTS = 5;
const REFRESH_TOKEN_TTL = 7 * 24 * 60 * 60 * 1000;

const loginUserService = async (payload: IUser, res: Response) => {
  const { email, password } = payload;

  const invalidCredentialsError = new ApiError(
    401,
    "Invalid email or password",
  );

  const user = await User.findOne({ email }).select(
    "+password +loginAttempts +lockUntil",
  );

  if (!user) {
    throw invalidCredentialsError;
  }

  // Check account lock
  if (user.lockUntil && user.lockUntil > new Date()) {
    throw new ApiError(
      423,
      "Account temporarily locked due to multiple failed login attempts",
    );
  }

  // Check password
  const isPasswordValid = await bcrypt.compare(password, user.password);

  if (!isPasswordValid) {
    user.loginAttempts += 1;

    // Lock account after max attempts
    if (user.loginAttempts >= MAX_FAILED_ATTEMPTS) {
      user.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
      user.loginAttempts = 0;
    }

    await user.save();
    throw invalidCredentialsError;
  }

  // Check if user is active
  if (!user.isActive) {
    throw new ApiError(403, "User account is deactivated");
  }

  // Reset failed attempts on successful login
  user.loginAttempts = 0;
  user.lockUntil = undefined;

  const tokenPayload: ITokenPayload = {
    userId: user._id.toString(),
    email: user.email,
    role: user.role,
  };

  const accessToken = generateAccessToken(tokenPayload);
  const refreshToken = generateRefreshToken(tokenPayload);

  // Hash & store refresh token
  user.refreshToken = await hashToken(refreshToken);
  user.refreshTokenExpiry = new Date(Date.now() + REFRESH_TOKEN_TTL);

  await user.save();

  const userObject = user.toObject();
  const { loginAttempts, lockUntil, ...safeUser } = userObject;

  res.cookie("refreshToken", refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    maxAge: REFRESH_TOKEN_TTL,
  });

  return {
    user: safeUser,
    accessToken,
  };
};

export const authService = {
  loginUserService,
};
