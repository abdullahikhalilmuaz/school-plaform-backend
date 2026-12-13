
import mongoose, { Schema, Document } from "mongoose";

export interface IClassSubject extends Document {
  schoolId: mongoose.Types.ObjectId;
  classId: mongoose.Types.ObjectId;
  subjectId: mongoose.Types.ObjectId;
  academicSessionId: mongoose.Types.ObjectId;
  teacherId?: mongoose.Types.ObjectId;
  isActive: boolean;
}

const classSubjectSchema = new Schema<IClassSubject>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
    },
    classId: {
      type: Schema.Types.ObjectId,
      ref: "Class",
      required: true,
    },
    subjectId: {
      type: Schema.Types.ObjectId,
      ref: "Subject",
      required: true,
    },
    academicSessionId: {
      type: Schema.Types.ObjectId,
      ref: "AcademicSession",
      required: true,
    },
    teacherId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

classSubjectSchema.index(
  { schoolId: 1, classId: 1, subjectId: 1, academicSessionId: 1 },
  { unique: true }
);

export default mongoose.model<IClassSubject>(
  "ClassSubject",
  classSubjectSchema
);
