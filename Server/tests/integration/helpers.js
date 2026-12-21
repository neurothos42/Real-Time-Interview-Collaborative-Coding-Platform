'use strict';
/**
 * Integration-test infrastructure.
 *  - FakeCompiler: an HTTP server speaking the online-compiler protocol that REALLY executes code
 *    (python3 / g++ / java source launcher) so the judge pipeline is tested end to end.
 *  - FakeGemini: canned Gemini generateContent responses.
 *  - startTestApp(): real Express app + STOMP server + real MongoDB (MONGODB_URI, default localhost).
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const mongoose = require('mongoose');

const { loadConfig } = require('../../src/config/env');
const { createContainer } = require('../../src/container');
const { createApp } = require('../../src/app');
const { attachStompServer } = require('../../src/websocket/stompServer');
const { seedQuestions } = require('../../src/services/questionSeeder');
const { ensureIndexes } = require('../../src/config/db');

const MONGO_BASE = process.env.MONGODB_URI_BASE || 'mongodb://127.0.0.1:27017';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
const readBody = (req) =>
  new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => (d += c));
    req.on('end', () => resolve(d));
  });

function run(cmd, args, opts) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 60000, maxBuffer: 10 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr: stderr || (err && !stdout ? String(err.message) : '') });
    });
  });
}

async function executeCode(compiler, code, input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fakecompiler-'));
  try {
    let r;
    if (compiler.startsWith('python')) {
      fs.writeFileSync(path.join(dir, 'main.py'), code);
      r = await run('python3', ['main.py'], { cwd: dir });
    } else if (compiler.startsWith('g++')) {
      fs.writeFileSync(path.join(dir, 'main.cpp'), code);
      const c = await run('g++', ['-std=c++17', '-O0', '-o', 'main', 'main.cpp'], { cwd: dir });
      r = c.code !== 0 ? c : await run('./main', [], { cwd: dir });
    } else if (compiler.startsWith('openjdk')) {
      fs.writeFileSync(path.join(dir, 'Main.java'), code);
      r = await run('java', ['Main.java'], { cwd: dir });
    } else {
      return { output: '', error: `unknown compiler ${compiler}`, status: 'error', exit_code: 2, time: '0', memory: '0' };
    }
    return {
      output: r.stdout,
      error: r.stderr,
      status: r.code === 0 ? 'success' : 'error',
      exit_code: r.code,
      time: '0.01',
      memory: '1024',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function startFakeCompiler() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const body = JSON.parse(raw);
    calls.push({ auth: req.headers.authorization, body });
    if (req.headers.authorization !== 'testkey') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end('{"error":"bad key"}');
    }
    const result = await executeCode(body.compiler, body.code, body.input);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(result));
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}/compile`, calls, close: () => new Promise((r) => server.close(r)) };
}

async function startFakeGemini() {
  const calls = [];
  let mode = 'ok';
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const body = JSON.parse(raw);
    const prompt = body.contents[0].parts[0].text;
    calls.push({ key: req.headers['x-goog-api-key'], prompt, body });
    if (mode === 'http500') {
      res.writeHead(500);
      return res.end('boom');
    }
    let payload;
    if (prompt.includes('Generate exactly')) {
      const n = parseInt(/Generate exactly (\d+)/.exec(prompt)[1], 10);
      payload = mode === 'empty' ? { questions: [] } : { questions: Array.from({ length: n }, (_, i) => `Question ${i + 1}?`) };
    } else {
      payload = {
        overall_score: 82,
        technical_score: '77',
        communication_score: 90.9,
        problem_solving_score: 70,
        confidence_score: 65,
        strengths: ['clear', 5],
        weaknesses: ['depth'],
        improvements: ['practice'],
        question_analysis: [{ question: 'Q1', answer: 'A1', feedback: 'good', score: 8 }],
        hiring_recommendation: 'Recommended',
      };
    }
    const text = mode === 'fenced' ? '```json\n' + JSON.stringify(payload) + '\n```' : JSON.stringify(payload);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}/gemini`,
    calls,
    setMode: (m) => (mode = m),
    close: () => new Promise((r) => server.close(r)),
  };
}

/** Boots everything. Returns helpers for HTTP + WebSocket tests. */
async function startTestApp({ seed = false, corsOrigins = 'http://localhost:5173', enforceSubscriptionAuth = true } = {}) {
  const dbName = `it_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
  const compiler = await startFakeCompiler();
  const gemini = await startFakeGemini();

  const config = loadConfig({
    PORT: '0',
    CORS_ALLOWED_ORIGINS: corsOrigins,
    MONGODB_URI: `${MONGO_BASE}/${dbName}`,
    JWT_SECRET: 'integration-test-secret-0123456789abcdef',
    ONLINE_COMPILER_API_URL: compiler.url,
    ONLINE_COMPILER_API_KEY: 'testkey',
    GEMINI_API_URL: gemini.url,
    GEMINI_API_KEY: 'gk',
    SEED_QUESTIONS_ENABLED: seed ? 'true' : 'false',
  });

  await mongoose.connect(config.mongodbUri);
  await ensureIndexes();
  if (seed) await seedQuestions({ enabled: true, datasetDir: config.datasetDir });

  const services = createContainer(config);
  const app = createApp({ config, services });
  const server = http.createServer(app);
  const stomp = attachStompServer(server, { jwtUtil: services.jwtUtil, allowedOrigins: config.corsAllowedOrigins, services, enforceSubscriptionAuth });
  const port = await listen(server);
  const baseUrl = `http://127.0.0.1:${port}`;

  async function api(method, urlPath, { token, body, headers = {}, raw } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
    const res = await fetch(baseUrl + urlPath, {
      method,
      headers: h,
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, text, json, headers: res.headers };
  }

  let seq = 0;
  async function register(role, name, email) {
    email = email || `${role.toLowerCase()}${++seq}_${Date.now()}@test.com`;
    const reg = await api('POST', `/api/auth/register-${role.toLowerCase()}`, { body: { name, email, password: 'password123' } });
    if (reg.status !== 200) throw new Error(`register failed: ${reg.status} ${reg.text}`);
    const login = await api('POST', `/api/auth/login-${role.toLowerCase()}`, { body: { email, password: 'password123' } });
    if (login.status !== 200) throw new Error(`login failed: ${login.status} ${login.text}`);
    return { id: login.json.id, email, name, token: login.json.token, role };
  }

  return {
    baseUrl,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    port,
    config,
    services,
    compiler,
    gemini,
    api,
    register,
    db: mongoose.connection.db,
    async stop() {
      await stomp.close();
      await new Promise((r) => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await compiler.close();
      await gemini.close();
    },
  };
}

module.exports = { startTestApp, startFakeCompiler, startFakeGemini };
