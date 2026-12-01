// CU08: Generar y expedir formatos Word (.docx) y subir archivos PDF/Word para alumnos.
// Disponible para Jefe de Oficina de SS y Jefe de Vinculacion.
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');
const ROLES = ['Jefe de Oficina de SS', 'Jefe de Vinculacion'];

if (!token || !ROLES.includes(usuario.rol)) {
    window.location.href = 'index.html';
}

document.getElementById('etiquetaRol').textContent = usuario.rol || 'Servicio Social';

let alumnos = [];
let expediciones = [];

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function formatearFecha(valor) {
    if (!valor) return '—';
    return new Date(valor).toLocaleString('es-MX', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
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

document.addEventListener('DOMContentLoaded', cargarDatos);
document.getElementById('buscarAlumno').addEventListener('input', pintarAlumnos);

async function cargarDatos() {
    try {
        const res = await pedir('/api/cartas/alumnos');
        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'Error al cargar los datos');

        alumnos = data.alumnos || [];
        expediciones = data.expediciones || [];

        const opciones = alumnos.length === 0
            ? '<option value="">No hay alumnos con servicio social activo</option>'
            : '<option value="">— Selecciona un alumno —</option>' +
              alumnos.map(a =>
                  `<option value="${Number(a.id_expediente)}">${escapar(a.numero_control)} · ${escapar(a.alumno)} (${escapar(a.nombre_programa)})</option>`
              ).join('');

        document.getElementById('alumnoGenerar').innerHTML = opciones;
        document.getElementById('alumnoSubir').innerHTML = opciones;

        pintarAlumnos();
        pintarExpediciones();
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    }
}

function pintarAlumnos() {
    const filtro = document.getElementById('buscarAlumno').value.trim().toLowerCase();
    const contenedor = document.getElementById('listaAlumnosArchivos');

    const filtrados = alumnos.filter(a =>
        [a.numero_control, a.alumno, a.carrera, a.nombre_programa, a.institucion]
            .join(' ').toLowerCase().includes(filtro)
    );

    if (filtrados.length === 0) {
        contenedor.innerHTML = '<p class="nota">No se encontraron alumnos con servicio social activo.</p>';
        return;
    }

    contenedor.innerHTML = filtrados.map(a => `
        <article class="programa" style="margin-bottom: 1.4rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.8rem; margin-bottom:0.8rem;">
                <div>
                    <h3 class="programa__nombre" style="margin-bottom:0.2rem;">${escapar(a.alumno)} (${escapar(a.numero_control)})</h3>
                    <p style="margin:0; font-size:1.35rem;">${escapar(a.carrera || '')} · <strong>${escapar(a.nombre_programa)}</strong> (${escapar(a.institucion || 'Sin dependencia')})</p>
                </div>
                <span class="estatus ${a.archivos.length > 0 ? 'estatus-aprobado' : 'estatus-vacio'}">
                    ${a.archivos.length} archivo(s) enviado(s)
                </span>
            </div>
            ${a.archivos.length === 0
                ? '<p class="documento__detalle" style="margin:0;">Aún no se han subido archivos para este alumno.</p>'
                : `<ul class="documentos" style="margin-top:0.8rem;">` + a.archivos.map(arch => `
                    <li class="documento">
                        <div>
                            <p class="documento__nombre">${escapar(arch.nombre_archivo)}</p>
                            <p class="documento__detalle">${escapar(arch.descripcion || '')} · Enviado el ${formatearFecha(arch.fecha_envio)}</p>
                        </div>
                        <div class="documento__acciones">
                            <button type="button" class="boton-chico boton-oscuro" onclick="descargarArchivo(${Number(arch.id_documento)}, '${escapar(arch.nombre_archivo)}')">Descargar</button>
                            <button type="button" class="boton-chico boton-rojo" onclick="eliminarArchivo(${Number(arch.id_documento)}, '${escapar(arch.nombre_archivo)}')">Eliminar</button>
                        </div>
                    </li>
                `).join('') + '</ul>'
            }
        </article>
    `).join('');
}

function pintarExpediciones() {
    const cuerpo = document.getElementById('cuerpoExpediciones');
    if (expediciones.length === 0) {
        cuerpo.innerHTML = '<tr><td colspan="4">Aún no hay expediciones registradas.</td></tr>';
        return;
    }

    cuerpo.innerHTML = expediciones.map(ex => `
        <tr>
            <td>${formatearFecha(ex.fecha)}</td>
            <td>${escapar(ex.numero_control)}</td>
            <td>${escapar(ex.alumno || '—')}</td>
            <td>${escapar(ex.tipo)}</td>
        </tr>
    `).join('');
}

// 1. Generar y descargar formato Word (.docx)
document.getElementById('formGenerar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id_expediente = document.getElementById('alumnoGenerar').value;
    const tipo_formato = document.getElementById('tipoFormato').value;
    if (!id_expediente) return alert('Selecciona un alumno con servicio social activo.');

    const btn = document.getElementById('btnGenerar');
    btn.disabled = true;
    btn.textContent = 'Generando...';

    try {
        const res = await pedir('/api/cartas/generar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id_expediente, tipo_formato })
        });

        if (!res.ok) {
            const err = await res.json();
            return alert(err.mensaje || 'No se pudo generar el documento');
        }

        const blob = await res.blob();
        const alumno = alumnos.find(a => String(a.id_expediente) === String(id_expediente));
        const nombreArchivo = `${tipo_formato}_${alumno ? alumno.numero_control : id_expediente}.docx`;

        const enlace = document.createElement('a');
        enlace.href = URL.createObjectURL(blob);
        enlace.download = nombreArchivo;
        enlace.click();

        alert('Documento generado y expedido correctamente');
        await cargarDatos();
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Generar y descargar .docx';
    }
});

// 2. Subir archivo PDF o .docx para un alumno
document.getElementById('formSubir').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id_expediente = document.getElementById('alumnoSubir').value;
    const tipo_envio = document.getElementById('tipoEnvio').value;
    const descripcion = document.getElementById('descripcionArchivo').value.trim();
    const inputArchivo = document.getElementById('archivoSubir');
    const archivo = inputArchivo.files[0];

    if (!id_expediente) return alert('Selecciona un alumno destinatario.');
    if (!archivo) return alert('Selecciona un archivo PDF o Word (.docx).');

    const nombreLower = archivo.name.toLowerCase();
    if ((!nombreLower.endsWith('.pdf') && !nombreLower.endsWith('.docx')) || archivo.size > 5 * 1024 * 1024) {
        return alert('Solo se permiten archivos PDF o Word (.docx) con un peso máximo de 5 MB.');
    }

    const formData = new FormData();
    formData.append('id_expediente', id_expediente);
    formData.append('tipo_envio', tipo_envio);
    formData.append('descripcion', descripcion);
    formData.append('archivo', archivo);

    const btn = document.getElementById('btnSubir');
    btn.disabled = true;
    btn.textContent = 'Subiendo...';

    try {
        const res = await pedir('/api/cartas/subir', { method: 'POST', body: formData });
        const data = await res.json();
        alert(data.mensaje);

        if (res.ok && data.success) {
            document.getElementById('formSubir').reset();
            await cargarDatos();
        }
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Subir y enviar al alumno';
    }
});

window.descargarArchivo = async function (id, nombre) {
    const res = await pedir(`/api/cartas/archivo/${id}`);
    if (!res.ok) return alert((await res.json()).mensaje);

    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(await res.blob());
    enlace.download = nombre || `archivo_${id}`;
    enlace.click();
};

window.eliminarArchivo = async function (id, nombre) {
    if (!confirm(`¿Seguro que deseas eliminar el archivo "${nombre}"?`)) return;
    const res = await pedir(`/api/cartas/archivo/${id}`, { method: 'DELETE' });
    const data = await res.json();
    alert(data.mensaje);
    if (res.ok) await cargarDatos();
};

document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.clear();
    window.location.href = 'index.html';
});
