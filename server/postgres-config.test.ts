import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, type PoolConfig } from 'pg';
import { createPostgresPool } from './postgres.ts';

function options(pool: ReturnType<typeof createPostgresPool>): PoolConfig {
  return pool.options;
}

function parsedClient(pool: ReturnType<typeof createPostgresPool>) {
  return new Client(pool.options) as unknown as {
    host: string;
    ssl: false | { rejectUnauthorized: boolean; ca?: string };
    enableChannelBinding: boolean;
  };
}

test('keeps local PostgreSQL connections unencrypted', async () => {
  const pool = createPostgresPool('postgresql://user:password@localhost:5432/skynet', {}, {});
  try {
    assert.equal(options(pool).ssl, false);
    assert.equal(options(pool).enableChannelBinding, false);
  } finally {
    await pool.end();
  }
});

test('uses verified TLS and optional CA material for remote PostgreSQL', async () => {
  const caCert = '-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----';
  const pool = createPostgresPool(
    'postgresql://user:password@example.neon.tech/skynet?sslmode=no-verify&ssl=false',
    {},
    { caCert },
  );
  try {
    const client = parsedClient(pool);
    assert.deepEqual(client.ssl, { rejectUnauthorized: true, ca: caCert });
    assert.equal(client.enableChannelBinding, true);
    assert.doesNotMatch(String(options(pool).connectionString), /ssl(?:mode)?=/);
  } finally {
    await pool.end();
  }
});

test('pins Railway private mode to its expected internal hostname', async () => {
  const privateHost = 'skynet-postgres.railway.internal';
  const pool = createPostgresPool(
    `postgresql://user:password@${privateHost}:5432/skynet?sslmode=require&channel_binding=require`,
    {},
    { privateHost: privateHost.toUpperCase() },
  );
  try {
    const client = parsedClient(pool);
    assert.equal(client.host, privateHost);
    assert.deepEqual(client.ssl, { rejectUnauthorized: true });
    assert.equal(client.enableChannelBinding, true);
  } finally {
    await pool.end();
  }
});

test('rejects public, mismatched, or overridable connections in Railway private mode', () => {
  const privateHost = 'skynet-postgres.railway.internal';
  assert.throws(
    () => createPostgresPool('postgresql://user:secret@public.proxy.example/skynet', {}, { privateHost }),
    { message: 'DATABASE_URL host must match DATABASE_PRIVATE_HOST' },
  );
  for (const query of ['host=public.proxy.example', 'port=6543', 'ssl=no-verify']) {
    assert.throws(
      () => createPostgresPool(
        `postgresql://user:secret@${privateHost}/skynet?${query}`,
        {},
        { privateHost },
      ),
      { message: 'DATABASE_URL must not override private host, port, or TLS settings' },
    );
  }
  for (const query of ['sslmode=no-verify', 'channel_binding=disable']) {
    assert.throws(
      () => createPostgresPool(
        `postgresql://user:secret@${privateHost}/skynet?${query}`,
        {},
        { privateHost },
      ),
      { message: 'DATABASE_URL must not weaken private TLS settings' },
    );
  }
  assert.throws(
    () => createPostgresPool(
      `postgresql://user:secret@${privateHost}/skynet`,
      { ssl: { rejectUnauthorized: false } },
      { privateHost },
    ),
    { message: 'Pool overrides must not replace private host, port, or TLS settings' },
  );
  assert.throws(
    () => createPostgresPool(
      'postgresql://user:secret@postgres.example/skynet',
      {},
      { privateHost: 'postgres.example' },
    ),
    { message: 'DATABASE_PRIVATE_HOST must be a Railway private DNS hostname' },
  );
  for (const malformed of ['', 'postgres%2Erailway.internal', '-postgres.railway.internal']) {
    assert.throws(
      () => createPostgresPool(
        `postgresql://user:secret@${privateHost}/skynet`,
        {},
        { privateHost: malformed },
      ),
      { message: 'DATABASE_PRIVATE_HOST must be a Railway private DNS hostname' },
    );
  }
});

test('reads Railway private connection controls from the normal environment path', async () => {
  const previousHost = process.env.DATABASE_PRIVATE_HOST;
  const previousCa = process.env.DATABASE_CA_CERT;
  const privateHost = 'skynet-postgres.railway.internal';
  const caCert = '-----BEGIN CERTIFICATE-----\nenvironment\n-----END CERTIFICATE-----';
  process.env.DATABASE_PRIVATE_HOST = privateHost;
  process.env.DATABASE_CA_CERT = caCert;
  let pool: ReturnType<typeof createPostgresPool> | undefined;
  try {
    pool = createPostgresPool(`postgresql://user:password@${privateHost}:5432/skynet`);
    const client = parsedClient(pool);
    assert.equal(client.host, privateHost);
    assert.deepEqual(client.ssl, { rejectUnauthorized: true, ca: caCert });
    assert.equal(client.enableChannelBinding, true);
  } finally {
    await pool?.end();
    if (previousHost === undefined) delete process.env.DATABASE_PRIVATE_HOST;
    else process.env.DATABASE_PRIVATE_HOST = previousHost;
    if (previousCa === undefined) delete process.env.DATABASE_CA_CERT;
    else process.env.DATABASE_CA_CERT = previousCa;
  }
});
