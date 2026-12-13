import mongoose, { Schema, Document } from "mongoose";

export type InvoiceStatus =
  | "unpaid"
  | "partially_paid"
  | "paid"
  | "overdue"
  | "cancelled";

export type HolidayDiscountStatus =
  | "not_eligible"
  | "pending"
  | "earned"
  | "expired";

export interface IStudentInvoice extends Document {
  schoolId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  classId: mongoose.Types.ObjectId;
  feeStructureId: mongoose.Types.ObjectId;
  invoiceNumber: string;
  academicSession: string;
  term: string;
  items: {
    title: string;
    amount: number;
    required: boolean;
  }[];
  subtotal: number;
  discountAmount: number;
  totalAmount: number;
  amountPaid: number;
  balance: number;
  reservedAmount: number;
  holidayDiscountAmount: number;
  holidayDiscountStatus: HolidayDiscountStatus;
  holidayDiscountDeadline?: Date;
  holidayDiscountEarnedAt?: Date;
  familyConcessionId?: mongoose.Types.ObjectId;
  familyConcessionAmount: number;
  dueDate?: Date;
  status: InvoiceStatus;
  allowInstallments: boolean;
  notes?: string;
  generatedBy: mongoose.Types.ObjectId;
}

const invoiceItemSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    amount: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    required: { type: Boolean, default: true },
  },
  { _id: false },
);

const studentInvoiceSchema = new Schema<IStudentInvoice>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    studentId: {
      type: Schema.Types.ObjectId,
      ref: "Student",
      required: true,
    },
    classId: {
      type: Schema.Types.ObjectId,
      ref: "Class",
      required: true,
    },
    feeStructureId: {
      type: Schema.Types.ObjectId,
      ref: "FeeStructure",
      required: true,
    },
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    academicSession: { type: String, required: true },
    term: { type: String, required: true },
    items: {
      type: [invoiceItemSchema],
      required: true,
      validate: {
        validator: (items: unknown[]) => items.length > 0,
        message: "An invoice must contain at least one item.",
      },
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    discountAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    amountPaid: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },
    balance: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    reservedAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    holidayDiscountAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },
    holidayDiscountStatus: {
      type: String,
      enum: ["not_eligible", "pending", "earned", "expired"],
      default: "not_eligible",
    },
    holidayDiscountDeadline: Date,
    holidayDiscountEarnedAt: Date,

    familyConcessionId: {
      type: Schema.Types.ObjectId,
      ref: "FamilyConcession",
    },
    familyConcessionAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },

    dueDate: Date,
    status: {
      type: String,
      enum: ["unpaid", "partially_paid", "paid", "overdue", "cancelled"],
      default: "unpaid",
    },
    allowInstallments: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 1000 },
    generatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

studentInvoiceSchema.index({ schoolId: 1, invoiceNumber: 1 }, { unique: true });

studentInvoiceSchema.index(
  { schoolId: 1, studentId: 1, feeStructureId: 1 },
  { unique: true },
);

studentInvoiceSchema.index({ schoolId: 1, status: 1, createdAt: -1 });
studentInvoiceSchema.index({ schoolId: 1, studentId: 1 });
studentInvoiceSchema.index({
  schoolId: 1,
  holidayDiscountStatus: 1,
  holidayDiscountDeadline: 1,
});

export default mongoose.model<IStudentInvoice>(
  "StudentInvoice",
  studentInvoiceSchema,
);
