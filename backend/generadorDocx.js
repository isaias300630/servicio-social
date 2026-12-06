// Generador de archivos Word editables (.docx) en formato OOXML estandar (sin dependencias externas)
// con diseño institucional oficial del Instituto Tecnologico de Culiacan (SIG-CA-F-49).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Carga una sola vez el escudo oficial del ITC para embeberlo en los encabezados.
const RUTA_LOGO_ITC = path.join(__dirname, 'assets', 'logo_itc.png');
const LOGO_ITC_BUFFER = fs.existsSync(RUTA_LOGO_ITC) ? fs.readFileSync(RUTA_LOGO_ITC) : null;

// Tabla CRC32 estandar para cabeceras ZIP.
const TABLA_CRC32 = (() => {
    const tabla = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        tabla[i] = c >>> 0;
    }
    return tabla;
})();

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i++) {
        crc = TABLA_CRC32[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

// Empaqueta un arreglo de { nombre, contenido: Buffer|string } en un Buffer ZIP estandar.
function crearZip(entradas) {
    const locales = [];
    const centrales = [];
    let offset = 0;

    for (const entrada of entradas) {
        const nombreBuf = Buffer.from(entrada.nombre, 'utf8');
        const datos = Buffer.isBuffer(entrada.contenido)
            ? entrada.contenido
            : Buffer.from(entrada.contenido, 'utf8');
        const comprimido = zlib.deflateRawSync(datos);
        const crc = crc32(datos);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(comprimido.length, 18);
        local.writeUInt32LE(datos.length, 22);
        local.writeUInt16LE(nombreBuf.length, 26);
        local.writeUInt16LE(0, 28);

        locales.push(local, nombreBuf, comprimido);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(comprimido.length, 20);
        central.writeUInt32LE(datos.length, 24);
        central.writeUInt16LE(nombreBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);

        centrales.push(central, nombreBuf);
        offset += local.length + nombreBuf.length + comprimido.length;
    }

    const dirCentral = Buffer.concat(centrales);
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50, 0);
    fin.writeUInt16LE(0, 4);
    fin.writeUInt16LE(0, 6);
    fin.writeUInt16LE(entradas.length, 8);
    fin.writeUInt16LE(entradas.length, 10);
    fin.writeUInt32LE(dirCentral.length, 12);
    fin.writeUInt32LE(offset, 16);
    fin.writeUInt16LE(0, 20);

    return Buffer.concat([...locales, dirCentral, fin]);
}

function escaparXml(texto) {
    return String(texto ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function normalizarTexto(texto) {
    return String(texto ?? '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
}

function mayus(texto, respaldo = '') {
    const limpio = String(texto ?? '').trim();
    return (limpio || respaldo).toUpperCase();
}

const MESES_ES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

function parsearFecha(valor) {
    if (!valor) return null;
    if (valor instanceof Date && !Number.isNaN(valor.getTime())) return valor;
    const s = String(valor).trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
}

// Ejemplo: "24/agosto/2026" (formato exacto del PDF SIG-CA-F-49-05).
function fechaDiagonalMes(valor) {
    const d = parsearFecha(valor);
    if (!d) return '___/________/______';
    const dia = String(d.getDate()).padStart(2, '0');
    return `${dia}/${MESES_ES[d.getMonth()]}/${d.getFullYear()}`;
}

// Ejemplo: "24/08/2026" (formato de la Solicitud SIG-CA-F-49-03).
function fechaCorta(valor) {
    const d = parsearFecha(valor);
    if (!d) return '___/___/______';
    const dia = String(d.getDate()).padStart(2, '0');
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    return `${dia}/${mes}/${d.getFullYear()}`;
}

function partesFecha(valor) {
    const d = parsearFecha(valor);
    if (!d) return { dia: '____', mes: '____________', anio: '______' };
    return {
        dia: String(d.getDate()).padStart(2, '0'),
        mes: MESES_ES[d.getMonth()].toUpperCase(),
        anio: String(d.getFullYear())
    };
}

function fechaLargaMx() {
    return new Date().toLocaleDateString('es-MX', {
        timeZone: 'America/Mazatlan',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
}

// ---------------------------------------------------------------------
// Constructores OOXML (runs, parrafos, tablas, bordes e imagen inline)
// ---------------------------------------------------------------------

function run(texto, { negrita = false, subrayado = false, cursiva = false, tamano = 19, color = '000000', fuente = 'Arial' } = {}) {
    const b = negrita ? '<w:b/>' : '';
    const u = subrayado ? '<w:u w:val="single"/>' : '';
    const i = cursiva ? '<w:i/>' : '';
    return `<w:r><w:rPr><w:rFonts w:ascii="${fuente}" w:hAnsi="${fuente}" w:cs="${fuente}"/>` +
        `${b}${i}${u}<w:color w:val="${color}"/><w:sz w:val="${tamano}"/><w:szCs w:val="${tamano}"/></w:rPr>` +
        `<w:t xml:space="preserve">${escaparXml(texto)}</w:t></w:r>`;
}

function parrafoRuns(runsXml, { alinear = 'left', espacioAntes = 0, espacioDespues = 80, interlineado = null } = {}) {
    const jc = alinear ? `<w:jc w:val="${alinear}"/>` : '';
    const lineAttr = interlineado ? ` w:line="${interlineado}" w:lineRule="auto"` : '';
    return `<w:p><w:pPr>${jc}<w:spacing w:before="${espacioAntes}" w:after="${espacioDespues}"${lineAttr}/></w:pPr>${runsXml}</w:p>`;
}

function parrafo(texto, opciones = {}) {
    const {
        alinear = 'left', espacioAntes = 0, espacioDespues = 80, interlineado = null,
        negrita = false, subrayado = false, cursiva = false, tamano = 19, color = '000000', fuente = 'Arial'
    } = opciones;
    return parrafoRuns(
        run(texto, { negrita, subrayado, cursiva, tamano, color, fuente }),
        { alinear, espacioAntes, espacioDespues, interlineado }
    );
}

// Imagen embebida (logo oficial del ITC: 206x193 px -> ~0.92" x 0.86").
function parrafoLogoItc() {
    if (!LOGO_ITC_BUFFER) {
        return parrafo('ITC', { negrita: true, tamano: 24, alinear: 'center', color: '5B2C6F', espacioDespues: 0 });
    }
    const cx = 840000; // ~0.92 in
    const cy = 787000; // ~0.86 in
    const drawing =
        `<w:r><w:drawing>` +
        `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
        `<wp:extent cx="${cx}" cy="${cy}"/>` +
        `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
        `<wp:docPr id="1" name="Logo ITC"/>` +
        `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
        `<pic:pic>` +
        `<pic:nvPicPr><pic:cNvPr id="1" name="logo_itc.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="rIdImgLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
        `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
        `</pic:pic>` +
        `</a:graphicData></a:graphic>` +
        `</wp:inline></w:drawing></w:r>`;
    return parrafoRuns(drawing, { alinear: 'center', espacioAntes: 0, espacioDespues: 0 });
}

function bordesTabla(estilo = 'single', tamano = 4, color = '000000') {
    if (estilo === 'none') {
        return `<w:tblBorders>` +
            `<w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/>` +
            `<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>` +
            `</w:tblBorders>`;
    }
    const b = `w:val="${estilo}" w:sz="${tamano}" w:space="0" w:color="${color}"`;
    return `<w:tblBorders>` +
        `<w:top ${b}/><w:left ${b}/><w:bottom ${b}/>` +
        `<w:right ${b}/><w:insideH ${b}/><w:insideV ${b}/>` +
        `</w:tblBorders>`;
}

function celda(contenidoXml, {
    ancho = 2000,
    gridSpan = 1,
    vMerge = null, // 'restart' | 'continue' | null
    vAlign = 'center',
    fondo = null,
    bordes = null,
    margenV = 50,
    margenH = 90
} = {}) {
    const spanXml = gridSpan > 1 ? `<w:gridSpan w:val="${gridSpan}"/>` : '';
    const vMergeXml = vMerge === 'restart'
        ? '<w:vMerge w:val="restart"/>'
        : (vMerge === 'continue' ? '<w:vMerge/>' : '');
    const shdXml = fondo ? `<w:shd w:val="clear" w:color="auto" w:fill="${fondo}"/>` : '';
    const vAlignXml = vAlign ? `<w:vAlign w:val="${vAlign}"/>` : '';
    let tcBordersXml = '';
    if (bordes) {
        const lado = (nombre, cfg) => {
            if (!cfg) return '';
            if (cfg === 'none') return `<w:${nombre} w:val="none"/>`;
            return `<w:${nombre} w:val="${cfg.val || 'single'}" w:sz="${cfg.sz || 4}" w:space="0" w:color="${cfg.color || '000000'}"/>`;
        };
        tcBordersXml = `<w:tcBorders>` +
            lado('top', bordes.top) +
            lado('left', bordes.left) +
            lado('bottom', bordes.bottom) +
            lado('right', bordes.right) +
            `</w:tcBorders>`;
    }
    const marXml = `<w:tcMar>` +
        `<w:top w:w="${margenV}" w:type="dxa"/><w:bottom w:w="${margenV}" w:type="dxa"/>` +
        `<w:left w:w="${margenH}" w:type="dxa"/><w:right w:w="${margenH}" w:type="dxa"/>` +
        `</w:tcMar>`;
    return `<w:tc><w:tcPr><w:tcW w:w="${ancho}" w:type="dxa"/>${spanXml}${vMergeXml}${tcBordersXml}${shdXml}${marXml}${vAlignXml}</w:tcPr>${contenidoXml}</w:tc>`;
}

function tabla(anchosColumnas, filasXml, { borde = 'single', alinear = 'center', tamanoBorde = 4, colorBorde = '000000' } = {}) {
    const total = anchosColumnas.reduce((acc, n) => acc + n, 0);
    const grid = anchosColumnas.map(w => `<w:gridCol w:w="${w}"/>`).join('');
    return `<w:tbl><w:tblPr>` +
        `<w:tblW w:w="${total}" w:type="dxa"/>` +
        `<w:jc w:val="${alinear}"/>` +
        `<w:tblLayout w:type="fixed"/>` +
        bordesTabla(borde, tamanoBorde, colorBorde) +
        `</w:tblPr><w:tblGrid>${grid}</w:tblGrid>${filasXml.join('')}</w:tbl>`;
}

function fila(celdasXml, alturaDxa = null) {
    const trPr = alturaDxa ? `<w:trPr><w:trHeight w:val="${alturaDxa}" w:hRule="atLeast"/></w:trPr>` : '';
    return `<w:tr>${trPr}${celdasXml.join('')}</w:tr>`;
}

// ---------------------------------------------------------------------
// Bloques institucionales compartidos (Encabezado SIG-CA-F-49, Firmas y Pie)
// ---------------------------------------------------------------------

const ANCHO_UTIL = 10560; // Carta 8.5" (12240 dxa) - margenes izq/der 840 dxa c/u

function tablaEncabezadoOficial(tituloFormato, codigo, {
    responsable = 'Responsable: Jefe(a) de depto. de Gestión Tecnológica y Vinculación',
    revision = 'Revisión: 2',
    emision = 'Emisión: Junio 2022',
    pagina = 'Página: 1 de 1',
    alinearTitulo = 'center'
} = {}) {
    const cols = [1800, 4660, 2250, 1850]; // suma 10560
    return tabla(cols, [
        fila([
            celda(parrafoLogoItc(), { ancho: cols[0], vMerge: 'restart', vAlign: 'center', margenV: 40, margenH: 40 }),
            celda(
                parrafo(tituloFormato, { negrita: true, tamano: 20, alinear: alinearTitulo, espacioDespues: 0 }),
                { ancho: cols[1], vMerge: 'restart', vAlign: 'center', margenH: 140 }
            ),
            celda(
                parrafo(responsable, { negrita: true, tamano: 16, alinear: 'center', espacioDespues: 0 }),
                { ancho: cols[2] + cols[3], gridSpan: 2, vAlign: 'center', margenV: 40 }
            )
        ]),
        fila([
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[0], vMerge: 'continue' }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[1], vMerge: 'continue' }),
            celda(parrafo(`Código: ${codigo}`, { negrita: true, tamano: 15, alinear: 'left', espacioDespues: 0 }), { ancho: cols[2], margenV: 35 }),
            celda(parrafo(pagina, { negrita: true, tamano: 15, alinear: 'left', espacioDespues: 0 }), { ancho: cols[3], margenV: 35 })
        ]),
        fila([
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[0], vMerge: 'continue' }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[1], vMerge: 'continue' }),
            celda(parrafo(revision, { negrita: true, tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: cols[2] + cols[3], gridSpan: 2, margenV: 35 })
        ]),
        fila([
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[0], vMerge: 'continue' }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[1], vMerge: 'continue' }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: cols[2], margenV: 35 }),
            celda(parrafo(emision, { negrita: true, tamano: 15, alinear: 'left', espacioDespues: 0 }), { ancho: cols[3], margenV: 35 })
        ])
    ], { borde: 'single', tamanoBorde: 4, colorBorde: '333333' });
}

function tablaAutoridadesItc(datos) {
    const jefeVinculacion = mayus(datos.jefe_vinculacion, 'RAUL ALFONSO AYON FELIX');
    const jefeOficina = mayus(datos.jefe_oficina, 'ISAAC SALVADOR GARCIA CASTILLO');
    const cols = [5280, 5280];

    return tabla(cols, [
        fila([
            celda(
                parrafo(jefeVinculacion, { negrita: true, tamano: 18, alinear: 'left', espacioDespues: 20 }) +
                parrafo('Jefe (a) Del Departamento De Gestión Tecnológica y Vinculación', { negrita: true, tamano: 18, alinear: 'left', espacioDespues: 0 }),
                { ancho: cols[0], vAlign: 'top', margenH: 0, margenV: 20 }
            ),
            celda(
                parrafo(jefeOficina, { negrita: false, tamano: 18, alinear: 'right', espacioAntes: 200, espacioDespues: 20 }) +
                parrafo('Jefe (a) De La Oficina De Servicio Social Y Desarrollo Comunitario', { negrita: true, tamano: 18, alinear: 'right', espacioDespues: 0 }),
                { ancho: cols[1], vAlign: 'bottom', margenH: 0, margenV: 20 }
            )
        ])
    ], { borde: 'none' });
}

// Una sola firma centrada (responsable de la dependencia o alumno segun formato).
function bloqueFirmaUnica(lineas, anchoLinea = 4600) {
    const lateral = Math.floor((ANCHO_UTIL - anchoLinea) / 2);
    const contenido = lineas.map((item, idx) => {
        const esObj = typeof item === 'object' && item !== null;
        const txt = esObj ? item.texto : item;
        const neg = esObj ? Boolean(item.negrita) : true;
        const tam = esObj && item.tamano ? item.tamano : 17;
        return parrafo(txt, {
            negrita: neg,
            tamano: tam,
            alinear: 'center',
            espacioAntes: idx === 0 ? 40 : 0,
            espacioDespues: 20
        });
    }).join('');

    return tabla([lateral, anchoLinea, lateral], [
        fila([
            celda(parrafo('', { espacioDespues: 0 }), { ancho: lateral, margenV: 0, margenH: 0 }),
            celda(contenido, {
                ancho: anchoLinea,
                vAlign: 'top',
                margenV: 30,
                margenH: 40,
                bordes: { top: { val: 'single', sz: 6, color: '000000' }, left: 'none', bottom: 'none', right: 'none' }
            }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: lateral, margenV: 0, margenH: 0 })
        ])
    ], { borde: 'none' });
}

function bloqueFirmaDoble(lineasIzq, lineasDer) {
    const anchoFirma = 4600;
    const espacioCentro = ANCHO_UTIL - anchoFirma * 2;
    const renderLineas = (lista) => lista.map((item, idx) => {
        const esObj = typeof item === 'object' && item !== null;
        const txt = esObj ? item.texto : item;
        const neg = esObj ? Boolean(item.negrita) : true;
        const tam = esObj && item.tamano ? item.tamano : 17;
        return parrafo(txt, {
            negrita: neg,
            tamano: tam,
            alinear: 'center',
            espacioAntes: idx === 0 ? 40 : 0,
            espacioDespues: 20
        });
    }).join('');

    const bordeSup = { top: { val: 'single', sz: 6, color: '000000' }, left: 'none', bottom: 'none', right: 'none' };
    return tabla([anchoFirma, espacioCentro, anchoFirma], [
        fila([
            celda(renderLineas(lineasIzq), { ancho: anchoFirma, vAlign: 'top', margenV: 30, margenH: 40, bordes: bordeSup }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: espacioCentro, margenV: 0, margenH: 0 }),
            celda(renderLineas(lineasDer), { ancho: anchoFirma, vAlign: 'top', margenV: 30, margenH: 40, bordes: bordeSup })
        ])
    ], { borde: 'none' });
}

function tablaPieOficial(paginaTexto = 'Página 1 de 1') {
    const cols = [1560, 2400, 2400, 2400, 1800]; // suma 10560
    const pPie = (t, alinear = 'center') => parrafo(t, { tamano: 13, alinear, color: '222222', espacioDespues: 10 });
    return tabla(cols, [
        fila([
            celda(pPie('VER .2', 'left'), { ancho: cols[0], vAlign: 'bottom', margenH: 0, margenV: 10 }),
            celda(pPie('ELABORÓ') + pPie('R.A.A.F. / 01-08-2023'), { ancho: cols[1], vAlign: 'bottom', margenH: 20, margenV: 10 }),
            celda(pPie('REVISÓ') + pPie('E.A.A.A. / 02-08-2023'), { ancho: cols[2], vAlign: 'bottom', margenH: 20, margenV: 10 }),
            celda(pPie('AUTORIZÓ') + pPie('F.P.Z. / 03-08-2023'), { ancho: cols[3], vAlign: 'bottom', margenH: 20, margenV: 10 }),
            celda(pPie(paginaTexto, 'right'), { ancho: cols[4], vAlign: 'bottom', margenH: 0, margenV: 10 })
        ])
    ], { borde: 'none' });
}

// Obtiene el responsable principal de la dependencia/programa (1 sola firma).
function obtenerResponsableDependencia(datos) {
    const nombre = mayus(datos.nombre_responsable || datos.nombre_titular, 'RESPONSABLE DEL PROGRAMA');
    const puesto = mayus(datos.puesto_responsable || datos.puesto_titular, 'RESPONSABLE DEL PROGRAMA');
    return { nombre, puesto };
}

function obtenerNombreAlumnoOficial(datos) {
    return mayus(datos.alumno_apellidos_primero || datos.alumno, 'NOMBRE DEL ESTUDIANTE');
}

function obtenerPlanOficial(datos) {
    const raw = String(datos.plan_estudios || datos.plan_educativo_pro || '').trim();
    if (!raw) return 'PLAN 2015-2016';
    return raw.toUpperCase().startsWith('PLAN') ? raw.toUpperCase() : `PLAN ${raw.toUpperCase()}`;
}

function separarActividades(texto, minimo = 3) {
    const limpio = String(texto || '').trim();
    let lista = [];
    if (limpio) {
        lista = limpio
            .split(/\r?\n|;\s*/)
            .map(s => s.replace(/^\d+\s*[-.)]\s*/, '').trim())
            .filter(Boolean);
        if (lista.length === 1 && lista[0].length > 120 && lista[0].includes(',')) {
            lista = lista[0].split(/,\s*/).map(s => s.trim()).filter(Boolean);
        }
    }
    const resultado = lista.map((act, idx) => `${idx + 1}-${act.toUpperCase()}`);
    while (resultado.length < minimo) {
        resultado.push(`${resultado.length + 1}-`);
    }
    return resultado;
}

function tablaActividades(encabezado, textoActividades) {
    const items = separarActividades(textoActividades, 3);
    const filas = [
        fila([
            celda(
                parrafo(encabezado, { negrita: true, tamano: 18, alinear: 'center', espacioDespues: 0 }),
                { ancho: ANCHO_UTIL, margenV: 50, margenH: 90 }
            )
        ])
    ];
    for (const act of items) {
        filas.push(fila([
            celda(
                parrafo(act, { tamano: 17, alinear: 'left', espacioDespues: 0 }),
                { ancho: ANCHO_UTIL, margenV: 55, margenH: 90 }
            )
        ], 360));
    }
    return tabla([ANCHO_UTIL], filas, { borde: 'single', tamanoBorde: 4, colorBorde: '333333' });
}

function lineaTiposPrograma(tipoActual) {
    const norm = normalizarTexto(tipoActual);
    const opciones = [
        { etiqueta: 'Educación para adultos', claves: ['adulto', 'alfabetiz', 'educacion'] },
        { etiqueta: 'Contingencia', claves: ['contingencia', 'emergencia'] },
        { etiqueta: 'Apoyo a la salud', claves: ['salud', 'medic', 'hospital', 'clinica'] },
        { etiqueta: 'Establecido por el ITC', claves: ['itc', 'tecnm', 'tecnologico', 'interno'] },
        { etiqueta: 'Gubernamental', claves: ['gubernamental', 'gobierno', 'dependencia', 'publico', 'ayuntamiento', 'secretaria'] },
        { etiqueta: 'Actividades deportivas, culturales y cívicas', claves: ['deportiv', 'cultural', 'civic'] },
        { etiqueta: 'Cuidado al medio ambiente', claves: ['ambiente', 'ecolog', 'sustentab'] },
        { etiqueta: 'Otros', claves: ['otro'] }
    ];

    let marcada = -1;
    if (norm) {
        marcada = opciones.findIndex(op => op.claves.some(c => norm.includes(c)));
        if (marcada === -1) marcada = opciones.length - 1;
    }

    const runs = [run('Tipo de programa: ', { negrita: true, tamano: 16 })];
    opciones.forEach((op, idx) => {
        const marca = idx === marcada ? 'X' : ' ';
        runs.push(run(`(${marca}) ${op.etiqueta}   `, { negrita: true, tamano: 16 }));
    });
    return parrafoRuns(runs.join(''), { alinear: 'left', espacioAntes: 140, espacioDespues: 120, interlineado: 260 });
}

function casilla(marcada) {
    return marcada ? '☒' : '☐';
}

// ---------------------------------------------------------------------
// 1. SIG-CA-F-49-05: Aceptacion-Plan de Trabajo de Servicio Social
// ---------------------------------------------------------------------
function construirAceptacion(datos) {
    const alumno = obtenerNombreAlumnoOficial(datos);
    const carrera = mayus(datos.carrera, 'N/A');
    const nc = mayus(datos.numero_control, 'N/A');
    const institucion = mayus(datos.institucion, 'DEPENDENCIA RECEPTORA');
    const programa = mayus(datos.nombre_programa, 'PROGRAMA DE SERVICIO SOCIAL');
    const objetivo = mayus(datos.objetivo, 'CONTRIBUIR AL DESARROLLO DE LAS ACTIVIDADES DEL PROGRAMA EN BENEFICIO DE LA COMUNIDAD');
    const horas = Number(datos.horas_requeridas) || 500;
    const fechaInicio = fechaDiagonalMes(datos.fechainicio_ex || datos.fecha_inicio_pe);
    const resp = obtenerResponsableDependencia(datos);

    const cuerpoRuns = [
        run('Me permito informarle que el (la) C. ', { tamano: 18 }),
        run(`  ${alumno}  `, { negrita: true, subrayado: true, tamano: 18 }),
        run(' estudiante de la carrera de: ', { tamano: 18 }),
        run(carrera, { tamano: 18 }),
        run(', con número de control: ', { tamano: 18 }),
        run(nc, { negrita: true, subrayado: true, tamano: 18 }),
        run(', fue aceptado (a) para realizar su ', { tamano: 18 }),
        run('SERVICIO SOCIAL', { negrita: true, subrayado: true, tamano: 18 }),
        run(' en: ', { tamano: 18 }),
        run(institucion, { tamano: 18 }),
        run(', en el programa denominado: ', { tamano: 18 }),
        run(programa, { tamano: 18 }),
        run(' el cual tiene como objetivo: ', { tamano: 18 }),
        run(objetivo, { negrita: true, subrayado: true, tamano: 18 }),
        run(' donde cubrirá un total de ', { tamano: 18 }),
        run(`${horas} horas`, { negrita: true, tamano: 18 }),
        run(' a partir del día: ', { tamano: 18 }),
        run(fechaInicio, { negrita: true, subrayado: true, tamano: 18 }),
        run(', en un lapso mínimo de seis meses, no excediéndose de dos años desempeñando las siguientes:', { tamano: 18 })
    ].join('');

    return [
        tablaEncabezadoOficial('Formato: Aceptación-Plan de Trabajo de Servicio Social', 'SIG-CA-F-49-05', {
            responsable: 'Responsable: Jefa (e) de Gestión Tecnológica y Vinculación',
            revision: 'Revisión 2'
        }),
        parrafo('* ACEPTACIÓN-PLAN DE TRABAJO DE SERVICIO SOCIAL *', { negrita: true, tamano: 18, alinear: 'center', espacioAntes: 180, espacioDespues: 20 }),
        parrafo(obtenerPlanOficial(datos), { negrita: true, tamano: 17, alinear: 'center', espacioDespues: 220 }),
        tablaAutoridadesItc(datos),
        parrafoRuns(cuerpoRuns, { alinear: 'both', espacioAntes: 220, espacioDespues: 200, interlineado: 300 }),
        tablaActividades('ACTIVIDADES A DESARROLLAR', datos.actividades_realizar),
        lineaTiposPrograma(datos.tipo_pro),
        parrafo('', { espacioAntes: 520, espacioDespues: 0 }),
        bloqueFirmaUnica([resp.nombre, resp.puesto, 'Firma responsable y sello']),
        parrafo('', { espacioAntes: 360, espacioDespues: 0 }),
        tablaPieOficial()
    ];
}

// ---------------------------------------------------------------------
// 2. SIG-CA-F-49-07: Reporte, Evaluacion y Autoevaluacion Bimestral
// ---------------------------------------------------------------------
function construirReporteBimestral(datos) {
    const alumno = obtenerNombreAlumnoOficial(datos);
    const carrera = mayus(datos.carrera, 'N/A');
    const nc = mayus(datos.numero_control, 'N/A');
    const periodo = mayus(datos.periodo, 'PERIODO VIGENTE');
    const institucion = mayus(datos.institucion, 'DEPENDENCIA RECEPTORA');
    const programa = mayus(datos.nombre_programa, 'PROGRAMA DE SERVICIO SOCIAL');
    const numReporte = datos.numero_reporte || '___';
    const ini = partesFecha(datos.bimestre_inicio);
    const fin = partesFecha(datos.bimestre_fin);
    const resumenAct = mayus(datos.actividades_realizar, 'ACTIVIDADES REALIZADAS EN EL BIMESTRE');
    const horasAcumuladas = Number(datos.horas_acumuladas || 0);
    const resp = obtenerResponsableDependencia(datos);

    const criterios = [
        'Cumple en tiempo y forma con las actividades encomendadas alcanzando los objetivos',
        'Trabaja en equipo y se adapta a nuevas situaciones',
        'Muestra liderazgo en las actividades encomendadas',
        'Organiza su tiempo y trabaja de manera proactiva',
        'Interpreta la realidad y se sensibiliza aportando soluciones a la problemática con las actividades',
        'Realiza sugerencias innovadoras para beneficio o mejora del programa en el que participa',
        'Tiene iniciativa para ayudar en las actividades encomendadas y muestra espíritu de servicio'
    ];
    const escala = [
        'Insuficiente = 0',
        'Suficiente    = 1',
        'Bueno          = 2',
        'Notable        = 3',
        'Excelente     = 4'
    ];

    // Tabla combinada de 6 columnas: [No., Criterios, Prestador, Responsable, Espacio sin borde, Valor de evaluacion]
    const colsEval = [460, 5620, 1180, 1220, 380, 1700]; // suma 10560
    const bNegro = { val: 'single', sz: 4, color: '000000' };
    const todosBordes = { top: bNegro, left: bNegro, bottom: bNegro, right: bNegro };
    const sinBordes = { top: 'none', left: 'none', bottom: 'none', right: 'none' };

    const filasEval = [
        fila([
            celda(parrafo('No.', { negrita: true, tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[0], fondo: 'D9D9D9', bordes: todosBordes, margenV: 40, margenH: 40 }),
            celda(parrafo('Criterios a evaluar', { negrita: true, tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[1], fondo: 'D9D9D9', bordes: todosBordes, margenV: 40 }),
            celda(parrafo('Prestador de servicio social', { negrita: true, tamano: 14, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[2], fondo: 'D9D9D9', bordes: todosBordes, margenV: 40, margenH: 40 }),
            celda(parrafo('Responsable de programa', { negrita: true, tamano: 14, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[3], fondo: 'D9D9D9', bordes: todosBordes, margenV: 40, margenH: 40 }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[4], bordes: sinBordes, margenV: 0, margenH: 0 }),
            celda(parrafo('Valor de evaluación', { negrita: true, tamano: 14, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[5], fondo: 'D9D9D9', bordes: todosBordes, margenV: 40, margenH: 50 })
        ], 500)
    ];

    criterios.forEach((texto, idx) => {
        const tieneEscala = idx < escala.length;
        filasEval.push(fila([
            celda(parrafo(String(idx + 1), { tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[0], bordes: todosBordes, margenV: 35, margenH: 40 }),
            celda(parrafo(texto, { tamano: 15, alinear: 'left', espacioDespues: 0 }), { ancho: colsEval[1], bordes: todosBordes, margenV: 35, margenH: 60 }),
            celda(parrafo('', { tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[2], bordes: todosBordes, margenV: 35 }),
            celda(parrafo('', { tamano: 15, alinear: 'center', espacioDespues: 0 }), { ancho: colsEval[3], bordes: todosBordes, margenV: 35 }),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[4], bordes: sinBordes, margenV: 0, margenH: 0 }),
            tieneEscala
                ? celda(parrafo(escala[idx], { negrita: true, tamano: 14, alinear: 'left', espacioDespues: 0 }), { ancho: colsEval[5], bordes: todosBordes, margenV: 35, margenH: 60 })
                : celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[5], bordes: sinBordes, margenV: 0, margenH: 0 })
        ], 300));
    });

    // Fila Calificacion
    filasEval.push(fila([
        celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[0], bordes: todosBordes, margenV: 35 }),
        celda(parrafo('Calificación', { negrita: true, tamano: 15, alinear: 'left', espacioDespues: 0 }), { ancho: colsEval[1], bordes: todosBordes, margenV: 35, margenH: 60 }),
        celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[2], bordes: todosBordes, margenV: 35 }),
        celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[3], bordes: todosBordes, margenV: 35 }),
        celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[4], bordes: sinBordes, margenV: 0, margenH: 0 }),
        celda(parrafo('', { espacioDespues: 0 }), { ancho: colsEval[5], bordes: sinBordes, margenV: 0, margenH: 0 })
    ], 310));

    const cajaObservaciones = tabla([8480, ANCHO_UTIL - 8480], [
        fila([
            celda(
                parrafo('Observaciones (opcional):', { negrita: true, tamano: 15, alinear: 'left', espacioDespues: 320 }),
                { ancho: 8480, vAlign: 'top', bordes: todosBordes, margenV: 50, margenH: 80 }
            ),
            celda(parrafo('', { espacioDespues: 0 }), { ancho: ANCHO_UTIL - 8480, bordes: sinBordes, margenV: 0, margenH: 0 })
        ], 680)
    ], { borde: 'none' });

    return [
        tablaEncabezadoOficial('Reporte, Evaluación y Autoevaluación Bimestral de Servicio Social', 'SIG-CA-F-49-07', {
            alinearTitulo: 'left'
        }),
        parrafo('DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN', { negrita: true, tamano: 19, alinear: 'center', espacioAntes: 140, espacioDespues: 20 }),
        parrafo('REPORTE, EVALUACIÓN Y AUTOEVALUACIÓN BIMESTRAL DE SERVICIO SOCIAL', { negrita: true, tamano: 19, alinear: 'center', espacioDespues: 60 }),
        parrafo(`REPORTE No. ${numReporte}`, { negrita: true, tamano: 16, alinear: 'right', espacioDespues: 90 }),
        parrafoRuns(
            run('Nombre: ', { tamano: 16 }) + run(alumno, { tamano: 16 }) +
            run('     Carrera: ', { tamano: 16 }) + run(carrera, { tamano: 16 }) +
            run('     N° de Control: ', { tamano: 16 }) + run(nc, { tamano: 16 }),
            { espacioDespues: 70 }
        ),
        parrafoRuns(
            run('Periodo escolar: ', { tamano: 16 }) + run(periodo, { subrayado: true, tamano: 16 }) +
            run('     Bimestre Reportado: del día: ', { tamano: 16 }) + run(ini.dia, { subrayado: true, tamano: 16 }) +
            run(' Mes ', { tamano: 16 }) + run(ini.mes, { subrayado: true, tamano: 16 }) +
            run(' Año: ', { tamano: 16 }) + run(ini.anio, { subrayado: true, tamano: 16 }) +
            run('  al día: ', { negrita: true, tamano: 16 }) + run(fin.dia, { subrayado: true, tamano: 16 }) +
            run(' Mes ', { tamano: 16 }) + run(fin.mes, { subrayado: true, tamano: 16 }) +
            run('  Año ', { tamano: 16 }) + run(fin.anio, { subrayado: true, tamano: 16 }),
            { espacioDespues: 70 }
        ),
        parrafoRuns(
            run('Empresa/Institución: ', { tamano: 16 }) + run(institucion, { subrayado: true, tamano: 16 }),
            { espacioDespues: 70 }
        ),
        parrafoRuns(
            run('Programa: ', { tamano: 16 }) + run(programa, { subrayado: true, tamano: 16 }),
            { espacioDespues: 70 }
        ),
        parrafo('Resumen de actividades:', { tamano: 16, espacioDespues: 20 }),
        parrafo(resumenAct, { subrayado: true, tamano: 15, espacioDespues: 100 }),
        parrafoRuns(
            run('Total de horas de este reporte: ', { negrita: true, tamano: 17 }) +
            run('  160  ', { negrita: true, subrayado: true, tamano: 17 }) +
            run('   Total de horas acumuladas: ', { negrita: true, tamano: 17 }) +
            run(`  ${horasAcumuladas}  `, { negrita: true, subrayado: true, tamano: 17 }),
            { espacioDespues: 150 }
        ),
        tabla(colsEval, filasEval, { borde: 'none' }),
        parrafo('', { espacioAntes: 120, espacioDespues: 0 }),
        cajaObservaciones,
        parrafo('', { espacioAntes: 480, espacioDespues: 0 }),
        bloqueFirmaDoble(
            [resp.nombre, resp.puesto, 'Firma responsable'],
            [{ texto: 'Firma del prestador (a) de Servicio Social', negrita: false, tamano: 16 }]
        ),
        parrafo(
            'NOTA: ESTE REPORTE DEBERÁ SER LLENADO, ENTREGADO CADA DOS MESES EN ORIGINAL, DENTRO DE LAS FECHAS INDICADAS EN LA OFICINA DE SERVICIO SOCIAL, DE LO CONTRARIO PROCEDERÁ SANCIÓN DE ACUERDO AL REGLAMENTO VIGENTE (No es válido si presenta tachaduras, enmendaduras y/o correcciones).',
            { tamano: 12, alinear: 'both', espacioAntes: 340, espacioDespues: 100 }
        ),
        tablaPieOficial()
    ];
}

// ---------------------------------------------------------------------
// 3. SIG-CA-F-49-03: Solicitud de Servicio Social (basado en la imagen)
// ---------------------------------------------------------------------
function construirSolicitud(datos) {
    const alumno = obtenerNombreAlumnoOficial(datos);
    const carrera = mayus(datos.carrera, 'N/A');
    const nc = mayus(datos.numero_control, 'N/A');
    const semestre = datos.semestre ? `${datos.semestre}°` : '_______';
    const telefono = datos.telefono || '___________________';
    const correo = datos.correo || '_________________________';
    const periodo = datos.periodo || 'Periodo vigente';
    const fechaIni = fechaCorta(datos.fechainicio_ex || datos.fecha_inicio_pe);
    const fechaFin = fechaCorta(datos.fechafin_ex || datos.fecha_fin_pe);
    const institucion = mayus(datos.institucion, 'DEPENDENCIA RECEPTORA');
    const domDep = mayus(datos.domicilio_dependencia || datos.domicilio || datos.direccion, 'NO ESPECIFICADO');
    const resp = obtenerResponsableDependencia(datos);
    const programa = mayus(datos.nombre_programa, 'PROGRAMA DE SERVICIO SOCIAL');

    const origenNorm = normalizarTexto(datos.origen_capital);
    const esPublico = origenNorm.includes('public');
    const esPrivado = origenNorm.includes('privad');
    const esSocial = origenNorm.includes('social');
    const esEducativo = origenNorm.includes('educativ') || normalizarTexto(datos.institucion).includes('tecnologico de culiacan');

    // Encabezado con titulo a la izquierda y cuadro de Foto a la derecha (como en la imagen SIG-CA-F-49-03)
    const bCaja = { val: 'single', sz: 4, color: '555555' };
    const bloqueSuperior = tabla([8460, 2100], [
        fila([
            celda(
                parrafo('DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN', { negrita: true, tamano: 18, alinear: 'center', espacioAntes: 40, espacioDespues: 20 }) +
                parrafo('SOLICITUD DE SERVICIO SOCIAL', { negrita: true, tamano: 18, alinear: 'center', espacioDespues: 20 }) +
                parrafo(obtenerPlanOficial(datos), { negrita: true, tamano: 16, alinear: 'center', espacioDespues: 120 }) +
                parrafo('DATOS PERSONALES', { negrita: true, tamano: 16, alinear: 'left', espacioDespues: 70 }) +
                parrafoRuns(run('Nombre completo: ', { negrita: true, tamano: 16 }) + run(alumno, { tamano: 16 }), { espacioDespues: 70 }) +
                parrafoRuns(
                    run('Sexo: ', { negrita: true, tamano: 16 }) + run('( ) F   ( ) M', { tamano: 16 }) +
                    run('     Teléfono: ', { negrita: true, tamano: 16 }) + run(telefono, { tamano: 16 }) +
                    run('     Email: ', { negrita: true, tamano: 16 }) + run(correo, { tamano: 16 }),
                    { espacioDespues: 40 }
                ),
                { ancho: 8460, vAlign: 'top', margenH: 0, margenV: 20 }
            ),
            celda(
                parrafo('Foto', { tamano: 14, alinear: 'center', color: '555555', espacioAntes: 20, espacioDespues: 0 }),
                {
                    ancho: 2100,
                    vAlign: 'top',
                    fondo: 'EFF4FB',
                    bordes: { top: bCaja, left: bCaja, bottom: bCaja, right: bCaja },
                    margenV: 40,
                    margenH: 40
                }
            )
        ], 2100)
    ], { borde: 'none' });

    const dato = (etiq, val) => parrafoRuns(
        run(`${etiq}: `, { negrita: true, tamano: 16 }) + run(val, { tamano: 16 }),
        { espacioDespues: 85 }
    );

    return [
        tablaEncabezadoOficial('Formato: Solicitud de Servicio Social', 'SIG-CA-F-49-03', { alinearTitulo: 'left' }),
        parrafo('', { espacioAntes: 80, espacioDespues: 0 }),
        bloqueSuperior,
        parrafo('ESCOLARIDAD', { negrita: true, tamano: 16, espacioAntes: 100, espacioDespues: 70 }),
        parrafoRuns(
            run('No. de Control: ', { negrita: true, tamano: 16 }) + run(nc, { tamano: 16 }) +
            run('     Semestre: ', { negrita: true, tamano: 16 }) + run(semestre, { tamano: 16 }) +
            run('     Carrera: ', { negrita: true, tamano: 16 }) + run(carrera, { tamano: 16 }),
            { espacioDespues: 120 }
        ),
        parrafo('DATOS DEL PROGRAMA', { negrita: true, tamano: 16, espacioDespues: 80 }),
        parrafoRuns(
            run('Periodo realización: ', { negrita: true, tamano: 16 }) + run(periodo, { tamano: 16 }) +
            run('   Fecha de Inicio: ', { negrita: true, tamano: 16 }) + run(fechaIni, { tamano: 16 }) +
            run('   Terminación: ', { negrita: true, tamano: 16 }) + run(fechaFin, { tamano: 16 }),
            { espacioDespues: 85 }
        ),
        dato('Nombre empresa/institución', institucion),
        dato('Domicilio', domDep),
        dato('Nombre del Responsable del Programa', resp.nombre),
        dato('Puesto', resp.puesto),
        dato('Nombre del Programa', programa),
        parrafoRuns(
            run('Sector:   ', { negrita: true, tamano: 16 }) +
            run('☐ Primario (Agropecuario)      ☐ Secundario (Industrial)      ☐ Terciario (Servicios)', { tamano: 16 }),
            { espacioAntes: 40, espacioDespues: 85 }
        ),
        parrafoRuns(
            run('Origen de capital:   ', { negrita: true, tamano: 16 }) +
            run(`${casilla(esPublico)} Público     ${casilla(esPrivado)} Privado     ${casilla(esSocial)} Social     ${casilla(esEducativo)} Educativo (Solo para el ITCuliacán)`, { tamano: 16 }),
            { espacioDespues: 180 }
        ),
        parrafo(
            'Me comprometo a realizar el Servicio Social acatando el reglamento emitido por el Tecnológico Nacional de México y llevarlo a cabo en el lugar y periodos manifestados, así como a participar con mis conocimientos e iniciativa en las actividades que desempeñe, procurando dar una imagen positiva del Instituto organismo o dependencia oficial, de no hacerlo así, quedo enterado (a) de la cancelación respectiva, la cual procederá automáticamente.',
            { tamano: 16, alinear: 'both', espacioDespues: 540, interlineado: 260 }
        ),
        bloqueFirmaUnica([{ texto: 'Firma del alumno', negrita: false, tamano: 16 }], 3600),
        parrafo('', { espacioAntes: 320, espacioDespues: 0 }),
        tablaPieOficial()
    ];
}

// ---------------------------------------------------------------------
// 4. SIG-CA-F-49-04: Carta de Presentacion (basada en imagen + SIG-CA-F-49)
// ---------------------------------------------------------------------
function construirPresentacion(datos) {
    const alumno = obtenerNombreAlumnoOficial(datos);
    const carrera = mayus(datos.carrera, 'N/A');
    const nc = mayus(datos.numero_control, 'N/A');
    const semestre = datos.semestre ? `${datos.semestre}°` : 'N/A';
    const institucion = mayus(datos.institucion, 'DEPENDENCIA RECEPTORA');
    const domDep = mayus(datos.domicilio_dependencia || datos.domicilio || datos.direccion, 'CULIACÁN, SINALOA');
    const programa = mayus(datos.nombre_programa, 'PROGRAMA DE SERVICIO SOCIAL');
    const area = mayus(datos.area_departamento, 'ÁREA ASIGNADA');
    const periodo = mayus(datos.periodo, 'PERIODO VIGENTE');
    const fechaIni = fechaCorta(datos.fechainicio_ex || datos.fecha_inicio_pe);
    const fechaFin = fechaCorta(datos.fechafin_ex || datos.fecha_fin_pe);
    const horas = Number(datos.horas_requeridas) || 500;
    const resp = obtenerResponsableDependencia(datos);
    const jefeVinculacion = mayus(datos.jefe_vinculacion, 'RAUL ALFONSO AYON FELIX');

    const origenNorm = normalizarTexto(datos.origen_capital);
    const esPublico = origenNorm.includes('public');
    const esPrivado = origenNorm.includes('privad');
    const esSocial = origenNorm.includes('social');
    const esEducativo = origenNorm.includes('educativ') || normalizarTexto(datos.institucion).includes('tecnologico de culiacan');

    const dato = (etiq, val) => parrafoRuns(
        run(`${etiq}: `, { negrita: true, tamano: 16 }) + run(val, { tamano: 16 }),
        { espacioDespues: 65 }
    );

    const cuerpoPresentacion = [
        run('Por medio de la presente, me permito presentar a sus finas atenciones al (la) C. ', { tamano: 17 }),
        run(alumno, { negrita: true, subrayado: true, tamano: 17 }),
        run(', estudiante de la carrera de ', { tamano: 17 }),
        run(carrera, { negrita: true, tamano: 17 }),
        run(', con número de control ', { tamano: 17 }),
        run(nc, { negrita: true, subrayado: true, tamano: 17 }),
        run(' (', { tamano: 17 }),
        run(`${semestre} semestre`, { tamano: 17 }),
        run('), para realizar su ', { tamano: 17 }),
        run('SERVICIO SOCIAL', { negrita: true, subrayado: true, tamano: 17 }),
        run(' en la dependencia ', { tamano: 17 }),
        run(institucion, { negrita: true, tamano: 17 }),
        run(', dentro del programa denominado ', { tamano: 17 }),
        run(programa, { negrita: true, tamano: 17 }),
        run(' en el área de ', { tamano: 17 }),
        run(area, { tamano: 17 }),
        run(', cubriendo un total de ', { tamano: 17 }),
        run(`${horas} horas`, { negrita: true, tamano: 17 }),
        run(' durante el periodo ', { tamano: 17 }),
        run(periodo, { negrita: true, tamano: 17 }),
        run(' (en un lapso mínimo de seis meses y máximo de dos años).', { tamano: 17 })
    ].join('');

    return [
        tablaEncabezadoOficial('Formato: Carta de Presentación de Servicio Social', 'SIG-CA-F-49-04', { alinearTitulo: 'left' }),
        parrafo('DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN', { negrita: true, tamano: 18, alinear: 'center', espacioAntes: 140, espacioDespues: 20 }),
        parrafo('CARTA DE PRESENTACIÓN DE SERVICIO SOCIAL', { negrita: true, tamano: 18, alinear: 'center', espacioDespues: 20 }),
        parrafo(obtenerPlanOficial(datos), { negrita: true, tamano: 16, alinear: 'center', espacioDespues: 80 }),
        parrafo(`Culiacán, Sinaloa, a ${fechaLargaMx()}`, { tamano: 16, alinear: 'right', espacioDespues: 120 }),

        // Destinatario (1 solo responsable de la dependencia)
        parrafo(resp.nombre, { negrita: true, tamano: 17, espacioDespues: 20 }),
        parrafo(resp.puesto, { negrita: true, tamano: 16, espacioDespues: 20 }),
        parrafo(institucion, { negrita: true, tamano: 16, espacioDespues: 40 }),
        parrafo('P R E S E N T E.', { negrita: true, tamano: 16, espacioDespues: 140 }),

        parrafoRuns(cuerpoPresentacion, { alinear: 'both', espacioDespues: 140, interlineado: 280 }),

        // Secciones estructuradas como en la imagen de referencia
        parrafo('DATOS DEL ESTUDIANTE', { negrita: true, tamano: 16, espacioAntes: 60, espacioDespues: 60 }),
        parrafoRuns(
            run('Nombre completo: ', { negrita: true, tamano: 16 }) + run(alumno, { tamano: 16 }) +
            run('     No. de Control: ', { negrita: true, tamano: 16 }) + run(nc, { tamano: 16 }),
            { espacioDespues: 65 }
        ),
        parrafoRuns(
            run('Carrera: ', { negrita: true, tamano: 16 }) + run(carrera, { tamano: 16 }) +
            run('     Semestre: ', { negrita: true, tamano: 16 }) + run(semestre, { tamano: 16 }),
            { espacioDespues: 65 }
        ),
        parrafoRuns(
            run('Teléfono: ', { negrita: true, tamano: 16 }) + run(datos.telefono || 'Sin registrar', { tamano: 16 }) +
            run('     Email: ', { negrita: true, tamano: 16 }) + run(datos.correo || 'N/A', { tamano: 16 }),
            { espacioDespues: 110 }
        ),

        parrafo('DATOS DEL PROGRAMA Y DEPENDENCIA', { negrita: true, tamano: 16, espacioDespues: 60 }),
        parrafoRuns(
            run('Periodo realización: ', { negrita: true, tamano: 16 }) + run(periodo, { tamano: 16 }) +
            run('   Fecha de Inicio: ', { negrita: true, tamano: 16 }) + run(fechaIni, { tamano: 16 }) +
            run('   Terminación: ', { negrita: true, tamano: 16 }) + run(fechaFin, { tamano: 16 }),
            { espacioDespues: 65 }
        ),
        dato('Nombre empresa/institución', institucion),
        dato('Domicilio', domDep),
        dato('Nombre del Responsable del Programa', resp.nombre),
        dato('Puesto', resp.puesto),
        dato('Nombre del Programa', programa),
        parrafoRuns(
            run('Origen de capital:   ', { negrita: true, tamano: 16 }) +
            run(`${casilla(esPublico)} Público     ${casilla(esPrivado)} Privado     ${casilla(esSocial)} Social     ${casilla(esEducativo)} Educativo (Solo para el ITCuliacán)`, { tamano: 16 }),
            { espacioDespues: 140 }
        ),

        parrafo(
            'Agradecemos de antemano las facilidades otorgadas a nuestro estudiante y solicitamos atentamente emitir la Carta de Aceptación-Plan de Trabajo correspondiente.',
            { tamano: 16, alinear: 'both', espacioDespues: 140 }
        ),
        parrafo('ATENTAMENTE', { negrita: true, tamano: 16, alinear: 'center', espacioDespues: 420 }),
        bloqueFirmaUnica([
            jefeVinculacion,
            'JEFE (A) DEL DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN',
            'Instituto Tecnológico de Culiacán'
        ], 5400),
        parrafo('', { espacioAntes: 200, espacioDespues: 0 }),
        tablaPieOficial()
    ];
}

// ---------------------------------------------------------------------
// 5. SIG-CA-F-49-08: Carta de Terminacion (usando PDF #1 como base)
// ---------------------------------------------------------------------
function construirTerminacion(datos) {
    const alumno = obtenerNombreAlumnoOficial(datos);
    const carrera = mayus(datos.carrera, 'N/A');
    const nc = mayus(datos.numero_control, 'N/A');
    const institucion = mayus(datos.institucion, 'DEPENDENCIA RECEPTORA');
    const programa = mayus(datos.nombre_programa, 'PROGRAMA DE SERVICIO SOCIAL');
    const objetivo = mayus(datos.objetivo, 'CONTRIBUIR AL DESARROLLO DE LAS ACTIVIDADES DEL PROGRAMA');
    const horas = Number(datos.horas_requeridas) || 500;
    const fechaIni = fechaDiagonalMes(datos.fechainicio_ex || datos.fecha_inicio_pe);
    const fechaFin = fechaDiagonalMes(datos.fechafin_ex || datos.fecha_fin_pe);
    const resp = obtenerResponsableDependencia(datos);

    const cuerpoRuns = [
        run('Me permito informarle que el (la) C. ', { tamano: 18 }),
        run(`  ${alumno}  `, { negrita: true, subrayado: true, tamano: 18 }),
        run(' estudiante de la carrera de: ', { tamano: 18 }),
        run(carrera, { tamano: 18 }),
        run(', con número de control: ', { tamano: 18 }),
        run(nc, { negrita: true, subrayado: true, tamano: 18 }),
        run(', ', { tamano: 18 }),
        run('CONCLUYÓ SATISFACTORIAMENTE', { negrita: true, subrayado: true, tamano: 18 }),
        run(' su ', { tamano: 18 }),
        run('SERVICIO SOCIAL', { negrita: true, subrayado: true, tamano: 18 }),
        run(' en: ', { tamano: 18 }),
        run(institucion, { tamano: 18 }),
        run(', en el programa denominado: ', { tamano: 18 }),
        run(programa, { tamano: 18 }),
        run(' cuyo objetivo fue: ', { tamano: 18 }),
        run(objetivo, { negrita: true, subrayado: true, tamano: 18 }),
        run(', cubriendo un total de ', { tamano: 18 }),
        run(`${horas} horas`, { negrita: true, tamano: 18 }),
        run(' en el periodo comprendido del día ', { tamano: 18 }),
        run(fechaIni, { negrita: true, subrayado: true, tamano: 18 }),
        run(' al día ', { tamano: 18 }),
        run(fechaFin, { negrita: true, subrayado: true, tamano: 18 }),
        run(', habiendo desempeñado las siguientes:', { tamano: 18 })
    ].join('');

    return [
        tablaEncabezadoOficial('Formato: Carta de Terminación de Servicio Social', 'SIG-CA-F-49-08', {
            responsable: 'Responsable: Jefa (e) de Gestión Tecnológica y Vinculación',
            revision: 'Revisión 2'
        }),
        parrafo('* CARTA DE TERMINACIÓN DE SERVICIO SOCIAL *', { negrita: true, tamano: 18, alinear: 'center', espacioAntes: 180, espacioDespues: 20 }),
        parrafo(obtenerPlanOficial(datos), { negrita: true, tamano: 17, alinear: 'center', espacioDespues: 200 }),
        tablaAutoridadesItc(datos),
        parrafoRuns(cuerpoRuns, { alinear: 'both', espacioAntes: 200, espacioDespues: 200, interlineado: 300 }),
        tablaActividades('ACTIVIDADES REALIZADAS', datos.actividades_realizar),
        parrafo(
            `Se extiende la presente a petición del interesado en Culiacán, Sinaloa, a ${fechaLargaMx()}, para los fines académicos y administrativos que correspondan.`,
            { tamano: 17, alinear: 'both', espacioAntes: 160, espacioDespues: 480 }
        ),
        bloqueFirmaUnica([resp.nombre, resp.puesto, 'Firma responsable y sello']),
        parrafo('', { espacioAntes: 340, espacioDespues: 0 }),
        tablaPieOficial()
    ];
}

// ---------------------------------------------------------------------
// Catalogo y funcion principal de generacion .docx
// ---------------------------------------------------------------------

const FORMATOS_OFICIALES = {
    carta_presentacion: 'Carta de Presentación',
    carta_aceptacion: 'Aceptación-Plan de Trabajo de Servicio Social',
    solicitud_ss: 'Solicitud de Servicio Social',
    reporte_bimestral: 'Reporte, Evaluación y Autoevaluación Bimestral',
    carta_terminacion: 'Carta de Terminación'
};

function generarFormatoDocx(tipoFormato, datos, nombreResponsableEmision) {
    if (!FORMATOS_OFICIALES[tipoFormato]) {
        throw new Error('Tipo de formato no soportado');
    }

    const datosConRespaldo = {
        ...datos,
        emisor: nombreResponsableEmision || datos.emisor || 'Oficina de Servicio Social'
    };

    let partes;
    if (tipoFormato === 'carta_aceptacion') {
        partes = construirAceptacion(datosConRespaldo);
    } else if (tipoFormato === 'reporte_bimestral') {
        partes = construirReporteBimestral(datosConRespaldo);
    } else if (tipoFormato === 'solicitud_ss') {
        partes = construirSolicitud(datosConRespaldo);
    } else if (tipoFormato === 'carta_presentacion') {
        partes = construirPresentacion(datosConRespaldo);
    } else {
        partes = construirTerminacion(datosConRespaldo);
    }

    const documentXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<w:document ` +
        `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
        `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
        `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
        `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
        `<w:body>${partes.join('')}` +
        `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="680" w:right="840" w:bottom="680" w:left="840"/></w:sectPr>` +
        `</w:body></w:document>`;

    const contentTypesXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Default Extension="png" ContentType="image/png"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `</Types>`;

    const relsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `</Relationships>`;

    const entradas = [
        { nombre: '[Content_Types].xml', contenido: contentTypesXml },
        { nombre: '_rels/.rels', contenido: relsXml },
        { nombre: 'word/document.xml', contenido: documentXml }
    ];

    if (LOGO_ITC_BUFFER) {
        const docRelsXml =
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
            `<Relationship Id="rIdImgLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo_itc.png"/>` +
            `</Relationships>`;
        entradas.push(
            { nombre: 'word/_rels/document.xml.rels', contenido: docRelsXml },
            { nombre: 'word/media/logo_itc.png', contenido: LOGO_ITC_BUFFER }
        );
    }

    return crearZip(entradas);
}

module.exports = { generarFormatoDocx, FORMATOS_OFICIALES };
