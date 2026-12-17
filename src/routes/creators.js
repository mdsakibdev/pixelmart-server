import { Router } from "express";
import { getDB } from "../config/db.js";

const router = Router();

// GET /api/creators — featured creators from real product data.
//
// Why aggregation? Each product document knows its seller, but no
// document says "Arif has 4 products and 320 sales". Aggregation
// groups all approved products by seller inside MongoDB and counts
// them there, so the browser never downloads every product just to
// do this maths. This is the Doc's aggregation challenge in action.
router.get("/", async (req, res) => {
  try {
    const creators = await getDB()
      .collection("products")
      .aggregate([
        // Only approved products count as published.
        { $match: { status: "approved" } },
        // One group per seller: count products, add up sales,
        // average the ratings.
        {
          $group: {
            _id: "$sellerId",
            sellerName: { $first: "$sellerName" },
            sellerImage: { $first: "$sellerImage" },
            productCount: { $sum: 1 },
            totalSales: { $sum: "$totalSales" },
            averageRating: { $avg: "$rating" },
          },
        },
        // Best-selling creators first.
        { $sort: { totalSales: -1 } },
        { $limit: 3 },
        // Rename _id to sellerId so the frontend reads it clearly.
        {
          $project: {
            _id: 0,
            sellerId: "$_id",
            sellerName: 1,
            sellerImage: 1,
            productCount: 1,
            totalSales: 1,
            averageRating: { $round: ["$averageRating", 1] },
          },
        },
      ])
      .toArray();

    res.send(creators);
  } catch (error) {
    res.status(500).send({ message: "Failed to load creators" });
  }
});

export default router;
