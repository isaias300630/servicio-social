// PRE-CU01: Curso de induccion con codigo QR dinamico (vigencia de 10 segundos)
// y llenado obligatorio de formularios institucionales (FORMS) dentro del sistema.
const express = require('express');
const crypto = require('crypto');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { generarQrSvg } = require('../generadorQr');

const router = express.Router();

const ROLES_JEFES = ['Jefe de Oficina de SS', 'Jefe de Vinculacion'];
const ACCION_CONFIG_CURSO = 'CURSO_INDUCCION_CONFIG';
const VIGENCIA_QR_SEGUNDOS = 10;

function soloJefes(req, res, next) {
    if (!ROLES_JEFES.includes(req.usuario.rol)) {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo el Jefe de Oficina de SS o el Jefe de Vinculación pueden gestionar el curso de inducción'
        });
    }
    next();
}

function soloAlumno(req, res, next) {
    if (req.usuario.rol !== 'Alumno') {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo los alumnos pueden registrar su asistencia y llenar los FORMS de inducción'
        });
    }
    next();
}

function secretoQr() {
    return process.env.CLAVE_SECRETA || 'tecnm-culiacan-induccion-qr';
}

function ventanaActual(ahoraMs = Date.now()) {
    return Math.floor(ahoraMs / (VIGENCIA_QR_SEGUNDOS * 1000));
}

function codigoParaVentana(sesionId, ventana) {
    const hash = crypto
        .createHmac('sha256', secretoQr())
        .update(`QR-INDUCCION:${sesionId}:${ventana}`)
        .digest('hex')
        .slice(0, 8)
        .toUpperCase();
    return `ITC-${hash}`;
}

function construirQrActual(req, config, ahoraMs = Date.now()) {
    const ventana = ventanaActual(ahoraMs);
    const codigo = codigoParaVentana(config.sesion_id, ventana);
    const transcurrido = Math.floor((ahoraMs % (VIGENCIA_QR_SEGUNDOS * 1000)) / 1000);
    const segundosRestantes = Math.max(1, VIGENCIA_QR_SEGUNDOS - transcurrido);

    const protocolo = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers.host || 'servicio-social-csqd.onrender.com';
    const contenidoQr = `${protocolo}://${host}/induccion.html?qr=${codigo}`;

    return {
        codigo,
        ventana,
        vigencia_segundos: VIGENCIA_QR_SEGUNDOS,
        segundos_restantes: segundosRestantes,
        contenido_qr: contenidoQr,
        svg: generarQrSvg(contenidoQr, 240)
    };
}

function extraerCodigoDeEntrada(entrada) {
    const raw = String(entrada || '').trim();
    if (!raw) return '';
    const mUrl = /[?&]qr=(ITC-[A-Za-z0-9]+)/i.exec(raw);
    if (mUrl) return mUrl[1].toUpperCase();
    return raw.toUpperCase();
}

async function obtenerConfigCurso(pool) {
    const r = await pool.request()
        .input('accion', sql.VarChar(255), ACCION_CONFIG_CURSO)
        .query(`
            select top 1 detalles, fecha_hora_bl
            from bitacora_logs
            where accion = @accion
            order by id_log desc;
        `);
    if (!r.recordset[0] || !r.recordset[0].detalles) return null;
    try {
        return JSON.parse(r.recordset[0].detalles);
    } catch (_) {
        return null;
    }
}

function hoyCuliacanIso() {
    const partes = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Mazatlan',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());
    const g = (t) => (partes.find(p => p.type === t) || {}).value || '';
    return `${g('year')}-${g('month')}-${g('day')}`;
}

// ---------------------------------------------------------------------
// Endpoints para Jefes (activar/programar curso, proyectar QR de 10 s y ver asistentes)
// ---------------------------------------------------------------------

router.post('/induccion/configurar', verificarSesion, soloJefes, async (req, res) => {
    const { activo, titulo, fecha, lugar, expositor } = req.body || {};
    const activar = Boolean(activo);

    const tituloLimpio = String(titulo || '').trim().slice(0, 150) || 'Curso de Inducción al Servicio Social';
    const fechaLimpia = String(fecha || hoyCuliacanIso()).trim().slice(0, 20);
    const lugarLimpio = String(lugar || '').trim().slice(0, 150) || 'Auditorio / Plataforma Institucional TecNM';
    const expositorLimpio = String(expositor || '').trim().slice(0, 120) || 'Oficina de Servicio Social y Desarrollo Comunitario';

    try {
        const pool = await getPool();
        const prev = await obtenerConfigCurso(pool);
        const sesionId = activar
            ? (prev && prev.activo ? prev.sesion_id : crypto.randomUUID().slice(0, 12))
            : (prev ? prev.sesion_id : 'cerrado');

        const nuevaConfig = {
            activo: activar,
            sesion_id: sesionId,
            titulo: tituloLimpio,
            fecha: fechaLimpia,
            lugar: lugarLimpio,
            expositor: expositorLimpio,
            actualizado_el: new Date().toISOString()
        };

        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), ACCION_CONFIG_CURSO)
            .input('detalles', sql.VarChar(sql.MAX), JSON.stringify(nuevaConfig))
            .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');

        res.json({
            success: true,
            curso: nuevaConfig,
            qr: activar ? construirQrActual(req, nuevaConfig) : null,
            mensaje: activar
                ? 'Curso de inducción activado con código QR dinámico (cada 10 segundos)'
                : 'Curso de inducción finalizado correctamente'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al configurar el curso de inducción');
    }
});

router.get('/induccion/panel-jefe', verificarSesion, soloJefes, async (req, res) => {
    try {
        const pool = await getPool();
        const curso = await obtenerConfigCurso(pool);
        const activo = Boolean(curso && curso.activo);

        const asistentesRes = await pool.request().query(`
            select e.numero_control,
                   ltrim(rtrim(e.nombrees + ' ' + e.apellido_paterno_es + ' ' + isnull(e.apellido_materno_es, ''))) as alumno,
                   e.carrera,
                   e.semestre,
                   isnull(e.induccion_completa, 0) as induccion_completa,
                   ci.fecha_asistencia_ci,
                   isnull(ci.asistio_ci, 0) as asistio_ci,
                   isnull(ci.forms_lleno, 0) as forms_lleno
            from estudiantes e
            left join (
                select numero_control, fecha_asistencia_ci, asistio_ci, forms_lleno,
                       row_number() over (partition by numero_control order by id_curso desc) as rn
                from curso_induccion
            ) ci on ci.numero_control = e.numero_control and ci.rn = 1
            order by isnull(ci.asistio_ci, 0) desc, e.numero_control desc;
        `);

        res.json({
            success: true,
            curso: curso || { activo: false },
            qr: activo ? construirQrActual(req, curso) : null,
            alumnos: asistentesRes.recordset || []
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al cargar el panel del curso de inducción');
    }
});

// ---------------------------------------------------------------------
// Endpoints para Alumno (PRE-CU01: consultar curso/QR, validar QR 10s, enviar FORMS)
// ---------------------------------------------------------------------

router.get('/induccion/estado', verificarSesion, soloAlumno, async (req, res) => {
    try {
        const pool = await getPool();
        const curso = await obtenerConfigCurso(pool);
        const cursoActivo = Boolean(curso && curso.activo);

        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query(`
                select top 1
                    e.numero_control,
                    ltrim(rtrim(e.nombrees + ' ' + e.apellido_paterno_es + ' ' + isnull(e.apellido_materno_es, ''))) as alumno,
                    e.carrera,
                    e.semestre,
                    e.plan_estudios,
                    e.telefono_es as telefono,
                    isnull(e.induccion_completa, 0) as induccion_completa,
                    ci.id_curso,
                    ci.fecha_asistencia_ci,
                    isnull(ci.asistio_ci, 0) as asistio_ci,
                    isnull(ci.forms_lleno, 0) as forms_lleno,
                    ci.respuestas_forms
                from estudiantes e
                left join (
                    select top 1 *
                    from curso_induccion
                    where numero_control = (select numero_control from estudiantes where id_usuario = @id_usuario)
                    order by id_curso desc
                ) ci on ci.numero_control = e.numero_control
                where e.id_usuario = @id_usuario;
            `);

        const est = r.recordset[0];
        if (!est) {
            return res.status(404).json({ success: false, mensaje: 'Alumno no encontrado' });
        }

        // Extension 2a: No hay curso de induccion programado.
        if (!cursoActivo && !est.induccion_completa) {
            return res.json({
                success: true,
                curso_activo: false,
                mensaje: 'No hay curso de inducción programado',
                alumno: est,
                qr: null
            });
        }

        res.json({
            success: true,
            curso_activo: cursoActivo,
            curso: cursoActivo ? {
                titulo: curso.titulo,
                fecha: curso.fecha,
                lugar: curso.lugar,
                expositor: curso.expositor
            } : null,
            qr: cursoActivo && !est.asistio_ci ? construirQrActual(req, curso) : null,
            alumno: {
                numero_control: est.numero_control,
                alumno: est.alumno,
                carrera: est.carrera,
                semestre: est.semestre,
                plan_estudios: est.plan_estudios,
                telefono: est.telefono,
                asistio: Boolean(est.asistio_ci || est.induccion_completa),
                forms_lleno: Boolean(est.forms_lleno || est.induccion_completa),
                induccion_completa: Boolean(est.induccion_completa),
                fecha_asistencia: est.fecha_asistencia_ci
            }
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al consultar el curso de inducción');
    }
});

// Paso 4-5 y Extension 4a (QR expirado tras 10 segundos)
router.post('/induccion/validar-qr', verificarSesion, soloAlumno, async (req, res) => {
    const codigoRecibido = extraerCodigoDeEntrada(req.body && req.body.codigo);
    if (!codigoRecibido) {
        return res.status(400).json({ success: false, mensaje: 'Escanea o captura el código QR vigente' });
    }

    try {
        const pool = await getPool();
        const curso = await obtenerConfigCurso(pool);
        if (!curso || !curso.activo) {
            return res.status(400).json({ success: false, mensaje: 'No hay curso de inducción programado' });
        }

        const ahora = Date.now();
        const vActual = ventanaActual(ahora);
        const codigoVigente = codigoParaVentana(curso.sesion_id, vActual);

        if (codigoRecibido !== codigoVigente) {
            // Revisa si pertenece a una ventana expirada (ultimos 10 minutos) -> Extension 4a.
            let fueExpirado = false;
            for (let delta = 1; delta <= 60; delta++) {
                if (codigoRecibido === codigoParaVentana(curso.sesion_id, vActual - delta)) {
                    fueExpirado = true;
                    break;
                }
            }

            if (fueExpirado) {
                return res.status(410).json({
                    success: false,
                    expirado: true,
                    qr: construirQrActual(req, curso, ahora),
                    mensaje: 'El código QR ha expirado (vigencia de 10 segundos). Escanea el nuevo código QR vigente.'
                });
            }

            return res.status(400).json({
                success: false,
                qr: construirQrActual(req, curso, ahora),
                mensaje: 'El código QR no corresponde al curso de inducción activo.'
            });
        }

        // Codigo QR valido dentro de la ventana de 10 segundos -> registra asistencia en curso_induccion.
        const estRes = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query('select numero_control from estudiantes where id_usuario = @id_usuario');
        const nc = estRes.recordset[0] && estRes.recordset[0].numero_control;
        if (!nc) return res.status(404).json({ success: false, mensaje: 'Alumno no encontrado' });

        await pool.request()
            .input('nc', sql.VarChar(20), nc)
            .input('hoy', sql.VarChar(20), hoyCuliacanIso())
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('detalles', sql.VarChar(sql.MAX), `Asistencia registrada por QR dinámico (${codigoVigente}) para ${nc}`)
            .query(`
                if exists (select 1 from curso_induccion where numero_control = @nc)
                    update curso_induccion
                    set asistio_ci = 1, fecha_asistencia_ci = @hoy, activo_ci = 1
                    where numero_control = @nc;
                else
                    insert into curso_induccion (numero_control, fecha_asistencia_ci, asistio_ci, forms_lleno, activo_ci)
                    values (@nc, @hoy, 1, 0, 1);

                insert into bitacora_logs (id_usuario, accion, detalles)
                values (@id_usuario, 'Asistencia curso de induccion', @detalles);
            `);

        res.json({
            success: true,
            asistencia_registrada: true,
            mensaje: 'Asistencia registrada correctamente. Ya puedes llenar los formularios institucionales (FORMS).'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al validar el código QR');
    }
});

// Pasos 6-12 y Extension 9a (Formularios incompletos)
router.post('/induccion/forms', verificarSesion, soloAlumno, async (req, res) => {
    const b = req.body || {};
    const texto = (v) => (v === undefined || v === null) ? '' : String(v).trim();

    const respuestas = {
        telefono: texto(b.telefono),
        porcentaje_creditos: b.porcentaje_creditos,
        modalidad_interes: texto(b.modalidad_interes),
        disponibilidad_horario: texto(b.disponibilidad_horario),
        sector_interes: texto(b.sector_interes),
        conoce_horas_reglamento: Boolean(b.conoce_horas_reglamento),
        conoce_reportes_bimestrales: Boolean(b.conoce_reportes_bimestrales),
        acepta_reglamento_tecnm: Boolean(b.acepta_reglamento_tecnm)
    };

    const pct = Number(respuestas.porcentaje_creditos);
    const incompleto =
        !/^\d{10}$/.test(respuestas.telefono) ||
        respuestas.porcentaje_creditos === '' ||
        respuestas.porcentaje_creditos === undefined ||
        respuestas.porcentaje_creditos === null ||
        !Number.isFinite(pct) || pct < 0 || pct > 100 ||
        !respuestas.modalidad_interes ||
        !respuestas.disponibilidad_horario ||
        !respuestas.sector_interes ||
        !respuestas.conoce_horas_reglamento ||
        !respuestas.conoce_reportes_bimestrales ||
        !respuestas.acepta_reglamento_tecnm;

    if (incompleto) {
        return res.status(400).json({
            success: false,
            mensaje: 'Los formularios deben ser completados en su totalidad'
        });
    }

    try {
        const pool = await getPool();
        const estRes = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query(`
                select e.numero_control,
                       isnull(e.induccion_completa, 0) as induccion_completa,
                       isnull((select top 1 asistio_ci from curso_induccion where numero_control = e.numero_control order by id_curso desc), 0) as asistio_ci
                from estudiantes e
                where e.id_usuario = @id_usuario;
            `);

        const est = estRes.recordset[0];
        if (!est) return res.status(404).json({ success: false, mensaje: 'Alumno no encontrado' });

        if (!est.asistio_ci && !est.induccion_completa) {
            return res.status(400).json({
                success: false,
                mensaje: 'Primero debes escanear el código QR dinámico para registrar tu asistencia al curso de inducción'
            });
        }

        respuestas.porcentaje_creditos = pct;
        respuestas.fecha_envio = new Date().toISOString();

        await pool.request()
            .input('nc', sql.VarChar(20), est.numero_control)
            .input('hoy', sql.VarChar(20), hoyCuliacanIso())
            .input('respuestas', sql.VarChar(sql.MAX), JSON.stringify(respuestas))
            .input('telefono', sql.VarChar(10), respuestas.telefono)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('detalles', sql.VarChar(sql.MAX), `FORMS del curso de inducción completados por ${est.numero_control}`)
            .query(`
                set nocount on;
                set xact_abort on;

                begin tran;
                    if exists (select 1 from curso_induccion where numero_control = @nc)
                        update curso_induccion
                        set asistio_ci = 1,
                            forms_lleno = 1,
                            respuestas_forms = @respuestas,
                            fecha_asistencia_ci = isnull(fecha_asistencia_ci, @hoy),
                            activo_ci = 1
                        where numero_control = @nc;
                    else
                        insert into curso_induccion (numero_control, fecha_asistencia_ci, asistio_ci, forms_lleno, respuestas_forms, activo_ci)
                        values (@nc, @hoy, 1, 1, @respuestas, 1);

                    update estudiantes
                    set induccion_completa = 1,
                        telefono_es = case when isnull(telefono_es, '') = '' then @telefono else telefono_es end
                    where numero_control = @nc;

                    insert into bitacora_logs (id_usuario, accion, detalles)
                    values (@id_usuario, 'Induccion completada', @detalles);
                commit tran;
            `);

        res.json({
            success: true,
            induccion_completa: true,
            mensaje: 'Asistencia al curso de inducción y formularios registrados correctamente'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al guardar las respuestas de los formularios');
    }
});

module.exports = router;
