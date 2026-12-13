import mongoose, { Schema, Document, Types } from "mongoose";

export type StaffCategory = "teaching" | "non_teaching";
export type StaffStatus =
  | "active"
  | "on_leave"
  | "suspended"
  | "terminated";

export interface IStaff extends Document {
  schoolId: Types.ObjectId;
  userId: Types.ObjectId;
  staffNumber: string;
  category: StaffCategory;
  designation: string;
  department?: string;
  phone: string;
  gender?: "male" | "female";
  dateOfBirth?: Date;
  address?: string;
  qualification?: string;
  specialization?: string;
  employmentType: "permanent" | "contract" | "temporary";
  employmentDate?: Date;
  status: StaffStatus;
}

const staffSchema = new Schema<IStaff>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    staffNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
    },
    category: {
      type: String,
      enum: ["teaching", "non_teaching"],
      required: true,
    },
    designation: {
      type: String,
      required: true,
      trim: true,
    },
    department: { type: String, trim: true },
    phone: { type: String, required: true, trim: true },
    gender: {
      type: String,
      enum: ["male", "female"],
    },
    dateOfBirth: Date,
    address: { type: String, trim: true },
    qualification: { type: String, trim: true },
    specialization: { type: String, trim: true },
    employmentType: {
      type: String,
      enum: ["permanent", "contract", "temporary"],
      default: "permanent",
    },
    employmentDate: Date,
    status: {
      type: String,
      enum: ["active", "on_leave", "suspended", "terminated"],
      default: "active",
    },
  },
  { timestamps: true }
);

staffSchema.index({ schoolId: 1, staffNumber: 1 }, { unique: true });
staffSchema.index({ schoolId: 1, userId: 1 }, { unique: true });
staffSchema.index({ schoolId: 1, category: 1, status: 1 });

export default mongoose.model<IStaff>("Staff", staffSchema);