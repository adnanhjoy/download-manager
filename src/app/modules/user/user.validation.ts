import { z } from "zod";

// Password validation regex
const passwordRegex =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;

// Create user validation schema
const createUserSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(2, "Name must be at least 2 characters")
      .max(50, "Name cannot exceed 50 characters")
      .trim(),

    email: z.string().email("Invalid email format").toLowerCase().trim(),

    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(
        passwordRegex,
        "Password must contain at least one uppercase letter, one lowercase letter, one number and one special character",
      ),

    role: z
      .enum(["user", "admin", "superadmin"])
      .refine((value) => ["user", "admin", "superadmin"].includes(value), {
        message: "Role must be user, admin, or superadmin",
      })
      .optional()
      .default("user"),
  }),
});

// Update user validation schema
const updateUserSchema = z.object({
  body: z
    .object({
      name: z
        .string()
        .min(2, "Name must be at least 2 characters")
        .max(50, "Name cannot exceed 50 characters")
        .trim()
        .optional(),

      email: z
        .string()
        .email("Invalid email format")
        .toLowerCase()
        .trim()
        .optional(),

      password: z
        .string()
        .min(8, "Password must be at least 8 characters")
        .regex(
          passwordRegex,
          "Password must contain at least one uppercase letter, one lowercase letter, one number and one special character",
        )
        .optional(),

      role: z
        .enum(["user", "admin", "superadmin"])
        .refine((value) => ["user", "admin", "superadmin"].includes(value), {
          message: "Role must be user, admin, or superadmin",
        })
        .optional(),

      isActive: z.boolean().optional(),
    })
    .strict(),
});

// Refresh token validation schema
const refreshTokenSchema = z.object({
  body: z.object({
    refreshToken: z.string().nonempty({ message: "Refresh token is required" }),
  }),
});

export const userValidation = {
  createUserSchema,
  updateUserSchema,
  refreshTokenSchema,
};
