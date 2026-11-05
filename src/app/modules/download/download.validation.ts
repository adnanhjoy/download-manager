import { z } from "zod";

const jobItem = z.object({
  url: z.string().url("Invalid URL").max(4000),
  optionId: z
    .string()
    .regex(/^(v:\d{2,4}|best|a:(mp3|m4a)|file)$/, "Invalid quality option"),
  title: z.string().max(300).optional(),
  thumbnail: z
    .string()
    .max(2000)
    .regex(/^(https?:\/\/|$)/i, "Invalid thumbnail URL")
    .optional(),
  subtitles: z.boolean().optional(),
});

const createJobsSchema = z.object({
  body: z.object({
    items: z.array(jobItem).min(1).max(50, "Maximum 50 downloads at once"),
  }),
});

export const downloadValidation = {
  createJobsSchema,
};
