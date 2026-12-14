import { Request, Response } from "express";
import crypto from "crypto";
import mongoose from "mongoose";

import Payment, { ManualPaymentMethod } from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";
import { prepareInvoiceForPayment } from "../services/holidayDiscountPaymentService";

const validMethods: ManualPaymentMethod[] = [
  "cash",
  "bank_transfer",
  "pos",
  "cheque",
  "other",
];

// Date-only input is read in Nigerian time.
const parsePaidAt = (value: unknown): Date => {
  const now = new Date();
  if (!value) return now;

  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return new Date(text);

  const today = now.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
  return text === today ? now : new Date(`${text}T23:59:59+01:00`);
};

export const recordManualPayment = async (req: Request, res: Response) => {
  const schoolId = res.locals.schoolId;
  const user = res.locals.user;

  const invoiceId = String(req.body.invoiceId || "").trim();
  const amount = Number(req.body.amount);
  const method = String(req.body.paymentMethod || "") as ManualPaymentMethod;
  const externalReference = String(req.body.receiptNumber || "")
    .trim()
    .toUpperCase();
  const notes = String(req.body.notes || "").trim();
  const paidAt = parsePaidAt(req.body.paidAt);
  const fail = (status: number, message: string) =>
    res.status(status).json({ success: false, message });

  if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
    return fail(400, "A valid invoice is required.");
  }
  if (!Number.isSafeInteger(amount) || amount < 1) {
    return fail(400, "Payment amount must be a positive integer in kobo.");
  }
  if (!validMethods.includes(method)) {
    return fail(400, "Select a valid manual payment method.");
  }
  if (Number.isNaN(paidAt.getTime()) || paidAt > new Date()) {
    return fail(400, "Enter a valid payment date that is not in the future.");
  }
  if (externalReference.length > 100 || notes.length > 500) {
    return fail(400, "Reference or notes are too long.");
  }

  const session = await mongoose.startSession();

  try {
    let createdPayment: any = null;
    let updatedInvoice: any = null;

    await session.withTransaction(async () => {
      const owned = await StudentInvoice.findOne({
        _id: invoiceId,
        schoolId,
      }).session(session);

      if (!owned) throw new Error("Invoice not found in this school.");
      if (owned.status === "cancelled" || owned.balance <= 0) {
        throw new Error("This invoice cannot receive further payments.");
      }

      const invoice = await prepareInvoiceForPayment(
        owned._id as mongoose.Types.ObjectId,
        amount,
        paidAt,
        session,
      );

      const reserved = invoice.reservedAmount || 0;
      const available = invoice.balance - reserved;

      if (amount > available) {
        throw new Error(
          `Only NGN ${(Math.max(0, available) / 100).toFixed(2)} is available. Some may be reserved by an online checkout.`,
        );
      }
      if (!invoice.allowInstallments && amount !== invoice.balance) {
        throw new Error("This invoice requires full payment.");
      }

      const before = invoice.amountPaid;
      invoice.amountPaid += amount;
      invoice.balance -= amount;
      invoice.status = invoice.balance === 0 ? "paid" : "partially_paid";
      await invoice.save({ session });

      const paymentId = new mongoose.Types.ObjectId();
      const [payment] = await Payment.create(
        [
          {
            _id: paymentId,
            schoolId,
            invoiceId: invoice._id,
            studentId: invoice.studentId,
            reference: `MAN-${crypto.randomUUID().replace(/-/g, "").toUpperCase()}`,
            receiptNumber: `RCP-${paymentId.toString().toUpperCase()}`,
            externalReference: externalReference || undefined,
            gateway: "manual",
            paymentMethod: method,
            channel: method,
            amount,
            currency: "NGN",
            status: "successful",
            amountPaidBefore: before,
            amountPaidAfter: invoice.amountPaid,
            balanceAfter: invoice.balance,
            notes: notes || undefined,
            initiatedBy: user._id,
            paidAt,
          },
        ],
        { session },
      );

      createdPayment = payment;
      updatedInvoice = invoice;
    });

    return res.status(201).json({
      success: true,
      message: "Manual payment recorded successfully.",
      payment: createdPayment,
      invoice: updatedInvoice,
    });
  } catch (error: any) {
    console.error("Record manual payment error:", error);
    if (error?.code === 11000) {
      return fail(409, "This payment reference has already been recorded.");
    }
    return fail(
      400,
      error instanceof Error ? error.message : "Unable to record payment.",
    );
  } finally {
    await session.endSession();
  }
};
