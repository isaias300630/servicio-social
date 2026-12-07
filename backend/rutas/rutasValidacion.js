// Rutas para validar los documentos de los alumnos (Jefe de Oficina y Jefe de Vinculacion).
const express = require('express');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido, esEnteroEnRango } = require('../validaciones');

const router = express.Router();

// Todas las rutas 
router.use('/validacion', verificarSesion, (req, res, next) => {
    if (!['Jefe de Oficina de SS', 'Jefe de Vinculacion'].includes(req.usuario.rol)) {
        return res.status(403).json({ success: false, mensaje: 'Solo los jefes pueden validar documentos' });
    }
    next();
});

// Lista de documentos que esperan revision.
router.get('/validacion/pendientes', async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request().execute('sp_DocumentosPendientes');
        res.json(r.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al listar documentos pendientes');
    }
});

// Regresa el PDF para revisarlo.
router.get('/validacion/documentos/:id', async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id no es válido' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_documento', sql.Int, Number(req.params.id))
            .execute('sp_ObtenerArchivoDocumento');

        if (r.recordset.length === 0 || !r.recordset[0].contenido_pdf) {
            return res.status(404).json({ success: false, mensaje: 'Documento no encontrado' });
        }
        res.type('application/pdf').send(r.recordset[0].contenido_pdf);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener el archivo');
    }
});

// Acepta o rechaza un documento: { estatus, comentario, porcentaje, horas_reportadas }
router.put('/validacion/documentos/:id', async (req, res) => {
    const { estatus, comentario, porcentaje, horas_reportadas } = req.body;
    const texto = String(comentario || '').trim();

    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id no es válido' });
    }
    if (estatus !== 'aceptado' && estatus !== 'rechazado') {
        return res.status(400).json({ success: false, mensaje: 'El estatus debe ser aceptado o rechazado' });
    }
    if (estatus === 'rechazado' && (texto.length === 0 || texto.length > 500)) {
        return res.status(400).json({ success: false, mensaje: 'Escribe qué le faltó al documento (máximo 500 caracteres)' });
    }
    // El porcentaje de creditos solo aplica al kardex y es opcional.
    if (porcentaje !== undefined && porcentaje !== null && porcentaje !== '' && !esEnteroEnRango(porcentaje, 0, 100)) {
        return res.status(400).json({ success: false, mensaje: 'El porcentaje de créditos debe ser de 0 a 100' });
    }
    if (horas_reportadas !== undefined && horas_reportadas !== null && horas_reportadas !== '' && !esEnteroEnRango(horas_reportadas, 1, 500)) {
        return res.status(400).json({ success: false, mensaje: 'Las horas reportadas deben ser un entero entre 1 y 500' });
    }

    try {
        const pool = await getPool();
        await pool.request()
            .input('id_documento', sql.Int, Number(req.params.id))
            .input('estatus', sql.VarChar(20), estatus)
            .input('comentario', sql.VarChar(500), texto || null)
            .input('porcentaje', sql.Int, porcentaje === undefined || porcentaje === null || porcentaje === '' ? null : Number(porcentaje))
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_ValidarDocumento');

        // Si se acepto un reporte bimestral, guarda las horas aprobadas y recalcula horas_acumuladas del expediente.
        if (estatus === 'aceptado') {
            const docRes = await pool.request()
                .input('id_documento', sql.Int, Number(req.params.id))
                .query('select id_expediente, tipo_documento from documentos where id_documento = @id_documento');
            const doc = docRes.recordset[0];
            const mBim = doc && /^reporte_bimestral_([1-3])$/.exec(doc.tipo_documento || '');

            if (mBim) {
                const nBim = Number(mBim[1]);
                const horasDefecto = nBim === 3 ? 180 : 160;
                const horasAprobadas = (horas_reportadas !== undefined && horas_reportadas !== null && horas_reportadas !== '')
                    ? Number(horas_reportadas)
                    : horasDefecto;

                await pool.request()
                    .input('id_documento', sql.Int, Number(req.params.id))
                    .input('id_expediente', sql.Int, doc.id_expediente)
                    .input('n_bimestre', sql.Int, nBim)
                    .input('horas', sql.Int, horasAprobadas)
                    .query(`
                        if exists (select 1 from reporte_bimestral where id_documento = @id_documento)
                            update reporte_bimestral set horas_reportadas = @horas where id_documento = @id_documento;
                        else
                            insert into reporte_bimestral (id_documento, n_bimestre, horas_reportadas)
                            values (@id_documento, @n_bimestre, @horas);

                        declare @suma int = isnull((
                            select sum(isnull(rb.horas_reportadas, 0))
                            from reporte_bimestral rb
                            inner join documentos d on d.id_documento = rb.id_documento
                            where d.id_expediente = @id_expediente
                              and d.estatus_validacion_do = 'aceptado'
                        ), 0);

                        update x
                        set x.horas_acumuladas = case when @suma > isnull(p.horas_requeridas, 500)
                                                      then isnull(p.horas_requeridas, 500)
                                                      else @suma end
                        from expedientes x
                        left join programas_ss p on p.id_programa = x.id_programa
                        where x.id_expediente = @id_expediente;
                    `);
            }
        }

        res.json({ success: true, mensaje: 'Estatus del documento actualizado correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al validar documento');
    }
});

module.exports = router;