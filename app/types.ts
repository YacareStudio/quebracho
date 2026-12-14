// ── Tree Node (file explorer) ──────────────────────────────────────────
export interface TreeNode {
  id: string;
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: TreeNode[];
}

// ── Database ───────────────────────────────────────────────────────────
export interface DbQueryResult {
  columns: string[];
  rows: (string | number | null)[][];
}

export interface DbConnection {
  id: string;
  name: string;
  dbType: 'mysql' | 'postgresql' | 'sqlite' | 'sqlserver';
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  filePath?: string;
}

// ── Editor Tab ─────────────────────────────────────────────────────────
export interface Tab {
  id: string;
  name: string;
  path: string;
  content: string;
  savedContent: string;
  language: string;
  isUnsaved: boolean;
  /** When set, the tab is an image preview (rendered in ImageViewer) rather
   *  than a Monaco text editor. Contains a data: URL for the image bytes. */
  imageDataUrl?: string;
  /** File size in bytes — displayed in the image-viewer info bar. */
  fileSize?: number;
  /** When set, the tab is a database query editor (rendered in DbQueryEditor)
   *  rather than a Monaco text editor. */
  dbConnectionId?: string;
  dbConnectionName?: string;
  dbResult?: DbQueryResult;
}

// ── Image file detection ───────────────────────────────────────────────
export const imageExtensions = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'ico',
  'svg',
] as const;

export function isImageFile(filePath: string): boolean {
  const name = filePath.split('/').pop() || filePath.split('\\').pop() || '';
  if (!name.includes('.')) return false;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return (imageExtensions as readonly string[]).includes(ext);
}

/** Returns true for .html / .htm files (case-insensitive). */
export function isHtmlFile(filePath: string): boolean {
  const name = filePath.split('/').pop() || filePath.split('\\').pop() || '';
  if (!name.includes('.')) return false;
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return ext === 'html' || ext === 'htm';
}

// ── Sidebar Panel Types ────────────────────────────────────────────────
export type SidebarPanel = 'explorer' | 'search' | 'git' | 'database';

// ── Bottom Panel Tab Types ─────────────────────────────────────────────
export type BottomTab = 'terminal' | 'problems' | 'output' | 'debug';

// ── Cursor Position ────────────────────────────────────────────────────
export interface CursorPosition {
  line: number;
  column: number;
}

// ── Command ────────────────────────────────────────────────────────────
export interface Command {
  id: string;
  label: string;
  shortcut?: string;
  action: () => void;
}

// ── File Extension → Language Mapping ──────────────────────────────────
export const extensionToLanguage: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  json: 'json',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  h: 'c',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  swift: 'swift',
  kt: 'kotlin',
  yaml: 'yaml',
  yml: 'yaml',
  xml: 'xml',
  svg: 'xml',
  sql: 'sql',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  dockerfile: 'dockerfile',
  graphql: 'graphql',
  vue: 'html',
  toml: 'toml',
  ini: 'ini',
  env: 'plaintext',
  txt: 'plaintext',
  log: 'plaintext',
  gitignore: 'plaintext',
};

export function getLanguageFromPath(filePath: string): string {
  const name = filePath.split('/').pop() || filePath.split('\\').pop() || '';
  // Handle dotfiles like .gitignore, Dockerfile, etc.
  const lowerName = name.toLowerCase();
  if (lowerName === 'dockerfile') return 'dockerfile';
  if (lowerName === 'makefile') return 'plaintext';

  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  return extensionToLanguage[ext] || 'plaintext';
}

// ── Terminal Disposable ────────────────────────────────────────────────
export interface TerminalDisposable {
  dispose: () => void;
}

// ── File system change event (workspace watcher) ───────────────────────
export interface FsChangeEvent {
  /** chokidar event name: 'add' | 'unlink' | 'addDir' | 'unlinkDir' | 'change' */
  reason: 'add' | 'unlink' | 'addDir' | 'unlinkDir' | 'change' | string;
  /** Absolute path that triggered the event. */
  path: string;
}

// ── AI / Agent ─────────────────────────────────────────────────────────
export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'minimax'
  | 'opencode'
  | 'zen'
  | 'qwen'
  | 'kimi'
  | 'ollama'
  | 'openrouter'
  | 'unsloth';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  hint?: string;
  staticModels?: string[];
  requiresAuth?: boolean;
}

export interface ChatRole {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * A single AI conversation entry as displayed in the right-panel UI.
 *
 * - 'user': prompt typed by the user.
 * - 'assistant': agent's plain-text reply (may stream).
 * - 'tool': UI marker for an in-progress or completed tool execution.
 * - 'system': internal notes (not normally displayed).
 */
export type AIRole = 'user' | 'assistant' | 'tool' | 'system';

export interface AIToolCall {
  /** Name of the tool the agent invoked. */
  name: 'leer_archivo' | 'escribir_archivo' | 'listar_carpeta' | 'buscar_en_proyecto' | string;
  /** Arguments passed to the tool. */
  args: Record<string, any>;
  /** Pretty status text shown in the UI ("Editando archivo...", "Leyendo …"). */
  statusLabel: string;
  /** Has the tool finished? */
  done: boolean;
  /** Affected file paths, populated once the tool resolves. */
  paths?: string[];
  /** Did the tool error out? */
  error?: string;
  /** Was the action rejected by the user via the diff modal? */
  rejected?: boolean;
}

/**
 * Real-time "writing into editor" indicator displayed inside an assistant
 * message bubble while the agent streams code into a file. The actual code
 * content lives in the editor tab — only the status icon + path is shown in
 * the chat panel.
 */
export interface LiveWrite {
  /** Workspace-relative file path the agent is writing. */
  ruta: string;
  /** True once the write tool block has fully closed. */
  done: boolean;
}

export interface AIMessage {
  /** Local id (uuid-ish). */
  id: string;
  role: AIRole;
  content: string;
  /** Tool calls attached to this assistant message (in execution order). */
  toolCalls?: AIToolCall[];
  /** While true, the message is still being streamed. */
  streaming?: boolean;
  /** Error text, if the streaming step failed. */
  error?: string;
  /** Live "Escribiendo en archivo.ts…" indicators rendered in the chat panel
   *  while the agent streams `escribir_archivo` content directly into the
   *  editor. Mirrors `toolCalls` for writes but updates in real-time. */
  liveWrites?: LiveWrite[];
}

export interface PendingDiff {
  /** Original file content (read from disk before applying). */
  before: string;
  /** Proposed new content (from the agent's escribir_archivo call). */
  after: string;
  /** Absolute path the agent wants to modify. */
  filePath: string;
  /** Display path (relative when possible). */
  relPath: string;
}

// ── Desktop bridge API declaration ─────────────────────────────────────
export interface ForgeAPI {
  // Dialog
  openFolder: () => Promise<string | null>;
  openFile: () => Promise<string | null>;
  // File System
  readDirectory: (dirPath: string) => Promise<TreeNode[]>;
  readFile: (filePath: string) => Promise<string>;
  /** Reads the file as binary and returns a `data:<mime>;base64,...` URL
   *  suitable for embedding in <img src=...>. Used by the image viewer. */
  readImageDataUrl: (filePath: string) => Promise<{ dataUrl: string; size: number }>;
  writeFile: (filePath: string, content: string) => Promise<boolean>;
  createFile: (filePath: string) => Promise<boolean>;
  createDirectory: (dirPath: string) => Promise<boolean>;
  deleteItem: (itemPath: string) => Promise<boolean>;
  renameItem: (oldPath: string, newPath: string) => Promise<boolean>;
  // Workspace watcher
  watchWorkspace: (dirPath: string) => Promise<boolean>;
  unwatchWorkspace: () => Promise<boolean>;
  onFsChanged: (callback: (event: FsChangeEvent) => void) => void;
  offFsChanged: (callback?: (event: FsChangeEvent) => void) => void;
  onWorkspaceRestore: (callback: (workspacePath: string) => void) => TerminalDisposable;
  // Window controls
  minimize: () => void;
  maximize: () => void;
  startDragging: () => void;
  close: () => void;
  requestClose: () => Promise<void>;
  // App metadata / updater
  appInfo: () => Promise<{ name: string; version: string }>;
  /** Reveal a workspace file or folder in the OS file manager. */
  revealInFileManager: (itemPath: string) => Promise<boolean>;
  updates: {
    checkAndInstall: () => Promise<{
      status: 'up_to_date' | 'updated';
      currentVersion: string;
      latestVersion: string | null;
      message: string;
    }>;
  };
  // Terminal
  terminalCreate: (opts: { cwd?: string; cols?: number; rows?: number; shell?: string }) => Promise<{ id: string }>;
  terminalWrite: (id: string, data: string) => void;
  terminalResize: (id: string, cols: number, rows: number) => void;
  terminalKill: (id: string) => void;
  /** Send a command string to the active pty (newline-terminated by caller). */
  terminalSendCommand: (id: string, command: string) => void;
  terminalOnData: (id: string, callback: (data: string) => void) => TerminalDisposable;
  terminalOnExit: (id: string, callback: (code: number) => void) => TerminalDisposable;
  // Clipboard
  readClipboard: () => Promise<string>;
  // UI settings
  settings: {
    getLanguage: () => Promise<'es' | 'en' | null>;
    setLanguage: (language: 'es' | 'en') => Promise<boolean>;
    getTerminalShell: () => Promise<string | null>;
    setTerminalShell: (shell: string | null) => Promise<boolean>;
    getColorTheme: () => Promise<string | null>;
    setColorTheme: (theme: string | null) => Promise<boolean>;
    getFileIconTheme: () => Promise<string | null>;
    setFileIconTheme: (theme: string | null) => Promise<boolean>;
  };
  // ── Live Server (built-in HTTP server, first free port in 5500–5510) ───────────────────
  liveServer: {
    /** Starts a static HTTP server rooted at the directory of the given
     *  HTML file. If a server is already running it is stopped first. */
    start: (htmlPath: string) => Promise<{
      active: boolean;
      port: number | null;
      root: string | null;
      url: string | null;
      htmlFile: string | null;
    }>;
    /** Stops the live server (no-op if not running). */
    stop: () => Promise<boolean>;
    /** Opens the running server's URL in the system browser. */
    openInBrowser: () => Promise<boolean>;
    /** Returns the current live-server status. */
    status: () => Promise<{
      active: boolean;
      port: number | null;
      root: string | null;
      htmlFile: string | null;
      url: string | null;
    }>;
    /** Subscribe to live-server status-change events emitted by main. */
    onStatusChange: (
      callback: (payload: {
        active: boolean;
        port: number | null;
        root: string | null;
        htmlFile: string | null;
        url: string | null;
      }) => void,
    ) => TerminalDisposable;
  };
  // ── LSP (typescript-language-server) ────────────────────────────────
  // The renderer doesn't speak directly to the language server; the main
  // process owns the child process and bridges JSON-RPC over IPC.
  lsp: {
    /** Spawn the language server for the given workspace, send `initialize`
     *  and `initialized`. Calling this for a different path tears down the
     *  previous server first. */
    start: (workspacePath: string) => Promise<boolean>;
    /** Gracefully shut down the language server. */
    stop: () => Promise<boolean>;
    /** Send a JSON-RPC request and resolve with the server's response. */
    request: (method: string, params: any) => Promise<any>;
    /** Send a JSON-RPC notification (fire-and-forget). */
    notification: (method: string, params: any) => void;
    /** Subscribe to `textDocument/publishDiagnostics` notifications. */
    onDiagnostics: (callback: (params: LspPublishDiagnosticsParams) => void) => TerminalDisposable;
    /** Subscribe to all other LSP notifications (raw method + params). */
    onNotification: (callback: (method: string, params: any) => void) => TerminalDisposable;
  };
  // ── AI / Agent ──────────────────────────────────────────────────────
  ai: {
    listProviders: () => Promise<ProviderInfo[]>;
    getConfig: () => Promise<{
      configuredProviders: ProviderId[];
      activeProvider: ProviderId | null;
      activeModel: string | null;
      keyringStatus?: 'os' | 'local';
    }>;
    setApiKey: (provider: ProviderId, apiKey: string) => Promise<boolean>;
    removeApiKey: (provider: ProviderId) => Promise<boolean>;
    setActive: (provider: ProviderId, model: string) => Promise<boolean>;
    listModels: (provider: ProviderId) => Promise<string[]>;
    setProviderBaseUrl: (id: ProviderId, url: string) => Promise<boolean>;
    chatStream: (args: {
      streamId: string;
      provider: ProviderId;
      model: string;
      messages: ChatRole[];
    }) => Promise<boolean>;
    abortStream: (streamId: string) => Promise<boolean>;
    onStream: (
      streamId: string,
      callback: (event: 'delta' | 'done' | 'error', data: any) => void,
    ) => TerminalDisposable;
  };
  // ── Forge per-project metadata (.quebracho/) ────────────────────────────
  quebracho: {
    /** Returns the parsed history.json messages or `null` if it doesn't
     *  exist (i.e. /init has not been run in this workspace). */
    readHistory: (workspacePath: string) => Promise<AIMessage[] | null>;
    /** Atomically writes `.quebracho/history.json`. */
    writeHistory: (workspacePath: string, messages: AIMessage[]) => Promise<boolean>;
    /** Creates `.quebracho/` and an empty `history.json` if absent. */
    ensureForgeDir: (workspacePath: string) => Promise<boolean>;
    /** Whether `.quebracho/history.json` already exists. */
    hasHistory: (workspacePath: string) => Promise<boolean>;
  };
  search: {
    workspaceSearch: (
      workspacePath: string,
      query: string,
      matchCase: boolean,
      wholeWord: boolean,
      useRegex: boolean,
    ) => Promise<{
      query: string;
      matches: { path: string; line: number; preview: string }[];
      truncated: boolean;
    }>;
    workspaceReplace: (
      workspacePath: string,
      query: string,
      replacement: string,
      matchCase: boolean,
      wholeWord: boolean,
      useRegex: boolean,
      targetPath?: string,
    ) => Promise<{
      filesModified: number;
      replacementsCount: number;
    }>;
  };
  database: {
    saveConnections: (connections: DbConnection[]) => Promise<void>;
    loadConnections: () => Promise<DbConnection[]>;
    listSqliteTables: (filePath: string) => Promise<string[]>;
    listTables: (connection: DbConnection) => Promise<string[]>;
    testConnection: (connection: DbConnection) => Promise<boolean>;
    executeQuery: (
      connection: DbConnection,
      query: string,
    ) => Promise<DbQueryResult>;
  };
  agent: {
    leerArchivo: (workspacePath: string, ruta: string) => Promise<{
      path: string;
      content: string;
      bytes: number;
    }>;
    escribirArchivo: (
      workspacePath: string,
      ruta: string,
      contenido: string,
    ) => Promise<{ path: string; existed: boolean; bytes: number }>;
    listarCarpeta: (workspacePath: string, ruta: string) => Promise<{
      path: string;
      entries: { name: string; type: 'file' | 'directory' }[];
    }>;
    buscarEnProyecto: (workspacePath: string, texto: string) => Promise<{
      query: string;
      matches: { path: string; line: number; preview: string }[];
      truncated: boolean;
    }>;
    initContext: (workspacePath: string) => Promise<{
      tree: string;
      manifestFiles: { path: string; relPath: string; content: string }[];
    }>;
    snapshotFolder: (
      workspacePath: string,
      folderPath: string,
    ) => Promise<{ path: string; relPath: string; content: string }[]>;
    fileExists: (workspacePath: string, ruta: string) => Promise<boolean>;
    readFileSafe: (workspacePath: string, ruta: string) => Promise<string | null>;
  };
}

// ── LSP-flavoured shapes used in the renderer ─────────────────────────
// We intentionally keep these loose — the real LSP spec is huge and we
// only consume a subset (completion, hover, diagnostics).

export interface LspPosition {
  line: number; // 0-based
  character: number; // 0-based
}
export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}
export interface LspDiagnostic {
  range: LspRange;
  severity?: 1 | 2 | 3 | 4; // 1=Error, 2=Warning, 3=Info, 4=Hint
  code?: string | number;
  source?: string;
  message: string;
  tags?: number[];
}
export interface LspPublishDiagnosticsParams {
  uri: string;
  version?: number;
  diagnostics: LspDiagnostic[];
}

declare global {
  interface Window {
    forgeAPI: ForgeAPI;
  }
}
