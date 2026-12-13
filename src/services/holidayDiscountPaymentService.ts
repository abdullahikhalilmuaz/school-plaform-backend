import mongoose from "mongoose";
import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

export const reconcileExpiredHolidayDiscounts = async () => {
  const now = new Date();

  const invoices = await StudentInvoice.find({
    holidayDiscountStatus: "pending",
    holidayDiscountDeadline: { $lte: now },
  })
    .select("_id")
    .limit(200)
    .lean();

  let earned = 0;
  let expired = 0;
  let deferred = 0;

  for (const item of invoices) {
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const invoice = await StudentInvoice.findOne({
          _id: item._id,
          holidayDiscountStatus: "pending",
          holidayDiscountDeadline: { $lte: now },
        }).session(session);

        if (!invoice) return;

        const deadline = new Date(invoice.holidayDiscountDeadline!);

        // Do not expire while an unresolved reserved payment initiated
        // before the deadline may still be verified by the gateway.
        const unresolvedPayment = await Payment.findOne({
          invoiceId: invoice._id,
          status: "pending",
          reservationStatus: "reserved",
          createdAt: { $lte: deadline },
        })
          .select("_id")
          .session(session)
          .lean();

        if (unresolvedPayment) {
          deferred += 1;
          return;
        }

        const successfulPayments = await Payment.find({
          invoiceId: invoice._id,
          status: "successful",
          paidAt: { $lte: deadline },
        })
          .select("amount paidAt")
          .sort({ paidAt: 1 })
          .session(session)
          .lean();

        const paidBeforeDeadline = successfulPayments.reduce(
          (total, payment) => total + Number(payment.amount || 0),
          0,
        );

        if (paidBeforeDeadline >= Number(invoice.totalAmount || 0)) {
          invoice.holidayDiscountStatus = "earned";

          // Record when the successful payments had completed enough
          // to settle the discounted invoice.
          let cumulative = 0;
          let earnedAt = deadline;

          for (const payment of successfulPayments) {
            cumulative += Number(payment.amount || 0);

            if (cumulative >= Number(invoice.totalAmount || 0)) {
              earnedAt = payment.paidAt || deadline;
              break;
            }
          }

          invoice.holidayDiscountEarnedAt = earnedAt;
          await invoice.save({ session });
          earned += 1;
          return;
        }

        const discount = Number(invoice.holidayDiscountAmount || 0);

        invoice.discountAmount = Math.max(
          0,
          Number(invoice.discountAmount || 0) - discount,
        );

        invoice.totalAmount = Math.max(
          0,
          Number(invoice.subtotal || 0) - Number(invoice.discountAmount || 0),
        );

        invoice.balance = Math.max(
          0,
          Number(invoice.totalAmount || 0) - Number(invoice.amountPaid || 0),
        );

        invoice.holidayDiscountAmount = 0;
        invoice.holidayDiscountStatus = "expired";

        if (invoice.balance === 0) {
          invoice.status = "paid";
        } else if (invoice.amountPaid > 0) {
          invoice.status = "partially_paid";
        } else {
          invoice.status = "unpaid";
        }

        await invoice.save({ session });
        expired += 1;
      });
    } catch (error) {
      console.error(
        `Holiday discount reconciliation failed for invoice ${item._id}:`,
        error,
      );
    } finally {
      await session.endSession();
    }
  }

  return {
    checked: invoices.length,
    earned,
    expired,
    deferred,
  };
};
