import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/auth.js";

const router = Router();

// Seller application lives inside the user document (no extra
// collection). Only a logged-in buyer can apply; approval is done
// by an admin later, which flips the role to seller.
router.use(verifyToken);

// GET /api/sellers/status — my application state
router.get("/status", async (req, res) => {
  try {
    const user = await getDB()
      .collection("user")
      .findOne(
        { _id: new ObjectId(req.user.id) },
        { projection: { role: 1, sellerApplication: 1, storeName: 1 } },
      );
    res.send({
      role: user?.role || "buyer",
      application: user?.sellerApplication || null,
      storeName: user?.storeName || null,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load seller status" });
  }
});

// POST /api/sellers/apply — submit store application
router.post("/apply", async (req, res) => {
  try {
    if (req.user.role === "seller") {
      return res.status(400).send({ message: "You are already a seller" });
    }
    if (req.user.role === "admin") {
      return res.status(400).send({ message: "Admins cannot apply as seller" });
    }

    const { storeName, storeDescription, portfolioUrl, experience } = req.body;
    if (!storeName?.trim() || !storeDescription?.trim()) {
      return res
        .status(400)
        .send({ message: "Store name and description are required" });
    }
    if (storeDescription.trim().length < 30) {
      return res
        .status(400)
        .send({ message: "Store description must be at least 30 characters" });
    }

    const db = getDB();
    const me = await db
      .collection("user")
      .findOne({ _id: new ObjectId(req.user.id) });
    if (me?.sellerApplication?.status === "pending") {
      return res
        .status(400)
        .send({ message: "Your application is already pending review" });
    }

    // Store names must be unique so buyers are not confused.
    const taken = await db.collection("user").findOne({
      _id: { $ne: new ObjectId(req.user.id) },
      $or: [
        { storeName: storeName.trim() },
        { "sellerApplication.storeName": storeName.trim() },
      ],
    });
    if (taken) {
      return res
        .status(400)
        .send({ message: "This store name is already taken" });
    }

    const application = {
      storeName: storeName.trim(),
      storeDescription: storeDescription.trim(),
      portfolioUrl: portfolioUrl?.trim() || "",
      experience: experience?.trim() || "",
      status: "pending",
      appliedAt: new Date(),
    };

    await db
      .collection("user")
      .updateOne(
        { _id: new ObjectId(req.user.id) },
        { $set: { sellerApplication: application } },
      );

    res.send({ message: "Application submitted", application });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to submit application" });
  }
});

export default router;
