import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { createPostgresPool } from '../server/postgres.ts';

const FETCH_SIZE = 1_000;

interface RelationName {
  name: string;
}

interface SequenceCatalogRow extends RelationName {
  start_value: string;
  increment_by: string;
  min_value: string;
  max_value: string;
  cache_size: string;
  cycle: boolean;
}

export interface PostgresManifest {
  formatVersion: 2;
  tables: Array<{ name: string; rowCount: string; sha256: string }>;
  sequences: Array<SequenceCatalogRow & { last_value: string; is_called: boolean }>;
  views: Array<{ name: string; kind: 'materialized' | 'view'; definitionSha256: string }>;
  schema: {
    columns: CatalogFingerprint;
    constraints: CatalogFingerprint;
    indexes: CatalogFingerprint;
    functions: CatalogFingerprint;
    triggers: CatalogFingerprint;
  };
}

interface CatalogFingerprint {
  count: string;
  sha256: string;
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function qualifiedPublicName(value: string): string {
  return `public.${quoteIdentifier(value)}`;
}

function addFramedRow(hash: ReturnType<typeof createHash>, row: string): void {
  const content = Buffer.from(row, 'utf8');
  const length = Buffer.allocUnsafe(8);
  length.writeBigUInt64BE(BigInt(content.length));
  hash.update(length);
  hash.update(content);
}

function fingerprintDefinitions(rows: Array<{ definition: string }>): CatalogFingerprint {
  const hash = createHash('sha256');
  for (const row of rows) addFramedRow(hash, row.definition);
  return { count: rows.length.toString(), sha256: hash.digest('hex') };
}

async function schemaManifest(client: PoolClient): Promise<PostgresManifest['schema']> {
  const columns = await client.query<{ definition: string }>(`
    SELECT json_build_array(
             c.relname, c.relkind, a.attnum, a.attname,
             format_type(a.atttypid, a.atttypmod), a.attnotnull,
             a.attidentity, a.attgenerated, a.attstorage, a.attcompression,
             CASE WHEN a.attcollation = 0 THEN NULL
                  ELSE quote_ident(cn.nspname) || '.' || quote_ident(co.collname) END,
             pg_get_expr(d.adbin, d.adrelid, false)
           )::text AS definition
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      LEFT JOIN pg_collation co ON co.oid = a.attcollation
      LEFT JOIN pg_namespace cn ON cn.oid = co.collnamespace
     WHERE n.nspname = 'public'
       AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       AND a.attnum > 0
       AND NOT a.attisdropped
     ORDER BY c.relname COLLATE "C", a.attnum
  `);
  const constraints = await client.query<{ definition: string }>(`
    SELECT json_build_array(
             r.relname, con.conname, con.contype, con.condeferrable,
             con.condeferred, con.convalidated, con.connoinherit,
             pg_get_constraintdef(con.oid, false)
           )::text AS definition
      FROM pg_constraint con
      JOIN pg_class r ON r.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
     WHERE n.nspname = 'public'
     ORDER BY r.relname COLLATE "C", con.conname COLLATE "C", con.oid
  `);
  const indexes = await client.query<{ definition: string }>(`
    SELECT json_build_array(
             r.relname, x.relname, i.indisunique, i.indisprimary,
             i.indisexclusion, i.indimmediate, i.indisclustered,
             i.indisvalid, i.indisready, i.indislive, i.indisreplident,
             pg_get_indexdef(i.indexrelid, 0, false)
           )::text AS definition
      FROM pg_index i
      JOIN pg_class r ON r.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
      JOIN pg_class x ON x.oid = i.indexrelid
     WHERE n.nspname = 'public'
     ORDER BY r.relname COLLATE "C", x.relname COLLATE "C"
  `);
  const functions = await client.query<{ definition: string }>(`
    SELECT json_build_array(
             p.proname, p.prokind, pg_get_function_identity_arguments(p.oid),
             pg_get_function_result(p.oid), l.lanname, p.provolatile,
             p.prosecdef, p.proleakproof, p.proisstrict, p.proparallel,
             pg_get_functiondef(p.oid)
           )::text AS definition
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_language l ON l.oid = p.prolang
     WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
     ORDER BY p.proname COLLATE "C", pg_get_function_identity_arguments(p.oid) COLLATE "C"
  `);
  const triggers = await client.query<{ definition: string }>(`
    SELECT json_build_array(
             r.relname, t.tgname, t.tgenabled,
             pg_get_triggerdef(t.oid, false)
           )::text AS definition
      FROM pg_trigger t
      JOIN pg_class r ON r.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = r.relnamespace
     WHERE n.nspname = 'public' AND NOT t.tgisinternal
     ORDER BY r.relname COLLATE "C", t.tgname COLLATE "C"
  `);

  return {
    columns: fingerprintDefinitions(columns.rows),
    constraints: fingerprintDefinitions(constraints.rows),
    indexes: fingerprintDefinitions(indexes.rows),
    functions: fingerprintDefinitions(functions.rows),
    triggers: fingerprintDefinitions(triggers.rows),
  };
}

async function tableManifest(
  client: PoolClient,
  table: string,
): Promise<{ name: string; rowCount: string; sha256: string }> {
  const relation = qualifiedPublicName(table);
  await client.query(`
    DECLARE manifest_rows NO SCROLL CURSOR FOR
    SELECT row_to_json(manifest_row)::text AS row_json
      FROM ${relation} AS manifest_row
     ORDER BY row_to_json(manifest_row)::text COLLATE "C"
  `);

  const hash = createHash('sha256');
  let rowCount = 0n;
  try {
    while (true) {
      const batch = await client.query<{ row_json: string }>(
        `FETCH FORWARD ${FETCH_SIZE} FROM manifest_rows`,
      );
      for (const row of batch.rows) {
        addFramedRow(hash, row.row_json);
        rowCount += 1n;
      }
      if (batch.rows.length < FETCH_SIZE) break;
    }
  } finally {
    await client.query('CLOSE manifest_rows').catch(() => undefined);
  }

  return { name: table, rowCount: rowCount.toString(), sha256: hash.digest('hex') };
}

async function sequenceManifest(
  client: PoolClient,
  sequence: SequenceCatalogRow,
): Promise<SequenceCatalogRow & { last_value: string; is_called: boolean }> {
  const state = await client.query<{ last_value: string; is_called: boolean }>(
    `SELECT last_value::text, is_called FROM ${qualifiedPublicName(sequence.name)}`,
  );
  const current = state.rows[0];
  if (!current) throw new Error(`Sequence ${sequence.name} has no state`);
  return { ...sequence, ...current };
}

export async function buildPostgresManifest(connectionString: string): Promise<PostgresManifest> {
  const pool = createPostgresPool(connectionString);
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL search_path = pg_catalog');
    await client.query('SET LOCAL row_security = off');
    await client.query(`SET LOCAL statement_timeout = '120s'`);
    await client.query(`SET LOCAL idle_in_transaction_session_timeout = '120s'`);
    await client.query(`SET LOCAL timezone = 'UTC'`);
    await client.query(`SET LOCAL datestyle = 'ISO, YMD'`);
    await client.query(`SET LOCAL intervalstyle = 'iso_8601'`);
    await client.query(`SET LOCAL extra_float_digits = 3`);
    await client.query(`SET LOCAL bytea_output = 'hex'`);

    const tableNames = await client.query<RelationName>(`
      SELECT c.relname AS name
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
       ORDER BY c.relname COLLATE "C"
    `);
    const sequenceRows = await client.query<SequenceCatalogRow>(`
      SELECT c.relname AS name,
             s.seqstart::text AS start_value,
             s.seqincrement::text AS increment_by,
             s.seqmin::text AS min_value,
             s.seqmax::text AS max_value,
             s.seqcache::text AS cache_size,
             s.seqcycle AS cycle
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_sequence s ON s.seqrelid = c.oid
       WHERE n.nspname = 'public' AND c.relkind = 'S'
       ORDER BY c.relname COLLATE "C"
    `);
    const viewRows = await client.query<{ name: string; kind: 'materialized' | 'view'; definition: string }>(`
      SELECT c.relname AS name,
             CASE c.relkind WHEN 'm' THEN 'materialized' ELSE 'view' END AS kind,
             pg_get_viewdef(c.oid, false) AS definition
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
       ORDER BY c.relname COLLATE "C"
    `);

    const tables = [];
    for (const table of tableNames.rows) tables.push(await tableManifest(client, table.name));

    const sequences = [];
    for (const sequence of sequenceRows.rows) sequences.push(await sequenceManifest(client, sequence));

    const views = viewRows.rows.map(({ definition, ...view }) => ({
      ...view,
      definitionSha256: createHash('sha256').update(definition, 'utf8').digest('hex'),
    }));
    const schema = await schemaManifest(client);

    await client.query('COMMIT');
    return { formatVersion: 2, tables, sequences, views, schema };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  try {
    console.log(JSON.stringify(await buildPostgresManifest(connectionString), null, 2));
  } catch {
    console.error('PostgreSQL manifest generation failed. Check connectivity and read permissions.');
    process.exitCode = 1;
  }
}
