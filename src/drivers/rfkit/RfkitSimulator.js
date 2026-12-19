'use strict';

/**
 * Simulated RF-KIT RF2K-S REST device (RFKIT API 0.9.0) for the driver tests, the app tests and the
 * UI demo. It answers the same routes as the amplifier's REST server: request({method, path, body}) ->
 * Promise<{status, body}> - the very port the driver takes, so the driver code is exercised without a
 * socket.
 *
 * Knobs: `offline` (every request rejects like a refused connection), `latencyMs`, `forward` /
 * `reflected` / `swr` (readings), `fault(text)` (the /data status text; POST /error/reset clears it),
 * `externalPort` (an external antenna switch port, reported like a real amplifier does).
 */
const { DEFAULT_TIMERS } = require('../../core/timers');

const INTERNAL_ANTENNAS = 4;

class RfkitSimulator {
  /**
   * @param {{latencyMs?: number, offline?: boolean, modifiedServer?: boolean, customName?: string,
   *          device?: string, timers?: object}} [options]
   */
  constructor({
    latencyMs = 0, offline = false, modifiedServer = false, customName = '', device = 'RF2K-S',
    timers = DEFAULT_TIMERS,
  } = {}) {
    this.latencyMs = latencyMs;
    this.offline = offline;
    this.modifiedServer = modifiedServer;
    this.timers = timers;
    this.device = device;
    this.customName = customName;
    this.requests = [];
    this.state = {
      operateMode: 'STANDBY',
      forward: 0,
      reflected: 0,
      swr: 1.0,
      temperatureC: 31.5,
      voltage: 48.2,
      current: 21.4,
      band: 20,
      frequencyHz: 14200000,
      status: '',
      interfaceError: '',
      tunerMode: 'AUTO',
      tunerSetup: 'CL',
      antennas: [
        { type: 'INTERNAL', number: 1, state: 'ACTIVE' },
        { type: 'INTERNAL', number: 2, state: 'AVAILABLE' },
        { type: 'INTERNAL', number: 3, state: 'AVAILABLE' },
        { type: 'INTERNAL', number: 4, state: 'DISABLED' },
        { type: 'EXTERNAL', state: 'AVAILABLE' },
      ],
    };
  }

  /** Sets the /data status text (the amplifier's fault words); '' clears it. */
  fault(text) {
    this.state.status = String(text || '');
  }

  /** The request function the driver calls. */
  get request() {
    return (options) => this.handle(options);
  }

  handle({ method = 'GET', path = '/', body = null } = {}) {
    const entry = { method, path: path.split('?')[0], body: body === undefined ? null : body };
    this.requests.push(entry);
    if (this.offline) return Promise.reject(new Error('connect ECONNREFUSED (simulator offline)'));
    const answer = this.route(entry);
    if (!(this.latencyMs > 0)) return Promise.resolve(answer);
    return new Promise((resolve) => {
      const timer = this.timers.setTimeout(() => resolve(answer), this.latencyMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
  }

  route({ method, path, body }) {
    const json = (status, value) => ({ status, body: JSON.stringify(value) });
    const bad = (status, reason) => json(status, { status: 'error', reason });
    const s = this.state;
    if (path === '/info' && method === 'GET') {
      return json(200, {
        device: this.device,
        custom_device_name: this.customName,
        software_version: { GUI: 200, controller: 200 },
      });
    }
    if (path === '/power' && method === 'GET') {
      return json(200, {
        temperature: { value: s.temperatureC, unit: '°C' },
        voltage: { value: s.voltage, unit: 'V' },
        current: { value: s.current, unit: 'A' },
        forward: { value: s.forward, max_value: 1600, unit: 'W' },
        reflected: { value: s.reflected, max_value: 200, unit: 'W' },
        swr: { value: s.swr, max_value: 5, unit: '' },
      });
    }
    if (path === '/data' && method === 'GET') {
      return json(200, {
        band: { value: s.band, unit: 'm' },
        frequency: { value: s.frequencyHz, unit: 'Hz' },
        status: s.status,
      });
    }
    if (path === '/operate-mode' && method === 'GET') return json(200, { operate_mode: s.operateMode });
    if (path === '/operate-mode' && method === 'PUT') {
      const parsed = this.parseBody(body);
      if (!parsed || !['OPERATE', 'STANDBY'].includes(parsed.operate_mode)) return bad(400, 'invalid operate_mode');
      s.operateMode = parsed.operate_mode;
      return json(200, { operate_mode: s.operateMode });
    }
    if (path === '/antennas' && method === 'GET') return json(200, { antennas: s.antennas });
    if (path === '/antennas/active' && method === 'PUT') return this.activateAntenna(body, json, bad);
    if (path === '/tuner' && method === 'GET') {
      return json(200, {
        mode: s.tunerMode,
        setup: s.tunerSetup,
        L: { value: 12, unit: '' },
        C: { value: 140, unit: '' },
        tuned_frequency: { value: s.frequencyHz, unit: 'Hz' },
        segment_size: { value: 10000, unit: 'Hz' },
      });
    }
    if (path === '/tuner' && method === 'PUT') {
      if (!this.modifiedServer) return bad(405, 'method not allowed');
      const parsed = this.parseBody(body);
      if (!parsed || parsed.tuner_mode !== 'START') return bad(400, 'invalid tuner_mode');
      s.tunerMode = 'AUTO_TUNING_FROM_AUTO';
      return json(200, { tuner_mode: 'START' });
    }
    if (path === '/operational-interface' && method === 'GET') {
      return json(200, { operational_interface: 'CAT', error: s.interfaceError });
    }
    if (path === '/error/reset' && method === 'POST') {
      s.status = '';
      s.interfaceError = '';
      return { status: 200, body: '' };
    }
    return bad(404, `no route ${method} ${path}`);
  }

  activateAntenna(body, json, bad) {
    const parsed = this.parseBody(body);
    if (!parsed || parsed.type !== 'INTERNAL') return bad(400, 'only internal antennas can be selected');
    const target = this.state.antennas.find((a) => a.type === 'INTERNAL' && a.number === parsed.number);
    if (!target) return bad(400, 'unknown antenna');
    if (target.state === 'DISABLED') return bad(409, 'antenna is disabled');
    for (const antenna of this.state.antennas) {
      if (antenna.type !== 'INTERNAL') continue;
      if (antenna.state !== 'DISABLED') antenna.state = antenna.number === target.number ? 'ACTIVE' : 'AVAILABLE';
    }
    return json(200, target);
  }

  parseBody(body) {
    if (body === null || body === undefined) return null;
    try {
      const parsed = JSON.parse(typeof body === 'string' ? body : JSON.stringify(body));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
}

module.exports = { RfkitSimulator, INTERNAL_ANTENNAS };
