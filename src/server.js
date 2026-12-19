
require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 10_000,
  pingInterval: 25_000,
  pingTimeout: 20_000
});

const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.SESSION_SECRET || 'development-only-change-me';

const waiting = [];
const users = new Map();
const blockedPairs = new Set();
const recentPairs = new Map();

const reportInsert = db.prepare(
  'INSERT INTO reports (reporter_hash, reported_hash, reason) VALUES (?, ?, ?)'
);

app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: '10kb' }));
app.use('/api/', rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false
}));

app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', service: 'NUB STRANGERS' })
);

app.use(express.static(require('path').join(__dirname, '..', 'public')));
app.get('*', (_req, res) =>
  res.sendFile(require('path').join(__dirname, '..', 'public', 'index.html'))
);

function broadcastOnlineCount() {
  io.emit('online-count', users.size);
}

function hash(value) {
  return crypto.createHmac('sha256', SECRET).update(value).digest('hex');
}

function pairKey(a, b) {
  return [a, b].sort().join(':');
}

function isBlocked(a, b) {
  return blockedPairs.has(pairKey(a, b));
}

function isRecent(a, b) {
  const until = recentPairs.get(pairKey(a, b)) || 0;
  return until > Date.now();
}

function rememberPair(a, b) {
  recentPairs.set(pairKey(a, b), Date.now() + 30 * 60 * 1000);
}

function removeFromQueue(id) {
  const i = waiting.indexOf(id);
  if (i !== -1) waiting.splice(i, 1);
}

function endChat(id, notify = true) {
  const user = users.get(id);
  if (!user) return;

  removeFromQueue(id);

  if (user.partner) {
    const partnerId = user.partner;
    const partner = users.get(partnerId);
    user.partner = null;

    if (partner) {
      partner.partner = null;
      if (notify) io.to(partnerId).emit('partner-left');
    }
  }

  if (notify) io.to(id).emit('chat-ended');
}

function findPartner(id) {
  const user = users.get(id);
  if (!user || user.partner) return;

  removeFromQueue(id);

  const candidates = waiting.slice().sort(() => Math.random() - 0.5);
  let candidateId = null;

  for (const otherId of candidates) {
    const other = users.get(otherId);

    if (!other || other.partner || otherId === id) continue;
    if (isBlocked(id, otherId) || isRecent(id, otherId)) continue;

    candidateId = otherId;
    break;
  }

  if (!candidateId) {
    waiting.push(id);
    io.to(id).emit('searching');
    return;
  }

  removeFromQueue(candidateId);

  const other = users.get(candidateId);
  if (!other) {
    waiting.push(id);
    return;
  }

  user.partner = candidateId;
  other.partner = id;

  rememberPair(id, candidateId);

  const room = pairKey(id, candidateId);

  io.sockets.sockets.get(id)?.join(room);
  io.sockets.sockets.get(candidateId)?.join(room);

  io.to(id).emit('matched');
  io.to(candidateId).emit('matched');
}

io.on('connection', socket => {
  const identity = hash(socket.handshake.address || socket.id);

  users.set(socket.id, {
    partner: null,
    identity,
    messageTimes: []
  });

  // Update live online count
  broadcastOnlineCount();

  socket.on('find-stranger', () => {
    const user = users.get(socket.id);
    if (!user || user.partner) return;
    findPartner(socket.id);
  });

  socket.on('next-stranger', () => {
    const user = users.get(socket.id);
    if (!user) return;

    endChat(socket.id);
    findPartner(socket.id);
  });

  socket.on('send-message', payload => {
    const user = users.get(socket.id);
    if (!user || !user.partner) return;

    const message = typeof payload?.text === 'string'
      ? payload.text.trim()
      : '';

    if (!message || message.length > 1000) {
      return socket.emit(
        'chat-error',
        'Message must be between 1 and 1000 characters.'
      );
    }

    const now = Date.now();

    user.messageTimes = user.messageTimes.filter(
      t => now - t < 10_000
    );

    if (user.messageTimes.length >= 12) {
      return socket.emit(
        'chat-error',
        'You are sending messages too quickly. Please slow down.'
      );
    }

    user.messageTimes.push(now);

    const partner = users.get(user.partner);
    if (!partner) return endChat(socket.id);

    const room = pairKey(socket.id, user.partner);

    io.to(room).emit('new-message', {
      text: message,
      sender: socket.id,
      time: now
    });
  });

  socket.on('report-user', payload => {
    const user = users.get(socket.id);
    if (!user || !user.partner) return;

    const partnerId = user.partner;
    const partner = users.get(partnerId);

    const allowed = [
      'harassment',
      'spam',
      'inappropriate',
      'other'
    ];

    const reason = allowed.includes(payload?.reason)
      ? payload.reason
      : 'other';

    if (partner) {
      reportInsert.run(user.identity, partner.identity, reason);
    }

    blockedPairs.add(
      pairKey(user.identity, partner?.identity || partnerId)
    );

    socket.emit('report-received');

    endChat(socket.id);
    findPartner(socket.id);
  });

  socket.on('disconnect', () => {
    endChat(socket.id);
    users.delete(socket.id);

    // Update count when someone leaves
    broadcastOnlineCount();
  });
});

// Clean old pair records
setInterval(() => {
  const now = Date.now();

  for (const [key, until] of recentPairs) {
    if (until <= now) recentPairs.delete(key);
  }

  if (recentPairs.size > 20_000) {
    recentPairs.clear();
  }
}, 60_000).unref();

server.listen(PORT, () => {
  console.log(`NUB STRANGERS running on http://localhost:${PORT}`);
});
