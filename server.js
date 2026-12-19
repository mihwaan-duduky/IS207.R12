const path = require('path');
const express = require('express');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { releaseExpiredHolds } = require('./backend/helpers');
const { attachUser, errorHandler, verifyCsrf } = require('./backend/middleware');
const authRoutes = require('./backend/routes/auth');
const bookingRoutes = require('./backend/routes/bookings');
const membershipRoutes = require('./backend/routes/memberships');
const orderRoutes = require('./backend/routes/orders');
const supportRoutes = require('./backend/routes/support');
const staffRoutes = require('./backend/routes/staff');
const webhookRoutes = require('./backend/routes/webhooks');

const app = express();
const FRONTEND_DIR = path.join(__dirname, 'nguoi-1-frontend');

app.use(express.json({ limit: '1mb' }));

if (process.env.CORS_ORIGIN) {
  const allowedOrigins = new Set(
    process.env.CORS_ORIGIN.split(',').map(origin => origin.trim()).filter(Boolean)
  );
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-XSRF-TOKEN, X-Webhook-Secret');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
}

app.use('/api', attachUser);
app.use('/api', verifyCsrf);

app.use('/api', authRoutes);
app.use('/api', bookingRoutes);
app.use('/api', membershipRoutes);
app.use('/api', orderRoutes);
app.use('/api', supportRoutes);
app.use('/api', staffRoutes);
app.use('/api', webhookRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Không tìm thấy endpoint API.' });
});

app.use(express.static(FRONTEND_DIR));
app.get('/', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

app.use(errorHandler);

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const cleanupTimer = setInterval(() => {
    releaseExpiredHolds().catch(() => {});
  }, 60 * 1000);
  cleanupTimer.unref();

  app.listen(port, () => {
    console.log(`San Nha server listening at http://localhost:${port}`);
  });
}

module.exports = app;
