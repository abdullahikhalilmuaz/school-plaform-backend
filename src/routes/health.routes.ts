
import { Router, Request, Response } from "express";
import mongoose from "mongoose";

const router = Router();

router.get("/", (_req: Request, res: Response) => {
  const databaseConnected = mongoose.connection.readyState === 1;

  res.status(databaseConnected ? 200 : 503).json({
    success: databaseConnected,
    message: "School Platform API",
    data: {
      api: "operational",
      database: databaseConnected ? "connected" : "disconnected",
      environment: process.env.NODE_ENV
    },
    timestamp: new Date().toISOString()
  });
});

export default router;
