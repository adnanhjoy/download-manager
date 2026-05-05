import express from "express";
import { downloadController } from "./download.controller.js";
import rateLimit from "express-rate-limit";

const router = express.Router();

const infoLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: {
    success: false,
    statusCode: 429,
    message: "Too many requests, please try again later.",
  },
});

const downloadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 ঘণ্টা
  max: 10, // download limit বেশি tight রাখা ভালো
  message: {
    success: false,
    statusCode: 429,
    message: "Download limit exceeded, try again later.",
  },
});

// GET /api/download/info?url=...
router.get("/info", infoLimiter, downloadController.getVideoInfo);

// GET /api/download/stream?url=...&formatId=...
router.get("/stream", downloadLimiter, downloadController.downloadVideo);

router.get("/health", downloadController.healthCheck);

export const downloadRoutes = router;