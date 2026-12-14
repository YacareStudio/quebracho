import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, describePlatform, parseAssistantTurn } from '../ai/protocol';

describe('parseAssistantTurn', () => {
  it('extracts several tool calls and keeps the narration', () => {
    const raw =
      'Voy a leer.\n<tool>{"name":"leer_archivo","args":{"ruta":"a.ts"}}</tool>\n' +
      '<tool>{"name":"listar_carpeta","args":{"ruta":"src"}}</tool>';
    const turn = parseAssistantTurn(raw);
    expect(turn.visibleText).toBe('Voy a leer.');
    expect(turn.toolCalls.map((t) => t.name)).toEqual(['leer_archivo', 'listar_carpeta']);
    expect(turn.toolCalls[0].args).toEqual({ ruta: 'a.ts' });
    expect(turn.errors).toEqual([]);
  });

  it('reports invalid JSON and blocks without a name', () => {
    const turn = parseAssistantTurn('<tool>{no json}</tool><tool>{"args":{}}</tool>texto');
    expect(turn.toolCalls).toEqual([]);
    expect(turn.errors).toHaveLength(2);
    expect(turn.visibleText).toBe('texto');
  });

  it('accepts "arguments" as an alias of "args"', () => {
    const turn = parseAssistantTurn('<tool>{"name":"x","arguments":{"a":1}}</tool>');
    expect(turn.toolCalls[0].args).toEqual({ a: 1 });
  });
});

describe('buildSystemPrompt', () => {
  it('tells the agent which OS it runs on and offers editar_archivo', () => {
    const prompt = buildSystemPrompt({
      workspacePath: '/home/u/proj',
      platform: 'linux',
      projectMd: null,
      contextDescription: 'ninguno',
      contextBody: '',
    });
    expect(prompt).toContain(describePlatform('linux'));
    expect(prompt).toContain('editar_archivo(ruta, buscar, reemplazar)');
  });

  it('describes each platform', () => {
    expect(describePlatform('windows')).toMatch(/Windows/);
    expect(describePlatform('macos')).toMatch(/macOS/);
    expect(describePlatform('linux')).toMatch(/Linux/);
  });
});

import { formatShortcut } from '../platform';

describe('formatShortcut', () => {
  it('uses native symbols on macOS only', () => {
    expect(formatShortcut('Ctrl+Shift+P', 'macos')).toBe('⌘⇧P');
    expect(formatShortcut('Ctrl+K Ctrl+O', 'macos')).toBe('⌘K ⌘O');
    expect(formatShortcut('Ctrl+Shift+P', 'linux')).toBe('Ctrl+Shift+P');
    expect(formatShortcut('Ctrl+Enter', 'windows')).toBe('Ctrl+Enter');
  });
});
