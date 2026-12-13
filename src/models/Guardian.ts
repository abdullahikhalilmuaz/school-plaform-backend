
import mongoose, { Schema, Document } from "mongoose";

export interface IGuardian extends Document {
  schoolId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  name: string;
  email?: string;
  phone: string;
  alternatePhone?: string;
  address?: string;
  occupation?: string;
  relationship?: string;
}

const guardianSchema = new Schema<IGuardian>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: undefined,
    },
    name: { type: String, required: true, trim: true },
    email: { type: String, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    alternatePhone: String,
    address: String,
    occupation: String,
    relationship: String,
  },
  { timestamps: true },
);

guardianSchema.index({ schoolId: 1, phone: 1 });
guardianSchema.index(
  { schoolId: 1, userId: 1 },
  { unique: true, sparse: true },
);

export default mongoose.model<IGuardian>("Guardian", guardianSchema);
