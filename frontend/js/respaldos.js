// CU14: Generacion, descarga y verificacion/restauracion de respaldos (solo Administrador).
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');

if (!token || usuario.rol !== 'Administrador') {
    window.location.href = 'index.html';
}

const cabeceras = () => ({
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + token
});

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function sesionVencida(res) {
    if (res.status === 401) {
        alert('Tu sesión expiró. Inicia sesión de nuevo.');
        localStorage.clear();
        window.location.href = 'index.html';
        return true;
    }
    return false;
}

function formatearTamano(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatearFecha(valor) {
    if (!valor) return '—';
    return new Date(valor).toLocaleString('es-MX', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
}

document.addEventListener('DOMContentLoaded', cargarRespaldos);

async function cargarRespaldos() {
    try {
        const res = await fetch('/api/admin/respaldos', { headers: cabeceras() });
        if (sesionVencida(res)) return;

        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'Error al cargar respaldos');

        const archivos = data.archivos || [];
        const historial = data.historial || [];

        const cuerpoRes = document.getElementById('cuerpoRespaldos');
        cuerpoRes.innerHTML = archivos.length === 0
            ? '<tr><td colspan="4" class="vacio">Aún no hay respaldos guardados en el servidor.</td></tr>'
            : archivos.map(a => `
                <tr>
                    <td data-titulo="Archivo"><strong>${escapar(a.archivo)}</strong></td>
                    <td data-titulo="Fecha" class="col-fecha">${formatearFecha(a.fecha)}</td>
                    <td data-titulo="Tamaño">${formatearTamano(a.tamano_bytes)}</td>
                    <td data-titulo="Acciones">
                        <button type="button" class="boton-chico" onclick="descargarRespaldo('${escapar(a.archivo)}')">Descargar</button>
                        <button type="button" class="boton-chico" onclick="restaurarRespaldo('${escapar(a.archivo)}')">Verificar / Restaurar</button>
                    </td>
                </tr>
            `).join('');

        const cuerpoHist = document.getElementById('cuerpoHistorial');
        cuerpoHist.innerHTML = historial.length === 0
            ? '<tr><td colspan="4" class="vacio">Sin registros de respaldo en la bitácora todavía.</td></tr>'
            : historial.map(h => `
                <tr>
                    <td data-titulo="Fecha" class="col-fecha">${formatearFecha(h.fecha_local)}</td>
                    <td data-titulo="Admin">${escapar(h.correo || 'Administrador')}</td>
                    <td data-titulo="Acción"><span class="accion accion--alta">${escapar(h.accion)}</span></td>
                    <td data-titulo="Detalles" class="col-detalles">${escapar(h.detalles || '')}</td>
                </tr>
            `).join('');
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    }
}

document.getElementById('btnGenerarRespaldo').addEventListener('click', async () => {
    if (!confirm('¿Confirmas generar un respaldo completo de la base de datos ahora?')) return;

    const btn = document.getElementById('btnGenerarRespaldo');
    btn.disabled = true;
    btn.textContent = 'Generando respaldo...';

    try {
        const res = await fetch('/api/admin/respaldos/generar', {
            method: 'POST',
            headers: cabeceras()
        });
        if (sesionVencida(res)) return;

        const data = await res.json();
        alert(data.mensaje);
        if (res.ok && data.success) {
            await cargarRespaldos();
        }
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Generar respaldo ahora';
    }
});

window.descargarRespaldo = async function (archivo) {
    const res = await fetch(`/api/admin/respaldos/${encodeURIComponent(archivo)}/descargar`, {
        headers: { 'Authorization': 'Bearer ' + token }
    });
    if (sesionVencida(res)) return;
    if (!res.ok) return alert((await res.json()).mensaje || 'No se pudo descargar');

    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(await res.blob());
    enlace.download = archivo;
    enlace.click();
};

window.restaurarRespaldo = async function (archivo) {
    if (!confirm(`¿Confirmas verificar/restaurar el respaldo "${archivo}"? Esta operación se registrará en la bitácora.`)) {
        return;
    }

    try {
        const res = await fetch('/api/admin/respaldos/restaurar', {
            method: 'POST',
            headers: cabeceras(),
            body: JSON.stringify({ archivo, confirmado: true })
        });
        if (sesionVencida(res)) return;

        const data = await res.json();
        alert(data.mensaje);
        if (res.ok && data.success) {
            await cargarRespaldos();
        }
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    }
};

document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.clear();
    window.location.href = 'index.html';
});
