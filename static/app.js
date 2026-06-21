let modalCargar = null;
let estudianteActivo = null;
let video = null;
let canvas = null;
let streamCamara = null;

document.addEventListener('DOMContentLoaded', inicializar);

function inicializar() {
    video = document.getElementById('video');
    canvas = document.getElementById('canvas');
    modalCargar = new bootstrap.Modal(document.getElementById('modalCargar'));

    document.getElementById('btnRegistrarEstudiante').addEventListener('click', registrarEstudiante);
    document.getElementById('nombreEstudiante').addEventListener('keydown', function(event) {
        if (event.key === 'Enter') {
            registrarEstudiante();
        }
    });
    document.getElementById('btnCapturar').addEventListener('click', guardarAsistencia);
    document.getElementById('btnLimpiar').addEventListener('click', limpiar);
    document.getElementById('btnCargarCSV').addEventListener('click', cargarCSV);

    actualizarContador();
}

function mostrarEstado(mensaje, tipo = 'info') {
    const statusBox = document.getElementById('statusBox');
    statusBox.innerHTML = mensaje;
    statusBox.className = `alert alert-${tipo}`;
}

function actualizarEstudianteActivo() {
    const estudianteActual = document.getElementById('estudianteActual');
    if (!estudianteActivo) {
        estudianteActual.textContent = 'Sin estudiante activo';
        document.getElementById('btnCapturar').disabled = true;
        return;
    }

    estudianteActual.textContent = `Estudiante activo: ${estudianteActivo.nombre}`;
    document.getElementById('btnCapturar').disabled = !streamCamara;
}

async function registrarEstudiante() {
    const input = document.getElementById('nombreEstudiante');
    const boton = document.getElementById('btnRegistrarEstudiante');
    const nombre = input.value.trim();

    if (nombre.length < 3) {
        mostrarEstado('<i class="bi bi-exclamation-circle"></i> Ingresa el nombre completo del estudiante.', 'warning');
        input.focus();
        return;
    }

    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Registrando...';

    try {
        const response = await fetch('/api/registrar_estudiante', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nombre })
        });
        const data = await response.json();

        if (!data.exito) {
            mostrarEstado(`<i class="bi bi-exclamation-circle"></i> ${data.mensaje}`, 'warning');
            return;
        }

        estudianteActivo = data.estudiante;
        actualizarEstudianteActivo();
        mostrarEstado(`<i class="bi bi-check-circle"></i> ${data.mensaje}. Solicitando permiso de camara...`, 'success');
        await activarCamara();
    } catch (error) {
        mostrarEstado(`<i class="bi bi-exclamation-circle"></i> Error al registrar estudiante: ${error.message}`, 'danger');
    } finally {
        boton.disabled = false;
        boton.innerHTML = '<i class="bi bi-person-check"></i> Registrar y Activar Camara';
    }
}

async function activarCamara() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        mostrarEstado('<i class="bi bi-exclamation-circle"></i> Tu navegador no soporta acceso a camara. Usa Chrome, Edge, Firefox o Safari moderno.', 'danger');
        return;
    }

    if (!window.isSecureContext) {
        mostrarEstado('<i class="bi bi-shield-exclamation"></i> El navegador bloquea la camara en sitios inseguros. Abre el sistema en http://localhost:5000 o subelo a un hosting con HTTPS.', 'danger');
        return;
    }

    detenerCamara();

    try {
        streamCamara = await pedirCamara();
        video.srcObject = streamCamara;
        await video.play();

        document.getElementById('videoPlaceholder').classList.add('d-none');
        document.getElementById('btnCapturar').disabled = !estudianteActivo;
        mostrarEstado(`<i class="bi bi-check-circle"></i> Camara activada. Coloca el rostro de ${estudianteActivo.nombre} frente a la camara y guarda la asistencia.`, 'success');
    } catch (error) {
        streamCamara = null;
        document.getElementById('btnCapturar').disabled = true;
        mostrarEstado(`<i class="bi bi-exclamation-circle"></i> ${mensajeErrorCamara(error)}`, 'danger');
    }
}

async function pedirCamara() {
    const opciones = [
        { video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false },
        { video: { facingMode: 'user' }, audio: false },
        { video: true, audio: false }
    ];

    let ultimoError = null;
    for (const opcion of opciones) {
        try {
            return await navigator.mediaDevices.getUserMedia(opcion);
        } catch (error) {
            ultimoError = error;
            if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
                throw error;
            }
        }
    }
    throw ultimoError;
}

function mensajeErrorCamara(error) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        return 'Permiso de camara denegado. Abre el candado de la barra del navegador, permite la camara y presiona "Registrar y Activar Camara" otra vez.';
    }
    if (error.name === 'NotFoundError' || error.name === 'DeviceNotFoundError') {
        return 'No se detecto ninguna camara en tu equipo. Revisa que este conectada y habilitada en Windows.';
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        return 'La camara esta siendo usada por otra aplicacion. Cierra Zoom, Meet, Teams u otra app y vuelve a intentar.';
    }
    if (error.name === 'OverconstrainedError') {
        return 'La camara no acepta la configuracion solicitada. El sistema intento configuraciones compatibles, pero no pudo iniciar.';
    }
    return `No se pudo activar la camara: ${error.message}`;
}

function detenerCamara() {
    if (!streamCamara) {
        return;
    }
    streamCamara.getTracks().forEach(track => track.stop());
    streamCamara = null;
}

async function guardarAsistencia() {
    if (!estudianteActivo) {
        mostrarEstado('<i class="bi bi-exclamation-circle"></i> Primero registra un estudiante.', 'warning');
        return;
    }

    if (!streamCamara || video.readyState < 2) {
        mostrarEstado('<i class="bi bi-exclamation-circle"></i> La camara aun no esta lista. Vuelve a activar la camara.', 'warning');
        await activarCamara();
        return;
    }

    const boton = document.getElementById('btnCapturar');
    boton.disabled = true;
    mostrarEstado('<i class="bi bi-hourglass-split"></i> Validando rostro...', 'info');

    try {
        const imagenBase64 = capturarImagen();
        const validacion = await fetch('/validar_rostro', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imagenBase64 })
        });
        const resultado = await validacion.json();

        if (!resultado.exito) {
            mostrarEstado(`<i class="bi bi-x-circle"></i> ${resultado.mensaje}`, 'warning');
            return;
        }

        await registrarAsistencia(estudianteActivo.id);
    } catch (error) {
        mostrarEstado(`<i class="bi bi-exclamation-circle"></i> Error: ${error.message}`, 'danger');
    } finally {
        boton.disabled = !estudianteActivo || !streamCamara;
    }
}

function capturarImagen() {
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;

    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
}

async function registrarAsistencia(estudianteId) {
    const response = await fetch('/registrar_asistencia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estudiante_id: estudianteId })
    });
    const data = await response.json();

    if (data.exito) {
        mostrarEstado(`<i class="bi bi-check-circle"></i> ${data.mensaje}`, 'success');
        reproducirSonido();
        actualizarContador();
        return;
    }

    mostrarEstado(`<i class="bi bi-exclamation-circle"></i> ${data.mensaje}`, 'warning');
}

function limpiar() {
    estudianteActivo = null;
    document.getElementById('nombreEstudiante').value = '';
    document.getElementById('videoPlaceholder').classList.remove('d-none');
    detenerCamara();
    video.srcObject = null;
    actualizarEstudianteActivo();
    mostrarEstado('<i class="bi bi-info-circle"></i> Registro limpio. Ingresa un estudiante para iniciar nuevamente.', 'info');
}

function cargarCSV() {
    const archivo = document.getElementById('archivoCSV').files[0];

    if (!archivo) {
        alert('Selecciona un archivo CSV');
        return;
    }

    const formData = new FormData();
    formData.append('archivo', archivo);

    const boton = document.getElementById('btnCargarCSV');
    boton.disabled = true;
    boton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Cargando...';

    fetch('/cargar_estudiantes', {
        method: 'POST',
        body: formData
    })
    .then(response => response.json())
    .then(data => {
        alert(data.mensaje);
        if (data.exito) {
            modalCargar.hide();
            document.getElementById('archivoCSV').value = '';
        }
    })
    .catch(error => alert('Error: ' + error.message))
    .finally(() => {
        boton.disabled = false;
        boton.innerHTML = '<i class="bi bi-upload"></i> Cargar';
    });
}

function actualizarContador() {
    const hoy = new Date().toISOString().split('T')[0];

    fetch('/api/reporte?fecha=' + hoy)
    .then(response => response.json())
    .then(datos => {
        document.getElementById('contadorAsistencia').textContent = datos.length;
    })
    .catch(error => console.error('Error:', error));
}

function reproducirSonido() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) {
        return;
    }

    const audioContext = new AudioContext();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    oscillator.frequency.value = 800;
    oscillator.type = 'sine';
    gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);
    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + 0.5);
}
