const api = '/api/programas';

// Solo entra el Jefe de Oficina con sesion iniciada.
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');
if (!token || (usuario.rol !== 'Jefe de Oficina de SS' && usuario.rol !== 'Jefe de Vinculacion')) window.location.href = 'index.html';


let programas = [];
let vistaPreviaActual = null;

function cabeceras() {
    return { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token };
}

function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

// Si la sesion vencio, regresamos al login.
function sesionVencida(respuesta) {
    if (respuesta.status === 401) {
        alert('Tu sesión expiró. Inicia sesión de nuevo.');
        window.location.href = 'index.html';
        return true;
    }
    return false;
}

// Al abrir: catalogos
document.addEventListener('DOMContentLoaded', async () => {
    const parametros = new URLSearchParams(window.location.search);
    if (parametros.get('estatus')) document.getElementById('filtroEstatus').value = parametros.get('estatus');

    await cargarCatalogos();
    await cargarProgramas();

    const idEditar = Number(parametros.get('editar'));
    if (idEditar) editar(idEditar);
});

// Llena las listas de dependencias y periodos.
async function cargarCatalogos() {
    try {
        const [resDep, resPer] = await Promise.all([
            fetch('/api/dependencias', { headers: cabeceras() }),
            fetch('/api/periodos', { headers: cabeceras() })
        ]);
        if (sesionVencida(resDep) || sesionVencida(resPer)) return;

        const dependencias = await resDep.json();
        const periodos = await resPer.json();

        const selDep = document.getElementById('dependencia');
        const depPrevia = selDep.value;
        selDep.innerHTML = '<option value="">— Sin dependencia —</option>';
        dependencias.forEach(d => {
            selDep.innerHTML += `<option value="${d.id_dependencia}">${escapar(d.nombre_empresa_de)}</option>`;
        });
        if (depPrevia) selDep.value = depPrevia;

        const selPer = document.getElementById('periodo');
        const perPrevio = selPer.value;
        selPer.innerHTML = '<option value="">— Sin periodo —</option>';

        const selPerBanco = document.getElementById('periodoBanco');
        const perBancoPrevio = selPerBanco ? selPerBanco.value : '';
        if (selPerBanco) selPerBanco.innerHTML = '<option value="">Usar periodo escolar activo</option>';

        let idPeriodoActivo = '';
        periodos.forEach(p => {
            const etiqueta = p.estatus_activo_pe ? `${p.nombre_periodo} (Activo)` : p.nombre_periodo;
            selPer.innerHTML += `<option value="${p.id_periodo}">${escapar(etiqueta)}</option>`;
            if (selPerBanco) {
                selPerBanco.innerHTML += `<option value="${p.id_periodo}">${escapar(etiqueta)}</option>`;
            }
            if (p.estatus_activo_pe && !idPeriodoActivo) idPeriodoActivo = String(p.id_periodo);
        });

        if (perPrevio) selPer.value = perPrevio;
        if (selPerBanco) {
            selPerBanco.value = perBancoPrevio || idPeriodoActivo;
        }
    } catch (error) {
        console.error('Error al cargar catálogos:', error);
    }
}

// Trae todos los programas del servidor.
async function cargarProgramas() {
    try {
        const respuesta = await fetch(api);
        const datos = await respuesta.json();
        if (!respuesta.ok) return alert('Error: ' + datos.mensaje);
        programas = datos;
        pintarTabla();
    } catch (error) {
        console.error('Error al cargar:', error);
        alert('No se pudo conectar con el servidor.');
    }
}

// Dibuja la tabla 
function pintarTabla() {
    const texto = document.getElementById('buscar').value.trim().toLowerCase();
    const estatus = document.getElementById('filtroEstatus').value;

    const filtrados = programas.filter(p => {
        const coincideEstatus = !estatus || p.estatus_pro === estatus;
        const contenido = [p.numero_folio, p.nombre_programa, p.tipo_pro, p.area_departamento,
                           p.nombre_responsable, p.institucion].join(' ').toLowerCase();
        return coincideEstatus && contenido.includes(texto);
    });

    const cuerpo = document.getElementById('cuerpoTabla');

    if (filtrados.length === 0) {
        cuerpo.innerHTML = `<tr><td colspan="8">${programas.length === 0 ? 'No hay programas todavía' : 'Ningún programa coincide con la búsqueda'}</td></tr>`;
        return;
    }

    cuerpo.innerHTML = filtrados.map(p => `
        <tr>
            <td>${escapar(p.numero_folio || '—')}</td>
            <td>${escapar(p.nombre_programa)}</td>
            <td>${escapar(p.tipo_pro)}</td>
            <td>${escapar(p.institucion || '—')}</td>
            <td><span class="estatus estatus-${escapar(p.estatus_pro)}">${escapar(p.estatus_pro)}</span></td>
            <td>${escapar(p.horas_requeridas)}</td>
            <td>${escapar(p.cupo_disponible)} / ${escapar(p.cupo_alumnos)}</td>
            <td>
                <button class="boton-chico" onclick="editar(${Number(p.id_programa)})">Editar</button>
                <button class="boton-chico boton-rojo" onclick="borrar(${Number(p.id_programa)})">Borrar</button>
            </td>
        </tr>
    `).join('');
}

// Busqueda y filtro en vivo.
document.getElementById('buscar').addEventListener('input', pintarTabla);
document.getElementById('filtroEstatus').addEventListener('change', pintarTabla);

// Muestra el motivo solo cuando el estatus es "rechazado".
document.getElementById('estatus').addEventListener('change', mostrarMotivo);
function mostrarMotivo() {
    const rechazado = document.getElementById('estatus').value === 'rechazado';
    document.getElementById('campoMotivo').style.display = rechazado ? 'block' : 'none';
}

// Lee todos los campos del formulario.
function leerFormulario() {
    const valor = (id) => document.getElementById(id).value;
    return {
        folio: valor('folio'),
        nombre: valor('nombre'),
        tipo: valor('tipo'),
        origen: valor('origen'),
        idDependencia: valor('dependencia'),
        idPeriodo: valor('periodo'),
        plan: valor('plan'),
        area: valor('area'),
        responsable: valor('responsable'),
        puesto: valor('puesto'),
        horas: parseInt(valor('horas'), 10),
        cupo: parseInt(valor('cupo'), 10),
        horario: valor('horario'),
        objetivo: valor('objetivo'),
        actividades: valor('actividades'),
        estatus: valor('estatus'),
        motivo: valor('motivo')
    };
}

let propuestaManualPendiente = null;

function ocultarVistaPreviaManual() {
    propuestaManualPendiente = null;
    const caja = document.getElementById('vistaPreviaManual');
    if (caja) caja.hidden = true;
}

function mostrarVistaPreviaManual(datos) {
    propuestaManualPendiente = datos;
    const textoSelect = (id) => {
        const sel = document.getElementById(id);
        return sel && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex].textContent : '—';
    };
    document.getElementById('detallePreviaManual').innerHTML = `
        <div><strong>Nombre del programa:</strong> ${escapar(datos.nombre)}</div>
        <div><strong>Tipo:</strong> ${escapar(datos.tipo)} · <strong>Plan:</strong> ${escapar(datos.plan || 'Todos')}</div>
        <div><strong>Dependencia:</strong> ${escapar(textoSelect('dependencia'))} · <strong>Periodo:</strong> ${escapar(textoSelect('periodo'))}</div>
        <div><strong>Horas requeridas:</strong> ${Number(datos.horas)} · <strong>Cupo de alumnos:</strong> ${Number(datos.cupo)}</div>
        <div><strong>Responsable:</strong> ${escapar(datos.responsable || '—')} (${escapar(datos.puesto || '—')})</div>
        <div><strong>Actividades:</strong> ${escapar(datos.actividades || '—')}</div>
    `;
    const caja = document.getElementById('vistaPreviaManual');
    caja.hidden = false;
    caja.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function enviarProgramaManual(id, datos) {
    try {
        const respuesta = await fetch(id ? `${api}/${id}` : api, {
            method: id ? 'PUT' : 'POST',
            headers: cabeceras(),
            body: JSON.stringify(datos)
        });
        if (sesionVencida(respuesta)) return;

        const resultado = await respuesta.json();
        alert(respuesta.ok ? resultado.mensaje : 'Error: ' + resultado.mensaje);

        if (respuesta.ok) {
            ocultarVistaPreviaManual();
            limpiarFormulario();
            cargarProgramas();
        }
    } catch (error) {
        console.error('Error al guardar:', error);
        alert('No se pudo guardar.');
    }
}

// Guardar: al crear muestra vista previa primero (CU07); al editar actualiza directo.
document.getElementById('formularioPrograma').addEventListener('submit', async (e) => {
    e.preventDefault();

    const id = document.getElementById('idPrograma').value;
    const datos = leerFormulario();

    if (id && datos.estatus === 'rechazado' && !datos.motivo.trim()) {
        return alert('Escribe el motivo del rechazo.');
    }

    if (!id) {
        mostrarVistaPreviaManual(datos);
        return;
    }

    await enviarProgramaManual(id, datos);
});

document.getElementById('btnConfirmarManual').addEventListener('click', async () => {
    if (!propuestaManualPendiente) return;
    await enviarProgramaManual('', propuestaManualPendiente);
});

document.getElementById('btnCancelarPreviaManual').addEventListener('click', () => {
    ocultarVistaPreviaManual();
});

// Llena el formulario con los datos de un programa para editarlo.
async function editar(id) {
    try {
        const respuesta = await fetch(`${api}/${id}`);
        const p = await respuesta.json();
        if (!respuesta.ok) return alert('Error: ' + p.mensaje);
//
        const poner = (campo, valor) => { document.getElementById(campo).value = valor ?? ''; };
        poner('idPrograma', p.id_programa);
        poner('folio', p.numero_folio);
        poner('nombre', p.nombre_programa);
        poner('tipo', p.tipo_pro);
        poner('origen', p.origen_pro || 'banco');
        poner('dependencia', p.id_dependencia);
        poner('periodo', p.id_periodo);
        poner('plan', p.plan_educativo_pro);
        poner('area', p.area_departamento);
        poner('responsable', p.nombre_responsable);
        poner('puesto', p.puesto_responsable);
        poner('horas', p.horas_requeridas);
        poner('cupo', p.cupo_alumnos);
        poner('horario', p.horario_perfil);
        poner('objetivo', p.objetivo);
        poner('actividades', p.actividades_realizar);
        poner('estatus', p.estatus_pro);
        poner('motivo', p.motivo_rechazo);

        document.getElementById('campoEstatus').style.display = 'block';
        mostrarMotivo();
        document.getElementById('tituloFormulario').textContent = 'Editar programa';
        document.getElementById('botonCancelar').style.display = 'inline-block';
        document.getElementById('formulario').scrollIntoView({ behavior: 'smooth' });
    } catch (error) {
        console.error('Error al traer el programa:', error);
    }
}

// Borra un programa despues de confirmar.
async function borrar(id) {
    if (!confirm('¿Seguro que quieres borrar este programa?')) return;

    try {
        const respuesta = await fetch(`${api}/${id}`, {
            method: 'DELETE',
            headers: cabeceras()
        });
        if (sesionVencida(respuesta)) return;

        const resultado = await respuesta.json();
        alert(respuesta.ok ? resultado.mensaje : 'Error: ' + resultado.mensaje);
        if (respuesta.ok) cargarProgramas();
    } catch (error) {
        console.error('Error al borrar:', error);
    }
}

// Deja el formulario como al inicio.
document.getElementById('botonCancelar').addEventListener('click', limpiarFormulario);

function limpiarFormulario() {
    document.getElementById('formularioPrograma').reset();
    document.getElementById('idPrograma').value = '';
    document.getElementById('campoEstatus').style.display = 'none';
    document.getElementById('campoMotivo').style.display = 'none';
    document.getElementById('tituloFormulario').textContent = 'Nuevo programa';
    document.getElementById('botonCancelar').style.display = 'none';
}

// ---------------------------------------------------------------------
// CU05: Carga masiva y vista previa del Banco de Propuestas (CSV)
// ---------------------------------------------------------------------

function limpiarVistaPrevia() {
    vistaPreviaActual = null;
    const contenedor = document.getElementById('contenedorVistaPrevia');
    if (contenedor) contenedor.hidden = true;
    const cuerpo = document.getElementById('cuerpoVistaPrevia');
    if (cuerpo) cuerpo.innerHTML = '';
    const resumen = document.getElementById('resumenVistaPrevia');
    if (resumen) resumen.innerHTML = '';
    const archivo = document.getElementById('archivoBanco');
    if (archivo) archivo.value = '';
    const btnPublicar = document.getElementById('btnPublicarBanco');
    if (btnPublicar) {
        btnPublicar.disabled = true;
        btnPublicar.textContent = 'Confirmar y publicar en el Banco';
    }
}

function pintarVistaPrevia(respuestaDatos) {
    const { periodo, resumen, filas } = respuestaDatos;
    const validas = filas.filter(f => f.estado === 'valida').map(f => f.datos);

    vistaPreviaActual = {
        id_periodo: periodo.id_periodo,
        nombre_periodo: periodo.nombre_periodo,
        resumen,
        propuestas: validas
    };

    document.getElementById('infoPeriodoPrevia').textContent = `Periodo destino: ${periodo.nombre_periodo}`;

    document.getElementById('resumenVistaPrevia').innerHTML = `
        <span class="resumen-chip">Total filas: ${Number(resumen.total)}</span>
        <span class="resumen-chip resumen-chip--valida">Válidas: ${Number(resumen.validas)}</span>
        <span class="resumen-chip resumen-chip--duplicada">Duplicadas: ${Number(resumen.duplicadas)}</span>
        <span class="resumen-chip resumen-chip--error">Con errores: ${Number(resumen.con_errores)}</span>
    `;

    const cuerpo = document.getElementById('cuerpoVistaPrevia');
    cuerpo.innerHTML = filas.map(f => {
        let claseEstado = 'estatus-aprobado';
        let textoEstado = 'Válida';
        let claseDetalle = 'detalle-ok';
        let textoDetalle = 'Lista para publicar en el banco';

        if (f.estado === 'error') {
            claseEstado = 'estatus-rechazado';
            textoEstado = 'Error';
            claseDetalle = 'detalle-error';
            textoDetalle = f.errores.join('; ');
        } else if (f.estado === 'duplicada') {
            claseEstado = 'estatus-pendiente';
            textoEstado = 'Duplicada';
            claseDetalle = 'detalle-advertencia';
            textoDetalle = f.errores.join('; ');
        }

        return `
            <tr>
                <td>#${Number(f.fila)}</td>
                <td>${escapar(f.datos.nombre || '—')}</td>
                <td>${escapar(f.datos.empresa || '—')}</td>
                <td>${escapar(f.datos.horas)}</td>
                <td>${escapar(f.datos.cupo)}</td>
                <td>${escapar(f.datos.plan || '—')}</td>
                <td><span class="estatus ${claseEstado}">${textoEstado}</span></td>
                <td><span class="${claseDetalle}">${escapar(textoDetalle)}</span></td>
            </tr>
        `;
    }).join('');

    const btnPublicar = document.getElementById('btnPublicarBanco');
    if (validas.length > 0) {
        btnPublicar.disabled = false;
        btnPublicar.textContent = `Confirmar y publicar ${validas.length} propuesta(s) en el Banco`;
    } else {
        btnPublicar.disabled = true;
        btnPublicar.textContent = 'No hay propuestas válidas para publicar';
    }

    const contenedor = document.getElementById('contenedorVistaPrevia');
    contenedor.hidden = false;
    contenedor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

document.getElementById('btnDescargarPlantilla').addEventListener('click', async () => {
    try {
        const respuesta = await fetch(`${api}/banco/plantilla`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        if (sesionVencida(respuesta)) return;
        if (!respuesta.ok) {
            const err = await respuesta.json().catch(() => ({}));
            return alert('Error: ' + (err.mensaje || 'No se pudo descargar la plantilla'));
        }

        const blob = await respuesta.blob();
        const url = URL.createObjectURL(blob);
        const enlace = document.createElement('a');
        enlace.href = url;
        enlace.download = 'plantilla_banco_propuestas.csv';
        document.body.appendChild(enlace);
        enlace.click();
        enlace.remove();
        URL.revokeObjectURL(url);
    } catch (error) {
        console.error('Error al descargar plantilla:', error);
        alert('No se pudo descargar la plantilla CSV.');
    }
});

document.getElementById('btnVistaPrevia').addEventListener('click', async () => {
    const inputArchivo = document.getElementById('archivoBanco');
    const archivo = inputArchivo.files && inputArchivo.files[0];

    if (!archivo) {
        return alert('Selecciona primero un archivo CSV (.csv) para generar la vista previa.');
    }
    if (!archivo.name.toLowerCase().endsWith('.csv')) {
        return alert('Solo se permiten archivos en formato CSV (.csv).');
    }

    const btn = document.getElementById('btnVistaPrevia');
    btn.disabled = true;
    btn.textContent = 'Analizando archivo...';

    try {
        const formData = new FormData();
        formData.append('archivo', archivo);
        const idPeriodo = document.getElementById('periodoBanco').value;
        if (idPeriodo) formData.append('id_periodo', idPeriodo);

        const respuesta = await fetch(`${api}/banco/vista-previa`, {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token },
            body: formData
        });
        if (sesionVencida(respuesta)) return;

        const resultado = await respuesta.json();
        if (!respuesta.ok) {
            return alert('Error: ' + (resultado.mensaje || 'No se pudo leer el archivo'));
        }

        pintarVistaPrevia(resultado);
    } catch (error) {
        console.error('Error en vista previa:', error);
        alert('No se pudo conectar con el servidor para generar la vista previa.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Generar vista previa';
    }
});

// Extension 7a: cancelar desde vista previa descarta cambios sin guardar.
document.getElementById('btnCancelarVistaPrevia').addEventListener('click', () => {
    limpiarVistaPrevia();
});

document.getElementById('btnPublicarBanco').addEventListener('click', async () => {
    if (!vistaPreviaActual || vistaPreviaActual.propuestas.length === 0) {
        return alert('No hay propuestas válidas para publicar.');
    }

    const { id_periodo, nombre_periodo, resumen, propuestas } = vistaPreviaActual;
    const omitidas = Number(resumen.con_errores || 0) + Number(resumen.duplicadas || 0);
    const notaOmitidas = omitidas > 0
        ? `\n\nSe omitirán ${omitidas} fila(s) con error o duplicadas.`
        : '';

    const ok = confirm(
        `¿Confirmas publicar ${propuestas.length} propuesta(s) en el Banco de Propuestas para el periodo "${nombre_periodo}"?${notaOmitidas}`
    );
    if (!ok) return;

    const btn = document.getElementById('btnPublicarBanco');
    btn.disabled = true;
    btn.textContent = 'Publicando...';

    try {
        const respuesta = await fetch(`${api}/banco/publicar`, {
            method: 'POST',
            headers: cabeceras(),
            body: JSON.stringify({ id_periodo, propuestas })
        });
        if (sesionVencida(respuesta)) return;

        const resultado = await respuesta.json();
        if (!respuesta.ok) {
            btn.disabled = false;
            btn.textContent = `Confirmar y publicar ${propuestas.length} propuesta(s) en el Banco`;
            return alert('Error: ' + (resultado.mensaje || 'No se pudo publicar el banco'));
        }

        alert(`${resultado.mensaje} (${resultado.publicadas} propuesta(s) en ${resultado.periodo}).`);
        limpiarVistaPrevia();
        await cargarCatalogos();
        await cargarProgramas();
    } catch (error) {
        console.error('Error al publicar banco:', error);
        alert('No se pudo conectar con el servidor para publicar el banco.');
        btn.disabled = false;
        btn.textContent = `Confirmar y publicar ${propuestas.length} propuesta(s) en el Banco`;
    }
});

// Cerrar sesion.
document.getElementById('cerrarSesion').addEventListener('click', (e) => {
    e.preventDefault();
    localStorage.clear();
    window.location.href = 'index.html';
});
