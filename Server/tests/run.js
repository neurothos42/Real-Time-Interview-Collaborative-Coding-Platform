'use strict';
/** Runs a test suite with the built-in Node test runner (works on Node 18+; no globs needed). */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const suite = process.argv[2] || 'unit';
const dir = path.join(__dirname, suite);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).sort().map((f) => path.join(dir, f));
const args = ['--test', '--test-concurrency=1', ...files];
if (suite === 'integration') args.splice(1, 0, '--test-timeout=240000');
const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
