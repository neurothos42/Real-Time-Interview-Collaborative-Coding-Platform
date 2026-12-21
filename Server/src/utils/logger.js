'use strict';

const level = (process.env.LOG_LEVEL || 'info').toLowerCase();
const order = { debug: 10, info: 20, warn: 30, error: 40 };
const enabled = (l) => order[l] >= (order[level] || 20);
const stamp = () => new Date().toISOString();

module.exports = {
  debug: (...a) => enabled('debug') && console.debug(stamp(), 'DEBUG', ...a),
  info: (...a) => enabled('info') && console.log(stamp(), 'INFO ', ...a),
  warn: (...a) => enabled('warn') && console.warn(stamp(), 'WARN ', ...a),
  error: (...a) => enabled('error') && console.error(stamp(), 'ERROR', ...a),
};
