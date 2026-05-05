import jwt, { Secret, SignOptions } from "jsonwebtoken";
import { config } from "../config";
import bcrypt from "bcrypt";

export interface ITokenPayload {
  userId: string;
  email: string;
  role: string;
}

// Hash refresh token
export const hashToken = async (token: string): Promise<string> => {
  return await bcrypt.hash(token, 10);
};

// Generate Access Token
export const generateAccessToken = (payload: ITokenPayload): string => {
  const secret = config.jwt_access_secret as Secret;
  if (!secret) throw new Error("Access token secret not found");

  const options: SignOptions = {
    algorithm: "HS256",
    expiresIn: "15m",
  };

  return jwt.sign(payload, secret, options);
};

// Generate Refresh Token
export const generateRefreshToken = (payload: ITokenPayload): string => {
  const secret = config.jwt_refresh_secret as Secret;
  if (!secret) throw new Error("Refresh token secret not found");

  const options: SignOptions = {
    algorithm: "HS256",
    expiresIn: "7d",
  };

  return jwt.sign(payload, secret, options);
};
