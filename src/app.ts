import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import httpStatus from "http-status";
import { config } from "./config";
import globalErrorHandler from "./app/middleware/globalErrorhandle";
import { routes } from "./app/routes";

const app = express();

app.set("trust proxy", config.trustProxy);
app.disable("x-powered-by");
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
// Native apps send no Origin header, so they are unaffected by this allowlist.
app.use(
  cors({
    origin: config.corsOrigins.length ? config.corsOrigins : false,
    exposedHeaders: ["Content-Disposition"],
  }),
);
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { success: false, statusCode: 429, message: "Too many requests, slow down." },
  }),
);
app.use(express.json({ limit: "256kb" }));

app.get("/", (_req: Request, res: Response) => {
  res.status(httpStatus.OK).json({ success: true, statusCode: httpStatus.OK, message: "Server running" });
});

app.use("/api/v1", routes);

app.use((req: Request, res: Response) => {
  res.status(httpStatus.NOT_FOUND).json({ success: false, statusCode: httpStatus.NOT_FOUND, message: "Route not found" });
});

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  globalErrorHandler(err, req, res, next);
});

export default app;
