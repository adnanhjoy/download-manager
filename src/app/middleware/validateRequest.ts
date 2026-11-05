import { NextFunction, Request, Response } from "express";
import { ZodError, ZodObject } from "zod";

const validateRequest =
  (schema: ZodObject) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      await schema.parseAsync({ body: req.body, params: req.params, query: req.query });
      return next();
    } catch (error) {
      const errors =
        error instanceof ZodError
          ? error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message }))
          : [];
      return res.status(400).json({ success: false, statusCode: 400, message: "Validation Error", errors });
    }
  };

export default validateRequest;
