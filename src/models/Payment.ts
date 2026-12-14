import mongoose, { Schema, Document } from "mongoose";

export type PaymentStatus = "pending" | "successful" | "failed" | "abandoned";

export type PaymentGateway = "paystack" | "manual";

export type ManualPaymentMethod =
  | "cash"
  | "bank_transfer"
  | "pos"
  | "cheque"
  | "other";

export type ReservationStatus = "reserved" | "consumed" | "released";

export interface IPayment extends Document {
  schoolId: mongoose.Types.ObjectId;
  invoiceId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;

  reference: string;
  gateway: PaymentGateway;
  paymentMethod?: ManualPaymentMethod;

  amount: number;
  currency: string;

  status: PaymentStatus;

  // Only Paystack payments use reservations.
  reservationStatus?: ReservationStatus;
  expiresAt?: Date;

  channel?: string;
  gatewayTransactionId?: string;
  receiptNumber?: string;
  notes?: string;

  externalReference?: string;
  amountPaidBefore?: number;
  amountPaidAfter?: number;
  balanceAfter?: number;
  needsReview?: boolean;

  initiatedBy: mongoose.Types.ObjectId;

  paidAt?: Date;
  gatewayResponse?: Record<string, unknown>;

  failureReason?: string;
}

const paymentSchema = new Schema<IPayment>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "StudentInvoice",
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: "Student",
      required: true,
    },

    reference: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },

    gateway: {
      type: String,
      enum: ["paystack", "manual"],
      required: true,
      default: "paystack",
    },

    paymentMethod: {
      type: String,
      enum: ["cash", "bank_transfer", "pos", "cheque", "other"],
    },

    amount: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },

    currency: {
      type: String,
      default: "NGN",
      uppercase: true,
    },

    status: {
      type: String,
      enum: ["pending", "successful", "failed", "abandoned"],
      default: "pending",
    },

    reservationStatus: {
      type: String,
      enum: ["reserved", "consumed", "released"],
    },

    externalReference: { type: String, trim: true, maxlength: 100 },
    amountPaidBefore: Number,
    amountPaidAfter: Number,
    balanceAfter: Number,
    needsReview: { type: Boolean, default: false },
    expiresAt: Date,

    channel: String,

    gatewayTransactionId: String,

    receiptNumber: {
      type: String,
      trim: true,
      maxlength: 100,
    },

    notes: {
      type: String,
      trim: true,
      maxlength: 500,
    },

    initiatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    paidAt: Date,

    gatewayResponse: {
      type: Schema.Types.Mixed,
      select: false,
    },

    failureReason: {
      type: String,
      maxlength: 500,
    },
  },
  { timestamps: true },
);

paymentSchema.index({
  schoolId: 1,
  invoiceId: 1,
  status: 1,
});

paymentSchema.index({
  schoolId: 1,
  createdAt: -1,
});

paymentSchema.index({
  schoolId: 1,
  receiptNumber: 1,
});

paymentSchema.index({
  status: 1,
  reservationStatus: 1,
  expiresAt: 1,
});

paymentSchema.index(
  { schoolId: 1, externalReference: 1 },
  {
    unique: true,
    partialFilterExpression: { externalReference: { $type: "string" } },
  },
);
export default mongoose.model<IPayment>("Payment", paymentSchema);
