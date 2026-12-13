
import mongoose, { Schema, Document } from "mongoose";

export type FamilyConcessionStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "applied"
  | "cancelled";

export interface IFamilyConcession extends Document {
  schoolId: mongoose.Types.ObjectId;
  guardianId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  academicSession: string;
  term: string;
  amount: number;
  reason: string;
  status: FamilyConcessionStatus;
  requestedBy: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  appliedInvoiceId?: mongoose.Types.ObjectId;
}

const schema = new Schema<IFamilyConcession>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    guardianId: {
      type: Schema.Types.ObjectId,
      ref: "Guardian",
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: "Student",
      required: true,
    },
    academicSession: { type: String, required: true, trim: true },
    term: { type: String, required: true, trim: true },
    amount: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "applied", "cancelled"],
      default: "pending",
    },
    requestedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    approvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    approvedAt: Date,
    appliedInvoiceId: {
      type: Schema.Types.ObjectId,
      ref: "StudentInvoice",
    },
  },
  { timestamps: true },
);

schema.index({
  schoolId: 1,
  guardianId: 1,
  academicSession: 1,
  term: 1,
  status: 1,
});

schema.index(
  { schoolId: 1, appliedInvoiceId: 1 },
  {
    unique: true,
    partialFilterExpression: { appliedInvoiceId: { $exists: true } },
  },
);

export default mongoose.model<IFamilyConcession>(
  "FamilyConcession",
  schema,
);
