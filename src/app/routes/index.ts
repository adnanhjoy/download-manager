import express from "express";
import { downloadRoutes } from "../modules/download/download.routes";
import { editorRoutes } from "../modules/editor/editor.routes";

export const routes = express.Router();

routes.use("/download", downloadRoutes);
routes.use("/editor", editorRoutes);
