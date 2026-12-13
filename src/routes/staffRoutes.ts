import { Router } from "express";

import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  createStaff,
  getStaff,
  getTeachers,
  updateStaffStatus,
} from "../controllers/staffController";

const router = Router();

const adminRoles = ["super_admin", "school_admin"] as const;
const managementRoles = [
  "super_admin",
  "school_admin",
  "bursar",
  "teacher",
] as const;

router.use(protect, requireSchoolAccess);

router.get("/teachers", allowRoles(...managementRoles), getTeachers);
router.get("/", allowRoles(...managementRoles), getStaff);

router.post("/", allowRoles(...adminRoles), createStaff);

router.patch(
  "/:staffId/status",
  allowRoles(...adminRoles),
  updateStaffStatus
);

export default router;