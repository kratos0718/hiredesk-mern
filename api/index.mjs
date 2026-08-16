/**
 * Vercel serverless entry point.
 *
 * The long-running server in server/src/index.ts opens a database connection
 * once at boot. A serverless function has no boot: every request may land in a
 * fresh container, and the container is frozen between invocations. So the
 * connection is cached on globalThis and reused whenever the platform happens
 * to reuse the container — without it, each request would open a new pool and
 * quickly exhaust the Atlas connection limit.
 */
import mongoose from 'mongoose';
import { createApp } from '../server/dist/app.js';

const globalRef = globalThis;
globalRef.__hiredesk ??= { conn: null, app: null };

async function connect() {
  if (mongoose.connection.readyState === 1) return;

  globalRef.__hiredesk.conn ??= mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 10_000,
    // Serverless containers are short-lived and numerous; a small pool per
    // container keeps the total under the Atlas free-tier cap.
    maxPoolSize: 5,
  });

  try {
    await globalRef.__hiredesk.conn;
  } catch (err) {
    // Clear the cached promise so the next request retries instead of
    // permanently reusing a rejected connection.
    globalRef.__hiredesk.conn = null;
    throw err;
  }
}

globalRef.__hiredesk.app ??= createApp();

export default async function handler(req, res) {
  try {
    await connect();
  } catch (err) {
    console.error('[api] database connection failed:', err);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ success: false, message: 'Database unavailable' }));
    return;
  }

  return globalRef.__hiredesk.app(req, res);
}
