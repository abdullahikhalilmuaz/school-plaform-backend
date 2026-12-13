
import mongoose, { Schema, Document, Types } from "mongoose";

export type UserRole =
  | "super_admin"
  | "school_admin"
  | "bursar"
  | "teacher"
  | "parent"
  | "student";

export interface IUser extends Document {
  organizationId: Types.ObjectId;
  schoolIds: Types.ObjectId[];
  name: string;
  email: string;
  password: string;
  role: UserRole;
  isActive: boolean;
  comparePassword(password: string): Promise<boolean>;
}

const userSchema = new Schema<IUser>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    schoolIds: [{
      type: Schema.Types.ObjectId,
      ref: "School",
    }],
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: [
        "super_admin",
        "school_admin",
        "bursar",
        "teacher",
        "parent",
        "student",
      ],
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

userSchema.index({ organizationId: 1, email: 1 }, { unique: true });

userSchema.methods.comparePassword = async function (
  password: string
): Promise<boolean> {
  const bcrypt = await import("bcryptjs");
  return bcrypt.compare(password, this.password);
};

export default mongoose.model<IUser>("User", userSchema);
