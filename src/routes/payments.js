import { Router } from "express";
import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken, verifyBuyer } from "../middleware/auth.js";

const router = Router();

// Created lazily inside each request: ES module imports run before
// dotenv loads in index.js, so the key is not ready at import time.
let stripeClient;
function getStripe() {
  if (!stripeClient) {
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:3000";

// POST /api/payments/checkout — start a Stripe payment.
// The client only sends product IDs. Prices are read from MongoDB
// here, so nobody can change a price in the browser and pay less.
// An order is saved as "pending" BEFORE payment; it only becomes
// "paid" after Stripe itself confirms the money arrived.
router.post("/checkout", verifyToken, verifyBuyer, async (req, res) => {
  try {
    const { productIds } = req.body;
    if (!Array.isArray(productIds) || productIds.length === 0) {
      return res.status(400).send({ message: "Cart is empty" });
    }

    const ids = productIds
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
    const products = await getDB()
      .collection("products")
      .find({ _id: { $in: ids }, status: "approved" })
      .toArray();

    if (products.length !== ids.length) {
      return res
        .status(400)
        .send({ message: "Some products are not available" });
    }

    // A buyer cannot buy their own product, and cannot buy the
    // same digital product twice.
    if (products.some((product) => product.sellerId === req.user.id)) {
      return res
        .status(400)
        .send({ message: "You cannot buy your own product" });
    }
    const alreadyOwned = await getDB()
      .collection("orders")
      .findOne({
        buyerId: req.user.id,
        status: "paid",
        "items.productId": { $in: productIds },
      });
    if (alreadyOwned) {
      return res
        .status(400)
        .send({ message: "You already own one of these products" });
    }

    const subtotal = products.reduce(
      (sum, product) => sum + (product.oldPrice || product.price),
      0,
    );
    const total = products.reduce((sum, product) => sum + product.price, 0);

    const order = {
      buyerId: req.user.id,
      buyerName: req.user.name,
      buyerEmail: req.user.email,
      items: products.map((product) => ({
        productId: product._id.toString(),
        name: product.name,
        thumbnail: product.thumbnail,
        price: product.price,
        sellerId: product.sellerId,
        sellerName: product.sellerName,
        fileKey: product.fileKey,
      })),
      subtotal,
      discount: subtotal - total,
      total,
      status: "pending",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await getDB().collection("orders").insertOne(order);
    const orderId = inserted.insertedId.toString();

    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      allowed_payment_method_types: ["card"],
      customer_email: req.user.email,
      line_items: products.map((product) => ({
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: Math.round(product.price * 100),
          product_data: {
            name: product.name,
            images: product.thumbnail ? [product.thumbnail] : [],
          },
        },
      })),
      metadata: { orderId, buyerId: req.user.id },
      success_url: `${CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${CLIENT_URL}/payment/cancelled`,
    });

    await getDB()
      .collection("orders")
      .updateOne(
        { _id: inserted.insertedId },
        { $set: { stripeSessionId: session.id, updatedAt: new Date() } },
      );

    res.send({ url: session.url, orderId });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to start checkout" });
  }
});

// POST /api/payments/verify — called by the success page.
// We ask Stripe directly whether this session was paid; the
// browser's word is never enough. Only then the order becomes
// "paid", a payment record is saved, and sales counts go up.
router.post("/verify", verifyToken, async (req, res) => {
  try {
    const { sessionId } = req.body;
    if (!sessionId) {
      return res.status(400).send({ message: "Session id is required" });
    }

    const session = await getStripe().checkout.sessions.retrieve(sessionId);
    const orderId = session.metadata?.orderId;
    if (!orderId || session.metadata?.buyerId !== req.user.id) {
      return res.status(403).send({ message: "This payment is not yours" });
    }

    const order = await getDB()
      .collection("orders")
      .findOne({ _id: new ObjectId(orderId) });
    if (!order) {
      return res.status(404).send({ message: "Order not found" });
    }

    if (order.status === "paid") {
      return res.send({ status: "paid", order });
    }
    if (session.payment_status !== "paid") {
      return res.send({ status: session.payment_status, order });
    }

    await getDB()
      .collection("orders")
      .updateOne(
        { _id: order._id },
        {
          $set: {
            status: "paid",
            stripePaymentIntentId: session.payment_intent,
            paidAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

    await getDB().collection("payments").insertOne({
      orderId,
      buyerId: req.user.id,
      buyerEmail: req.user.email,
      amount: order.total,
      currency: "usd",
      status: "paid",
      gateway: "stripe",
      transactionId: session.payment_intent,
      stripeSessionId: session.id,
      createdAt: new Date(),
    });

    // Platform commission is 10%, seller keeps 90% — earnings are
    // calculated from paid orders, so we only bump sales counts.
    for (const item of order.items) {
      await getDB()
        .collection("products")
        .updateOne(
          { _id: new ObjectId(item.productId) },
          { $inc: { totalSales: 1 } },
        );
    }

    const updated = await getDB()
      .collection("orders")
      .findOne({ _id: order._id });
    res.send({ status: "paid", order: updated });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to verify payment" });
  }
});

export default router;
