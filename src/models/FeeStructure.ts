import mongoose, { Schema, Document } from "mongoose";

export interface IFeeStructure extends Document {
  schoolId: mongoose.Types.ObjectId;
  name: string;
  level: string;
  feeCategory: string;
  targetClassIds: mongoose.Types.ObjectId[];
  academicSession: string;
  term: string;
  items: {
    title: string;
    amount: number;
    required: boolean;
  }[];
  allowInstallments: boolean;
  isActive: boolean;
}

const feeStructureSchema = new Schema<IFeeStructure>(
  {
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: "School",
      required: true,
      index: true,
    },

    name: {
      type: String,
      required: true,
      trim: true,
    },

    level: {
      type: String,
      required: true,
      trim: true,
    },

    feeCategory: {
      type: String,
      required: true,
      trim: true,
    },

    targetClassIds: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: "Class",
        },
      ],
      required: true,
      validate: {
        validator: (value: mongoose.Types.ObjectId[]) =>
          Array.isArray(value) && value.length > 0,
        message: "At least one target class is required.",
      },
    },

    academicSession: {
      type: String,
      required: true,
      trim: true,
    },

    term: {
      type: String,
      required: true,
      trim: true,
    },

    items: [
      {
        title: {
          type: String,
          required: true,
          trim: true,
        },
        amount: {
          type: Number,
          required: true,
          min: 0,
          validate: {
            validator: Number.isSafeInteger,
            message: "Fee amounts must be safe whole numbers in kobo.",
          },
        },
        required: {
          type: Boolean,
          default: true,
        },
      },
    ],

    allowInstallments: {
      type: Boolean,
      default: false,
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true },
);

feeStructureSchema.index({
  schoolId: 1,
  academicSession: 1,
  term: 1,
  feeCategory: 1,
});

feeStructureSchema.index({
  schoolId: 1,
  targetClassIds: 1,
  academicSession: 1,
  term: 1,
});

export default mongoose.model<IFeeStructure>(
  "FeeStructure",
  feeStructureSchema,
);
