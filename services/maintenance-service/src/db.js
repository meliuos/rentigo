const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
// A connection closed by PostgreSQL while idle in the pool (restart, network cut) is reported as an
// 'error' event; with no listener, Node.js stops the whole service. The pool drops that connection
// and opens a new one on the next query.
pool.on('error', (err) => console.error('maintenance_db idle client error:', err.message));

async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, inTransaction };
