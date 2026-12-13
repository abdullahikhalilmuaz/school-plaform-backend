import { Request, Response } from "express";
import mongoose, { PipelineStage } from "mongoose";

import Payment from "../models/Payment";
import StudentInvoice from "../models/StudentInvoice";

const getSchoolId = (res: Response) =>
  new mongoose.Types.ObjectId(String(res.locals.schoolId));

const getString = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

const getPositiveInt = (value: unknown, fallback: number, max: number) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, max)
    : fallback;
};

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const getDateRange = (fromValue: unknown, toValue: unknown) => {
  const from = getString(fromValue);
  const to = getString(toValue);

  const range: { $gte?: Date; $lte?: Date } = {};

  if (from) {
    const date = new Date(`${from}T00:00:00.000Z`);
    if (!Number.isNaN(date.getTime())) range.$gte = date;
  }

  if (to) {
    const date = new Date(`${to}T23:59:59.999Z`);
    if (!Number.isNaN(date.getTime())) range.$lte = date;
  }

  return Object.keys(range).length ? range : null;
};

const invoiceFilters = (req: Request) => {
  const filters: Record<string, any> = {};

  const academicSession = getString(req.query.academicSession);
  const term = getString(req.query.term);

  if (academicSession) filters.academicSession = academicSession;
  if (term) filters.term = term;

  const dateRange = getDateRange(req.query.from, req.query.to);
  if (dateRange) filters.createdAt = dateRange;

  return filters;
};

const paymentDateMatch = (req: Request) => {
  const dateRange = getDateRange(req.query.from, req.query.to);
  if (!dateRange) return null;

  return {
    $expr: {
      $and: [
        ...(dateRange.$gte
          ? [{ $gte: [{ $ifNull: ["$paidAt", "$createdAt"] }, dateRange.$gte] }]
          : []),
        ...(dateRange.$lte
          ? [{ $lte: [{ $ifNull: ["$paidAt", "$createdAt"] }, dateRange.$lte] }]
          : []),
      ],
    },
  };
};

const paymentInvoiceLookup: PipelineStage[] = [
  {
    $lookup: {
      from: "studentinvoices",
      localField: "invoiceId",
      foreignField: "_id",
      as: "invoice",
    },
  },
  { $unwind: "$invoice" },
];

const paymentInvoiceFilterStages = (req: Request): PipelineStage[] => {
  const filters: Record<string, any> = {};

  const academicSession = getString(req.query.academicSession);
  const term = getString(req.query.term);

  if (academicSession) filters["invoice.academicSession"] = academicSession;
  if (term) filters["invoice.term"] = term;

  const dateMatch = paymentDateMatch(req);

  return [
    ...(Object.keys(filters).length
      ? [{ $match: filters } as PipelineStage]
      : []),
    ...(dateMatch ? [{ $match: dateMatch } as PipelineStage] : []),
  ];
};

/**
 * Finance dashboard:
 * - total billed
 * - total paid on invoices
 * - total collected
 * - outstanding
 * - successful/pending/failed transaction counts
 * - monthly collection trend
 */
export const getFinanceOverview = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const invoiceMatch = {
      schoolId,
      status: { $ne: "cancelled" },
      ...invoiceFilters(req),
    };

    const [invoiceSummary, paymentSummary, monthlyTrend] = await Promise.all([
      StudentInvoice.aggregate([
        { $match: invoiceMatch },
        {
          $group: {
            _id: null,
            totalBilled: { $sum: "$totalAmount" },
            totalPaidOnInvoices: { $sum: "$amountPaid" },
            outstanding: { $sum: "$balance" },
            invoiceCount: { $sum: 1 },
            paidInvoices: {
              $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
            },
            unpaidInvoices: {
              $sum: {
                $cond: [{ $gt: ["$balance", 0] }, 1, 0],
              },
            },
          },
        },
      ]),

      Payment.aggregate([
        { $match: { schoolId } },
        ...paymentInvoiceLookup,
        ...paymentInvoiceFilterStages(req),
        {
          $group: {
            _id: "$status",
            amount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
      ]),

      Payment.aggregate([
        { $match: { schoolId, status: "successful" } },
        ...paymentInvoiceLookup,
        ...paymentInvoiceFilterStages(req),
        {
          $addFields: {
            effectiveDate: { $ifNull: ["$paidAt", "$createdAt"] },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: "$effectiveDate",
                timezone: "Africa/Lagos",
              },
            },
            amount: { $sum: "$amount" },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 12 },
      ]),
    ]);

    const invoice = invoiceSummary[0] || {
      totalBilled: 0,
      totalPaidOnInvoices: 0,
      outstanding: 0,
      invoiceCount: 0,
      paidInvoices: 0,
      unpaidInvoices: 0,
    };

    const paymentTotals = {
      collected: 0,
      successfulCount: 0,
      pendingCount: 0,
      failedCount: 0,
      abandonedCount: 0,
    };

    for (const item of paymentSummary) {
      if (item._id === "successful") {
        paymentTotals.collected = item.amount;
        paymentTotals.successfulCount = item.count;
      } else if (item._id === "pending") {
        paymentTotals.pendingCount = item.count;
      } else if (item._id === "failed") {
        paymentTotals.failedCount = item.count;
      } else if (item._id === "abandoned") {
        paymentTotals.abandonedCount = item.count;
      }
    }

    return res.json({
      overview: {
        totalBilled: invoice.totalBilled,
        totalPaidOnInvoices: invoice.totalPaidOnInvoices,
        totalCollected: paymentTotals.collected,
        outstanding: invoice.outstanding,
        invoiceCount: invoice.invoiceCount,
        paidInvoices: invoice.paidInvoices,
        unpaidInvoices: invoice.unpaidInvoices,
        successfulPayments: paymentTotals.successfulCount,
        pendingPayments: paymentTotals.pendingCount,
        failedPayments: paymentTotals.failedCount,
        abandonedPayments: paymentTotals.abandonedCount,
      },
      monthlyTrend: monthlyTrend.map((item) => ({
        month: item._id,
        amount: item.amount,
        count: item.count,
      })),
    });
  } catch (error) {
    console.error("Finance overview error:", error);
    return res.status(500).json({
      message: "Unable to load finance overview.",
    });
  }
};

/**
 * Searchable payment transaction history.
 */
export const getPaymentTransactions = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const page = getPositiveInt(req.query.page, 1, 100000);
    const limit = getPositiveInt(req.query.limit, 20, 100);
    const skip = (page - 1) * limit;

    const match: Record<string, any> = { schoolId };

    const status = getString(req.query.status);
    const allowedStatuses = ["pending", "successful", "failed", "abandoned"];

    if (status && allowedStatuses.includes(status)) {
      match.status = status;
    }

    const gateway = getString(req.query.gateway);
    if (gateway === "paystack" || gateway === "manual") {
      match.gateway = gateway;
    }

    const method = getString(req.query.method);
    if (method) {
      if (method === "paystack") {
        match.gateway = "paystack";
      } else {
        match.paymentMethod = method;
      }
    }

    const pipeline: PipelineStage[] = [
      { $match: match },
      ...paymentInvoiceLookup,
      {
        $lookup: {
          from: "students",
          localField: "studentId",
          foreignField: "_id",
          as: "student",
        },
      },
      {
        $unwind: {
          path: "$student",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "classes",
          localField: "invoice.classId",
          foreignField: "_id",
          as: "class",
        },
      },
      {
        $unwind: {
          path: "$class",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "initiatedBy",
          foreignField: "_id",
          as: "initiator",
        },
      },
      {
        $unwind: {
          path: "$initiator",
          preserveNullAndEmptyArrays: true,
        },
      },
    ];

    const search = getString(req.query.search);

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");

      pipeline.push({
        $match: {
          $or: [
            { reference: regex },
            { receiptNumber: regex },
            { gatewayTransactionId: regex },
            { "student.firstName": regex },
            { "student.lastName": regex },
            { "student.admissionNumber": regex },
            { "invoice.invoiceNumber": regex },
          ],
        },
      });
    }

    const dateRange = paymentDateMatch(req);
    if (dateRange) pipeline.push({ $match: dateRange });

    const academicSession = getString(req.query.academicSession);
    const term = getString(req.query.term);

    if (academicSession) {
      pipeline.push({
        $match: { "invoice.academicSession": academicSession },
      });
    }

    if (term) {
      pipeline.push({ $match: { "invoice.term": term } });
    }

    const countPipeline = [...pipeline, { $count: "total" } as PipelineStage];

    const summaryPipeline: PipelineStage[] = [
      ...pipeline,
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
          amount: { $sum: "$amount" },
        },
      },
      { $sort: { _id: 1 } },
    ];

    const dataPipeline: PipelineStage[] = [
      ...pipeline,
      { $sort: { createdAt: -1 } },
      { $skip: skip },
      { $limit: limit },
      {
        $project: {
          _id: 1,
          reference: 1,
          gateway: 1,
          paymentMethod: 1,
          amount: 1,
          currency: 1,
          status: 1,
          channel: 1,
          gatewayTransactionId: 1,
          receiptNumber: 1,
          notes: 1,
          paidAt: 1,
          createdAt: 1,
          student: {
            _id: "$student._id",
            firstName: "$student.firstName",
            lastName: "$student.lastName",
            admissionNumber: "$student.admissionNumber",
          },
          invoice: {
            _id: "$invoice._id",
            invoiceNumber: "$invoice.invoiceNumber",
            academicSession: "$invoice.academicSession",
            term: "$invoice.term",
          },
          class: {
            _id: "$class._id",
            name: "$class.name",
            level: "$class.level",
            arm: "$class.arm",
          },
          initiatedBy: {
            _id: "$initiator._id",
            name: "$initiator.name",
            email: "$initiator.email",
          },
        },
      },
    ];

    const [rows, countResult, summaryResult] = await Promise.all([
      Payment.aggregate(dataPipeline),
      Payment.aggregate(countPipeline),
      Payment.aggregate(summaryPipeline),
    ]);

    const total = countResult[0]?.total || 0;

    return res.json({
      payments: rows,
      summary: summaryResult.map((item) => ({
        status: item._id,
        count: item.count,
        amount: item.amount,
      })),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Payment transactions error:", error);
    return res.status(500).json({
      message: "Unable to retrieve payment transactions.",
    });
  }
};

/**
 * Outstanding invoices and arrears by student/class.
 */
export const getOutstandingFees = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);
    const page = getPositiveInt(req.query.page, 1, 100000);
    const limit = getPositiveInt(req.query.limit, 20, 100);
    const skip = (page - 1) * limit;

    const match: Record<string, any> = {
      schoolId,
      balance: { $gt: 0 },
      status: { $ne: "cancelled" },
      ...invoiceFilters(req),
    };

    const classId = getString(req.query.classId);
    if (classId && mongoose.Types.ObjectId.isValid(classId)) {
      match.classId = new mongoose.Types.ObjectId(classId);
    }

    const pipeline: PipelineStage[] = [
      { $match: match },
      {
        $lookup: {
          from: "students",
          localField: "studentId",
          foreignField: "_id",
          as: "student",
        },
      },
      { $unwind: "$student" },
      {
        $lookup: {
          from: "classes",
          localField: "classId",
          foreignField: "_id",
          as: "class",
        },
      },
      {
        $unwind: {
          path: "$class",
          preserveNullAndEmptyArrays: true,
        },
      },
    ];

    const search = getString(req.query.search);
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      pipeline.push({
        $match: {
          $or: [
            { "student.firstName": regex },
            { "student.lastName": regex },
            { "student.admissionNumber": regex },
            { invoiceNumber: regex },
            { "class.name": regex },
          ],
        },
      });
    }

    const countPipeline = [...pipeline, { $count: "total" } as PipelineStage];

    const summaryPipeline: PipelineStage[] = [
      ...pipeline,
      {
        $group: {
          _id: null,
          totalOutstanding: { $sum: "$balance" },
          totalBilled: { $sum: "$totalAmount" },
          totalCollected: { $sum: "$amountPaid" },
          totalInvoices: { $sum: 1 },
          students: { $addToSet: "$studentId" },
        },
      },
      {
        $project: {
          _id: 0,
          totalOutstanding: 1,
          totalBilled: 1,
          totalCollected: 1,
          totalInvoices: 1,
          studentCount: { $size: "$students" },
        },
      },
    ];

    const classBreakdownPipeline: PipelineStage[] = [
      ...pipeline,
      {
        $group: {
          _id: "$classId",
          outstanding: { $sum: "$balance" },
          invoiceCount: { $sum: 1 },
        },
      },
      {
        $lookup: {
          from: "classes",
          localField: "_id",
          foreignField: "_id",
          as: "class",
        },
      },
      { $unwind: { path: "$class", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          classId: "$_id",
          className: "$class.name",
          level: "$class.level",
          arm: "$class.arm",
          outstanding: 1,
          invoiceCount: 1,
        },
      },
      { $sort: { outstanding: -1 } },
    ];

    const rowsPipeline: PipelineStage[] = [
      ...pipeline,
      { $sort: { balance: -1, createdAt: -1 } },
      { $skip: skip },
      { $limit: limit },
      {
        $project: {
          _id: 1,
          invoiceNumber: 1,
          academicSession: 1,
          term: 1,
          totalAmount: 1,
          amountPaid: 1,
          balance: 1,
          dueDate: 1,
          status: 1,
          student: {
            _id: "$student._id",
            firstName: "$student.firstName",
            lastName: "$student.lastName",
            admissionNumber: "$student.admissionNumber",
          },
          class: {
            _id: "$class._id",
            name: "$class.name",
            level: "$class.level",
            arm: "$class.arm",
          },
        },
      },
    ];

    const [rows, countResult, summaryResult, classBreakdown] =
      await Promise.all([
        StudentInvoice.aggregate(rowsPipeline),
        StudentInvoice.aggregate(countPipeline),
        StudentInvoice.aggregate(summaryPipeline),
        StudentInvoice.aggregate(classBreakdownPipeline),
      ]);

    const total = countResult[0]?.total || 0;
    const summary = summaryResult[0] || {
      totalOutstanding: 0,
      totalBilled: 0,
      totalCollected: 0,
      totalInvoices: 0,
      studentCount: 0,
    };

    return res.json({
      summary,
      classBreakdown,
      invoices: rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Outstanding fees error:", error);
    return res.status(500).json({
      message: "Unable to retrieve outstanding fees.",
    });
  }
};

/**
 * Successful collections grouped by session, term and payment method.
 */
export const getCollectionReports = async (req: Request, res: Response) => {
  try {
    const schoolId = getSchoolId(res);

    const pipeline: PipelineStage[] = [
      {
        $match: {
          schoolId,
          status: "successful",
        },
      },
      ...paymentInvoiceLookup,
      ...paymentInvoiceFilterStages(req),
      {
        $addFields: {
          reportMethod: {
            $cond: [
              { $eq: ["$gateway", "manual"] },
              { $ifNull: ["$paymentMethod", "other"] },
              { $ifNull: ["$channel", "paystack"] },
            ],
          },
          effectiveDate: { $ifNull: ["$paidAt", "$createdAt"] },
        },
      },
      {
        $facet: {
          bySession: [
            {
              $group: {
                _id: "$invoice.academicSession",
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
          byTerm: [
            {
              $group: {
                _id: {
                  session: "$invoice.academicSession",
                  term: "$invoice.term",
                },
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { "_id.session": 1, "_id.term": 1 } },
          ],
          byMethod: [
            {
              $group: {
                _id: "$reportMethod",
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { amount: -1 } },
          ],
          byMonth: [
            {
              $group: {
                _id: {
                  year: { $year: "$effectiveDate" },
                  month: { $month: "$effectiveDate" },
                },
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { "_id.year": 1, "_id.month": 1 } },
          ],
          totals: [
            {
              $group: {
                _id: null,
                amount: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ];

    const result = await Payment.aggregate(pipeline);
    const report = result[0] || {
      bySession: [],
      byTerm: [],
      byMethod: [],
      byMonth: [],
      totals: [],
    };

    return res.json({
      totalCollected: report.totals[0]?.amount || 0,
      successfulTransactions: report.totals[0]?.count || 0,
      bySession: report.bySession,
      byTerm: report.byTerm,
      byMethod: report.byMethod,
      byMonth: report.byMonth.map(
        (item: {
          _id: { year: number; month: number };
          amount: number;
          count: number;
        }) => ({
          year: item._id.year,
          month: item._id.month,
          amount: item.amount,
          count: item.count,
        }),
      ),
    });
  } catch (error) {
    console.error("Collection reports error:", error);
    return res.status(500).json({
      message: "Unable to generate collection reports.",
    });
  }
};
