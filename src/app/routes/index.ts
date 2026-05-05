import express from "express";
import { blogRoutes } from "../modules/blog/blog.routes";
import { userRoutes } from "../modules/user/user.routes";
import { authRoutes } from "../modules/auth/auth.routes";
import { downloadRoutes } from "../modules/download/download.routes";

export const routes = express.Router();

const moduleRoutes = [
  {
    path: "/blog",
    route: blogRoutes,
  },
  {
    path: "/user",
    route: userRoutes,
  },
  {
    path: "/auth",
    route: authRoutes,
  },
  {
    path: "/download",
    route: downloadRoutes,
  },
];

moduleRoutes.forEach((route) => routes.use(route.path, route.route));