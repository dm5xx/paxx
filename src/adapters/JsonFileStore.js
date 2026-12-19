'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Tiny JSON file store of the data directory (config.json, later more).
 * Writes are atomic: temp file, then rename over the target. Paths are relative names inside the directory.
 */
class JsonFileStore {
  /** @param {{dir: string}} options */
  constructor({ dir }) {
    this.dir = dir;
  }

  /**
   * Reads a JSON file; returns null when the file does not exist.
   * @param {string} name
   */
  read(name) {
    const file = path.join(this.dir, name);
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
    return JSON.parse(text);
  }

  /** Writes a JSON file atomically. */
  write(name, data) {
    const file = path.join(this.dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
  }
}

/** Store that keeps files in memory (tests, or a run without a data directory). */
class MemoryStore {
  constructor(initial = {}) {
    this.files = new Map(Object.entries(initial).map(([name, data]) => [name, JSON.parse(JSON.stringify(data))]));
  }

  read(name) {
    return this.files.has(name) ? JSON.parse(JSON.stringify(this.files.get(name))) : null;
  }

  write(name, data) {
    this.files.set(name, JSON.parse(JSON.stringify(data)));
  }
}

module.exports = { JsonFileStore, MemoryStore };
