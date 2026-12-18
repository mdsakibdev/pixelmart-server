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

// --- Step 8C: seller products ---

const ALLOWED_FILE_TYPES = [
  "ZIP", "PDF", "FIG", "SKETCH", "XD", "AI", "PSD", "MP4", "DOCX", "PPTX",
];

// POST /api/seller/products
// A seller submits a product; it is ALWAYS saved as "pending".
// The client cannot choose status, rating, sales or seller id —
// those are set here from the verified token and the database,
// so nobody can approve their own product or fake its numbers.
// fileKey is the private download file identifier/link. It is
// stored in MongoDB but excluded from every list/public response.
router.post("/products", async (req, res) => {
  try {
    const {
      name, category, shortDescription, description, thumbnail,
      previewImages, fileKey, regularPrice, discountPrice,
      tags, fileType, fileSize, software,
    } = req.body;

    if (!name?.trim() || !category?.trim() || !thumbnail?.trim() || !fileKey?.trim()) {
      return res.status(400).send({ message: "Name, category, thumbnail and product file are required" });
    }
    if (!shortDescription?.trim() || shortDescription.trim().length < 20) {
      return res.status(400).send({ message: "Short description must be at least 20 characters" });
    }
    if (!description?.trim() || description.trim().length < 50) {
      return res.status(400).send({ message: "Full description must be at least 50 characters" });
    }
    const price = Number(discountPrice) > 0 ? Number(discountPrice) : Number(regularPrice);
    const oldPrice = Number(discountPrice) > 0 ? Number(regularPrice) : undefined;
    if (!Number(regularPrice) || Number(regularPrice) <= 0) {
      return res.status(400).send({ message: "Regular price must be more than 0" });
    }
    if (Number(discountPrice) > 0 && Number(discountPrice) >= Number(regularPrice)) {
      return res.status(400).send({ message: "Discount price must be lower than regular price" });
    }
    if (!ALLOWED_FILE_TYPES.includes(String(fileType || "").toUpperCase())) {
      return res.status(400).send({ message: "Please choose a permitted file type" });
    }
    const sizeMb = Number(fileSize);
    if (!sizeMb || sizeMb <= 0 || sizeMb > 500) {
      return res.status(400).send({ message: "File size must be between 1 and 500 MB" });
    }

    const db = getDB();
    const categoryExists = await db.collection("categories").findOne({ name: category.trim() });
    if (!categoryExists) {
      return res.status(400).send({ message: "Please choose a valid category" });
    }
    const me = await db.collection("user").findOne({ _id: new ObjectId(req.user.id) });

    const product = {
      name: name.trim(),
      category: category.trim(),
      shortDescription: shortDescription.trim(),
      description: description.trim(),
      thumbnail: thumbnail.trim(),
      previewImages: Array.isArray(previewImages)
        ? previewImages.map((url) => String(url).trim()).filter(Boolean).slice(0, 6)
        : [],
      fileKey: fileKey.trim(),
      price,
      ...(oldPrice ? { oldPrice } : {}),
      tags: Array.isArray(tags)
        ? tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean).slice(0, 10)
        : [],
      fileType: String(fileType).toUpperCase(),
      fileSize: `${sizeMb} MB`,
      software: software?.trim() || "",
      rating: 0,
      reviewCount: 0,
      totalSales: 0,
      status: "pending",
      sellerId: req.user.id,
      sellerName: me?.storeName || me?.name || "PixelMart Seller",
      sellerImage: me?.image || "",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = await db.collection("products").insertOne(product);
    res.status(201).send({ message: "Product submitted for admin approval", productId: result.insertedId });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to submit product" });
  }
});

// GET /api/seller/products — only this seller's products.
// fileKey stays hidden even from list responses.
router.get("/products", async (req, res) => {
  try {
    const products = await getDB()
      .collection("products")
      .find({ sellerId: req.user.id }, { projection: { fileKey: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    res.send(products);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load your products" });
  }
});


// GET /api/seller/products/:id — own product for the edit form.
// The owner may see their own fileKey here; nobody else can,
// because sellerId from the token must match the product.
router.get("/products/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const product = await getDB().collection("products").findOne({
      _id: new ObjectId(req.params.id),
      sellerId: req.user.id,
    });
    if (!product) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send(product);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load product" });
  }
});

// PUT /api/seller/products/:id — edit own product.
// Same validation as creating. Editing sends the product back
// to "pending" so an admin re-checks the changed content before
// buyers see it again. Rating, sales and seller never change here.
router.put("/products/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const {
      name, category, shortDescription, description, thumbnail,
      previewImages, fileKey, regularPrice, discountPrice,
      tags, fileType, fileSize, software,
    } = req.body;

    if (!name?.trim() || !category?.trim() || !thumbnail?.trim() || !fileKey?.trim()) {
      return res.status(400).send({ message: "Name, category, thumbnail and product file are required" });
    }
    if (!shortDescription?.trim() || shortDescription.trim().length < 20) {
      return res.status(400).send({ message: "Short description must be at least 20 characters" });
    }
    if (!description?.trim() || description.trim().length < 50) {
      return res.status(400).send({ message: "Full description must be at least 50 characters" });
    }
    const price = Number(discountPrice) > 0 ? Number(discountPrice) : Number(regularPrice);
    const oldPrice = Number(discountPrice) > 0 ? Number(regularPrice) : null;
    if (!Number(regularPrice) || Number(regularPrice) <= 0) {
      return res.status(400).send({ message: "Regular price must be more than 0" });
    }
    if (Number(discountPrice) > 0 && Number(discountPrice) >= Number(regularPrice)) {
      return res.status(400).send({ message: "Discount price must be lower than regular price" });
    }
    if (!ALLOWED_FILE_TYPES.includes(String(fileType || "").toUpperCase())) {
      return res.status(400).send({ message: "Please choose a permitted file type" });
    }
    const sizeMb = Number(fileSize);
    if (!sizeMb || sizeMb <= 0 || sizeMb > 500) {
      return res.status(400).send({ message: "File size must be between 1 and 500 MB" });
    }

    const db = getDB();
    const categoryExists = await db.collection("categories").findOne({ name: category.trim() });
    if (!categoryExists) {
      return res.status(400).send({ message: "Please choose a valid category" });
    }

    const update = {
      name: name.trim(),
      category: category.trim(),
      shortDescription: shortDescription.trim(),
      description: description.trim(),
      thumbnail: thumbnail.trim(),
      previewImages: Array.isArray(previewImages)
        ? previewImages.map((url) => String(url).trim()).filter(Boolean).slice(0, 6)
        : [],
      fileKey: fileKey.trim(),
      price,
      tags: Array.isArray(tags)
        ? tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean).slice(0, 10)
        : [],
      fileType: String(fileType).toUpperCase(),
      fileSize: `${sizeMb} MB`,
      software: software?.trim() || "",
      status: "pending",
      updatedAt: new Date(),
    };
    if (oldPrice) update.oldPrice = oldPrice;

    const result = await db.collection("products").updateOne(
      { _id: new ObjectId(req.params.id), sellerId: req.user.id },
      oldPrice
        ? { $set: update }
        : { $set: update, $unset: { oldPrice: "", rejectionReason: "" } },
    );
    if (result.matchedCount === 0) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send({ message: "Product updated and sent for admin review" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update product" });
  }
});

// DELETE /api/seller/products/:id — own products only.
// The sellerId in the query is the guard: another seller's id
// simply matches nothing.
router.delete("/products/:id", async (req, res) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      return res.status(400).send({ message: "Invalid product id" });
    }
    const result = await getDB().collection("products").deleteOne({
      _id: new ObjectId(req.params.id),
      sellerId: req.user.id,
    });
    if (result.deletedCount === 0) {
      return res.status(404).send({ message: "Product not found" });
    }
    res.send({ message: "Product deleted" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to delete product" });
  }
});


// --- Step 9: sales, earnings, seller profile ---

// GET /api/seller/sales
// Every paid sale of this seller's products, newest first.
// Orders hold items as an array, so $unwind makes one row per
// item and we keep only this seller's items. Buyer email is
// shown to the seller for support; fileKey is never included.
router.get("/sales", async (req, res) => {
  try {
    const sales = await getDB()
      .collection("orders")
      .aggregate([
        { $match: { status: "paid" } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": req.user.id } },
        { $sort: { createdAt: -1 } },
        {
          $project: {
            _id: 0,
            orderId: { $toString: "$_id" },
            productId: "$items.productId",
            productName: "$items.name",
            thumbnail: "$items.thumbnail",
            price: "$items.price",
            buyerName: 1,
            buyerEmail: 1,
            createdAt: 1,
          },
        },
      ])
      .toArray();
    res.send(sales);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load sales" });
  }
});

// GET /api/seller/earnings
// Money summary from paid orders only. Platform commission is
// 10%, seller net is 90%. Monthly rows come from a $group by
// year-month so the chart shows real data, never estimates.
router.get("/earnings", async (req, res) => {
  try {
    const db = getDB();
    const base = [
      { $match: { status: "paid" } },
      { $unwind: "$items" },
      { $match: { "items.sellerId": req.user.id } },
    ];

    const [totals] = await db
      .collection("orders")
      .aggregate([
        ...base,
        {
          $group: {
            _id: null,
            totalSales: { $sum: 1 },
            gross: { $sum: "$items.price" },
          },
        },
      ])
      .toArray();

    const monthly = await db
      .collection("orders")
      .aggregate([
        ...base,
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            sales: { $sum: 1 },
            gross: { $sum: "$items.price" },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
      ])
      .toArray();

    const bestSellers = await db
      .collection("orders")
      .aggregate([
        ...base,
        {
          $group: {
            _id: "$items.productId",
            productName: { $first: "$items.name" },
            sales: { $sum: 1 },
            gross: { $sum: "$items.price" },
          },
        },
        { $sort: { sales: -1, gross: -1 } },
        { $limit: 5 },
      ])
      .toArray();

    const round2 = (value) => Math.round(value * 100) / 100;
    const gross = totals?.gross || 0;

    res.send({
      totalSales: totals?.totalSales || 0,
      grossEarnings: round2(gross),
      commission: round2(gross * 0.1),
      netEarnings: round2(gross * 0.9),
      monthly: monthly.map((row) => ({
        year: row._id.year,
        month: row._id.month,
        sales: row.sales,
        gross: round2(row.gross),
        net: round2(row.gross * 0.9),
      })),
      bestSellers: bestSellers.map((row) => ({
        productId: row._id,
        productName: row.productName,
        sales: row.sales,
        gross: round2(row.gross),
        net: round2(row.gross * 0.9),
      })),
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load earnings" });
  }
});

// GET /api/seller/profile — store info for the profile page.
router.get("/profile", async (req, res) => {
  try {
    const me = await getDB()
      .collection("user")
      .findOne(
        { _id: new ObjectId(req.user.id) },
        {
          projection: {
            name: 1, email: 1, image: 1, role: 1,
            storeName: 1, storeDescription: 1, createdAt: 1,
          },
        },
      );
    res.send(me);
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to load seller profile" });
  }
});

// PUT /api/seller/profile — edit store name/description.
// Store name must stay unique. Role/email never change here.
router.put("/profile", async (req, res) => {
  try {
    const { storeName, storeDescription } = req.body;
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
    const taken = await db.collection("user").findOne({
      _id: { $ne: new ObjectId(req.user.id) },
      storeName: storeName.trim(),
    });
    if (taken) {
      return res.status(400).send({ message: "This store name is already taken" });
    }

    await db.collection("user").updateOne(
      { _id: new ObjectId(req.user.id) },
      {
        $set: {
          storeName: storeName.trim(),
          storeDescription: storeDescription.trim(),
        },
      },
    );
    res.send({ message: "Store profile updated" });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to update store profile" });
  }
});

export default router;
