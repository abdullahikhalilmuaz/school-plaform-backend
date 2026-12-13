import mongoose from "mongoose";

import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

import type { verifyPaystackPayment } from "./paystackService";
import { prepareInvoiceForPayment } from "./holidayDiscountPaymentService";

type PaystackTransaction = Awaited<ReturnType<typeof verifyPaystackPayment>>;

export const processSuccessfulPaystackPayment = async (
  paymentId: mongoose.Types.ObjectId,
  transaction: PaystackTransaction,
) => {
  const session = await mongoose.startSession();

  const paidAt = transaction.paid_at
    ? new Date(transaction.paid_at)
    : new Date();

  if (Number.isNaN(paidAt.getTime())) {
    throw new Error("Invalid Paystack payment completion timestamp.");
  }

  let result: {
    alreadyProcessed: boolean;
    payment: any;
    invoice: any;
  } | null = null;

  try {
    await session.withTransaction(async () => {
      result = null;

      const currentPayment = await Payment.findById(paymentId).session(session);

      if (!currentPayment) {
        throw new Error("Payment record not found.");
      }

      if (
        transaction.status !== "success" ||
        transaction.reference !== currentPayment.reference ||
        Number(transaction.amount) !== currentPayment.amount ||
        String(transaction.currency).toUpperCase() !==
          currentPayment.currency.toUpperCase()
      ) {
        throw new Error("Paystack transaction does not match this payment.");
      }

      if (currentPayment.status === "successful") {
        const existingInvoice = await StudentInvoice.findById(
          currentPayment.invoiceId,
        ).session(session);

        result = {
          alreadyProcessed: true,
          payment: currentPayment,
          invoice: existingInvoice,
        };

        return;
      }

      if (currentPayment.status !== "pending") {
        throw new Error(
          `This payment is ${currentPayment.status} and cannot be processed.`,
        );
      }

      if (
        currentPayment.reservationStatus &&
        currentPayment.reservationStatus !== "reserved"
      ) {
        throw new Error(
          "This payment no longer has an active invoice reservation.",
        );
      }

      // Prepare the invoice for payment (handles holiday discount expiry)
      await prepareInvoiceForPayment(
        currentPayment.invoiceId,
        Number(currentPayment.amount),
        paidAt,
        session,
      );

      const invoiceUpdate: Record<string, unknown> = {
        $inc: {
          amountPaid: currentPayment.amount,
          balance: -currentPayment.amount,
        },
      };

      if (currentPayment.reservationStatus === "reserved") {
        invoiceUpdate.$inc = {
          amountPaid: currentPayment.amount,
          balance: -currentPayment.amount,
          reservedAmount: -currentPayment.amount,
        };
      }

      const invoiceQuery: Record<string, unknown> = {
        _id: currentPayment.invoiceId,
        schoolId: currentPayment.schoolId,
        studentId: currentPayment.studentId,
        balance: { $gte: currentPayment.amount },
        status: {
          $in: ["unpaid", "partially_paid", "overdue"],
        },
      };

      if (currentPayment.reservationStatus === "reserved") {
        invoiceQuery.reservedAmount = {
          $gte: currentPayment.amount,
        };
      } else if (!currentPayment.reservationStatus) {
        // Legacy pending payment: it must not consume
        // funds reserved by a newer Paystack checkout.
        invoiceQuery.$expr = {
          $gte: [
            {
              $subtract: ["$balance", { $ifNull: ["$reservedAmount", 0] }],
            },
            currentPayment.amount,
          ],
        };
      }

      const updatedInvoice = await StudentInvoice.findOneAndUpdate(
        invoiceQuery,
        invoiceUpdate,
        {
          new: true,
          session,
        },
      );

      if (!updatedInvoice) {
        throw new Error(
          "Invoice balance or reservation changed. Payment was not applied.",
        );
      }

      updatedInvoice.status =
        updatedInvoice.balance <= 0
          ? "paid"
          : updatedInvoice.amountPaid > 0
            ? "partially_paid"
            : "unpaid";

      await updatedInvoice.save({ session });

      const paymentUpdate: Record<string, unknown> = {
        status: "successful",
        channel: transaction.channel,
        gatewayTransactionId: String(transaction.id),
        paidAt,
        gatewayResponse: transaction,
      };

      if (currentPayment.reservationStatus === "reserved") {
        paymentUpdate.reservationStatus = "consumed";
      }

      const updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: currentPayment._id,
          status: "pending",
        },
        {
          $set: paymentUpdate,
          $unset: {
            expiresAt: 1,
          },
        },
        {
          new: true,
          session,
        },
      );

      if (!updatedPayment) {
        throw new Error("Payment has already been processed.");
      }

      result = {
        alreadyProcessed: false,
        payment: updatedPayment,
        invoice: updatedInvoice,
      };
    });

    if (!result) {
      throw new Error("Payment processing did not return a result.");
    }

    return result;
  } catch (error) {
    const latestPayment = await Payment.findById(paymentId);

    if (latestPayment?.status === "successful") {
      const latestInvoice = await StudentInvoice.findById(
        latestPayment.invoiceId,
      );

      return {
        alreadyProcessed: true,
        payment: latestPayment,
        invoice: latestInvoice,
      };
    }

    throw error;
  } finally {
    await session.endSession();
  }
};
