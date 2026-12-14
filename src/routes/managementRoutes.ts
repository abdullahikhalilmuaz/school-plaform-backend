import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  createClass,
  getClasses,
  updateClass,
  deleteClass,
  assignClassTeacher,
  createGuardian,
  getGuardians,
  createStudent,
  getStudents,
  assignStudentClass,
} from "../controllers/schoolDataController";

import {
  createFeeStructure,
  getFeeStructures,
  updateFeeStructure,
} from "../controllers/feeStructureController";

import {
  previewClassReconciliation,
  applyClassReconciliation,
} from "../controllers/classReconciliationController";

import { resetDauraClasses } from "../controllers/classSetupController";

import {
  createParentAccount,
  getParents,
  updateParentChildren,
} from "../controllers/parentController";

const router = Router();

const managementRoles = [
  "super_admin",
  "school_admin",
  "bursar",
  "teacher",
] as const;

const adminRoles = ["super_admin", "school_admin"] as const;

router.use(protect, requireSchoolAccess);

// Official Daura class setup
router.post(
  "/classes/reset-daura",
  allowRoles("super_admin"),
  resetDauraClasses,
);

// Classes
router.get("/classes", allowRoles(...managementRoles), getClasses);
router.post("/classes", allowRoles(...adminRoles), createClass);

router.get(
  "/classes/reconciliation/preview",
  allowRoles(...adminRoles),
  previewClassReconciliation,
);

router.post(
  "/classes/reconciliation/apply",
  allowRoles(...adminRoles),
  applyClassReconciliation,
);

router.patch(
  "/classes/:classId/teacher",
  allowRoles(...adminRoles),
  assignClassTeacher,
);

router.patch("/classes/:classId", allowRoles(...adminRoles), updateClass);

router.delete("/classes/:classId", allowRoles(...adminRoles), deleteClass);

// Guardians
router.post("/guardians", allowRoles(...managementRoles), createGuardian);
router.get("/guardians", allowRoles(...managementRoles), getGuardians);

// Parent accounts
router.get("/parents", allowRoles(...adminRoles), getParents);

router.post(
  "/parents/:guardianId/account",
  allowRoles(...adminRoles),
  createParentAccount,
);

router.patch(
  "/parents/:guardianId/children",
  allowRoles(...adminRoles),
  updateParentChildren,
);

// Students
router.post("/students", allowRoles(...adminRoles), createStudent);
router.get("/students", allowRoles(...managementRoles), getStudents);

router.patch(
  "/students/:studentId/class",
  allowRoles(...adminRoles),
  assignStudentClass,
);

// Fee structures: creation, retrieval and editing are school-scoped.
router.post("/fee-structures", allowRoles(...adminRoles), createFeeStructure);
router.get("/fee-structures", allowRoles(...managementRoles), getFeeStructures);
router.put(
  "/fee-structures/:feeStructureId",
  allowRoles(...adminRoles),
  updateFeeStructure,
);

export default router;
