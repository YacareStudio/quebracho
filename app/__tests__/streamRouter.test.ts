import { describe, expect, it } from 'vitest';
import { AssistantStreamRouter } from '../ai/streamRouter';

/** Feed `raw` to a router in chunks of `size` and collect what it emits. */
function run(raw: string, size = raw.length) {
  const visible: string[] = [];
  const files = new Map<string, string>();
  const ended: string[] = [];
  const router = new AssistantStreamRouter({
    onVisibleText: (t) => visible.push(t),
    onWriteStart: (ruta) => files.set(ruta, ''),
    onWriteChunk: (ruta, chunk) => files.set(ruta, (files.get(ruta) ?? '') + chunk),
    onWriteEnd: (ruta) => ended.push(ruta),
  });
  for (let i = 0; i < raw.length; i += size) router.push(raw.slice(i, i + size));
  router.finish();
  return { visible: visible.join(''), files, ended };
}

const tool = (ruta: string, contenido: string) =>
  `<tool>${JSON.stringify({ name: 'escribir_archivo', args: { ruta, contenido } })}</tool>`;

describe('AssistantStreamRouter', () => {
  it('separates narration from file content', () => {
    const out = run(`Creo el archivo.\n${tool('a.txt', 'hola')}\nListo.`);
    expect(out.visible).toBe('Creo el archivo.\n\nListo.');
    expect(out.files.get('a.txt')).toBe('hola');
    expect(out.ended).toEqual(['a.txt']);
  });

  it('decodes JSON escapes, including \\uXXXX and surrogate pairs', () => {
    const content = 'línea 1\n\t"comillas" \\ barra\nemoji 😀 y ñ';
    for (const size of [1, 2, 3, 7, 1000]) {
      const out = run(tool('x.ts', content), size);
      expect(out.files.get('x.ts'), `chunk size ${size}`).toBe(content);
    }
  });

  it('decodes escapes split across chunks one character at a time', () => {
    // JSON.stringify keeps ñ raw; force \u escapes to exercise the hex path.
    const json = tool('u.txt', 'ñ😀').replace('ñ', '\\u00f1').replace('😀', '\\ud83d\\ude00');
    const out = run(json, 1);
    expect(out.files.get('u.txt')).toBe('ñ😀');
  });

  it('does not leak a <tool> marker split between chunks into narration', () => {
    const out = run(`Hola ${tool('b.txt', 'x')}`, 3);
    expect(out.visible).toBe('Hola ');
    expect(out.visible).not.toContain('<');
  });
});
