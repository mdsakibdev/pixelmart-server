import { Router } from "express";
import { getDB } from "../config/db.js";

const router = Router();

// GET /api/categories — all product categories
router.get("/", async (req, res) => {
  try {
    const categories = await getDB()
      .collection("categories")
      .find({})
      .sort({ name: 1 })
      .toArray();
    res.send(categories);
  } catch (error) {
    res.status(500).send({ message: "Failed to load categories" });
  }
});

export default router;
