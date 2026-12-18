import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifySeller } from "../middleware/auth.js";

const router = Router();

// Seller-only routes. The seller id always comes from the
// verified token, never from the client, so a seller can only
// ever see their own products and sales.
router.use(verifyToken, verifySeller);

// GET /api/seller/overview
// Real numbers only, calculated with MongoDB aggregation:
// product counts by status, and sales from paid orders whose
// items belong to this seller. Platform commission is 10%,
// so the seller keeps 90% of every sale.
router.get("/overview", async (req, res) => {
  try {
    const db = getDB();

    const me = await db
      .collection("user")
      .findOne(
        { _id: new ObjectId(req.user.id) },
        { projection: { storeName: 1, storeDescription: 1 } },
      );

    const productStats = await db
      .collection("products")
      .aggregate([
        { $match: { sellerId: req.user.id } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray();

    const products = { total: 0, approved: 0, pending: 0, rejected: 0 };
    productStats.forEach((row) => {
      products.total += row.count;
      if (row._id in products) products[row._id] = row.count;
    });

    // Orders store items as an array; $unwind makes one row per
    // item so we can keep only this seller's items.
    const [sales] = await db
      .collection("orders")
      .aggregate([
        { $match: { status: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        {
          $group: {
            _id: null,
            totalSales: { $sum: 1 },
            grossEarnings: { $sum: "$items.price" },
          },
        },
      ])
      .toArray();

    const recentSales = await db
      .collection("orders")
      .aggregate([
        { $match: { status: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        { $sort: { createdAt: -1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 0,
            productName: "$items.name",
            price: "$items.price",
            createdAt: 1,
          },
        },
      ])
      .toArray();

    const gross = sales?.grossEarnings || 0;

    res.send({
      storeName: me?.storeName || "",
      storeDescription: me?.storeDescription || "",
      products,
      totalSales: sales?.totalSales || 0,
      grossEarnings: gross,
      netEarnings: Math.round(gross * 0.9 * 100) / 100,
      recentSales,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load seller overview" });
  }
});

export default router;
