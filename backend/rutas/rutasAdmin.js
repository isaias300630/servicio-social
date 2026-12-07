// Rutas del administrador: catalogo de roles, alta de personal, resumen, bitacora, periodos y CU14 (roles/cuentas/respaldos).
const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esCorreoInstitucional, cumplePolitica, MENSAJE_POLITICA, esIdValido, esTextoValido } = require('../validaciones');

const router = express.Router();

// Candado extra: deja pasar solo al Administrador.
function soloAdministrador(req, res, next) {
    if (req.usuario.rol !== 'Administrador') {
        return res.status(403).json({ success: false, mensaje: 'Solo el Administrador puede hacer esto' });
    }
    next();
}

// Roles que se pueden asignar 
router.get('/roles', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_ObtenerRoles');
        res.json(resultado.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener roles');
    }
});

// Alta de personal (Jefe de Oficina, Jefe de Vinculacion u otro Administrador) — CU01.
router.post('/crear-usuario', verificarSesion, soloAdministrador, async (req, res) => {
    const { nombre, paterno, materno, correo, password, id_rol, departamento, numero_empleado } = req.body;
    const numEmpLimpio = typeof numero_empleado === 'string' ? numero_empleado.trim().toUpperCase() : '';

    // Datos obligatorios (CU01).
    if (!esTextoValido(nombre, 100) || !esTextoValido(paterno, 100) || !correo || !password || !id_rol || !numEmpLimpio) {
        return res.status(400).json({ success: false, mensaje: 'Faltan datos obligatorios (incluyendo número de empleado)' });
    }
    if (!/^[A-Z0-9-]{3,30}$/.test(numEmpLimpio)) {
        return res.status(400).json({ success: false, mensaje: 'El número de empleado debe tener entre 3 y 30 caracteres alfanuméricos' });
    }
    if (!esCorreoInstitucional(correo)) {
        return res.status(400).json({ success: false, mensaje: 'El correo debe ser institucional (@culiacan.tecnm.mx)' });
    }
    // Politica de contrasenas (5b).
    if (!cumplePolitica(password)) {
        return res.status(400).json({ success: false, mensaje: 'La contraseña debe contener al menos 10 caracteres, una mayúscula y un número' });
    }
    if (!esIdValido(id_rol)) {
        return res.status(400).json({ success: false, mensaje: 'El rol no es válido' });
    }

    try {
        const pool = await getPool();
        const correoLimpio = correo.trim().toLowerCase();

        // Extension 5c: verifica que ni el correo ni el Numero de Empleado existan previamente.
        const dupRes = await pool.request()
            .input('correo', sql.VarChar(100), correoLimpio)
            .input('patron_emp', sql.VarChar(120), `%"numero_empleado":"${numEmpLimpio}"%`)
            .query(`
                select
                    (select count(*) from usuarios where correousu = @correo) as dup_correo,
                    (select count(*) from bitacora_logs where accion = 'REGISTRO_EMPLEADO' and detalles like @patron_emp) as dup_emp;
            `);
        const dup = dupRes.recordset[0] || { dup_correo: 0, dup_emp: 0 };
        if (dup.dup_correo > 0 || dup.dup_emp > 0) {
            return res.status(409).json({ success: false, mensaje: 'El usuario ya se encuentra registrado' });
        }

        const contrasenaCifrada = await bcrypt.hash(password, 10);

        await pool.request()
            .input('correo', sql.VarChar(100), correoLimpio)
            .input('password', sql.VarChar(255), contrasenaCifrada)
            .input('id_rol', sql.Int, Number(id_rol))
            .input('nombre', sql.VarChar(100), nombre.trim())
            .input('paterno', sql.VarChar(100), paterno.trim())
            .input('materno', sql.VarChar(100), materno ? String(materno).trim() : null)
            .input('depto', sql.VarChar(100), departamento ? String(departamento).trim() : null)
            .input('id_admin', sql.Int, req.usuario.id_usuario)
            .execute('sp_RegistrarPersonal');

        // Registra el Numero de Empleado en bitacora_logs para control de unicidad y auditoria.
        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), 'REGISTRO_EMPLEADO')
            .input('detalles', sql.VarChar(sql.MAX), JSON.stringify({
                numero_empleado: numEmpLimpio,
                correo: correoLimpio,
                nombre: `${nombre.trim()} ${paterno.trim()}${materno ? ' ' + String(materno).trim() : ''}`
            }))
            .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');

        res.status(201).json({ success: true, mensaje: 'Usuario registrado correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error creando usuario');
    }
});

// Numeros generales para el panel.
router.get('/resumen', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_ResumenAdmin');
        res.json(resultado.recordset[0]);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener el resumen');
    }
});

// Opciones de los filtros de la bitacora.
router.get('/bitacora/filtros', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_FiltrosBitacora');
        res.json({
            acciones: resultado.recordsets[0].map(fila => fila.accion),
            roles: resultado.recordsets[1]
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener los filtros');
    }
});

// Fecha en formato AAAA-MM-DD que si exista en el calendario.
function esFechaValida(texto) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;
    const fecha = new Date(texto + 'T00:00:00Z');
    return !isNaN(fecha) && fecha.toISOString().slice(0, 10) === texto;
}

// Movimientos de la bitacora con filtros y por paginas.
router.get('/bitacora', verificarSesion, soloAdministrador, async (req, res) => {
    const { desde, hasta, accion, rol, texto } = req.query;
    const pagina = req.query.pagina ? Number(req.query.pagina) : 1;
    const tamano = req.query.tamano ? Number(req.query.tamano) : 25;

    // Cada filtro debe venir una sola vez (ej. ?accion=a&accion=b no se acepta).
    if ([desde, hasta, accion, rol, texto].some(v => v !== undefined && typeof v !== 'string')) {
        return res.status(400).json({ success: false, mensaje: 'Los filtros no son válidos' });
    }
    if ((desde && !esFechaValida(desde)) || (hasta && !esFechaValida(hasta))) {
        return res.status(400).json({ success: false, mensaje: 'Las fechas deben tener el formato AAAA-MM-DD' });
    }
    if (rol && !esIdValido(rol)) {
        return res.status(400).json({ success: false, mensaje: 'El rol no es válido' });
    }
    if ((accion && String(accion).length > 255) || (texto && String(texto).length > 100)) {
        return res.status(400).json({ success: false, mensaje: 'El texto de búsqueda es demasiado largo' });
    }
    if (!Number.isInteger(pagina) || pagina < 1 || !Number.isInteger(tamano) || tamano < 1 || tamano > 1000) {
        return res.status(400).json({ success: false, mensaje: 'La página o el tamaño no son válidos' });
    }

    try {
        const pool = await getPool();
        const resultado = await pool.request()
            .input('desde', sql.Date, desde ? new Date(desde + 'T00:00:00Z') : null)
            .input('hasta', sql.Date, hasta ? new Date(hasta + 'T00:00:00Z') : null)
            .input('accion', sql.VarChar(255), accion || null)
            .input('id_rol', sql.Int, rol ? Number(rol) : null)
            .input('texto', sql.VarChar(100), texto || null)
            .input('pagina', sql.Int, pagina)
            .input('tamano', sql.Int, tamano)
            .execute('sp_ConsultarBitacora');

        const total = resultado.recordsets[0][0].total;
        res.json({
            total,
            pagina,
            paginas: Math.max(1, Math.ceil(total / tamano)),
            movimientos: resultado.recordsets[1]
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al consultar la bitácora');
    }
});

// ---------------------------------------------------------------------
// CU13 / RF-13: Administrar periodos escolares (solo Administrador)
// ---------------------------------------------------------------------

const SQL_LISTAR_PERIODOS_ADMIN = `
    select p.id_periodo,
           p.nombre_periodo,
           p.fecha_inicio_pe as fecha_inicio,
           p.fecha_fin_pe as fecha_fin,
           p.estatus_activo_pe as activo,
           (select count(*) from expedientes x where x.id_periodo = p.id_periodo) as expedientes,
           (select count(*) from programas_ss pr where pr.id_periodo = p.id_periodo) as programas,
           c1.fecha_inicio_cr as b1_inicio, c1.fecha_limite_cr as b1_limite,
           c2.fecha_inicio_cr as b2_inicio, c2.fecha_limite_cr as b2_limite,
           c3.fecha_inicio_cr as b3_inicio, c3.fecha_limite_cr as b3_limite
    from periodos_escolares p
    left join calendario_reportes c1 on c1.id_periodo = p.id_periodo and c1.numero_bimestre = 1
    left join calendario_reportes c2 on c2.id_periodo = p.id_periodo and c2.numero_bimestre = 2
    left join calendario_reportes c3 on c3.id_periodo = p.id_periodo and c3.numero_bimestre = 3
    order by p.estatus_activo_pe desc, p.fecha_inicio_pe desc, p.id_periodo desc;
`;

const SQL_GUARDAR_PERIODO = `
    set nocount on;
    set xact_abort on;

    if @id_periodo is not null and not exists (select 1 from periodos_escolares where id_periodo = @id_periodo)
        throw 50404, N'El periodo escolar no existe', 1;

    if exists (
        select 1 from periodos_escolares
        where lower(nombre_periodo) = lower(@nombre)
          and (@id_periodo is null or id_periodo <> @id_periodo)
    )
        throw 50409, N'Ya existe un periodo escolar con ese nombre', 1;

    declare @otro_activo_id int, @otro_activo_nombre varchar(50);
    select top 1 @otro_activo_id = id_periodo, @otro_activo_nombre = nombre_periodo
    from periodos_escolares
    where estatus_activo_pe = 1
      and (@id_periodo is null or id_periodo <> @id_periodo);

    if @activo = 1 and @otro_activo_id is not null and isnull(@confirmar, 0) = 0
    begin
        select 'confirmar' as estado, @otro_activo_nombre as periodo_actual;
        return;
    end

    begin try
        begin tran;

            if @activo = 1 and @otro_activo_id is not null
            begin
                update periodos_escolares
                set estatus_activo_pe = 0
                where estatus_activo_pe = 1
                  and (@id_periodo is null or id_periodo <> @id_periodo);
            end

            declare @es_nuevo bit = 0;
            if @id_periodo is null
            begin
                set @es_nuevo = 1;
                insert into periodos_escolares (nombre_periodo, fecha_inicio_pe, fecha_fin_pe, estatus_activo_pe)
                values (@nombre, @fecha_inicio, @fecha_fin, @activo);

                set @id_periodo = scope_identity();
            end
            else
            begin
                update periodos_escolares
                set nombre_periodo = @nombre,
                    fecha_inicio_pe = @fecha_inicio,
                    fecha_fin_pe = @fecha_fin,
                    estatus_activo_pe = @activo
                where id_periodo = @id_periodo;
            end

            declare @b int = 1;
            while @b <= 3
            begin
                declare @ini_b date = dateadd(month, 2 * (@b - 1), @fecha_inicio);
                declare @lim_b date = dateadd(day, 7, dateadd(month, 2 * @b, @fecha_inicio));

                if exists (select 1 from calendario_reportes where id_periodo = @id_periodo and numero_bimestre = @b)
                begin
                    update calendario_reportes
                    set fecha_inicio_cr = @ini_b,
                        fecha_limite_cr = @lim_b
                    where id_periodo = @id_periodo and numero_bimestre = @b;
                end
                else
                begin
                    insert into calendario_reportes (id_periodo, numero_bimestre, fecha_inicio_cr, fecha_limite_cr)
                    values (@id_periodo, @b, @ini_b, @lim_b);
                end

                set @b = @b + 1;
            end

            insert into bitacora_logs (id_usuario, accion, detalles)
            values (
                @id_admin,
                case when @es_nuevo = 1 then 'Alta de periodo escolar' else 'Actualizacion de periodo escolar' end,
                concat('Periodo ', @nombre, ' (', convert(varchar(10), @fecha_inicio, 23), ' a ',
                       convert(varchar(10), @fecha_fin, 23), ') - ',
                       case when @activo = 1 then 'Activo' else 'Inactivo' end)
            );

        commit tran;

        select 'ok' as estado, @id_periodo as id_periodo;
    end try
    begin catch
        if @@trancount > 0 rollback tran;
        throw;
    end catch
`;

function validarCuerpoPeriodo(cuerpo) {
    const nombre = typeof cuerpo?.nombre === 'string' ? cuerpo.nombre.trim() : '';
    const fechaInicio = typeof cuerpo?.fecha_inicio === 'string' ? cuerpo.fecha_inicio.trim() : '';
    const fechaFin = typeof cuerpo?.fecha_fin === 'string' ? cuerpo.fecha_fin.trim() : '';
    const activo = cuerpo?.activo === true || cuerpo?.activo === 1 || cuerpo?.activo === '1' || cuerpo?.activo === 'true';
    const confirmar = Boolean(cuerpo?.confirmar_cambio_activo);

    if (!esTextoValido(nombre, 50) || !fechaInicio || !fechaFin) {
        return { error: 'Todos los campos del periodo escolar son obligatorios' };
    }
    if (!esFechaValida(fechaInicio) || !esFechaValida(fechaFin)) {
        return { error: 'Las fechas de inicio y término deben tener un formato válido (AAAA-MM-DD)' };
    }
    if (fechaFin <= fechaInicio) {
        return { error: 'La fecha de término debe ser posterior a la fecha de inicio' };
    }

    return {
        datos: {
            nombre,
            fechaInicio: new Date(fechaInicio + 'T00:00:00Z'),
            fechaFin: new Date(fechaFin + 'T00:00:00Z'),
            activo: activo ? 1 : 0,
            confirmar: confirmar ? 1 : 0
        }
    };
}

// Lista todos los periodos con sus 3 bimestres calculados.
router.get('/periodos', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().query(SQL_LISTAR_PERIODOS_ADMIN);
        res.json(resultado.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener periodos escolares');
    }
});

// Registra un nuevo periodo escolar y calcula sus 3 reportes bimestrales.
router.post('/periodos', verificarSesion, soloAdministrador, async (req, res) => {
    const { error, datos } = validarCuerpoPeriodo(req.body);
    if (error) {
        return res.status(400).json({ success: false, mensaje: error });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_periodo', sql.Int, null)
            .input('nombre', sql.VarChar(50), datos.nombre)
            .input('fecha_inicio', sql.Date, datos.fechaInicio)
            .input('fecha_fin', sql.Date, datos.fechaFin)
            .input('activo', sql.Bit, datos.activo)
            .input('confirmar', sql.Bit, datos.confirmar)
            .input('id_admin', sql.Int, req.usuario.id_usuario)
            .query(SQL_GUARDAR_PERIODO);

        const fila = r.recordset[0];
        if (fila.estado === 'confirmar') {
            return res.status(409).json({
                success: false,
                requiereConfirmacion: true,
                periodoActual: fila.periodo_actual,
                mensaje: `El periodo "${fila.periodo_actual}" está actualmente como Activo. ¿Deseas cerrarlo y dejar únicamente "${datos.nombre}" como Activo?`
            });
        }

        res.status(201).json({
            success: true,
            id_periodo: fila.id_periodo,
            mensaje: 'Periodo escolar guardado y configurado correctamente'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al registrar periodo escolar');
    }
});

// Actualiza un periodo escolar existente y recalcula sus 3 reportes bimestrales.
router.put('/periodos/:id', verificarSesion, soloAdministrador, async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id del periodo no es válido' });
    }
    const { error, datos } = validarCuerpoPeriodo(req.body);
    if (error) {
        return res.status(400).json({ success: false, mensaje: error });
    }

    try {
        const pool = await getPool();
        const r = await pool.request()
            .input('id_periodo', sql.Int, Number(req.params.id))
            .input('nombre', sql.VarChar(50), datos.nombre)
            .input('fecha_inicio', sql.Date, datos.fechaInicio)
            .input('fecha_fin', sql.Date, datos.fechaFin)
            .input('activo', sql.Bit, datos.activo)
            .input('confirmar', sql.Bit, datos.confirmar)
            .input('id_admin', sql.Int, req.usuario.id_usuario)
            .query(SQL_GUARDAR_PERIODO);

        const fila = r.recordset[0];
        if (fila.estado === 'confirmar') {
            return res.status(409).json({
                success: false,
                requiereConfirmacion: true,
                periodoActual: fila.periodo_actual,
                mensaje: `El periodo "${fila.periodo_actual}" está actualmente como Activo. ¿Deseas cerrarlo y dejar únicamente "${datos.nombre}" como Activo?`
            });
        }

        res.json({
            success: true,
            id_periodo: fila.id_periodo,
            mensaje: 'Periodo escolar guardado y configurado correctamente'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al actualizar periodo escolar');
    }
});

// ---------------------------------------------------------------------
// CU14 / RF-14: Administrar roles, estado de cuentas y respaldos
// ---------------------------------------------------------------------

const CARPETA_RESPALDOS = path.join(__dirname, '..', 'respaldos');
const PATRON_RESPALDO = /^respaldo_\d{8}_\d{6}\.json\.gz$/;

// Lista todos los usuarios y el catalogo completo de roles.
router.get('/usuarios', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        const pool = await getPool();
        const r = await pool.request().query(`
            select u.id_usuario,
                   u.correousu as correo,
                   u.id_rol,
                   r.nombre_rol as rol,
                   u.activo_usu as activo,
                   u.fecha_registro_usu as fecha_registro,
                   e.numero_control,
                   coalesce(
                       e.nombrees + ' ' + e.apellido_paterno_es + isnull(' ' + e.apellido_materno_es, ''),
                       c.nombreco + ' ' + c.apellido_paterno_co + isnull(' ' + c.apellido_materno_co, ''),
                       j.nombreje + ' ' + j.apellido_paterno_je + isnull(' ' + j.apellido_materno_je, ''),
                       ad.nombre_ad + isnull(' ' + ad.apellido_paterno_ad, ''),
                       u.correousu
                   ) as nombre_completo
            from usuarios u
            inner join catalogo_roles r on r.id_rol = u.id_rol
            left join estudiantes e on e.id_usuario = u.id_usuario
            left join coordinadores c on c.id_usuario = u.id_usuario
            left join jefes_vinculacion j on j.id_usuario = u.id_usuario
            left join administradores ad on ad.id_usuario = u.id_usuario
            order by u.activo_usu desc, r.id_rol, nombre_completo;

            select id_rol, nombre_rol, descripcion
            from catalogo_roles
            order by id_rol;
        `);

        res.json({
            usuarios: r.recordsets[0],
            roles: r.recordsets[1],
            mi_id: req.usuario.id_usuario
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al listar usuarios');
    }
});

// Actualiza rol y/o estado (Activo/Inactivo) de un usuario previa confirmacion explicita.
router.put('/usuarios/:id', verificarSesion, soloAdministrador, async (req, res) => {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id del usuario no es válido' });
    }
    const { id_rol, activo, confirmado } = req.body || {};

    if (!confirmado) {
        return res.status(400).json({
            success: false,
            mensaje: 'El cambio de rol o estado de cuenta requiere confirmación explícita del Administrador'
        });
    }
    if (!esIdValido(id_rol)) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona un rol válido' });
    }
    if (typeof activo !== 'boolean' && activo !== 0 && activo !== 1) {
        return res.status(400).json({ success: false, mensaje: 'Indica un estado de cuenta válido (Activo o Inactivo)' });
    }

    const idUsuario = Number(req.params.id);
    const idRol = Number(id_rol);
    const estadoBit = activo ? 1 : 0;

    try {
        const pool = await getPool();
        await pool.request()
            .input('id_usuario', sql.Int, idUsuario)
            .input('id_rol', sql.Int, idRol)
            .input('activo', sql.Bit, estadoBit)
            .input('id_admin', sql.Int, req.usuario.id_usuario)
            .query(`
                set nocount on;
                set xact_abort on;

                if @id_usuario = @id_admin and @activo = 0
                    throw 50400, N'No puedes desactivar tu propia cuenta de Administrador', 1;

                declare @correo varchar(100), @rol_anterior varchar(50), @activo_anterior bit;
                select @correo = u.correousu, @rol_anterior = r.nombre_rol, @activo_anterior = u.activo_usu
                from usuarios u
                inner join catalogo_roles r on r.id_rol = u.id_rol
                where u.id_usuario = @id_usuario;

                if @correo is null
                    throw 50404, N'Usuario no encontrado', 1;

                declare @rol_nuevo varchar(50) = (select nombre_rol from catalogo_roles where id_rol = @id_rol);
                if @rol_nuevo is null
                    throw 50400, N'El rol seleccionado no es válido', 1;

                if @id_usuario = @id_admin and @rol_nuevo <> 'Administrador'
                    throw 50400, N'No puedes quitarte el rol de Administrador a tu propia cuenta', 1;

                if @rol_nuevo = 'Alumno' and not exists (select 1 from estudiantes where id_usuario = @id_usuario)
                    throw 50400, N'No se puede asignar el rol Alumno a una cuenta sin número de control registrado', 1;

                begin try
                    begin tran;

                        update usuarios
                        set id_rol = @id_rol,
                            activo_usu = @activo
                        where id_usuario = @id_usuario;

                        declare @nom varchar(100) = coalesce(
                            (select top 1 nombrees from estudiantes where id_usuario = @id_usuario),
                            (select top 1 nombreco from coordinadores where id_usuario = @id_usuario),
                            (select top 1 nombreje from jefes_vinculacion where id_usuario = @id_usuario),
                            (select top 1 nombre_ad from administradores where id_usuario = @id_usuario),
                            'Usuario'
                        );
                        declare @pat varchar(100) = coalesce(
                            (select top 1 apellido_paterno_es from estudiantes where id_usuario = @id_usuario),
                            (select top 1 apellido_paterno_co from coordinadores where id_usuario = @id_usuario),
                            (select top 1 apellido_paterno_je from jefes_vinculacion where id_usuario = @id_usuario),
                            (select top 1 apellido_paterno_ad from administradores where id_usuario = @id_usuario),
                            ''
                        );

                        if @rol_nuevo = 'Jefe de Oficina de SS' and not exists (select 1 from coordinadores where id_usuario = @id_usuario)
                            insert into coordinadores (id_usuario, nombreco, apellido_paterno_co, departamento_co)
                            values (@id_usuario, @nom, @pat, 'Oficina de Servicio Social');

                        if @rol_nuevo = 'Jefe de Vinculacion' and not exists (select 1 from jefes_vinculacion where id_usuario = @id_usuario)
                            insert into jefes_vinculacion (id_usuario, nombreje, apellido_paterno_je, departamento_je)
                            values (@id_usuario, @nom, @pat, 'Gestión Tecnológica y Vinculación');

                        if @rol_nuevo = 'Administrador' and not exists (select 1 from administradores where id_usuario = @id_usuario)
                            insert into administradores (id_usuario, nombre_ad, apellido_paterno_ad, nivel_acceso_ad)
                            values (@id_usuario, @nom, @pat, 'Total');

                        insert into bitacora_logs (id_usuario, accion, detalles)
                        values (
                            @id_admin,
                            'Cambio de rol o estado de cuenta',
                            concat(@correo, ': rol ', @rol_anterior, ' -> ', @rol_nuevo,
                                   ', estado ', case when @activo_anterior = 1 then 'Activo' else 'Inactivo' end,
                                   ' -> ', case when @activo = 1 then 'Activo' else 'Inactivo' end)
                        );

                    commit tran;
                end try
                begin catch
                    if @@trancount > 0 rollback tran;
                    throw;
                end catch
            `);

        res.json({ success: true, mensaje: 'Operación administrativa realizada correctamente' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al actualizar el rol o estado de cuenta');
    }
});

function marcaTiempoArchivo() {
    const ahora = new Date(Date.now() - 7 * 3600 * 1000); // UTC-7 Culiacan
    const pad = (n) => String(n).padStart(2, '0');
    return `${ahora.getUTCFullYear()}${pad(ahora.getUTCMonth() + 1)}${pad(ahora.getUTCDate())}_` +
           `${pad(ahora.getUTCHours())}${pad(ahora.getUTCMinutes())}${pad(ahora.getUTCSeconds())}`;
}

// Lista los respaldos guardados en almacenamiento seguro y el historial en bitacora.
router.get('/respaldos', verificarSesion, soloAdministrador, async (req, res) => {
    try {
        let archivos = [];
        if (fs.existsSync(CARPETA_RESPALDOS)) {
            archivos = fs.readdirSync(CARPETA_RESPALDOS)
                .filter(nombre => PATRON_RESPALDO.test(nombre))
                .map(nombre => {
                    const stats = fs.statSync(path.join(CARPETA_RESPALDOS, nombre));
                    return {
                        archivo: nombre,
                        tamano_bytes: stats.size,
                        fecha: stats.mtime.toISOString()
                    };
                })
                .sort((a, b) => b.archivo.localeCompare(a.archivo));
        }

        const pool = await getPool();
        const r = await pool.request().query(`
            select top 30 b.id_log,
                   dateadd(hour, -7, b.fecha_hora_bl) as fecha_local,
                   b.accion,
                   b.detalles,
                   u.correousu as correo
            from bitacora_logs b
            left join usuarios u on u.id_usuario = b.id_usuario
            where b.accion like '%Respaldo%' or b.accion like '%Restauracion%'
            order by b.id_log desc;
        `);

        res.json({
            archivos,
            historial: r.recordset
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al consultar respaldos');
    }
});

// Genera un respaldo logico completo en JSON comprimido (.json.gz) con marca de tiempo.
router.post('/respaldos/generar', verificarSesion, soloAdministrador, async (req, res) => {
    const pool = await getPool();
    const nombreArchivo = `respaldo_${marcaTiempoArchivo()}.json.gz`;

    try {
        const tablas = [
            ['catalogo_roles', 'select * from catalogo_roles'],
            ['usuarios', 'select id_usuario, correousu, id_rol, activo_usu, intentos_fallidos, bloqueado_hasta, fecha_registro_usu from usuarios'],
            ['estudiantes', 'select * from estudiantes'],
            ['coordinadores', 'select * from coordinadores'],
            ['jefes_vinculacion', 'select * from jefes_vinculacion'],
            ['administradores', 'select * from administradores'],
            ['periodos_escolares', 'select * from periodos_escolares'],
            ['calendario_reportes', 'select * from calendario_reportes'],
            ['dependencias', 'select * from dependencias'],
            ['programas_ss', 'select * from programas_ss'],
            ['curso_induccion', 'select * from curso_induccion'],
            ['expedientes', 'select * from expedientes'],
            ['documentos', 'select id_documento, numero_control, id_expediente, tipo_documento, version_doc, nombre_archivo, ruta_archivo, tamano_bytes, observaciones_doc, estatus_validacion_do, revisado_por, fecha_revision_do, fecha_subida_do from documentos'],
            ['reporte_bimestral', 'select * from reporte_bimestral'],
            ['carta_aceptacion', 'select * from carta_aceptacion'],
            ['memoria_final', 'select * from memoria_final'],
            ['solicitud_ss', 'select * from solicitud_ss'],
            ['kardex', 'select * from kardex'],
            ['constancias_terminacion', 'select id_constancia, id_expediente, id_jefe, folio_unico, fecha_emision_ct, archivo_pdf, estatus_ct from constancias_terminacion'],
            ['expedicion_formatos', 'select * from expedicion_formatos'],
            ['bitacora_logs', 'select top 5000 * from bitacora_logs order by id_log desc']
        ];

        const datos = {};
        let totalRegistros = 0;

        for (const [nombreTabla, consulta] of tablas) {
            const r = await pool.request().query(consulta);
            datos[nombreTabla] = r.recordset;
            totalRegistros += r.recordset.length;
        }

        const paquete = {
            sistema: 'Sistema de Gestión del Servicio Social - TecNM Campus Culiacán',
            version: 1,
            fecha_utc: new Date().toISOString(),
            generado_por_id: req.usuario.id_usuario,
            total_tablas: tablas.length,
            total_registros: totalRegistros,
            tablas: datos
        };

        const comprimido = zlib.gzipSync(Buffer.from(JSON.stringify(paquete), 'utf8'));
        fs.mkdirSync(CARPETA_RESPALDOS, { recursive: true });
        fs.writeFileSync(path.join(CARPETA_RESPALDOS, nombreArchivo), comprimido);

        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), 'Respaldo de base de datos')
            .input('detalles', sql.VarChar(sql.MAX),
                `${nombreArchivo} (${totalRegistros} registros en ${tablas.length} tablas, ${comprimido.length} bytes)`)
            .execute('sp_RegistrarBitacora');

        res.status(201).json({
            success: true,
            archivo: nombreArchivo,
            total_tablas: tablas.length,
            total_registros: totalRegistros,
            tamano_bytes: comprimido.length,
            mensaje: `Operación administrativa realizada correctamente. Respaldo ${nombreArchivo} generado`
        });
    } catch (err) {
        // Extension 7a: Error de escritura al generar el respaldo -> registra incidencia en bitacora.
        try {
            await pool.request()
                .input('id_usuario', sql.Int, req.usuario.id_usuario)
                .input('accion', sql.VarChar(255), 'Error en respaldo de base de datos')
                .input('detalles', sql.VarChar(sql.MAX), String(err.message || 'Error desconocido'))
                .execute('sp_RegistrarBitacora');
        } catch (errBit) {
            console.error('No se pudo registrar incidencia de respaldo:', errBit.message);
        }
        responderErrorSql(res, err, 'Error al generar el respaldo');
    }
});

// Descarga un archivo de respaldo guardado.
router.get('/respaldos/:archivo/descargar', verificarSesion, soloAdministrador, (req, res) => {
    const nombre = req.params.archivo;
    if (!PATRON_RESPALDO.test(nombre)) {
        return res.status(400).json({ success: false, mensaje: 'Nombre de respaldo no válido' });
    }
    const ruta = path.join(CARPETA_RESPALDOS, nombre);
    if (!fs.existsSync(ruta)) {
        return res.status(404).json({ success: false, mensaje: 'Respaldo no encontrado' });
    }
    res.download(ruta, nombre);
});

// Verifica la integridad de un respaldo y registra la prueba/restauracion en la bitacora.
router.post('/respaldos/restaurar', verificarSesion, soloAdministrador, async (req, res) => {
    const { archivo, confirmado } = req.body || {};

    if (!confirmado) {
        return res.status(400).json({
            success: false,
            mensaje: 'La verificación/restauración de un respaldo requiere confirmación explícita del Administrador'
        });
    }
    if (!PATRON_RESPALDO.test(String(archivo || ''))) {
        return res.status(400).json({ success: false, mensaje: 'Selecciona un archivo de respaldo válido' });
    }

    const ruta = path.join(CARPETA_RESPALDOS, archivo);
    if (!fs.existsSync(ruta)) {
        return res.status(404).json({ success: false, mensaje: 'El archivo de respaldo no existe en el servidor' });
    }

    try {
        const comprimido = fs.readFileSync(ruta);
        const contenido = JSON.parse(zlib.gunzipSync(comprimido).toString('utf8'));

        if (!contenido || !contenido.tablas || typeof contenido.tablas !== 'object') {
            return res.status(400).json({ success: false, mensaje: 'El archivo de respaldo está dañado o no es válido' });
        }

        const resumenTablas = Object.keys(contenido.tablas).map(t => ({
            tabla: t,
            registros: Array.isArray(contenido.tablas[t]) ? contenido.tablas[t].length : 0
        }));

        const pool = await getPool();
        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), 'Restauracion / verificacion de respaldo')
            .input('detalles', sql.VarChar(sql.MAX),
                `${archivo} verificado íntegramente (${contenido.total_registros || 0} registros en ${resumenTablas.length} tablas)`)
            .execute('sp_RegistrarBitacora');

        res.json({
            success: true,
            fecha_respaldo: contenido.fecha_utc,
            total_registros: contenido.total_registros,
            resumen: resumenTablas,
            mensaje: `Respaldo ${archivo} verificado y listo (${contenido.total_registros || 0} registros íntegros). Operación registrada en bitácora`
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al verificar/restaurar el respaldo');
    }
});

module.exports = router