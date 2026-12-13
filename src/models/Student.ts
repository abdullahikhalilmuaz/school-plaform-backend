
import mongoose, { Schema, Document } from "mongoose";

export interface IStudent extends Document {
  schoolId: mongoose.Types.ObjectId;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  middleName?: string;
  gender: "male" | "female";
  dateOfBirth?: Date;
  classId: mongoose.Types.ObjectId;
  guardianIds: mongoose.Types.ObjectId[];
  admissionDate: Date;
  status: "active" | "graduated" | "transferred" | "withdrawn";
  photo?: string;
}

const studentSchema = new Schema<IStudent>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    admissionNumber: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    middleName: String,
    gender: {
      type: String,
      enum: ["male", "female"],
      required: true,
    },
    dateOfBirth: Date,
    classId: {
      type: Schema.Types.ObjectId,
      ref: "Class",
      required: true,
    },
    guardianIds: [{
      type: Schema.Types.ObjectId,
      ref: "Guardian",
    }],
    admissionDate: { type: Date, default: Date.now },
    status: {
      type: String,
      enum: ["active", "graduated", "transferred", "withdrawn"],
      default: "active",
    },
    photo: String,
  },
  { timestamps: true }
);

studentSchema.index(
  { schoolId: 1, admissionNumber: 1 },
  { unique: true }
);

studentSchema.index({ schoolId: 1, classId: 1, status: 1 });

export default mongoose.model<IStudent>("Student", studentSchema);
