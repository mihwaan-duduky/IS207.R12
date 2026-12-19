const sql = require('mssql');

let poolPromise = null;

function buildConfig() {
  const instanceName = (process.env.DB_INSTANCE || '').trim();
  const port = process.env.DB_PORT ? Number(process.env.DB_PORT) : 1433;

  return {
    server: process.env.DB_SERVER || 'localhost',
    ...(instanceName ? {} : { port }),
    database: process.env.DB_DATABASE || 'QuanLySanCauLong',
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || '',
    connectionTimeout: Number(process.env.DB_CONNECTION_TIMEOUT || 5000),
    requestTimeout: Number(process.env.DB_REQUEST_TIMEOUT || 10000),
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000
    },
    options: {
      ...(instanceName ? { instanceName } : {}),
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
      useUTC: false
    }
  };
}

async function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(buildConfig())
      .connect()
      .catch(error => {
        poolPromise = null;
        console.error('[DB Pool Error]', error);
        throw error;
      });
  }
  return poolPromise;
}

async function withTransaction(callback) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const result = await callback(transaction);
    await transaction.commit();
    return result;
  } catch (error) {
    try {
      await transaction.rollback();
    } catch {
      // Bỏ qua nếu kết nối SQL đã đóng.
    }
    throw error;
  }
}

module.exports = {
  sql,
  getPool,
  withTransaction
};