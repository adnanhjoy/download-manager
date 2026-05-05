import express from "express";
import { blogController } from "./blog.controller";
import { authenticate, authorize } from "../../middleware/authenticate";

const routes = express.Router();

routes.post(
  "/",
  authenticate,
  authorize("admin", "superadmin"),
  blogController.addBlogController,
);

routes.get("/", blogController.getAllBlogController);

routes.get("/:id", blogController.getSingelBlogController);

routes.patch(
  "/:id",
  authenticate,
  authorize("admin", "superadmin"),
  blogController.updateBlogController,
);

routes.delete(
  "/:id",
  authenticate,
  authorize("admin", "superadmin"),
  blogController.deletelBlogController,
);

export const blogRoutes = routes;
