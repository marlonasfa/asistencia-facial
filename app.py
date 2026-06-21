from datetime import datetime
import base64
import csv
import os
import sqlite3

import cv2
from flask import Flask, jsonify, render_template, request
import numpy as np


app = Flask(__name__)
DB_PATH = "asistencia.db"


def conectar_db():
    return sqlite3.connect(DB_PATH)


def init_db():
    """Inicializa y migra la base de datos sin borrar datos existentes."""
    conexion = conectar_db()
    cursor = conexion.cursor()

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS estudiantes(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nombre TEXT UNIQUE NOT NULL,
        fecha_registro TEXT
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS asistencia(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        estudiante_id INTEGER,
        nombre TEXT NOT NULL,
        fecha TEXT NOT NULL,
        hora TEXT NOT NULL,
        FOREIGN KEY(estudiante_id) REFERENCES estudiantes(id)
    )
    """)

    cursor.execute("PRAGMA table_info(asistencia)")
    columnas_asistencia = [columna[1] for columna in cursor.fetchall()]
    if "estudiante_id" not in columnas_asistencia:
        cursor.execute("ALTER TABLE asistencia ADD COLUMN estudiante_id INTEGER")

    conexion.commit()
    conexion.close()


init_db()


def detectar_rostro(imagen_base64):
    """Detecta si hay al menos un rostro en una imagen base64."""
    try:
        if not imagen_base64 or "," not in imagen_base64:
            return False, []

        imagen_data = imagen_base64.split(",", 1)[1]
        img_bytes = base64.b64decode(imagen_data)
        nparr = np.frombuffer(img_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        if img is None:
            return False, []

        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        face_cascade = cv2.CascadeClassifier(cascade_path)
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        rostros = face_cascade.detectMultiScale(gray, 1.3, 5)

        return len(rostros) > 0, rostros
    except Exception as exc:
        print(f"Error en deteccion: {exc}")
        return False, []


def cargar_estudiantes_csv(archivo_path):
    """Carga estudiantes desde un CSV con columna nombre."""
    try:
        conexion = conectar_db()
        cursor = conexion.cursor()

        with open(archivo_path, "r", encoding="utf-8") as archivo:
            reader = csv.DictReader(archivo)
            for row in reader:
                nombre = normalizar_nombre(row.get("nombre", ""))
                if nombre:
                    fecha = datetime.now().strftime("%Y-%m-%d")
                    cursor.execute("""
                    INSERT OR IGNORE INTO estudiantes(nombre, fecha_registro)
                    VALUES(?, ?)
                    """, (nombre, fecha))

        conexion.commit()
        conexion.close()
        return True
    except Exception as exc:
        print(f"Error cargando CSV: {exc}")
        return False


def normalizar_nombre(nombre):
    return " ".join((nombre or "").strip().split())


def obtener_estudiantes():
    conexion = conectar_db()
    cursor = conexion.cursor()
    cursor.execute("SELECT id, nombre FROM estudiantes ORDER BY nombre")
    datos = cursor.fetchall()
    conexion.close()
    return datos


def registrar_estudiante(nombre):
    nombre = normalizar_nombre(nombre)
    if len(nombre) < 3:
        return None, "Ingresa un nombre valido"

    conexion = conectar_db()
    cursor = conexion.cursor()
    fecha = datetime.now().strftime("%Y-%m-%d")

    cursor.execute("""
    INSERT OR IGNORE INTO estudiantes(nombre, fecha_registro)
    VALUES(?, ?)
    """, (nombre, fecha))
    fue_insertado = cursor.rowcount > 0
    conexion.commit()

    cursor.execute("SELECT id, nombre FROM estudiantes WHERE nombre = ?", (nombre,))
    resultado = cursor.fetchone()
    conexion.close()

    if not resultado:
        return None, "No se pudo registrar el estudiante"

    mensaje = "Estudiante registrado" if fue_insertado else "Estudiante encontrado"
    return {"id": resultado[0], "nombre": resultado[1]}, f"{mensaje}: {resultado[1]}"


@app.route("/", methods=["GET"])
def inicio():
    return render_template("index.html")


@app.route("/api/estudiantes", methods=["GET"])
def api_estudiantes():
    estudiantes = obtener_estudiantes()
    return jsonify([{"id": estudiante[0], "nombre": estudiante[1]} for estudiante in estudiantes])


@app.route("/api/registrar_estudiante", methods=["POST"])
def api_registrar_estudiante():
    try:
        data = request.get_json() or {}
        estudiante, mensaje = registrar_estudiante(data.get("nombre", ""))

        if not estudiante:
            return jsonify({"exito": False, "mensaje": mensaje}), 400

        return jsonify({"exito": True, "mensaje": mensaje, "estudiante": estudiante})
    except Exception as exc:
        return jsonify({"exito": False, "mensaje": f"Error: {exc}"}), 500


@app.route("/validar_rostro", methods=["POST"])
def validar_rostro():
    try:
        data = request.get_json() or {}
        hay_rostro, rostros = detectar_rostro(data.get("image"))

        if hay_rostro:
            return jsonify({
                "exito": True,
                "mensaje": f"Rostro detectado ({len(rostros)} rostro(s))",
                "rostros_encontrados": len(rostros),
            })

        return jsonify({
            "exito": False,
            "mensaje": "No se detecto rostro. Acercate a la camara",
        })
    except Exception as exc:
        return jsonify({"exito": False, "mensaje": f"Error: {exc}"})


@app.route("/registrar_asistencia", methods=["POST"])
def registrar_asistencia():
    try:
        data = request.get_json() or {}
        estudiante_id = data.get("estudiante_id")

        if not estudiante_id:
            return jsonify({"exito": False, "mensaje": "ID de estudiante requerido"})

        conexion = conectar_db()
        cursor = conexion.cursor()
        cursor.execute("SELECT nombre FROM estudiantes WHERE id = ?", (estudiante_id,))
        resultado = cursor.fetchone()

        if not resultado:
            conexion.close()
            return jsonify({"exito": False, "mensaje": "Estudiante no encontrado"})

        nombre = resultado[0]
        fecha = datetime.now().strftime("%Y-%m-%d")
        hora = datetime.now().strftime("%H:%M:%S")

        cursor.execute("""
        SELECT id FROM asistencia
        WHERE fecha = ? AND (estudiante_id = ? OR nombre = ?)
        """, (fecha, estudiante_id, nombre))

        if cursor.fetchone():
            conexion.close()
            return jsonify({"exito": False, "mensaje": f"{nombre} ya fue registrado hoy"})

        cursor.execute("""
        INSERT INTO asistencia(estudiante_id, nombre, fecha, hora)
        VALUES(?, ?, ?, ?)
        """, (estudiante_id, nombre, fecha, hora))

        conexion.commit()
        conexion.close()

        return jsonify({
            "exito": True,
            "mensaje": f"Asistencia registrada para {nombre}",
        })
    except Exception as exc:
        return jsonify({"exito": False, "mensaje": f"Error: {exc}"})


@app.route("/reporte")
def reporte():
    conexion = conectar_db()
    cursor = conexion.cursor()
    fecha_filtro = request.args.get("fecha", datetime.now().strftime("%Y-%m-%d"))

    cursor.execute("""
    SELECT id, nombre, fecha, hora
    FROM asistencia
    WHERE fecha = ?
    ORDER BY hora
    """, (fecha_filtro,))

    datos = cursor.fetchall()
    conexion.close()
    return render_template("reporte.html", datos=datos, fecha_filtro=fecha_filtro)


@app.route("/api/reporte")
def api_reporte():
    fecha_filtro = request.args.get("fecha", datetime.now().strftime("%Y-%m-%d"))
    conexion = conectar_db()
    cursor = conexion.cursor()
    cursor.execute("""
    SELECT nombre, fecha, hora
    FROM asistencia
    WHERE fecha = ?
    ORDER BY hora
    """, (fecha_filtro,))

    datos = cursor.fetchall()
    conexion.close()
    return jsonify([
        {"nombre": dato[0], "fecha": dato[1], "hora": dato[2]}
        for dato in datos
    ])


@app.route("/cargar_estudiantes", methods=["POST"])
def cargar_estudiantes():
    try:
        if "archivo" not in request.files:
            return jsonify({"exito": False, "mensaje": "No se envio archivo"})

        archivo = request.files["archivo"]
        if archivo.filename == "":
            return jsonify({"exito": False, "mensaje": "Nombre de archivo vacio"})

        ruta_temp = "temp_estudiantes.csv"
        archivo.save(ruta_temp)
        exito = cargar_estudiantes_csv(ruta_temp)

        if os.path.exists(ruta_temp):
            os.remove(ruta_temp)

        if exito:
            return jsonify({"exito": True, "mensaje": "Estudiantes cargados correctamente"})
        return jsonify({"exito": False, "mensaje": "Error al procesar CSV"})
    except Exception as exc:
        return jsonify({"exito": False, "mensaje": f"Error: {exc}"})


if __name__ == "__main__":
    app.run(debug=True)
