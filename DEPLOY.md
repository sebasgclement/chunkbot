# ChunkBOT — Guía de deploy en VM

> Tiempo estimado: 15-20 minutos desde cero.

---

## Requisitos de la VM

- Ubuntu 22.04 / Debian 12 (o similar)
- 4 GB RAM mínimo (8 GB recomendado para modelos de 7B)
- 20 GB de disco libre para los modelos de Ollama
- Acceso a internet para descargar imágenes y modelos
- Puerto **3000** habilitado en el firewall de la VM

---

## 1. Instalar Docker y Docker Compose

```bash
# Actualizar paquetes
sudo apt update && sudo apt upgrade -y

# Instalar dependencias
sudo apt install -y ca-certificates curl gnupg

# Agregar la clave GPG oficial de Docker
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

# Agregar el repositorio de Docker
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] \
  https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# Instalar Docker
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin

# Permitir usar Docker sin sudo (requiere cerrar sesión y volver a entrar)
sudo usermod -aG docker $USER
```

Verificar instalación:
```bash
docker --version
docker compose version
```

---

## 2. Copiar el proyecto a la VM

**Opción A — desde tu máquina con SCP:**
```bash
scp -r ./chunkBOT usuario@ip-de-la-vm:/home/usuario/chunkbot
```

**Opción B — desde GitHub (si lo subiste a un repo):**
```bash
git clone https://github.com/tu-usuario/chunkbot.git
cd chunkbot
```

**Opción C — ZIP manual:**
Comprimí la carpeta del proyecto, copiala a la VM y descomprimí.

---

## 3. Levantar los servicios

```bash
cd chunkbot

# Construir la imagen y levantar todo en segundo plano
docker compose up -d --build
```

Esto:
1. Construye la app React (puede tardar 1-2 minutos la primera vez)
2. Descarga la imagen de Ollama (~1 GB)
3. Levanta nginx sirviendo la app en el puerto 3000
4. Levanta Ollama escuchando internamente

Verificar que están corriendo:
```bash
docker compose ps
```

---

## 4. Descargar modelos de Ollama

Los modelos se descargan una sola vez y quedan guardados en un volumen Docker.

```bash
# Modelo recomendado para documentos (buena calidad, 4 GB)
docker compose exec ollama ollama pull qwen2.5:7b

# Alternativa más liviana (2 GB, más rápido)
docker compose exec ollama ollama pull llama3.2

# Ver modelos descargados
docker compose exec ollama ollama list
```

---

## 5. Acceder a la app

Abrí en el navegador:
```
http://ip-de-la-vm:3000
```

En la app, seleccioná **Ollama** como motor → elegí el modelo descargado → subí un documento → Generar.

---

## Comandos de mantenimiento

```bash
# Ver logs en tiempo real
docker compose logs -f

# Reiniciar los servicios
docker compose restart

# Detener todo
docker compose down

# Actualizar la app (después de cambios en el código)
docker compose up -d --build

# Ver cuánto espacio usan los modelos
docker volume inspect chunkbot_ollama_data
```

---

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| La app no carga | Puerto 3000 cerrado | Abrir el puerto en el firewall de la VM |
| Ollama responde muy lento | Sin GPU, modelo grande en CPU | Usar `llama3.2` en vez de `qwen2.5:7b` |
| Error "model not found" | Modelo no descargado | Correr `docker compose exec ollama ollama pull nombre-modelo` |
| Error de memoria | RAM insuficiente | Usar un modelo más chico o agregar swap |

### Agregar swap si hay poca RAM

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

---

## Arrancar automáticamente con el sistema

Docker ya tiene `restart: unless-stopped` configurado en el compose.
Para que Docker mismo arranque con el sistema:

```bash
sudo systemctl enable docker
```
