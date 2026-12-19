'use strict';

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

/** Default location of the helper exe: resources/SerialHelper.exe next to the sources. */
const HELPER_REL = path.join('resources', 'SerialHelper.exe');

/**
 * Finds the serial helper exe: in the packaged app it is unpacked from the asar
 * (`asarUnpack: resources/SerialHelper.exe`), in the sources it sits in `resources/`.
 * @param {string|null} [explicit]  test hook / override
 * @returns {string}
 */
function resolveHelperPath(explicit = null) {
  if (explicit) return explicit;
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', HELPER_REL));
  candidates.push(path.join(__dirname, '..', '..', HELPER_REL));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(`serial helper not found (looked in ${candidates.join(', ')})`);
  return found;
}

/**
 * Byte transport over the Paxx serial helper (tools/serial-helper/SerialHelper.cs ->
 * resources/SerialHelper.exe). Same port as SerialPortTransport (open, close, write, setLine('dtr'|'rts',
 * level) and the events 'data', 'close', 'error'), so SpeExpertDriver and SpeScanner do not care which
 * one is used.
 *
 * Why: the Node `serialport` addon delivers FTDI replies late and split on Windows (a status frame came
 * only with the next write or on close), while .NET SerialPort reads the same port cleanly (measured
 * 35-110 ms per status request). The helper owns the COM port (DTR/RTS low, no handshake) and speaks a
 * line protocol over stdin/stdout: `OPENED | RX <hex> | ERR <text> | CLOSED` in, `TX <hex> | DTR 0|1 |
 * RTS 0|1 | Q` out.
 */
class SerialHelperTransport extends EventEmitter {
  /**
   * @param {{path: string, baudRate?: number, helperPath?: string|null, log?: Function,
   *          openTimeoutMs?: number, closeTimeoutMs?: number, spawnImpl?: Function}} options
   *   helperPath / spawnImpl are test hooks
   */
  constructor({
    path: portPath, baudRate = 115200, helperPath = null, log = () => {},
    openTimeoutMs = 8000, closeTimeoutMs = 1500, spawnImpl = null,
  } = {}) {
    super();
    if (!portPath) throw new Error('serial path is required');
    this.path = portPath;
    this.baudRate = baudRate;
    this.helperPath = helperPath;
    this.log = log;
    this.openTimeoutMs = openTimeoutMs;
    this.closeTimeoutMs = closeTimeoutMs;
    this.spawnImpl = spawnImpl || spawn;
    this.child = null;
    this.portOpen = false;
    this.closing = false;
  }

  /** Starts the helper and resolves when it reports OPENED (rejects with the helper's ERR text). */
  open() {
    return new Promise((resolve, reject) => {
      let helper;
      try {
        helper = resolveHelperPath(this.helperPath);
      } catch (e) {
        reject(e);
        return;
      }
      this.closing = false;
      this.portOpen = false;
      let child;
      try {
        child = this.spawnImpl(helper, ['--port', this.path, '--baud', String(this.baudRate)], {
          windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        });
      } catch (e) {
        reject(new Error(`serial helper failed to start: ${e.message}`));
        return;
      }
      this.child = child;
      let settled = false;
      let buffer = '';
      const fail = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.child = null;
        this.portOpen = false;
        try {
          child.kill();
        } catch {
          // already gone
        }
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error(`serial helper did not open ${this.path}`)), this.openTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      child.on('error', (e) => fail(new Error(`serial helper failed: ${e.message}`)));
      child.on('exit', () => {
        if (!settled) {
          fail(new Error(`serial helper exited before opening ${this.path}`));
          return;
        }
        if (this.child !== child) return;
        this.child = null;
        this.portOpen = false;
        if (!this.closing) this.emit('close');
      });
      child.stdout.on('data', (chunk) => {
        buffer += chunk.toString('ascii');
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          if (line === 'OPENED') {
            if (settled) continue;
            settled = true;
            clearTimeout(timer);
            this.portOpen = true;
            resolve();
          } else if (line.startsWith('RX ')) {
            const bytes = Buffer.from(line.slice(3), 'hex');
            if (bytes.length) this.emit('data', bytes);
          } else if (line.startsWith('ERR ')) {
            const message = line.slice(4);
            if (!settled) fail(new Error(message));
            else if (!this.closing) this.emit('error', new Error(message));
          }
          // CLOSED ends the child; the exit handler reports it
        }
      });
    });
  }

  /** Sends one control line to the helper; rejects when the port is not open. */
  command(line) {
    return new Promise((resolve, reject) => {
      const child = this.child;
      if (!child || !this.portOpen) {
        reject(new Error('serial port is not open'));
        return;
      }
      child.stdin.write(`${line}\n`, (err) => (err ? reject(err) : resolve()));
    });
  }

  /** Writes one frame to the amplifier. */
  write(buffer) {
    return this.command(`TX ${Buffer.from(buffer).toString('hex')}`);
  }

  /** Drives a control line (remote-on pulse of power.on, see SpeExpertDriver). */
  setLine(line, level) {
    return this.command(`${line.toUpperCase()} ${level ? '1' : '0'}`);
  }

  /** Asks the helper to close the port; kills it when it does not exit in time. Safe to call twice. */
  close() {
    return new Promise((resolve) => {
      const child = this.child;
      this.child = null;
      this.portOpen = false;
      if (!child) {
        resolve();
        return;
      }
      this.closing = true;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        resolve();
      };
      child.once('exit', finish);
      try {
        child.stdin.write('Q\n');
      } catch {
        // helper already gone
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // already gone
        }
        finish();
      }, this.closeTimeoutMs);
      if (typeof killTimer.unref === 'function') killTimer.unref();
    });
  }
}

module.exports = { SerialHelperTransport, resolveHelperPath, HELPER_REL };
