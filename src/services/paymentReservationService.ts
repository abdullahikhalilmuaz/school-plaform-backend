import crypto from "crypto";
import mongoose from "mongoose";

import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

import { verifyPaystackPayment } from "./paystackService";
import { processSuccessfulPaystackPayment } from "./paystackPaymentProcessor";
import { prepareInvoiceForPayment } from "./holidayDiscountPaymentService";

const RESERVATION_MINUTES = 15;

interface CreateReservationParams {
  schoolId: mongoose.Types.ObjectId;
  invoiceId: mongoose.Types.ObjectId;
  amount: number;
  initiatedBy: mongoose.Types.ObjectId;
}

export const createPaystackReservation = async ({
  schoolId,
  invoiceId,
  amount,
  initiatedBy,
}: CreateReservationParams) => {
  if (!Number.isSafeInteger(amount) || amount < 1) {
    throw new Error("Payment amount must be a positive integer.");
  }

  // Reconcile expired reservations before allocating more invoice balance.
  await reconcileExpiredPaymentReservations();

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
        throw new Error("Invoice not found.");
      }

      if (invoice.status === "cancelled" || invoice.balance <= 0) {
        throw new Error("This invoice cannot receive further payments.");
      }
      const current = await prepareInvoiceForPayment(
        invoice._id as mongoose.Types.ObjectId,
        amount,
        new Date(),
        session,
      );

      const availableBalance = current.balance - (current.reservedAmount || 0);

      if (availableBalance <= 0 && (current.reservedAmount || 0) > 0) {
  throw new Error(
    "A previous payment attempt is still being checked with Paystack. Your invoice is temporarily reserved. Please wait a few minutes, then refresh the page. Refreshing will not initiate another charge.",
  );
}

if (availableBalance <= 0 || amount > availableBalance) {
  throw new Error(
    `Only NGN ${(Math.max(0, availableBalance) / 100).toFixed(2)} is currently available for payment.`,
  );
}

      if (!current.allowInstallments && amount !== availableBalance) {
        throw new Error(
          "This invoice requires full payment of its available balance.",
        );
      }
      const now = new Date();
      const expiresAt = new Date(
        now.getTime() + RESERVATION_MINUTES * 60 * 1000,
      );

      updatedInvoice = await StudentInvoice.findOneAndUpdate(
        {
          _id: invoice._id,
          schoolId,
          status: {
            $in: ["unpaid", "partially_paid", "overdue"],
          },
          balance: { $gte: amount },
          $expr: {
            $gte: [
              {
                $subtract: ["$balance", { $ifNull: ["$reservedAmount", 0] }],
              },
              amount,
            ],
          },
        },
        {
          $inc: {
            reservedAmount: amount,
          },
        },
        {
          returnDocument: "after",
          session,
        },
      );

      if (!updatedInvoice) {
        throw new Error(
          "Invoice balance is already reserved by another payment. Refresh and try again.",
        );
      }

      const reference = `GA-${crypto.randomUUID().replace(/-/g, "")}`;

      const paymentRecords = await Payment.create(
        [
          {
            schoolId,
            invoiceId: invoice._id,
            studentId: invoice.studentId,
            reference,
            gateway: "paystack",
            amount,
            currency: "NGN",
            status: "pending",
            reservationStatus: "reserved",
            expiresAt,
            initiatedBy,
          },
        ],
        { session },
      );

      createdPayment = paymentRecords[0];
    });

    return {
      payment: createdPayment,
      invoice: updatedInvoice,
    };
  } finally {
    await session.endSession();
  }
};

export const releasePaymentReservation = async (
  paymentId: mongoose.Types.ObjectId,
  status: "failed" | "abandoned",
  reason: string,
) => {
  const session = await mongoose.startSession();

  try {
    let released = false;

    await session.withTransaction(async () => {
      const payment = await Payment.findOne({
        _id: paymentId,
        gateway: "paystack",
        status: "pending",
        reservationStatus: "reserved",
      }).session(session);

      if (!payment) {
        return;
      }

      const invoice = await StudentInvoice.findOneAndUpdate(
        {
          _id: payment.invoiceId,
          schoolId: payment.schoolId,
          reservedAmount: {
            $gte: payment.amount,
          },
        },
        {
          $inc: {
            reservedAmount: -payment.amount,
          },
        },
        {
          returnDocument: "after",
          session,
        },
      );

      if (!invoice) {
        throw new Error(
          "Could not release payment reservation because invoice reservation data is inconsistent.",
        );
      }

      const updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          status: "pending",
          reservationStatus: "reserved",
        },
        {
          $set: {
            status,
            reservationStatus: "released",
            failureReason: reason.slice(0, 500),
          },
          $unset: {
            expiresAt: 1,
          },
        },
        {
          returnDocument: "after",
          session,
        },
      );

      if (!updatedPayment) {
        throw new Error("Payment reservation changed during release.");
      }

      released = true;
    });

    return released;
  } finally {
    await session.endSession();
  }
};

export const reconcileExpiredPaymentReservations = async () => {
  const expiredPayments = await Payment.find({
    gateway: "paystack",
    status: "pending",
    reservationStatus: "reserved",
    expiresAt: { $lte: new Date() },
  })
    .sort({ expiresAt: 1 })
    .limit(50)
    .select("_id reference amount currency");

  for (const payment of expiredPayments) {
    try {
      const transaction = await verifyPaystackPayment(payment.reference);

      if (
        transaction.reference !== payment.reference ||
        Number(transaction.amount) !== payment.amount ||
        String(transaction.currency).toUpperCase() !==
          payment.currency.toUpperCase()
      ) {
        console.error(
          "Expired reservation verification mismatch:",
          payment.reference,
        );

        continue;
      }

      if (transaction.status === "success") {
        await processSuccessfulPaystackPayment(payment._id, transaction);

        continue;
      }

      if (
        transaction.status === "failed" ||
        transaction.status === "abandoned"
      ) {
        await releasePaymentReservation(
          payment._id,
          transaction.status,
          `Paystack confirmed payment ${transaction.status}.`,
        );
      }

      // Unknown or still-processing statuses retain their reservation.
    } catch (error) {
      // A failed verification request is not proof that a payment failed.
      console.error(
        `Could not reconcile expired payment ${payment.reference}:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
};
