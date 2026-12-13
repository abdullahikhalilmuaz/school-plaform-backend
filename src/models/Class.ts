
import mongoose, { Schema, Document } from "mongoose";

export interface IClass extends Document {
  schoolId: mongoose.Types.ObjectId;
  name: string;
  level: string;
  arm: string;
  classTeacher?: mongoose.Types.ObjectId;
  capacity: number;
  isActive: boolean;
}

const classSchema = new Schema<IClass>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    name: { type: String, required: true, trim: true },
    level: { type: String, required: true, trim: true },
    arm: { type: String, default: "A", uppercase: true },
    classTeacher: { type: Schema.Types.ObjectId, ref: "User" },
    capacity: { type: Number, default: 40, min: 1 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

classSchema.index(
  { schoolId: 1, level: 1, arm: 1 },
  { unique: true }
);

export default mongoose.model<IClass>("Class", classSchema);
