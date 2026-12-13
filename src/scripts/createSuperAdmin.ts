
import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";

import connectDatabase from "../config/database";
import Organization from "../models/Organization";
import School from "../models/School";
import User from "../models/User";

const createSuperAdmin = async () => {
  try {
    const name = process.env.SUPER_ADMIN_NAME;
    const email = process.env.SUPER_ADMIN_EMAIL?.toLowerCase().trim();
    const password = process.env.SUPER_ADMIN_PASSWORD;

    if (!name || !email || !password || password.length < 12) {
      throw new Error(
        "Provide SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL and a password of at least 12 characters."
      );
    }

    await connectDatabase();

    const organization = await Organization.findOne({
      slug: "great-achievers-group",
    });

    if (!organization) {
      throw new Error("Organization not found. Start the API first.");
    }

    const schools = await School.find({
      organizationId: organization._id,
      slug: {
        $in: ["daura-great-achievers", "zango-great-achievers"],
      },
    });

    if (schools.length !== 2) {
      throw new Error("Both Daura and Zango schools must exist first.");
    }

    const existingAdmin = await User.findOne({
      organizationId: organization._id,
      email,
    });

    if (existingAdmin) {
      throw new Error("An account with this email already exists.");
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    await User.create({
      organizationId: organization._id,
      schoolIds: schools.map((school) => school._id),
      name,
      email,
      password: hashedPassword,
      role: "super_admin",
      isActive: true,
    });

    console.log("Super Admin created successfully.");
    console.log(`Email: ${email}`);
    console.log("Access: Daura and Zango");
  } catch (error) {
    console.error("Super Admin setup failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

createSuperAdmin();
