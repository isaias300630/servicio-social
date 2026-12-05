// Revisa que la peticion traiga un token valido antes de entrar a una ruta protegida,
// controla el identificador unico de sesion (jti) y cierra la sesion tras 15 min de inactividad (CU02 / RNF-02).
const jwt = require('jsonwebtoken');

const MINUTOS_INACTIVIDAD = 15;
const INACTIVIDAD_MS = MINUTOS_INACTIVIDAD * 60 * 1000;

// jti -> timestamp (ms) de la ultima actividad en el servidor.
const sesionesActivas = new Map();
// jti de sesiones cerradas manualmente o expiradas por inactividad.
const sesionesCerradas = new Set();

function registrarSesion(jti) {
    if (!jti) return;
    sesionesCerradas.delete(jti);
    sesionesActivas.set(jti, Date.now());
}

function cerrarSesion(jti) {
    if (!jti) return;
    sesionesActivas.delete(jti);
    sesionesCerradas.add(jti);
}

// Limpieza periodica de sesiones viejas en memoria (cada 10 minutos) para evitar fugas.
const limpiador = setInterval(() => {
    const ahora = Date.now();
    for (const [jti, ultima] of sesionesActivas.entries()) {
        if (ahora - ultima > INACTIVIDAD_MS) {
            sesionesActivas.delete(jti);
            sesionesCerradas.add(jti);
        }
    }
    if (sesionesCerradas.size > 5000) {
        sesionesCerradas.clear();
    }
}, 10 * 60 * 1000);
if (typeof limpiador.unref === 'function') limpiador.unref();

function verificarSesion(req, res, next) {
    // El token llega en la cabecera: Authorization: Bearer <token>
    const cabecera = req.headers['authorization'];
    const token = cabecera && cabecera.split(' ')[1];

    if (!token) {
        return res.status(401).json({ success: false, mensaje: 'No hay sesion iniciada' });
    }

    try {
        const datos = jwt.verify(token, process.env.CLAVE_SECRETA);

        if (datos.jti) {
            if (sesionesCerradas.has(datos.jti)) {
                return res.status(401).json({
                    success: false,
                    mensaje: 'Tu sesión fue cerrada o expiró por inactividad. Inicia sesión nuevamente'
                });
            }

            const ahora = Date.now();
            const ultima = sesionesActivas.get(datos.jti);
            if (ultima !== undefined && (ahora - ultima) > INACTIVIDAD_MS) {
                cerrarSesion(datos.jti);
                return res.status(401).json({
                    success: false,
                    mensaje: `Tu sesión se cerró automáticamente tras ${MINUTOS_INACTIVIDAD} minutos de inactividad`
                });
            }
            // Renueva la marca de ultima actividad.
            sesionesActivas.set(datos.jti, ahora);
        }

        req.usuario = datos; // datos del usuario disponibles en la ruta
        next();
    } catch (err) {
        return res.status(401).json({ success: false, mensaje: 'Sesion invalida o expirada' });
    }
}

verificarSesion.registrarSesion = registrarSesion;
verificarSesion.cerrarSesion = cerrarSesion;
verificarSesion.MINUTOS_INACTIVIDAD = MINUTOS_INACTIVIDAD;
verificarSesion.INACTIVIDAD_MS = INACTIVIDAD_MS;

module.exports = verificarSesion;
