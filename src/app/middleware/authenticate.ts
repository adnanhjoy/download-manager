import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import ApiError from "../../errors/ApiError";
import { User } from "../modules/user/user.model";
import { catchAsync } from "../../utils/catchAsync";

interface JwtPayload {
  userId: string;
  email: string;
  role: string;
  iat: number;
  exp: number;
}

interface AuthRequest extends Request {
  user?: {
    userId: string;
    email: string;
    role: string;
  };
}

export const authenticate = catchAsync(
  async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new ApiError(401, "Unauthorized access. Please authenticate.");
    }

    const token = authHeader.split(" ")[1];

    // Verify token
    let decoded: JwtPayload;
    try {
      decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET!) as JwtPayload;
    } catch (error: any) {
      if (error.name === "TokenExpiredError") {
        throw new ApiError(401, "Token has expired. Please login again.");
      }
      if (error.name === "JsonWebTokenError") {
        throw new ApiError(401, "Invalid token. Please authenticate.");
      }
      throw new ApiError(401, "Token verification failed.");
    }

    const user = await User.findById(decoded.userId).select("+isActive");

    if (!user) {
      throw new ApiError(401, "User no longer exists.");
    }

    if (!user.isActive) {
      throw new ApiError(
        403,
        "Your account has been deactivated. Please contact support.",
      );
    }

    req.user = {
      userId: decoded.userId,
      email: decoded.email,
      role: decoded.role,
    };

    next();
  },
);

//check user roles
export const authorize = (...allowedRoles: string[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new ApiError(401, "Authentication required.");
    }

    if (!allowedRoles.includes(req.user.role)) {
      throw new ApiError(
        403,
        `Access denied. This action requires one of the following roles: ${allowedRoles.join(", ")}`,
      );
    }

    next();
  };
};
