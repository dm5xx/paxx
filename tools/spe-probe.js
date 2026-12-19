'use strict';

// Read-only probe of a real SPE Expert amplifier on a serial port.
// Opens the port with DTR/RTS LOW (the remote-on lines are not pulsed), polls the status key (0x90) and
// prints the decoded generic state whenever it changes. It sends no other key, so it changes nothing on
// the amplifier.
//   node tools/spe-probe.js COM5 [seconds]
const { SerialPortTransport } = require('../src/adapters/SerialPortTransport');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');

async function main() {
  const portPath = process.argv[2];
  const seconds = Number(process.argv[3] || 5);
  if (!portPath) {
    console.error('usage: node tools/spe-probe.js <COMx> [seconds]');
    process.exit(2);
  }
  const transport = new SerialPortTransport({ path: portPath, log: (m) => console.log(m) });
  const driver = new SpeExpertDriver({ transport, log: (m) => console.log(m) });
  driver.on('link', (link) => console.log(`link: ${link}`));
  driver.on('state', (state) => console.log(JSON.stringify(state)));
  await driver.start();
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  await driver.stop();
  console.log('done');
}

main().catch((e) => {
  console.error(`probe failed: ${e.message}`);
  process.exit(1);
});
