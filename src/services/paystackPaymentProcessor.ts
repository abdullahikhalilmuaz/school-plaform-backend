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
  const paidAt = transaction.paid_at
    ? new Date(transaction.paid_at)
    : new Date();

  if (Number.isNaN(paidAt.getTime())) {
    throw new Error("Invalid Paystack payment completion timestamp.");
  }

  const session = await mongoose.startSession();
  let result: {
    alreadyProcessed: boolean;
    payment: any;
    invoice: any;
  } | null = null;

  try {
    await session.withTransaction(async () => {
      result = null;

      const payment = await Payment.findById(paymentId).session(session);
      if (!payment) throw new Error("Payment record not found.");

      if (
        transaction.status !== "success" ||
        transaction.reference !== payment.reference ||
        Number(transaction.amount) !== payment.amount ||
        String(transaction.currency).toUpperCase() !==
          payment.currency.toUpperCase()
      ) {
        throw new Error("Paystack transaction does not match this payment.");
      }

      if (payment.status === "successful") {
        result = {
          alreadyProcessed: true,
          payment,
          invoice: await StudentInvoice.findById(payment.invoiceId).session(
            session,
          ),
        };
        return;
      }

      const invoice = await prepareInvoiceForPayment(
        payment.invoiceId,
        payment.amount,
        paidAt,
        session,
      );

      const hasReservation = payment.reservationStatus === "reserved";
      const reserved = invoice.reservedAmount || 0;
      const available = hasReservation
        ? invoice.balance
        : invoice.balance - reserved;
      const canApply =
        invoice.status !== "cancelled" && payment.amount <= available;

      if (hasReservation) {
        invoice.reservedAmount = Math.max(0, reserved - payment.amount);
        payment.reservationStatus = canApply ? "consumed" : "released";
      }

      const before = invoice.amountPaid;

      if (canApply) {
        invoice.amountPaid += payment.amount;
        invoice.balance -= payment.amount;
        invoice.status = invoice.balance === 0 ? "paid" : "partially_paid";
      }

      await invoice.save({ session });

      payment.status = "successful";
      payment.needsReview = !canApply;
      payment.amountPaidBefore = before;
      payment.amountPaidAfter = invoice.amountPaid;
      payment.balanceAfter = invoice.balance;
      payment.receiptNumber = `RCP-${String(payment._id).toUpperCase()}`;
      payment.channel = transaction.channel;
      payment.gatewayTransactionId = String(transaction.id);
      payment.paidAt = paidAt;
      payment.gatewayResponse = transaction;
      payment.expiresAt = undefined;
      payment.failureReason = undefined;
      await payment.save({ session });

      result = { alreadyProcessed: false, payment, invoice };
    });

    if (!result) throw new Error("Payment processing returned no result.");
    return result;
  } catch (error) {
    const latest = await Payment.findById(paymentId);
    if (latest?.status === "successful") {
      return {
        alreadyProcessed: true,
        payment: latest,
        invoice: await StudentInvoice.findById(latest.invoiceId),
      };
    }
    throw error;
  } finally {
    await session.endSession();
  }
};
