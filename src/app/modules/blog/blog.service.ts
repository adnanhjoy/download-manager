import { Types } from "mongoose";
import ApiError from "../../../errors/ApiError";
import { IBlog } from "./blog.interface";
import { Blog } from "./blog.model";

// Add Blog Service
const addBlogService = async (payload: IBlog) => {
  const data = await Blog.create(payload);
  return data;
};

// Get All Blog Service
const getAllBlogService = async () => {
  const data = await Blog.find();
  return data;
};

// Get Single Blog Service
const getSingleBlogService = async (id: string) => {
  const data = await Blog.findOne({ _id: id });

  return data;
};

// Update Blog Service
const updateBlogService = async (id: string, payload: Partial<IBlog>) => {
  if (!Types.ObjectId.isValid(id)) throw new ApiError(400, "Invalid Blog Id");

  const isExist = await Blog.findOne({ _id: id });
  if (!isExist) throw new ApiError(404, "Blog not found");

  const data = await Blog.findOneAndUpdate(
    { _id: id },
    { $set: payload },
    { new: true }
  );
  return data;
};

// delete Blog service
const deleteBlogService = async (id: string) => {
  if (!Types.ObjectId.isValid(id)) throw new ApiError(400, "Invalid Blog Id");
  const isExist = await Blog.findOne({ _id: id });
  if (!isExist) throw new ApiError(400, "Blog not found");

  const data = await Blog.findOneAndDelete({ _id: id });
  return data;
};

export const blogService = {
  addBlogService,
  getAllBlogService,
  getSingleBlogService,
  updateBlogService,
  deleteBlogService,
};
