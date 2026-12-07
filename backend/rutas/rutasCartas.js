// CU08 (RF-08): Generar y expedir documentos en Word editable (.docx)
// y subir archivos (PDF o Word .docx) por parte del Jefe de Vinculacion o Jefe de Oficina de SS para un alumno.
// Usa consultas parametrizadas directas contra las tablas existentes en Azure SQL.
const express = require('express');
const multer = require('multer');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido } = require('../validaciones');
const { generarFormatoDocx, FORMATOS_OFICIALES } = require('../generadorDocx');

const router = express.Router();

const ROLES_JEFES = ['Jefe de Oficina de SS', 'Jefe de Vinculacion'];
const MAX_TAMANO = 5 * 1024 * 1024; // 5 MB
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_TAMANO } }).single('archivo');

const TIPOS_ENVIO = {
    carta_enviada_presentacion: 'Carta de Presentación',
    carta_enviada_aceptacion: 'Carta de Aceptación',
    carta_enviada_oficio: 'Oficio / Formato Oficial',
    carta_enviada_otro: 'Documento de Servicio Social'
};

function soloJefes(req, res, next) {
    if (!ROLES_JEFES.includes(req.usuario.rol)) {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo el Jefe de Oficina de SS o el Jefe de Vinculación pueden hacer esto'
        });
    }
    next();
}

function soloAlumno(req, res, next) {
    if (req.usuario.rol !== 'Alumno') {
        return res.status(403).json({ success: false, mensaje: 'Solo los alumnos pueden consultar sus cartas' });
    }
    next();
}

// Revisa que el archivo sea un PDF real (%PDF) o un Word .docx real (PKZIP).
function validarArchivoSubido(archivo) {
    if (!archivo || !archivo.buffer || archivo.buffer.length < 4) {
        return { error: 'Selecciona un archivo PDF o Word (.docx) de máximo 5 MB' };
    }
    const nombre = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
    const lower = nombre.toLowerCase();
    const firma = archivo.buffer.subarray(0, 4).toString('binary');

    if (lower.endsWith('.pdf') && firma === '%PDF') {
        return { nombre, tipoMime: 'application/pdf' };
    }
    if (lower.endsWith('.docx') && firma.startsWith('PK')) {
        return {
            nombre,
            tipoMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        };
    }
    return { error: 'Solo se permiten archivos válidos en formato PDF o Word (.docx) con un peso máximo de 5 MB' };
}

// 1. Jefes: lista alumnos con servicio social activo + archivos enviados y expediciones recientes.
router.get('/cartas/alumnos', verificarSesion, soloJefes, async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request().query(`
            select x.id_expediente,
                   e.numero_control,
                   e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
                   u.correousu as correo,
                   e.carrera,
                   e.semestre,
                   e.plan_estudios,
                   p.nombre_programa,
                   d.nombre_empresa_de as institucion,
                   pe.nombre_periodo as periodo,
                   p.horas_requeridas,
                   x.horas_acumuladas
            from expedientes x
            inner join estudiantes e on e.numero_control = x.numero_control
            inner join usuarios u on u.id_usuario = e.id_usuario
            inner join programas_ss p on p.id_programa = x.id_programa
            left join dependencias d on d.id_dependencia = p.id_dependencia
            left join periodos_escolares pe on pe.id_periodo = x.id_periodo
            where x.estatus_ex = 'activo'
            order by alumno;

            select doc.id_documento,
                   doc.id_expediente,
                   doc.numero_control,
                   doc.tipo_documento,
                   doc.nombre_archivo,
                   doc.tamano_bytes,
                   doc.observaciones_doc as descripcion,
                   doc.fecha_subida_do as fecha_envio
            from documentos doc
            where doc.estatus_validacion_do = 'expedido'
              and doc.ruta_archivo = 'jefe'
            order by doc.fecha_subida_do desc;

            select top 30 ef.id_expedicion,
                   ef.numero_control,
                   e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
                   ef.tipo_documento_ef as tipo,
                   ef.fecha_ef as fecha
            from expedicion_formatos ef
            left join estudiantes e on e.numero_control = ef.numero_control
            order by ef.fecha_ef desc, ef.id_expedicion desc;
        `);

        const archivosPorExpediente = new Map();
        for (const arch of r.recordsets[1]) {
            const lista = archivosPorExpediente.get(arch.id_expediente) || [];
            lista.push(arch);
            archivosPorExpediente.set(arch.id_expediente, lista);
        }

        const alumnos = r.recordsets[0].map(a => ({
            ...a,
            archivos: archivosPorExpediente.get(a.id_expediente) || []
        }));

        res.json({
            alumnos,
            formatos: FORMATOS_OFICIALES,
            tipos_envio: TIPOS_ENVIO,
            expediciones: r.recordsets[2]
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al cargar alumnos y cartas');
    }
});

// 2. Jefes (CU08): genera y descarga un formato oficial en Word editable (.docx) con datos precargados.
router.post('/cartas/generar', verificarSesion, soloJefes, async (req, res) => {
    const { id_expediente, tipo_formato } = req.body || {};

    if (!esIdValido(id_expediente)) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona un alumno con servicio social vigente' });
    }
    if (!FORMATOS_OFICIALES[tipo_formato]) {
        return res.status(400).json({ success: false, mensaje: 'El tipo de formato seleccionado no es válido' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_expediente', sql.Int, Number(id_expediente))
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query(`
                select x.id_expediente,
                       e.numero_control,
                       e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') as alumno,
                       e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, '') + ' ' + e.nombrees as alumno_apellidos_primero,
                       u.correousu as correo,
                       e.carrera,
                       e.semestre,
                       e.plan_estudios,
                       e.telefono_es as telefono,
                       e.domicilio_es as domicilio,
                       e.direccion_es as direccion,
                       p.nombre_programa,
                       p.tipo_pro,
                       p.plan_educativo_pro,
                       p.area_departamento,
                       p.nombre_responsable,
                       p.puesto_responsable,
                       p.actividades_realizar,
                       p.objetivo,
                       p.horario_perfil,
                       p.horas_requeridas,
                       x.horas_acumuladas,
                       x.fechainicio_ex,
                       x.fechafin_ex,
                       d.nombre_empresa_de as institucion,
                       d.origen_capital_de as origen_capital,
                       d.direccion_de as domicilio_dependencia,
                       d.nombre_titular_de as nombre_titular,
                       d.puesto_titular_de as puesto_titular,
                       pe.nombre_periodo as periodo,
                       pe.fecha_inicio_pe,
                       pe.fecha_fin_pe
                from expedientes x
                inner join estudiantes e on e.numero_control = x.numero_control
                inner join usuarios u on u.id_usuario = e.id_usuario
                inner join programas_ss p on p.id_programa = x.id_programa
                left join dependencias d on d.id_dependencia = p.id_dependencia
                left join periodos_escolares pe on pe.id_periodo = x.id_periodo
                where x.id_expediente = @id_expediente
                  and x.estatus_ex = 'activo';

                select coalesce(
                    (select nombreco + ' ' + apellido_paterno_co + isnull(' ' + apellido_materno_co, '') from coordinadores where id_usuario = @id_usuario),
                    (select nombreje + ' ' + apellido_paterno_je + isnull(' ' + apellido_materno_je, '') from jefes_vinculacion where id_usuario = @id_usuario),
                    'Oficina de Servicio Social'
                ) as emisor,
                (select top 1 id_coordinador from coordinadores where id_usuario = @id_usuario) as id_coordinador,
                (select top 1 jv.nombreje + ' ' + jv.apellido_paterno_je + isnull(' ' + jv.apellido_materno_je, '')
                 from jefes_vinculacion jv
                 inner join usuarios uj on uj.id_usuario = jv.id_usuario
                 where uj.activo_usu = 1
                 order by jv.id_jefe asc) as jefe_vinculacion,
                (select top 1 co.nombreco + ' ' + co.apellido_paterno_co + isnull(' ' + co.apellido_materno_co, '')
                 from coordinadores co
                 inner join usuarios uc on uc.id_usuario = co.id_usuario
                 where uc.activo_usu = 1
                 order by co.id_coordinador asc) as jefe_oficina;

                select cr.numero_bimestre, cr.fecha_inicio_cr, cr.fecha_limite_cr
                from expedientes x
                inner join calendario_reportes cr on cr.id_periodo = x.id_periodo
                where x.id_expediente = @id_expediente
                order by cr.numero_bimestre asc;

                select count(*) as entregados
                from documentos
                where id_expediente = @id_expediente
                  and tipo_documento in ('reporte_bimestral_1', 'reporte_bimestral_2', 'reporte_bimestral_3')
                  and estatus_validacion_do = 'aceptado';
            `);

        const datos = r.recordsets[0][0];
        if (!datos) {
            return res.status(404).json({
                success: false,
                mensaje: 'El alumno debe contar con una solicitud o servicio vigente'
            });
        }

        // Extension 6a (CU10): valida que los datos requeridos para la plantilla esten completos.
        const faltantesPlantilla = [];
        if (!String(datos.alumno || '').trim()) faltantesPlantilla.push('nombre del alumno');
        if (!String(datos.numero_control || '').trim()) faltantesPlantilla.push('número de control');
        if (!String(datos.carrera || '').trim()) faltantesPlantilla.push('carrera del alumno');
        if (!String(datos.nombre_programa || '').trim()) faltantesPlantilla.push('nombre del programa');
        if (!String(datos.institucion || '').trim()) faltantesPlantilla.push('dependencia o empresa');
        if (!String(datos.nombre_responsable || datos.nombre_titular || '').trim()) {
            faltantesPlantilla.push('responsable de la dependencia');
        }
        if (['carta_aceptacion', 'reporte_bimestral', 'carta_terminacion'].includes(tipo_formato) &&
            !String(datos.actividades_realizar || '').trim()) {
            faltantesPlantilla.push('actividades a realizar del programa');
        }

        if (faltantesPlantilla.length > 0) {
            return res.status(400).json({
                success: false,
                faltantes: faltantesPlantilla,
                mensaje: `Datos incompletos para expedir el documento. Falta completar: ${faltantesPlantilla.join(', ')}.`
            });
        }

        const emisorInfo = r.recordsets[1][0] || {};
        const calendario = r.recordsets[2] || [];
        const entregados = Number((r.recordsets[3][0] && r.recordsets[3][0].entregados) || 0);
        const bimestreSugerido = Math.min(entregados + 1, 3);
        const ventanaBimestre = calendario.find(c => Number(c.numero_bimestre) === bimestreSugerido) || calendario[0] || null;

        const datosCompletos = {
            ...datos,
            jefe_vinculacion: emisorInfo.jefe_vinculacion || 'RAUL ALFONSO AYON FELIX',
            jefe_oficina: emisorInfo.jefe_oficina || 'ISAAC SALVADOR GARCIA CASTILLO',
            numero_reporte: bimestreSugerido,
            bimestre_inicio: ventanaBimestre ? ventanaBimestre.fecha_inicio_cr : null,
            bimestre_fin: ventanaBimestre ? ventanaBimestre.fecha_limite_cr : null
        };

        const bufferDocx = generarFormatoDocx(tipo_formato, datosCompletos, emisorInfo.emisor);
        const nombreFormato = FORMATOS_OFICIALES[tipo_formato];
        const nombreArchivo = `${tipo_formato}_${datos.numero_control}.docx`;

        // Guarda el .docx expedido en documentos para que aparezca de inmediato en el panel del alumno,
        // y registra la expedicion en expedicion_formatos y bitacora_logs.
        const guardado = await pool.request()
            .input('id_expediente', sql.Int, Number(id_expediente))
            .input('numero_control', sql.VarChar(20), datos.numero_control)
            .input('id_coordinador', sql.Int, emisorInfo.id_coordinador || null)
            .input('tipo_documento', sql.VarChar(50), `formato_${tipo_formato}`.slice(0, 50))
            .input('nombre_archivo', sql.VarChar(255), nombreArchivo)
            .input('tamano', sql.Int, bufferDocx.length)
            .input('observaciones', sql.VarChar(sql.MAX), `${nombreFormato} (expedido oficialmente)`)
            .input('contenido', sql.VarBinary(sql.MAX), bufferDocx)
            .input('tipo_documento_ef', sql.VarChar(100), `${nombreFormato} (.docx)`)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('detalles', sql.VarChar(sql.MAX), `${nombreFormato} expedido y enviado a ${datos.numero_control}`)
            .query(`
                set nocount on;
                set xact_abort on;

                declare @version int = isnull((
                    select max(version_doc) from documentos
                    where id_expediente = @id_expediente and tipo_documento = @tipo_documento
                ), 0) + 1;

                begin tran;
                    insert into documentos
                        (numero_control, id_expediente, tipo_documento, version_doc, nombre_archivo,
                         ruta_archivo, tamano_bytes, observaciones_doc, estatus_validacion_do,
                         revisado_por, fecha_revision_do, fecha_subida_do, contenido_pdf)
                    values
                        (@numero_control, @id_expediente, @tipo_documento, @version, @nombre_archivo,
                         'jefe', @tamano, @observaciones, 'expedido',
                         @id_coordinador, dateadd(hour, -7, getutcdate()), dateadd(hour, -7, getutcdate()), @contenido);

                    declare @id_documento int = scope_identity();

                    insert into expedicion_formatos (numero_control, id_coordinador, tipo_documento_ef, fecha_ef)
                    values (@numero_control, @id_coordinador, @tipo_documento_ef, dateadd(hour, -7, getutcdate()));

                    insert into bitacora_logs (id_usuario, accion, detalles)
                    values (@id_usuario, 'Expedicion de formato', @detalles);
                commit tran;

                select @id_documento as id_documento;
            `);

        const idDocumento = guardado.recordset[0] ? guardado.recordset[0].id_documento : null;
        res.status(201).json({
            success: true,
            id_documento: idDocumento,
            nombre_archivo: nombreArchivo,
            mensaje: `${nombreFormato} expedido y enviado al panel del alumno ${datos.numero_control}`
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al generar el formato Word');
    }
});

// 3. Jefes: sube un archivo (PDF o .docx, max 5 MB) para un alumno con servicio activo.
router.post('/cartas/subir', verificarSesion, soloJefes, (req, res) => {
    subida(req, res, async (errSubida) => {
        if (errSubida) {
            return res.status(400).json({
                success: false,
                mensaje: 'Solo se permiten archivos PDF o Word (.docx) con un peso máximo de 5 MB'
            });
        }

        const validacion = validarArchivoSubido(req.file);
        if (validacion.error) {
            return res.status(400).json({ success: false, mensaje: validacion.error });
        }

        const { id_expediente, tipo_envio, descripcion } = req.body || {};
        if (!esIdValido(id_expediente)) {
            return res.status(400).json({ success: false, mensaje: 'Selecciona un alumno válido' });
        }

        const tipoClave = TIPOS_ENVIO[tipo_envio] ? tipo_envio : 'carta_enviada_otro';
        const descLimpia = typeof descripcion === 'string' ? descripcion.trim().slice(0, 300) : '';

        try {
            const pool = await getPool();
            const r = await pool.request()
                .input('id_expediente', sql.Int, Number(id_expediente))
                .input('tipo_documento', sql.VarChar(50), tipoClave)
                .input('nombre_archivo', sql.VarChar(255), validacion.nombre)
                .input('tamano', sql.Int, req.file.size)
                .input('observaciones', sql.VarChar(sql.MAX), descLimpia || TIPOS_ENVIO[tipoClave])
                .input('contenido', sql.VarBinary(sql.MAX), req.file.buffer)
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('etiqueta', sql.VarChar(100), `${TIPOS_ENVIO[tipoClave]} (archivo subido)`)
                .query(`
                    set nocount on;
                    set xact_abort on;

                    declare @numero_control varchar(20) = (
                        select numero_control from expedientes
                        where id_expediente = @id_expediente and estatus_ex = 'activo'
                    );
                    if @numero_control is null
                        throw 50404, N'El alumno no cuenta con un servicio social activo', 1;

                    declare @id_coordinador int = (select top 1 id_coordinador from coordinadores where id_usuario = @id_usuario);
                    declare @version int = isnull((
                        select max(version_doc) from documentos
                        where id_expediente = @id_expediente and tipo_documento = @tipo_documento
                    ), 0) + 1;

                    begin tran;
                        insert into documentos
                            (numero_control, id_expediente, tipo_documento, version_doc, nombre_archivo,
                             ruta_archivo, tamano_bytes, observaciones_doc, estatus_validacion_do,
                             revisado_por, fecha_revision_do, fecha_subida_do, contenido_pdf)
                        values
                            (@numero_control, @id_expediente, @tipo_documento, @version, @nombre_archivo,
                             'jefe', @tamano, @observaciones, 'expedido',
                             @id_coordinador, dateadd(hour, -7, getutcdate()), dateadd(hour, -7, getutcdate()), @contenido);

                        declare @id_documento int = scope_identity();

                        insert into expedicion_formatos (numero_control, id_coordinador, tipo_documento_ef, fecha_ef)
                        values (@numero_control, @id_coordinador, @etiqueta, dateadd(hour, -7, getutcdate()));

                        insert into bitacora_logs (id_usuario, accion, detalles)
                        values (@id_usuario, 'Envio de archivo a alumno',
                                concat(@nombre_archivo, ' enviado al alumno ', @numero_control));
                    commit tran;

                    select @id_documento as id_documento, @numero_control as numero_control;
                `);

            const fila = r.recordset[0];
            res.status(201).json({
                success: true,
                id_documento: fila.id_documento,
                mensaje: `Archivo "${validacion.nombre}" enviado correctamente al alumno ${fila.numero_control}`
            });
        } catch (err) {
            responderErrorSql(res, err, 'Error al subir el archivo para el alumno');
        }
    });
});

// 4. Alumno: lista los archivos y cartas que los jefes le han subido.
router.get('/alumno/cartas', verificarSesion, soloAlumno, async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query(`
                select doc.id_documento,
                       doc.tipo_documento,
                       doc.nombre_archivo,
                       doc.tamano_bytes,
                       doc.observaciones_doc as descripcion,
                       doc.fecha_subida_do as fecha_envio
                from documentos doc
                inner join estudiantes e on e.numero_control = doc.numero_control
                where e.id_usuario = @id_usuario
                  and doc.estatus_validacion_do = 'expedido'
                  and doc.ruta_archivo = 'jefe'
                order by doc.fecha_subida_do desc;
            `);
        res.json(r.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al consultar archivos enviados');
    }
});

// 5. Descarga/apertura de archivo enviado (Jefe de Oficina, Jefe de Vinculacion o el propio Alumno).
router.get('/cartas/archivo/:id', verificarSesion, async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id del archivo no es válido' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_documento', sql.Int, Number(req.params.id))
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('es_jefe', sql.Bit, ROLES_JEFES.includes(req.usuario.rol) ? 1 : 0)
            .query(`
                select doc.nombre_archivo, doc.contenido_pdf
                from documentos doc
                left join estudiantes e on e.numero_control = doc.numero_control
                where doc.id_documento = @id_documento
                  and doc.estatus_validacion_do = 'expedido'
                  and doc.ruta_archivo = 'jefe'
                  and doc.contenido_pdf is not null
                  and (@es_jefe = 1 or e.id_usuario = @id_usuario);
            `);

        const archivo = r.recordset[0];
        if (!archivo) {
            return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
        }

        const esDocx = archivo.nombre_archivo.toLowerCase().endsWith('.docx');
        res.setHeader(
            'Content-Type',
            esDocx
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : 'application/pdf'
        );
        res.setHeader(
            'Content-Disposition',
            `${esDocx ? 'attachment' : 'inline'}; filename="${archivo.nombre_archivo.replace(/"/g, '')}"`
        );
        res.send(archivo.contenido_pdf);
    } catch (err) {
        responderErrorSql(res, err, 'Error al descargar el archivo');
    }
});

// 6. Jefes: elimina un archivo enviado al alumno.
router.delete('/cartas/archivo/:id', verificarSesion, soloJefes, async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id del archivo no es válido' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_documento', sql.Int, Number(req.params.id))
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .query(`
                set nocount on;
                set xact_abort on;

                declare @nombre varchar(255), @nc varchar(20);
                select @nombre = nombre_archivo, @nc = numero_control
                from documentos
                where id_documento = @id_documento
                  and estatus_validacion_do = 'expedido'
                  and ruta_archivo = 'jefe';

                if @nombre is null
                    throw 50404, N'Archivo no encontrado', 1;

                begin tran;
                    delete from documentos where id_documento = @id_documento;

                    insert into bitacora_logs (id_usuario, accion, detalles)
                    values (@id_usuario, 'Eliminacion de archivo enviado',
                            concat(@nombre, ' del alumno ', @nc));
                commit tran;
            `);
        void r;
        res.json({ success: true, mensaje: 'Archivo eliminado correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al eliminar el archivo');
    }
});

module.exports = router;
