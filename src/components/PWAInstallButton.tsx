import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useLanguage } from '../context/LanguageContext';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, installError, install } = usePWAInstall();
  const { t } = useLanguage();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        title={installError || t.app.installApp}
        onClick={() => {
          void install();
        }}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 transition cursor-pointer whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
        <span className="hidden sm:inline">{t.app.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#1B0D12] px-3 py-1.5 text-xs font-medium text-[#FDE68A] hover:bg-white/5 transition cursor-pointer whitespace-nowrap"
        >
          <Smartphone className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span className="hidden sm:inline">{t.app.addApp}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-[#D4AF37]/35 bg-[#140A0D] p-6 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#FDE68A]">
                  {t.app.iosInstallTitle}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="text-[#9C8B86] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-[#E5D5CF] space-y-2 list-decimal pl-4 leading-relaxed">
                <li>{t.app.iosStep1}</li>
                <li>{t.app.iosStep2}</li>
                <li>{t.app.iosStep3}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {t.app.gotIt}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
