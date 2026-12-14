/**
 * Pure helpers for the agent's `editar_archivo` tool (search/replace edit).
 * Kept free of store/IPC imports so they are unit-testable.
 */

export type SearchReplaceResult =
  | { ok: true; content: string }
  | { ok: false; error: string };

/**
 * Replace exactly one occurrence of `search` in `content`.
 *
 * The match must be unique so the model cannot silently edit the wrong spot.
 * Line endings are tolerated: a `\n` search also matches a CRLF file, and the
 * replacement keeps the file's line-ending style.
 */
export function applySearchReplace(content: string, search: string, replace: string): SearchReplaceResult {
  if (!search) return { ok: false, error: 'Falta argumento "buscar" (texto exacto a reemplazar).' };

  const crlf = content.includes('\r\n');
  const haystack = crlf ? content.replace(/\r\n/g, '\n') : content;
  const needle = search.replace(/\r\n/g, '\n');
  const replacement = replace.replace(/\r\n/g, '\n');

  const first = haystack.indexOf(needle);
  if (first === -1) {
    return {
      ok: false,
      error: 'No se encontró el texto de "buscar" en el archivo. Leé el archivo de nuevo y copiá el fragmento exacto.',
    };
  }
  if (haystack.indexOf(needle, first + needle.length) !== -1) {
    return {
      ok: false,
      error: 'El texto de "buscar" aparece más de una vez. Incluí más líneas de contexto para que sea único.',
    };
  }

  const out = haystack.slice(0, first) + replacement + haystack.slice(first + needle.length);
  return { ok: true, content: crlf ? out.replace(/\n/g, '\r\n') : out };
}

/** New files here also need explicit approval: secrets (`.env*`), the
 *  agent's own state (`.quebracho/`), CI workflows and editor/VCS hooks are
 *  classic prompt-injection targets. (`.git/` is refused by the backend.) */
export function isSensitivePath(ruta: string): boolean {
  const parts = ruta.replace(/\\/g, '/').split('/').filter(Boolean);
  const name = parts[parts.length - 1] ?? '';
  return (
    /^\.env(\..*)?$/i.test(name) ||
    parts.some((p) => ['.quebracho', '.github', '.vscode', '.husky', '.git'].includes(p.toLowerCase()))
  );
}
