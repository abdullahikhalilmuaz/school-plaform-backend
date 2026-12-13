import { Router } from "express";

import { protect, allowRoles } from "../middleware/auth";
import { requireSchoolAccess } from "../middleware/schoolAccess";

import {
  generateInvoices,
  getInvoices,
  getInvoiceById,
  getStudentFeeSummary,
} from "../controllers/financeController";

import {
  getFinanceOverview,
  getPaymentTransactions,
  getOutstandingFees,
  getCollectionReports,
} from "../controllers/financeReportsController";

import {
  getFinancePolicy,
  saveFinancePolicy,
  createFamilyConcession,
  getFamilyConcessions,
  reviewFamilyConcession,
} from "../controllers/financePolicyController";

const router = Router();

router.use(protect, requireSchoolAccess);

const financeRoles = ["super_admin", "school_admin", "bursar"] as const;
const managementRoles = ["super_admin", "school_admin", "bursar"] as const;

const invoiceReadRoles = [
  "super_admin",
  "school_admin",
  "bursar",
  "teacher",
] as const;

// Existing invoice functionality
router.post(
  "/invoices/generate",
  allowRoles(...financeRoles),
  generateInvoices,
);

router.get("/invoices", allowRoles(...invoiceReadRoles), getInvoices);

router.get(
  "/invoices/:invoiceId",
  allowRoles(...invoiceReadRoles),
  getInvoiceById,
);

router.get(
  "/students/:studentId/fees",
  allowRoles(...invoiceReadRoles),
  getStudentFeeSummary,
);

// Finance dashboard and reporting
router.get(
  "/reports/overview",
  allowRoles(...financeRoles),
  getFinanceOverview,
);

router.get(
  "/reports/transactions",
  allowRoles(...financeRoles),
  getPaymentTransactions,
);

router.get("/reports/arrears", allowRoles(...financeRoles), getOutstandingFees);

router.get(
  "/reports/collections",
  allowRoles(...financeRoles),
  getCollectionReports,
);

router.get(
  "/reports/payments",
  allowRoles(...managementRoles),
  getPaymentTransactions,
);
router.get(
  "/reports/outstanding",
  allowRoles(...managementRoles),
  getOutstandingFees,
);


// Finance policies and family concessions
router.get(
  "/policies",
  allowRoles(...financeRoles),
  getFinancePolicy,
);

router.put(
  "/policies",
  allowRoles("super_admin", "school_admin"),
  saveFinancePolicy,
);

router.get(
  "/family-concessions",
  allowRoles(...financeRoles),
  getFamilyConcessions,
);

router.post(
  "/family-concessions",
  allowRoles("super_admin", "school_admin", "bursar"),
  createFamilyConcession,
);

router.patch(
  "/family-concessions/:concessionId/review",
  allowRoles("super_admin", "school_admin"),
  reviewFamilyConcession,
);

export default router;
