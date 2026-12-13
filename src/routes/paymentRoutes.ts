import { Router } from "express";

import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  initializeInvoicePayment,
  verifyInvoicePayment,
  getInvoicePayments,
} from "../controllers/paymentController";

import { recordManualPayment } from "../controllers/manualPaymentController";

const router = Router();

const paymentRoles = ["super_admin", "school_admin", "bursar"] as const;

router.use(protect, requireSchoolAccess);

router.post(
  "/initialize",
  allowRoles(...paymentRoles),
  initializeInvoicePayment,
);

router.post("/manual", allowRoles(...paymentRoles), recordManualPayment);

router.get(
  "/verify/:reference",
  allowRoles(...paymentRoles),
  verifyInvoicePayment,
);

router.get(
  "/invoice/:invoiceId",
  allowRoles(...paymentRoles),
  getInvoicePayments,
);

export default router;
