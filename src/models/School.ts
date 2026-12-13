
import mongoose, { Schema, Document, Types } from "mongoose";

export interface ISchool extends Document {
  organizationId: Types.ObjectId;
  name: string;
  slug: string;
  code: string;
  email?: string;
  phone?: string;
  address?: string;
  logo?: string;
  primaryColor: string;
  isActive: boolean;
}

const schoolSchema = new Schema<ISchool>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    email: String,
    phone: String,
    address: String,
    logo: String,
    primaryColor: {
      type: String,
      default: "#6D28D9",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

schoolSchema.index(
  { organizationId: 1, slug: 1 },
  { unique: true }
);

schoolSchema.index(
  { organizationId: 1, code: 1 },
  { unique: true }
);

export default mongoose.model<ISchool>("School", schoolSchema);
