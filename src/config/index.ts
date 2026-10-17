import dotenv from "dotenv";
dotenv.config();

export const config = {
  port: process.env.PORT || 5050,
  database_url: process.env.DATABASE_URL,
  jwt_access_secret: process.env.JWT_ACCESS_SECRET,
  jwt_refresh_secret: process.env.JWT_REFRESH_SECRET,
  jwt_access_expires: process.env.JWT_ACCESS_EXPIRES,
  jwt_refresh_expires: process.env.JWT_REFRESH_EXPIRES,
  superadmin_email: process.env.SUPERADMIN_EMAIL,
  superadmin_password: process.env.SUPERADMIN_PASSWORD,
};