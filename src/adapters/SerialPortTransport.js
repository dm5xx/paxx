'use strict';

const { EventEmitter } = require('node:events');

/**
 * Byte transport over a serial port - the SPE Expert's USB / RS232 port (8N1, 115200 by default; the
 * amplifier adapts to lower speeds). Implements the transport port of SpeExpertDriver:
 * open(), close(), write(buffer), setLine('dtr' | 'rts', level) and the events 'data', 'close', 'error'.
 *
 * DTR/RTS are the amplifier's remote-on control lines (OpsLog: switching on works by dropping and raising
 * those lines), so the port is opened with both lines LOW and stays that way: opening the port must not
 * pulse them. Only an explicit power.on pulse changes them.
 *
 * The SerialPort class is injected (default: the `serialport` package) so the tests run without hardware.
 */
class SerialPortTransport extends EventEmitter {
  /**
   * @param {{path: string, baudRate?: number, SerialPort?: Function, log?: Function}} options
   */
  constructor({ path, baudRate = 115200, SerialPort = null, log = () => {} } = {}) {
    super();
    if (!path) throw new Error('serial path is required');
    this.path = path;
    this.baudRate = baudRate;
    this.SerialPort = SerialPort || require('serialport').SerialPort;
    this.log = log;
    this.port = null;
  }

  /** Opens the port (8N1), attaches the listeners and puts DTR/RTS low. */
  open() {
    return new Promise((resolve, reject) => {
      const port = new this.SerialPort({
        path: this.path, baudRate: this.baudRate, dataBits: 8, stopBits: 1, parity: 'none', autoOpen: false,
      });
      port.open((err) => {
        if (err) {
          reject(err);
          return;
        }
        this.port = port;
        port.on('data', (chunk) => this.emit('data', chunk));
        port.on('close', () => this.emit('close'));
        port.on('error', (e) => this.emit('error', e));
        port.set({ dtr: false, rts: false }, (setErr) => {
          if (setErr) this.log(`serial ${this.path}: could not set DTR/RTS low: ${setErr.message}`);
          resolve();
        });
      });
    });
  }

  /** Writes one frame; rejects when the port is not open. */
  write(buffer) {
    return new Promise((resolve, reject) => {
      if (!this.port) {
        reject(new Error('serial port is not open'));
        return;
      }
      this.port.write(buffer, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Drives a control line (remote-on pulse of power.on, see SpeExpertDriver). */
  setLine(line, level) {
    return new Promise((resolve, reject) => {
      if (!this.port) {
        reject(new Error('serial port is not open'));
        return;
      }
      this.port.set({ [line]: Boolean(level) }, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Closes the port (safe to call twice or before open). */
  close() {
    return new Promise((resolve) => {
      const port = this.port;
      this.port = null;
      if (!port) {
        resolve();
        return;
      }
      port.close(() => resolve());
    });
  }
}

module.exports = { SerialPortTransport };
