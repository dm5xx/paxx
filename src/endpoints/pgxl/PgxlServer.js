'use strict';

const net = require('node:net');
const { OUTCOME } = require('../../core/model/outcomes');
const { EarlyReplyGate } = require('../../core/bridge/EarlyReply');
const { DEFAULT_TIMERS } = require('../../core/timers');
const { statusLine } = require('./PgxlStatusFormatter');

/** Default command source of a PGXL endpoint (next to `ui` and `http`); one per endpoint via `source`. */
const SOURCE = 'pgxl';
/** Firmware version announced in the banner `V3.9.9` (a PGXL firmware the clients know). */
const PROTOCOL_VERSION = '3.9.9';
/** Refusal codes a real PGXL uses (AetherSDR protocol tests): non-zero code with an empty body. */
const CODE_BAD_PARAMETER = '50000013';
const CODE_UNKNOWN_COMMAND = '50000015';
/** Longest request line; a client that sends more without a line end is dropped (no command is near this). */
const MAX_LINE_BYTES = 4096;
/** Unsent replies per client; above it the client does not read any more and is dropped. */
const MAX_QUEUED_BYTES = 256 * 1024;
/** TCP keep-alive probe delay: a client that vanished without FIN/RST is found and its socket freed. */
const KEEPALIVE_MS = 30000;

/**
 * Emulated PowerGenius XL on TCP (default port 9008) for clients like OpsLog or AetherSDR
 * (docs/protocol/pgxl-client-expectations.md):
 *
 *   banner   `V<version>\r\n` on every connection
 *   request  `C<seq>|<command>\n`   (LF; CR is tolerated)
 *   reply    `R<seq>|<code>|<body>`  code 0 = OK, non-zero = refusal with an empty body
 *   alert    `M|<text>`              unsolicited, for failures that arrive after the early OK
 *
 * Commands: `status`, `operate=1|0` (OpsLog's bare key=value switch -> generic `operate.set`), `info`,
 * `setup read`, `ping`, `ifconf/catradio/flexradio read`. Unknown commands are refused with 50000015,
 * `setup` writes (fan mode, nickname ... the SPE driver cannot set them) with 50000013 - never a silent OK.
 *
 * Timing: `status` is answered at once from the last snapshot. `operate=1|0` is answered by the early OK
 * (EarlyReplyGate with `earlyReplyDelayMs`), because the SPE needs a key sequence and a status read-back.
 * A failure or unknown outcome sends an `M|` alert; the following status polls show the real state.
 */
class PgxlServer {
  /**
   * @param {{router: object, port?: number, host?: string, source?: string, earlyReplyDelayMs?: number,
   *          timers?: object, log?: Function}} options  source: the router source this endpoint is (bind it
   *   with `router.bind(source, amplifierId)`; several PGXL endpoints, one per amplifier, each need their own)
   */
  constructor({
    router, port = 9008, host = '127.0.0.1', source = SOURCE, earlyReplyDelayMs = 0, timers = DEFAULT_TIMERS,
    log = () => {},
  } = {}) {
    if (!router) throw new Error('router is required');
    this.router = router;
    this.port = port;
    this.host = host;
    this.source = source;
    this.earlyReplyDelayMs = earlyReplyDelayMs;
    this.timers = timers;
    this.log = log;
    this.server = null;
    this.sockets = new Set();
  }

  /** Starts listening; resolves with the bound address (port 0 = any free port). */
  listen() {
    this.server = net.createServer((socket) => this.handleConnection(socket));
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        const address = this.server.address();
        resolve({ host: address.address, port: address.port });
      });
    });
  }

  /** Closes the listener and every client connection. */
  close() {
    if (!this.server) return Promise.resolve();
    const server = this.server;
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }

  handleConnection(socket) {
    socket.setNoDelay(true);
    socket.setKeepAlive(true, KEEPALIVE_MS);
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    this.log(`pgxl: client connected from ${socket.remoteAddress}:${socket.remotePort}`);
    socket.write(`V${PROTOCOL_VERSION}\r\n`);
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      const parts = buffer.split(/\r\n|\r|\n/);
      buffer = parts.pop();
      for (const line of parts) {
        if (line) this.handleLine(socket, line);
      }
      if (buffer.length > MAX_LINE_BYTES) {
        this.log(`pgxl: client ${socket.remoteAddress} sent ${buffer.length} bytes without a line end, dropped`);
        socket.destroy();
      }
    });
  }

  handleLine(socket, line) {
    const m = /^C(\d+)\|(.*)$/.exec(line);
    if (!m) {
      this.log(`pgxl: line without sequence ignored: ${line}`);
      return;
    }
    this.handleCommand(socket, m[1], m[2].trim());
  }
  handleCommand(socket, seq, command) {
    if (command === 'status') return this.reply(socket, seq, '0', this.currentStatus());
    if (command === 'operate=1') return this.operate(socket, seq, true);
    if (command === 'operate=0') return this.operate(socket, seq, false);
    if (command === 'info') {
      return this.reply(socket, seq, '0', `serial=PAXX-0000 version=${PROTOCOL_VERSION} protocol=1.0 mains=230`);
    }
    if (command === 'setup read') {
      return this.reply(socket, seq, '0', 'nickname=PAXX ledintens=141 txdelay=16 inactivity-timeout=0 fanmode=STANDARD meffa=OFF');
    }
    if (command === 'ping') return this.reply(socket, seq, '0', '');
    if (command === 'ifconf read') {
      return this.reply(socket, seq, '0', 'address=0.0.0.0 netmask=0.0.0.0 gateway=0.0.0.0 dhcp=false dhcpstatus=OFF');
    }
    if (/^catradio read=[AB]$/.test(command)) {
      return this.reply(socket, seq, '0', 'type=None baud=9600 parity=N stopbits=1 civ=00 active=0');
    }
    if (/^flexradio read=[AB]$/.test(command)) {
      return this.reply(socket, seq, '0', 'serial=0000-0000-0000-0000 txant=ANT1 ptt=LAN active=0');
    }
    if (/^setup(\s|$)/.test(command)) {
      // The SPE driver cannot change fan mode, nickname, LED intensity ...: refuse like a real PGXL
      // refuses a value it will not take, instead of pretending.
      return this.reply(socket, seq, CODE_BAD_PARAMETER, '');
    }
    return this.reply(socket, seq, CODE_UNKNOWN_COMMAND, '');
  }

  /** Status line of the amplifier this endpoint is bound to (router target of this endpoint's source). */
  currentStatus() {
    return statusLine(this.router.snapshot(this.source));
  }

  operate(socket, seq, operate) {
    const gate = new EarlyReplyGate({
      delayMs: this.earlyReplyDelayMs,
      timers: this.timers,
      onEarlyOk: () => this.reply(socket, seq, '0', ''),
      onFinal: (res) => this.finishOperate(socket, seq, res, operate),
      onLate: (res) => this.alert(socket, seq, res, operate),
    });
    this.router.send(this.source, { type: 'operate.set', operate }, { onAccepted: () => gate.accepted() })
      .then((res) => gate.settled(res))
      .catch((e) => {
        this.log(`pgxl: operate failed: ${e.message}`);
        gate.settled({ phase: OUTCOME.FAILED, reason: e.message });
      });
  }

  finishOperate(socket, seq, res, operate) {
    if (res.phase === OUTCOME.CONFIRMED || res.phase === OUTCOME.ACCEPTED) {
      this.reply(socket, seq, '0', '');
      return;
    }
    if (res.phase === OUTCOME.NOT_SUPPORTED) {
      this.reply(socket, seq, CODE_UNKNOWN_COMMAND, '');
      return;
    }
    // Not confirmed: the client gets the OK (no PGXL code for "amplifier did not switch" is known) plus an
    // alert with the reason; its next status poll shows the real state.
    this.reply(socket, seq, '0', '');
    this.alert(socket, seq, res, operate);
  }

  alert(socket, seq, res, operate) {
    const reason = String(res.reason || res.phase).replace(/[\r\n]+/g, ' ');
    this.log(`pgxl: operate=${operate ? 1 : 0} (seq ${seq}) not confirmed: ${reason}`);
    this.writeLine(socket, `M|PAXX: operate ${operate ? 'on' : 'off'} not confirmed (${reason})`);
  }

  reply(socket, seq, code, body) {
    this.writeLine(socket, `R${seq}|${code}|${body}`);
  }

  writeLine(socket, text) {
    if (socket.destroyed) return;
    if (socket.writableLength > MAX_QUEUED_BYTES) {
      this.log(`pgxl: client ${socket.remoteAddress} takes no replies (${socket.writableLength} bytes waiting), dropped`);
      socket.destroy();
      return;
    }
    socket.write(`${text}\n`);
  }
}

module.exports = {
  PgxlServer, PROTOCOL_VERSION, SOURCE, CODE_BAD_PARAMETER, CODE_UNKNOWN_COMMAND,
};
