import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { authFetch, resolveApiUrl } from '../lib/apiClient';

interface SecureAssetImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  onClick?: () => void;
}

export const SecureAssetImage: React.FC<SecureAssetImageProps> = ({
  src,
  alt,
  className = 'w-full h-full object-cover',
  onClick,
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [failed, setFailed] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setFailed(false);

    if (!src) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }

    const isProtectedInternalAsset = src.startsWith('/api/assets/') || src.includes('/api/assets/');
    if (!isProtectedInternalAsset) {
      setResolvedUrl(resolveApiUrl(src));
      setLoading(false);
      return;
    }

    setLoading(true);
    authFetch(src)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedUrl(objectUrl);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setResolvedUrl('');
        setLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [src]);

  if (!src || failed) {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5 text-[#7D6C67] bg-[#0B0608] w-full h-full min-h-[72px] rounded-lg border border-white/10 p-3">
        <ImageOff className="w-4 h-4" />
        <span className="text-[11px]">Image unavailable</span>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="w-full h-full min-h-[72px] rounded-lg bg-[#1B0D12] animate-pulse border border-white/10" />
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onClick={onClick}
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
