import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useLanguage } from '../context/LanguageContext';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { t } = useLanguage();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/50 bg-[#2A1708] px-3.5 py-2 text-xs font-medium text-amber-100 shadow-lg">
      <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
      <span>{t.app.offlineBanner}</span>
    </div>
  );
};
