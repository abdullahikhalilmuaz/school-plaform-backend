
import { Router } from "express";

import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  getAttendanceClasses,
  getClassAttendance,
  saveClassAttendance,
  getStudentAttendanceHistory,
  getAttendanceSummary,
} from "../controllers/attendanceController";

const router = Router();

const attendanceRoles = [
  "super_admin",
  "school_admin",
  "teacher",
] as const;

router.use(protect, requireSchoolAccess, allowRoles(...attendanceRoles));

router.get("/classes", getAttendanceClasses);
router.get("/summary", getAttendanceSummary);
router.get("/students/:studentId/history", getStudentAttendanceHistory);
router.get("/class/:classId", getClassAttendance);
router.post("/class/:classId/mark", saveClassAttendance);

export default router;
