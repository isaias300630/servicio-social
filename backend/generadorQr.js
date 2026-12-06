// Generador ligero y 100% estandar ISO/IEC 18004 de codigos QR en SVG (sin dependencias externas).
// Soporta Byte mode con correccion de errores nivel L (Versiones 1 a 6, hasta 134 bytes UTF-8).

// Tablas de exponenciales y logaritmos en GF(256) con polinomio primitivo 0x11d.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Array(ecCount).fill(0);
    for (const byte of data) {
        const factor = byte ^ res.shift();
        res.push(0);
        if (factor !== 0) {
            for (let j = 0; j < ecCount; j++) {
                res[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return res;
}

// Parametros oficiales ISO 18004 para Nivel L (Versiones 1..6):
// [version, tamano, bytesDatosTotales, ecPorBloque, numBloques, centrosAlineacion]
const VERSIONES_L = [
    { v: 1, size: 21, dataBytes: 19,  ecPerBlock: 7,  blocks: 1, align: [] },
    { v: 2, size: 25, dataBytes: 34,  ecPerBlock: 10, blocks: 1, align: [6, 18] },
    { v: 3, size: 29, dataBytes: 55,  ecPerBlock: 15, blocks: 1, align: [6, 22] },
    { v: 4, size: 33, dataBytes: 80,  ecPerBlock: 20, blocks: 1, align: [6, 26] },
    { v: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
    { v: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
];

function elegirVersion(lenBytes) {
    // 4 bits modo (0100) + 8 bits longitud + 8*lenBytes + 4 bits terminador = lenBytes + 2 bytes aprox.
    for (const cfg of VERSIONES_L) {
        if (lenBytes + 2 <= cfg.dataBytes) return cfg;
    }
    throw new Error('El contenido excede el límite soportado por el generador QR (134 bytes)');
}

function codificarDatos(texto, cfg) {
    const bytes = Array.from(Buffer.from(String(texto), 'utf8'));
    const bits = [];
    const pushBits = (val, count) => {
        for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Modo Byte (0100) + longitud (8 bits para versiones 1..9) + payload
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = cfg.dataBytes * 8;
    const term = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        let v = 0;
        for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
        codewords.push(v);
    }

    const rellenos = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < cfg.dataBytes) {
        codewords.push(rellenos[padIdx++ % 2]);
    }

    // Divide en bloques e intercala datos + ECC
    const blockSize = Math.floor(cfg.dataBytes / cfg.blocks);
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < cfg.blocks; b++) {
        const chunk = codewords.slice(b * blockSize, (b + 1) * blockSize);
        dataBlocks.push(chunk);
        ecBlocks.push(rsEncode(chunk, cfg.ecPerBlock));
    }

    const finalBytes = [];
    for (let i = 0; i < blockSize; i++) {
        for (let b = 0; b < cfg.blocks; b++) finalBytes.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < cfg.ecPerBlock; i++) {
        for (let b = 0; b < cfg.blocks; b++) finalBytes.push(ecBlocks[b][i]);
    }
    return finalBytes;
}

function formatoBch(eccBits, mask) {
    const data = (eccBits << 3) | mask;
    let rem = data << 10;
    const poly = 0x537;
    for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) rem ^= poly << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function construirMatrizQr(texto) {
    const cfg = elegirVersion(Buffer.byteLength(String(texto), 'utf8'));
    const N = cfg.size;
    const mat = Array.from({ length: N }, () => new Int8Array(N).fill(-1)); // -1 = libre, 0 = blanco, 1 = negro
    const reservado = Array.from({ length: N }, () => new Uint8Array(N));

    const poner = (r, c, val) => {
        if (r >= 0 && r < N && c >= 0 && c < N) {
            mat[r][c] = val ? 1 : 0;
            reservado[r][c] = 1;
        }
    };

    // Patrones de busqueda (esquinas superior izq, superior der, inferior izq) + separadores blancos
    const dibujarFinder = (tr, tc) => {
        for (let r = -1; r <= 7; r++) {
            for (let c = -1; c <= 7; c++) {
                const enBorde = r === -1 || r === 7 || c === -1 || c === 7;
                const negro = !enBorde && (
                    r === 0 || r === 6 || c === 0 || c === 6 ||
                    (r >= 2 && r <= 4 && c >= 2 && c <= 4)
                );
                poner(tr + r, tc + c, negro);
            }
        }
    };
    dibujarFinder(0, 0);
    dibujarFinder(0, N - 7);
    dibujarFinder(N - 7, 0);

    // Patrones de alineacion
    for (const r of cfg.align) {
        for (const c of cfg.align) {
            if (reservado[r][c]) continue;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const negro = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
                    poner(r + dr, c + dc, negro);
                }
            }
        }
    }

    // Patrones de temporizacion
    for (let i = 8; i < N - 8; i++) {
        if (!reservado[6][i]) poner(6, i, i % 2 === 0);
        if (!reservado[i][6]) poner(i, 6, i % 2 === 0);
    }

    // Modulo oscuro fijo + reserva de bits de formato
    poner(4 * cfg.v + 9, 8, 1);
    for (let i = 0; i < 9; i++) {
        if (i !== 6) {
            reservado[8][i] = 1;
            reservado[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i++) {
        reservado[8][N - 1 - i] = 1;
        reservado[N - 1 - i][8] = 1;
    }

    // Coloca los bits en zigzag de derecha a izquierda con Mascara 0 ((r + c) % 2 === 0)
    const codewords = codificarDatos(texto, cfg);
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let haciaArriba = true;

    for (let col = N - 1; col >= 1; col -= 2) {
        if (col === 6) col--; // salta columna de temporizacion
        for (let step = 0; step < N; step++) {
            const r = haciaArriba ? (N - 1 - step) : step;
            for (let dx = 0; dx < 2; dx++) {
                const c = col - dx;
                if (reservado[r][c]) continue;
                let bit = 0;
                if (bitIdx < totalBits) {
                    bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
                    bitIdx++;
                }
                const mascara = ((r + c) % 2 === 0) ? 1 : 0;
                mat[r][c] = bit ^ mascara;
            }
        }
        haciaArriba = !haciaArriba;
    }

    // Escribe bits de formato para ECC-L (01) + Mascara 0 (000)
    const fmt = formatoBch(0b01, 0);
    const coordsA = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    const coordsB = [
        [N - 1, 8], [N - 2, 8], [N - 3, 8], [N - 4, 8], [N - 5, 8], [N - 6, 8], [N - 7, 8],
        [8, N - 8], [8, N - 7], [8, N - 6], [8, N - 5], [8, N - 4], [8, N - 3], [8, N - 2], [8, N - 1]
    ];
    for (let i = 0; i < 15; i++) {
        const bit = (fmt >>> (14 - i)) & 1;
        mat[coordsA[i][0]][coordsA[i][1]] = bit;
        mat[coordsB[i][0]][coordsB[i][1]] = bit;
    }

    return mat;
}

function generarQrSvg(texto, tamanoPx = 240) {
    const mat = construirMatrizQr(texto);
    const N = mat.length;
    const margen = 4;
    const total = N + margen * 2;
    const rects = [];

    for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
            if (mat[r][c] === 1) {
                rects.push(`<rect x="${c + margen}" y="${r + margen}" width="1" height="1"/>`);
            }
        }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${tamanoPx}" height="${tamanoPx}" shape-rendering="crispEdges" role="img" aria-label="Código QR dinámico del curso de inducción">` +
        `<rect width="${total}" height="${total}" fill="#FFFFFF"/>` +
        `<g fill="#1B396A">${rects.join('')}</g>` +
        `</svg>`;
}

module.exports = { generarQrSvg, construirMatrizQr };
