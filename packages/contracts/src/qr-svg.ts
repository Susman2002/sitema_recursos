/**
 * Generador nativo de códigos QR (ISO/IEC 18004, modo Byte UTF-8, nivel ECC L,
 * versiones 1 a 9 — hasta 230 bytes) sin dependencias externas.
 * Devuelve matriz booleana y representación SVG escalable para impresión y pantalla.
 */

interface VersionSpec {
  readonly version: number;
  readonly totalDataCodewords: number;
  readonly ecCodewordsPerBlock: number;
  readonly numBlocks: number;
  readonly alignmentCenters: readonly number[];
}

const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, totalDataCodewords: 19, ecCodewordsPerBlock: 7, numBlocks: 1, alignmentCenters: [] },
  { version: 2, totalDataCodewords: 34, ecCodewordsPerBlock: 10, numBlocks: 1, alignmentCenters: [6, 18] },
  { version: 3, totalDataCodewords: 55, ecCodewordsPerBlock: 15, numBlocks: 1, alignmentCenters: [6, 22] },
  { version: 4, totalDataCodewords: 80, ecCodewordsPerBlock: 20, numBlocks: 1, alignmentCenters: [6, 26] },
  { version: 5, totalDataCodewords: 108, ecCodewordsPerBlock: 26, numBlocks: 1, alignmentCenters: [6, 30] },
  { version: 6, totalDataCodewords: 136, ecCodewordsPerBlock: 18, numBlocks: 2, alignmentCenters: [6, 34] },
  { version: 7, totalDataCodewords: 156, ecCodewordsPerBlock: 20, numBlocks: 2, alignmentCenters: [6, 22, 38] },
  { version: 8, totalDataCodewords: 194, ecCodewordsPerBlock: 24, numBlocks: 2, alignmentCenters: [6, 24, 42] },
  { version: 9, totalDataCodewords: 232, ecCodewordsPerBlock: 30, numBlocks: 2, alignmentCenters: [6, 26, 46] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_EXP[i + 255] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if ((value & 0x100) !== 0) {
      value ^= 0x11d;
    }
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[(GF_LOG[a] ?? 0) + (GF_LOG[b] ?? 0)] ?? 0;
}

function reedSolomonGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i] ?? 1;
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, root);
    }
    poly = next;
  }
  return poly;
}

function reedSolomonRemainder(data: Uint8Array, degree: number): Uint8Array {
  const generator = reedSolomonGenerator(degree);
  const remainder = new Uint8Array(degree);
  for (const byte of data) {
    const factor = byte ^ (remainder[0] ?? 0);
    remainder.copyWithin(0, 1);
    remainder[degree - 1] = 0;
    for (let i = 0; i < degree; i += 1) {
      remainder[i] = (remainder[i] ?? 0) ^ gfMul(generator[i + 1] ?? 0, factor);
    }
  }
  return remainder;
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    // Modo Byte en versiones 1-9 usa 4 bits de modo + 8 bits de longitud = 12 bits (2 bytes con terminador)
    if (byteLength + 2 <= spec.totalDataCodewords) {
      return spec;
    }
  }
  throw new RangeError(`El contenido del QR excede la capacidad soportada (${byteLength} bytes)`);
}

function buildDataCodewords(bytes: Uint8Array, totalDataCodewords: number): Uint8Array {
  const totalBits = totalDataCodewords * 8;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  // Indicador de modo Byte (0100) + longitud en 8 bits (versiones 1..9)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const byte of bytes) {
    pushBits(byte, 8);
  }

  const terminator = Math.min(4, totalBits - bits.length);
  pushBits(0, terminator);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(totalDataCodewords);
  const filledBytes = bits.length / 8;
  for (let i = 0; i < filledBytes; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | (bits[i * 8 + b] ?? 0);
    }
    codewords[i] = byte;
  }

  const padBytes = [0xec, 0x11];
  for (let i = filledBytes; i < totalDataCodewords; i += 1) {
    codewords[i] = padBytes[(i - filledBytes) % 2] ?? 0xec;
  }
  return codewords;
}

function buildFullCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const data = buildDataCodewords(bytes, spec.totalDataCodewords);
  const blockDataLen = spec.totalDataCodewords / spec.numBlocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  for (let b = 0; b < spec.numBlocks; b += 1) {
    const slice = data.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(reedSolomonRemainder(slice, spec.ecCodewordsPerBlock));
  }

  const out = new Uint8Array(
    spec.totalDataCodewords + spec.numBlocks * spec.ecCodewordsPerBlock,
  );
  let offset = 0;
  for (let i = 0; i < blockDataLen; i += 1) {
    for (const block of dataBlocks) {
      out[offset] = block[i] ?? 0;
      offset += 1;
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      out[offset] = block[i] ?? 0;
      offset += 1;
    }
  }
  return out;
}

function computeFormatBitsLevelL(mask: number): number {
  const data = (0b01 << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if (((rem >>> bit) & 1) !== 0) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if (((rem >>> bit) & 1) !== 0) {
      rem ^= 0x1f25 << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function drawFormatBits(modules: boolean[][], isFunc: boolean[][], mask: number): void {
  const size = modules.length;
  const bits = computeFormatBitsLevelL(mask);
  const setFunc = (r: number, c: number, dark: boolean) => {
    const row = modules[r];
    const fnRow = isFunc[r];
    if (row && fnRow) {
      row[c] = dark;
      fnRow[c] = true;
    }
  };
  const bit = (index: number): boolean => ((bits >>> index) & 1) !== 0;

  // Copia superior izquierda
  const topLeftCoords: readonly [number, number][] = [
    [0, 8],
    [1, 8],
    [2, 8],
    [3, 8],
    [4, 8],
    [5, 8],
    [7, 8],
    [8, 8],
    [8, 7],
    [8, 5],
    [8, 4],
    [8, 3],
    [8, 2],
    [8, 1],
    [8, 0],
  ];
  for (let i = 0; i < 15; i += 1) {
    const coord = topLeftCoords[i];
    if (coord) {
      setFunc(coord[0], coord[1], bit(i));
    }
  }

  // Copia superior derecha (bits 0..7) e inferior izquierda (bits 8..14)
  for (let i = 0; i < 8; i += 1) {
    setFunc(8, size - 1 - i, bit(i));
  }
  for (let i = 8; i < 15; i += 1) {
    setFunc(size - 15 + i, 8, bit(i));
  }
  // Módulo oscuro fijo
  setFunc(size - 8, 8, true);
}

function penaltyScore(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  let score = 0;

  const linePenalty = (getCell: (a: number, b: number) => boolean) => {
    for (let a = 0; a < size; a += 1) {
      let runColor = getCell(a, 0);
      let runLen = 1;
      for (let b = 1; b < size; b += 1) {
        const current = getCell(a, b);
        if (current === runColor) {
          runLen += 1;
          if (runLen === 5) {
            score += 3;
          } else if (runLen > 5) {
            score += 1;
          }
        } else {
          runColor = current;
          runLen = 1;
        }
      }
    }
  };

  linePenalty((r, c) => modules[r]?.[c] ?? false);
  linePenalty((c, r) => modules[r]?.[c] ?? false);

  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const dark = modules[r]?.[c] ?? false;
      if (dark) {
        darkCount += 1;
      }
      if (
        r < size - 1 &&
        c < size - 1 &&
        dark === (modules[r]?.[c + 1] ?? false) &&
        dark === (modules[r + 1]?.[c] ?? false) &&
        dark === (modules[r + 1]?.[c + 1] ?? false)
      ) {
        score += 3;
      }
    }
  }

  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  if (k > 0) {
    score += k * 10;
  }
  return score;
}

export function encodeQrMatrix(text: string): boolean[][] {
  if (!text || text.trim().length === 0) {
    throw new Error('El contenido para generar el código QR no puede estar vacío');
  }
  const utf8 = new TextEncoder().encode(text);
  const spec = selectVersion(utf8.length);
  const size = 17 + 4 * spec.version;

  const modules: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );
  const isFunc: boolean[][] = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => false),
  );

  const setFunction = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      const row = modules[r];
      const fnRow = isFunc[r];
      if (row && fnRow) {
        row[c] = dark;
        fnRow[c] = true;
      }
    }
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunction(top + dr, left + dc, inOuter && (onBorder || inCenter));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }

  for (const r of spec.alignmentCenters) {
    for (const c of spec.alignmentCenters) {
      const overlapsFinder =
        (r < 9 && c < 9) || (r < 9 && c > size - 10) || (r > size - 10 && c < 9);
      if (!overlapsFinder) {
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunction(r + dr, c + dc, dist !== 1);
          }
        }
      }
    }
  }

  if (spec.version >= 7) {
    const versionBits = computeVersionBits(spec.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((versionBits >>> i) & 1) !== 0;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunction(a, b, dark);
      setFunction(b, a, dark);
    }
  }

  // Reserva módulos de formato antes de colocar los codewords
  drawFormatBits(modules, isFunc, 0);

  const codewords = buildFullCodewords(utf8, spec);
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (!(isFunc[r]?.[c] ?? false)) {
          let dark = false;
          if (bitIndex < totalBits) {
            const byte = codewords[bitIndex >>> 3] ?? 0;
            dark = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0;
            bitIndex += 1;
          }
          const row = modules[r];
          if (row) {
            row[c] = dark;
          }
        }
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestMatrix = modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = modules.map((row, r) =>
      row.map((cell, c) =>
        !(isFunc[r]?.[c] ?? false) && maskCondition(mask, r, c) ? !cell : cell,
      ),
    );
    drawFormatBits(candidate, isFunc, mask);
    const score = penaltyScore(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  drawFormatBits(bestMatrix, isFunc, bestMask);
  return bestMatrix;
}

export interface QrSvgOptions {
  margin?: number;
  sizePx?: number;
}

export function encodeQrSvg(text: string, options: QrSvgOptions = {}): string {
  const matrix = encodeQrMatrix(text);
  const margin = Math.max(2, Math.trunc(options.margin ?? 4));
  const sizePx = Math.max(64, Math.trunc(options.sizePx ?? 176));
  const dimension = matrix.length + margin * 2;
  const parts: string[] = [];

  for (let r = 0; r < matrix.length; r += 1) {
    const row = matrix[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      if (row[c]) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dimension} ${dimension}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="Código QR de verificación de boleta"><rect width="100%" height="100%" fill="#ffffff"/><path d="${parts.join('')}" fill="#102a43"/></svg>`;
}
