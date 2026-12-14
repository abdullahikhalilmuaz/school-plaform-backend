import "dotenv/config";
import mongoose from "mongoose";

import FeeStructure from "../models/FeeStructure";

const run = async () => {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) throw new Error("Set MONGODB_URI or MONGO_URI.");
  await mongoose.connect(uri);

  console.log("Database:", mongoose.connection.host, mongoose.connection.name);
  console.log(
    "Model has feeCategory:",
    Boolean(FeeStructure.schema.path("feeCategory")),
  );
  console.log(
    "Model has targetClassIds:",
    Boolean(FeeStructure.schema.path("targetClassIds")),
  );

  // Read the raw records, exactly as MongoDB holds them.
  const fees = await FeeStructure.collection.find().toArray();

  for (const fee of fees) {
    const ids = fee.targetClassIds || [];
    const classes = await mongoose.connection
      .collection("classes")
      .find({ _id: { $in: ids } })
      .toArray();

    console.log({
      name: fee.name,
      school: String(fee.schoolId),
      category: fee.feeCategory ?? "MISSING",
      savedIds: ids.length,
      classes: classes.map(
        (c) =>
          `${c.name} (active: ${c.isActive}, school: ${String(c.schoolId)})`,
      ),
    });
  }

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});