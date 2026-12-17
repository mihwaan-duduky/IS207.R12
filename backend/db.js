const sql = require('mssql');

let poolPromise = null;

function buildConfig() {
  return {
    server: process.env.DB_SERVER || 'localhost',
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_DATABASE || 'QuanLySanCauLong',
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || '',
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000
    },
    options: {
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
      // Keep JS Date aligned with SQL Server GETDATE() in local timezone.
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
      // Ignore rollback failure when the SQL connection already closed.
    }
    throw error;
  }
}

module.exports = {
  sql,
  getPool,
  withTransaction
};
