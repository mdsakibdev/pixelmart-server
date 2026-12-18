import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

const router = Router();

// Public product routes. fileKey (the private download file)
// is excluded from every response here — only a buyer who paid
// can reach it, through the protected download route.

// GET /api/products/featured — 6 approved products (MongoDB limit)
router.get("/featured", async (req, res) => {
  try {
    const products = await getDB()
      .collection("products")
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ rating: -1, totalSales: -1 })
      .limit(6)
      .toArray();
    res.send(products);
  } catch (error) {
    res.status(500).send({ message: "Failed to load featured products" });
  }
});

// GET /api/products/trending — best sellers first
router.get("/trending", async (req, res) => {
  try {
    const products = await getDB()
      .collection("products")
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ totalSales: -1 })
      .limit(8)
      .toArray();
    res.send(products);
  } catch (error) {
    res.status(500).send({ message: "Failed to load trending products" });
  }
});

// GET /api/products — search, filter, sort and pagination on the backend
// Query: search, category, minPrice, maxPrice, rating, fileType,
//        sort (price-low | price-high | newest | popular), page, limit
router.get("/", async (req, res) => {
  try {
    const {
      search = "",
      category = "",
      minPrice,
      maxPrice,
      rating,
      fileType = "",
      sort = "newest",
      page = 1,
      limit = 12,
    } = req.query;

    const query = { status: "approved" };

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { tags: { $regex: search, $options: "i" } },
        { sellerName: { $regex: search, $options: "i" } },
        { software: { $regex: search, $options: "i" } },
      ];
    }
    if (category) query.category = category;
    if (fileType) query.fileType = fileType;
    if (rating) query.rating = { $gte: Number(rating) };
    if (minPrice || maxPrice) {
      query.price = {};
      if (minPrice) query.price.$gte = Number(minPrice);
      if (maxPrice) query.price.$lte = Number(maxPrice);
    }

    const sortOptions = {
      "price-low": { price: 1 },
      "price-high": { price: -1 },
      newest: { createdAt: -1 },
      popular: { totalSales: -1 },
    };

    const pageNumber = Math.max(1, Number(page));
    const pageSize = Math.max(1, Number(limit));
    const collection = getDB().collection("products");

    const total = await collection.countDocuments(query);
    const products = await collection
      .find(query, { projection: { fileKey: 0 } })
      .sort(sortOptions[sort] || sortOptions.newest)
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .toArray();

    res.send({
      products,
      total,
      page: pageNumber,
      totalPages: Math.ceil(total / pageSize),
      pageSize,
    });
  } catch (error) {
    res.status(500).send({ message: "Failed to load products" });
  }
});

// GET /api/products/:id — single approved product
router.get("/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const product = await getDB()
      .collection("products")
      .findOne(
        { _id: new ObjectId(req.params.id), status: "approved" },
        { projection: { fileKey: 0 } },
      );
    if (!product) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send(product);
  } catch (error) {
    res.status(500).send({ message: "Failed to load product" });
  }
});

export default router;
