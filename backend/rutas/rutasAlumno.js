// Rutas del alumno: panel, datos de contacto, solicitud de programa y documentos PDF.
const express = require('express');
const multer = require('multer');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido, esTextoValido } = require('../validaciones');

const router = express.Router();

// El PDF llega en memoria (maximo 5 MB) y de ahi se guarda en la base.
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('archivo');
const MENSAJE_PDF = 'Solo se permiten archivos en formato PDF con un peso máximo de 5 MB';

// Maximo 5 subidas a la vez (5 x 5 MB) para no llenar la memoria del servidor.
const MAXIMO_SUBIDAS = 5;
let subidasEnCurso = 0;

// Todas las rutas /api/alumno piden sesion de Alumno.
router.use('/alumno', verificarSesion, (req, res, next) => {
    if (req.usuario.rol !== 'Alumno') {
        return res.status(403).json({ success: false, mensaje: 'Solo los alumnos pueden hacer esto' });
    }
    next();
});

// Fecha actual del servidor en horario de Culiacan (America/Mazatlan) en formato YYYY-MM-DD.
function obtenerFechaHoyServidor() {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mazatlan',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const get = (t) => (partes.find(p => p.type === t) || {}).value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
}

function isoSoloFecha(valor) {
    if (!valor) return null;
    if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
        return valor.toISOString().slice(0, 10);
    }
    const s = String(valor).trim();
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function formatearFechaMx(iso) {
    if (!iso) return '—';
    const [anio, mes, dia] = iso.split('-');
    return `${dia}/${mes}/${anio}`;
}

// CU12: Valida que la fecha actual del servidor este dentro del rango del calendario para un reporte bimestral.
async function validarFechaReporteBimestral(pool, idUsuario, tipoDocumento) {
    const coincidencia = /^reporte_bimestral_([1-3])$/.exec(String(tipoDocumento || ''));
    if (!coincidencia) return { permitido: true };

    const numBimestre = Number(coincidencia[1]);
    const hoy = obtenerFechaHoyServidor();

    const r = await pool.request()
        .input('id_usuario', sql.Int, idUsuario)
        .input('bimestre', sql.Int, numBimestre)
        .query(`
            select top 1
                x.id_expediente,
                x.id_periodo,
                pe.nombre_periodo,
                cr.id_calendario,
                cr.fecha_inicio_cr,
                cr.fecha_limite_cr
            from expedientes x
            inner join estudiantes e on e.numero_control = x.numero_control
            left join periodos_escolares pe on pe.id_periodo = x.id_periodo
            left join calendario_reportes cr
                on cr.id_periodo = x.id_periodo and cr.numero_bimestre = @bimestre
            where e.id_usuario = @id_usuario
              and x.estatus_ex = 'activo';
        `);

    const info = r.recordset[0];
    if (!info) {
        // Deja que sp_SubirDocumento responda el mensaje estandar si no tiene expediente activo.
        return { permitido: true };
    }

    const inicioIso = isoSoloFecha(info.fecha_inicio_cr);
    const limiteIso = isoSoloFecha(info.fecha_limite_cr);

    if (!inicioIso || !limiteIso) {
        const detalle = `Intento de entrega de reporte bimestral ${numBimestre} sin calendario configurado (${info.nombre_periodo || 'sin periodo'})`;
        await pool.request()
            .input('id_usuario', sql.Int, idUsuario)
            .input('accion', sql.VarChar(255), 'Entrega fuera de periodo')
            .input('detalles', sql.VarChar(sql.MAX), detalle)
            .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');

        return {
            permitido: false,
            mensaje: `No hay fechas configuradas en el calendario escolar para el reporte bimestral ${numBimestre}. Consulta a la Oficina de Servicio Social.`
        };
    }

    if (hoy < inicioIso || hoy > limiteIso) {
        const motivo = hoy < inicioIso
            ? `La entrega del reporte bimestral ${numBimestre} aún no inicia (periodo establecido: del ${formatearFechaMx(inicioIso)} al ${formatearFechaMx(limiteIso)}).`
            : `El periodo de recepción del reporte bimestral ${numBimestre} ha concluido (estuvo vigente del ${formatearFechaMx(inicioIso)} al ${formatearFechaMx(limiteIso)}).`;

        await pool.request()
            .input('id_usuario', sql.Int, idUsuario)
            .input('accion', sql.VarChar(255), 'Entrega fuera de periodo')
            .input('detalles', sql.VarChar(sql.MAX),
                `Bloqueado reporte bimestral ${numBimestre} el ${formatearFechaMx(hoy)}; ventana permitida: ${formatearFechaMx(inicioIso)} a ${formatearFechaMx(limiteIso)}`)
            .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');

        return { permitido: false, mensaje: motivo };
    }

    return {
        permitido: true,
        validacion: {
            numBimestre,
            hoy,
            inicioIso,
            limiteIso,
            periodo: info.nombre_periodo || ''
        }
    };
}

// Todo lo que muestra el panel: datos, programa, documentos y fechas de reportes.
router.get('/alumno/panel', async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_PerfilAlumno');

        const alumno = r.recordsets[0][0];
        let programa = r.recordsets[1][0] || null;
        let documentos = r.recordsets[2] || [];
        const calendario = r.recordsets[3] || [];
        let constancia = (r.recordsets[4] && r.recordsets[4][0]) || null;

        // Si el expediente ya paso a estatus 'liberado' (CU17), sp_PerfilAlumno no lo trae porque solo filtra 'activo'.
        if (!programa && alumno) {
            const lib = await pool.request()
                .input('numero_control', sql.VarChar(20), alumno.numero_control)
                .query(`
                    declare @id_exp int = (
                        select top 1 id_expediente from expedientes
                        where numero_control = @numero_control and estatus_ex = 'liberado'
                        order by id_expediente desc
                    );

                    select p.nombre_programa, d.nombre_empresa_de as institucion, p.nombre_responsable,
                           p.horario_perfil, p.horas_requeridas, x.horas_acumuladas, x.estatus_ex
                    from expedientes x
                    inner join programas_ss p on x.id_programa = p.id_programa
                    left join dependencias d on p.id_dependencia = d.id_dependencia
                    where x.id_expediente = @id_exp;

                    select id_documento, tipo_documento, version_doc, nombre_archivo,
                           estatus_validacion_do as estatus, observaciones_doc as comentario
                    from documentos
                    where id_expediente = @id_exp and isnull(ruta_archivo, '') <> 'jefe'
                    order by version_doc desc;

                    select id_constancia, folio_unico as folio, fecha_emision_ct as fecha,
                           archivo_pdf as nombre_archivo,
                           case when contenido_pdf is not null then 1 else 0 end as tiene_pdf
                    from constancias_terminacion
                    where id_expediente = @id_exp;
                `);
            if (lib.recordsets[0][0]) {
                programa = lib.recordsets[0][0];
                documentos = lib.recordsets[1] || [];
                constancia = lib.recordsets[2][0] || null;
            }
        }

        res.json({
            alumno,
            programa,
            documentos,
            calendario,
            constancia,
            fecha_servidor: obtenerFechaHoyServidor()
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al cargar el panel');
    }
});

// Actualiza telefono, domicilio y direccion.
router.put('/alumno/datos', async (req, res) => {
    const { telefono, domicilio, direccion } = req.body;

    if (!/^\d{10}$/.test(telefono)) {
        return res.status(400).json({ success: false, mensaje: 'El teléfono debe tener 10 dígitos' });
    }
    if (!esTextoValido(domicilio, 255) || !esTextoValido(direccion, 255)) {
        return res.status(400).json({ success: false, mensaje: 'Escribe tu domicilio y dirección' });
    }

    try {
        const pool = await getPool();
        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('telefono', sql.VarChar(10), String(telefono))
            .input('domicilio', sql.VarChar(255), domicilio.trim())
            .input('direccion', sql.VarChar(255), direccion.trim())
            .execute('sp_ActualizarDatosAlumno');

        res.json({ success: true, mensaje: 'Datos actualizados correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al actualizar datos');
    }
});

// Programas que el alumno puede elegir.
router.get('/alumno/programas', async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_ProgramasDisponibles');
        res.json(r.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al listar programas');
    }
});

// El alumno solicita un programa.
router.post('/alumno/solicitud', async (req, res) => {
    if (!esIdValido(req.body.id_programa)) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona un programa válido' });
    }

    try {
        const pool = await getPool();
        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('id_programa', sql.Int, Number(req.body.id_programa))
            .execute('sp_SolicitarPrograma');

        res.status(201).json({ success: true, mensaje: 'Solicitud de programa registrada correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al solicitar programa');
    }
});

// Sube un PDF. Llega como formulario con los campos "tipo" y "archivo".
router.post('/alumno/documentos', (req, res) => {
    if (subidasEnCurso >= MAXIMO_SUBIDAS) {
        return res.status(503).json({ success: false, mensaje: 'Hay muchas subidas en este momento, intenta de nuevo en unos segundos' });
    }
    subidasEnCurso++;
    res.on('close', () => subidasEnCurso--);

    subida(req, res, async (errSubida) => {
        const archivo = req.file;

        // Pasa de 5 MB, no es .pdf o no empieza con "%PDF"
        if (errSubida || !archivo || !archivo.originalname.toLowerCase().endsWith('.pdf')
            || archivo.buffer.subarray(0, 4).toString() !== '%PDF') {
            return res.status(400).json({ success: false, mensaje: MENSAJE_PDF });
        }

        try {
            const pool = await getPool();

            // CU12: Valida que los reportes bimestrales se suban estrictamente dentro de su ventana oficial.
            const chequeoFecha = await validarFechaReporteBimestral(pool, req.usuario.id_usuario, req.body.tipo);
            if (!chequeoFecha.permitido) {
                return res.status(400).json({
                    success: false,
                    fuera_de_periodo: true,
                    mensaje: chequeoFecha.mensaje
                });
            }

            await pool.request()
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('tipo', sql.VarChar(50), req.body.tipo)
                .input('nombre_archivo', sql.VarChar(255), Buffer.from(archivo.originalname, 'latin1').toString('utf8'))
                .input('tamano', sql.Int, archivo.size)
                .input('contenido', sql.VarBinary(sql.MAX), archivo.buffer)
                .execute('sp_SubirDocumento');

            // CU12 paso 5: deja constancia de la validacion de fecha en la bitacora.
            if (chequeoFecha.validacion) {
                const v = chequeoFecha.validacion;
                try {
                    await pool.request()
                        .input('id_usuario', sql.Int, req.usuario.id_usuario)
                        .input('accion', sql.VarChar(255), 'Validacion fecha reporte bimestral')
                        .input('detalles', sql.VarChar(sql.MAX),
                            `Reporte bimestral ${v.numBimestre} validado en fecha (${formatearFechaMx(v.hoy)}) dentro del periodo ${formatearFechaMx(v.inicioIso)} - ${formatearFechaMx(v.limiteIso)}`)
                        .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');
                } catch (_) {}
            }

            res.status(201).json({ success: true, mensaje: 'Documento subido correctamente' });
        } catch (err) {
            responderErrorSql(res, err, 'Error al subir documento');
        }
    });
});

// Regresa un PDF del alumno para verlo.
router.get('/alumno/documentos/:id', async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id no es válido' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('id_documento', sql.Int, Number(req.params.id))
            .execute('sp_ObtenerArchivoAlumno');

        if (r.recordset.length === 0) {
            return res.status(404).json({ success: false, mensaje: 'Documento no encontrado' });
        }
        res.type('application/pdf').send(r.recordset[0].contenido_pdf);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener el archivo');
    }
});

module.exports = router;