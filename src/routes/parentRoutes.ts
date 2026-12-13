
import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import { getMyChildren } from "../controllers/parentController";

import {
  getParentInvoices,
  getParentPayments,
  getParentAttendance,
  initializeParentPayment,
  verifyParentPayment,
} from "../controllers/parentPortalController";

const router = Router();

router.use(protect, requireSchoolAccess, allowRoles("parent"));

router.get("/children", getMyChildren);

router.get("/invoices", getParentInvoices);
router.get("/payments", getParentPayments);
router.get("/attendance", getParentAttendance);

router.post("/payments/initialize", initializeParentPayment);
router.get("/payments/verify/:reference", verifyParentPayment);

export default router;
