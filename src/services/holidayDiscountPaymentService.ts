import mongoose from "mongoose";
import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

type PaymentSession = mongoose.ClientSession;

const getSuccessfulPaymentsBeforeDeadline = async (
  invoiceId: mongoose.Types.ObjectId,
  deadline: Date,
  session: PaymentSession,
) => {
  return Payment.find({
    invoiceId,
    status: "successful",
    paidAt: { $lte: deadline },
  })
    .select("amount paidAt")
    .sort({ paidAt: 1 })
    .session(session)
    .lean();
};

/**
 * Prepares an invoice before applying a payment.
 *
 * The payment currently being processed is included in the deadline
 * eligibility calculation, even though its Payment record has not
 * yet been changed to successful.
 */
export const prepareInvoiceForPayment = async (
  invoiceId: mongoose.Types.ObjectId,
  paymentAmount: number,
  paidAt: Date,
  session: PaymentSession,
) => {
  if (!Number.isSafeInteger(paymentAmount) || paymentAmount < 1) {
    throw new Error("Invalid payment amount.");
  }

  if (Number.isNaN(paidAt.getTime())) {
    throw new Error("Invalid payment completion date.");
  }

  const invoice = await StudentInvoice.findById(invoiceId).session(session);

  if (!invoice) {
    throw new Error("Invoice not found.");
  }

  if (invoice.holidayDiscountStatus !== "pending") {
    return invoice;
  }

  if (!invoice.holidayDiscountDeadline) {
    return invoice;
  }

  const deadline = new Date(invoice.holidayDiscountDeadline);

  if (Number.isNaN(deadline.getTime())) {
    throw new Error("Invoice has an invalid holiday discount deadline.");
  }

  const successfulPayments = await getSuccessfulPaymentsBeforeDeadline(
    invoice._id,
    deadline,
    session,
  );

  const paymentsForEligibility = successfulPayments.map((payment) => ({
    amount: Number(payment.amount || 0),
    paidAt: payment.paidAt ? new Date(payment.paidAt) : deadline,
  }));

  // Include the payment currently being processed if it completed
  // on or before the holiday discount deadline.
  if (paidAt <= deadline) {
    paymentsForEligibility.push({
      amount: paymentAmount,
      paidAt,
    });
  }

  paymentsForEligibility.sort(
    (a, b) => a.paidAt.getTime() - b.paidAt.getTime(),
  );

  const totalPaidBeforeDeadline = paymentsForEligibility.reduce(
    (total, payment) => total + payment.amount,
    0,
  );

  // The complete discounted invoice was paid before the deadline.
  if (totalPaidBeforeDeadline >= Number(invoice.totalAmount || 0)) {
    let cumulative = 0;
    let earnedAt = deadline;

    for (const payment of paymentsForEligibility) {
      cumulative += payment.amount;

      if (cumulative >= Number(invoice.totalAmount || 0)) {
        earnedAt = payment.paidAt;
        break;
      }
    }

    invoice.holidayDiscountStatus = "earned";
    invoice.holidayDiscountEarnedAt = earnedAt;

    await invoice.save({ session });

    return invoice;
  }

  // Before the deadline, the discount remains pending.
  if (new Date() <= deadline) {
    return invoice;
  }

  /*
   * Do not expire the discount while an unresolved online payment
   * initiated before the deadline may still be verified.
   *
   * The reconciliation service will check again after that payment
   * has been resolved.
   */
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
    return invoice;
  }

  // The deadline passed without enough qualifying successful payments.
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

  return invoice;
};

/**
 * Reconciles invoices whose holiday discount deadline has passed.
 *
 * A discount is earned only when successful payments completed
 * on or before the deadline cover the discounted invoice total.
 */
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

        // Wait for unresolved online payments initiated before
        // the deadline to be verified or otherwise resolved.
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

        const successfulPayments = await getSuccessfulPaymentsBeforeDeadline(
          invoice._id,
          deadline,
          session,
        );

        const paidBeforeDeadline = successfulPayments.reduce(
          (total, payment) => total + Number(payment.amount || 0),
          0,
        );

        if (paidBeforeDeadline >= Number(invoice.totalAmount || 0)) {
          invoice.holidayDiscountStatus = "earned";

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

        // Expire the holiday discount while preserving any other
        // discount already recorded on the invoice.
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
