// Reporte de alumnos activos que no han entregado su reporte bimestral (CU12).
// Disponible para el Jefe de Oficina de SS y el Jefe de Vinculacion.
// Usa consultas parametrizadas directas y sp_RegistrarBitacora para funcionar
// sin depender de que se haya ejecutado CREATE PROCEDURE en Azure SQL.
const express = require('express');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido, esEnteroEnRango } = require('../validaciones');

const router = express.Router();

const ROLES_JEFES = ['Jefe de Oficina de SS', 'Jefe de Vinculacion'];

const DOCUMENTOS_OBLIGATORIOS = [
    { tipo: 'solicitud', nombre: 'Solicitud de Servicio Social' },
    { tipo: 'carta_aceptacion', nombre: 'Carta de Aceptación' },
    { tipo: 'kardex', nombre: 'Kárdex (Plan Anterior)', soloPlanViejo: true },
    { tipo: 'reporte_bimestral_1', nombre: 'Reporte Bimestral 1' },
    { tipo: 'reporte_bimestral_2', nombre: 'Reporte Bimestral 2' },
    { tipo: 'reporte_bimestral_3', nombre: 'Reporte Bimestral 3' },
    { tipo: 'memoria_final', nombre: 'Memoria Final' },
    { tipo: 'carta_terminacion', nombre: 'Carta de Terminación' }
];
const TIPOS_VALIDOS = new Set(DOCUMENTOS_OBLIGATORIOS.map(d => d.tipo));

router.use('/reportes', verificarSesion, (req, res, next) => {
    if (!ROLES_JEFES.includes(req.usuario.rol)) {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo el Jefe de Oficina de SS o el Jefe de Vinculación pueden ver este reporte'
        });
    }
    next();
});

const SQL_REPORTE = `
    if @id_periodo is null
        select @id_periodo = id_periodo from periodos_escolares where estatus_activo_pe = 1;

    if @id_periodo is null
        throw 50404, N'No hay un periodo escolar activo', 1;

    declare @nombre_periodo varchar(50) = (select nombre_periodo from periodos_escolares where id_periodo = @id_periodo);
    if @nombre_periodo is null
        throw 50404, N'El periodo seleccionado no existe', 1;

    declare @inicio date, @limite date;
    select @inicio = fecha_inicio_cr, @limite = fecha_limite_cr
    from calendario_reportes
    where id_periodo = @id_periodo and numero_bimestre = @bimestre;

    declare @tipo varchar(50) = 'reporte_bimestral_' + cast(@bimestre as varchar(1));

    declare @alumnos table (
        numero_control varchar(20),
        nombre_completo varchar(320),
        correo varchar(100),
        carrera varchar(100),
        semestre int,
        programa varchar(150),
        institucion varchar(150),
        estatus_reporte varchar(50),
        comentario varchar(max)
    );

    insert into @alumnos
    select e.numero_control,
           ltrim(rtrim(e.nombrees + ' ' + e.apellido_paterno_es + ' ' + isnull(e.apellido_materno_es, ''))),
           u.correousu,
           e.carrera,
           e.semestre,
           p.nombre_programa,
           d.nombre_empresa_de,
           isnull(ult.estatus, 'sin entrega'),
           ult.comentario
    from expedientes x
    inner join estudiantes e on e.numero_control = x.numero_control
    inner join usuarios u on u.id_usuario = e.id_usuario
    left join programas_ss p on p.id_programa = x.id_programa
    left join dependencias d on d.id_dependencia = p.id_dependencia
    outer apply (
        select top 1 doc.estatus_validacion_do as estatus, doc.observaciones_doc as comentario
        from documentos doc
        where doc.id_expediente = x.id_expediente
          and doc.tipo_documento = @tipo
        order by doc.version_doc desc, doc.id_documento desc
    ) ult
    where x.estatus_ex = 'activo'
      and x.id_periodo = @id_periodo
      and (@carrera is null or e.carrera = @carrera);

    select @nombre_periodo as periodo,
           @bimestre as bimestre,
           @inicio as fecha_inicio,
           @limite as fecha_limite,
           @carrera as carrera,
           count(*) as total_activos,
           isnull(sum(case when estatus_reporte in ('pendiente', 'aceptado') then 1 else 0 end), 0) as entregados,
           isnull(sum(case when estatus_reporte in ('pendiente', 'aceptado') then 0 else 1 end), 0) as sin_entregar
    from @alumnos;

    select numero_control, nombre_completo, correo, carrera, semestre, programa, institucion,
           estatus_reporte, comentario
    from @alumnos
    where estatus_reporte not in ('pendiente', 'aceptado')
    order by carrera, nombre_completo;
`;

// Carreras para el filtro de la pantalla.
router.get('/reportes/carreras', async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request().query(`
            select distinct carrera
            from estudiantes
            where carrera is not null
            order by carrera
        `);
        res.json(r.recordset.map(fila => fila.carrera));
    } catch (err) {
        responderErrorSql(res, err, 'Error al listar carreras');
    }
});

// CU14: Reporte de alumnos activos con documentos pendientes o incompletos en su expediente.
router.get('/reportes/documentos-incompletos', async (req, res) => {
    const { periodo, carrera, tipo } = req.query;

    if (periodo !== undefined && periodo !== '' && !esIdValido(periodo)) {
        return res.status(400).json({ success: false, mensaje: 'El periodo no es válido' });
    }
    const carreraLimpia = typeof carrera === 'string' ? carrera.trim() : '';
    if (carreraLimpia.length > 100) {
        return res.status(400).json({ success: false, mensaje: 'La carrera no es válida' });
    }
    const tipoLimpio = typeof tipo === 'string' && tipo.trim() ? tipo.trim() : 'todos';
    if (tipoLimpio !== 'todos' && !TIPOS_VALIDOS.has(tipoLimpio)) {
        return res.status(400).json({ success: false, mensaje: 'El tipo de documento seleccionado no es válido' });
    }

    try {
        const pool = await getPool();

        // 1. Determina el periodo escolar (seleccionado o activo).
        const perRes = await pool.request()
            .input('id_periodo', sql.Int, periodo ? Number(periodo) : null)
            .query(`
                if @id_periodo is null
                    select top 1 id_periodo, nombre_periodo, fecha_inicio_pe, fecha_fin_pe
                    from periodos_escolares
                    where estatus_activo_pe = 1;
                else
                    select id_periodo, nombre_periodo, fecha_inicio_pe, fecha_fin_pe
                    from periodos_escolares
                    where id_periodo = @id_periodo;
            `);

        const infoPeriodo = perRes.recordset[0];
        if (!infoPeriodo) {
            return res.status(404).json({
                success: false,
                mensaje: periodo ? 'El periodo seleccionado no existe' : 'No hay un periodo escolar activo'
            });
        }

        // 2. Obtiene alumnos con servicio social activo en el periodo y ultima version de cada documento entregado.
        const datosRes = await pool.request()
            .input('id_periodo', sql.Int, infoPeriodo.id_periodo)
            .input('carrera', sql.VarChar(100), carreraLimpia || null)
            .query(`
                select x.id_expediente,
                       e.numero_control,
                       ltrim(rtrim(e.nombrees + ' ' + e.apellido_paterno_es + ' ' + isnull(e.apellido_materno_es, ''))) as nombre_completo,
                       u.correousu as correo,
                       e.carrera,
                       e.semestre,
                       isnull(e.plan_estudios, 'Plan Nuevo') as plan_estudios,
                       p.nombre_programa as programa,
                       d.nombre_empresa_de as institucion
                from expedientes x
                inner join estudiantes e on e.numero_control = x.numero_control
                inner join usuarios u on u.id_usuario = e.id_usuario
                left join programas_ss p on p.id_programa = x.id_programa
                left join dependencias d on d.id_dependencia = p.id_dependencia
                where x.estatus_ex = 'activo'
                  and x.id_periodo = @id_periodo
                  and (@carrera is null or e.carrera = @carrera)
                order by e.carrera, nombre_completo;

                with ultimos as (
                    select doc.id_expediente,
                           doc.tipo_documento,
                           doc.estatus_validacion_do as estatus,
                           doc.observaciones_doc as comentario,
                           row_number() over (
                               partition by doc.id_expediente, doc.tipo_documento
                               order by doc.version_doc desc, doc.id_documento desc
                           ) as rn
                    from documentos doc
                    inner join expedientes x on x.id_expediente = doc.id_expediente
                    where x.estatus_ex = 'activo'
                      and x.id_periodo = @id_periodo
                      and isnull(doc.ruta_archivo, '') <> 'jefe'
                )
                select id_expediente, tipo_documento, estatus, comentario
                from ultimos
                where rn = 1;
            `);

        const expedientes = datosRes.recordsets[0] || [];
        const docsPorExp = new Map();
        for (const doc of (datosRes.recordsets[1] || [])) {
            let mapa = docsPorExp.get(doc.id_expediente);
            if (!mapa) {
                mapa = new Map();
                docsPorExp.set(doc.id_expediente, mapa);
            }
            mapa.set(doc.tipo_documento, doc);
        }

        let totalEvaluados = 0;
        let completos = 0;
        const alumnosIncompletos = [];

        for (const al of expedientes) {
            const esPlanViejo = String(al.plan_estudios || '').toLowerCase().includes('viejo');
            const requeridos = DOCUMENTOS_OBLIGATORIOS.filter(doc => !doc.soloPlanViejo || esPlanViejo);
            const docsAFiltrar = tipoLimpio === 'todos'
                ? requeridos
                : requeridos.filter(doc => doc.tipo === tipoLimpio);

            // Si filtraron por kardex y el alumno es Plan Nuevo, no le aplica.
            if (docsAFiltrar.length === 0) continue;

            totalEvaluados++;
            const mapaDocs = docsPorExp.get(al.id_expediente) || new Map();

            let aceptadosTotales = 0;
            for (const reqDoc of requeridos) {
                const sub = mapaDocs.get(reqDoc.tipo);
                if (sub && sub.estatus === 'aceptado') aceptadosTotales++;
            }

            const faltantes = [];
            for (const docEval of docsAFiltrar) {
                const sub = mapaDocs.get(docEval.tipo);
                if (!sub || sub.estatus !== 'aceptado') {
                    faltantes.push({
                        tipo: docEval.tipo,
                        nombre: docEval.nombre,
                        estatus: sub ? sub.estatus : 'sin entrega',
                        comentario: sub && sub.comentario ? sub.comentario : ''
                    });
                }
            }

            if (faltantes.length === 0) {
                completos++;
            } else {
                alumnosIncompletos.push({
                    numero_control: al.numero_control,
                    nombre_completo: al.nombre_completo,
                    correo: al.correo,
                    carrera: al.carrera,
                    semestre: al.semestre,
                    plan_estudios: al.plan_estudios,
                    programa: al.programa,
                    institucion: al.institucion,
                    aceptados: aceptadosTotales,
                    requeridos: requeridos.length,
                    faltantes
                });
            }
        }

        const etiquetaTipo = tipoLimpio === 'todos'
            ? 'Todos los documentos obligatorios'
            : (DOCUMENTOS_OBLIGATORIOS.find(d => d.tipo === tipoLimpio) || {}).nombre;

        try {
            await pool.request()
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('accion', sql.VarChar(255), 'Reporte de alumnos con documentos incompletos')
                .input('detalles', sql.VarChar(sql.MAX),
                    `Periodo: ${infoPeriodo.nombre_periodo}, documento: ${etiquetaTipo}, carrera: ${carreraLimpia || 'todas'} (${alumnosIncompletos.length} con faltantes)`)
                .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');
        } catch (errBit) {
            console.error('No se pudo registrar en la bitacora:', errBit.message);
        }

        res.json({
            success: true,
            resumen: {
                periodo: infoPeriodo.nombre_periodo,
                tipo: tipoLimpio,
                tipo_nombre: etiquetaTipo,
                carrera: carreraLimpia || null,
                total_activos: totalEvaluados,
                completos,
                incompletos: alumnosIncompletos.length
            },
            alumnos: alumnosIncompletos,
            mensaje: alumnosIncompletos.length === 0
                ? 'No se encontraron alumnos con documentos pendientes o incompletos para el criterio seleccionado'
                : null
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al generar el reporte de documentos incompletos');
    }
});

// Alumnos sin reporte bimestral (retrocompatibilidad).
router.get('/reportes/sin-reporte-bimestral', async (req, res) => {
    const { bimestre, periodo, carrera } = req.query;

    if (!esEnteroEnRango(bimestre, 1, 3)) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona el bimestre (1, 2 o 3)' });
    }
    if (periodo !== undefined && periodo !== '' && !esIdValido(periodo)) {
        return res.status(400).json({ success: false, mensaje: 'El periodo no es válido' });
    }
    const carreraLimpia = typeof carrera === 'string' ? carrera.trim() : '';
    if (carreraLimpia.length > 100) {
        return res.status(400).json({ success: false, mensaje: 'La carrera no es válida' });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_periodo', sql.Int, periodo ? Number(periodo) : null)
            .input('bimestre', sql.Int, Number(bimestre))
            .input('carrera', sql.VarChar(100), carreraLimpia || null)
            .query(SQL_REPORTE);

        const resumen = r.recordsets[0][0];
        const alumnos = r.recordsets[1];

        try {
            await pool.request()
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('accion', sql.VarChar(255), 'Reporte de alumnos sin reporte bimestral')
                .input('detalles', sql.VarChar(sql.MAX),
                    `${resumen.periodo}, bimestre ${resumen.bimestre}, carrera: ${resumen.carrera || 'todas'}`)
                .execute('sp_RegistrarBitacora');
        } catch (errBit) {
            console.error('No se pudo registrar en la bitacora:', errBit.message);
        }

        res.json({
            success: true,
            resumen,
            alumnos,
            mensaje: alumnos.length === 0
                ? 'No se encontraron alumnos pendientes de entrega de reporte bimestral para el criterio seleccionado'
                : null
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al generar el reporte');
    }
});

module.exports = router;
