import express from "express";
import { userController } from "./user.controller";
import { userValidation } from "./user.validation";
import validateRequest from "../../middleware/validateRequest";
import { authenticate, authorize } from "../../middleware/authenticate";

const router = express.Router();

// Public routes
router.post(
  "/create",
  validateRequest(userValidation.createUserSchema),
  userController.createUserAccount,
);

router.post(
  "/refresh-token",
  validateRequest(userValidation.refreshTokenSchema),
  userController.refreshAccessToken,
);

// Protected routes - All routes below require authentication
router.use(authenticate);

router.get("/", authorize("admin", "superadmin"), userController.getAllUsers);

router.get("/:id", userController.getSingleUser);

router.patch(
  "/:id",
  validateRequest(userValidation.updateUserSchema),
  userController.updateUser,
);

router.delete(
  "/:id",
  authorize("admin", "superadmin"),
  userController.deleteUser,
);

router.delete(
  "/:id/permanent",
  authorize("superadmin"),
  userController.permanentDeleteUser,
);

export const userRoutes = router;
