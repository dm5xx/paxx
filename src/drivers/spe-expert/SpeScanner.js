'use strict';

const { encodeKey, AmpFrameDecoder } = require('./frames');
const { KEYS } = require('./keys');
const { parseStatus, MODEL_BY_ID } = require('./status');

/**
 * Probes one transport for an SPE amplifier: opens it (the transports open with DTR/RTS low - the
 * remote-on lines are not pulsed), sends the STATUS key and waits for one valid status frame.
 * Resolves with the model ('2K-FA', '1.3K-FA', ...) or null (no answer, other device, port busy).
 * @param {{open: Function, close: Function, write: Function, on: Function}} transport
 * @param {number} timeoutMs  time for an answer once the port is open
 * @returns {Promise<string|null>}
 */
function probeTransport(transport, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (model) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      Promise.resolve()
        .then(() => transport.close())
        .catch(() => {})
        .then(() => resolve(model));
    };
    const decoder = new AmpFrameDecoder();
    transport.on('data', (chunk) => {
      if (done) return;
      for (const frame of decoder.push(chunk)) {
        if (frame.type !== 'status') continue;
        try {
          const status = parseStatus(frame.payload);
          finish(MODEL_BY_ID[status.id] || status.id || null);
        } catch {
          // invalid payload: keep waiting for a valid frame
        }
        return;
      }
    });
    transport.on('error', () => finish(null));
    Promise.resolve()
      .then(() => transport.open())
      .then(() => {
        if (done) return;
        timer = setTimeout(() => finish(null), timeoutMs);
        Promise.resolve()
          .then(() => transport.write(encodeKey(KEYS.STATUS)))
          .catch(() => finish(null));
      })
      .catch(() => finish(null));
  });
}

/**
 * Looks for SPE amplifiers on all serial ports of this computer. The probes run in parallel; every port
 * gets its own transport (and, with the serial helper, its own process).
 * @param {{makeTransport: (path: string) => object, list: Function, timeoutMs?: number}} options
 *   makeTransport builds the transport for a port (SerialPortTransport in tests, SerialHelperTransport
 *   in the app), list returns the serial ports of this computer
 * @returns {Promise<{path: string, model: string, manufacturer?: string}[]>}
 */
async function scanSpePorts({ makeTransport, list, timeoutMs = 800 } = {}) {
  if (typeof makeTransport !== 'function') throw new Error('makeTransport is required');
  if (typeof list !== 'function') throw new Error('list is required');
  const ports = await list();
  const results = await Promise.all(ports.map(async (port) => {
    let transport;
    try {
      transport = makeTransport(port.path);
    } catch {
      return null;
    }
    if (!transport) return null;
    const model = await probeTransport(transport, timeoutMs);
    return model ? { path: port.path, model, manufacturer: port.manufacturer || undefined } : null;
  }));
  return results.filter(Boolean);
}

module.exports = { scanSpePorts, probeTransport };
