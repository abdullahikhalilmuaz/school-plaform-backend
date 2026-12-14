import "dotenv/config";
import mongoose from "mongoose";

import Class from "../models/Class";
import FeeStructure from "../models/FeeStructure";
import { getFeeCategory } from "../utils/feeCategory";

const apply = process.argv.includes("--apply");

const clean = (value: string) =>
  value
    .toLowerCase()
    .replace(/\bss(?=\s*\d)/g, "sss")
    .replace(/\s+/g, " ");

const run = async () => {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error("Set MONGODB_URI or MONGO_URI.");
  await mongoose.connect(uri);

  for (const fee of await FeeStructure.find().lean()) {
    const classes = await Class.find({
      schoolId: fee.schoolId,
      isActive: true,
    }).lean();

    const saved = (fee.targetClassIds || []).map(String);
    const valid = classes.filter((c) => saved.includes(String(c._id)));
    if (valid.length > 0) continue; // this one is fine

    // Use the saved category first, then the fee name.
    const categories = [
      ...new Set(
        classes
          .map((c) => getFeeCategory(c.name))
          .filter((c): c is string => Boolean(c)),
      ),
    ];
    const text = clean(fee.feeCategory || fee.name);
    const found = categories.filter((category) =>
      new RegExp(`\\b${clean(category)}(?!\\d)`).test(text),
    );

    console.log(`\nBROKEN: "${fee.name}" (${fee.term})`);
    console.log(`  saved category: ${fee.feeCategory || "none"}`);
    console.log(`  old or invalid class IDs: ${saved.length}`);

    if (found.length !== 1) {
      console.log(
        `  MANUAL FIX. Active classes: ${classes.map((c) => c.name).join(", ")}`,
      );
      continue;
    }

    const targets = classes.filter((c) => getFeeCategory(c.name) === found[0]);
    console.log(
      `  ${apply ? "FIXING" : "WOULD FIX"}: ${targets.map((c) => c.name).join(", ")}`,
    );

    if (apply) {
      await FeeStructure.updateOne(
        { _id: fee._id },
        {
          $set: {
            feeCategory: found[0],
            level: targets[0].level,
            targetClassIds: targets.map((c) => c._id),
          },
        },
      );
    }
  }

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
