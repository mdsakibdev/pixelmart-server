import { Router } from "express";
import { getDB } from "../config/db.js";

const router = Router();

// AI product recommendation (mandatory AI integration).
// Flow: user query -> approved products from MongoDB -> Gemini picks
// the best matches -> we return the REAL product documents.
// The model only chooses ids + writes a short reason; it can never
// invent a product or a price, because cards come from the database.
// GEMINI_API_KEY is read inside the handler (lazy) because ES module
// imports run before dotenv loads in index.js.

// Simple keyword scoring used when the AI API is unreachable, so the
// feature still returns real products instead of an error page.
function keywordFallback(query, products) {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const scored = products
    .map((product) => {
      const haystack = [
        product.name,
        product.category,
        product.description || "",
        product.shortDescription || "",
        (product.tags || []).join(" "),
        product.software || "",
        product.fileType || "",
      ]
        .join(" ")
        .toLowerCase();
      const score = words.reduce(
        (sum, word) => sum + (haystack.includes(word) ? 1 : 0),
        0,
      );
      return { product, score };
    })
    .sort((a, b) => b.score - a.score || b.product.totalSales - a.product.totalSales);

  const matched = scored.filter((item) => item.score > 0).slice(0, 4);
  const chosen = matched.length ? matched : scored.slice(0, 4);
  return chosen.map(({ product }) => ({
    product,
    reason: "Matched from the marketplace catalogue by keywords.",
  }));
}

// POST /api/ai/recommend  { query: "I need a dashboard template" }
router.post("/recommend", async (req, res) => {
  try {
    const query = String(req.body?.query || "").trim();
    if (query.length < 3) {
      return res
        .status(400)
        .send({ message: "Please describe what you are looking for." });
    }

    const products = await getDB()
      .collection("products")
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ totalSales: -1 })
      .limit(50)
      .toArray();

    if (!products.length) {
      return res.send({ source: "fallback", recommendations: [] });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).send({
        message:
          "AI recommendation is not configured yet. Add GEMINI_API_KEY to the server .env file.",
      });
    }

    // Give the model a compact catalogue: id + the facts it may use.
    const catalogue = products.map((p) => ({
      id: String(p._id),
      name: p.name,
      category: p.category,
      price: p.price,
      rating: p.rating,
      fileType: p.fileType,
      software: p.software,
      tags: p.tags,
      shortDescription: p.shortDescription || "",
    }));

    const prompt = `You are the product finder for PixelMart, a digital product marketplace.
A visitor says: "${query}"
Here is the real catalogue as JSON:
${JSON.stringify(catalogue)}
Pick the 4 products that best match the visitor's need (fewer if only fewer fit).
Reply with ONLY a JSON array, no markdown, in this exact shape:
[{"id":"<product id from catalogue>","reason":"<one short sentence why it fits>"}]
Only use ids from the catalogue. Never invent products or prices.`;

    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    let picks = null;
    try {
      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3 },
          }),
        },
      );
      if (!aiRes.ok) throw new Error(`Gemini responded ${aiRes.status}`);
      const data = await aiRes.json();
      const text =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
      const jsonText = text.replace(/```json|```/g, "").trim();
      picks = JSON.parse(jsonText);
    } catch (aiError) {
      console.error("Gemini request failed, using fallback:", aiError.message);
    }

    if (Array.isArray(picks) && picks.length) {
      const byId = new Map(products.map((p) => [String(p._id), p]));
      const recommendations = picks
        .filter((pick) => byId.has(String(pick.id)))
        .slice(0, 4)
        .map((pick) => ({
          product: byId.get(String(pick.id)),
          reason: String(pick.reason || "Recommended for your request."),
        }));
      if (recommendations.length) {
        return res.send({ source: "ai", recommendations });
      }
    }

    // AI unreachable or returned nothing usable: honest fallback.
    return res.send({
      source: "fallback",
      message: "AI is busy right now, so these are keyword matches instead.",
      recommendations: keywordFallback(query, products),
    });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Failed to get recommendations" });
  }
});

// --- AI chat assistant (floating widget, like a support "bhai") ---
// The visitor chats; Gemini answers using ONLY the PixelMart facts
// below plus the real approved catalogue. It returns JSON
// { reply, productIds } and we attach the real product documents,
// so the assistant can never invent a product or a price.
// If Gemini is missing/unreachable, an honest keyword fallback
// answers common questions and still suggests real products.

const PIXELMART_FACTS = `
PixelMart facts (the ONLY facts you may state about PixelMart):
- PixelMart is a multi-vendor marketplace for DIGITAL products only:
  website templates, UI kits, source code, graphics & illustrations,
  e-books and presentation templates. Nothing is shipped physically.
- Buying: open a product, click Buy Now or Add to Cart, then checkout.
  Payment is by card through Stripe (secure hosted checkout).
  You need an account to buy; guests are asked to log in first.
- Downloads: after successful payment the product appears in
  Dashboard -> My Purchases with a Download button. Download is
  instant and only the buyer who paid can download.
- Prices are in USD. A product is bought once; there is no quantity
  and no subscription.
- Wishlist: tap the heart on a product to save it for later.
- Reviews: only a verified purchaser (someone who paid for that
  product) can review it, one review per product. Sellers cannot
  review their own products.
- Becoming a seller: log in, open "Become a Seller", submit store
  name and description. An admin reviews the application; after
  approval the account becomes a Seller.
- Seller earnings: sellers keep 90% of every sale; PixelMart keeps
  a 10% platform commission. New products start as Pending and go
  live after admin approval. Editing a product sends it back for
  admin review.
- Explore page supports search, category/price/rating/file-type
  filters, sorting and pagination.
- Support email: abdurrazzaqsakib@gmail.com, phone +880 1876-271346 (also on the Contact page).
Do NOT invent refunds policy, payout schedule, discounts, coupon
codes, phone numbers, office address or any policy not listed above.
If asked about something not listed, say you are not sure and point
to the Contact page / support email.
`.trim();

function detectLanguage(text) {
  if (/[\u0980-\u09FF]/.test(text)) return "bangla";
  const banglish = /\b(ami|tumi|kivabe|ki|koro|korbo|hobe|chai|lagbe|dam|koto|vai|bhai|keno|kothay|ache|nai|daw|bolo)\b/i;
  if (banglish.test(text)) return "banglish";
  return "english";
}

// Honest fallback when Gemini is unavailable: answer the common
// questions from the same facts + keyword product matches.
function chatFallback(lastUserText, products) {
  const lang = detectLanguage(lastUserText);
  const text = lastUserText.toLowerCase();
  const pick = (en, bn, bg) => (lang === "bangla" ? bn : lang === "banglish" ? bg : en);

  let reply = pick(
    "I can help with buying, downloads, becoming a seller, or finding a product. What would you like to know?",
    "আমি কেনাকাটা, download, seller হওয়া বা product খোঁজা নিয়ে সাহায্য করতে পারি। কী জানতে চাও?",
    "Ami kenakata, download, seller howa ba product khuje dite pari. Ki jante chao?",
  );

  if (/seller|sell|store|earn|income|বিক্রি|seller hobo/.test(text)) {
    reply = pick(
      "To become a seller: log in, open 'Become a Seller', submit your store name and description. After admin approval your account becomes a Seller. You keep 90% of every sale (PixelMart keeps 10%). New products go live after admin approval.",
      "Seller হতে: login করে 'Become a Seller' পেজে store-এর নাম আর description দিয়ে apply করো। Admin approve করলে তোমার account Seller হয়ে যাবে। প্রতি বিক্রির ৯০% তুমি পাবে, PixelMart রাখবে ১০%। নতুন product admin approval-এর পর live হবে।",
      "Seller hote: login kore 'Become a Seller' page-e store name ar description diye apply koro. Admin approve korle account Seller hoye jabe. Proti bikrir 90% tumi paba, PixelMart rakhbe 10%.",
    );
  } else if (/download|ডাউনলোড/.test(text)) {
    reply = pick(
      "After successful payment, go to Dashboard -> My Purchases and click Download. It is instant, and only the buyer who paid can download.",
      "Payment সফল হলে Dashboard -> My Purchases-এ গিয়ে Download বাটনে চাপ দিলেই ফাইল পাবে। সাথে সাথেই পাওয়া যায়, আর শুধু যে কিনেছে সে-ই download করতে পারে।",
      "Payment successful hole Dashboard -> My Purchases-e giye Download button-e chap dilei file paba. Sathe sathei pawa jay.",
    );
  } else if (/buy|purchase|checkout|pay|payment|card|stripe|কিন|কেনা|kinbo|kinte/.test(text)) {
    reply = pick(
      "Buying is easy: open a product, click Buy Now or Add to Cart, then checkout. Payment is by card through secure Stripe checkout. You need an account first — guests are asked to log in.",
      "কেনা সহজ: product খুলে Buy Now বা Add to Cart চাপো, তারপর checkout করো। Payment হয় card দিয়ে, secure Stripe checkout-এর মাধ্যমে। আগে account লাগবে — guest হলে login করতে বলবে।",
      "Kena shohoj: product khule Buy Now ba Add to Cart chapo, tarpor checkout koro. Payment card diye, secure Stripe checkout-e. Age account lagbe.",
    );
  } else if (/review|rating|রিভিউ/.test(text)) {
    reply = pick(
      "Only a verified purchaser can review a product — you must have paid for it first. One review per product, and sellers cannot review their own products.",
      "শুধু যে সত্যিই কিনেছে সে-ই review দিতে পারে। এক product-এ একটাই review, আর seller নিজের product-এ review দিতে পারে না।",
      "Shudhu je sotti kineche sei review dite pare. Ek product-e ektai review, seller nijer product-e review dite pare na.",
    );
  } else if (/price|dam|দাম|koto|discount|offer/.test(text)) {
    reply = pick(
      "Prices are in USD and shown on every product card. A product is bought once — no subscription. Tell me what you are looking for and I will suggest matching products.",
      "দাম USD-তে, প্রতিটা product card-এই দেখা যায়। একবার কিনলেই হয়, subscription নেই। কী খুঁজছ বলো, মিলিয়ে product সাজিয়ে দিচ্ছি।",
      "Dam USD-te, protita product card-ei dekha jay. Ekbar kinlei hoy, subscription nai. Ki khujcho bolo, miliye product sajiye dicchi.",
    );
  }

  const matches = keywordFallback(lastUserText, products)
    .filter((item) => item.reason)
    .slice(0, 3)
    .map((item) => item.product);
  const looksLikeProductSearch =
    /template|ui kit|dashboard|ebook|e-book|source code|graphics|illustration|presentation|pitch|portfolio|landing|recommend|suggest|khuj|chai|lagbe|দরকার|খুঁজ/.test(
      text,
    );

  return {
    reply,
    products: looksLikeProductSearch ? matches : [],
  };
}

// POST /api/ai/chat  { messages: [{ role: "user"|"assistant", content }] }
router.post("/chat", async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const messages = raw
      .filter(
        (m) =>
          m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.trim(),
      )
      .slice(-10)
      .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 1000) }));

    if (!messages.length || messages[messages.length - 1].role !== "user") {
      return res.status(400).send({ message: "Please send a message." });
    }
    const lastUserText = messages[messages.length - 1].content;

    const products = await getDB()
      .collection("products")
      .find({ status: "approved" }, { projection: { fileKey: 0 } })
      .sort({ totalSales: -1 })
      .limit(50)
      .toArray();

    const apiKey = process.env.GEMINI_API_KEY; // lazy read, see top note
    if (!apiKey) {
      const fallback = chatFallback(lastUserText, products);
      return res.send({ source: "fallback", ...fallback });
    }

    const catalogue = products.map((p) => ({
      id: String(p._id),
      name: p.name,
      category: p.category,
      price: p.price,
      rating: p.rating,
      fileType: p.fileType,
      tags: p.tags,
      shortDescription: p.shortDescription || "",
    }));

    const systemPrompt = `You are "PixelMart Assistant", the friendly support assistant of PixelMart, a digital product marketplace. You speak politely and respectfully, like a courteous shop assistant who explains things simply.
${PIXELMART_FACTS}
Real approved catalogue (JSON): ${JSON.stringify(catalogue)}
Rules:
- Language rule: if the user writes in Bangla script OR Banglish (Bangla in English letters), ALWAYS reply in Bangla script (বাংলা হরফে). If the user writes in English, reply in English.
- Keep replies short and polite: 2-4 sentences, simple words.
- Greeting rule (strict): The welcome message already greeted the user with salam and introduced you, so do NOT greet again on your own. Reply "ওয়ালাইকুম আসসালাম" ONLY if the user themselves gave salam in their message (আসসালামু আলাইকুম / assalamu alaikum / salam). If the user did not give salam, NEVER say "ওয়ালাইকুম আসসালাম" — just answer politely.
- Never start a reply with "আরে ভাই" or similar casual slang. Address the user respectfully (আপনি form in Bangla).
- When the user wants a product, recommend up to 3 from the catalogue only. Never invent products, prices or policies.
- Stay on topic: PixelMart, its products, buying/selling/downloading, and closely related design/development questions (for example what a UI kit is, or which template suits a SaaS) are welcome.
- For clearly unrelated questions (weather, politics, homework, general chat), politely decline in the user's language in 1-2 sentences, say you are the PixelMart assistant, and offer to help find a digital product instead. Do not answer the unrelated question.
- Answer with ONLY a JSON object, no markdown, exact shape:
{"reply":"<your message>","productIds":["<catalogue id>", ...]}
- productIds is empty [] when no product recommendation fits.`;

    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    let parsed = null;
    try {
      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: messages.map((m) => ({
              role: m.role === "assistant" ? "model" : "user",
              parts: [{ text: m.content }],
            })),
            generationConfig: { temperature: 0.4 },
          }),
        },
      );
      if (!aiRes.ok) throw new Error(`Gemini responded ${aiRes.status}`);
      const data = await aiRes.json();
      const text =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
      parsed = JSON.parse(text.replace(/```json|```/g, "").trim());
    } catch (aiError) {
      console.error("Gemini chat failed, using fallback:", aiError.message);
    }

    if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
      const byId = new Map(products.map((p) => [String(p._id), p]));
      const chosen = (Array.isArray(parsed.productIds) ? parsed.productIds : [])
        .filter((id) => byId.has(String(id)))
        .slice(0, 3)
        .map((id) => byId.get(String(id)));
      // Salam guard: user salam না দিলে reply থেকে ওয়ালাইকুম আসসালাম কেটে দাও
      let replyText = parsed.reply.trim();
      const userGaveSalam = /আসসালামু|assalamu|salam/i.test(lastUserText);
      if (!userGaveSalam) {
        replyText = replyText.replace(/^ওয়ালাইকুম আসসালাম[।!,-]?\s*/, "");
        if (replyText) replyText = replyText[0].toUpperCase() + replyText.slice(1);
      }
      return res.send({
        source: "ai",
        reply: replyText,
        products: chosen,
      });
    }

    const fallback = chatFallback(lastUserText, products);
    return res.send({ source: "fallback", ...fallback });
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: "Assistant is unavailable right now." });
  }
});


export default router;
