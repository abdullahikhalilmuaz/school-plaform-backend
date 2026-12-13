import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import morgan from "morgan";

import connectDatabase from "./config/database";
import { initializeOrganization } from "./services/initializeOrganization";

import authRoutes from "./routes/authRoutes";
import managementRoutes from "./routes/managementRoutes";
import schoolRoutes from "./routes/schoolRoutes";
import academicRoutes from "./routes/academicRoutes";
import staffRoutes from "./routes/staffRoutes";
import financeRoutes from "./routes/financeRoutes";
import paymentRoutes from "./routes/paymentRoutes";
import attendanceRoutes from "./routes/attendanceRoutes";
import parentRoutes from "./routes/parentRoutes";
import { reconcileExpiredPaymentReservations } from "./services/paymentReservationService";

import { handlePaystackWebhook } from "./controllers/paymentController";

dotenv.config();

const app = express();

app.use(helmet());

app.use(
  cors({
    origin: process.env.CLIENT_URL,
    credentials: true,
  }),
);

// Paystack webhook must receive the original raw request body.
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  handlePaystackWebhook,
);

// General middleware
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(morgan("dev"));

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    success: true,
    message: "School Platform API",
    data: {
      api: "operational",
      database: "connected",
      environment: process.env.NODE_ENV,
      timestamp: new Date().toISOString(),
    },
  });
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/schools", schoolRoutes);
app.use("/api/management", managementRoutes);
app.use("/api/academic", academicRoutes);
app.use("/api/staff", staffRoutes);
app.use("/api/finance", financeRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/attendance", attendanceRoutes);
app.use("/api/parent", parentRoutes);

// Start server
const startServer = async () => {
  try {
    await connectDatabase();
    await initializeOrganization();

    // Reconcile expired Paystack reservations once during startup.
    try {
      await reconcileExpiredPaymentReservations();
    } catch (error) {
      console.error(
        "Initial payment reservation reconciliation failed:",
        error,
      );
    }

    // Continue reconciling expired reservations every 60 seconds,
    // but never let two runs overlap.
    let reconciliationRunning = false;

    setInterval(async () => {
      if (reconciliationRunning) {
        return;
      }

      reconciliationRunning = true;

      try {
        await reconcileExpiredPaymentReservations();
      } catch (error) {
        console.error(
          "Scheduled payment reservation reconciliation failed:",
          error,
        );
      } finally {
        reconciliationRunning = false;
      }
    }, 60_000);

    const PORT = process.env.PORT || 5000;

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Environment: ${process.env.NODE_ENV}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
};

startServer();
