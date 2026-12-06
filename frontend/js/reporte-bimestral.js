// CU14: Reporte de alumnos con documentos pendientes o incompletos.
// Disponible para Jefe de Oficina de SS y Jefe de Vinculacion.
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');

if (!token || (usuario.rol !== 'Jefe de Oficina de SS' && usuario.rol !== 'Jefe de Vinculacion')) {
    window.location.href = 'index.html';
}

document.getElementById('etiquetaRol').textContent = usuario.rol || 'Servicio Social';

const cabeceras = { 'Authorization': 'Bearer ' + token };
let ultimoReporte = null;

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function revisarSesion(respuesta) {
    if (respuesta.status === 401) {
        alert('Tu sesión expiró. Inicia sesión de nuevo.');
        localStorage.clear();
        window.location.href = 'index.html';
        return false;
    }
    return true;
}

const selectPeriodo = document.getElementById('periodo');
const selectTipo = document.getElementById('tipoDocumento');
const selectCarrera = document.getElementById('carrera');

// Llena las listas de periodos y carreras.
async function cargarFiltros() {
    try {
        const [resPeriodos, resCarreras] = await Promise.all([
            fetch('/api/periodos', { headers: cabeceras }),
            fetch('/api/reportes/carreras', { headers: cabeceras })
        ]);
        if (!revisarSesion(resPeriodos) || !revisarSesion(resCarreras)) return;

        const periodos = await resPeriodos.json();
        const carreras = await resCarreras.json();

        if (!resPeriodos.ok || !Array.isArray(periodos)) {
            return alert(periodos.mensaje || 'Error al cargar los periodos.');
        }

        selectPeriodo.innerHTML = periodos.map(p =>
            `<option value="${Number(p.id_periodo)}"${p.estatus_activo_pe ? ' selected' : ''}>` +
            `${escapar(p.nombre_periodo)}${p.estatus_activo_pe ? ' (activo)' : ''}</option>`
        ).join('');

        if (resCarreras.ok && Array.isArray(carreras)) {
            selectCarrera.insertAdjacentHTML('beforeend', carreras.map(c =>
                `<option value="${escapar(c)}">${escapar(c)}</option>`
            ).join(''));
        }
    } catch (error) {
        console.error(error);
        alert('No se pudieron cargar los filtros. Revisa tu conexión.');
    }
}

document.getElementById('formFiltros').addEventListener('submit', async (e) => {
    e.preventDefault();

    const params = new URLSearchParams({
        periodo: selectPeriodo.value,
        tipo: selectTipo.value || 'todos'
    });
    if (selectCarrera.value) params.set('carrera', selectCarrera.value);

    const boton = document.getElementById('btnGenerar');
    boton.disabled = true;
    boton.textContent = 'Generando...';

    try {
        const res = await fetch('/api/reportes/documentos-incompletos?' + params, { headers: cabeceras });
        if (!revisarSesion(res)) return;

        const data = await res.json();
        if (!res.ok) {
            document.getElementById('resultado').hidden = true;
            return alert(data.mensaje);
        }
        ultimoReporte = data;
        mostrarReporte(data);
    } catch (error) {
        console.error(error);
        alert('No se pudo conectar con el servidor.');
    } finally {
        boton.disabled = false;
        boton.textContent = 'Generar reporte';
    }
});

function etiquetaEstatus(estatus) {
    if (estatus === 'pendiente') return { clase: 'estatus-pendiente', texto: 'En revisión' };
    if (estatus === 'rechazado') return { clase: 'estatus-rechazado', texto: 'Rechazado' };
    return { clase: 'estatus-sin-entrega', texto: 'Sin entrega' };
}

function mostrarReporte({ resumen, alumnos, mensaje }) {
    document.getElementById('resultado').hidden = false;

    document.getElementById('datosReporte').textContent =
        `Periodo ${resumen.periodo} · Documento: ${resumen.tipo_nombre} · Carrera: ${resumen.carrera || 'Todas'}`;

    document.getElementById('totales').innerHTML = `
        <div class="dato"><span class="dato__numero">${Number(resumen.total_activos)}</span><span class="dato__texto">Alumnos evaluados</span></div>
        <div class="dato dato--aprobado"><span class="dato__numero">${Number(resumen.completos)}</span><span class="dato__texto">Expediente completo</span></div>
        <div class="dato dato--rechazado"><span class="dato__numero">${Number(resumen.incompletos)}</span><span class="dato__texto">Con documentos incompletos</span></div>`;

    const vacio = document.getElementById('mensajeVacio');
    vacio.hidden = alumnos.length > 0;
    vacio.textContent = mensaje || '';
    document.getElementById('contenedorTabla').hidden = alumnos.length === 0;
    document.getElementById('barraImprimir').hidden = false;
    document.getElementById('btnDescargarCsv').hidden = alumnos.length === 0;

    document.getElementById('cuerpoTabla').innerHTML = alumnos.map(a => {
        const itemsFaltantes = (a.faltantes || []).map(f => {
            const est = etiquetaEstatus(f.estatus);
            const nota = f.comentario ? ` — ${escapar(f.comentario)}` : '';
            return `<li><strong>${escapar(f.nombre)}</strong> <span class="estatus ${est.clase}">${est.texto}</span>${nota}</li>`;
        }).join('');

        return `
        <tr>
            <td>${escapar(a.numero_control)}</td>
            <td>${escapar(a.nombre_completo)}<br><small>${escapar(a.correo)}</small></td>
            <td>${escapar(a.carrera || '—')}<br><small>${escapar(a.semestre ? `${a.semestre}° sem.` : '')} · ${escapar(a.plan_estudios || '')}</small></td>
            <td>${escapar(a.programa || 'Sin programa')}<br><small>${escapar(a.institucion || '')}</small></td>
            <td>${Number(a.aceptados)} / ${Number(a.requeridos)}</td>
            <td><ul class="lista-faltantes">${itemsFaltantes}</ul></td>
        </tr>`;
    }).join('');

    document.getElementById('pieReporte').textContent =
        `Generado el ${new Date().toLocaleString('es-MX')} por ${usuario.nombre || 'Jefe de Oficina de SS'}`;
}

function escaparCsv(valor) {
    const s = String(valor ?? '').replace(/"/g, '""');
    return `"${s}"`;
}

document.getElementById('btnDescargarCsv').addEventListener('click', () => {
    if (!ultimoReporte || !Array.isArray(ultimoReporte.alumnos) || ultimoReporte.alumnos.length === 0) return;

    const filas = [
        ['No. Control', 'Alumno', 'Correo', 'Carrera', 'Semestre', 'Plan', 'Programa', 'Dependencia', 'Aceptados', 'Requeridos', 'Documentos pendientes o incompletos'].map(escaparCsv).join(',')
    ];

    for (const a of ultimoReporte.alumnos) {
        const detalle = (a.faltantes || []).map(f => {
            const est = etiquetaEstatus(f.estatus).texto;
            return `${f.nombre} (${est}${f.comentario ? ': ' + f.comentario : ''})`;
        }).join(' | ');

        filas.push([
            a.numero_control,
            a.nombre_completo,
            a.correo,
            a.carrera,
            a.semestre,
            a.plan_estudios,
            a.programa,
            a.institucion,
            a.aceptados,
            a.requeridos,
            detalle
        ].map(escaparCsv).join(','));
    }

    const csv = '\uFEFF' + filas.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const enlace = document.createElement('a');
    enlace.href = url;
    enlace.download = `documentos_incompletos_${String(ultimoReporte.resumen.periodo || 'reporte').replace(/\s+/g, '_')}.csv`;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    URL.revokeObjectURL(url);
});

document.getElementById('btnImprimir').addEventListener('click', () => window.print());

document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.clear();
    window.location.href = 'index.html';
});

cargarFiltros();
