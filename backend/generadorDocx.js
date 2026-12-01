// Generador ligero de archivos Word editables (.docx) en formato OOXML estandar (sin dependencias externas).
// Crea un contenedor ZIP valido con [Content_Types].xml, _rels/.rels y word/document.xml.
const zlib = require('zlib');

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

// Empaqueta un arreglo de { nombre, contenido: Buffer } en un Buffer ZIP estandar.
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

        // Local file header (30 bytes + nombre)
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);   // signature
        local.writeUInt16LE(20, 4);           // version needed (2.0)
        local.writeUInt16LE(0, 6);            // flags
        local.writeUInt16LE(8, 8);            // compression: deflate
        local.writeUInt16LE(0, 10);           // mod time
        local.writeUInt16LE(0, 12);           // mod date
        local.writeUInt32LE(crc, 14);         // crc32
        local.writeUInt32LE(comprimido.length, 18);
        local.writeUInt32LE(datos.length, 22);
        local.writeUInt16LE(nombreBuf.length, 26);
        local.writeUInt16LE(0, 28);           // extra len

        locales.push(local, nombreBuf, comprimido);

        // Central directory file header (46 bytes + nombre)
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); // signature
        central.writeUInt16LE(20, 4);         // version made by
        central.writeUInt16LE(20, 6);         // version needed
        central.writeUInt16LE(0, 8);          // flags
        central.writeUInt16LE(8, 10);         // compression: deflate
        central.writeUInt16LE(0, 12);         // mod time
        central.writeUInt16LE(0, 14);         // mod date
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(comprimido.length, 20);
        central.writeUInt32LE(datos.length, 24);
        central.writeUInt16LE(nombreBuf.length, 28);
        central.writeUInt16LE(0, 30);         // extra len
        central.writeUInt16LE(0, 32);         // comment len
        central.writeUInt16LE(0, 34);         // disk number
        central.writeUInt16LE(0, 36);         // internal attrs
        central.writeUInt32LE(0, 38);         // external attrs
        central.writeUInt32LE(offset, 42);    // local header offset

        centrales.push(central, nombreBuf);
        offset += local.length + nombreBuf.length + comprimido.length;
    }

    const dirCentral = Buffer.concat(centrales);
    const fin = Buffer.alloc(22);
    fin.writeUInt32LE(0x06054b50, 0);          // end of central dir signature
    fin.writeUInt16LE(0, 4);                   // disk number
    fin.writeUInt16LE(0, 6);                   // start disk
    fin.writeUInt16LE(entradas.length, 8);     // entries on disk
    fin.writeUInt16LE(entradas.length, 10);    // total entries
    fin.writeUInt32LE(dirCentral.length, 12);  // central dir size
    fin.writeUInt32LE(offset, 16);             // central dir offset
    fin.writeUInt16LE(0, 20);                  // comment len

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

// Crea un parrafo OOXML.
function parrafo(texto, { negrita = false, tamano = 22, alinear = 'both', color = '111111', espacioAntes = 0, espacioDespues = 140 } = {}) {
    const jc = alinear ? `<w:jc w:val="${alinear}"/>` : '';
    const b = negrita ? '<w:b/>' : '';
    return `<w:p>` +
        `<w:pPr>${jc}<w:spacing w:before="${espacioAntes}" w:after="${espacioDespues}"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${b}<w:color w:val="${color}"/><w:sz w:val="${tamano}"/><w:szCs w:val="${tamano}"/></w:rPr>` +
        `<w:t xml:space="preserve">${escaparXml(texto)}</w:t></w:r></w:p>`;
}

// Crea un parrafo con etiqueta en negrita y valor normal.
function parrafoDato(etiqueta, valor) {
    return `<w:p>` +
        `<w:pPr><w:spacing w:before="0" w:after="90"/></w:pPr>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:b/><w:color w:val="1B396A"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>` +
        `<w:t xml:space="preserve">${escaparXml(etiqueta)}: </w:t></w:r>` +
        `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="111111"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>` +
        `<w:t xml:space="preserve">${escaparXml(valor || 'N/A')}</w:t></w:r></w:p>`;
}

const FORMATOS_OFICIALES = {
    carta_presentacion: 'Carta de Presentación',
    carta_aceptacion: 'Formato de Carta de Aceptación',
    solicitud_ss: 'Solicitud de Servicio Social',
    reporte_bimestral: 'Formato de Reporte Bimestral',
    carta_terminacion: 'Formato de Carta de Terminación'
};

function fechaLargaMx() {
    return new Date().toLocaleDateString('es-MX', {
        timeZone: 'America/Mazatlan',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
}

// Construye el documento Word (.docx) con los datos precargados del alumno y su programa.
function generarFormatoDocx(tipoFormato, datos, nombreResponsableEmision) {
    const titulo = FORMATOS_OFICIALES[tipoFormato];
    if (!titulo) {
        throw new Error('Tipo de formato no soportado');
    }

    const hoy = fechaLargaMx();
    const partes = [
        parrafo('TECNOLÓGICO NACIONAL DE MÉXICO', { negrita: true, tamano: 28, alinear: 'center', color: '1B396A', espacioDespues: 40 }),
        parrafo('INSTITUTO TECNOLÓGICO DE CULIACÁN', { negrita: true, tamano: 24, alinear: 'center', color: '1B396A', espacioDespues: 40 }),
        parrafo('DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN · OFICINA DE SERVICIO SOCIAL', { tamano: 18, alinear: 'center', color: '555555', espacioDespues: 240 }),
        parrafo(`Culiacán, Sinaloa, a ${hoy}`, { alinear: 'right', tamano: 20, espacioDespues: 200 }),
        parrafo(titulo.toUpperCase(), { negrita: true, tamano: 26, alinear: 'center', color: '1B396A', espacioDespues: 220 })
    ];

    if (tipoFormato === 'carta_presentacion') {
        partes.push(
            parrafo(`${datos.nombre_titular || datos.nombre_responsable || 'A QUIEN CORRESPONDA'}`, { negrita: true, alinear: 'left', espacioDespues: 40 }),
            parrafo(`${datos.puesto_titular || datos.puesto_responsable || 'Titular / Responsable'}`, { alinear: 'left', espacioDespues: 40 }),
            parrafo(`${datos.institucion || 'Dependencia Receptora'}`, { negrita: true, alinear: 'left', espacioDespues: 160 }),
            parrafo('P R E S E N T E.', { negrita: true, alinear: 'left', espacioDespues: 200 }),
            parrafo(
                `Por medio de la presente, me permito presentar a sus finas atenciones al(la) C. ${datos.alumno}, ` +
                `estudiante de la carrera de ${datos.carrera || 'N/A'} con número de control ${datos.numero_control} ` +
                `(${datos.semestre || ''}° semestre, ${datos.plan_estudios || 'Plan Vigente'}), quien ha sido asignado(a) ` +
                `para realizar su Servicio Social en el programa "${datos.nombre_programa}" durante el periodo escolar ${datos.periodo || 'vigente'}.`
            ),
            parrafo(
                `El servicio social comprende un total de ${datos.horas_requeridas || 500} horas en un periodo no menor a seis meses ` +
                `ni mayor a dos años, desempeñando actividades en el área de ${datos.area_departamento || 'la dependencia'}. ` +
                `Agradecemos de antemano las facilidades otorgadas y solicitamos atentamente emitir la Carta de Aceptación correspondiente.`
            )
        );
    } else if (tipoFormato === 'carta_aceptacion') {
        partes.push(
            parrafo('JEFE DEL DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN', { negrita: true, alinear: 'left', espacioDespues: 40 }),
            parrafo('INSTITUTO TECNOLÓGICO DE CULIACÁN', { negrita: true, alinear: 'left', espacioDespues: 160 }),
            parrafo('P R E S E N T E.', { negrita: true, alinear: 'left', espacioDespues: 200 }),
            parrafo(
                `Por medio de la presente hago constar que el(la) C. ${datos.alumno}, con número de control ${datos.numero_control}, ` +
                `estudiante de la carrera de ${datos.carrera || 'N/A'}, ha sido ACEPTADO(A) para realizar su Servicio Social en ` +
                `${datos.institucion || 'esta dependencia'}, dentro del programa "${datos.nombre_programa}" en el área de ${datos.area_departamento || 'N/A'}.`
            ),
            parrafo(
                `El(la) prestador(a) cubrirá un total de ${datos.horas_requeridas || 500} horas bajo la supervisión de ` +
                `${datos.nombre_responsable || datos.nombre_titular || 'el responsable asignado'} (${datos.puesto_responsable || datos.puesto_titular || 'Responsable'}), ` +
                `en el horario: ${datos.horario_perfil || 'A convenir'}.`
            )
        );
    } else if (tipoFormato === 'solicitud_ss') {
        partes.push(
            parrafo(
                `El(la) suscrito(a) ${datos.alumno}, con número de control ${datos.numero_control}, solicita formalmente su inscripción ` +
                `al Servicio Social en el periodo escolar ${datos.periodo || 'vigente'} conforme a los datos registrados en la plataforma institucional:`
            )
        );
    } else if (tipoFormato === 'reporte_bimestral') {
        partes.push(
            parrafo(
                `Formato editable de Reporte Bimestral de Servicio Social correspondiente al periodo ${datos.periodo || 'vigente'}. ` +
                `Complete el número de bimestre (1, 2 o 3), las horas reportadas y la síntesis de actividades realizadas.`
            ),
            parrafoDato('Número de bimestre', '[ 1 / 2 / 3 ]'),
            parrafoDato('Horas reportadas en este bimestre', '[ Capturar horas ]'),
            parrafoDato('Horas acumuladas a la fecha', `${datos.horas_acumuladas || 0} de ${datos.horas_requeridas || 500}`)
        );
    } else if (tipoFormato === 'carta_terminacion') {
        partes.push(
            parrafo('JEFE DEL DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN', { negrita: true, alinear: 'left', espacioDespues: 40 }),
            parrafo('INSTITUTO TECNOLÓGICO DE CULIACÁN', { negrita: true, alinear: 'left', espacioDespues: 160 }),
            parrafo('P R E S E N T E.', { negrita: true, alinear: 'left', espacioDespues: 200 }),
            parrafo(
                `Por medio de la presente se hace constar que el(la) C. ${datos.alumno}, con número de control ${datos.numero_control}, ` +
                `estudiante de la carrera de ${datos.carrera || 'N/A'}, CONCLUYÓ SATISFACTORIAMENTE su Servicio Social en ` +
                `${datos.institucion || 'esta dependencia'}, dentro del programa "${datos.nombre_programa}", habiendo cubierto ` +
                `el total de ${datos.horas_requeridas || 500} horas requeridas.`
            )
        );
    }

    // Bloque comun con todos los datos precargados del alumno y del programa
    partes.push(
        parrafo('DATOS DEL ESTUDIANTE Y DEL PROGRAMA', { negrita: true, tamano: 22, alinear: 'left', color: '1B396A', espacioAntes: 180, espacioDespues: 120 }),
        parrafoDato('Nombre del estudiante', datos.alumno),
        parrafoDato('Número de control', datos.numero_control),
        parrafoDato('Carrera y semestre', `${datos.carrera || 'N/A'} · ${datos.semestre || 'N/A'}° semestre (${datos.plan_estudios || 'N/A'})`),
        parrafoDato('Correo institucional', datos.correo),
        parrafoDato('Teléfono / Domicilio', `${datos.telefono || 'Sin teléfono'} · ${datos.domicilio || ''} ${datos.direccion || ''}`.trim()),
        parrafoDato('Dependencia / Empresa', datos.institucion),
        parrafoDato('Programa de Servicio Social', datos.nombre_programa),
        parrafoDato('Área o departamento', datos.area_departamento),
        parrafoDato('Responsable', `${datos.nombre_responsable || datos.nombre_titular || 'N/A'} (${datos.puesto_responsable || datos.puesto_titular || 'N/A'})`),
        parrafoDato('Periodo escolar', datos.periodo),
        parrafoDato('Horas requeridas', String(datos.horas_requeridas || 500)),
        parrafoDato('Actividades', datos.actividades_realizar || 'Según plan de trabajo del programa'),
        parrafo('ATENTAMENTE', { negrita: true, alinear: 'center', espacioAntes: 320, espacioDespues: 360 }),
        parrafo('______________________________________________', { alinear: 'center', espacioDespues: 40 }),
        parrafo(nombreResponsableEmision || 'Oficina de Servicio Social / Gestión Tecnológica y Vinculación', { negrita: true, alinear: 'center', espacioDespues: 20 }),
        parrafo('Instituto Tecnológico de Culiacán', { alinear: 'center', tamano: 20, color: '555555' })
    );

    const documentXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
        `<w:body>${partes.join('')}` +
        `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
        `</w:body></w:document>`;

    const contentTypesXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
        `</Types>`;

    const relsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
        `</Relationships>`;

    return crearZip([
        { nombre: '[Content_Types].xml', contenido: contentTypesXml },
        { nombre: '_rels/.rels', contenido: relsXml },
        { nombre: 'word/document.xml', contenido: documentXml }
    ]);
}

module.exports = { generarFormatoDocx, FORMATOS_OFICIALES };
