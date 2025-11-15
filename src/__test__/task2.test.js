import { join } from 'path';
import { decompressFile } from '../main';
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

describe('decompressFile function', () => {
  const baseDir = join(__dirname, '..', 'files');
  const compressedFilePath = join(baseDir, 'source.txt.gz');
  const destinationFilePath = join(baseDir, 'source_decompressed.txt');
  const originalContent = 'This is the original content of the file';

  beforeEach(() => {
    vol.reset();
    vol.fromJSON({
      [compressedFilePath]: Buffer.from('compressed:' + originalContent, 'utf-8')
    });
  });

  afterEach(() => {
    vol.reset();
    vi.restoreAllMocks();
  });

  test('should create a decompressed file and match the original content', async () => {
    const resultPath = await decompressFile(compressedFilePath, destinationFilePath);
    expect(vol.existsSync(resultPath)).toBe(true);
    expect(vol.readFileSync(resultPath, 'utf8')).toEqual(originalContent);
  });

  test('should create a unique filename if destination file exists', async () => {
    vol.fromJSON({
      [destinationFilePath]: Buffer.from('existing content', 'utf-8')
    });

    const expectedUniqueFileName = join(baseDir, 'source_decompressed_1.txt');
    const resultPath = await decompressFile(compressedFilePath, destinationFilePath);

    expect(resultPath).toBe(expectedUniqueFileName);
    expect(vol.existsSync(resultPath)).toBe(true);
    expect(vol.readFileSync(resultPath, 'utf8')).toEqual(originalContent);
    expect(vol.readFileSync(destinationFilePath, 'utf8')).toEqual('existing content');
  });

  test('should handle read errors gracefully', async () => {
    const mockedFs = await import('fs');
    vi.spyOn(mockedFs.promises, 'access').mockRejectedValueOnce(new Error('Failed to access file'));
    await expect(decompressFile(compressedFilePath, destinationFilePath)).rejects.toThrow('Failed to access file');
  });

  test('should handle stream errors during decompression', async () => {
    const mockedFs = await import('fs');
    vi.spyOn(mockedFs, 'createReadStream').mockImplementationOnce(() => {
      const readable = new Readable();
      readable._read = () => {};
      process.nextTick(() => {
        readable.emit('error', new Error('Stream error'));
      });
      return readable;
    });

    await expect(decompressFile(compressedFilePath, destinationFilePath))
      .rejects.toMatchObject({ message: expect.stringContaining('Stream error') });
  });
});