// PRE-CU01: Curso de induccion con codigo QR dinamico cada 10 segundos y formularios FORMS obligatorios.
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');
const ROLES_JEFES = ['Jefe de Oficina de SS', 'Jefe de Vinculacion'];

if (!token || (!ROLES_JEFES.includes(usuario.rol) && usuario.rol !== 'Alumno')) {
    window.location.href = 'index.html';
}

const esJefe = ROLES_JEFES.includes(usuario.rol);
document.getElementById('etiquetaRol').textContent = usuario.rol || 'Servicio Social';
document.getElementById('btnVolverPanel').href = esJefe ? 'jefe.html' : 'alumno.html';

let temporizadorCuenta = null;
let segundosRestantes = 0;
let codigoQrActual = '';
let ventanaQrActual = null;
let qrUrlPendiente = new URLSearchParams(window.location.search).get('qr') || '';

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

async function pedir(ruta, opciones = {}) {
    opciones.headers = { 'Authorization': 'Bearer ' + token, ...opciones.headers };
    const res = await fetch(ruta, opciones);
    if (res.status === 401) {
        alert('Tu sesión expiró. Inicia sesión de nuevo.');
        localStorage.clear();
        window.location.href = 'index.html';
    }
    return res;
}

function detenerTemporizador() {
    if (temporizadorCuenta) {
        clearInterval(temporizadorCuenta);
        temporizadorCuenta = null;
    }
}

function pintarQr(prefix, qr, alExpirar) {
    detenerTemporizador();
    if (!qr) return;

    codigoQrActual = qr.codigo;
    ventanaQrActual = qr.ventana;
    segundosRestantes = Number(qr.segundos_restantes || 10);

    document.getElementById(`svgQr${prefix}`).innerHTML = qr.svg;
    document.getElementById(`codigoQr${prefix}`).textContent = qr.codigo;

    const actualizarUi = () => {
        const cont = document.getElementById(`contadorQr${prefix}`);
        const barra = document.getElementById(`barraQr${prefix}`);
        cont.textContent = `Vigente: ${segundosRestantes} s`;
        cont.classList.toggle('qr-caja__contador--alerta', segundosRestantes <= 3);
        barra.style.width = `${Math.max(0, Math.min(100, (segundosRestantes / 10) * 100))}%`;
    };

    actualizarUi();
    temporizadorCuenta = setInterval(() => {
        segundosRestantes--;
        if (segundosRestantes <= 0) {
            detenerTemporizador();
            alExpirar();
        } else {
            actualizarUi();
        }
    }, 1000);
}

// =====================================================================
// FLUJO JEFE (Activar curso, proyectar QR dinamico 10s, ver asistentes)
// =====================================================================
async function cargarPanelJefe() {
    document.getElementById('vistaJefe').hidden = false;
    try {
        const res = await pedir('/api/induccion/panel-jefe');
        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'Error al cargar curso de inducción');

        const curso = data.curso || { activo: false };
        const badge = document.getElementById('badgeEstadoCursoJefe');
        const btnCerrar = document.getElementById('btnCerrarCurso');
        const secQr = document.getElementById('seccionQrJefe');

        if (curso.titulo) document.getElementById('tituloCurso').value = curso.titulo;
        if (curso.fecha) document.getElementById('fechaCurso').value = curso.fecha;
        else if (!document.getElementById('fechaCurso').value) {
            document.getElementById('fechaCurso').value = new Date().toISOString().slice(0, 10);
        }
        if (curso.lugar) document.getElementById('lugarCurso').value = curso.lugar;
        if (curso.expositor) document.getElementById('expositorCurso').value = curso.expositor;

        if (curso.activo && data.qr) {
            badge.className = 'estatus estatus-aprobado';
            badge.textContent = 'Curso activo';
            btnCerrar.hidden = false;
            secQr.hidden = false;
            document.getElementById('infoTituloJefe').textContent = curso.titulo;
            document.getElementById('infoDetalleJefe').textContent =
                `Fecha: ${curso.fecha} · Lugar: ${curso.lugar} · Expositor: ${curso.expositor}`;
            pintarQr('Jefe', data.qr, cargarPanelJefe);
        } else {
            detenerTemporizador();
            badge.className = 'estatus estatus-pendiente';
            badge.textContent = 'Sin curso activo';
            btnCerrar.hidden = true;
            secQr.hidden = true;
        }

        const cuerpo = document.getElementById('cuerpoAsistentes');
        const lista = data.alumnos || [];
        if (lista.length === 0) {
            cuerpo.innerHTML = '<tr><td colspan="6">No hay alumnos registrados todavía.</td></tr>';
            return;
        }
        cuerpo.innerHTML = lista.map(a => `
            <tr>
                <td>${escapar(a.numero_control)}</td>
                <td>${escapar(a.alumno)}</td>
                <td>${escapar(a.carrera || '—')}</td>
                <td><span class="estatus ${a.asistio_ci ? 'estatus-aprobado' : 'estatus-pendiente'}">${a.asistio_ci ? 'Registrada' : 'Pendiente'}</span></td>
                <td><span class="estatus ${a.forms_lleno ? 'estatus-aprobado' : 'estatus-pendiente'}">${a.forms_lleno ? 'Completado' : 'Pendiente'}</span></td>
                <td><span class="estatus ${a.induccion_completa ? 'estatus-aprobado' : 'estatus-rechazado'}">${a.induccion_completa ? 'Completado' : 'Incompleto'}</span></td>
            </tr>
        `).join('');
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    }
}

document.getElementById('formConfigCurso').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await pedir('/api/induccion/configurar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            activo: true,
            titulo: document.getElementById('tituloCurso').value,
            fecha: document.getElementById('fechaCurso').value,
            lugar: document.getElementById('lugarCurso').value,
            expositor: document.getElementById('expositorCurso').value
        })
    });
    const data = await res.json();
    alert(data.mensaje);
    if (res.ok) cargarPanelJefe();
});

document.getElementById('btnCerrarCurso').addEventListener('click', async () => {
    if (!confirm('¿Deseas finalizar la sesión actual del curso de inducción?')) return;
    const res = await pedir('/api/induccion/configurar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activo: false })
    });
    const data = await res.json();
    alert(data.mensaje);
    if (res.ok) cargarPanelJefe();
});

// =====================================================================
// FLUJO ALUMNO (PRE-CU01: QR dinamico 10s + FORMS obligatorios)
// =====================================================================
function mostrarAvisoAlumno(tipo, texto) {
    const aviso = document.getElementById('avisoAlumno');
    aviso.className = `aviso-estado aviso-estado--${tipo}`;
    aviso.textContent = texto;
    aviso.hidden = false;
}

async function cargarVistaAlumno(porExpiracionQr = false) {
    document.getElementById('vistaAlumno').hidden = false;
    try {
        const res = await pedir('/api/induccion/estado');
        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'Error al consultar el curso de inducción');

        const al = data.alumno || {};
        const secQr = document.getElementById('seccionQrAlumno');
        const secDesbloq = document.getElementById('seccionDesbloqueoForms');
        const secForms = document.getElementById('seccionFormsAlumno');

        if (al.telefono && !document.getElementById('formsTelefono').value) {
            document.getElementById('formsTelefono').value = al.telefono;
        }

        // Induccion ya completada
        if (al.induccion_completa) {
            detenerTemporizador();
            secQr.hidden = true;
            secDesbloq.hidden = true;
            secForms.hidden = true;
            mostrarAvisoAlumno('ok', 'Tu asistencia al curso de inducción y tus formularios (FORMS) ya están registrados. Ya puedes seleccionar un programa de Servicio Social en tu panel.');
            return;
        }

        // Extension 2a: No hay curso programado
        if (!data.curso_activo && !al.asistio) {
            detenerTemporizador();
            secQr.hidden = true;
            secDesbloq.hidden = true;
            secForms.hidden = true;
            mostrarAvisoAlumno('error', data.mensaje || 'No hay curso de inducción programado');
            return;
        }

        // Si ya registro asistencia -> desbloquea FORMS
        if (al.asistio) {
            detenerTemporizador();
            secQr.hidden = true;
            mostrarAvisoAlumno('ok', 'Asistencia al curso de inducción registrada. Ahora completa los formularios institucionales (FORMS).');
            if (secForms.hidden) secDesbloq.hidden = false;
            return;
        }

        // Muestra QR dinamico de 10 segundos (Paso 3)
        secDesbloq.hidden = true;
        secForms.hidden = true;
        secQr.hidden = false;

        if (porExpiracionQr) {
            mostrarAvisoAlumno('error', 'El código QR anterior expiró (más de 10 segundos). Se generó automáticamente un nuevo código QR vigente.');
        } else {
            document.getElementById('avisoAlumno').hidden = true;
        }

        if (data.curso) {
            document.getElementById('infoTituloAlumno').textContent = data.curso.titulo;
            document.getElementById('infoDetalleAlumno').textContent =
                `Fecha: ${data.curso.fecha} · Lugar: ${data.curso.lugar} · Expositor: ${data.curso.expositor}`;
        }

        if (data.qr) {
            pintarQr('Alumno', data.qr, () => cargarVistaAlumno(true));
        }

        // Si el alumno llego escaneando el QR desde su celular (?qr=ITC-...)
        if (qrUrlPendiente) {
            const codigo = qrUrlPendiente;
            qrUrlPendiente = '';
            document.getElementById('inputCodigoQr').value = codigo;
            await enviarValidacionQr(codigo);
        }
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    }
}

async function enviarValidacionQr(codigo) {
    if (!codigo) return alert('Ingresa o escanea el código QR vigente.');
    const res = await pedir('/api/induccion/validar-qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo })
    });
    const data = await res.json();

    if (res.status === 410 && data.expirado) {
        // Extension 4a: QR expirado -> muestra nuevo QR vigente
        mostrarAvisoAlumno('error', data.mensaje);
        if (data.qr) pintarQr('Alumno', data.qr, () => cargarVistaAlumno(true));
        return;
    }

    if (!res.ok) {
        mostrarAvisoAlumno('error', data.mensaje || 'Código QR inválido');
        if (data.qr) pintarQr('Alumno', data.qr, () => cargarVistaAlumno(true));
        return;
    }

    alert(data.mensaje);
    await cargarVistaAlumno(false);
}

document.getElementById('btnEscanearQrVigente').addEventListener('click', () => {
    if (!codigoQrActual) return alert('Espera a que cargue el código QR vigente.');
    enviarValidacionQr(codigoQrActual);
});

document.getElementById('formValidarQr').addEventListener('submit', (e) => {
    e.preventDefault();
    const codigo = document.getElementById('inputCodigoQr').value.trim();
    enviarValidacionQr(codigo);
});

document.getElementById('btnAbrirForms').addEventListener('click', () => {
    document.getElementById('seccionDesbloqueoForms').hidden = true;
    document.getElementById('seccionFormsAlumno').hidden = false;
    document.getElementById('seccionFormsAlumno').scrollIntoView({ behavior: 'smooth' });
});

// Extension 10a: Cancelacion descarta respuestas no confirmadas y regresa al menu principal.
document.getElementById('btnCancelarForms').addEventListener('click', () => {
    if (!confirm('¿Deseas cancelar el envío? Se descartarán las respuestas no confirmadas.')) return;
    document.getElementById('formInduccionForms').reset();
    window.location.href = 'alumno.html';
});

document.getElementById('formInduccionForms').addEventListener('submit', async (e) => {
    e.preventDefault();

    const payload = {
        telefono: document.getElementById('formsTelefono').value.trim(),
        porcentaje_creditos: document.getElementById('formsCreditos').value.trim(),
        modalidad_interes: document.getElementById('formsModalidad').value,
        disponibilidad_horario: document.getElementById('formsHorario').value,
        sector_interes: document.getElementById('formsSector').value,
        conoce_horas_reglamento: document.getElementById('chkHoras').checked,
        conoce_reportes_bimestrales: document.getElementById('chkReportes').checked,
        acepta_reglamento_tecnm: document.getElementById('chkReglamento').checked
    };

    const pct = Number(payload.porcentaje_creditos);
    const incompleto =
        !/^\d{10}$/.test(payload.telefono) ||
        payload.porcentaje_creditos === '' ||
        !Number.isFinite(pct) || pct < 0 || pct > 100 ||
        !payload.modalidad_interes ||
        !payload.disponibilidad_horario ||
        !payload.sector_interes ||
        !payload.conoce_horas_reglamento ||
        !payload.conoce_reportes_bimestrales ||
        !payload.acepta_reglamento_tecnm;

    // Extension 9a: Formularios incompletos.
    if (incompleto) {
        mostrarAvisoAlumno('error', 'Los formularios deben ser completados en su totalidad (incluyendo teléfono de 10 dígitos y las 3 confirmaciones).');
        return alert('Los formularios deben ser completados en su totalidad');
    }

    // Paso 10: Confirmacion del envio.
    if (!confirm('¿Confirmas el envío de tus respuestas de los formularios del curso de inducción?')) return;

    const btn = document.getElementById('btnEnviarForms');
    btn.disabled = true;
    btn.textContent = 'Enviando...';

    try {
        const res = await pedir('/api/induccion/forms', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) {
            mostrarAvisoAlumno('error', data.mensaje || 'No se pudieron guardar los formularios');
            return alert(data.mensaje || 'Los formularios deben ser completados en su totalidad');
        }

        alert(data.mensaje);
        window.location.href = 'alumno.html';
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Confirmar y enviar FORMS';
    }
});

document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    detenerTemporizador();
    localStorage.clear();
    window.location.href = 'index.html';
});

if (esJefe) cargarPanelJefe();
else cargarVistaAlumno(false);
