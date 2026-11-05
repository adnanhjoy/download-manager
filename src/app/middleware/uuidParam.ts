import { NextFunction, Request, Response } from "express";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value: string) => UUID.test(value);

export const uuidParam = (_req: Request, res: Response, next: NextFunction, value: string) => {
  if (isUuid(value)) return next();
  res.status(404).json({ success: false, statusCode: 404, message: "Not found." });
};
