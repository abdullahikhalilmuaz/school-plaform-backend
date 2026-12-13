
import mongoose, { Schema, Document } from "mongoose";

export interface ISchoolFinancePolicy extends Document {
  schoolId: mongoose.Types.ObjectId;
  academicSession: string;
  term: string;
  holidayDiscountEnabled: boolean;
  holidayDiscountAmount: number;
  holidayPaymentDeadline?: Date;
  familyBenefitEnabled: boolean;
  familyBenefitMinimumChildren: number;
  familyBenefitPaidChildren: number;
  isActive: boolean;
  updatedBy?: mongoose.Types.ObjectId;
}

const schema = new Schema<ISchoolFinancePolicy>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    academicSession: { type: String, required: true, trim: true },
    term: { type: String, required: true, trim: true },
    holidayDiscountEnabled: { type: Boolean, default: false },
    holidayDiscountAmount: {
      type: Number,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger,
    },
    holidayPaymentDeadline: Date,
    familyBenefitEnabled: { type: Boolean, default: false },
    familyBenefitMinimumChildren: {
      type: Number,
      default: 5,
      min: 5,
      validate: Number.isSafeInteger,
    },
    familyBenefitPaidChildren: {
      type: Number,
      default: 4,
      min: 1,
      validate: Number.isSafeInteger,
    },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

schema.index(
  { schoolId: 1, academicSession: 1, term: 1 },
  { unique: true },
);

export default mongoose.model<ISchoolFinancePolicy>(
  "SchoolFinancePolicy",
  schema,
);
