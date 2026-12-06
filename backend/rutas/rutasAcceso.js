// Rutas de acceso: login (con JWT, bloqueo tras 3 intentos fallidos e id de sesion), logout y alta desde Forms.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esCorreoInstitucional, esTextoValido, esEnteroEnRango } = require('../validaciones');

const router = express.Router();

const MAX_INTENTOS_FALLIDOS = 3;
const MINUTOS_BLOQUEO = 15;

// Alta de alumno desde el formulario del curso de induccion.
router.post('/webhook/forms', async (req, res) => {
    // Si hay clave secreta configurada, solo aceptamos peticiones que la traigan (las del Apps Script).
    if (process.env.CLAVE_FORMS && req.headers['x-clave-forms'] !== process.env.CLAVE_FORMS) {
        return res.status(401).json({ success: false, mensaje: 'No autorizado' });
    }

    const { nControl, nombre, apePaterno, apeMaterno, correo, carrera, semestre } = req.body;

    // Datos obligatorios
    if (!nControl || !esTextoValido(nombre, 100) || !esTextoValido(apePaterno, 100) || !esTextoValido(carrera, 100) || !correo) {
        return res.status(400).json({ success: false, mensaje: 'Faltan datos obligatorios' });
    }

    // Numero de control: 8 digitos, a veces con una letra al inicio.
    const numeroControl = String(nControl).trim().toUpperCase();
    if (!/^[A-Z]?\d{8}$/.test(numeroControl)) {
        return res.status(400).json({ success: false, mensaje: 'El número de control no es válido' });
    }

    const correoAlumno = String(correo).trim().toLowerCase();
    if (!esCorreoInstitucional(correoAlumno)) {
        return res.status(400).json({ success: false, mensaje: 'El correo debe terminar en @culiacan.tecnm.mx' });
    }

    if (!esEnteroEnRango(semestre, 1, 15)) {
        return res.status(400).json({ success: false, mensaje: 'El semestre no es válido' });
    }

    try {
        // Contrasena por defecto, cifrada antes de guardarse.
        const contrasenaCifrada = await bcrypt.hash('12345', 10);

        // Plan segun el anio del numero de control
        const anio = parseInt(numeroControl.replace(/^[A-Z]/, '').substring(0, 2));
        const planEstudios = anio >= 23 ? 'Plan Nuevo' : 'Plan Viejo';

        const pool = await getPool();
        await pool.request()
            .input('numero_control', sql.VarChar(20), numeroControl)
            .input('correo', sql.VarChar(100), correoAlumno)
            .input('password', sql.VarChar(255), contrasenaCifrada)
            .input('nombre', sql.VarChar(100), nombre.trim())
            .input('paterno', sql.VarChar(100), apePaterno.trim())
            .input('materno', sql.VarChar(100), apeMaterno ? String(apeMaterno).trim() : null)
            .input('carrera', sql.VarChar(100), carrera.trim())
            .input('semestre', sql.Int, Number(semestre))
            .input('plan_estudios', sql.VarChar(50), planEstudios)
            .execute('sp_RegistrarAlumno');

        console.log(`Alumno ${numeroControl} registrado (${planEstudios}).`);
        res.status(201).json({ success: true, mensaje: 'Registro exitoso' });
    } catch (err) {
        responderErrorSql(res, err, 'Error guardando alumno');
    }
});

// CU02: Autorregistro de Alumno mediante formulario institucional (FORMS) con acceso inmediato.
router.post('/registro-alumno', async (req, res) => {
    const {
        numero_control, nombre, apellido_paterno, apellido_materno,
        correo, carrera, semestre, telefono, domicilio, direccion
    } = req.body || {};

    if (!numero_control || !esTextoValido(nombre, 100) || !esTextoValido(apellido_paterno, 100) ||
        !esTextoValido(carrera, 100) || !correo) {
        return res.status(400).json({ success: false, mensaje: 'Completa todos los campos obligatorios' });
    }

    const nc = String(numero_control).trim().toUpperCase();
    if (!/^[A-Z]?\d{8}$/.test(nc)) {
        return res.status(400).json({ success: false, mensaje: 'El número de control debe tener 8 dígitos (opcional letra inicial)' });
    }

    const correoLimpio = String(correo).trim().toLowerCase();
    if (!esCorreoInstitucional(correoLimpio)) {
        return res.status(400).json({ success: false, mensaje: 'El correo debe pertenecer al dominio @culiacan.tecnm.mx' });
    }

    if (!esEnteroEnRango(semestre, 1, 15)) {
        return res.status(400).json({ success: false, mensaje: 'El semestre debe ser un número entre 1 y 15' });
    }

    const telLimpio = telefono ? String(telefono).trim() : '';
    if (!/^\d{10}$/.test(telLimpio)) {
        return res.status(400).json({ success: false, mensaje: 'El teléfono debe tener exactamente 10 dígitos' });
    }

    try {
        const pool = await getPool();

        // Extension 5b: verifica si el numero de control o correo ya cuenta con una cuenta activa.
        const dup = await pool.request()
            .input('nc', sql.VarChar(20), nc)
            .input('correo', sql.VarChar(100), correoLimpio)
            .query(`
                select
                    (select count(*) from estudiantes where numero_control = @nc) as dup_nc,
                    (select count(*) from usuarios where correousu = @correo) as dup_correo;
            `);
        if ((dup.recordset[0].dup_nc || 0) > 0 || (dup.recordset[0].dup_correo || 0) > 0) {
            return res.status(409).json({
                success: false,
                mensaje: 'El número de control o correo institucional ya cuenta con una cuenta registrada'
            });
        }

        // Contrasena predeterminada segura (cumple politica >=10 chars, mayuscula y numero).
        const contrasenaPredeterminada = `TecNM${nc}`;
        const contrasenaCifrada = await bcrypt.hash(contrasenaPredeterminada, 10);
        const anio = parseInt(nc.replace(/^[A-Z]/, '').substring(0, 2), 10);
        const planEstudios = anio >= 23 ? 'Plan Nuevo' : 'Plan Viejo';

        await pool.request()
            .input('numero_control', sql.VarChar(20), nc)
            .input('correo', sql.VarChar(100), correoLimpio)
            .input('password', sql.VarChar(255), contrasenaCifrada)
            .input('nombre', sql.VarChar(100), nombre.trim())
            .input('paterno', sql.VarChar(100), apellido_paterno.trim())
            .input('materno', sql.VarChar(100), apellido_materno ? String(apellido_materno).trim() : null)
            .input('carrera', sql.VarChar(100), carrera.trim())
            .input('semestre', sql.Int, Number(semestre))
            .input('plan_estudios', sql.VarChar(50), planEstudios)
            .execute('sp_RegistrarAlumno');

        // Guarda los datos de contacto iniciales capturados en el formulario.
        await pool.request()
            .input('nc', sql.VarChar(20), nc)
            .input('tel', sql.VarChar(10), telLimpio)
            .input('dom', sql.VarChar(255), domicilio ? String(domicilio).trim().slice(0, 255) : null)
            .input('dir', sql.VarChar(255), direccion ? String(direccion).trim().slice(0, 255) : null)
            .query(`
                update estudiantes
                set telefono_es = @tel,
                    domicilio_es = @dom,
                    direccion_es = @dir,
                    induccion_completa = 0
                where numero_control = @nc;
            `);

        res.status(201).json({
            success: true,
            numero_control: nc,
            correo: correoLimpio,
            plan_estudios: planEstudios,
            contrasena_predeterminada: contrasenaPredeterminada,
            mensaje: 'Usuario registrado con éxito'
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al registrar al alumno');
    }
});

// Login para todos los roles (CU02: bloqueo de 15 min tras 3 intentos fallidos y cierre por inactividad).
router.post('/login', async (req, res) => {
    const { correo_institucional, password } = req.body || {};

    if (!correo_institucional || !password) {
        return res.status(400).json({ success: false, mensaje: 'Debe capturar usuario y contraseña' });
    }

    const correoLogin = String(correo_institucional).trim().toLowerCase();
    if (!esCorreoInstitucional(correoLogin)) {
        return res.status(400).json({ success: false, mensaje: 'Usa tu correo institucional (@culiacan.tecnm.mx)' });
    }

    try {
        const pool = await getPool();
        const resultado = await pool.request()
            .input('correo', sql.VarChar(100), correoLogin)
            .execute('sp_ValidarLogin');

        // No existe el correo o el usuario esta inactivo.
        if (resultado.recordset.length === 0) {
            return res.status(401).json({ success: false, mensaje: 'Usuario o contraseña incorrectos' });
        }

        const usuario = resultado.recordset[0];

        // 1. Revisa si la cuenta se encuentra bloqueada temporalmente (Extension 5b).
        const estadoRes = await pool.request()
            .input('id_usuario', sql.Int, usuario.id_usuario)
            .query(`
                select isnull(intentos_fallidos, 0) as intentos_fallidos,
                       bloqueado_hasta,
                       case when bloqueado_hasta is not null and bloqueado_hasta > getutcdate()
                            then datediff(second, getutcdate(), bloqueado_hasta)
                            else 0 end as segundos_restantes
                from usuarios
                where id_usuario = @id_usuario;
            `);

        const estado = estadoRes.recordset[0] || { intentos_fallidos: 0, segundos_restantes: 0 };

        if (estado.segundos_restantes > 0) {
            const minutosRestantes = Math.ceil(estado.segundos_restantes / 60);
            return res.status(423).json({
                success: false,
                bloqueado: true,
                minutos_restantes: minutosRestantes,
                mensaje: `Cuenta bloqueada temporalmente por exceder el número de intentos permitidos. Intenta de nuevo en ${minutosRestantes} minuto(s)`
            });
        }

        // 2. Comparamos la contrasena escrita contra la cifrada guardada.
        const contrasenaCorrecta = await bcrypt.compare(String(password), usuario.contrausu);
        if (!contrasenaCorrecta) {
            const nuevosIntentos = estado.intentos_fallidos + 1;

            if (nuevosIntentos >= MAX_INTENTOS_FALLIDOS) {
                // Bloquea la cuenta por 15 minutos y registra en la bitacora.
                await pool.request()
                    .input('id_usuario', sql.Int, usuario.id_usuario)
                    .input('minutos', sql.Int, MINUTOS_BLOQUEO)
                    .query(`
                        update usuarios
                        set intentos_fallidos = 0,
                            bloqueado_hasta = dateadd(minute, @minutos, getutcdate())
                        where id_usuario = @id_usuario;

                        insert into bitacora_logs (id_usuario, accion, detalles)
                        values (@id_usuario, 'Cuenta bloqueada',
                                'Bloqueo temporal de 15 minutos tras 3 intentos fallidos consecutivos');
                    `);

                return res.status(423).json({
                    success: false,
                    bloqueado: true,
                    minutos_restantes: MINUTOS_BLOQUEO,
                    mensaje: 'Cuenta bloqueada temporalmente por exceder el número de intentos permitidos'
                });
            }

            // Incrementa contador de intentos fallidos y anota en bitacora.
            await pool.request()
                .input('id_usuario', sql.Int, usuario.id_usuario)
                .input('intentos', sql.Int, nuevosIntentos)
                .query(`
                    update usuarios
                    set intentos_fallidos = @intentos,
                        bloqueado_hasta = null
                    where id_usuario = @id_usuario;

                    insert into bitacora_logs (id_usuario, accion, detalles)
                    values (@id_usuario, 'Intento fallido',
                            concat('Intento fallido #', @intentos, ' de 3'));
                `);

            const restantes = MAX_INTENTOS_FALLIDOS - nuevosIntentos;
            return res.status(401).json({
                success: false,
                intentos_restantes: restantes,
                mensaje: `Usuario o contraseña incorrectos. Te quedan ${restantes} intento(s) antes del bloqueo temporal`
            });
        }

        // 3. Credenciales validas: limpia intentos fallidos y bloqueo previo.
        await pool.request()
            .input('id_usuario', sql.Int, usuario.id_usuario)
            .query(`
                update usuarios
                set intentos_fallidos = 0,
                    bloqueado_hasta = null
                where id_usuario = @id_usuario;
            `);

        // Identificador unico de sesion (RNF-02) y token JWT (expira en 8h maximo, y en 15 min de inactividad).
        const jti = crypto.randomUUID();
        verificarSesion.registrarSesion(jti);

        const token = jwt.sign(
            {
                id_usuario: usuario.id_usuario,
                rol: usuario.rol,
                numero_control: usuario.numero_control,
                jti
            },
            process.env.CLAVE_SECRETA,
            { expiresIn: '8h' }
        );

        // Registra el acceso en la bitacora (si falla, el usuario entra de todos modos).
        try {
            await pool.request()
                .input('id_usuario', sql.Int, usuario.id_usuario)
                .input('accion', sql.VarChar(255), 'Inicio de sesion')
                .input('detalles', sql.VarChar(sql.MAX), 'Ingresó como ' + usuario.rol)
                .execute('sp_RegistrarBitacora');
        } catch (errBitacora) {
            console.error('No se pudo registrar el acceso en la bitacora:', errBitacora.message);
        }

        res.json({
            success: true,
            mensaje: 'Inicio de sesión exitoso',
            token,
            nombre: usuario.nombre_completo,
            rol: usuario.rol,
            numero_control: usuario.numero_control || 'N/A',
            inactividad_minutos: verificarSesion.MINUTOS_INACTIVIDAD
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error en el login');
    }
});

// Cierre de sesion explicito o por inactividad (invalida el jti en el servidor y registra en bitacora).
router.post('/logout', verificarSesion, async (req, res) => {
    const motivo = req.body && req.body.motivo === 'inactividad'
        ? 'Cierre de sesion por inactividad'
        : 'Cierre de sesion';

    if (req.usuario && req.usuario.jti) {
        verificarSesion.cerrarSesion(req.usuario.jti);
    }

    try {
        const pool = await getPool();
        await pool.request()
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), motivo)
            .input('detalles', sql.VarChar(sql.MAX), 'Sesión cerrada (' + req.usuario.rol + ')')
            .execute('sp_RegistrarBitacora');
    } catch (err) {
        console.error('No se pudo registrar el cierre de sesion:', err.message);
    }

    res.json({ success: true, mensaje: 'Sesión cerrada correctamente' });
});

module.exports = router;
