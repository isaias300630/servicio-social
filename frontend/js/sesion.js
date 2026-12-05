// Control de cierre automatico de sesion tras 15 minutos de inactividad (CU02 / RNF-02).
(function () {
    const token = localStorage.getItem('token');
    if (!token) return;

    const MINUTOS_LIMITE = 15;
    const LIMITE_MS = MINUTOS_LIMITE * 60 * 1000;
    const CLAVE_ACTIVIDAD = 'ultima_actividad_ss';
    let temporizador = null;
    let cerrando = false;

    function cerrarPorInactividad() {
        if (cerrando) return;
        cerrando = true;
        clearTimeout(temporizador);

        // Intenta avisar al servidor para invalidar el jti y dejar registro en la bitacora.
        const tk = localStorage.getItem('token');
        if (tk) {
            fetch('/api/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk },
                body: JSON.stringify({ motivo: 'inactividad' }),
                keepalive: true
            }).catch(() => {});
        }

        localStorage.clear();
        alert(`Tu sesión se cerró automáticamente tras ${MINUTOS_LIMITE} minutos de inactividad. Inicia sesión nuevamente.`);
        window.location.href = 'index.html';
    }

    function registrarActividad() {
        if (cerrando) return;
        localStorage.setItem(CLAVE_ACTIVIDAD, String(Date.now()));
        clearTimeout(temporizador);
        temporizador = setTimeout(cerrarPorInactividad, LIMITE_MS);
    }

    // Revisa si ya habian pasado mas de 15 min desde la ultima pestana/actividad guardada.
    function verificarTiempoTranscurrido() {
        const guardada = Number(localStorage.getItem(CLAVE_ACTIVIDAD));
        if (guardada && (Date.now() - guardada) >= LIMITE_MS) {
            cerrarPorInactividad();
            return true;
        }
        return false;
    }

    if (verificarTiempoTranscurrido()) return;
    registrarActividad();

    // Eventos de actividad del usuario (con throttle sencillo de 2 segundos).
    let ultimoRegistro = Date.now();
    const alMover = () => {
        const ahora = Date.now();
        if (ahora - ultimoRegistro >= 2000) {
            ultimoRegistro = ahora;
            registrarActividad();
        }
    };

    ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'].forEach(ev => {
        window.addEventListener(ev, alMover, { passive: true });
    });

    // Cuando el usuario regresa a la pestana despues de estar ausente, valida de inmediato.
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) verificarTiempoTranscurrido();
    });

    // Si otra pestana cerro sesion (borro el token), esta tambien redirige al login.
    window.addEventListener('storage', (e) => {
        if (e.key === 'token' && !e.newValue && !cerrando) {
            cerrando = true;
            window.location.href = 'index.html';
        }
    });

    // Al hacer clic en "Cerrar sesion", avisa tambien al servidor (/api/logout) en fase de captura.
    document.addEventListener('click', (e) => {
        const boton = e.target && e.target.closest ? e.target.closest('#cerrarSesion') : null;
        if (!boton) return;
        const tk = localStorage.getItem('token');
        if (tk) {
            fetch('/api/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk },
                body: JSON.stringify({ motivo: 'manual' }),
                keepalive: true
            }).catch(() => {});
        }
    }, true);
})();
