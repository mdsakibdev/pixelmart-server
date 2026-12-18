import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifyBuyer } from "../middleware/auth.js";

const router = Router();

// Every buyer route needs a verified JWT and the buyer role.
// The buyer id always comes from the token, never from the client,
// so nobody can read another buyer's orders by changing an id.
router.use(verifyToken, verifyBuyer);

// GET /api/buyer/overview
// Dashboard numbers from the buyer's own paid orders, calculated
// with a MongoDB aggregation instead of fetching everything.
router.get("/overview", async (req, res) => {
  try {
    const db = getDB();
    const [stats] = await db
      .collection("orders")
      .aggregate([
        { $match: { buyerId: req.user.id, status: "paid" } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalSpent: { $sum: "$total" },
            totalProducts: { $sum: { $size: "$items" } },
          },
        },
      ])
      .toArray();

    const recentOrders = await db
      .collection("orders")
      .find({ buyerId: req.user.id, status: "paid" })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    res.send({
      totalOrders: stats?.totalOrders || 0,
      totalSpent: stats?.totalSpent || 0,
      totalProducts: stats?.totalProducts || 0,
      recentOrders,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load overview" });
  }
});

// GET /api/buyer/purchases
// All paid orders of this buyer, newest first.
router.get("/purchases", async (req, res) => {
  try {
    const orders = await getDB()
      .collection("orders")
      .find({ buyerId: req.user.id, status: "paid" })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(orders);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load purchases" });
  }
});

// GET /api/buyer/download/:orderId/:productId
// Secure download: only the buyer who paid for this product gets
// the file. Seed products have no real file yet, so we generate a
// license file; seller-uploaded files will replace this later.
router.get("/download/:orderId/:productId", async (req, res) => {
  try {
    const { orderId, productId } = req.params;
    if (!ObjectId.isValid(orderId)) {
      return res.status(400).send({ message: "Invalid order id" });
    }
    const order = await getDB()
      .collection("orders")
      .findOne({ _id: new ObjectId(orderId) });

    if (!order || order.buyerId !== req.user.id || order.status !== "paid") {
      return res.status(403).send({ message: "You do not own this product" });
    }
    const item = order.items.find((entry) => entry.productId === productId);
    if (!item) {
      return res.status(404).send({ message: "Product not in this order" });
    }

    const content = [
      "PixelMart License",
      "=================",
      `Product: ${item.name}`,
      `Buyer: ${req.user.name} (${req.user.email})`,
      `Order: ${order._id}`,
      `Purchased: ${new Date(order.createdAt).toDateString()}`,
      "",
      "Thank you for your purchase on PixelMart.",
    ].join("\n");

    res.setHeader("Content-Type", "text/plain");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${item.name.replace(/[^a-z0-9]+/gi, "-")}-license.txt"`,
    );
    res.send(content);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Download failed" });
  }
});

export default router;
