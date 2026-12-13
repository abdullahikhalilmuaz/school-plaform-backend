
import { Router } from "express";

import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  createAcademicSession,
  getAcademicSessions,
  setCurrentAcademicSession,
  createAcademicTerm,
  getAcademicTerms,
  setCurrentAcademicTerm,
  createSubject,
  getSubjects,
  assignSubjectToClass,
  getClassSubjectAssignments,
} from "../controllers/academicController";

const router = Router();

const adminRoles = ["super_admin", "school_admin"] as const;

const managementRoles = [
  "super_admin",
  "school_admin",
  "bursar",
  "teacher",
] as const;

router.use(protect, requireSchoolAccess);

// Academic sessions
router.post("/sessions", allowRoles(...adminRoles), createAcademicSession);
router.get("/sessions", allowRoles(...managementRoles), getAcademicSessions);
router.patch(
  "/sessions/:sessionId/current",
  allowRoles(...adminRoles),
  setCurrentAcademicSession
);

// Academic terms
router.post("/terms", allowRoles(...adminRoles), createAcademicTerm);
router.get("/terms", allowRoles(...managementRoles), getAcademicTerms);
router.patch(
  "/terms/:termId/current",
  allowRoles(...adminRoles),
  setCurrentAcademicTerm
);

// Subjects
router.post("/subjects", allowRoles(...adminRoles), createSubject);
router.get("/subjects", allowRoles(...managementRoles), getSubjects);

// Class-subject assignments
router.post(
  "/class-subjects",
  allowRoles(...adminRoles),
  assignSubjectToClass
);

router.get(
  "/class-subjects",
  allowRoles(...managementRoles),
  getClassSubjectAssignments
);

export default router;
