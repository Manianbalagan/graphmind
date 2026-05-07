import neo4j, { Driver, Session } from 'neo4j-driver';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';

let driver: Driver | null = null;

function loadEnv(): void {
  // Walk up from cwd until we find a .env file (max 6 levels)
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const envPath = resolve(dir, '.env');
    if (existsSync(envPath)) {
      const lines = readFileSync(envPath, 'utf-8').split('\n');
      for (const line of lines) {
        const match = line.match(/^([^#=]+)=(.*)$/);
        if (match) process.env[match[1].trim()] = match[2].trim();
      }
      return;
    }
    const parent = dirname(dir);
    if (parent === dir) break;  // reached fs root
    dir = parent;
  }
}

export function getDriver(): Driver {
  if (driver) return driver;
  loadEnv();
  const uri      = process.env.NEO4J_URI      ?? 'bolt://localhost:7687';
  const user     = process.env.NEO4J_USER     ?? 'neo4j';
  const password = process.env.NEO4J_PASSWORD;
  if (!password) {
    throw new Error(
      'NEO4J_PASSWORD is not set. Create a .env file with NEO4J_PASSWORD=<your-password> ' +
      'or set the environment variable before starting GraphMind.'
    );
  }
  driver = neo4j.driver(uri, neo4j.auth.basic(user, password), {
    maxConnectionPoolSize: 10,
    connectionTimeout: 5000,
  });
  return driver;
}

export async function closeDriver(): Promise<void> {
  if (driver) {
    await driver.close();
    driver = null;
  }
}

export function getSession(): Session {
  return getDriver().session();
}

/** Recursively convert Neo4j Integer objects and Node/Relationship objects to plain JS values */
function convertValue(v: unknown): unknown {
  if (v === null || v === undefined) return v;
  // Neo4j Integer
  if (neo4j.isInt(v as never)) return (v as { toNumber(): number }).toNumber();
  // Neo4j Node / Relationship (has .properties)
  if (typeof v === 'object' && v !== null && 'properties' in v) {
    return convertRecord(v as Record<string, unknown>);
  }
  if (Array.isArray(v)) return v.map(convertValue);
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = convertValue(val);
    }
    return out;
  }
  return v;
}

function convertRecord(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props)) out[k] = convertValue(v);
  return out;
}

export async function runQuery<T = Record<string, unknown>>(
  cypher: string,
  params: Record<string, unknown> = {}
): Promise<T[]> {
  const session = getSession();
  try {
    const result = await session.run(cypher, params);
    return result.records.map((r) => {
      const obj: Record<string, unknown> = {};
      for (const key of r.keys) obj[key as string] = convertValue(r.get(key as string));
      return obj as T;
    });
  } finally {
    await session.close();
  }
}

export async function verifyConnectivity(): Promise<void> {
  await getDriver().verifyConnectivity();
}
