import mongoose from "mongoose";
import app from "./app";
import { logger } from "./utils/logger";
import { config } from "./config";
import { User } from "./app/modules/user/user.model";
import bcrypt from "bcrypt";

const createSuperAdmin = async () => {
  try {
    const existing = await User.findOne({ role: "superadmin" });
    if (existing) return;
    const hashedPassword = await bcrypt.hash(config.superadmin_password!, 12);

    await User.create({
      name: "Super Admin",
      email: config.superadmin_email,
      password: hashedPassword,
      role: "superadmin",
    });

    logger.info("Superadmin created successfully!");
  } catch (error) {
    logger.error(error);
  }
};

const dbConnection = async () => {
  try {
    await mongoose.connect(config.database_url as string);
    logger.info("Database is connected");
    await createSuperAdmin();
    app.listen(config.port, async () => {
      logger.info(`Local: http://localhost:${config.port}`);
      logger.info(`Docs:  http://localhost:${config.port}/api/docs`);
    });
  } catch (error) {
    logger.error(error);
    logger.error("Database is not connected");
  }
};

dbConnection();