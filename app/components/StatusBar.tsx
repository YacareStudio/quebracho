import { useStore } from '../store';
import { AlertCircle, CheckCircle2, Globe, ExternalLink } from 'lucide-react';
import { errorMessage, notify } from '../notifications';
import { t } from '../i18n';

export default function StatusBar() {
  const cursorPosition = useStore((s) => s.cursorPosition);
  const openTabs = useStore((s) => s.openTabs);
  const activeTabId = useStore((s) => s.activeTabId);
  const togglePanel = useStore((s) => s.togglePanel);
  const liveServerActive = useStore((s) => s.liveServerActive);
  const liveServerPort = useStore((s) => s.liveServerPort);
  const liveServerUrl = useStore((s) => s.liveServerUrl);
  const toggleLiveServer = useStore((s) => s.toggleLiveServer);
  const uiLanguage = useStore((s) => s.uiLanguage);

  const activeTab = openTabs.find((t) => t.id === activeTabId);
  const languageLabel = activeTab?.language || t(uiLanguage, 'statusBar.plainText');
  const displayLanguage = languageLabel.charAt(0).toUpperCase() + languageLabel.slice(1);

  const showPort = liveServerActive && liveServerPort != null;
  const liveServerLabel = showPort
    ? `${t(uiLanguage, 'statusBar.port')}: ${liveServerPort}`
    : t(uiLanguage, 'statusBar.liveServer');
  const liveServerColor = liveServerActive ? '#4ADB94' : '#A1A3AF';
  const liveServerTitle = liveServerActive
    ? t(uiLanguage, 'statusBar.liveServerActiveTitle', {
      url: liveServerUrl || `http://localhost:${liveServerPort}`,
    })
    : t(uiLanguage, 'statusBar.liveServerInactiveTitle');

  return (
    <div
      className="h-[22px] flex items-center justify-between px-2 text-[12px] select-none"
      style={{ backgroundColor: '#2F323F', color: '#A1A3AF' }}
    >
      {/* Left */}
      <div className="flex items-center gap-3">

        <button
          onClick={togglePanel}
          className="flex items-center gap-1 hover:text-quebracho-text-strong px-1 rounded transition-colors"
        >
          <AlertCircle size={12} />
          <span>0</span>
          <CheckCircle2 size={12} className="ml-1" />
          <span>0</span>
        </button>

        <button
          onClick={() => toggleLiveServer()}
          title={liveServerTitle} aria-label={liveServerTitle}
          className="flex items-center gap-1 hover:text-quebracho-text-strong px-1 rounded transition-colors"
        >
          <Globe size={12} style={{ color: liveServerColor }} />
          <span
            aria-hidden="true"
            className="inline-block w-[6px] h-[6px] rounded-full"
            style={{ backgroundColor: liveServerColor }}
          />
          <span style={{ color: liveServerActive ? '#D0D3DA' : '#A1A3AF' }}>
            {liveServerLabel}
          </span>
        </button>
        {liveServerActive && (
          <button
            type="button"
            onClick={() => {
              window.forgeAPI.liveServer.openInBrowser().catch((err) =>
                notify('error', t(uiLanguage, 'errors.openBrowser', { error: errorMessage(err) })),
              );
            }}
            title={t(uiLanguage, 'statusBar.openInBrowser')}
            aria-label={t(uiLanguage, 'statusBar.openInBrowser')}
            className="flex items-center hover:text-quebracho-text-strong px-1 rounded transition-colors"
          >
            <ExternalLink size={12} aria-hidden />
          </button>
        )}
      </div>

      {/* Right */}
      <div className="flex items-center gap-4">
        {activeTab && (
          <>
            <span>
              {t(uiLanguage, 'statusBar.lineCol', {
                line: cursorPosition.line,
                column: cursorPosition.column,
              })}
            </span>
            <span>{t(uiLanguage, 'statusBar.spaces')}</span>
            <span>UTF-8</span>
            <span>LF</span>
            <span>{displayLanguage}</span>
          </>
        )}
      </div>
    </div>
  );
}
