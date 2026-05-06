import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { routes } from './app/routes';
import httpStatus from 'http-status'
import globalErrorHandler from './app/middleware/globalErrorhandle';
import swaggerUI from "swagger-ui-express";
import swaggerSpec, { swaggerUIOptions } from './docs/swagger';



// middleware 
const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use(cors());
app.use(
  "/api/docs",
  swaggerUI.serve,
  swaggerUI.setup(swaggerSpec, swaggerUIOptions)
);
app.use('/api/v1', routes);


app.get('/', async (req: Request, res: Response) => {
    try {
        res.status(200).json({
            statusCode: httpStatus.OK,
            success: true,
            message: 'Server Running',
        })
    } catch (error: any) {
        console.error('error', error);
        res.status(500).json({
            statusCode: httpStatus.INTERNAL_SERVER_ERROR,
            success: false,
            message: error.message,
        })
    }
})


// global error handler
app.use((err: Error, req: Request, res: Response, next: express.NextFunction) => {
    globalErrorHandler(err, req, res, next);
});


// handle not found route 
app.use((req: Request, res: Response, next: NextFunction) => {
    res.status(httpStatus.NOT_FOUND).json({
        statusCode: httpStatus.NOT_FOUND,
        success: false,
        path: req.originalUrl,
        message: 'Route not found',
    });
});

export default app