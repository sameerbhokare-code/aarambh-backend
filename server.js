const express = require("express");
const cors = require("cors");
const Razorpay = require("razorpay");
const axios = require("axios");

const app = express();
app.use(cors());
app.use(express.json());

// 🔐 Razorpay setup
const razorpay = new Razorpay({
  key_id: process.env.rzp_test_SYJsJjK9zpXQQE,
  key_secret: process.env. j56lh4uNgL2bKBhhyaXFF3xK,
});

// 🧩 Create Order
app.post("/create-order", async (req, res) => {
  try {
    const { amount } = req.body;      

    const order = await razorpay.orders.create({
      amount: amount * 100,
      currency: "INR",
      receipt: "order_" + Date.now(),
    });

    res.json(order);
  } catch (err) {
    console.log(err);
    res.status(500).send("Error creating order");
  }
});

// 🧩 Verify Payment + Send to Google Sheets
app.post("/verify-payment", async (req, res) => {
  try {
    const data = req.body;

    // 👉 Send data to Google Sheets
    await axios.post("https://script.google.com/macros/s/AKfycbww2K3fl-ivIcAAjBRwBI2JM-TTm_KjnM6h75BjpJB3_54_k8qFXRu281Wfc3WPX8A2-A/exec", data);

    res.json({ status: "ok" });
  } catch (err) {
    console.log(err);
    res.status(500).send("Error saving data");
  }
});

app.listen(5000, () => console.log("🚀 Server running on port 5000"));