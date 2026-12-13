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

export const recordManualPayment = async (req: Request, res: Response) => {
  const schoolId = res.locals.schoolId;
  const user = res.locals.user;

  const invoiceId = String(req.body.invoiceId || "").trim();
  const amount = Number(req.body.amount);
  const method = String(
    req.body.paymentMethod || "",
  ).trim() as ManualPaymentMethod;

  const receiptNumber = String(req.body.receiptNumber || "").trim();
  const notes = String(req.body.notes || "").trim();

  const paidAt = req.body.paidAt ? new Date(req.body.paidAt) : new Date();

  if (!mongoose.Types.ObjectId.isValid(invoiceId)) {
    return res.status(400).json({
      success: false,
      message: "A valid invoice is required.",
    });
  }

  if (!Number.isSafeInteger(amount) || amount < 1) {
    return res.status(400).json({
      success: false,
      message: "Payment amount must be a positive integer in kobo.",
    });
  }

  if (!validMethods.includes(method)) {
    return res.status(400).json({
      success: false,
      message: "Select a valid manual payment method.",
    });
  }

  if (Number.isNaN(paidAt.getTime()) || paidAt > new Date()) {
    return res.status(400).json({
      success: false,
      message: "Enter a valid payment date that is not in the future.",
    });
  }

  if (receiptNumber.length > 100 || notes.length > 500) {
    return res.status(400).json({
      success: false,
      message: "Receipt number or notes exceed the allowed length.",
    });
  }

  const session = await mongoose.startSession();

  try {
    let createdPayment: any = null;
    let updatedInvoice: any = null;

    await session.withTransaction(async () => {
      const invoice = await StudentInvoice.findOne({
        _id: invoiceId,
        schoolId,
      }).session(session);

      if (!invoice) {
        throw new Error("Invoice not found in this school.");
      }

      if (invoice.status === "cancelled" || invoice.balance <= 0) {
        throw new Error("This invoice cannot receive further payments.");
      }

      const manualPaidAt = new Date();

      const invoiceForPayment = await prepareInvoiceForPayment(
        invoice._id,
        amount,
        manualPaidAt,
        session,
      );

      const reservedAmount = invoiceForPayment.reservedAmount || 0;
      const availableBalance = invoiceForPayment.balance - reservedAmount;

      if (availableBalance <= 0) {
        throw new Error(
          "The remaining invoice balance is currently reserved for an online payment.",
        );
      }

      if (amount > availableBalance) {
        throw new Error(
          `Only ${availableBalance} kobo is currently available for manual payment. Some of the balance is reserved by an online checkout.`,
        );
      }

      if (!invoiceForPayment.allowInstallments) {
        if (reservedAmount > 0 || amount !== invoiceForPayment.balance) {
          throw new Error(
            "This invoice requires full payment and has an active online payment reservation. Complete or resolve that payment before recording a manual payment.",
          );
        }
      }

      const reference = `MAN-${crypto
        .randomUUID()
        .replace(/-/g, "")
        .toUpperCase()}`;

      const paymentRecords = await Payment.create(
        [
          {
            schoolId,
            invoiceId: invoiceForPayment._id,
            studentId: invoiceForPayment.studentId,
            reference,
            gateway: "manual",
            paymentMethod: method,
            channel: method,
            amount,
            currency: "NGN",
            status: "successful",
            receiptNumber: receiptNumber || undefined,
            notes: notes || undefined,
            initiatedBy: user._id,
            paidAt: manualPaidAt,
          },
        ],
        { session },
      );

      createdPayment = paymentRecords[0];

      // Recheck available balance atomically. This prevents a concurrent
      // checkout reservation from being consumed by this manual payment.
      const invoiceFilter: any = {
        _id: invoiceForPayment._id,
        schoolId,
        balance: { $gte: amount },
        status: {
          $in: ["unpaid", "partially_paid", "overdue"],
        },
        $expr: {
          $and: [
            {
              $gte: [
                {
                  $subtract: ["$balance", { $ifNull: ["$reservedAmount", 0] }],
                },
                amount,
              ],
            },
            {
              $or: [
                { $eq: ["$allowInstallments", true] },
                {
                  $and: [
                    {
                      $eq: [{ $ifNull: ["$reservedAmount", 0] }, 0],
                    },
                    { $eq: ["$balance", amount] },
                  ],
                },
              ],
            },
          ],
        },
      };

      updatedInvoice = await StudentInvoice.findOneAndUpdate(
        invoiceFilter,
        {
          $inc: {
            amountPaid: amount,
            balance: -amount,
          },
        },
        {
          new: true,
          session,
        },
      );

      if (!updatedInvoice) {
        throw new Error(
          "Invoice balance or reservation changed. Refresh and try again.",
        );
      }

      updatedInvoice.status =
        updatedInvoice.balance <= 0
          ? "paid"
          : updatedInvoice.amountPaid > 0
            ? "partially_paid"
            : "unpaid";

      await updatedInvoice.save({ session });
    });

    return res.status(201).json({
      success: true,
      message: "Manual payment recorded successfully.",
      payment: createdPayment,
      invoice: updatedInvoice,
    });
  } catch (error) {
    console.error("Record manual payment error:", error);

    return res.status(400).json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to record manual payment.",
    });
  } finally {
    await session.endSession();
  }
};
