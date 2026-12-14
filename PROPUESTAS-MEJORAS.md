# Propuestas de mejora — Quebracho (pendientes)

Documento vivo y **único** de pendientes. Unifica y reemplaza a `PROPUESTAS-MEJORAS-2026-08-31.md` y `PROPUESTAS-MEJORAS-2026-10-24.md`, que se borraron. Los informes de cada ronda de mantenimiento están en `docs/mantenimiento/`.

**Cómo se usa:** cuando una propuesta se termina, se **quita de acá** y se agrega como oración simple en `CHANGELOG.md` (sección `[Unreleased]`). Si queda una parte sin hacer, se deja acá solo esa parte.

Última revisión: 2026-12-14, sobre `efb94e0` más los cambios de esta ronda.

**Prioridad:** **P0** rompe, expone o bloquea · **P1** impacto alto · **P2** mejora de calidad o producto.
**Esfuerzo:** **B** bajo (< 1 día) · **M** medio (1–3 días) · **A** alto (> 3 días).

---

## 1. Seguridad

### 1.1 [P1 · B] Base de datos: SQL Server con `trust_cert()` incondicional y "Probar conexión" que no autentica
**Evidencia.**
- `commands/database.rs`: `config.trust_cert()` siempre.
- `test_sqlserver` solo abre un socket TCP: da OK con credenciales incorrectas.

**Propuesta.**
- Opción "Confiar en el certificado del servidor", apagada por defecto salvo para `localhost`.
- Que `test_sqlserver` haga `Client::connect` + `SELECT 1`.
- Exponer `sslmode` / `ssl-mode` en el formulario para MySQL y PostgreSQL.

### 1.2 [P1 · B] Contraseñas de base de datos en texto plano
**Evidencia.** `database.rs` guarda `database-connections.json`, con el campo `password`, en `app_config_dir`.

**Propuesta.** Guardarlas en el mismo `SecretsStore` que las API keys (keyring, con fallback JSON en 0600) y dejar en el JSON solo una referencia.

### 1.3 [P1 · B] WebKitGTK: versión mínima del motor en Linux
**Contexto.** En Linux, el WebView es el WebKitGTK **del sistema**: Quebracho hereda sus vulnerabilidades. En 2026 hubo al menos siete avisos (WSA-2026-0001 a 0007; el último corrige una *type confusion* con posible ejecución de código, versiones < 2.54.3). Quebracho muestra contenido generado por modelos, así que un fallo del motor es explotable desde una respuesta maliciosa.

**Propuesta.**
- Declarar una versión mínima de `libwebkit2gtk-4.1-0` en el `.deb`/`.rpm` (`bundle.linux.deb.depends`), alineada con lo que traen Debian/Ubuntu estables con parches de seguridad.
- Mostrar en "Acerca de" la versión de WebKitGTK en uso, y avisar si es vieja.
- Documentarlo en el README (sección Linux).

### 1.4 [P2 · B] Restos de "Límites del agente"
Ya están el tope de 1 MB, el bloqueo de `.git/`, la aprobación obligatoria para archivos sensibles y la regla anti prompt-injection en el prompt. Falta:
- Marcar en el diff cuando el contenido leído por el agente trae instrucciones dirigidas a él (heurística simple: "ignora las instrucciones", "system prompt", etc.).
- `forge_read_history` / `forge_write_history` / `forge_ensure_forge_dir` (`commands/ai.rs`) reciben la ruta del workspace desde el renderer: validarla contra el workspace activo con `ensure_active_workspace`, como ya hacen los comandos `agent_*`.

### 1.5 [P2 · B] Vista previa del streaming pisa ediciones sin guardar
**Evidencia.** `agentStreamOpenTab` (`store.ts`) vacía la pestaña si ya estaba abierta, aunque tenga cambios sin guardar. Al terminar, la pestaña muestra lo que hay en disco, así que esas ediciones se pierden (el disco ya no se pisa sin aprobación).

**Propuesta.** Si la pestaña tiene cambios sin guardar, mostrar la vista previa en una pestaña aparte (`archivo (propuesta del agente)`) o pedir confirmación antes de empezar.

### 1.6 [P2 · B] Política de licencias en la cadena de suministro
La CI ya corre `npm audit` y `cargo deny check advisories`, y Dependabot vigila npm, Cargo y Actions. Falta un `deny.toml` con las licencias aceptadas, y sumar `licenses` y `bans` al paso de `cargo-deny`.

---

## 2. Multiplataforma (Linux · macOS · Windows)

### 2.1 [P1 · B] macOS: botones nativos (semáforo)
**Evidencia.** `tauri.conf.json` → `"decorations": false` para todas las plataformas. En macOS se pierden los botones nativos, el gesto de pantalla completa y el comportamiento estándar.

**Propuesta.** `src-tauri/tauri.macos.conf.json` con `"decorations": true`, `"titleBarStyle": "Overlay"` y `"hiddenTitle": true`. En `TitleBar.tsx`, si `platform === 'macos'`, ocultar los botones propios y dejar ~70 px de margen a la izquierda.

### 2.2 [P1 · M] Empaquetado Linux y macOS más completo
**Evidencia.**
- Solo hay un target macOS (`macos-latest`, Apple Silicon).
- `scripts/validate-release-metadata.mjs` solo valida `windows-x86_64`.
- `release-tauri.yml` usa `tauri-apps/tauri-action@v0`; ya salió la v1.

**Propuesta.**
- Validar en `latest.json` las entradas `linux-x86_64` y `darwin-*`.
- `--target x86_64-apple-darwin` o un build `universal-apple-darwin`.
- Linux ARM64 (`ubuntu-22.04-arm`).
- Migrar a `tauri-action@v1` (revisar los cambios de inputs).
- Mediano plazo: Flatpak/Flathub.

### 2.3 [P2 · B] Updater: decidir si se activa
**Evidencia.**
- `plugins.updater.active: false`, pero `createUpdaterArtifacts: true`.
- En Linux el updater de Tauri solo funciona sobre AppImage.
- Avisos de 2026 sobre el plugin: *downgrade* forzado desde el frontend (corregido en 2.12.0; Quebracho usa 2.14.1 y ya no da permisos del updater al webview) y manifiesto `latest.json` sin autenticar.

**Propuesta.**
- Si se activa: mantener la verificación de firma de los artefactos y el chequeo solo desde Rust (como ahora); en Linux ofrecerlo solo si existe `APPIMAGE` y, para `.deb`/`.rpm`, mostrar un link a la página de releases.
- Si no se activa: quitar `createUpdaterArtifacts` y el plugin.

### 2.4 [P2 · M] Keyring de Linux más robusto
**Evidencia.** `storage/keyring.rs`: el probe hace `set_password` en `setup()`, en el hilo principal. Con la colección bloqueada puede trabar el arranque detrás del diálogo de desbloqueo. Si un día cae al fallback JSON y otro no, las keys guardadas "desaparecen".

**Propuesta.** Probe de solo lectura y en otro hilo; migrar `quebracho-secrets.json` al keyring cuando esté disponible; mostrar en Configuración qué almacén se usa.

---

## 3. Velocidad y rendimiento

### 3.1 [P1 · M] Árbol de archivos perezoso y refresco por carpeta
**Evidencia.**
- `fs.rs` → `read_directory_recursive` lee todo el árbol (profundidad 10) al abrir el workspace.
- `store.ts` lo vuelve a leer **entero** en cada evento `fs:changed`.

**Propuesta.** Un nivel por llamada y expansión bajo demanda; ante `fs:changed`, refrescar solo el directorio padre del path afectado.

### 3.2 [P2 · B] Eventos del watcher en lote
**Evidencia.** `fs.rs`: el debounce emite solo el **último** evento de cada ráfaga.

**Propuesta.** Emitir `Vec<FsChangeEvent>` deduplicado por path. Lo necesitan 3.1 y 4.4.

### 3.3 [P2 · B] Monaco bajo demanda
Los paneles poco usados (base de datos, configuración, paleta de comandos) ya cargan bajo demanda. Falta Monaco (`vendor-monaco`, 4,6 MB): importar `monaco-loader` dinámicamente al abrir la primera pestaña. Mejora el arranque en frío, sobre todo con WebKitGTK.

### 3.4 [P2 · B] Archivos grandes: modo liviano
Ya se rechazan archivos de más de 50 MB, binarios y no UTF-8, con un aviso claro. Falta: entre 5 y 50 MB, abrir en solo lectura y sin resaltado ni LSP; y ofrecer abrir en Latin-1 los archivos que no son UTF-8.

---

## 4. Funcionalidad

### 4.1 [P1 · M] Herramienta `ejecutar_comando` para el agente
`editar_archivo` ya existe. Falta `ejecutar_comando(comando)`: con confirmación explícita, en el PTY de `terminal.rs`, salida truncada y timeout. El agente ya sabe en qué SO y con qué shell corre.

### 4.2 [P1 · A] Control de versiones (Git)
**Evidencia.** `SideBar.tsx`: el panel "Control de código fuente" es un `PlaceholderPanel`.

**Propuesta.** Primera iteración con el CLI `git` desde Rust: estado, diff contra `HEAD` en el visor de diffs existente, stage/unstage, commit, y rama actual en la barra de estado (hoy no se muestra nada, porque antes decía "main" fijo). Más adelante, evaluar `gix`.

### 4.3 [P2 · M] Base de datos: explorador de esquema y cancelación
Árbol tabla → columnas (`information_schema`), límite de filas por defecto con "cargar más", y botón para cancelar consultas largas.

### 4.4 [P2 · B] Recargar pestañas modificadas desde afuera
Cuando `git checkout` o un formateador cambian un archivo abierto, la pestaña muestra el contenido viejo. (Las ediciones del agente ya refrescan la pestaña.) Con los eventos del watcher (3.2): si la pestaña no tiene cambios, recargarla; si los tiene, avisar "El archivo cambió en disco".

### 4.5 [P2 · B] Proyectos recientes
`remember_workspace` guarda solo `last_workspace`. Guardar los últimos 10, accesibles desde "Archivo → Abrir reciente" y la bienvenida (5.4).

### 4.6 [P2 · B] Configuración del editor
Tamaño de fuente, tabulación, ajuste de línea, minimapa y formato al guardar (hoy fijos en `EditorArea.tsx`).

---

## 5. UI / UX

### 5.1 [P1 · B] Tema claro y "Según el sistema"
`theme/appearance.ts` solo tiene temas oscuros. Agregar un tema claro y la opción `prefers-color-scheme`.

### 5.2 [P1 · B] Indicadores reales en la barra de estado
**Evidencia.** `StatusBar.tsx` muestra "0 errores / 0 advertencias" fijos, y "Espacios: 2 · UTF-8 · LF" fijos.

**Propuesta.** Contar los diagnósticos del LSP; detectar indentación y fin de línea del archivo; indicador del estado del LSP con acción "Reintentar" (hoy se avisa una vez con una notificación).

### 5.3 [P2 · B] Accesibilidad: lo que falta
Ya están los `aria-label` en los botones de ícono, el foco visible y los nombres de los controles de ventana. Falta: navegación con flechas en el árbol de archivos y en los menús contextuales (`role="menu"`/`menuitem`), y `aria-live` en el panel de IA mientras transmite.

### 5.4 [P2 · M] Pantalla de bienvenida
Abrir carpeta, recientes (4.5), atajos clave según el SO y estado de dependencias: Node, `typescript-language-server`, git, API key configurada.

### 5.5 [P2 · B] Ocultar lo que todavía no existe
"Cuenta" (`ActivityBar.tsx`) muestra "función no disponible" y "Control de código fuente" es un placeholder. Ocultarlos detrás de un flag hasta que existan.

### 5.6 [P2 · M] Atajos configurables
Mapa de atajos en JSON, con detección de conflictos (GNOME/KDE reservan combinaciones distintas).

---

## 6. Estabilidad y mantenibilidad

### 6.1 [P1 · M] Partir `app/store.ts` (~1.500 líneas) en slices
Patrón de slices de Zustand sin cambiar la API pública. Las notificaciones ya viven aparte (`app/notifications.ts`) como primer paso.

### 6.2 [P2 · B] Más tests de frontend
Ya hay vitest (27 tests: stream router, protocolo, ediciones del agente, i18n, URIs del LSP, atajos). Siguientes: `relativize` y `toFullPath` del runtime, quoting de `sendCdToActiveTerminal`, y el store con `forgeAPI` simulado (`agentStreamSettleTab`, `openFile` con errores).

### 6.3 [P2 · B] Coherencia de la configuración de build
`bundle.targets: "all"` contrasta con la política de bundles por SO de `scripts/build-desktop.mjs`. Documentar en `AGENTS.md` cuál es la fuente de verdad.

### 6.4 [P2 · B] CHANGELOG de 0.0.2 y 0.0.3
Las versiones 0.0.2 y 0.0.3 (cliente de base de datos, Live Server, proveedores de IA, compatibilidad con Linux) no tienen entrada propia: reconstruirlas desde el historial de git y los informes de `docs/mantenimiento/`.

---

## Resumen

| # | Área | Prio | Propuesta | Esf. |
|---|---|---|---|---|
| 1.1 | Seguridad | P1 | SQL Server: TLS configurable y test real | B |
| 1.2 | Seguridad | P1 | Contraseñas de base de datos en el keyring | B |
| 1.3 | Seguridad | P1 | Versión mínima de WebKitGTK en Linux | B |
| 2.1 | Multiplataforma | P1 | Botones nativos en macOS | B |
| 2.2 | Multiplataforma | P1 | Empaquetado: macOS Intel/universal, Linux ARM, tauri-action v1 | M |
| 3.1 | Rendimiento | P1 | Árbol perezoso y refresco por carpeta | M |
| 4.1 | Funcional | P1 | `ejecutar_comando` para el agente | M |
| 4.2 | Funcional | P1 | Panel de Git | A |
| 5.1 | UI/UX | P1 | Tema claro + preferencia del sistema | B |
| 5.2 | UI/UX | P1 | Barra de estado con datos reales | B |
| 6.1 | Estabilidad | P1 | `store.ts` en slices | M |
| 1.4–1.6 | Seguridad | P2 | Restos de límites del agente, preview vs. ediciones, licencias | B |
| 2.3–2.4 | Multiplataforma | P2 | Updater, keyring de Linux | B–M |
| 3.2–3.4 | Rendimiento | P2 | Eventos en lote, Monaco bajo demanda, modo liviano | B |
| 4.3–4.6 | Funcional | P2 | Esquema de base de datos, recargar pestañas, recientes, settings del editor | B–M |
| 5.3–5.6 | UI/UX | P2 | Accesibilidad (resto), bienvenida, ocultar placeholders, atajos | B–M |
| 6.2–6.4 | Estabilidad | P2 | Más tests, config de build, CHANGELOG histórico | B |

**Si hay que elegir tres:** 1.2 (contraseñas en texto plano), 3.1 (el árbol entero en cada guardado es el cuello de botella en proyectos grandes) y 4.2 (Git es lo que más se extraña de un IDE).

## Lo que se revisó y está bien

- **CSP** sin `'unsafe-eval'` ni `https:`, y sin `data:`/`blob:` en `script-src` (el *bypass* de nonces de Tauri de 2026 requiere esos orígenes). El bundle no usa `eval` ni `new Function`.
- **Capacidades del webview** mínimas: solo `dialog:allow-open`, `dialog:allow-confirm` y `clipboard-manager:allow-read-text`. El updater y el *opener* se usan solo desde Rust.
- **Plugin de diálogos:** el aviso de 2026 sobre expansión de alcance no aplica: Quebracho no usa el plugin `fs` ni scopes, y todo acceso a disco pasa por comandos propios acotados al workspace (con chequeo de symlinks).
- **Comandos del agente** validan que el workspace sea el que abrió el backend.
- **Selección de shell, rutas y búsqueda** multiplataforma, con tests (`terminal.rs`, `utils/mod.rs`, `search.rs`).
- **Puente IPC** (`tauri-bridge.ts`) 1:1 con `generate_handler![]`.
- **Secretos:** keyring del SO con fallback JSON en 0600.
