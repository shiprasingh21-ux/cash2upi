/**
 * Cash2Upi— Backend Server
 * Stack: Node.js + Express
 * Run: node backend_server.js
 * Port: 3001
 *
 * NOTE: This is a self-contained mock backend.
 * All data lives in-memory (no DB needed for demo).
 * Swap the in-memory store with MongoDB/Firestore for production.
 */

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

// ─────────────────────────────────────────────────────────
// IN-MEMORY DATABASE
// ─────────────────────────────────────────────────────────

// Users registered via signup
const users = new Map(); // phone → user object

// Active sessions (simple token store)
const sessions = new Map(); // token → phone

// Requests/orders posted by users
const requests = new Map(); // requestId → request object

// Transactions
const transactions = [];

// Chat messages: Map<roomId, Message[]>
const chatRooms = new Map();

// Wallet balances: phone → number
const wallets = new Map();

// ─────────────────────────────────────────────────────────
// SEED DATA — Dummy nearby users for matching demo
// Distances in meters (50–1000m range)
// ─────────────────────────────────────────────────────────

const seedUsers = [
  { phone: '9820341278', name: 'Arjun Mehta',     trust: 'verified', distance: 120,  status: 'online', role: 'gives-cash', rating: 4.8, txCount: 43, city: 'Andheri' },
  { phone: '9987654321', name: 'Priya Sharma',    trust: 'trusted',  distance: 340,  status: 'online', role: 'needs-upi',  rating: 4.6, txCount: 28, city: 'Bandra'  },
  { phone: '9765432109', name: 'Rohan Desai',     trust: 'trusted',  distance: 560,  status: 'busy',   role: 'gives-upi', rating: 4.3, txCount: 12, city: 'Worli'   },
  { phone: '8876543210', name: 'Kavya Iyer',      trust: 'verified', distance: 210,  status: 'online', role: 'needs-cash', rating: 4.9, txCount: 71, city: 'Dadar'   },
  { phone: '9123456789', name: 'Sanjay Kulkarni', trust: 'new',      distance: 780,  status: 'online', role: 'gives-cash', rating: 4.1, txCount: 6,  city: 'Goregaon'},
  { phone: '9654321870', name: 'Neha Patel',      trust: 'verified', distance: 95,   status: 'online', role: 'gives-upi', rating: 4.7, txCount: 35, city: 'Malad'   },
  { phone: '9345678901', name: 'Vikram Joshi',    trust: 'new',      distance: 920,  status: 'online', role: 'needs-upi', rating: 3.9, txCount: 4,  city: 'Santacruz'},
  { phone: '8765432109', name: 'Meera Nair',      trust: 'trusted',  distance: 450,  status: 'busy',   role: 'gives-cash', rating: 4.5, txCount: 19, city: 'Juhu'    },
  { phone: '9876543210', name: 'Rahul Gupta',     trust: 'verified', distance: 280,  status: 'online', role: 'needs-cash', rating: 4.7, txCount: 52, city: 'Andheri' },
  { phone: '9012345678', name: 'Anjali Singh',    trust: 'trusted',  distance: 670,  status: 'online', role: 'gives-upi', rating: 4.4, txCount: 23, city: 'Bandra'  },
  { phone: '8901234567', name: 'Deepak Rao',      trust: 'new',      distance: 830,  status: 'online', role: 'needs-upi', rating: 4.0, txCount: 3,  city: 'Worli'   },
  { phone: '9090909090', name: 'Fatima Sheikh',   trust: 'verified', distance: 155,  status: 'online', role: 'gives-cash', rating: 4.9, txCount: 61, city: 'Dadar'   },
];

// Seed into users map
seedUsers.forEach(u => {
  users.set(u.phone, {
    ...u,
    password: 'seeded', // seeded users don't need real password
    avatar: u.name.split(' ').map(w => w[0]).join('').toUpperCase(),
    wallet: 0,
    joinedAt: new Date(Date.now() - Math.random() * 90 * 86400000).toISOString(),
  });
  wallets.set(u.phone, Math.floor(Math.random() * 300));
});

// ─────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────

function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function authMiddleware(req, res, next) {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  if (!token || !sessions.has(token)) {
    return res.status(401).json({ error: 'Unauthorized. Please log in.' });
  }
  req.userPhone = sessions.get(token);
  req.user = users.get(req.userPhone);
  next();
}

function feeForAmount(amount) {
  if (amount <= 0) return 0;
  if (amount <= 500) return 5;
  if (amount <= 1000) return 10;
  return 15; // up to ₹2000
}

// Fisher-Yates shuffle
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─────────────────────────────────────────────────────────
// AUTH ROUTES
// ─────────────────────────────────────────────────────────

// POST /auth/signup
app.post('/auth/signup', (req, res) => {
  const { name, phone, password } = req.body;

  if (!name || !phone || !password)
    return res.status(400).json({ error: 'Name, phone and password are required.' });

  if (!/^\d{10}$/.test(phone))
    return res.status(400).json({ error: 'Phone must be exactly 10 digits.' });

  if (password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });

  if (users.has(phone))
    return res.status(409).json({ error: 'Phone number already registered.' });

  const user = {
    name: name.trim(),
    phone,
    password, // plain text for demo — hash with bcrypt in production
    trust: 'new',
    distance: Math.floor(Math.random() * 500 + 50), // mock GPS
    status: 'online',
    role: 'gives-cash',
    rating: 0,
    txCount: 0,
    city: 'Mumbai',
    avatar: name.trim().split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2),
    wallet: 0,
    joinedAt: new Date().toISOString(),
  };

  users.set(phone, user);
  wallets.set(phone, 0);

  const token = generateToken();
  sessions.set(token, phone);

  res.status(201).json({
    token,
    user: { name: user.name, phone, avatar: user.avatar, trust: user.trust, wallet: 0 },
  });
});

// POST /auth/login
app.post('/auth/login', (req, res) => {
  const { phone, password } = req.body;

  if (!phone || !password)
    return res.status(400).json({ error: 'Phone and password required.' });

  const user = users.get(phone);
  if (!user)
    return res.status(404).json({ error: 'No account found with this number.' });

  if (user.password !== password && user.password !== 'seeded')
    return res.status(401).json({ error: 'Wrong password.' });

  const token = generateToken();
  sessions.set(token, phone);

  res.json({
    token,
    user: {
      name: user.name,
      phone,
      avatar: user.avatar,
      trust: user.trust,
      wallet: wallets.get(phone) || 0,
      txCount: user.txCount,
      rating: user.rating,
    },
  });
});

// POST /auth/logout
app.post('/auth/logout', authMiddleware, (req, res) => {
  const token = req.headers['authorization']?.replace('Bearer ', '');
  sessions.delete(token);
  res.json({ success: true });
});

// ─────────────────────────────────────────────────────────
// USER / MATCH ROUTES
// ─────────────────────────────────────────────────────────

// GET /users/nearby?distance=500&trust=all&role=gives-cash
app.get('/users/nearby', authMiddleware, (req, res) => {
  const maxDist = parseInt(req.query.distance) || 1000;
  const trustFilter = req.query.trust || 'all';
  const roleFilter = req.query.role || 'all';

  let results = [];

  users.forEach((u, phone) => {
    if (phone === req.userPhone) return; // exclude self

    // Distance filter
    if (u.distance > maxDist) return;

    // Trust filter
    const trustRank = { new: 1, trusted: 2, verified: 3 };
    if (trustFilter === 'trusted' && trustRank[u.trust] < 2) return;
    if (trustFilter === 'verified' && u.trust !== 'verified') return;

    // Role filter (complementary matching)
    // If user needs cash → show people who give cash
    // If user gives cash → show people who need cash
    if (roleFilter !== 'all') {
      const complement = {
        'needs-cash': 'gives-cash',
        'gives-cash': 'needs-cash',
        'needs-upi': 'gives-upi',
        'gives-upi': 'needs-upi',
      };
      if (u.role !== complement[roleFilter]) return;
    }

    results.push({
      phone: phone.slice(0, 5) + 'XXXXX', // mask number
      name: u.name,
      avatar: u.avatar,
      trust: u.trust,
      distance: u.distance,
      status: u.status,
      role: u.role,
      rating: u.rating,
      txCount: u.txCount,
      city: u.city,
    });
  });

  // Shuffle for randomization every request
  results = shuffle(results);

  res.json({ count: results.length, users: results });
});

// GET /users/me
app.get('/users/me', authMiddleware, (req, res) => {
  const u = req.user;
  res.json({
    name: u.name,
    phone: req.userPhone,
    avatar: u.avatar,
    trust: u.trust,
    txCount: u.txCount,
    rating: u.rating,
    city: u.city,
    wallet: wallets.get(req.userPhone) || 0,
    joinedAt: u.joinedAt,
  });
});

// ─────────────────────────────────────────────────────────
// REQUEST / ORDER ROUTES
// ─────────────────────────────────────────────────────────

// POST /requests — create a new exchange request
app.post('/requests', authMiddleware, (req, res) => {
  const { amount, mode } = req.body; // mode: needs-cash | gives-cash | needs-upi | gives-upi

  if (!amount || amount <= 0)
    return res.status(400).json({ error: 'Enter a valid amount.' });

  if (amount > 2000)
    return res.status(400).json({ error: 'Limit is ₹2000 for safety reasons.' });

  const isRequester = mode === 'needs-cash' || mode === 'needs-upi';
  const fee = isRequester ? feeForAmount(amount) : 0;

  const requestId = 'REQ' + Date.now().toString().slice(-6);
  const otp = generateOTP();

  const request = {
    id: requestId,
    userPhone: req.userPhone,
    userName: req.user.name,
    amount,
    mode,
    fee,
    otp,
    status: 'open', // open | matched | completed | cancelled
    createdAt: new Date().toISOString(),
    matchedWith: null,
  };

  requests.set(requestId, request);

  res.status(201).json({
    requestId,
    otp,
    fee,
    message: isRequester
      ? `You pay ₹${amount} + ₹${fee} fee`
      : `You receive ₹${amount} (no fee)`,
  });
});

// GET /requests/:id
app.get('/requests/:id', authMiddleware, (req, res) => {
  const r = requests.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });

  // Only show OTP to the owner
  const safeRequest = { ...r };
  if (r.userPhone !== req.userPhone) delete safeRequest.otp;

  res.json(safeRequest);
});

// POST /requests/:id/match — accept/connect to a request
app.post('/requests/:id/match', authMiddleware, (req, res) => {
  const r = requests.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'open') return res.status(409).json({ error: 'Request is no longer open.' });

  r.status = 'matched';
  r.matchedWith = req.userPhone;

  // Create chat room
  const roomId = [r.userPhone, req.userPhone].sort().join('_');
  if (!chatRooms.has(roomId)) chatRooms.set(roomId, []);

  res.json({ success: true, requestId: r.id, roomId, otp: r.otp });
});

// POST /requests/:id/complete — verify OTP and complete
app.post('/requests/:id/complete', authMiddleware, (req, res) => {
  const { enteredOTP } = req.body;
  const r = requests.get(req.params.id);

  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.status !== 'matched') return res.status(400).json({ error: 'Request must be matched first.' });
  if (enteredOTP !== r.otp) return res.status(400).json({ error: 'OTP incorrect. Try again.' });

  // Deduct fee from requester's wallet
  const isRequester = r.userPhone === req.userPhone;
  if (isRequester && r.fee > 0) {
    const bal = wallets.get(r.userPhone) || 0;
    wallets.set(r.userPhone, Math.max(0, bal - r.fee));
  }

  r.status = 'completed';

  // Update tx counts
  const owner = users.get(r.userPhone);
  if (owner) owner.txCount += 1;
  const matched = users.get(r.matchedWith);
  if (matched) matched.txCount += 1;

  const txId = 'TXN' + Math.floor(Math.random() * 90000 + 10000);
  const tx = {
    id: txId,
    requestId: r.id,
    amount: r.amount,
    mode: r.mode,
    fee: r.fee,
    status: 'completed',
    parties: [r.userPhone, r.matchedWith],
    completedAt: new Date().toISOString(),
  };
  transactions.push(tx);

  res.json({ success: true, txId, message: 'Transaction complete!' });
});

// POST /requests/:id/cancel
app.post('/requests/:id/cancel', authMiddleware, (req, res) => {
  const r = requests.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  r.status = 'cancelled';
  res.json({ success: true });
});

// ─────────────────────────────────────────────────────────
// TRANSACTION HISTORY
// ─────────────────────────────────────────────────────────

// GET /transactions
app.get('/transactions', authMiddleware, (req, res) => {
  const myTxns = transactions
    .filter(t => t.parties.includes(req.userPhone))
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));

  res.json({ transactions: myTxns });
});

// ─────────────────────────────────────────────────────────
// CHAT ROUTES
// ─────────────────────────────────────────────────────────

// GET /chat/:roomId
app.get('/chat/:roomId', authMiddleware, (req, res) => {
  const msgs = chatRooms.get(req.params.roomId) || [];
  res.json({ messages: msgs });
});

// POST /chat/:roomId
app.post('/chat/:roomId', authMiddleware, (req, res) => {
  const { text } = req.body;
  if (!text?.trim()) return res.status(400).json({ error: 'Message cannot be empty.' });

  const room = chatRooms.get(req.params.roomId) || [];
  const msg = {
    id: Date.now(),
    from: req.userPhone,
    fromName: req.user.name,
    text: text.trim(),
    time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
  };
  room.push(msg);
  chatRooms.set(req.params.roomId, room);

  res.json({ message: msg });
});

// ─────────────────────────────────────────────────────────
// WALLET
// ─────────────────────────────────────────────────────────

// GET /wallet
app.get('/wallet', authMiddleware, (req, res) => {
  const balance = wallets.get(req.userPhone) || 0;
  res.json({ balance });
});

// POST /wallet/add (mock add funds)
app.post('/wallet/add', authMiddleware, (req, res) => {
  const { amount } = req.body;
  if (!amount || amount <= 0) return res.status(400).json({ error: 'Invalid amount.' });
  const current = wallets.get(req.userPhone) || 0;
  const newBal = current + parseInt(amount);
  wallets.set(req.userPhone, newBal);
  res.json({ balance: newBal });
});

// ─────────────────────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────────────────────

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    users: users.size,
    sessions: sessions.size,
    requests: requests.size,
    transactions: transactions.length,
    uptime: process.uptime().toFixed(0) + 's',
  });
});

// ─────────────────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`\n✅  Cash2UPI Backend running on http://localhost:${PORT}`);
  console.log(`📊  ${seedUsers.length} seed users loaded`);
  console.log(`🔗  Health: http://localhost:${PORT}/health\n`);
});

/*
  ─────────────────────────────────────────────────────────
  PRODUCTION NOTES:
  1. Replace in-memory Maps with MongoDB:
       mongoose.connect(process.env.MONGO_URI)
  2. Hash passwords:
       const bcrypt = require('bcrypt');
       await bcrypt.hash(password, 10)
  3. Use JWT for tokens:
       const jwt = require('jsonwebtoken');
       jwt.sign({ phone }, process.env.JWT_SECRET, { expiresIn: '7d' })
  4. Add rate limiting:
       const rateLimit = require('express-rate-limit');
  5. Use real GPS coordinates for distance calculation:
       Haversine formula → getDistanceMeters(lat1, lon1, lat2, lon2)
  ─────────────────────────────────────────────────────────
*/
