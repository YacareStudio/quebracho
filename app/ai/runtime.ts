/**
 * Agent runtime — owns the user-message → tool-execution → response loop.
 *
 * The runtime runs entirely in the renderer (it talks to the main process
 * via the `window.forgeAPI.ai` and `.agent` namespaces). It is invoked
 * from the AI panel input area.
 */

import { useStore } from '../store';
import { platform } from '../platform';
import {
  AIMessage,
  AIToolCall,
  ChatRole,
  PendingDiff,
  ProviderId,
} from '../types';
import {
  buildInitSystemPrompt,
  buildSystemPrompt,
  parseAssistantTurn,
  ParsedToolCall,
} from './protocol';
import { AssistantStreamRouter } from './streamRouter';
import { t } from '../i18n';
import { errorMessage } from '../notifications';
import { applySearchReplace, isSensitivePath } from './edits';

const MAX_STEPS = 20;

function uiText(key: string, vars?: Record<string, string | number>): string {
  const language = useStore.getState().uiLanguage;
  return t(language, key, vars);
}

/** Generate a short id for messages / streams. */
function makeId(prefix = 'm'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Convert an absolute path to a workspace-relative one when possible. */
function relativize(workspacePath: string | null, full: string): string {
  if (!workspacePath) return full;
  if (full === workspacePath) return '.';
  const ws = workspacePath.endsWith('/') || workspacePath.endsWith('\\') ? workspacePath : workspacePath + (workspacePath.includes('\\') && !workspacePath.includes('/') ? '\\' : '/');
  return full.startsWith(ws) ? full.slice(ws.length) : full;
}

/**
 * Stream a single assistant turn. Returns the raw assistant text once the
 * stream completes (or the stream errors).
 */
async function streamSingleTurn(args: {
  provider: ProviderId;
  model: string;
  chatMessages: ChatRole[];
  assistantMessageId: string;
  onDelta: (text: string) => void;
}): Promise<{ raw: string; error?: string }> {
  return new Promise((resolve) => {
    const streamId = makeId('s');
    let collected = '';
    let resolved = false;

    const disposable = window.forgeAPI.ai.onStream(
      streamId,
      (event, data) => {
        if (event === 'delta') {
          collected += String(data);
          args.onDelta(String(data));
        } else if (event === 'done') {
          if (!resolved) {
            resolved = true;
            disposable.dispose();
            resolve({ raw: collected });
          }
        } else if (event === 'error') {
          if (!resolved) {
            resolved = true;
            disposable.dispose();
            resolve({ raw: collected, error: String(data) });
          }
        }
      },
    );

    console.debug(
      '[quebracho:ai] runtime → chatStream provider=%s model=%s messages=%d',
      args.provider,
      args.model,
      args.chatMessages.length,
    );
    window.forgeAPI.ai
      .chatStream({
        streamId,
        provider: args.provider,
        model: args.model,
        messages: args.chatMessages,
      })
      .catch((err: Error) => {
        if (!resolved) {
          resolved = true;
          disposable.dispose();
          resolve({ raw: collected, error: err.message });
        }
      });
  });
}

/** Translate a parsed tool call into the user-facing status label. */
function statusLabelFor(toolCall: ParsedToolCall): string {
  switch (toolCall.name) {
    case 'leer_archivo':
      return uiText('aiPanel.runtimeToolReadFile', { path: toolCall.args.ruta || '' });
    case 'escribir_archivo':
    case 'editar_archivo':
      return uiText('aiPanel.runtimeToolWriteFile', { path: toolCall.args.ruta || '' });
    case 'listar_carpeta':
      return uiText('aiPanel.runtimeToolListFolder', { path: toolCall.args.ruta || '.' });
    case 'buscar_en_proyecto':
      return uiText('aiPanel.runtimeToolSearchProject', { text: toolCall.args.texto || '' });
    default:
      return uiText('aiPanel.runtimeToolRun', { tool: toolCall.name });
  }
}

/** Execute a single tool call. Returns a stringified result + UI metadata. */
async function executeTool(
  workspacePath: string,
  toolCall: ParsedToolCall,
): Promise<{ result: string; paths?: string[]; rejected?: boolean; error?: string }> {
  const api = window.forgeAPI.agent;

  try {
    switch (toolCall.name) {
      case 'leer_archivo': {
        const ruta = String(toolCall.args.ruta || '');
        if (!ruta) throw new Error('Falta argumento "ruta".');
        const r = await api.leerArchivo(workspacePath, ruta);
        return {
          result: `Contenido de ${ruta} (${r.bytes} bytes):\n${r.content}`,
          paths: [r.path],
        };
      }

      case 'escribir_archivo': {
        const ruta = String(toolCall.args.ruta || '');
        const contenido = String(toolCall.args.contenido ?? '');
        if (!ruta) throw new Error('Falta argumento "ruta".');

        const exists = await api.fileExists(workspacePath, ruta);
        // Existing files, and new files in sensitive places (secrets, agent
        // state, CI, hooks), need the user's approval through the diff view.
        if (exists || isSensitivePath(ruta)) {
          const before = exists ? ((await api.readFileSafe(workspacePath, ruta)) ?? '') : '';
          const accepted = await requestDiffDecision({
            before,
            after: contenido,
            ruta,
            workspacePath,
          });
          if (!accepted) {
            return {
              result: `El usuario RECHAZÓ los cambios en ${ruta}. No se modificó el archivo.`,
              paths: [],
              rejected: true,
            };
          }
        }
        const r = await api.escribirArchivo(workspacePath, ruta, contenido);
        return {
          result: r.existed
            ? `Archivo ${ruta} actualizado (${r.bytes} bytes).`
            : `Archivo ${ruta} creado (${r.bytes} bytes).`,
          paths: [r.path],
        };
      }

      case 'editar_archivo': {
        const ruta = String(toolCall.args.ruta || '');
        const buscar = String(toolCall.args.buscar ?? '');
        const reemplazar = String(toolCall.args.reemplazar ?? '');
        if (!ruta) throw new Error('Falta argumento "ruta".');
        const before = await api.readFileSafe(workspacePath, ruta);
        if (before === null) {
          throw new Error(`No existe ${ruta} (o supera 1 MB). Para crearlo usá escribir_archivo.`);
        }
        const edit = applySearchReplace(before, buscar, reemplazar);
        if (!edit.ok) throw new Error(edit.error);
        const accepted = await requestDiffDecision({
          before,
          after: edit.content,
          ruta,
          workspacePath,
        });
        if (!accepted) {
          return {
            result: `El usuario RECHAZÓ los cambios en ${ruta}. No se modificó el archivo.`,
            paths: [],
            rejected: true,
          };
        }
        const r = await api.escribirArchivo(workspacePath, ruta, edit.content);
        await refreshOpenTabFromDisk(workspacePath, ruta);
        return { result: `Archivo ${ruta} editado (${r.bytes} bytes).`, paths: [r.path] };
      }

      case 'listar_carpeta': {
        const ruta = String(toolCall.args.ruta || '.');
        const r = await api.listarCarpeta(workspacePath, ruta);
        const lines = r.entries.map(
          (e) => `${e.type === 'directory' ? '[D]' : '   '} ${e.name}`,
        );
        return {
          result: `Contenido de ${ruta}:\n${lines.join('\n')}`,
        };
      }

      case 'buscar_en_proyecto': {
        const texto = String(toolCall.args.texto || '');
        if (!texto) throw new Error('Falta argumento "texto".');
        const r = await api.buscarEnProyecto(workspacePath, texto);
        const lines = r.matches.map(
          (m) => `${m.path}:${m.line}  ${m.preview}`,
        );
        const suffix = r.truncated ? '\n(resultados truncados, hay más coincidencias)' : '';
        return {
          result:
            r.matches.length === 0
              ? `Sin coincidencias para "${texto}".`
              : `Resultados para "${texto}":\n${lines.join('\n')}${suffix}`,
        };
      }

      default:
        return {
          result: `Herramienta desconocida: ${toolCall.name}. Las disponibles son: leer_archivo, escribir_archivo, editar_archivo, listar_carpeta, buscar_en_proyecto.`,
          error: 'unknown_tool',
        };
    }
  } catch (err) {
    const message = errorMessage(err);
    return { result: `ERROR ejecutando ${toolCall.name}: ${message}`, error: message };
  }
}

/** Absolute path of a workspace-relative `ruta` (as the editor tabs key it). */
function toFullPath(workspacePath: string, ruta: string): string {
  if (ruta.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(ruta)) return ruta;
  const sep = workspacePath.includes('\\') && !workspacePath.includes('/') ? '\\' : '/';
  const base = workspacePath.endsWith(sep) ? workspacePath : workspacePath + sep;
  return (base + ruta).replace(/[\\/]+/g, sep);
}

/** If the file is open in a tab without unsaved edits, show the new disk content. */
async function refreshOpenTabFromDisk(workspacePath: string, ruta: string): Promise<void> {
  const full = toFullPath(workspacePath, ruta);
  const tab = useStore.getState().openTabs.find((t) => t.path === full);
  if (!tab || tab.isUnsaved) return;
  const disk = await window.forgeAPI.agent.readFileSafe(workspacePath, ruta).catch(() => null);
  if (disk !== null) useStore.getState().agentStreamSettleTab(full, disk);
}

/** Pushes a PendingDiff into the store and resolves when the user clicks
 *  accept or reject. */
function requestDiffDecision(args: {
  before: string;
  after: string;
  ruta: string;
  workspacePath: string;
}): Promise<boolean> {
  return new Promise((resolve) => {
    const diff: PendingDiff = {
      before: args.before,
      after: args.after,
      filePath: args.ruta, // resolved fully below
      relPath: args.ruta,
    };
    const { setAIPendingDiff, setAIStatus } = useStore.getState();
    setAIPendingDiff(diff, (accepted) => {
      setAIPendingDiff(null, null);
      resolve(accepted);
    });
    setAIStatus('awaiting_diff', uiText('aiPanel.runtimeAwaitingDiff'));
  });
}

/**
 * Build the messages array that's sent to the LLM provider, given the
 * current renderer-side conversation history.
 */
function buildLLMMessages(
  systemPrompt: string,
  uiMessages: AIMessage[],
  pendingToolResults: { toolCallId?: string; resultText: string }[],
): ChatRole[] {
  const out: ChatRole[] = [{ role: 'system', content: systemPrompt }];

  for (const m of uiMessages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content });
    } else if (m.role === 'assistant') {
      // The assistant's "content" stored in our UI is the visible narration
      // only; to make the model aware of its previous tool calls we
      // re-serialise them.
      let serialized = m.content;
      if (m.toolCalls && m.toolCalls.length > 0) {
        const toolBlocks = m.toolCalls
          .map(
            (tc) =>
              `<tool>${JSON.stringify({ name: tc.name, args: tc.args })}</tool>`,
          )
          .join('\n');
        serialized = (serialized ? serialized + '\n' : '') + toolBlocks;
      }
      if (serialized.length > 0) {
        out.push({ role: 'assistant', content: serialized });
      }
    }
  }

  if (pendingToolResults.length > 0) {
    const body = pendingToolResults
      .map(
        (r, i) =>
          `Resultado de la herramienta #${i + 1}:\n${r.resultText}`,
      )
      .join('\n\n');
    out.push({
      role: 'user',
      content: `[RESULTADOS DE HERRAMIENTAS]\n${body}\n\nContinúa con la tarea o responde al usuario si has terminado.`,
    });
  }

  return out;
}

/** Build the context body string that becomes the active context. */
async function buildActiveContext(): Promise<{
  description: string;
  body: string;
  projectMd: string | null;
}> {
  const state = useStore.getState();
  const ws = state.workspacePath;
  if (!ws) {
    return { description: 'Sin proyecto abierto.', body: '', projectMd: null };
  }

  // PROJECT.md
  let projectMd: string | null = null;
  try {
    projectMd = await window.forgeAPI.agent.readFileSafe(ws, 'PROJECT.md');
  } catch {
    projectMd = null;
  }

  const selectedPath = state.selectedPath;
  const selectedKind = state.selectedKind;

  // No selection → use the project root as context (folder snapshot).
  let description: string;
  let body: string;

  if (!selectedPath || !selectedKind) {
    description = `Raíz del proyecto: ${ws}`;
    const snapshot = await window.forgeAPI.agent.snapshotFolder(ws, ws);
    body = snapshot
      .map((f) => `### ${f.relPath}\n${f.content}`)
      .join('\n\n');
  } else if (selectedKind === 'file') {
    description = `Archivo seleccionado: ${relativize(ws, selectedPath)}`;
    const content =
      (await window.forgeAPI.agent.readFileSafe(ws, selectedPath)) ?? '';
    body = `### ${relativize(ws, selectedPath)}\n${content}`;
  } else {
    description = `Carpeta seleccionada: ${relativize(ws, selectedPath)}`;
    const snapshot = await window.forgeAPI.agent.snapshotFolder(ws, selectedPath);
    body = snapshot
      .map((f) => `### ${f.relPath}\n${f.content}`)
      .join('\n\n');
  }

  return { description, body, projectMd };
}

// ─── Public entry: runUserPrompt ─────────────────────────────────────────

/**
 * Main entry point invoked when the user submits a message in the AI panel.
 * Handles commands (/init, /clear) and the agentic loop.
 */
export async function runUserPrompt(prompt: string): Promise<void> {
  const trimmed = prompt.trim();
  if (!trimmed) return;

  const store = useStore.getState();
  const ws = store.workspacePath;
  const provider = store.aiActiveProvider;
  const model = store.aiActiveModel;

  if (!provider || !model) {
    pushSystemNotice(uiText('aiPanel.runtimeConfigureApiFirst'));
    return;
  }
  if (!ws) {
    pushSystemNotice(uiText('aiPanel.runtimeOpenProjectFirst'));
    return;
  }

  // ── Slash commands ──────────────────────────────────────────────────
  if (trimmed === '/clear') {
    store.clearAIConversation();
    return;
  }
  if (trimmed === '/init') {
    await runInit();
    return;
  }
  // Block normal prompts if /init hasn't been run
  if (!store.aiInitDone) {
    pushSystemNotice(uiText('aiPanel.runtimeInitRequired'));
    return;
  }

  // ── Normal user prompt ──────────────────────────────────────────────
  const userMessage: AIMessage = {
    id: makeId('u'),
    role: 'user',
    content: trimmed,
  };
  store.addAIMessage(userMessage);

  // Re-read provider/model from the latest store snapshot in case the user
  // changed the selection between the captured snapshot above and this point.
  const fresh = useStore.getState();
  await runAgentLoop({
    provider: (fresh.aiActiveProvider || provider) as ProviderId,
    model: fresh.aiActiveModel || model,
    workspacePath: ws,
  });
}

/** Pushes a synthetic system message into the chat. */
function pushSystemNotice(text: string): void {
  const { addAIMessage } = useStore.getState();
  addAIMessage({
    id: makeId('sys'),
    role: 'system',
    content: text,
  });
}

/** Run the multi-step agent loop until the model produces no tool calls
 *  (or we hit MAX_STEPS). */
async function runAgentLoop(opts: {
  provider: ProviderId;
  model: string;
  workspacePath: string;
}): Promise<void> {
  const { provider, model, workspacePath } = opts;

  const ctx = await buildActiveContext();
  const systemPrompt = buildSystemPrompt({
    workspacePath,
    platform,
    projectMd: ctx.projectMd,
    contextDescription: ctx.description,
    contextBody: ctx.body,
  });

  let pendingResults: { resultText: string }[] = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    // Build the messages array from the latest snapshot of the conversation.
    const snapshot = useStore.getState().aiMessages;
    const messages = buildLLMMessages(systemPrompt, snapshot, pendingResults);
    pendingResults = [];

    // Create assistant message placeholder
    const assistantId = makeId('a');
    useStore.getState().addAIMessage({
      id: assistantId,
      role: 'assistant',
      content: '',
      streaming: true,
    });
    useStore.getState().setAIStatus('streaming', uiText('aiPanel.runtimeGeneratingResponse'));

    // ── Real-time streaming router ──────────────────────────────────
    // Intercept `<tool>…escribir_archivo…</tool>` blocks so the file
    // content gets piped into the matching editor tab character-by-
    // character, while only the visible narration is appended to the
    // chat message bubble.
    const streamedRutas = new Set<string>();
    const rutaToFullPath = new Map<string, string>();

    const router = new AssistantStreamRouter({
      onVisibleText: (text) => {
        useStore.getState().appendToAIMessage(assistantId, text);
      },
      onWriteStart: (ruta) => {
        const full = useStore.getState().agentStreamOpenTab(ruta);
        if (full) {
          rutaToFullPath.set(ruta, full);
          streamedRutas.add(ruta);
        }
        useStore
          .getState()
          .agentLiveWriteUpdate(assistantId, ruta, { done: false });
        useStore
          .getState()
          .setAIStatus('streaming', uiText('aiPanel.runtimeWritingFile', { path: ruta }));
      },
      onWriteChunk: (ruta, chunk) => {
        const full = rutaToFullPath.get(ruta);
        if (full) useStore.getState().agentStreamAppendTab(full, chunk);
      },
      onWriteEnd: (ruta) => {
        // Preview complete. Nothing is written here: the tool call below
        // writes it, asking for approval first if the file already exists.
        useStore
          .getState()
          .agentLiveWriteUpdate(assistantId, ruta, { done: true });
      },
    });

    /** Replace a streamed preview with what is really on disk. */
    const settleStreamed = async (ruta: string) => {
      const full = rutaToFullPath.get(ruta);
      if (!full || !streamedRutas.has(ruta)) return;
      streamedRutas.delete(ruta);
      const disk = await window.forgeAPI.agent
        .readFileSafe(workspacePath, ruta)
        .catch(() => null);
      useStore.getState().agentStreamSettleTab(full, disk);
    };
    const settleAllStreamed = async () => {
      for (const ruta of Array.from(streamedRutas)) await settleStreamed(ruta);
    };

    try {
    // Always read the latest provider/model right before we send. This way,
    // if the user switches model between agent steps, the next request uses
    // the new selection without waiting for the loop to restart.
    const live = useStore.getState();
    const liveProvider = (live.aiActiveProvider || provider) as ProviderId;
    const liveModel = live.aiActiveModel || model;

    const { raw, error } = await streamSingleTurn({
      provider: liveProvider,
      model: liveModel,
      chatMessages: messages,
      assistantMessageId: assistantId,
      onDelta: (text) => router.push(text),
    });
    router.finish();

    if (error) {
      useStore.getState().updateAIMessage(assistantId, {
        streaming: false,
        error,
      });
      useStore.getState().setAIStatus('idle');
      return;
    }

    // Parse the assistant's raw text into visible narration + tool calls
    const parsed = parseAssistantTurn(raw);

    // Replace the streamed content with the cleaned visible text and attach
    // the tool calls so we can later re-serialise them when building the
    // next LLM messages array.
    useStore.getState().updateAIMessage(assistantId, {
      streaming: false,
      content: parsed.visibleText,
      toolCalls: parsed.toolCalls.map(
        (tc): AIToolCall => ({
          name: tc.name,
          args: tc.args,
          statusLabel: statusLabelFor(tc),
          done: false,
        }),
      ),
    });

    // No tool calls? We're done.
    if (parsed.toolCalls.length === 0) {
      useStore.getState().setAIStatus('idle');
      return;
    }

    // Execute tool calls sequentially so the diff modal works one-at-a-time.
    for (let i = 0; i < parsed.toolCalls.length; i++) {
      const tc = parsed.toolCalls[i];

      // Mark this tool call as "running" in the UI by updating the
      // corresponding entry in toolCalls[].
      const refreshTool = (patch: Partial<AIToolCall>) => {
        const msg = useStore.getState().aiMessages.find((m) => m.id === assistantId);
        if (!msg || !msg.toolCalls) return;
        const next = msg.toolCalls.map((t, idx) =>
          idx === i ? { ...t, ...patch } : t,
        );
        useStore.getState().updateAIMessage(assistantId, { toolCalls: next });
      };

      useStore.getState().setAIStatus('running_tool', statusLabelFor(tc));

      const exec = await executeTool(workspacePath, tc);
      // A streamed write was only a preview: now show the real outcome.
      if (tc.name === 'escribir_archivo') await settleStreamed(String(tc.args.ruta || ''));
      refreshTool({
        done: true,
        paths: exec.paths,
        rejected: exec.rejected,
        error: exec.error,
      });
      pendingResults.push({ resultText: exec.result });
    }

    useStore.getState().setAIStatus('streaming', uiText('aiPanel.runtimeProcessingResults'));
    } finally {
      // Aborted/errored streams or unmatched previews must not leave tabs
      // stuck in streaming mode with partial content.
      await settleAllStreamed();
    }
  }

  pushSystemNotice(uiText('aiPanel.runtimeMaxStepsReached', { steps: MAX_STEPS }));
  useStore.getState().setAIStatus('idle');
}

/** /init — generate PROJECT.md by asking the model to summarise the project. */
async function runInit(): Promise<void> {
  const store = useStore.getState();
  const ws = store.workspacePath;
  const provider = store.aiActiveProvider;
  const model = store.aiActiveModel;
  if (!ws || !provider || !model) {
    pushSystemNotice(uiText('aiPanel.runtimeMissingWorkspaceProviderModel'));
    return;
  }

  store.addAIMessage({
    id: makeId('u'),
    role: 'user',
    content: '/init',
  });
  const initMsgId = makeId('a');
  store.addAIMessage({
    id: initMsgId,
    role: 'assistant',
    content: '',
    streaming: true,
  });
  store.setAIStatus('initializing', uiText('aiPanel.runtimeInitializingProject'));

  // 1) Gather initial context for the model.
  let init: { tree: string; manifestFiles: { relPath: string; content: string }[] };
  try {
    init = await window.forgeAPI.agent.initContext(ws);
  } catch (err) {
    store.updateAIMessage(initMsgId, {
      streaming: false,
      error: (err as Error).message,
    });
    store.setAIStatus('idle');
    return;
  }

  const systemPrompt = buildInitSystemPrompt({
    workspacePath: ws,
    tree: init.tree,
    manifestFiles: init.manifestFiles,
  });

  // 2) Stream the model.
  const { raw, error } = await streamSingleTurn({
    provider,
    model,
    chatMessages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: uiText('aiPanel.runtimeInitGeneratePrompt'),
      },
    ],
    assistantMessageId: initMsgId,
    onDelta: (text) => useStore.getState().appendToAIMessage(initMsgId, text),
  });

  if (error) {
    store.updateAIMessage(initMsgId, { streaming: false, error });
    store.setAIStatus('idle');
    return;
  }

  const parsed = parseAssistantTurn(raw);
  store.updateAIMessage(initMsgId, {
    streaming: false,
    content: parsed.visibleText || uiText('aiPanel.runtimeInitFallback'),
    toolCalls: parsed.toolCalls.map(
      (tc): AIToolCall => ({
        name: tc.name,
        args: tc.args,
        statusLabel: statusLabelFor(tc),
        done: false,
      }),
    ),
  });

  // 3) Find the escribir_archivo tool call for PROJECT.md and apply it
  //    directly (no diff confirmation needed during /init — the user
  //    explicitly asked for it).
  const writeCalls = parsed.toolCalls.filter(
    (t) => t.name === 'escribir_archivo',
  );
  if (writeCalls.length === 0) {
    pushSystemNotice(uiText('aiPanel.runtimeInitMissingProjectMd'));
    store.setAIStatus('idle');
    return;
  }

  // Force the destination to PROJECT.md at the workspace root to keep things
  // predictable.
  const writeCall = writeCalls[0];
  const contenido = String(writeCall.args.contenido ?? '');
  try {
    await window.forgeAPI.agent.escribirArchivo(ws, 'PROJECT.md', contenido);
    // Create `.quebracho/` directory and an empty `history.json` so the
    // per-project conversation persistence kicks in immediately.
    try {
      await window.forgeAPI.quebracho.ensureForgeDir(ws);
    } catch (err) {
      console.warn(
        '[quebracho] ensureForgeDir failed during /init:',
        (err as Error)?.message,
      );
    }
    store.updateAIMessage(initMsgId, {
      toolCalls: parsed.toolCalls.map(
        (tc, idx): AIToolCall => ({
          name: tc.name,
          args: tc.args,
          statusLabel: statusLabelFor(tc),
          done: true,
          paths: idx === 0 ? ['PROJECT.md'] : undefined,
        }),
      ),
    });
    store.setAIInitDone(true);
    pushSystemNotice(uiText('aiPanel.runtimeInitDone'));
    // Persist the /init conversation immediately so the user sees their
    // history on the next session.
    try {
      await useStore.getState().saveProjectHistory();
    } catch (err) {
      console.debug(
        '[quebracho] saveProjectHistory after /init failed:',
        (err as Error)?.message,
      );
    }
  } catch (err) {
    pushSystemNotice(
      uiText('aiPanel.runtimeInitCreateFailed', { error: errorMessage(err) }),
    );
  }
  store.setAIStatus('idle');
}
