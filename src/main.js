import { createReadStream, createWriteStream, promises as fsPromises, existsSync } from 'fs';
import { createGzip, createGunzip } from 'zlib';
import { promisify } from 'util';
import { join, parse } from 'path';

const pipeline = promisify(require('stream').pipeline);

/**
 * Компресує файл за допомогою Gzip.
 * @param {string} filePath - Шлях до оригінального файлу.
 * @returns {Promise<string>} - Шлях до компресованого файлу.
 */
async function compressFile(filePath) {
  try {
    await fsPromises.access(filePath);

    const { dir, name, ext } = parse(filePath);
    let compressedPath = join(dir, `${name}${ext}.gz`);
    let counter = 1;

    while (existsSync(compressedPath)) {
      compressedPath = join(dir, `${name}_${counter}${ext}.gz`);
      counter++;
    }

    const source = createReadStream(filePath);
    const gzip = createGzip();
    const destination = createWriteStream(compressedPath);

    await pipeline(source, gzip, destination);
    return compressedPath;
  } catch (err) {
    throw new Error(`Помилка при стисненні: ${err.message}`);
  }
}

/**
 * Розпаковує Gzip-файл у вказане місце.
 * @param {string} compressedFilePath - Шлях до компресованого файлу.
 * @param {string} destinationFilePath - Базовий шлях для розпакування.
 * @returns {Promise<string>} - Шлях до розпакованого файлу.
 */
async function decompressFile(compressedFilePath, destinationFilePath) {
  try {
    await fsPromises.access(compressedFilePath);

    const { dir, name, ext } = parse(destinationFilePath);
    let finalPath = destinationFilePath;
    let counter = 1;

    while (existsSync(finalPath)) {
      finalPath = join(dir, `${name}_${counter}${ext}`);
      counter++;
    }

    const source = createReadStream(compressedFilePath);
    const gunzip = createGunzip();
    const destination = createWriteStream(finalPath);

    await pipeline(source, gunzip, destination);
    return finalPath;
  } catch (err) {
    throw new Error(`Помилка при розпакуванні: ${err.message}`);
  }
}

export { compressFile, decompressFile }
