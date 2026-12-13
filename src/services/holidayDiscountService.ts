
import mongoose from "mongoose";
import StudentInvoice from "../models/StudentInvoice";

export const reconcileExpiredHolidayDiscounts = async () => {
  const now = new Date();

  const expiredInvoices = await StudentInvoice.find({
    holidayDiscountStatus: "pending",
    holidayDiscountAmount: { $gt: 0 },
    holidayDiscountDeadline: { $lte: now },
    status: { $ne: "cancelled" },
  })
    .select("_id schoolId")
    .limit(200);

  let expiredCount = 0;

  for (const candidate of expiredInvoices) {
    const session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        const invoice = await StudentInvoice.findOne({
          _id: candidate._id,
          schoolId: candidate.schoolId,
          holidayDiscountStatus: "pending",
          holidayDiscountDeadline: { $lte: now },
          status: { $ne: "cancelled" },
        }).session(session);

        if (!invoice) return;

        // Full payment before expiry earns the discount.
        if (invoice.amountPaid >= invoice.totalAmount) {
          invoice.holidayDiscountStatus = "earned";
          invoice.holidayDiscountEarnedAt = now;
          await invoice.save({ session });
          return;
        }

        const discount = invoice.holidayDiscountAmount;

        invoice.discountAmount = Math.max(
          0,
          invoice.discountAmount - discount,
        );

        invoice.totalAmount = invoice.subtotal - invoice.discountAmount;
        invoice.balance = Math.max(
          0,
          invoice.totalAmount - invoice.amountPaid,
        );

        invoice.holidayDiscountAmount = 0;
        invoice.holidayDiscountStatus = "expired";

        invoice.status =
          invoice.balance === 0
            ? "paid"
            : invoice.amountPaid > 0
              ? "partially_paid"
              : "unpaid";

        await invoice.save({ session });
        expiredCount += 1;
      });
    } finally {
      await session.endSession();
    }
  }

  return { checked: expiredInvoices.length, expired: expiredCount };
};
