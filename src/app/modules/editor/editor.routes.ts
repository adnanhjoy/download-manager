import express from "express";
import rateLimit from "express-rate-limit";
import { uuidParam } from "../../middleware/uuidParam";
import validateRequest from "../../middleware/validateRequest";
import { editorController } from "./editor.controller.js";
import { editorValidation } from "./editor.validation.js";

const router = express.Router();

const limiter = (max: number) =>
  rateLimit({
    windowMs: 60 * 60 * 1000,
    max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { success: false, statusCode: 429, message: "Too many edits, try again later." },
  });

router.param("id", uuidParam);

router.get("/limits", editorController.limits);
router.put("/sources", limiter(60), editorController.uploadSource);
router.post("/sources/from-job/:id", limiter(60), editorController.sourceFromJob);
router.delete("/sources/:id", editorController.removeSource);
router.post("/renders", limiter(30), validateRequest(editorValidation.renderSchema), editorController.createRender);
router.get("/renders/:id", editorController.getRender);
router.post("/renders/:id/cancel", editorController.cancelRender);
router.delete("/renders/:id", editorController.removeRender);
router.get("/renders/:id/file", editorController.downloadRender);

export const editorRoutes = router;
