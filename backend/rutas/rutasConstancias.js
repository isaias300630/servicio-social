// CU17: Expedir, previsualizar e imprimir la Constancia de Terminacion (Liberacion) del Servicio Social.
// Soporta tanto generacion oficial con vista previa imprimible + folio unico + estatus 'liberado',
// como carga opcional de constancia escaneada en PDF (<= 5 MB).
const express = require('express');
const multer = require('multer');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido } = require('../validaciones');

const router = express.Router();

const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('archivo');
const MENSAJE_PDF = 'Solo se permiten archivos en formato PDF con un peso máximo de 5 MB';

const REQUISITOS_CONSTANCIA = [
    { tipo: 'reporte_bimestral_1', campo: 'reporte1', nombre: 'Reporte bimestral 1' },
    { tipo: 'reporte_bimestral_2', campo: 'reporte2', nombre: 'Reporte bimestral 2' },
    { tipo: 'reporte_bimestral_3', campo: 'reporte3', nombre: 'Reporte bimestral 3' },
    { tipo: 'memoria_final', campo: 'memoria_final', nombre: 'Memoria final' },
    { tipo: 'carta_terminacion', campo: 'carta_terminacion', nombre: 'Carta de terminación' }
];

function soloVinculacion(req, res, next) {
    if (req.usuario.rol !== 'Jefe de Oficina de SS' && req.usuario.rol !== 'Jefe de Vinculacion') {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo el Jefe de Vinculación o el Jefe de Oficina de SS pueden emitir constancias'
        });
    }
    next();
}

function idCorrecto(valor) {
    return esIdValido(valor) && Number(valor) <= 2147483647;
}

// 1. Lista alumnos con servicio activo o liberado y el estatus de sus 5 requisitos de liberacion (CU17).
router.get('/constancias/alumnos', verificarSesion, soloVinculacion, async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request().query(`
            select x.id_expediente,
                   x.estatus_ex as estatus_expediente,
                   e.numero_control,
                   e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
                   e.carrera,
                   isnull(e.plan_estudios, 'Plan Nuevo') as plan_estudios,
                   p.nombre_programa as programa,
                   d.nombre_empresa_de as institucion,
                   pe.nombre_periodo as periodo,
                   p.horas_requeridas,
                   isnull(x.horas_acumuladas, 0) as horas_acumuladas,
                   r1.estatus as reporte1,
                   r2.estatus as reporte2,
                   r3.estatus as reporte3,
                   mf.estatus as memoria_final,
                   ct.estatus as carta_terminacion,
                   case when r1.estatus = 'aceptado' and r2.estatus = 'aceptado' and r3.estatus = 'aceptado'
                             and mf.estatus = 'aceptado' and ct.estatus = 'aceptado'
                        then 1 else 0 end as listo,
                   c.id_constancia,
                   c.folio_unico as folio,
                   c.fecha_emision_ct as fecha,
                   c.archivo_pdf as nombre_archivo,
                   case when c.contenido_pdf is not null then 1 else 0 end as tiene_pdf
            from expedientes x
            inner join estudiantes e on x.numero_control = e.numero_control
            inner join programas_ss p on x.id_programa = p.id_programa
            left join dependencias d on p.id_dependencia = d.id_dependencia
            left join periodos_escolares pe on x.id_periodo = pe.id_periodo
            left join constancias_terminacion c on c.id_expediente = x.id_expediente
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_1'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r1
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_2'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r2
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_3'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r3
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'memoria_final'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) mf
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'carta_terminacion'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) ct
            where x.estatus_ex in ('activo', 'liberado')
            order by case when c.id_constancia is null then 0 else 1 end, alumno;
        `);
        res.json(r.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al listar alumnos para constancia');
    }
});

// Helper interno: carga expediente, verifica requisitos y calcula los faltantes.
async function cargarDatosExpedienteConstancia(pool, idExpediente) {
    const r = await pool.request()
        .input('id_expediente', sql.Int, Number(idExpediente))
        .query(`
            select x.id_expediente,
                   x.estatus_ex,
                   x.fechainicio_ex,
                   x.fechafin_ex,
                   isnull(x.horas_acumuladas, 0) as horas_acumuladas,
                   e.numero_control,
                   e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
                   e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') + ' ' + e.nombrees as alumno_apellidos,
                   e.carrera,
                   e.semestre,
                   isnull(e.plan_estudios, 'Plan Nuevo') as plan_estudios,
                   p.nombre_programa as programa,
                   p.horas_requeridas,
                   p.area_departamento,
                   p.nombre_responsable,
                   p.puesto_responsable,
                   d.nombre_empresa_de as institucion,
                   pe.nombre_periodo as periodo,
                   pe.fecha_inicio_pe,
                   pe.fecha_fin_pe,
                   c.id_constancia,
                   c.folio_unico as folio,
                   c.fecha_emision_ct as fecha_emision,
                   r1.estatus as reporte1,
                   r2.estatus as reporte2,
                   r3.estatus as reporte3,
                   mf.estatus as memoria_final,
                   ct.estatus as carta_terminacion
            from expedientes x
            inner join estudiantes e on x.numero_control = e.numero_control
            inner join programas_ss p on x.id_programa = p.id_programa
            left join dependencias d on p.id_dependencia = d.id_dependencia
            left join periodos_escolares pe on x.id_periodo = pe.id_periodo
            left join constancias_terminacion c on c.id_expediente = x.id_expediente
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_1'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r1
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_2'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r2
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'reporte_bimestral_3'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) r3
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'memoria_final'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) mf
            outer apply (select top 1 estatus_validacion_do as estatus from documentos
                         where id_expediente = x.id_expediente and tipo_documento = 'carta_terminacion'
                           and isnull(ruta_archivo, '') <> 'jefe'
                         order by version_doc desc, id_documento desc) ct
            where x.id_expediente = @id_expediente;

            select top 1 jv.id_jefe,
                   jv.nombreje + ' ' + jv.apellido_paterno_je + isnull(' ' + jv.apellido_materno_je, '') as jefe_vinculacion
            from jefes_vinculacion jv
            inner join usuarios u on u.id_usuario = jv.id_usuario
            where u.activo_usu = 1
            order by jv.id_jefe asc;
        `);

    const exp = r.recordsets[0][0] || null;
    const jefe = r.recordsets[1][0] || { id_jefe: null, jefe_vinculacion: 'RAUL ALFONSO AYON FELIX' };
    if (!exp) return { exp: null, jefe, faltantes: [] };

    const faltantes = REQUISITOS_CONSTANCIA
        .filter(req => exp[req.campo] !== 'aceptado')
        .map(req => req.nombre);

    return { exp, jefe, faltantes };
}

// 2. CU17 (pasos 5 y 6): Vista previa de la Constancia de Terminacion antes de emitir/imprimir.
router.get('/constancias/:idExpediente/vista-previa', verificarSesion, soloVinculacion, async (req, res) => {
    if (!idCorrecto(req.params.idExpediente)) {
        return res.status(400).json({ success: false, mensaje: 'El servicio social no es válido' });
    }

    try {
        const pool = await getPool();
        const { exp, jefe, faltantes } = await cargarDatosExpedienteConstancia(pool, req.params.idExpediente);

        if (!exp || exp.estatus_ex === 'cancelado') {
            return res.status(404).json({ success: false, mensaje: 'El servicio social no existe o fue cancelado' });
        }

        // Extension 5a: Documentos incompletos o sin aceptar.
        if (faltantes.length > 0 && !exp.id_constancia) {
            return res.status(400).json({
                success: false,
                faltantes,
                mensaje: `No se puede emitir la constancia. Faltan documentos por aceptar: ${faltantes.join(', ')}`
            });
        }

        let folioSugerido = exp.folio;
        if (!folioSugerido) {
            const anio = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mazatlan' }).slice(0, 4);
            const prefijo = `ITC-SS-${anio}-`;
            const cRes = await pool.request()
                .input('prefijo', sql.VarChar(30), prefijo + '%')
                .query('select count(*) as total from constancias_terminacion where folio_unico like @prefijo');
            const siguiente = Number(cRes.recordset[0].total || 0) + 1;
            folioSugerido = prefijo + String(siguiente).padStart(4, '0');
        }

        res.json({
            success: true,
            ya_emitida: Boolean(exp.id_constancia),
            constancia: {
                id_expediente: exp.id_expediente,
                id_constancia: exp.id_constancia || null,
                folio: folioSugerido,
                fecha_emision: exp.fecha_emision || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Mazatlan' }),
                alumno: exp.alumno,
                numero_control: exp.numero_control,
                carrera: exp.carrera,
                plan_estudios: exp.plan_estudios,
                programa: exp.programa,
                institucion: exp.institucion,
                periodo: exp.periodo,
                fecha_inicio: exp.fechainicio_ex || exp.fecha_inicio_pe,
                fecha_fin: exp.fechafin_ex || exp.fecha_fin_pe,
                horas_requeridas: exp.horas_requeridas || 500,
                jefe_vinculacion: jefe.jefe_vinculacion,
                estatus_expediente: exp.estatus_ex
            }
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al generar la vista previa de la constancia');
    }
});

// 3. CU17 (pasos 6-8): Emite oficialmente la constancia con folio unico, marca el SS como 'liberado' y registra en bitacora.
router.post('/constancias/generar', verificarSesion, soloVinculacion, async (req, res) => {
    const { id_expediente } = req.body || {};
    if (!idCorrecto(id_expediente)) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona un alumno válido' });
    }

    try {
        const pool = await getPool();
        const { exp, jefe, faltantes } = await cargarDatosExpedienteConstancia(pool, id_expediente);

        if (!exp || exp.estatus_ex === 'cancelado') {
            return res.status(404).json({ success: false, mensaje: 'El servicio social no existe o fue cancelado' });
        }

        if (faltantes.length > 0 && !exp.id_constancia) {
            return res.status(400).json({
                success: false,
                faltantes,
                mensaje: `No se puede emitir la constancia. Faltan documentos por aceptar: ${faltantes.join(', ')}`
            });
        }

        // Busca id_jefe del usuario actual o del Jefe de Vinculacion activo para respetar la FK.
        const jefeRes = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query('select top 1 id_jefe from jefes_vinculacion where id_usuario = @id_usuario');
        const idJefe = (jefeRes.recordset[0] && jefeRes.recordset[0].id_jefe) || jefe.id_jefe || null;

        const r = await pool.request()
            .input('id_expediente', sql.Int, Number(id_expediente))
            .input('id_jefe', sql.Int, idJefe)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('numero_control', sql.VarChar(20), exp.numero_control)
            .query(`
                set nocount on;
                set xact_abort on;

                declare @hoy date = cast(dateadd(hour, -7, getutcdate()) as date);
                declare @id_constancia int, @folio varchar(100), @nueva bit = 0;

                begin tran;
                    select @id_constancia = id_constancia, @folio = folio_unico
                    from constancias_terminacion with (updlock, holdlock)
                    where id_expediente = @id_expediente;

                    if @id_constancia is null
                    begin
                        set @nueva = 1;
                        declare @prefijo varchar(20) = 'ITC-SS-' + cast(year(@hoy) as varchar(4)) + '-';
                        declare @siguiente int = 1 + (select count(*) from constancias_terminacion with (updlock, holdlock)
                                                      where folio_unico like @prefijo + '%');
                        set @folio = @prefijo + right('0000' + cast(@siguiente as varchar(10)), 4);

                        insert into constancias_terminacion
                            (id_expediente, id_jefe, folio_unico, fecha_emision_ct, archivo_pdf, estatus_ct)
                        values (@id_expediente, @id_jefe, @folio, @hoy, concat('constancia_', @folio, '.pdf'), 'emitida');

                        set @id_constancia = scope_identity();
                    end

                    -- Postcondicion CU17: el servicio social pasa a estatus Liberado y se completan horas.
                    update x
                    set x.estatus_ex = 'liberado',
                        x.fechafin_ex = isnull(x.fechafin_ex, @hoy),
                        x.horas_acumuladas = p.horas_requeridas
                    from expedientes x
                    inner join programas_ss p on p.id_programa = x.id_programa
                    where x.id_expediente = @id_expediente;

                    insert into bitacora_logs (id_usuario, accion, detalles)
                    values (@id_usuario, 'Constancia de terminacion generada',
                            concat(@folio, ' emitida para alumno ', @numero_control, ' (estatus Liberado)'));
                commit tran;

                select @id_constancia as id_constancia, @folio as folio, @hoy as fecha_emision, @nueva as nueva;
            `);

        const resFila = r.recordset[0];
        res.status(201).json({
            success: true,
            id_constancia: resFila.id_constancia,
            folio: resFila.folio,
            fecha_emision: resFila.fecha_emision,
            estatus_expediente: 'liberado',
            mensaje: 'Constancia de terminación generada correctamente'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al emitir la constancia de terminación');
    }
});

// 4. Opcional: subir PDF escaneado/firmado de la constancia (tambien libera el expediente si cumple requisitos).
router.post('/constancias', verificarSesion, soloVinculacion, (req, res) => {
    subida(req, res, async (errSubida) => {
        const archivo = req.file;
        if (errSubida || !archivo || !archivo.originalname.toLowerCase().endsWith('.pdf')
            || archivo.buffer.subarray(0, 4).toString() !== '%PDF') {
            return res.status(400).json({ success: false, mensaje: MENSAJE_PDF });
        }
        if (!idCorrecto(req.body.id_expediente)) {
            return res.status(400).json({ success: false, mensaje: 'El servicio social no es válido' });
        }

        try {
            const pool = await getPool();
            const { exp, jefe, faltantes } = await cargarDatosExpedienteConstancia(pool, req.body.id_expediente);

            if (!exp || exp.estatus_ex === 'cancelado') {
                return res.status(404).json({ success: false, mensaje: 'El servicio social no existe o fue cancelado' });
            }
            if (faltantes.length > 0 && !exp.id_constancia) {
                return res.status(400).json({
                    success: false,
                    faltantes,
                    mensaje: `Faltan documentos por aceptar: ${faltantes.join(', ')}`
                });
            }

            const jefeRes = await pool.request()
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .query('select top 1 id_jefe from jefes_vinculacion where id_usuario = @id_usuario');
            const idJefe = (jefeRes.recordset[0] && jefeRes.recordset[0].id_jefe) || jefe.id_jefe || null;
            const nombreArchivo = Buffer.from(archivo.originalname, 'latin1').toString('utf8');

            const r = await pool.request()
                .input('id_expediente', sql.Int, Number(req.body.id_expediente))
                .input('id_jefe', sql.Int, idJefe)
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('numero_control', sql.VarChar(20), exp.numero_control)
                .input('nombre_archivo', sql.VarChar(255), nombreArchivo)
                .input('contenido', sql.VarBinary(sql.MAX), archivo.buffer)
                .query(`
                    set nocount on;
                    set xact_abort on;

                    declare @hoy date = cast(dateadd(hour, -7, getutcdate()) as date);
                    declare @id_constancia int, @folio varchar(100), @reemplazo bit = 0;

                    begin tran;
                        select @id_constancia = id_constancia, @folio = folio_unico
                        from constancias_terminacion with (updlock, holdlock)
                        where id_expediente = @id_expediente;

                        if @id_constancia is not null
                        begin
                            set @reemplazo = 1;
                            update constancias_terminacion
                            set archivo_pdf = @nombre_archivo, contenido_pdf = @contenido,
                                fecha_emision_ct = @hoy, id_jefe = isnull(@id_jefe, id_jefe), estatus_ct = 'enviada'
                            where id_constancia = @id_constancia;

                            insert into bitacora_logs (id_usuario, accion, detalles)
                            values (@id_usuario, 'Constancia reemplazada', concat(@folio, ' alumno ', @numero_control));
                        end
                        else
                        begin
                            declare @prefijo varchar(20) = 'ITC-SS-' + cast(year(@hoy) as varchar(4)) + '-';
                            declare @siguiente int = 1 + (select count(*) from constancias_terminacion with (updlock, holdlock)
                                                          where folio_unico like @prefijo + '%');
                            set @folio = @prefijo + right('0000' + cast(@siguiente as varchar(10)), 4);

                            insert into constancias_terminacion
                                (id_expediente, id_jefe, folio_unico, fecha_emision_ct, archivo_pdf, contenido_pdf, estatus_ct)
                            values (@id_expediente, @id_jefe, @folio, @hoy, @nombre_archivo, @contenido, 'enviada');

                            set @id_constancia = scope_identity();

                            insert into bitacora_logs (id_usuario, accion, detalles)
                            values (@id_usuario, 'Constancia enviada', concat(@folio, ' alumno ', @numero_control));
                        end

                        update x
                        set x.estatus_ex = 'liberado',
                            x.fechafin_ex = isnull(x.fechafin_ex, @hoy),
                            x.horas_acumuladas = p.horas_requeridas
                        from expedientes x
                        inner join programas_ss p on p.id_programa = x.id_programa
                        where x.id_expediente = @id_expediente;
                    commit tran;

                    select @id_constancia as id_constancia, @folio as folio, @reemplazo as reemplazo;
                `);

            const { id_constancia, folio, reemplazo } = r.recordset[0];
            res.status(201).json({
                success: true,
                mensaje: reemplazo ? `Constancia ${folio} actualizada` : `Constancia de terminación generada correctamente (folio ${folio})`,
                id_constancia,
                folio
            });
        } catch (err) {
            responderErrorSql(res, err, 'Error al subir la constancia');
        }
    });
});

// 5. Descarga del PDF subido de una constancia (Jefe o Alumno dueño).
router.get('/constancias/:id/pdf', verificarSesion, async (req, res) => {
    if (!idCorrecto(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'La constancia no es válida' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('id_constancia', sql.Int, Number(req.params.id))
            .execute('sp_ObtenerArchivoConstancia');

        if (r.recordset.length === 0) {
            return res.status(404).json({ success: false, mensaje: 'Esta constancia fue emitida en versión imprimible; aún no tiene PDF escaneado adjunto' });
        }
        res.type('application/pdf').send(r.recordset[0].contenido_pdf);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener la constancia');
    }
});

// 6. Logo del ITC para la vista previa imprimible de la constancia.
router.get('/constancias/logo-itc', (req, res) => {
    const path = require('path');
    res.sendFile(path.join(__dirname, '..', 'assets', 'logo_itc.png'));
});

module.exports = router;
