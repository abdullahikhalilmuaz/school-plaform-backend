
import mongoose, { Schema, Document } from "mongoose";

export interface ISubject extends Document {
  schoolId: mongoose.Types.ObjectId;
  name: string;
  code: string;
  category: "core" | "elective" | "other";
  isActive: boolean;
}

const subjectSchema = new Schema<ISubject>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    category: {
      type: String,
      enum: ["core", "elective", "other"],
      default: "core",
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

subjectSchema.index(
  { schoolId: 1, code: 1 },
  { unique: true }
);

export default mongoose.model<ISubject>("Subject", subjectSchema);
