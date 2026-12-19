'use strict';

const { encodeKey, AmpFrameDecoder } = require('./frames');
const { KEYS } = require('./keys');
const { parseStatus, MODEL_BY_ID } = require('./status');

/**
 * Probes one serial port for an SPE amplifier: opens it (115200 8N1, DTR/RTS low - the remote-on lines are
 * not pulsed), sends the STATUS key and waits for one valid status frame. Resolves with the model
 * ('2K-FA', '1.3K-FA', ...) or null (no answer, other device, port busy).
 * @returns {Promise<string|null>}
 */
function probePort(SerialPort, portPath, timeoutMs) {
  return new Promise((resolve) => {
    let port;
    try {
      port = new SerialPort({
        path: portPath, baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', autoOpen: false,
      });
    } catch {
      resolve(null);
      return;
    }
    let done = false;
    let timer = null;
    const finish = (model) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        port.close(() => resolve(model));
      } catch {
        resolve(model);
      }
    };
    timer = setTimeout(() => finish(null), timeoutMs);
    const decoder = new AmpFrameDecoder();
    port.on('data', (chunk) => {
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
    port.on('error', () => finish(null));
    port.open((err) => {
      if (err) {
        finish(null);
        return;
      }
      port.set({ dtr: false, rts: false }, () => {
        if (!done) port.write(encodeKey(KEYS.STATUS), () => {});
      });
    });
  });
}

/**
 * Looks for SPE amplifiers on all serial ports of this computer.
 * @param {{SerialPort?: Function, list?: Function, timeoutMs?: number}} [options]
 *   SerialPort: class (default: the serialport package), list: port lister (default: SerialPort.list())
 * @returns {Promise<{path: string, model: string, manufacturer?: string}[]>}
 */
async function scanSpePorts({ SerialPort = null, list = null, timeoutMs = 800 } = {}) {
  const PortClass = SerialPort || require('serialport').SerialPort;
  const ports = await (list ? list() : PortClass.list());
  const found = [];
  for (const port of ports) {
    const model = await probePort(PortClass, port.path, timeoutMs);
    if (model) found.push({ path: port.path, model, manufacturer: port.manufacturer || undefined });
  }
  return found;
}

module.exports = { scanSpePorts, probePort };
