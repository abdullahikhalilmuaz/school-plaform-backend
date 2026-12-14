import { Request, Response } from "express";
import mongoose from "mongoose";

import Guardian from "../models/Guardian";
import Student from "../models/Student";
import StudentInvoice from "../models/StudentInvoice";
import Payment from "../models/Payment";
import Attendance from "../models/Attendance";

import {
  initializePaystackPayment,
  verifyPaystackPayment,
} from "../services/paystackService";

import { processSuccessfulPaystackPayment } from "../services/paystackPaymentProcessor";

import {
  createPaystackReservation,
  releasePaymentReservation,
} from "../services/paymentReservationService";

const schoolId = (res: Response) => res.locals.schoolId;
const currentUser = (res: Response) => res.locals.user;

const getParentGuardian = async (res: Response) => {
  return Guardian.findOne({
    schoolId: schoolId(res),
    userId: currentUser(res)._id,
  });
};

const getLinkedStudentIds = async (res: Response) => {
  const guardian = await getParentGuardian(res);
  if (!guardian) return [];

  const students = await Student.find({
    schoolId: schoolId(res),
    guardianIds: guardian._id,
  }).select("_id");

  return students.map((student) => student._id);
};

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const isDefinitiveFailure = (
  status: string,
): status is "failed" | "abandoned" =>
  status === "failed" || status === "abandoned";

const isVerifiablePaystackStatus = (status: string) =>
  status === "pending" || status === "failed" || status === "abandoned";

const safePayment = (payment: any) => ({
  _id: payment._id,
  invoiceId: payment.invoiceId,
  studentId: payment.studentId,
  reference: payment.reference,
  gateway: payment.gateway,
  paymentMethod: payment.paymentMethod,
  amount: payment.amount,
  currency: payment.currency,
  status: payment.status,
  channel: payment.channel,
  gatewayTransactionId: payment.gatewayTransactionId,
  receiptNumber: payment.receiptNumber,
  paidAt: payment.paidAt,
  createdAt: payment.createdAt,
  // A successful gateway charge can occasionally need manual invoice allocation.
  // Expose this flag so the parent is not misled by a simple "successful" label.
  needsReview: payment.needsReview === true,
  amountPaidBefore: payment.amountPaidBefore,
  amountPaidAfter: payment.amountPaidAfter,
  balanceAfter: payment.balanceAfter,
});

// Get invoices belonging to the parent's linked children.
export const getParentInvoices = async (_req: Request, res: Response) => {
  try {
    const studentIds = await getLinkedStudentIds(res);

    if (!studentIds.length) {
      return res.json({
        success: true,
        data: {
          invoices: [],
          summary: { billed: 0, paid: 0, balance: 0 },
        },
      });
    }

    const invoices = await StudentInvoice.find({
      schoolId: schoolId(res),
      studentId: { $in: studentIds },
    })
      .populate("studentId", "firstName middleName lastName admissionNumber")
      .populate("classId", "name level arm")
      .sort({ createdAt: -1 })
      .lean();

    const summary = invoices.reduce(
      (total: any, invoice: any) => {
        if (invoice.status !== "cancelled") {
          total.billed += invoice.totalAmount || 0;
          total.paid += invoice.amountPaid || 0;
          total.balance += invoice.balance || 0;
        }
        return total;
      },
      { billed: 0, paid: 0, balance: 0 },
    );

    return res.json({ success: true, data: { invoices, summary } });
  } catch (error) {
    console.error("Parent invoices:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load school fees.",
    });
  }
};

// Get payment history for the parent's linked children.
export const getParentPayments = async (_req: Request, res: Response) => {
  try {
    const studentIds = await getLinkedStudentIds(res);

    if (!studentIds.length) {
      return res.json({ success: true, data: [] });
    }

    const payments = await Payment.find({
      schoolId: schoolId(res),
      studentId: { $in: studentIds },
    })
      .select("-gatewayResponse -failureReason")
      .populate({
        path: "invoiceId",
        select:
          "invoiceNumber academicSession term totalAmount amountPaid balance",
      })
      .populate({
        path: "studentId",
        select: "firstName middleName lastName admissionNumber",
      })
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      data: payments.map((payment: any) => ({
        ...safePayment(payment),
        invoice: payment.invoiceId,
        student: payment.studentId,
      })),
    });
  } catch (error) {
    console.error("Parent payments:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load payment history.",
    });
  }
};

// Get attendance for the parent's linked children.
export const getParentAttendance = async (req: Request, res: Response) => {
  try {
    const studentIds = await getLinkedStudentIds(res);

    if (!studentIds.length) {
      return res.json({
        success: true,
        data: {
          records: [],
          summary: {
            total: 0,
            present: 0,
            absent: 0,
            late: 0,
            excused: 0,
            attendanceRate: 0,
          },
        },
      });
    }

    const filter: any = {
      schoolId: schoolId(res),
      studentId: { $in: studentIds },
    };

    const { studentId, from, to } = req.query;

    if (studentId) {
      if (
        typeof studentId !== "string" ||
        !studentIds.some((id) => id.toString() === studentId)
      ) {
        return res.status(403).json({
          success: false,
          message: "You cannot access attendance for this student.",
        });
      }
      filter.studentId = new mongoose.Types.ObjectId(studentId);
    }

    if (from || to) {
      filter.date = {};
      if (typeof from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
        filter.date.$gte = new Date(`${from}T00:00:00.000Z`);
      }
      if (typeof to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        const end = new Date(`${to}T00:00:00.000Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        filter.date.$lt = end;
      }
    }

    const records = await Attendance.find(filter)
      .populate("studentId", "firstName middleName lastName admissionNumber")
      .populate("classId", "name level arm")
      .sort({ date: -1 })
      .limit(500)
      .lean();

    const summary = {
      total: records.length,
      present: records.filter((record: any) => record.status === "present")
        .length,
      absent: records.filter((record: any) => record.status === "absent")
        .length,
      late: records.filter((record: any) => record.status === "late").length,
      excused: records.filter((record: any) => record.status === "excused")
        .length,
    };

    return res.json({
      success: true,
      data: {
        records,
        summary: {
          ...summary,
          attendanceRate: summary.total
            ? Number(
                (
                  ((summary.present + summary.late) / summary.total) *
                  100
                ).toFixed(1),
              )
            : 0,
        },
      },
    });
  } catch (error) {
    console.error("Parent attendance:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load attendance records.",
    });
  }
};

// Initialize a payment from the parent portal.
export const initializeParentPayment = async (req: Request, res: Response) => {
  try {
    const invoiceId = String(req.body.invoiceId || "");
    const amount = Number(req.body.amount);
    const school = schoolId(res);
    const user = currentUser(res);

    if (!validId(invoiceId)) {
      return res.status(400).json({ message: "Invalid invoice ID." });
    }
    if (!Number.isSafeInteger(amount) || amount < 1) {
      return res.status(400).json({
        message: "Enter a valid payment amount in kobo.",
      });
    }

    const guardian = await getParentGuardian(res);
    if (!guardian) {
      return res.status(403).json({ message: "Parent profile not found." });
    }

    const linkedStudents = await Student.find({
      schoolId: school,
      guardianIds: guardian._id,
    }).select("_id");
    const linkedIds = linkedStudents.map((student) => student._id);

    if (!linkedIds.length) {
      return res.status(403).json({
        message: "No students are linked to your parent account.",
      });
    }

    const invoice = await StudentInvoice.findOne({
      _id: invoiceId,
      schoolId: school,
      studentId: { $in: linkedIds },
    });

    if (!invoice) {
      return res.status(404).json({
        message: "Invoice not found for your linked children.",
      });
    }

    const email = String(guardian.email || user.email || "")
      .trim()
      .toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        message: "Your parent account does not have a valid email address.",
      });
    }

    const { payment, invoice: reservedInvoice } =
      await createPaystackReservation({
        schoolId: school,
        invoiceId: new mongoose.Types.ObjectId(invoiceId),
        amount,
        initiatedBy: user._id,
      });

    try {
      const checkout = await initializePaystackPayment({
        email,
        amount,
        reference: payment.reference,
        callbackUrl: `${process.env.CLIENT_URL}/dashboard/parent/payment-callback`,
        metadata: {
          paymentId: String(payment._id),
          invoiceId: String(reservedInvoice._id),
          schoolId: String(school),
          parentPayment: true,
        },
      });

      return res.status(201).json({
        success: true,
        message: "Payment initialized successfully.",
        payment: {
          id: payment._id,
          reference: payment.reference,
          amount: payment.amount,
          status: payment.status,
        },
        checkout: {
          authorizationUrl: checkout.authorization_url,
          reference: checkout.reference,
        },
      });
    } catch (initializationError) {
      console.error("Paystack initialization error:", initializationError);

      try {
        const transaction = await verifyPaystackPayment(payment.reference);
        const validTransaction =
          transaction.reference === payment.reference &&
          Number(transaction.amount) === Number(payment.amount) &&
          String(transaction.currency).toUpperCase() ===
            String(payment.currency).toUpperCase();

        if (!validTransaction) {
          console.error(
            "Paystack initialization verification returned mismatched transaction details.",
            payment.reference,
          );
          return res.status(202).json({
            success: false,
            status: "pending",
            message:
              "Payment status could not be confirmed. The reservation has been retained for reconciliation.",
          });
        }

        if (transaction.status === "success") {
          const result = await processSuccessfulPaystackPayment(
            payment._id,
            transaction,
          );
          return res.status(200).json({
            success: true,
            message: result.payment?.needsReview
              ? "Paystack received the payment, but invoice allocation requires review."
              : "Paystack confirmed the payment successfully.",
            data: result,
          });
        }

        if (isDefinitiveFailure(transaction.status)) {
          await releasePaymentReservation(
            payment._id,
            transaction.status,
            "Paystack confirmed that the transaction failed or was abandoned.",
          );
          return res.status(502).json({
            success: false,
            status: transaction.status,
            message:
              "Payment initialization failed. Paystack confirmed the transaction was not successful, and the reservation was released.",
          });
        }

        return res.status(202).json({
          success: false,
          status: "pending",
          message:
            "Payment status is still being confirmed. The reservation has been retained for reconciliation.",
        });
      } catch (verificationError) {
        console.error(
          "Could not verify Paystack initialization:",
          verificationError,
        );
        return res.status(202).json({
          success: false,
          status: "pending",
          message:
            "Payment status could not be confirmed. The reservation has been retained for automatic reconciliation.",
        });
      }
    }
  } catch (error) {
    console.error("Parent payment initialization:", error);
    return res.status(400).json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to initialize payment.",
    });
  }
};

// Verify a parent's Paystack payment.
// A locally failed/abandoned payment is re-verified because Paystack may later
// confirm a successful charge. The processor then allocates or flags it for review.
export const verifyParentPayment = async (req: Request, res: Response) => {
  try {
    const reference = String(req.params.reference || "").trim();
    if (!reference) {
      return res
        .status(400)
        .json({ message: "Payment reference is required." });
    }

    const guardian = await getParentGuardian(res);
    if (!guardian) {
      return res.status(403).json({ message: "Parent profile not found." });
    }

    const linkedStudents = await Student.find({
      schoolId: schoolId(res),
      guardianIds: guardian._id,
    }).select("_id");
    const linkedIds = linkedStudents.map((student) => student._id);

    const payment = await Payment.findOne({
      schoolId: schoolId(res),
      reference,
      studentId: { $in: linkedIds },
    });

    if (!payment || payment.gateway !== "paystack") {
      return res.status(404).json({ message: "Payment record not found." });
    }

    if (payment.status === "successful") {
      return res.json({
        success: true,
        message: payment.needsReview
          ? "Paystack received the payment, but invoice allocation requires accounts review."
          : "Payment has already been confirmed.",
        payment: safePayment(payment),
        needsReview: payment.needsReview === true,
      });
    }

    if (!isVerifiablePaystackStatus(payment.status)) {
      return res.status(400).json({
        success: false,
        message: `This payment is ${payment.status} and cannot be verified again.`,
      });
    }

    const transaction = await verifyPaystackPayment(reference);

    if (transaction.reference !== reference) {
      return res.status(400).json({
        success: false,
        message: "Paystack reference mismatch. The invoice was not updated.",
      });
    }

    if (
      Number(transaction.amount) !== payment.amount ||
      String(transaction.currency).toUpperCase() !==
        String(payment.currency).toUpperCase()
    ) {
      console.error("Parent payment amount/currency mismatch:", reference);
      return res.status(400).json({
        success: false,
        message:
          "Payment details do not match. The reservation was retained for investigation.",
      });
    }

    if (transaction.status !== "success") {
      if (isDefinitiveFailure(transaction.status)) {
        await releasePaymentReservation(
          payment._id,
          transaction.status,
          "Paystack confirmed that the transaction did not succeed.",
        );
        return res.status(400).json({
          success: false,
          status: transaction.status,
          message: `Paystack confirmed this payment as ${transaction.status}. The reservation has been released where applicable.`,
        });
      }

      return res.status(202).json({
        success: false,
        status: "pending",
        message:
          "Paystack has not yet confirmed this payment. Check again later; do not initiate another payment yet.",
      });
    }

    const processed = await processSuccessfulPaystackPayment(
      payment._id,
      transaction,
    );

    return res.json({
      success: true,
      message: processed.payment?.needsReview
        ? "Paystack received the payment, but it could not be applied to the invoice automatically. Accounts review is required."
        : processed.alreadyProcessed
          ? "Payment has already been confirmed."
          : "Payment verified and invoice updated successfully.",
      payment: safePayment(processed.payment),
      invoice: processed.invoice,
      needsReview: processed.payment?.needsReview === true,
    });
  } catch (error) {
    console.error("Parent payment verification:", error);
    return res.status(500).json({
      success: false,
      message:
        error instanceof Error ? error.message : "Unable to verify payment.",
    });
  }
};
