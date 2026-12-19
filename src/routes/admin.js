import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";
import { recomputeProductRating } from "./reviews.js";

const router = Router();

// Admin-only routes. verifyToken proves who you are (JWT),
// verifyAdmin then checks the CURRENT role in MongoDB.
// A buyer/seller token gets 403 here even if they call the API
// directly — the dashboard menu is never the security.
router.use(verifyToken, verifyAdmin);

// GET /api/admin/seller-applications
// Every user who ever applied, newest application first.
router.get("/seller-applications", async (req, res) => {
  try {
    const applications = await getDB()
      .collection("user")
      .find(
        { sellerApplication: { $exists: true } },
        {
          projection: {
            name: 1,
            email: 1,
            image: 1,
            role: 1,
            storeName: 1,
            sellerApplication: 1,
          },
        },
      )
      .sort({ "sellerApplication.appliedAt": -1 })
      .toArray();
    res.send(applications);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load seller applications" });
  }
});

// POST /api/admin/seller-applications/:userId/approve
// Approval is the ONLY way a buyer becomes a seller:
// role flips to seller and the store name moves onto the user.
router.post("/seller-applications/:userId/approve", async (req, res) => {
  try {
    const { userId } = req.params;
    if (!ObjectId.isValid(userId)) {
      return res.status(400).send({ message: "Invalid user id" });
    }

    const db = getDB();
    const applicant = await db
      .collection("user")
      .findOne({ _id: new ObjectId(userId) });

    if (!applicant?.sellerApplication) {
      return res.status(404).send({ message: "Application not found" });
    }
    if (applicant.sellerApplication.status !== "pending") {
      return res
        .status(400)
        .send({ message: "This application was already reviewed" });
    }

    await db.collection("user").updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          role: "seller",
          storeName: applicant.sellerApplication.storeName,
          storeDescription: applicant.sellerApplication.storeDescription,
          "sellerApplication.status": "approved",
          "sellerApplication.reviewedAt": new Date(),
        },
      },
    );

    res.send({ message: "Seller approved" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to approve seller" });
  }
});

// POST /api/admin/seller-applications/:userId/reject
// A reason is required so the buyer knows what to fix and can
// apply again from the Become a Seller page.
router.post("/seller-applications/:userId/reject", async (req, res) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;
    if (!ObjectId.isValid(userId)) {
      return res.status(400).send({ message: "Invalid user id" });
    }
    if (!reason?.trim()) {
      return res
        .status(400)
        .send({ message: "A rejection reason is required" });
    }

    const db = getDB();
    const applicant = await db
      .collection("user")
      .findOne({ _id: new ObjectId(userId) });

    if (!applicant?.sellerApplication) {
      return res.status(404).send({ message: "Application not found" });
    }
    if (applicant.sellerApplication.status !== "pending") {
      return res
        .status(400)
        .send({ message: "This application was already reviewed" });
    }

    await db.collection("user").updateOne(
      { _id: new ObjectId(userId) },
      {
        $set: {
          "sellerApplication.status": "rejected",
          "sellerApplication.rejectionReason": reason.trim(),
          "sellerApplication.reviewedAt": new Date(),
        },
      },
    );

    res.send({ message: "Application rejected" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to reject application" });
  }
});

// --- Step 8C: product management ---

// GET /api/admin/products?status=pending
// All products for review. fileKey is never sent to the browser.
router.get("/products", async (req, res) => {
  try {
    const { status = "" } = req.query;
    const query = ["pending", "approved", "rejected", "archived"].includes(status)
      ? { status }
      : {};
    const products = await getDB()
      .collection("products")
      .find(query, { projection: { fileKey: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(products);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load products" });
  }
});

// POST /api/admin/products/:id/approve
// Approval is what makes a pending product visible in Explore.
router.post("/products/:id/approve", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const result = await getDB().collection("products").updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { status: "approved", rejectionReason: "", updatedAt: new Date() } },
    );
    if (result.matchedCount === 0) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send({ message: "Product approved" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to approve product" });
  }
});

// POST /api/admin/products/:id/reject
// A reason is required — the seller sees it in My Products.
router.post("/products/:id/reject", async (req, res) => {
  try {
    const { reason } = req.body;
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    if (!reason?.trim()) {
      return res.status(400).send({ message: "A rejection reason is required" });
    }
    const result = await getDB().collection("products").updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { status: "rejected", rejectionReason: reason.trim(), updatedAt: new Date() } },
    );
    if (result.matchedCount === 0) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send({ message: "Product rejected" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to reject product" });
  }
});


// --- Step 9: admin overview, users, orders, payments ---

const round2 = (value) => Math.round(value * 100) / 100;

// GET /api/admin/overview
// Marketplace totals from real data with aggregation: users by
// role, products by status, paid revenue, monthly revenue for
// the chart, and pending work counts for the admin.
router.get("/overview", async (req, res) => {
  try {
    const db = getDB();

    const userStats = await db
      .collection("user")
      .aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }])
      .toArray();
    const users = { total: 0, buyer: 0, seller: 0, admin: 0 };
    userStats.forEach((row) => {
      users.total += row.count;
      if (row._id in users) users[row._id] = row.count;
    });

    const productStats = await db
      .collection("products")
      .aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }])
      .toArray();
    const products = { total: 0, approved: 0, pending: 0, rejected: 0, archived: 0 };
    productStats.forEach((row) => {
      products.total += row.count;
      if (row._id in products) products[row._id] = row.count;
    });

    const [orderStats] = await db
      .collection("orders")
      .aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            paidOrders: {
              $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
            },
            revenue: {
              $sum: {
                $cond: [{ $eq: ["$status", "paid"] }, "$total", 0],
              },
            },
          },
        },
      ])
      .toArray();

    const monthlyRevenue = await db
      .collection("orders")
      .aggregate([
        { $match: { status: "paid" } },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            orders: { $sum: 1 },
            revenue: { $sum: "$total" },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ])
      .toArray();

    const pendingApplications = await db
      .collection("user")
      .countDocuments({ "sellerApplication.status": "pending" });

    const revenue = orderStats?.revenue || 0;
    res.send({
      users,
      products,
      orders: {
        total: orderStats?.totalOrders || 0,
        paid: orderStats?.paidOrders || 0,
      },
      revenue: round2(revenue),
      platformCommission: round2(revenue * 0.1),
      pendingApplications,
      monthlyRevenue: monthlyRevenue.map((row) => ({
        year: row._id.year,
        month: row._id.month,
        orders: row.orders,
        revenue: round2(row.revenue),
      })),
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load admin overview" });
  }
});

// GET /api/admin/users?search=&role=
// User list with search and role filter. Only safe fields are
// sent — never password or session data.
router.get("/users", async (req, res) => {
  try {
    const { search = "", role = "" } = req.query;
    const query = {};
    if (["buyer", "seller", "admin"].includes(role)) query.role = role;
    if (search.trim()) {
      const pattern = { $regex: search.trim(), $options: "i" };
      query.$or = [{ name: pattern }, { email: pattern }, { storeName: pattern }];
    }
    const users = await getDB()
      .collection("user")
      .find(query, {
        projection: {
          name: 1, email: 1, image: 1, role: 1,
          isBlocked: 1, storeName: 1, createdAt: 1,
        },
      })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(users);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load users" });
  }
});

// Counts admins who can still sign in and manage the site.
// The last active admin must never be demoted or blocked,
// otherwise nobody could manage the marketplace.
async function activeAdminCount(db) {
  return db
    .collection("user")
    .countDocuments({ role: "admin", isBlocked: { $ne: true } });
}

// POST /api/admin/users/:id/role  { role }
// Change a user's role among the three allowed roles only.
router.post("/users/:id/role", async (req, res) => {
  try {
    const { role } = req.body;
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid user id" });
    }
    if (!["buyer", "seller", "admin"].includes(role)) {
      return res.status(400).send({ message: "Role must be buyer, seller or admin" });
    }

    // An admin must never change their own role - that could
    // lock the only admin out of the dashboard by accident.
    if (req.params.id === req.user.id) {
      return res.status(400).send({ message: "You cannot change your own role" });
    }

    const db = getDB();
    const target = await db
      .collection("user")
      .findOne({ _id: new ObjectId(req.params.id) });
    if (!target) {
      return res.status(404).send({ message: "User not found" });
    }

    const demotingAdmin =
      target.role === "admin" && role !== "admin" && target.isBlocked !== true;
    if (demotingAdmin && (await activeAdminCount(db)) <= 1) {
      return res
        .status(400)
        .send({ message: "Cannot demote the only active admin" });
    }

    await db
      .collection("user")
      .updateOne({ _id: new ObjectId(req.params.id) }, { $set: { role } });
    res.send({ message: `Role updated to ${role}` });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update role" });
  }
});

// POST /api/admin/users/:id/block  { blocked: true/false }
// Blocked users are rejected by verifyToken on every protected
// route, so they lose buying, selling and dashboard access.
router.post("/users/:id/block", async (req, res) => {
  try {
    const blocked = req.body.blocked === true;
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid user id" });
    }

    const db = getDB();
    const target = await db
      .collection("user")
      .findOne({ _id: new ObjectId(req.params.id) });
    if (!target) {
      return res.status(404).send({ message: "User not found" });
    }
    if (blocked && req.params.id === req.user.id) {
      return res.status(400).send({ message: "You cannot block yourself" });
    }
    if (
      blocked &&
      target.role === "admin" &&
      target.isBlocked !== true &&
      (await activeAdminCount(db)) <= 1
    ) {
      return res
        .status(400)
        .send({ message: "Cannot block the only active admin" });
    }

    await db
      .collection("user")
      .updateOne(
        { _id: new ObjectId(req.params.id) },
        { $set: { isBlocked: blocked } },
      );
    res.send({ message: blocked ? "User blocked" : "User unblocked" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update user" });
  }
});

// GET /api/admin/orders?search=&status=&page=&limit=
// Order list with search (buyer name/email, order id) and
// status filter. Admins can VIEW orders only — an order becomes
// paid solely through verified Stripe payment, never by hand.
router.get("/orders", async (req, res) => {
  try {
    const { search = "", status = "", page = 1, limit = 10 } = req.query;
    const query = {};
    if (["pending", "paid", "failed", "cancelled"].includes(status)) {
      query.status = status;
    }
    if (search.trim()) {
      const pattern = { $regex: search.trim(), $options: "i" };
      query.$or = [{ buyerName: pattern }, { buyerEmail: pattern }];
      if (ObjectId.isValid(search.trim())) {
        query.$or.push({ _id: new ObjectId(search.trim()) });
      }
    }
    // Backend pagination (challenge requirement: pagination
    // on at least 2 pages — Explore is the first, this is
    // the second). Same response shape as /api/products.
    const pageNumber = Math.max(1, Number(page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(limit) || 10));
    const collection = getDB().collection("orders");
    const total = await collection.countDocuments(query);
    const orders = await collection
      .find(query, { projection: { "items.fileKey": 0 } })
      .sort({ createdAt: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .toArray();
    res.send({
      orders,
      total,
      page: pageNumber,
      totalPages: Math.ceil(total / pageSize),
      pageSize,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load orders" });
  }
});

// GET /api/admin/payments?search=&status=
// Payment transactions with search (buyer email, transaction
// id) and status filter. Only gateway-safe fields are stored
// and sent — no card data ever touches our database.
router.get("/payments", async (req, res) => {
  try {
    const { search = "", status = "", page = 1, limit = 10 } = req.query;
    const query = {};
    if (["paid", "failed", "refunded"].includes(status)) query.status = status;
    if (search.trim()) {
      const pattern = { $regex: search.trim(), $options: "i" };
      query.$or = [
        { buyerEmail: pattern },
        { transactionId: pattern },
        { orderId: pattern },
      ];
    }
    const payments = await getDB()
      .collection("payments")
      .find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(payments);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load payments" });
  }
});


// --- Step 10: review management ---

// GET /api/admin/reviews — all reviews, search + status filter
router.get("/reviews", async (req, res) => {
  try {
    const { search = "", status = "", page = 1, limit = 10 } = req.query;
    const query = {};
    if (["active", "removed"].includes(status)) query.status = status;
    if (search.trim()) {
      const pattern = { $regex: search.trim(), $options: "i" };
      query.$or = [
        { productName: pattern },
        { buyerName: pattern },
        { comment: pattern },
      ];
    }
    const reviews = await getDB()
      .collection("reviews")
      .find(query)
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    res.send(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load reviews" });
  }
});

// POST /api/admin/reviews/:id/remove — moderation needs a reason.
// The review is marked "removed" (not deleted) so the record of
// why stays, and the product rating is recomputed without it.
router.post("/reviews/:id/remove", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid review id" });
    }
    const reason = String(req.body.reason || "").trim();
    if (reason.length < 5) {
      return res
        .status(400)
        .send({ message: "A moderation reason is required" });
    }
    const db = getDB();
    const review = await db
      .collection("reviews")
      .findOne({ _id: new ObjectId(req.params.id) });
    if (!review) {
      return res.status(404).send({ message: "Review not found" });
    }
    if (review.status === "removed") {
      return res.status(400).send({ message: "Review is already removed" });
    }
    await db.collection("reviews").updateOne(
      { _id: review._id },
      {
        $set: {
          status: "removed",
          moderationReason: reason,
          removedAt: new Date(),
          updatedAt: new Date(),
        },
      },
    );
    await recomputeProductRating(review.productId);
    res.send({ message: "Review removed" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to remove review" });
  }
});

export default router;
