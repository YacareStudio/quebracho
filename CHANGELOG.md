# CHANGELOG.md — Quebracho

Las mejoras pendientes están en `PROPUESTAS-MEJORAS.md`. Cuando una se completa, sale de ese archivo y se anota acá.

## [Unreleased]

### Security
- La CSP ya no permite `'unsafe-eval'`, conexiones `https:` arbitrarias ni imágenes remotas.
- El webview solo tiene los permisos que usa: se quitaron `updater:default` y `dialog:default`.
- Las operaciones de archivos rechazan rutas que salen del workspace a través de enlaces simbólicos.
- Borrar un enlace simbólico a una carpeta borra el enlace, no el contenido de la carpeta apuntada.
- Los comandos del agente solo operan sobre el workspace que abrió el backend.
- La raíz del workspace se registra antes de crear el watcher, así la contención de rutas funciona aunque el watcher falle.
- El agente no puede escribir dentro de `.git/` ni escribir o leer archivos de más de 1 MB.
- Crear archivos sensibles (`.env*`, `.quebracho/`, `.github/`, `.vscode/`, `.husky/`) requiere aprobación en el diff.
- Las escrituras del agente transmitidas en vivo ya no se guardan sin aprobación: son una vista previa y el disco se escribe recién al aceptar el diff.
- El prompt del agente trata el contenido de los archivos como datos y no como instrucciones.
- El Live Server no sirve archivos de fuera de su carpeta a través de enlaces simbólicos.
- DOMPurify (dependencia de Monaco) se fuerza a 3.5.1 por dos avisos nuevos de *bypass* de `SAFE_FOR_TEMPLATES`.

### Added
- Herramienta `editar_archivo` del agente para reemplazar un fragmento exacto sin reescribir el archivo entero.
- El agente conoce el sistema operativo, la shell y el separador de rutas.
- Notificaciones visibles para errores al abrir, guardar, crear, borrar o renombrar archivos, del watcher y del Live Server.
- Aviso claro al abrir archivos de más de 50 MB, binarios o no UTF-8, en lugar de congelar el editor.
- Aviso único cuando falta `typescript-language-server`, con el comando para instalarlo.
- Error boundaries por panel: un fallo en un panel ya no deja la ventana en blanco.
- Live Server: usa el primer puerto libre entre 5500 y 5510.
- Live Server: recarga la página automáticamente al guardar.
- Live Server: sirve `index.html` en subcarpetas.
- Botón "Abrir en el navegador" del Live Server en la barra de estado.
- Acción "Mostrar en el gestor de archivos" en el menú contextual del explorador.
- Los atajos se muestran con símbolos de macOS (⌘⇧) en macOS.
- Nombres accesibles (`aria-label`) en los botones de ícono y foco visible al navegar con teclado.
- Tests de frontend con vitest (stream router, protocolo, ediciones del agente, paridad de i18n, URIs del LSP, atajos).
- Tests de Rust para symlinks, lectura de archivos para el editor, rutas protegidas del agente y el Live Server por HTTP.
- CI en Linux, Windows y macOS, encendida en push y pull request, con `npm audit` y `cargo deny`.
- Dependabot para npm, Cargo y GitHub Actions.
- `.gitattributes` con finales de línea LF.

### Changed
- Dependencias npm actualizadas: Tauri API 2.13, CLI 2.13.1, plugin-dialog 2.9, Vite 8.4, Monaco 0.58, Tailwind 4.3.5, Zustand 5.1, lucide-react 1.91, plugin-react 6.3.
- Dependencias Rust actualizadas: Tauri 2.13.1, `notify` 9, `walkdir` 3, `tauri-plugin-opener` 2.7 (nuevo) y el resto del lockfile.
- Acciones de GitHub actualizadas a `checkout@v7` y `setup-node@v7`.
- Con `typescript-language-server` activo, el motor TS integrado de Monaco deja de dar autocompletado, hover y diagnósticos duplicados.
- El panel de base de datos, la configuración y la paleta de comandos se cargan bajo demanda.
- Perfil `release` de Rust con LTO, `codegen-units = 1` y símbolos eliminados.
- `npm run test` corre los tests de frontend y de Rust.
- Los informes de mantenimiento y el prompt del logo se movieron a `docs/`.
- Las propuestas de mejora quedaron unificadas en `PROPUESTAS-MEJORAS.md`.

### Fixed
- Pegar en la terminal fallaba en silencio por falta del permiso de portapapeles.
- La configuración de diagnósticos de Monaco no se aplicaba desde Monaco 0.55 (usaba el namespace deprecado `languages.typescript`).
- Los diagnósticos del LSP no aparecían en rutas con caracteres codificados distinto (por ejemplo, `(grupo)` o unidades de Windows).
- El Live Server rechazaba nombres con `:` o `\`, válidos en Linux y macOS.
- Abrir un archivo desde el diálogo en Windows mostraba la ruta completa como nombre de pestaña.
- Los errores del Live Server se mostraban como "error desconocido".
- La barra de estado ya no muestra una rama "main" ni una campana que no hacían nada.

## [0.0.1] — 2026-06-01
### Added
- Rebranding completo: Quebracho (producto) y Yacare Studio (institucional).
- Internacionalización (i18n) con español e inglés, selector de idioma en configuración, detección automática.
- Panel de configuración con selección de idioma persistente.
- Estructura de agentes SDD (Spec-Driven Development) y Engram (memoria persistente).
- .gitignore adaptado a stack Tauri + React/Vite + Rust.
- Documentación inicial de agentes (AGENTS.md).
- Menú superior completo con subitems en Archivo, Editar, Ver y Ayuda.
- Transformaciones de texto seleccionado (mayúsculas, minúsculas, snake_case, camelCase, kebab-case y PascalCase).
- Acción de Ayuda para buscar actualización de la app (flujo updater en Tauri).
- Documentación de updater y plantillas (`docs/updater/README.md`, `latest.template.json`).
- Workflow de release multi-plataforma en GitHub Actions (`release-tauri.yml`).
- Motor de temas visuales con presets `Forge Dark` y `Aura Dark` (inspirado en Aura Theme), aplicado a Monaco, UI y terminal integrada.
- Motor de íconos de explorador con tema `Material-like` (inspirado en Material Icon Theme) y tema `Classic`.
- Nuevas opciones en Configuración para seleccionar tema de color y tema de íconos, con persistencia en configuración local.
- Nuevos módulos de base para futura compatibilidad parcial con temas/íconos tipo VS Code (`app/theme/appearance.ts`, `app/theme/fileIcons.tsx`).

### Changed
- Compatibilidad de configuración con versiones previas (soporte forge-config.json legacy).
- Configuración de updater y estrategia de publicación de releases visibles (no draft).
- Bundling por plataforma para releases alpha (`nsis` en Windows; `appimage,deb,rpm` en Linux; `dmg` en macOS).
- Versionado alineado al primer lanzamiento `0.0.1`.
- Paleta Forge migrada a variables CSS para permitir theming runtime sin recompilar clases Tailwind.

### Fixed
- Nombrado de asset de logo y paths legacy.
- El botón de Cuenta ya no queda sin feedback: ahora muestra aviso de función no disponible.
- Se bloquea el menú contextual nativo del WebView al hacer clic derecho, manteniendo la UX interna.
- Correcciones de CI release: script `tauri` faltante, formato de `pubkey` updater y fallos de bundle en Windows MSI para prerelease.
