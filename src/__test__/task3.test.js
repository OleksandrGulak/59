import { vi, describe, test, expect, beforeEach, afterEach } from 'vitest';
import { Readable, Writable, Transform } from 'stream';
import { vol } from 'memfs';
import path from 'path';

// 🧪 Моки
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

// ❗ createGunzip мок з помилкою — тільки для останнього тесту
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

import { compressFile, decompressFile } from '../main.js';

describe('File Content Comparison', () => {
  const baseDir = path.resolve('src');
  const originalFilePath = path.join(baseDir, 'source.txt');
  const compressedFilePath = path.join(baseDir, 'source.txt.gz');
  const decompressedFilePath = path.join(baseDir, 'source_decompressed.txt');
  const originalContent = 'This is the original content of the file';

  beforeEach(() => {
    vol.reset();
    vol.fromJSON({
      [originalFilePath]: Buffer.from(originalContent, 'utf8')
    });
  });

  afterEach(() => {
    vol.reset();
    vi.restoreAllMocks();
  });

  test('original and decompressed files should have the same content', async () => {
    const compressed = await compressFile(originalFilePath);
    const decompressed = await decompressFile(compressed, decompressedFilePath);
    const fsPromises = (await import('fs')).promises;
    const original = await fsPromises.readFile(originalFilePath, 'utf8');
    const restored = await fsPromises.readFile(decompressed, 'utf8');
    expect(restored).toEqual(original);
  });

  test('should handle unique filenames when compressing and decompressing', async () => {
    vol.fromJSON({
      [compressedFilePath]: Buffer.from('already compressed'),
      [decompressedFilePath]: Buffer.from('existing decompressed content')
    });

    const uniqueCompressed = await compressFile(originalFilePath);
    expect(uniqueCompressed).toBe(path.join(baseDir, 'source_1.txt.gz'));

    const uniqueDecompressed = await decompressFile(uniqueCompressed, decompressedFilePath);
    expect(uniqueDecompressed).toBe(path.join(baseDir, 'source_decompressed_1.txt'));

    const fsPromises = (await import('fs')).promises;
    const original = await fsPromises.readFile(originalFilePath, 'utf8');
    const restored = await fsPromises.readFile(uniqueDecompressed, 'utf8');
    expect(restored).toEqual(original);
  });

  test('should handle stream errors during both compression and decompression', async () => {
    const mockedFs = await import('fs');

    vi.spyOn(mockedFs, 'createReadStream').mockImplementationOnce(() => {
      const r = new Readable();
      r._read = () => {};
      process.nextTick(() => r.emit('error', new Error('Compression stream error')));
      return r;
    });

    await expect(compressFile(originalFilePath)).rejects.toThrow('Compression stream error');

    vol.fromJSON({
      [originalFilePath]: Buffer.from(originalContent, 'utf8')
    });

    const validCompressed = await compressFile(originalFilePath);

    vi.spyOn(mockedFs, 'createReadStream').mockImplementationOnce(() => {
      const r = new Readable();
      r._read = () => {};
      process.nextTick(() => r.emit('error', new Error('Decompression stream error')));
      return r;
    });

    await expect(decompressFile(validCompressed, decompressedFilePath)).rejects.toThrow('Decompression stream error');
  });

  test('should handle missing files gracefully', async () => {
    vol.reset();
    const fsPromises = (await import('fs')).promises;
    await expect(fsPromises.readFile(originalFilePath, 'utf8')).rejects.toThrow('ENOENT');
    await expect(fsPromises.readFile(decompressedFilePath, 'utf8')).rejects.toThrow('ENOENT');
  });

  test('should handle zlib errors during decompression', async () => {
    vol.fromJSON({
      [originalFilePath]: Buffer.from('invalid content', 'utf8')
    });

    const compressed = await compressFile(originalFilePath);
    vol.writeFileSync(compressed, Buffer.from('not a valid gzip'));

    await expect(decompressFile(compressed, decompressedFilePath)).rejects.toThrow('Invalid Gzip data');
  });
});