
import mongoose, { Schema, Document } from "mongoose";

export interface IAcademicTerm extends Document {
  schoolId: mongoose.Types.ObjectId;
  academicSessionId: mongoose.Types.ObjectId;
  name: string;
  startDate: Date;
  endDate: Date;
  isCurrent: boolean;
  isActive: boolean;
}

const academicTermSchema = new Schema<IAcademicTerm>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    academicSessionId: {
      type: Schema.Types.ObjectId,
      ref: "AcademicSession",
      required: true,
    },
    name: { type: String, required: true, trim: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isCurrent: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

academicTermSchema.index(
  { schoolId: 1, academicSessionId: 1, name: 1 },
  { unique: true }
);

academicTermSchema.index(
  { schoolId: 1, academicSessionId: 1, isCurrent: 1 },
  {
    unique: true,
    partialFilterExpression: { isCurrent: true },
  }
);

export default mongoose.model<IAcademicTerm>(
  "AcademicTerm",
  academicTermSchema
);
