import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifySeller } from "../middleware/auth.js";

const router = Router();

// Verified-purchaser reviews. The reviews collection is the sixth
// and last collection. Rules enforced here on the server:
// - only a buyer with a PAID order containing the product can review
// - one review per buyer per product (edit instead of posting again)
// - a seller can never review their own product
// - identity always comes from the JWT, never from the client
// Product rating/reviewCount are recomputed from ACTIVE reviews
// with aggregation after every create/update/delete/remove.

// Recompute one product's rating from its real reviews only.
// Seed products start with demo rating numbers; the first real
// review replaces them with the honest average of real reviews.
export async function recomputeProductRating(productId) {
  const db = getDB();
  const [stats] = await db
    .collection("reviews")
    .aggregate([
      { $match: { productId, status: "active" } },
      {
        $group: {
          _id: null,
          averageRating: { $avg: "$rating" },
          reviewCount: { $sum: 1 },
        },
      },
    ])
    .toArray();

  await db.collection("products").updateOne(
    { _id: new ObjectId(productId) },
    {
      $set: {
        rating: stats ? Math.round(stats.averageRating * 10) / 10 : 0,
        reviewCount: stats ? stats.reviewCount : 0,
      },
    },
  );
}

function validateReviewInput(body) {
  const rating = Number(body.rating);
  const comment = String(body.comment || "").trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { error: "Rating must be between 1 and 5 stars" };
  }
  if (comment.length < 10) {
    return { error: "Review must be at least 10 characters" };
  }
  if (comment.length > 1000) {
    return { error: "Review must be at most 1000 characters" };
  }
  return { rating, comment };
}

// GET /api/reviews/latest — newest genuine reviews for the home page
router.get("/latest", async (req, res) => {
  try {
    const reviews = await getDB()
      .collection("reviews")
      .find({ status: "active" })
      .sort({ createdAt: -1 })
      .limit(8)
      .toArray();
    res.send(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load reviews" });
  }
});

// GET /api/reviews/product/:productId — public, guests can read
router.get("/product/:productId", async (req, res) => {
  try {
    const reviews = await getDB()
      .collection("reviews")
      .find({ productId: req.params.productId, status: "active" })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load reviews" });
  }
});

// Everything below needs a logged-in user.
router.use(verifyToken);

// GET /api/reviews/eligibility/:productId
// Tells the product page whether THIS user may review, and
// returns their existing review so the form can edit it.
router.get("/eligibility/:productId", async (req, res) => {
  try {
    const { productId } = req.params;
    if (!ObjectId.isValid(productId)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const db = getDB();
    const product = await db
      .collection("products")
      .findOne({ _id: new ObjectId(productId) });
    if (!product) {
      return res.status(404).send({ message: "Product not found" });
    }

    const ownReview = await db.collection("reviews").findOne({
      productId,
      buyerId: req.user.id,
      status: "active",
    });

    if (product.sellerId === req.user.id) {
      return res.send({
        canReview: false,
        reason: "own-product",
        ownReview: null,
      });
    }

    const paidOrder = await db.collection("orders").findOne({
      buyerId: req.user.id,
      status: "paid",
      "items.productId": productId,
    });

    res.send({
      canReview: Boolean(paidOrder),
      reason: paidOrder ? "" : "not-purchased",
      ownReview: ownReview || null,
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to check review eligibility" });
  }
});

// POST /api/reviews — create (verified purchasers only)
router.post("/", async (req, res) => {
  try {
    const { productId } = req.body;
    if (!ObjectId.isValid(productId || "")) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const { rating, comment, error } = validateReviewInput(req.body);
    if (error) return res.status(400).send({ message: error });

    const db = getDB();
    const product = await db
      .collection("products")
      .findOne({ _id: new ObjectId(productId), status: "approved" });
    if (!product) {
      return res.status(404).send({ message: "Product not found" });
    }
    if (product.sellerId === req.user.id) {
      return res
        .status(403)
        .send({ message: "You cannot review your own product" });
    }

    const paidOrder = await db.collection("orders").findOne({
      buyerId: req.user.id,
      status: "paid",
      "items.productId": productId,
    });
    if (!paidOrder) {
      return res.status(403).send({
        message: "Only verified purchasers can review this product",
      });
    }

    const existing = await db.collection("reviews").findOne({
      productId,
      buyerId: req.user.id,
      status: "active",
    });
    if (existing) {
      return res.status(400).send({
        message: "You already reviewed this product. Edit your review instead.",
      });
    }

    const review = {
      productId,
      productName: product.name,
      productThumbnail: product.thumbnail,
      sellerId: product.sellerId,
      buyerId: req.user.id,
      buyerName: req.user.name,
      buyerImage: req.user.image || "",
      rating,
      comment,
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("reviews").insertOne(review);
    await recomputeProductRating(productId);
    res.status(201).send({ ...review, _id: result.insertedId });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to submit review" });
  }
});

// PUT /api/reviews/:id — edit own review only
router.put("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid review id" });
    }
    const { rating, comment, error } = validateReviewInput(req.body);
    if (error) return res.status(400).send({ message: error });

    const db = getDB();
    const review = await db.collection("reviews").findOne({
      _id: new ObjectId(req.params.id),
      buyerId: req.user.id,
      status: "active",
    });
    if (!review) {
      return res.status(404).send({ message: "Review not found" });
    }

    await db.collection("reviews").updateOne(
      { _id: review._id },
      { $set: { rating, comment, updatedAt: new Date() } },
    );
    await recomputeProductRating(review.productId);
    res.send({ message: "Review updated" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update review" });
  }
});

// DELETE /api/reviews/:id — delete own review only
router.delete("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid review id" });
    }
    const db = getDB();
    const review = await db.collection("reviews").findOne({
      _id: new ObjectId(req.params.id),
      buyerId: req.user.id,
      status: "active",
    });
    if (!review) {
      return res.status(404).send({ message: "Review not found" });
    }
    await db.collection("reviews").deleteOne({ _id: review._id });
    await recomputeProductRating(review.productId);
    res.send({ message: "Review deleted" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to delete review" });
  }
});

// GET /api/reviews/mine — buyer's own reviews
router.get("/mine", async (req, res) => {
  try {
    const reviews = await getDB()
      .collection("reviews")
      .find({ buyerId: req.user.id, status: "active" })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load your reviews" });
  }
});

// GET /api/reviews/seller — reviews on this seller's products
router.get("/seller", verifySeller, async (req, res) => {
  try {
    const reviews = await getDB()
      .collection("reviews")
      .find({ sellerId: req.user.id, status: "active" })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load store reviews" });
  }
});

export default router;
