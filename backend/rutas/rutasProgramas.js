// Rutas de programas de servicio social: catalogos, CRUD manual y carga masiva de Banco de Propuestas (CU05).
const express = require('express');
const multer = require('multer');
const { sql, getPool } = require('../db');
const verificarSesion = require('./verificarSesion');
const { responderErrorSql } = require('../errores');
const { esIdValido, esEnteroEnRango } = require('../validaciones');

const router = express.Router();

const subidaCsv = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
}).single('archivo');

// Candado extra: deja pasar si el usuario es Jefe de Oficina de SS o Jefe de Vinculacion.
function soloJefeOficina(req, res, next) {
    if (req.usuario.rol !== 'Jefe de Oficina de SS' && req.usuario.rol !== 'Jefe de Vinculacion') {
        return res.status(403).json({
            success: false,
            mensaje: 'Solo el Jefe de Oficina de SS o el Jefe de Vinculación pueden hacer esto'
        });
    }
    next();
}

// Revisa que el id de la URL sea un numero antes de ir a la base.
function revisarId(req, res, next) {
    if (!esIdValido(req.params.id)) {
        return res.status(400).json({ success: false, mensaje: 'El id del programa no es válido' });
    }
    next();
}

// Valores permitidos en las listas del formulario.
const ESTATUS = ['pendiente', 'aprobado', 'rechazado'];
const ORIGENES = ['banco', 'propuesta'];
const PLANES = ['Plan Nuevo', 'Plan Viejo'];

const LARGOS = {
    folio: 50, nombre: 150, tipo: 50, area: 100,
    responsable: 100, puesto: 100, horario: 255, motivo: 300
};

// Revisa y limpia lo que llega del formulario manual.
function validarPrograma(cuerpo) {
    const texto = (v) => (v === undefined || v === null) ? '' : String(v).trim();

    const datos = {
        folio: texto(cuerpo.folio),
        nombre: texto(cuerpo.nombre),
        tipo: texto(cuerpo.tipo),
        estatus: texto(cuerpo.estatus).toLowerCase() || 'pendiente',
        origen: texto(cuerpo.origen) || 'banco',
        plan: texto(cuerpo.plan),
        area: texto(cuerpo.area),
        responsable: texto(cuerpo.responsable),
        puesto: texto(cuerpo.puesto),
        actividades: texto(cuerpo.actividades),
        objetivo: texto(cuerpo.objetivo),
        horario: texto(cuerpo.horario),
        motivo: texto(cuerpo.motivo),
        horas: cuerpo.horas,
        cupo: cuerpo.cupo,
        idDependencia: cuerpo.idDependencia,
        idPeriodo: cuerpo.idPeriodo
    };

    if (!datos.nombre || !datos.tipo) {
        return { error: 'El nombre y el tipo del programa son obligatorios' };
    }
    for (const campo in LARGOS) {
        if (datos[campo].length > LARGOS[campo]) {
            return { error: `El campo "${campo}" no puede pasar de ${LARGOS[campo]} caracteres` };
        }
    }
    if (!esEnteroEnRango(datos.horas, 1, 1000)) {
        return { error: 'Las horas deben ser un número entero entre 1 y 1000' };
    }
    if (!esEnteroEnRango(datos.cupo, 1, 500)) {
        return { error: 'El cupo debe ser un número entero entre 1 y 500' };
    }
    if (!ESTATUS.includes(datos.estatus)) {
        return { error: 'El estatus debe ser: ' + ESTATUS.join(', ') };
    }
    if (!ORIGENES.includes(datos.origen)) {
        return { error: 'El origen no es válido' };
    }
    if (datos.plan && !PLANES.includes(datos.plan)) {
        return { error: 'El plan educativo no es válido' };
    }
    if (datos.idDependencia && !esIdValido(datos.idDependencia)) {
        return { error: 'La dependencia no es válida' };
    }
    if (datos.idPeriodo && !esIdValido(datos.idPeriodo)) {
        return { error: 'El periodo no es válido' };
    }
    if (datos.estatus === 'rechazado' && !datos.motivo) {
        return { error: 'Escribe el motivo del rechazo' };
    }

    datos.horas = Number(datos.horas);
    datos.cupo = Number(datos.cupo);
    datos.idDependencia = datos.idDependencia ? Number(datos.idDependencia) : null;
    datos.idPeriodo = datos.idPeriodo ? Number(datos.idPeriodo) : null;
    return { datos };
}

function agregarCampos(peticion, datos) {
    const nulo = (v) => (v === '' ? null : v);
    return peticion
        .input('folio', sql.VarChar(50), nulo(datos.folio))
        .input('nombre', sql.VarChar(150), datos.nombre)
        .input('tipo', sql.VarChar(50), datos.tipo)
        .input('origen', sql.VarChar(20), datos.origen)
        .input('plan', sql.VarChar(50), nulo(datos.plan))
        .input('area', sql.VarChar(100), nulo(datos.area))
        .input('responsable', sql.VarChar(100), nulo(datos.responsable))
        .input('puesto', sql.VarChar(100), nulo(datos.puesto))
        .input('actividades', sql.VarChar(sql.MAX), nulo(datos.actividades))
        .input('objetivo', sql.VarChar(sql.MAX), nulo(datos.objetivo))
        .input('horario', sql.VarChar(255), nulo(datos.horario))
        .input('horas', sql.Int, datos.horas)
        .input('cupo', sql.Int, datos.cupo)
        .input('id_dependencia', sql.Int, datos.idDependencia)
        .input('id_periodo', sql.Int, datos.idPeriodo);
}

// ---------------------------------------------------------------------
// CU05: Parser y validacion de archivo CSV para el Banco de Propuestas
// ---------------------------------------------------------------------

function normalizarClave(texto) {
    return String(texto || '')
        .replace(/^\uFEFF/, '')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
}

// Detecta automaticamente si el CSV usa coma (,) o punto y coma (;) (Excel en espanol).
function detectarDelimitador(texto) {
    const primeraLinea = texto.split(/\r?\n/)[0] || '';
    const comas = (primeraLinea.match(/,/g) || []).length;
    const puntoComas = (primeraLinea.match(/;/g) || []).length;
    return puntoComas > comas ? ';' : ',';
}

// Parsea texto CSV respetando comillas dobles, comillas escapadas ("") y saltos de linea dentro de campos.
function parsearCsv(texto) {
    const limpio = String(texto || '').replace(/^\uFEFF/, '');
    const delim = detectarDelimitador(limpio);
    const filas = [];
    let filaActual = [];
    let campo = '';
    let enComillas = false;

    for (let i = 0; i < limpio.length; i++) {
        const c = limpio[i];
        const sig = limpio[i + 1];

        if (enComillas) {
            if (c === '"' && sig === '"') {
                campo += '"';
                i++;
            } else if (c === '"') {
                enComillas = false;
            } else {
                campo += c;
            }
        } else {
            if (c === '"') {
                enComillas = true;
            } else if (c === delim) {
                filaActual.push(campo.trim());
                campo = '';
            } else if (c === '\r' && sig === '\n') {
                filaActual.push(campo.trim());
                filas.push(filaActual);
                filaActual = [];
                campo = '';
                i++;
            } else if (c === '\n' || c === '\r') {
                filaActual.push(campo.trim());
                filas.push(filaActual);
                filaActual = [];
                campo = '';
            } else {
                campo += c;
            }
        }
    }
    if (campo.length > 0 || filaActual.length > 0) {
        filaActual.push(campo.trim());
        filas.push(filaActual);
    }

    // Quita filas totalmente vacias.
    return filas.filter(f => f.some(col => col !== ''));
}

// Mapea nombres de columnas flexibles a los campos estandar de la propuesta.
const ALIAS_COLUMNAS = {
    nombre: 'nombre',
    nombre_programa: 'nombre',
    programa: 'nombre',
    proyecto: 'nombre',
    empresa: 'empresa',
    dependencia: 'empresa',
    institucion: 'empresa',
    nombre_empresa: 'empresa',
    actividades: 'actividades',
    actividades_realizar: 'actividades',
    descripcion: 'actividades',
    descripcion_actividades: 'actividades',
    horas: 'horas',
    horas_requeridas: 'horas',
    cupo: 'cupo',
    cupo_alumnos: 'cupo',
    lugares: 'cupo',
    tipo: 'tipo',
    tipo_programa: 'tipo',
    plan: 'plan',
    plan_educativo: 'plan',
    area: 'area',
    departamento: 'area',
    area_departamento: 'area',
    responsable: 'responsable',
    nombre_responsable: 'responsable',
    puesto: 'puesto',
    puesto_responsable: 'puesto',
    horario: 'horario',
    horario_perfil: 'horario',
    perfil: 'horario',
    objetivo: 'objetivo',
    folio: 'folio',
    numero_folio: 'folio'
};

function validarFilaBanco(raw) {
    const t = (v) => (v === undefined || v === null) ? '' : String(v).trim();
    const datos = {
        folio: t(raw.folio),
        nombre: t(raw.nombre),
        empresa: t(raw.empresa),
        actividades: t(raw.actividades),
        horas: raw.horas,
        cupo: raw.cupo,
        tipo: t(raw.tipo) || 'Servicio en dependencia',
        plan: t(raw.plan),
        area: t(raw.area),
        responsable: t(raw.responsable),
        puesto: t(raw.puesto),
        horario: t(raw.horario),
        objetivo: t(raw.objetivo)
    };

    const errores = [];
    if (!datos.nombre) errores.push('Falta el nombre del programa');
    else if (datos.nombre.length > 150) errores.push('El nombre supera 150 caracteres');

    if (!datos.empresa) errores.push('Falta la empresa o dependencia');
    else if (datos.empresa.length > 150) errores.push('La empresa supera 150 caracteres');

    if (!datos.actividades) errores.push('Falta la descripción de actividades');

    if (!esEnteroEnRango(datos.horas, 1, 1000)) {
        errores.push('Las horas deben ser un entero positivo (1 a 1000)');
    } else {
        datos.horas = Number(datos.horas);
    }

    if (!esEnteroEnRango(datos.cupo, 1, 500)) {
        errores.push('El cupo debe ser un entero positivo (1 a 500)');
    } else {
        datos.cupo = Number(datos.cupo);
    }

    if (datos.tipo.length > 50) errores.push('El tipo supera 50 caracteres');
    if (datos.folio.length > 50) errores.push('El folio supera 50 caracteres');
    if (datos.area.length > 100) errores.push('El área supera 100 caracteres');
    if (datos.responsable.length > 100) errores.push('El responsable supera 100 caracteres');
    if (datos.puesto.length > 100) errores.push('El puesto supera 100 caracteres');
    if (datos.horario.length > 255) errores.push('El horario/perfil supera 255 caracteres');

    if (datos.plan) {
        const planNorm = normalizarClave(datos.plan);
        if (planNorm === 'plan_nuevo' || planNorm === 'nuevo') datos.plan = 'Plan Nuevo';
        else if (planNorm === 'plan_viejo' || planNorm === 'viejo' || planNorm === 'plan_anterior') datos.plan = 'Plan Viejo';
        else errores.push('El plan debe ser "Plan Nuevo", "Plan Viejo" o dejarse vacío');
    }

    return { datos, errores };
}

function llaveDuplicado(nombre, empresa) {
    return `${String(nombre || '').trim().toLowerCase()}||${String(empresa || '').trim().toLowerCase()}`;
}

async function obtenerPeriodoParaBanco(pool, idPeriodoOpcional) {
    if (idPeriodoOpcional && esIdValido(idPeriodoOpcional)) {
        const r = await pool.request()
            .input('id', sql.Int, Number(idPeriodoOpcional))
            .query('select id_periodo, nombre_periodo, estatus_activo_pe from periodos_escolares where id_periodo = @id');
        return r.recordset[0] || null;
    }
    const r = await pool.request().query(
        'select top 1 id_periodo, nombre_periodo, estatus_activo_pe from periodos_escolares where estatus_activo_pe = 1'
    );
    return r.recordset[0] || null;
}

// ---------------------------------------------------------------------
// Catalogos
// ---------------------------------------------------------------------

router.get('/dependencias', verificarSesion, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_ListarDependencias');
        res.json(resultado.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener dependencias');
    }
});

router.get('/periodos', verificarSesion, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_ListarPeriodos');
        res.json(resultado.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener periodos');
    }
});

// ---------------------------------------------------------------------
// CU05: Plantilla CSV, vista previa y publicacion masiva del Banco
// ---------------------------------------------------------------------

router.get('/programas/banco/plantilla', verificarSesion, soloJefeOficina, (req, res) => {
    const csv = '\uFEFF' + [
        'nombre,empresa,actividades,horas,cupo,tipo,plan,area,responsable,puesto,horario,objetivo,folio',
        '"Apoyo en Desarrollo de Sistemas Web","Instituto Tecnológico de Culiacán","Mantenimiento de módulos internos, soporte técnico y documentación",500,3,"Servicio en dependencia","Plan Nuevo","Centro de Cómputo","Ing. Laura Pérez","Jefa de Área","Lunes a viernes 8:00-12:00","Fortalecer las plataformas académicas del campus","BP-2026-001"',
        '"Soporte y Digitalización de Expedientes","Ayuntamiento de Culiacán","Captura de expedientes digitales, organización de archivos y atención ciudadana",500,5,"Servicio en dependencia","","Dirección de Innovación","Lic. Carlos López","Coordinador","Lunes a viernes 9:00-13:00","Agilizar el archivo digital municipal","BP-2026-002"'
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="plantilla_banco_propuestas.csv"');
    res.send(csv);
});

// Analiza el CSV subido, valida campos y duplicados (en archivo y en BD) y devuelve la vista previa SIN guardar.
router.post('/programas/banco/vista-previa', verificarSesion, soloJefeOficina, (req, res) => {
    subidaCsv(req, res, async (errSubida) => {
        if (errSubida) {
            return res.status(400).json({ success: false, mensaje: 'El archivo no puede superar los 5 MB' });
        }
        const archivo = req.file;
        if (!archivo || !archivo.originalname.toLowerCase().endsWith('.csv')) {
            return res.status(400).json({
                success: false,
                mensaje: 'Solo se permiten archivos en formato CSV (.csv). Puedes exportar desde Excel como "CSV UTF-8"'
            });
        }

        try {
            const pool = await getPool();
            const periodo = await obtenerPeriodoParaBanco(pool, req.body && req.body.id_periodo);
            if (!periodo) {
                return res.status(400).json({
                    success: false,
                    mensaje: 'Debe existir un periodo escolar activo antes de cargar el Banco de Propuestas'
                });
            }

            const texto = archivo.buffer.toString('utf8');
            const matriz = parsearCsv(texto);
            if (matriz.length < 2) {
                return res.status(400).json({
                    success: false,
                    mensaje: 'El archivo CSV está vacío o solo contiene encabezados'
                });
            }
            if (matriz.length - 1 > 500) {
                return res.status(400).json({
                    success: false,
                    mensaje: 'El archivo no puede tener más de 500 propuestas por carga'
                });
            }

            const encabezados = matriz[0].map(col => ALIAS_COLUMNAS[normalizarClave(col)] || null);
            const obligatorias = ['nombre', 'empresa', 'actividades', 'horas', 'cupo'];
            const faltantes = obligatorias.filter(c => !encabezados.includes(c));
            if (faltantes.length > 0) {
                return res.status(400).json({
                    success: false,
                    mensaje: `Faltan columnas obligatorias en el CSV: ${faltantes.join(', ')}. Descarga la plantilla para ver el formato correcto`
                });
            }

            // Trae programas ya existentes en ese periodo para detectar duplicados (Extension 5b).
            const existentesRes = await pool.request()
                .input('id_periodo', sql.Int, periodo.id_periodo)
                .query(`
                    select p.nombre_programa, isnull(d.nombre_empresa_de, '') as empresa
                    from programas_ss p
                    left join dependencias d on d.id_dependencia = p.id_dependencia
                    where p.id_periodo = @id_periodo;
                `);

            const yaEnBd = new Set(
                existentesRes.recordset.map(r => llaveDuplicado(r.nombre_programa, r.empresa))
            );
            const vistasEnArchivo = new Set();

            const filas = [];
            let validas = 0;
            let conErrores = 0;
            let duplicadas = 0;

            for (let i = 1; i < matriz.length; i++) {
                const celdas = matriz[i];
                const raw = {};
                for (let c = 0; c < encabezados.length; c++) {
                    if (encabezados[c]) raw[encabezados[c]] = celdas[c] ?? '';
                }

                const { datos, errores } = validarFilaBanco(raw);
                let estado = 'valida';

                if (errores.length > 0) {
                    estado = 'error';
                    conErrores++;
                } else {
                    const llave = llaveDuplicado(datos.nombre, datos.empresa);
                    if (yaEnBd.has(llave)) {
                        estado = 'duplicada';
                        errores.push('La propuesta ya existe en el banco para este periodo');
                        duplicadas++;
                    } else if (vistasEnArchivo.has(llave)) {
                        estado = 'duplicada';
                        errores.push('Propuesta repetida dentro del mismo archivo CSV');
                        duplicadas++;
                    } else {
                        vistasEnArchivo.add(llave);
                        validas++;
                    }
                }

                filas.push({ fila: i + 1, datos, estado, errores });
            }

            res.json({
                success: true,
                periodo,
                resumen: {
                    total: filas.length,
                    validas,
                    con_errores: conErrores,
                    duplicadas
                },
                filas
            });
        } catch (err) {
            responderErrorSql(res, err, 'Error al procesar el archivo del banco de propuestas');
        }
    });
});

// Publica en una sola transaccion las propuestas confirmadas desde la vista previa (CU05 paso 8).
router.post('/programas/banco/publicar', verificarSesion, soloJefeOficina, async (req, res) => {
    const { id_periodo, propuestas } = req.body || {};

    if (!Array.isArray(propuestas) || propuestas.length === 0) {
        return res.status(400).json({
            success: false,
            mensaje: 'No hay propuestas válidas para publicar en el Banco de Propuestas'
        });
    }
    if (propuestas.length > 500) {
        return res.status(400).json({
            success: false,
            mensaje: 'Máximo 500 propuestas por publicación'
        });
    }

    // Re-valida todas las propuestas en el servidor (RNF-07).
    const limpias = [];
    const llaves = new Set();
    for (let i = 0; i < propuestas.length; i++) {
        const { datos, errores } = validarFilaBanco(propuestas[i]);
        if (errores.length > 0) {
            return res.status(400).json({
                success: false,
                mensaje: `Error en la propuesta #${i + 1}: ${errores.join('; ')}`
            });
        }
        const llave = llaveDuplicado(datos.nombre, datos.empresa);
        if (llaves.has(llave)) {
            return res.status(409).json({
                success: false,
                mensaje: `La propuesta "${datos.nombre}" (${datos.empresa}) está duplicada en el envío`
            });
        }
        llaves.add(llave);
        limpias.push(datos);
    }

    let transaccion = null;
    let transaccionActiva = false;
    try {
        const pool = await getPool();
        const periodo = await obtenerPeriodoParaBanco(pool, id_periodo);
        if (!periodo) {
            return res.status(400).json({
                success: false,
                mensaje: 'Debe existir un periodo escolar activo para publicar el Banco de Propuestas'
            });
        }

        transaccion = new sql.Transaction(pool);
        await transaccion.begin();
        transaccionActiva = true;

        const cacheDependencias = new Map();
        const depsRes = await new sql.Request(transaccion).query(
            'select id_dependencia, nombre_empresa_de from dependencias'
        );
        for (const d of depsRes.recordset) {
            cacheDependencias.set(String(d.nombre_empresa_de).trim().toLowerCase(), d.id_dependencia);
        }

        const existRes = await new sql.Request(transaccion)
            .input('id_periodo', sql.Int, periodo.id_periodo)
            .query(`
                select p.nombre_programa, isnull(d.nombre_empresa_de, '') as empresa
                from programas_ss p
                left join dependencias d on d.id_dependencia = p.id_dependencia
                where p.id_periodo = @id_periodo
            `);
        const yaEnBd = new Set(
            existRes.recordset.map(r => llaveDuplicado(r.nombre_programa, r.empresa))
        );

        for (const p of limpias) {
            const llave = llaveDuplicado(p.nombre, p.empresa);
            if (yaEnBd.has(llave)) {
                await transaccion.rollback();
                return res.status(409).json({
                    success: false,
                    mensaje: `La propuesta "${p.nombre}" en "${p.empresa}" ya existe en el banco para el periodo ${periodo.nombre_periodo}`
                });
            }

            const claveDep = p.empresa.toLowerCase();
            let idDep = cacheDependencias.get(claveDep);
            if (!idDep) {
                const depIns = await new sql.Request(transaccion)
                    .input('nombre_empresa', sql.VarChar(150), p.empresa)
                    .query(`
                        insert into dependencias (nombre_empresa_de)
                        values (@nombre_empresa);
                        select scope_identity() as id_dependencia;
                    `);
                idDep = Number(depIns.recordset[0].id_dependencia);
                cacheDependencias.set(claveDep, idDep);
            }

            await new sql.Request(transaccion)
                .input('id_dependencia', sql.Int, idDep)
                .input('id_periodo', sql.Int, periodo.id_periodo)
                .input('folio', sql.VarChar(50), p.folio || null)
                .input('nombre', sql.VarChar(150), p.nombre)
                .input('tipo', sql.VarChar(50), p.tipo)
                .input('plan', sql.VarChar(50), p.plan || null)
                .input('area', sql.VarChar(100), p.area || null)
                .input('responsable', sql.VarChar(100), p.responsable || null)
                .input('puesto', sql.VarChar(100), p.puesto || null)
                .input('actividades', sql.VarChar(sql.MAX), p.actividades)
                .input('objetivo', sql.VarChar(sql.MAX), p.objetivo || null)
                .input('horario', sql.VarChar(255), p.horario || null)
                .input('horas', sql.Int, p.horas)
                .input('cupo', sql.Int, p.cupo)
                .query(`
                    insert into programas_ss
                        (id_dependencia, id_periodo, numero_folio, nombre_programa, tipo_pro,
                         estatus_pro, origen_pro, plan_educativo_pro, area_departamento,
                         nombre_responsable, puesto_responsable, actividades_realizar, objetivo,
                         horario_perfil, horas_requeridas, cupo_alumnos, cupo_disponible)
                    values
                        (@id_dependencia, @id_periodo, @folio, @nombre, @tipo,
                         'aprobado', 'banco', @plan, @area,
                         @responsable, @puesto, @actividades, @objetivo,
                         @horario, @horas, @cupo, @cupo);
                `);

            yaEnBd.add(llave);
        }

        await new sql.Request(transaccion)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .input('accion', sql.VarChar(255), 'Publicacion de banco de propuestas')
            .input('detalles', sql.VarChar(sql.MAX),
                `Se publicaron ${limpias.length} propuesta(s) en el banco para el periodo ${periodo.nombre_periodo}`)
            .query('insert into bitacora_logs (id_usuario, accion, detalles) values (@id_usuario, @accion, @detalles)');

        await transaccion.commit();
        transaccionActiva = false;

        res.status(201).json({
            success: true,
            publicadas: limpias.length,
            periodo: periodo.nombre_periodo,
            mensaje: 'Banco de propuestas publicado correctamente'
        });
    } catch (err) {
        if (transaccion && transaccionActiva) {
            try { await transaccion.rollback(); } catch (_) {}
        }
        responderErrorSql(res, err, 'Error al publicar el banco de propuestas');
    }
});

// ---------------------------------------------------------------------
// CRUD individual de programas
// ---------------------------------------------------------------------

router.get('/programas', async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request().execute('sp_ListarProgramas');
        res.json(resultado.recordset);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener programas');
    }
});

router.get('/programas/:id', revisarId, async (req, res) => {
    try {
        const pool = await getPool();
        const resultado = await pool.request()
            .input('id_programa', sql.Int, Number(req.params.id))
            .execute('sp_ObtenerPrograma');
        res.json(resultado.recordset[0]);
    } catch (err) {
        responderErrorSql(res, err, 'Error al obtener el programa');
    }
});

router.post('/programas', verificarSesion, soloJefeOficina, async (req, res) => {
    const { error, datos } = validarPrograma({ ...req.body, estatus: 'pendiente', motivo: '' });
    if (error) {
        return res.status(400).json({ success: false, mensaje: error });
    }

    try {
        const pool = await getPool();

        // Extension 5b (CU07): evita registrar una propuesta duplicada en el mismo periodo y dependencia.
        if (datos.idPeriodo) {
            const dup = await pool.request()
                .input('nombre', sql.VarChar(150), datos.nombre)
                .input('id_periodo', sql.Int, datos.idPeriodo)
                .input('id_dependencia', sql.Int, datos.idDependencia)
                .query(`
                    select top 1 id_programa
                    from programas_ss
                    where lower(ltrim(rtrim(nombre_programa))) = lower(ltrim(rtrim(@nombre)))
                      and id_periodo = @id_periodo
                      and ((@id_dependencia is null and id_dependencia is null) or id_dependencia = @id_dependencia);
                `);
            if (dup.recordset.length > 0) {
                return res.status(409).json({
                    success: false,
                    mensaje: 'La propuesta ya existe en el banco para ese periodo'
                });
            }
        }

        const resultado = await agregarCampos(pool.request(), datos)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_CrearPrograma');

        res.status(201).json({
            success: true,
            mensaje: 'Banco de propuestas publicado correctamente',
            id_programa: resultado.recordset[0].id_programa
        });
    } catch (err) {
        responderErrorSql(res, err, 'Error al crear el programa');
    }
});

router.put('/programas/:id', verificarSesion, soloJefeOficina, revisarId, async (req, res) => {
    const { error, datos } = validarPrograma(req.body);
    if (error) {
        return res.status(400).json({ success: false, mensaje: error });
    }

    try {
        const pool = await getPool();
        await agregarCampos(pool.request(), datos)
            .input('id_programa', sql.Int, Number(req.params.id))
            .input('estatus', sql.VarChar(50), datos.estatus)
            .input('motivo', sql.VarChar(300), datos.motivo || null)
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_ActualizarPrograma');

        res.json({ success: true, mensaje: 'Programa actualizado' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al actualizar el programa');
    }
});

router.delete('/programas/:id', verificarSesion, soloJefeOficina, revisarId, async (req, res) => {
    try {
        const pool = await getPool();
        await pool.request()
            .input('id_programa', sql.Int, Number(req.params.id))
            .input('id_usuario', sql.Int, req.usuario.id_usuario)
            .execute('sp_EliminarPrograma');

        res.json({ success: true, mensaje: 'Programa borrado' });
    } catch (err) {
        responderErrorSql(res, err, 'Error al borrar el programa');
    }
});

module.exports = router;
