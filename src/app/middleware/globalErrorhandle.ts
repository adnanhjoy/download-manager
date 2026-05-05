import { Request, Response, NextFunction } from 'express';
import httpStatus from 'http-status';
import { sendResponse } from '../../utils/sendResponse';
import ApiError from '../../errors/ApiError';

const globalErrorHandler = (
    err: any,
    req: Request,
    res: Response,
    next: NextFunction
) => {

    if (err instanceof ApiError) {
        return sendResponse(res, {
            success: false,
            statusCode: err.statusCode,
            message: err.message,
        });
    }



    if (err.name === 'ValidationError') {
        const messages = Object.values(err.errors).map(
            (el: any) => el.message
        );
        return sendResponse(res, {
            success: false,
            statusCode: httpStatus.BAD_REQUEST,
            message: messages.join(', '),
        });
    }


    if (err.name === 'CastError') {
        return sendResponse(res, {
            success: false,
            statusCode: httpStatus.BAD_REQUEST,
            message: `Field ${err.path} expects a ${err.kind}, received ${typeof err.value}`

        });
    }



    return sendResponse(res, {
        success: false,
        statusCode: httpStatus.INTERNAL_SERVER_ERROR,
        message: err.message,
    });
};

export default globalErrorHandler;