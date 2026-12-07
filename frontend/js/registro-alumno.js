// CU02: Autorregistro de alumno mediante formulario institucional (FORMS).
function escapar(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

document.getElementById('formRegistroAlumno').addEventListener('submit', async (e) => {
    e.preventDefault();

    const payload = {
        numero_control: document.getElementById('numero_control').value.trim().toUpperCase(),
        correo: document.getElementById('correo').value.trim().toLowerCase(),
        nombre: document.getElementById('nombre').value.trim(),
        apellido_paterno: document.getElementById('apellido_paterno').value.trim(),
        apellido_materno: document.getElementById('apellido_materno').value.trim(),
        carrera: document.getElementById('carrera').value.trim(),
        semestre: Number(document.getElementById('semestre').value),
        telefono: document.getElementById('telefono').value.trim(),
        domicilio: document.getElementById('domicilio').value.trim(),
        direccion: document.getElementById('direccion').value.trim()
    };

    if (!/^[A-Z]?\d{8}$/.test(payload.numero_control)) {
        return alert('El número de control debe tener 8 dígitos (opcional letra inicial).');
    }
    if (!/^[^\s@]+@culiacan\.tecnm\.mx$/.test(payload.correo)) {
        return alert('El correo debe terminar en @culiacan.tecnm.mx.');
    }
    if (!/^\d{10}$/.test(payload.telefono)) {
        return alert('El teléfono debe tener exactamente 10 dígitos.');
    }

    const btn = document.getElementById('btnRegistrar');
    btn.disabled = true;
    btn.textContent = 'Registrando...';

    try {
        const res = await fetch('/api/registro-alumno', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();

        if (!res.ok) {
            return alert('Error: ' + (data.mensaje || 'No se pudo completar el registro'));
        }

        document.getElementById('tarjetaFormulario').hidden = true;
        document.getElementById('datosAccesoGenerado').innerHTML = `
            <div><strong>Correo institucional:</strong> ${escapar(data.correo)}</div>
            <div><strong>Número de control:</strong> ${escapar(data.numero_control)}</div>
            <div><strong>Plan asignado:</strong> ${escapar(data.plan_estudios)}</div>
            <div><strong>Contraseña predeterminada:</strong> <code>${escapar(data.contrasena_predeterminada)}</code></div>
        `;
        document.getElementById('tarjetaExito').hidden = false;
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
        console.error(err);
        alert('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Confirmar y registrarme';
    }
});
