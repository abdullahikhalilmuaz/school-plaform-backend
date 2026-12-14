import { Request, Response } from "express";
import mongoose from "mongoose";

import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

import {
  initializePaystackPayment,
  verifyPaystackPayment,
  verifyPaystackWebhookSignature,
} from "../services/paystackService";

import { processSuccessfulPaystackPayment } from "../services/paystackPaymentProcessor";
import {
  createPaystackReservation,
  releasePaymentReservation,
} from "../services/paymentReservationService";

const getSchoolId = (res: Response) => res.locals.schoolId;
const getUser = (res: Response) => res.locals.user;

const isValidObjectId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const isDefinitiveFailure = (
  status: string,
): status is "failed" | "abandoned" =>
  status === "failed" || status === "abandoned";

const isVerifiablePaystackStatus = (status: string) =>
  status === "pending" || status === "failed" || status === "abandoned";

// Initialize a staff-initiated payment.
export const initializeInvoicePayment = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const user = getUser(res);

    const invoiceId = String(req.body.invoiceId || "");
    const email = String(req.body.email || "")
      .trim()
      .toLowerCase();
    const amount = Number(req.body.amount);

    if (!isValidObjectId(invoiceId)) {
      return res.status(400).json({ message: "Invalid invoice ID." });
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        message: "A valid payment email is required.",
      });
    }

    if (!Number.isSafeInteger(amount) || amount < 1) {
      return res.status(400).json({
        message: "Payment amount must be a positive integer in kobo.",
      });
    }

    const { payment, invoice } = await createPaystackReservation({
      schoolId,
      invoiceId: new mongoose.Types.ObjectId(invoiceId),
      amount,
      initiatedBy: user._id,
    });

    try {
      const checkout = await initializePaystackPayment({
        email,
        amount,
        reference: payment.reference,
        callbackUrl:
          process.env.PAYSTACK_CALLBACK_URL ||
          `${process.env.CLIENT_URL}/dashboard/finance/payment-callback`,
        metadata: {
          paymentId: String(payment._id),
          invoiceId: String(invoice._id),
          schoolId: String(schoolId),
        },
      });

      return res.status(201).json({
        success: true,
        message: "Payment initialized successfully.",
        payment: {
          id: payment._id,
          reference: payment.reference,
          amount: payment.amount,
          currency: payment.currency,
          status: payment.status,
        },
        checkout: {
          authorizationUrl: checkout.authorization_url,
          accessCode: checkout.access_code,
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
              ? "Paystack confirmed receipt of the payment, but invoice allocation requires review."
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
    console.error("Initialize payment error:", error);

    return res.status(400).json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to initialize payment.",
    });
  }
};

// Verify a Paystack payment and update the invoice.
// Failed/abandoned local states are rechecked because Paystack may later confirm
// a transaction that was previously unresolved when the local reservation expired.
export const verifyInvoicePayment = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const reference = String(req.params.reference || "").trim();

    if (!reference) {
      return res.status(400).json({
        success: false,
        message: "Payment reference is required.",
      });
    }

    const payment = await Payment.findOne({ schoolId, reference });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment record not found.",
      });
    }

    if (payment.gateway !== "paystack") {
      return res.status(400).json({
        success: false,
        message:
          "Only Paystack payments can be verified through this endpoint.",
      });
    }

    if (payment.status === "successful") {
      return res.json({
        success: true,
        message: payment.needsReview
          ? "Paystack received this payment, but invoice allocation requires review."
          : "This payment has already been applied.",
        payment,
        needsReview: payment.needsReview === true,
      });
    }

    if (!isVerifiablePaystackStatus(payment.status)) {
      return res.status(400).json({
        success: false,
        message: `This payment is ${payment.status} and cannot be verified through this endpoint.`,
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
      console.error("Paystack amount/currency mismatch:", reference);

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
          ? "This payment has already been applied."
          : "Payment verified and invoice updated successfully.",
      payment: processed.payment,
      invoice: processed.invoice,
      needsReview: processed.payment?.needsReview === true,
    });
  } catch (error) {
    console.error("Verify payment error:", error);

    return res.status(500).json({
      success: false,
      message:
        error instanceof Error ? error.message : "Unable to verify payment.",
    });
  }
};

// Get payment history for an invoice.
export const getInvoicePayments = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const invoiceId = String(req.params.invoiceId || "");

    if (!isValidObjectId(invoiceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid invoice ID.",
      });
    }

    const invoice = await StudentInvoice.findOne({
      _id: invoiceId,
      schoolId,
    }).select("_id");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found.",
      });
    }

    const payments = await Payment.find({
      schoolId,
      invoiceId,
    })
      .select("-gatewayResponse")
      .populate("initiatedBy", "name email")
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: payments.length,
      payments,
    });
  } catch (error) {
    console.error("Get invoice payments error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve payment history.",
    });
  }
};

// Paystack webhook.
export const handlePaystackWebhook = async (req: Request, res: Response) => {
  try {
    const signature = req.headers["x-paystack-signature"];

    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).send("Invalid webhook body.");
    }

    const rawBody = req.body as Buffer;
    const isValid = verifyPaystackWebhookSignature(
      typeof signature === "string" ? signature : undefined,
      rawBody,
    );

    if (!isValid) {
      return res.status(401).send("Invalid webhook signature.");
    }

    const event = JSON.parse(rawBody.toString("utf8"));

    if (event.event !== "charge.success") {
      return res.status(200).json({ received: true });
    }

    const reference = event.data?.reference;

    if (!reference) {
      return res.status(400).send("Missing payment reference.");
    }

    const payment = await Payment.findOne({ reference, gateway: "paystack" });

    // Paystack may retry webhooks. Successful records are idempotently acknowledged.
    if (!payment || payment.status === "successful") {
      return res.status(200).json({ received: true });
    }

    const transaction = await verifyPaystackPayment(reference);

    if (
      transaction.status !== "success" ||
      transaction.reference !== reference ||
      Number(transaction.amount) !== payment.amount ||
      String(transaction.currency).toUpperCase() !==
        String(payment.currency).toUpperCase()
    ) {
      console.error("Paystack webhook verification mismatch:", {
        reference,
        localStatus: payment.status,
        verifiedStatus: transaction.status,
        verifiedAmount: transaction.amount,
        localAmount: payment.amount,
        verifiedCurrency: transaction.currency,
        localCurrency: payment.currency,
      });

      // Do not credit a transaction whose verified details do not match.
      // The reservation remains available for the scheduled reconciliation job.
      return res.status(200).json({ received: true, reviewRequired: true });
    }

    const processed = await processSuccessfulPaystackPayment(
      payment._id,
      transaction,
    );

    console.log(
      processed.alreadyProcessed
        ? "Paystack payment was already processed:"
        : processed.payment?.needsReview
          ? "Paystack payment received; invoice allocation requires review:"
          : "Paystack payment processed:",
      reference,
    );

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error("Paystack webhook error:", error);

    // A 5xx allows Paystack to retry transient verification or database failures.
    return res.status(500).json({
      success: false,
      message: "Webhook processing failed.",
    });
  }
};
