import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useNotifications, type NotificationKind } from '../notifications';
import { useStore } from '../store';
import { t } from '../i18n';

const ICONS: Record<NotificationKind, typeof Info> = {
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle2,
};

const COLORS: Record<NotificationKind, string> = {
  error: '#F87171',
  warning: '#FBBF24',
  info: '#60A5FA',
  success: '#4ADB94',
};

/** Bottom-right stack of transient notifications. */
export default function Toasts() {
  const items = useNotifications((s) => s.items);
  const dismiss = useNotifications((s) => s.dismiss);
  const uiLanguage = useStore((s) => s.uiLanguage);

  if (items.length === 0) return null;

  return (
    <div
      className="fixed bottom-8 right-4 z-[1000] flex flex-col gap-2 w-[360px] max-w-[calc(100vw-2rem)]"
      role="region"
      aria-label={t(uiLanguage, 'notifications.region')}
    >
      {items.map((n) => {
        const Icon = ICONS[n.kind];
        return (
          <div
            key={n.id}
            role={n.kind === 'error' ? 'alert' : 'status'}
            className="flex items-start gap-2 rounded-md border border-quebracho-border bg-quebracho-sidebar px-3 py-2 text-[12px] text-quebracho-text shadow-lg"
            style={{ borderLeft: `3px solid ${COLORS[n.kind]}` }}
          >
            <Icon size={15} style={{ color: COLORS[n.kind], flexShrink: 0, marginTop: 1 }} aria-hidden />
            <span className="flex-1 break-words select-text whitespace-pre-wrap">{n.message}</span>
            <button
              type="button"
              onClick={() => dismiss(n.id)}
              className="text-quebracho-text-dim hover:text-quebracho-text-strong"
              aria-label={t(uiLanguage, 'notifications.dismiss')}
              title={t(uiLanguage, 'notifications.dismiss')}
            >
              <X size={13} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
