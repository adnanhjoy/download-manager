import { Request, Response } from "express";
import { catchAsync } from "../../../utils/catchAsync";
import { sendResponse } from "../../../utils/sendResponse";
import httpStatus from "http-status";
import { blogService } from "./blog.service";

// Add Blog Controller
const addBlogController = catchAsync(async (req: Request, res: Response) => {
  const payload = req.body;
  await blogService.addBlogService(payload);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Blog Added Successfully",
  });
});

// Get All Blog Controller
const getAllBlogController = catchAsync(async (req: Request, res: Response) => {
  const data = await blogService.getAllBlogService();

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Fetch All Blogs Successfully",
    data,
  });
});

// Get Single Blog Controller
const getSingelBlogController = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const data = await blogService.getSingleBlogService(id);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Fetch Single Blog Successfully",
    data,
  });
});

// Update Blog Controller
const updateBlogController = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  const payload = req.body;
  await blogService.updateBlogService(id, payload);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Update Blog Successfully",
  });
});

// Delete Blog Controller
const deletelBlogController = catchAsync(async (req: any, res: Response) => {
  const { id } = req.params;
  await blogService.deleteBlogService(id);

  sendResponse(res, {
    success: true,
    statusCode: httpStatus.OK,
    message: "Delete Blog Successfully",
  });
});

export const blogController = {
  addBlogController,
  getAllBlogController,
  getSingelBlogController,
  updateBlogController,
  deletelBlogController,
};
