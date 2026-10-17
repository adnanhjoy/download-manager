import express from "express";
import { downloadController } from "./download.controller.js";
import rateLimit from "express-rate-limit";
import validateRequest from "../../middleware/validateRequest";
import { downloadValidation } from "./download.validation.js";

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

const jobLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  message: {
    success: false,
    statusCode: 429,
    message: "Too many downloads started, try again later.",
  },
});

// Download queue (IDM-style jobs)
router.post(
  "/jobs",
  jobLimiter,
  validateRequest(downloadValidation.createJobsSchema),
  downloadController.createJobs,
);
router.get("/jobs", downloadController.listJobs);
router.get("/jobs/events", downloadController.jobEvents);
router.post("/jobs/:id/pause", downloadController.pauseJob);
router.post("/jobs/:id/resume", downloadController.resumeJob);
router.post("/jobs/:id/cancel", downloadController.cancelJob);
router.delete("/jobs/:id", downloadController.removeJob);
router.get("/jobs/:id/file", downloadController.downloadJobFile);

export const downloadRoutes = router;