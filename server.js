require("dotenv").config();
const express = require("express");
const cors = require("cors");
const Razorpay = require("razorpay");
const crypto = require("crypto");
const axios = require("axios");
const mongoose = require("mongoose");

const app = express();
app.use(cors());
app.use(express.json());

const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URL;
const sheetsWebhookUrl = process.env.GOOGLE_SHEETS_WEBHOOK_URL;

if (!mongoUri) {
  console.error("Missing MONGODB_URI or MONGO_URL in payment-server/.env");
  process.exit(1);
}

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true },
    razorpay_order_id: { type: String, index: true },
    payment_id: String,
    razorpay_payment_id: String,
    productName: String,
    name: { type: String, required: true },
    contact: { type: String, required: true },
    email: { type: String, required: true },
    address: { type: String, required: true },
    pincode: { type: String, required: true },
    jerseySize: { type: String, required: true },
    jerseyNumber: { type: String, required: true },
    jerseyName: String,
    amount: { type: Number, required: true },
    currency: { type: String, default: "INR" },
    status: { type: String, default: "pending" },
  },
  { timestamps: true }
);

const Order = mongoose.model("Order", orderSchema);

const razorpay = new Razorpay({
  key_id: process.env.KEY_ID,
  key_secret: process.env.KEY_SECRET,
});

function generateOrderId() {
  const randomPart = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `ORD${Date.now()}${randomPart}`;
}

app.post("/create-order", async (req, res) => {
  try {
    const {
      amount,
      productName,
      customerName,
      contact,
      address,
      pinCode,
      size,
      jerseyNumber,
      jerseyName,
      email,
    } = req.body;

    if (
      !amount ||
      !customerName ||
      !contact ||
      !address ||
      !pinCode ||
      !size ||
      !jerseyNumber ||
      !email
    ) {
      return res.status(400).json({ error: "Missing required order fields" });
    }

    const parsedAmount = Number(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ error: "Invalid amount" });
    }

    const orderId = generateOrderId();

    const newOrder = new Order({
      orderId,
      productName,
      amount: parsedAmount,
      name: customerName,
      contact,
      email,
      address,
      pincode: pinCode,
      jerseySize: size,
      jerseyNumber,
      jerseyName,
      status: "pending",
    });

    await newOrder.save();

    const razorpayOrder = await razorpay.orders.create({
      amount: parsedAmount * 100,
      currency: "INR",
      receipt: orderId,
    });

    newOrder.razorpay_order_id = razorpayOrder.id;
    await newOrder.save();

    res.json({
      ...razorpayOrder,
      key: process.env.KEY_ID,
      orderId,
    });
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: "Error creating order" });
  }
});

app.post("/verify-payment", async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: "Missing payment verification fields" });
    }

    const body = `${razorpay_order_id}|${razorpay_payment_id}`;

    const expectedSignature = crypto
      .createHmac("sha256", process.env.KEY_SECRET)
      .update(body)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({ status: "invalid signature" });
    }

    const updatedOrder = await Order.findOneAndUpdate(
      { razorpay_order_id },
      {
        razorpay_payment_id,
        payment_id: razorpay_payment_id,
        status: "paid",
      },
      { new: true }
    );

    if (!updatedOrder) {
      return res.status(404).json({ error: "Order not found" });
    }

    try {
      if (sheetsWebhookUrl) {
        await axios.post(sheetsWebhookUrl, {
          orderId: updatedOrder.orderId,
          razorpay_order_id: updatedOrder.razorpay_order_id,
          razorpay_payment_id: updatedOrder.razorpay_payment_id,
          payment_id: updatedOrder.payment_id,
          productName: updatedOrder.productName,
          name: updatedOrder.name,
          contact: updatedOrder.contact,
          email: updatedOrder.email,
          address: updatedOrder.address,
          pincode: updatedOrder.pincode,
          jerseySize: updatedOrder.jerseySize,
          jerseyNumber: updatedOrder.jerseyNumber,
          jerseyName: updatedOrder.jerseyName,
          amount: updatedOrder.amount,
          status: updatedOrder.status,
          createdAt: updatedOrder.createdAt,
          updatedAt: updatedOrder.updatedAt,
        });
      }
    } catch (err) {
      console.log("Sheets failed but DB safe");
    }

    res.json({ status: "payment verified", order: updatedOrder });
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: "Error verifying payment" });
  }
});

app.get("/orders", async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    console.log(err);
    res.status(500).json({ error: "Failed to fetch orders" });
  }
});

app.get("/orders/:orderId", async (req, res) => {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId }).lean();

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    res.json(order);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Error fetching order" });
  }
});

app.post("/delete-order", async (req, res) => {
  try {
    const { rowIndex } = req.body;

    if (!sheetsWebhookUrl) {
      return res.status(400).json({ error: "Missing GOOGLE_SHEETS_WEBHOOK_URL" });
    }

    await axios.post(sheetsWebhookUrl, {
      action: "delete",
      rowIndex,
    });

    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Delete failed" });
  }
});

const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await mongoose.connect(mongoUri);
    console.log("MongoDB Connected");
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  } catch (err) {
    console.error("MongoDB connection failed:", err.message);
    process.exit(1);
  }
}

startServer();
