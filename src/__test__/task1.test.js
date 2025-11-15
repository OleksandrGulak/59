import { resolve } from 'path';
import { compressFile, decompressFile } from '../main.js';
import { describe, beforeEach, test, expect, vi, afterEach } from 'vitest';
import { vol } from 'memfs';
import { Readable, Writable, Transform } from 'stream';

// 🧪 Мокуємо fs
vi.mock('fs', async () => {
  const realFs = await vi.importActual('fs');
  const memfs = require('memfs').fs;
  const unionFs = require('unionfs').ufs;
  unionFs.use(memfs).use(realFs);
  unionFs.constants = realFs.constants;

  return {
    default: unionFs,
    existsSync: (filePath) => vol.existsSync(filePath),
    promises: {
      access: vi.fn((filePath) => {
        return vol.existsSync(filePath)
          ? Promise.resolve()
          : Promise.reject(new Error(`ENOENT: no such file or directory, access '${filePath}'`));
      }),
      readFile: vi.fn((filePath, encoding) => {
        return vol.existsSync(filePath)
          ? Promise.resolve(vol.readFileSync(filePath, encoding))
          : Promise.reject(new Error(`ENOENT: no such file or directory, read '${filePath}'`));
      }),
      ...memfs.promises
    },
    createReadStream: vi.fn((filePath) => {
      if (!vol.existsSync(filePath)) throw new Error(`file "${filePath}" does not exist`);
      const content = vol.readFileSync(filePath);
      const readable = new Readable();
      readable._read = () => {};
      readable.push(content);
      readable.push(null);
      return readable;
    }),
    createWriteStream: vi.fn((filePath) => {
      const writable = new Writable();
      writable._write = (chunk, encoding, callback) => {
        vol.writeFileSync(filePath, chunk);
        callback();
      };
      return writable;
    })
  };
});

// 🧪 Мокуємо zlib
vi.mock('zlib', () => ({
  createGzip: vi.fn(() => {
    const t = new Transform();
    t._transform = (chunk, enc, cb) => cb(null, Buffer.from('compressed:' + chunk));
    return t;
  }),
  createGunzip: vi.fn(() => {
    const t = new Transform();
    t._transform = (chunk, enc, cb) => {
      const str = chunk.toString();
      if (str.startsWith('compressed:')) {
        cb(null, Buffer.from(str.replace('compressed:', '')));
      } else {
        cb(new Error('Invalid Gzip data'));
      }
    };
    return t;
  })
}));

vi.mock('util', () => ({
  promisify: vi.fn((fn) => {
    return (...args) => {
      const [src, trans, dest] = args;
      return new Promise((res, rej) => {
        src.on('error', rej);
        trans.on('error', rej);
        dest.on('error', rej);
        src.pipe(trans).pipe(dest);
        dest.on('finish', res);
      });
    };
  })
}));

describe('compressFile function', () => {
  beforeEach(() => {
    vol.reset();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vol.reset();
    vi.restoreAllMocks();
  });

  test('should perform compression and decompression manually', async () => {
    const filePath = resolve('./files/source.txt');
    const fileContent = 'This is a test file content';
    vol.fromJSON({ [filePath]: Buffer.from(fileContent, 'utf-8') });

    const compressedPath = await compressFile(filePath);
    const decompressedPath = await decompressFile(compressedPath, './files/source_decompressed.txt');

    expect(vol.existsSync(compressedPath)).toBe(true);
    expect(vol.existsSync(decompressedPath)).toBe(true);
    expect(vol.readFileSync(decompressedPath, 'utf8')).toBe(fileContent);
  });
});