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

// Initialize a staff-initiated payment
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
        // Check whether Paystack actually created or completed
        // the transaction before deciding what to do.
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
            message: "Paystack confirmed the payment successfully.",
            data: result,
          });
        }

        if (
          transaction.status === "failed" ||
          transaction.status === "abandoned"
        ) {
          await releasePaymentReservation(
            payment._id,
            transaction.status,
            "Paystack confirmed that the transaction failed or was abandoned.",
          );

          return res.status(502).json({
            success: false,
            message:
              "Payment initialization failed. Paystack confirmed the transaction was not successful, and the reservation was released.",
          });
        }

        // Pending or unknown status: do not release the reservation.
        return res.status(202).json({
          success: false,
          message:
            "Payment status is still being confirmed. The reservation has been retained for reconciliation.",
        });
      } catch (verificationError) {
        // Verification itself failed. We cannot safely assume
        // that Paystack did not create the transaction.
        console.error(
          "Could not verify Paystack initialization:",
          verificationError,
        );

        return res.status(202).json({
          success: false,
          message:
            "Payment status could not be confirmed. The reservation has been retained for automatic reconciliation.",
        });
      }
    }
  } catch (error) {
    console.error("Initialize payment error:", error);

    return res.status(400).json({
      message:
        error instanceof Error
          ? error.message
          : "Unable to initialize payment.",
    });
  }
};

// Verify a Paystack payment and update the invoice
export const verifyInvoicePayment = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const reference = String(req.params.reference || "").trim();

    if (!reference) {
      return res.status(400).json({
        message: "Payment reference is required.",
      });
    }

    const payment = await Payment.findOne({ schoolId, reference });

    if (!payment) {
      return res.status(404).json({
        message: "Payment record not found.",
      });
    }

    if (payment.status === "successful") {
      return res.json({
        message: "This payment has already been applied.",
        payment,
      });
    }

    if (payment.status !== "pending") {
      return res.status(400).json({
        message: `This payment is ${payment.status} and cannot be verified again.`,
      });
    }

    const transaction = await verifyPaystackPayment(reference);

    if (transaction.reference !== reference) {
      return res.status(400).json({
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
          message: `Paystack confirmed this payment as ${transaction.status}. The reservation has been released.`,
        });
      }

      return res.status(202).json({
        message:
          "Payment has not yet been confirmed by Paystack. Your reservation remains active; do not initiate another payment yet.",
        status: "pending",
      });
    }

    const processed = await processSuccessfulPaystackPayment(
      payment._id,
      transaction,
    );

    return res.json({
      message: processed.alreadyProcessed
        ? "This payment has already been applied."
        : "Payment verified and invoice updated successfully.",
      payment: processed.payment,
      invoice: processed.invoice,
    });
  } catch (error) {
    console.error("Verify payment error:", error);

    return res.status(500).json({
      message:
        error instanceof Error ? error.message : "Unable to verify payment.",
    });
  }
};

// Get payment history for an invoice
export const getInvoicePayments = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const invoiceId = String(req.params.invoiceId || "");

    if (!isValidObjectId(invoiceId)) {
      return res.status(400).json({
        message: "Invalid invoice ID.",
      });
    }

    const invoice = await StudentInvoice.findOne({
      _id: invoiceId,
      schoolId,
    }).select("_id");

    if (!invoice) {
      return res.status(404).json({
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
      count: payments.length,
      payments,
    });
  } catch (error) {
    console.error("Get invoice payments error:", error);

    return res.status(500).json({
      message: "Unable to retrieve payment history.",
    });
  }
};

// Paystack webhook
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

    const payment = await Payment.findOne({ reference });

    if (!payment || payment.status !== "pending") {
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
      console.error("Paystack webhook verification mismatch:", reference);

      return res.status(200).json({ received: true });
    }

    const processed = await processSuccessfulPaystackPayment(
      payment._id,
      transaction,
    );

    console.log(
      processed.alreadyProcessed
        ? "Paystack payment was already processed:"
        : "Paystack payment processed:",
      reference,
    );

    return res.status(200).json({ received: true });
  } catch (error) {
    console.error("Paystack webhook error:", error);

    return res.status(500).json({
      message: "Webhook processing failed.",
    });
  }
};
