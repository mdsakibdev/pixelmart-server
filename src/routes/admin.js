import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifyAdmin } from "../middleware/auth.js";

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

export default router;
