// CU17: Expedir, previsualizar e imprimir la Constancia de Terminacion (Liberacion) del Servicio Social.
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');

if (!token || (usuario.rol !== 'Jefe de Oficina de SS' && usuario.rol !== 'Jefe de Vinculacion')) {
    window.location.href = 'index.html';
}

// 5 requisitos obligatorios para liberacion (CU17).
const REQUISITOS = [
    ['reporte1', 'Reporte 1'],
    ['reporte2', 'Reporte 2'],
    ['reporte3', 'Reporte 3'],
    ['memoria_final', 'Memoria final'],
    ['carta_terminacion', 'Carta de terminación']
];
const ESTADOS = { aceptado: 'aceptado', pendiente: 'en revisión', rechazado: 'rechazado' };

let alumnos = [];
let expedienteElegido = null;
let previaActual = null;
const MAXIMO_PDF = 5 * 1024 * 1024;

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

function fecha(valor) {
    if (!valor) return '—';
    const d = new Date(String(valor).slice(0, 10) + 'T12:00:00Z');
    return d.toLocaleDateString('es-MX', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });
}

async function pedir(ruta, opciones = {}) {
    opciones.headers = { 'Authorization': 'Bearer ' + token, ...opciones.headers };
    const respuesta = await fetch(ruta, opciones);
    if (respuesta.status === 401 || respuesta.status === 403) {
        localStorage.clear();
        window.location.href = 'index.html';
    }
    return respuesta;
}

document.addEventListener('DOMContentLoaded', cargarAlumnos);
document.getElementById('buscar').addEventListener('input', pintarTabla);
document.getElementById('filtro').addEventListener('change', pintarTabla);

async function cargarAlumnos() {
    try {
        const respuesta = await pedir('/api/constancias/alumnos');
        const datos = await respuesta.json();
        if (!respuesta.ok) return alert(datos.mensaje);

        alumnos = datos;
        document.getElementById('totalActivos').textContent = alumnos.length;
        document.getElementById('totalListos').textContent = alumnos.filter(a => a.listo && !a.id_constancia).length;
        document.getElementById('totalEmitidas').textContent = alumnos.filter(a => a.id_constancia).length;
        pintarTabla();
    } catch (error) {
        console.error('Error al cargar alumnos:', error);
        document.getElementById('cuerpoTabla').innerHTML = '<tr><td colspan="4">No se pudo conectar con el servidor.</td></tr>';
    }
}

function pintarTabla() {
    const texto = document.getElementById('buscar').value.trim().toLowerCase();
    const filtro = document.getElementById('filtro').value;

    const lista = alumnos.filter(a => {
        if (filtro === 'listos' && !(a.listo && !a.id_constancia)) return false;
        if (filtro === 'faltan' && (a.listo || a.id_constancia)) return false;
        if (filtro === 'emitidas' && !a.id_constancia) return false;
        return (a.alumno + ' ' + a.numero_control).toLowerCase().includes(texto);
    });

    const cuerpo = document.getElementById('cuerpoTabla');
    if (lista.length === 0) {
        const msg = filtro === 'listos'
            ? 'No existen alumnos pendientes de constancia de terminación.'
            : 'No hay alumnos con ese filtro.';
        cuerpo.innerHTML = `<tr><td colspan="4" class="vacio">${msg}</td></tr>`;
        return;
    }

    cuerpo.innerHTML = lista.map(a => {
        const badgeLiberado = a.estatus_expediente === 'liberado'
            ? ' <span class="requisito requisito--aceptado">Liberado</span>'
            : '';
        return `
        <tr>
            <td data-titulo="Alumno">
                <span>
                    <strong>${escapar(a.alumno)}</strong>${badgeLiberado}
                    <small>${escapar(a.numero_control)} · ${escapar(a.carrera)}</small>
                </span>
            </td>
            <td data-titulo="Programa">
                <span>${escapar(a.programa)}<small>${escapar(a.institucion || '')} · ${Number(a.horas_requeridas) || 500} horas · ${escapar(a.periodo || '')}</small></span>
            </td>
            <td data-titulo="Requisitos">
                <span class="requisitos">${REQUISITOS.map(([campo, nombre]) => {
                    const estatus = a[campo];
                    const titulo = nombre + ': ' + (ESTADOS[estatus] || 'sin entregar');
                    return `<span class="requisito ${estatus ? 'requisito--' + estatus : ''}" title="${titulo}">${nombre}</span>`;
                }).join('')}</span>
            </td>
            <td data-titulo="Constancia">${columnaConstancia(a)}</td>
        </tr>`;
    }).join('');
}

function columnaConstancia(a) {
    if (a.id_constancia) {
        return `<span class="folio">
                    <strong>${escapar(a.folio)}</strong>
                    <small>Emitida el ${fecha(a.fecha)}</small>
                    <span class="folio__botones">
                        <button class="boton-chico" onclick="abrirVistaPrevia(${Number(a.id_expediente)})">Ver / Imprimir</button>
                        ${a.tiene_pdf ? `<button class="boton-chico boton-outline" onclick="verConstancia(${Number(a.id_constancia)})">Ver PDF</button>` : ''}
                        <button class="boton-chico boton-gris" onclick="elegirArchivo(${Number(a.id_expediente)})">${a.tiene_pdf ? 'Reemplazar PDF' : 'Subir PDF'}</button>
                    </span>
                </span>`;
    }
    if (a.listo) {
        return `<span class="folio__botones">
                    <button class="boton-chico" onclick="abrirVistaPrevia(${Number(a.id_expediente)})">Vista previa e imprimir</button>
                    <button class="boton-chico boton-outline" onclick="elegirArchivo(${Number(a.id_expediente)})">Subir PDF</button>
                </span>`;
    }
    const faltantes = REQUISITOS
        .filter(([campo]) => a[campo] !== 'aceptado')
        .map(([, nombre]) => nombre);
    return `<span class="falta">Faltan: ${escapar(faltantes.join(', '))}</span>`;
}

// CU17: Carga y muestra en pantalla la vista previa oficial de la Constancia de Terminacion.
window.abrirVistaPrevia = async function (idExpediente) {
    try {
        const res = await pedir(`/api/constancias/${idExpediente}/vista-previa`);
        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'No se pudo cargar la vista previa');

        previaActual = data;
        renderizarHojaConstancia(data.constancia);

        const btn = document.getElementById('btnConfirmarImprimir');
        btn.textContent = data.ya_emitida
            ? 'Imprimir / guardar PDF'
            : 'Confirmar emisión e imprimir';

        const seccion = document.getElementById('seccionVistaPrevia');
        seccion.hidden = false;
        seccion.scrollIntoView({ behavior: 'smooth' });
    } catch (error) {
        console.error('Error al cargar vista previa:', error);
        alert('No se pudo conectar con el servidor.');
    }
};

function renderizarHojaConstancia(c) {
    document.getElementById('hojaConstancia').innerHTML = `
        <div class="hoja-constancia__cabecera">
            <img src="/api/constancias/logo-itc" alt="Instituto Tecnológico de Culiacán" class="hoja-constancia__logo">
            <div class="hoja-constancia__inst">
                <h3>TECNOLÓGICO NACIONAL DE MÉXICO</h3>
                <h4>INSTITUTO TECNOLÓGICO DE CULIACÁN</h4>
                <p>Departamento de Gestión Tecnológica y Vinculación · Oficina de Servicio Social</p>
            </div>
            <div class="hoja-constancia__folio">
                <span>FOLIO OFICIAL</span>
                <strong>${escapar(c.folio)}</strong>
            </div>
        </div>

        <h2 class="hoja-constancia__titulo">CONSTANCIA DE TERMINACIÓN Y LIBERACIÓN DE SERVICIO SOCIAL</h2>

        <p class="hoja-constancia__fecha">Culiacán, Sinaloa, a ${fecha(c.fecha_emision)}</p>

        <p class="hoja-constancia__texto">
            Por medio de la presente, el Departamento de Gestión Tecnológica y Vinculación del
            <strong>Instituto Tecnológico de Culiacán</strong> hace constar que el(la) estudiante
            <strong>${escapar(c.alumno).toUpperCase()}</strong>, con número de control
            <strong>${escapar(c.numero_control)}</strong>, de la carrera de
            <strong>${escapar(c.carrera).toUpperCase()}</strong> (${escapar(c.plan_estudios)}),
            <strong>CONCLUYÓ SATISFACTORIAMENTE</strong> su Servicio Social en la dependencia
            <strong>${escapar(c.institucion || 'DEPENDENCIA RECEPTORA').toUpperCase()}</strong>,
            dentro del programa denominado <strong>"${escapar(c.programa).toUpperCase()}"</strong>,
            correspondiente al periodo escolar <strong>${escapar(c.periodo || 'VIGENTE')}</strong>.
        </p>

        <p class="hoja-constancia__texto">
            Habiendo cubierto satisfactoriamente el total de <strong>${Number(c.horas_requeridas || 500)} horas</strong>
            reglamentarias (del ${fecha(c.fecha_inicio)} al ${fecha(c.fecha_fin)}) y cumplido con la totalidad
            de los documentos requeridos en su expediente (Reportes Bimestrales 1, 2 y 3, Memoria Final y Carta de Terminación),
            su trámite de Servicio Social queda oficialmente <strong>LIBERADO</strong>.
        </p>

        <div class="hoja-constancia__firma">
            <p class="hoja-constancia__atentamente">A T E N T A M E N T E</p>
            <div class="hoja-constancia__linea"></div>
            <strong>${escapar(c.jefe_vinculacion || 'RAUL ALFONSO AYON FELIX').toUpperCase()}</strong>
            <span>JEFE(A) DEL DEPARTAMENTO DE GESTIÓN TECNOLÓGICA Y VINCULACIÓN</span>
            <span>INSTITUTO TECNOLÓGICO DE CULIACÁN</span>
        </div>

        <div class="hoja-constancia__pie">
            <span>Folio único: ${escapar(c.folio)}</span>
            <span>Documento oficial de liberación · Servicio Social TecNM Campus Culiacán</span>
        </div>
    `;
}

document.getElementById('btnConfirmarImprimir').addEventListener('click', async () => {
    if (!previaActual || !previaActual.constancia) return;

    const c = previaActual.constancia;
    if (!previaActual.ya_emitida) {
        const ok = confirm(
            `¿Confirmas emitir la Constancia de Terminación para ${c.alumno} (${c.numero_control})?\n\n` +
            `Se asignará el folio único ${c.folio} y su Servicio Social pasará a estatus LIBERADO.`
        );
        if (!ok) return;

        const btn = document.getElementById('btnConfirmarImprimir');
        btn.disabled = true;
        btn.textContent = 'Emitiendo...';

        try {
            const res = await pedir('/api/constancias/generar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id_expediente: c.id_expediente })
            });
            const data = await res.json();
            if (!res.ok) {
                btn.disabled = false;
                btn.textContent = 'Confirmar emisión e imprimir';
                return alert(data.mensaje || 'No se pudo emitir la constancia');
            }

            // Actualiza el folio real asignado por BD en la vista previa antes de imprimir.
            previaActual.ya_emitida = true;
            previaActual.constancia.folio = data.folio;
            previaActual.constancia.fecha_emision = data.fecha_emision;
            renderizarHojaConstancia(previaActual.constancia);

            alert(`${data.mensaje} (Folio: ${data.folio}).`);
            await cargarAlumnos();
            window.print();
        } catch (err) {
            console.error(err);
            alert('No se pudo conectar con el servidor.');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Imprimir / guardar PDF';
        }
        return;
    }

    window.print();
});

document.getElementById('btnCerrarPrevia').addEventListener('click', () => {
    previaActual = null;
    document.getElementById('seccionVistaPrevia').hidden = true;
});

function elegirArchivo(idExpediente) {
    expedienteElegido = idExpediente;
    const selector = document.getElementById('archivoConstancia');
    selector.value = '';
    selector.click();
}

document.getElementById('archivoConstancia').addEventListener('change', async (e) => {
    const archivo = e.target.files[0];
    if (!archivo || !expedienteElegido) return;

    if (!archivo.name.toLowerCase().endsWith('.pdf') || archivo.size > MAXIMO_PDF) {
        return alert('Solo se permiten archivos en formato PDF con un peso máximo de 5 MB');
    }

    const alumno = alumnos.find(a => a.id_expediente === expedienteElegido);
    const accion = alumno.id_constancia ? 'reemplazar la constancia PDF' : 'subir la constancia PDF';
    if (!confirm(`¿${accion[0].toUpperCase() + accion.slice(1)} de ${alumno.alumno} con el archivo "${archivo.name}"?`)) return;

    const formulario = new FormData();
    formulario.append('id_expediente', expedienteElegido);
    formulario.append('archivo', archivo);

    try {
        const respuesta = await pedir('/api/constancias', { method: 'POST', body: formulario });
        alert((await respuesta.json()).mensaje);
    } catch (error) {
        console.error('Error al subir la constancia:', error);
        alert('No se pudo conectar con el servidor.');
    }
    cargarAlumnos();
});

async function verConstancia(idConstancia) {
    const ventana = window.open('', '_blank');
    const respuesta = await pedir(`/api/constancias/${idConstancia}/pdf`);
    if (!respuesta.ok) {
        if (ventana) ventana.close();
        return alert((await respuesta.json()).mensaje);
    }
    const enlace = URL.createObjectURL(await respuesta.blob());
    if (ventana) ventana.location.href = enlace;
    else window.location.href = enlace;
}

document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.clear();
    window.location.href = 'index.html';
});
