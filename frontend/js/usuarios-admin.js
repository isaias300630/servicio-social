// CU14: Administrar roles y estado de cuentas (solo Administrador).
const token = localStorage.getItem('token');
const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');

if (!token || usuario.rol !== 'Administrador') {
    window.location.href = 'index.html';
}

const cabeceras = () => ({
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + token
});

let usuarios = [];
let roles = [];
let miId = null;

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

document.addEventListener('DOMContentLoaded', cargarUsuarios);
document.getElementById('buscarUsuario').addEventListener('input', pintarTabla);
document.getElementById('filtroRol').addEventListener('change', pintarTabla);
document.getElementById('filtroEstado').addEventListener('change', pintarTabla);

async function cargarUsuarios() {
    try {
        const res = await fetch('/api/admin/usuarios', { headers: cabeceras() });
        if (sesionVencida(res)) return;

        const data = await res.json();
        if (!res.ok) return alert(data.mensaje || 'Error al cargar usuarios');

        usuarios = data.usuarios || [];
        roles = data.roles || [];
        miId = Number(data.mi_id);

        const selFiltroRol = document.getElementById('filtroRol');
        const valorPrevio = selFiltroRol.value;
        selFiltroRol.innerHTML = '<option value="">Todos los roles</option>' +
            roles.map(r => `<option value="${Number(r.id_rol)}">${escapar(r.nombre_rol)}</option>`).join('');
        selFiltroRol.value = valorPrevio;

        pintarTabla();
    } catch (err) {
        console.error(err);
        document.getElementById('cuerpoUsuarios').innerHTML =
            '<tr><td colspan="5" class="vacio">No se pudo conectar con el servidor.</td></tr>';
    }
}

function pintarTabla() {
    const texto = document.getElementById('buscarUsuario').value.trim().toLowerCase();
    const rolFiltro = document.getElementById('filtroRol').value;
    const estadoFiltro = document.getElementById('filtroEstado').value;

    const filtrados = usuarios.filter(u => {
        if (rolFiltro && String(u.id_rol) !== rolFiltro) return false;
        if (estadoFiltro !== '' && String(u.activo ? 1 : 0) !== estadoFiltro) return false;
        return [u.nombre_completo, u.correo, u.numero_control, u.rol]
            .join(' ').toLowerCase().includes(texto);
    });

    document.getElementById('tituloConteo').textContent = `Cuentas registradas (${filtrados.length})`;
    const cuerpo = document.getElementById('cuerpoUsuarios');

    if (filtrados.length === 0) {
        cuerpo.innerHTML = '<tr><td colspan="5" class="vacio">No hay usuarios que coincidan con el filtro.</td></tr>';
        return;
    }

    cuerpo.innerHTML = filtrados.map(u => {
        const id = Number(u.id_usuario);
        const esMiCuenta = id === miId;
        const activo = Boolean(u.activo);

        const opcionesRol = roles.map(r =>
            `<option value="${Number(r.id_rol)}"${Number(r.id_rol) === Number(u.id_rol) ? ' selected' : ''}>${escapar(r.nombre_rol)}</option>`
        ).join('');

        return `
            <tr>
                <td data-titulo="Usuario">
                    <strong>${escapar(u.nombre_completo)}</strong>
                    ${esMiCuenta ? '<small>(Tu sesión actual)</small>' : ''}
                </td>
                <td data-titulo="Correo">
                    ${escapar(u.correo)}
                    ${u.numero_control ? `<small>No. control: ${escapar(u.numero_control)}</small>` : ''}
                </td>
                <td data-titulo="Rol">
                    <select id="rol_${id}" ${esMiCuenta ? 'disabled' : ''}>${opcionesRol}</select>
                </td>
                <td data-titulo="Estado">
                    <select id="estado_${id}" ${esMiCuenta ? 'disabled' : ''}>
                        <option value="1"${activo ? ' selected' : ''}>Activo</option>
                        <option value="0"${!activo ? ' selected' : ''}>Inactivo</option>
                    </select>
                </td>
                <td data-titulo="Acción">
                    ${esMiCuenta
                        ? '<span class="accion accion--acceso">Cuenta propia</span>'
                        : `<button type="button" class="boton-chico" onclick="guardarUsuario(${id})">Guardar cambios</button>`
                    }
                </td>
            </tr>
        `;
    }).join('');
}

window.guardarUsuario = async function (id) {
    const u = usuarios.find(x => Number(x.id_usuario) === Number(id));
    if (!u) return;

    const nuevoRolId = Number(document.getElementById(`rol_${id}`).value);
    const nuevoActivo = document.getElementById(`estado_${id}`).value === '1';
    const rolObj = roles.find(r => Number(r.id_rol) === nuevoRolId);
    const nombreRolNuevo = rolObj ? rolObj.nombre_rol : String(nuevoRolId);
    const textoEstadoNuevo = nuevoActivo ? 'Activo' : 'Inactivo';

    if (nuevoRolId === Number(u.id_rol) && nuevoActivo === Boolean(u.activo)) {
        return alert('No realizaste cambios en el rol ni en el estado de este usuario.');
    }

    // Confirmacion explicita obligatoria (CU14 paso 4 y extension 4a).
    const ok = confirm(
        `¿Confirmas actualizar la cuenta de ${u.nombre_completo} (${u.correo})?\n\n` +
        `• Rol: ${u.rol} → ${nombreRolNuevo}\n` +
        `• Estado: ${u.activo ? 'Activo' : 'Inactivo'} → ${textoEstadoNuevo}\n\n` +
        `Esta operación quedará registrada en la bitácora de auditoría.`
    );
    if (!ok) {
        // Extension 4a: se conservan los valores originales sin cambios.
        pintarTabla();
        return;
    }

    try {
        const res = await fetch(`/api/admin/usuarios/${id}`, {
            method: 'PUT',
            headers: cabeceras(),
            body: JSON.stringify({ id_rol: nuevoRolId, activo: nuevoActivo, confirmado: true })
        });
        if (sesionVencida(res)) return;

        const data = await res.json();
        alert(data.mensaje);
        if (res.ok && data.success) {
            await cargarUsuarios();
        } else {
            pintarTabla();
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
