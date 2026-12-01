import React, { useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Search,
  Pin,
  PinOff,
  Copy,
  Edit3,
  Trash2,
  Check,
  X,
  Image as ImageIcon,
  Paperclip,
  Send,
  ExternalLink,
  MessageSquare,
  Download,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLanguage } from '../context/LanguageContext';
import { SecureAssetImage } from '../components/SecureAssetImage';
import { authFetch, parseApiJson, resolveApiUrl } from '../lib/apiClient';
import type { NavSection, SavedNoteContentType, SavedNotePlatform, SavedNoteRecord } from '../types';

interface SavedNotesPageProps {
  onNavigate: (section: NavSection, customerId?: string) => void;
}

export const SavedNotesPage: React.FC<SavedNotesPageProps> = ({ onNavigate }) => {
  const {
    savedNotes,
    customers,
    uploadImageAsset,
    createSavedNote,
    updateSavedNote,
    togglePinSavedNote,
    deleteSavedNote,
  } = useStore();
  const { t, tf, locale } = useLanguage();

  const [noteText, setNoteText] = useState('');
  const [pinOnCreate, setPinOnCreate] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<{
    contentType: SavedNoteContentType;
    mediaUrl: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | SavedNotePlatform>('all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');

  const [copiedNoteId, setCopiedNoteId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editTextDraft, setEditTextDraft] = useState<string>('');
  const [savingEditId, setSavingEditId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const customerFilterOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const note of savedNotes) {
      if (note.customerId) {
        map.set(note.customerId, note.customerName || note.platformUserId || note.customerId);
      }
    }
    for (const c of customers) {
      if (map.has(c.id)) {
        map.set(c.id, c.displayName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [savedNotes, customers]);

  const filteredNotes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return savedNotes.filter((note) => {
      if (platformFilter !== 'all' && note.platform !== platformFilter) return false;
      if (customerFilter !== 'all' && note.customerId !== customerFilter) return false;
      if (!q) return true;
      return (
        (note.text || '').toLowerCase().includes(q) ||
        (note.customerName || '').toLowerCase().includes(q) ||
        (note.botName || '').toLowerCase().includes(q) ||
        (note.fileName || '').toLowerCase().includes(q) ||
        (note.platformUserId || '').toLowerCase().includes(q)
      );
    });
  }, [savedNotes, searchTerm, platformFilter, customerFilter]);

  const pinnedNotes = useMemo(
    () => filteredNotes.filter((n) => Boolean(n.pinned)),
    [filteredNotes]
  );
  const regularNotes = useMemo(
    () => filteredNotes.filter((n) => !n.pinned),
    [filteredNotes]
  );

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setComposerError(null);
    try {
      const assetUrl = await uploadImageAsset(file, 'saved_note_image');
      setPendingAttachment({
        contentType: 'image',
        mediaUrl: assetUrl,
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
      });
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : t.inbox.failedUploadErr);
    } finally {
      setUploading(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setComposerError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await authFetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      const json = await parseApiJson<{
        ok?: boolean;
        url?: string;
        fileName?: string;
        error?: string;
      }>(res);
      if (!res.ok || !json.url) {
        throw new Error(json.error || t.inbox.failedUploadErr);
      }
      setPendingAttachment({
        contentType: 'file',
        mediaUrl: json.url,
        fileName: json.fileName || file.name,
        mimeType: file.type || 'application/octet-stream',
      });
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : t.inbox.failedUploadErr);
    } finally {
      setUploading(false);
    }
  };

  const handleCreatePersonalNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim() && !pendingAttachment) return;
    setCreating(true);
    setComposerError(null);
    try {
      await createSavedNote({
        text: noteText.trim(),
        contentType: pendingAttachment?.contentType || 'text',
        mediaUrl: pendingAttachment?.mediaUrl || '',
        fileName: pendingAttachment?.fileName || '',
        mimeType: pendingAttachment?.mimeType || '',
        pinned: pinOnCreate,
        platform: 'personal',
      });
      setNoteText('');
      setPendingAttachment(null);
      setPinOnCreate(false);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : t.auth.errGenericSignIn);
    } finally {
      setCreating(false);
    }
  };

  const handleCopySingleNote = (note: SavedNoteRecord) => {
    const contentToCopy = note.text || note.fileName || note.mediaUrl || '';
    if (!contentToCopy) return;
    navigator.clipboard.writeText(contentToCopy);
    setCopiedNoteId(note.id);
    setTimeout(() => {
      setCopiedNoteId((prev) => (prev === note.id ? null : prev));
    }, 1800);
  };

  const handleStartEditNote = (note: SavedNoteRecord) => {
    setEditingNoteId(note.id);
    setEditTextDraft(note.text || '');
  };

  const handleSaveEditNote = async (noteId: string) => {
    setSavingEditId(noteId);
    try {
      await updateSavedNote(noteId, {
        text: editTextDraft.trim(),
      });
      setEditingNoteId(null);
      setEditTextDraft('');
    } finally {
      setSavingEditId(null);
    }
  };

  const handleDeleteSingleNote = async (noteId: string) => {
    setDeletingId(noteId);
    try {
      await deleteSavedNote(noteId);
      setConfirmDeleteId(null);
      if (editingNoteId === noteId) {
        setEditingNoteId(null);
        setEditTextDraft('');
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleDownloadOrOpenAsset = async (url: string, fileName?: string) => {
    if (!url) return;
    if (url.startsWith('/api/assets/') || url.includes('/api/assets/')) {
      try {
        const res = await authFetch(url);
        if (!res.ok) return;
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName || 'saved-note-image';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      } catch {
        // Ignore
      }
      return;
    }

    const a = document.createElement('a');
    a.href = resolveApiUrl(url);
    a.target = '_blank';
    a.rel = 'noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const renderNoteCard = (note: SavedNoteRecord) => {
    const isEditing = editingNoteId === note.id;
    const isCopied = copiedNoteId === note.id;
    const isConfirmDelete = confirmDeleteId === note.id;
    const isEdited =
      Boolean(note.updatedAtIso) &&
      Boolean(note.savedAtIso) &&
      note.updatedAtIso !== note.savedAtIso;

    const platformLabel =
      note.platform === 'telegram'
        ? t.common.telegram
        : note.platform === 'viber'
        ? t.common.viber
        : note.platform === 'facebook'
        ? t.common.facebook
        : t.savedNotes.personalNote;

    return (
      <article
        key={note.id}
        className={`rounded-2xl border p-4 sm:p-5 space-y-3 transition ${
          note.pinned
            ? 'border-[#D4AF37]/45 bg-gradient-to-br from-[#1B0D12] to-[#140A0D]'
            : 'border-white/10 bg-[#140A0D]'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`font-semibold ${
                  note.platform === 'telegram'
                    ? 'text-sky-300'
                    : note.platform === 'viber'
                    ? 'text-purple-300'
                    : note.platform === 'facebook'
                    ? 'text-blue-300'
                    : 'text-[#FDE68A]'
                }`}
              >
                {platformLabel}
              </span>
              {note.customerName && (
                <>
                  <span className="text-[#7D6C67]">·</span>
                  <span className="font-medium text-[#FAF7F2] truncate">{note.customerName}</span>
                </>
              )}
              {note.botName && (
                <>
                  <span className="text-[#7D6C67]">·</span>
                  <span className="text-[#9C8B86] truncate">{note.botName}</span>
                </>
              )}
              {note.pinned && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FDE68A]">
                  <Pin className="w-3 h-3" />
                  <span>{t.savedNotes.pinnedBadge}</span>
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-[#7D6C67] tabular-nums">
              {t.savedNotes.savedAtPrefix}{' '}
              {note.savedAtIso ? new Date(note.savedAtIso).toLocaleString(locale) : t.common.na}
              {isEdited && note.updatedAtIso
                ? ` · ${t.savedNotes.editedAtPrefix} ${new Date(note.updatedAtIso).toLocaleString(locale)}`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {note.customerId && (
              <button
                type="button"
                onClick={() => onNavigate('inbox', note.customerId)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#D4AF37]/35 bg-[#0B0608] px-2.5 py-1.5 text-[11px] font-medium text-[#FDE68A] hover:bg-white/5 cursor-pointer"
              >
                <MessageSquare className="w-3 h-3" />
                <span>{t.savedNotes.openChatAction}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleCopySingleNote(note)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                isCopied
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                  : 'border-white/10 bg-[#0B0608] text-[#C7B7B2] hover:text-white'
              }`}
            >
              {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{isCopied ? t.savedNotes.copiedAction : t.savedNotes.copyAction}</span>
            </button>

            <button
              type="button"
              onClick={() => (isEditing ? setEditingNoteId(null) : handleStartEditNote(note))}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0608] px-2.5 py-1.5 text-[11px] font-medium text-[#C7B7B2] hover:text-white cursor-pointer"
            >
              <Edit3 className="w-3 h-3" />
              <span>{isEditing ? t.common.cancel : t.common.edit}</span>
            </button>

            <button
              type="button"
              onClick={() => void togglePinSavedNote(note.id, !note.pinned)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0608] px-2.5 py-1.5 text-[11px] font-medium text-[#C7B7B2] hover:text-[#FDE68A] cursor-pointer"
            >
              {note.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
              <span>{note.pinned ? t.savedNotes.unpinAction : t.savedNotes.pinAction}</span>
            </button>

            {isConfirmDelete ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={deletingId === note.id}
                  onClick={() => void handleDeleteSingleNote(note.id)}
                  className="rounded-lg bg-rose-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-600 cursor-pointer disabled:opacity-50"
                >
                  {deletingId === note.id ? '...' : t.savedNotes.confirmDelete}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="rounded-lg border border-white/10 bg-[#0B0608] px-2 py-1.5 text-[11px] text-[#C7B7B2] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(note.id)}
                aria-label={t.savedNotes.deleteAria}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0B0608] px-2.5 py-1.5 text-[11px] font-medium text-rose-300 hover:border-rose-500/40 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {note.mediaUrl && note.contentType === 'image' && (
          <div className="space-y-2">
            <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0B0608] inline-block max-w-full">
              <SecureAssetImage
                src={note.mediaUrl}
                alt={note.fileName || t.savedNotes.downloadImageAction}
                className="max-h-72 w-auto object-contain"
              />
            </div>
            <div>
              <button
                type="button"
                onClick={() => void handleDownloadOrOpenAsset(note.mediaUrl || '', note.fileName)}
                className="inline-flex items-center gap-1.5 text-[11px] text-[#FDE68A] hover:underline cursor-pointer"
              >
                <Download className="w-3 h-3" />
                <span>{note.fileName || t.savedNotes.downloadImageAction}</span>
              </button>
            </div>
          </div>
        )}

        {note.mediaUrl && note.contentType === 'file' && (
          <div className="rounded-xl border border-white/10 bg-[#0B0608] px-3.5 py-2.5 inline-flex items-center gap-2.5 text-xs">
            <Paperclip className="w-4 h-4 text-[#D4AF37] shrink-0" />
            <span className="text-[#FAF7F2] truncate max-w-xs">
              {note.fileName || t.inbox.attachmentLabel}
            </span>
            <button
              type="button"
              onClick={() => void handleDownloadOrOpenAsset(note.mediaUrl || '', note.fileName)}
              className="inline-flex items-center gap-1 text-[#FDE68A] hover:underline cursor-pointer shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>{t.savedNotes.openFileAction}</span>
            </button>
          </div>
        )}

        {isEditing ? (
          <div className="space-y-2">
            <textarea
              rows={3}
              value={editTextDraft}
              onChange={(e) => setEditTextDraft(e.target.value)}
              className="w-full rounded-xl border border-[#D4AF37]/50 bg-[#0B0608] px-3.5 py-2.5 text-sm text-[#FAF7F2] focus:outline-none"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingNoteId(null);
                  setEditTextDraft('');
                }}
                className="rounded-lg border border-white/10 bg-[#0B0608] px-3 py-1.5 text-xs text-[#C7B7B2] hover:text-white cursor-pointer"
              >
                {t.common.cancel}
              </button>
              <button
                type="button"
                disabled={savingEditId === note.id}
                onClick={() => void handleSaveEditNote(note.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{savingEditId === note.id ? t.savedNotes.saving : t.savedNotes.saveChanges}</span>
              </button>
            </div>
          </div>
        ) : (
          note.text && (
            <p className="text-sm text-[#FAF7F2] whitespace-pre-wrap break-words leading-relaxed">
              {note.text}
            </p>
          )
        )}
      </article>
    );
  };

  return (
    <div className="max-w-5xl space-y-6">
      <div className="rounded-2xl border border-[#D4AF37]/25 bg-[#140A0D] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#D4AF37] flex items-center justify-center text-white shrink-0">
              <Bookmark className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold text-[#FAF7F2]">
                {t.savedNotes.title}
              </h2>
              <p className="text-xs text-[#9C8B86]">{t.savedNotes.subtitle}</p>
            </div>
          </div>
          <div className="text-xs font-mono text-[#FDE68A] tabular-nums">
            {tf(
              savedNotes.length === 1
                ? t.savedNotes.savedCountSingular
                : t.savedNotes.savedCountPlural,
              { count: savedNotes.length }
            )}
          </div>
        </div>

        <form onSubmit={handleCreatePersonalNote} className="space-y-3">
          {composerError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {composerError}
            </div>
          )}

          <textarea
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={t.savedNotes.notePlaceholder}
            className="w-full rounded-xl border border-white/10 bg-[#0B0608] px-4 py-3 text-sm text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
          />

          {pendingAttachment && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#D4AF37]/35 bg-[#0B0608] px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0 text-[#FDE68A]">
                {pendingAttachment.contentType === 'image' ? (
                  <ImageIcon className="w-4 h-4 shrink-0" />
                ) : (
                  <Paperclip className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">
                  {tf(t.savedNotes.attachedLabel, {
                    type: pendingAttachment.contentType,
                    name: pendingAttachment.fileName,
                  })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPendingAttachment(null)}
                className="text-[#9C8B86] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={handleImagePick}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFilePick}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => imageInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs font-medium text-[#D4AF37] hover:border-[#D4AF37]/50 cursor-pointer disabled:opacity-50"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{uploading ? t.savedNotes.uploading : t.savedNotes.attachImage}</span>
              </button>

              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs font-medium text-[#D4AF37] hover:border-[#D4AF37]/50 cursor-pointer disabled:opacity-50"
              >
                <Paperclip className="w-3.5 h-3.5" />
                <span>{t.savedNotes.attachFile}</span>
              </button>

              <label className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs text-[#C7B7B2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={pinOnCreate}
                  onChange={(e) => setPinOnCreate(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[#D4AF37] cursor-pointer"
                />
                <span>{t.savedNotes.pinNoteCheck}</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={creating || uploading || (!noteText.trim() && !pendingAttachment)}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#991B1B] to-[#D97706] px-4 py-2 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{creating ? t.savedNotes.saving : t.savedNotes.saveNote}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#9C8B86] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={t.savedNotes.searchPlaceholder}
            className="w-full rounded-lg border border-white/10 bg-[#0B0608] pl-9 pr-3 py-2 text-xs text-[#FAF7F2] placeholder-[#7D6C67] focus:border-[#D4AF37] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0B0608] border border-white/10">
          {(['all', 'telegram', 'viber', 'facebook', 'personal'] as const).map((plat) => (
            <button
              key={plat}
              type="button"
              onClick={() => setPlatformFilter(plat)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                platformFilter === plat
                  ? 'bg-gradient-to-r from-[#991B1B] to-[#B45309] text-white'
                  : 'text-[#B8A8A3] hover:text-white'
              }`}
            >
              {plat === 'all'
                ? t.savedNotes.allPlatforms
                : plat === 'telegram'
                ? t.common.telegram
                : plat === 'viber'
                ? t.common.viber
                : plat === 'facebook'
                ? t.common.facebook
                : t.common.personal}
            </button>
          ))}
        </div>

        <select
          value={customerFilter}
          onChange={(e) => setCustomerFilter(e.target.value)}
          className="rounded-lg border border-white/10 bg-[#0B0608] px-3 py-2 text-xs text-[#FAF7F2] focus:border-[#D4AF37] focus:outline-none"
        >
          <option value="all">{t.savedNotes.allCustomers}</option>
          {customerFilterOptions.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Saved Notes Stream */}
      {filteredNotes.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#140A0D] p-10 text-center space-y-2">
          <Bookmark className="w-8 h-8 text-[#D4AF37]/50 mx-auto" />
          <p className="text-sm font-medium text-[#FAF7F2]">
            {savedNotes.length === 0 ? t.savedNotes.emptyTitle : t.savedNotes.emptyNoMatchTitle}
          </p>
          <p className="text-xs text-[#9C8B86] max-w-md mx-auto">
            {savedNotes.length === 0 ? t.savedNotes.emptyDesc : t.savedNotes.emptyNoMatchDesc}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {pinnedNotes.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#FDE68A] uppercase tracking-wider px-1">
                <Pin className="w-3.5 h-3.5" />
                <span>{tf(t.savedNotes.pinnedSection, { count: pinnedNotes.length })}</span>
              </div>
              <div className="space-y-3">{pinnedNotes.map(renderNoteCard)}</div>
            </section>
          )}

          {regularNotes.length > 0 && (
            <section className="space-y-3">
              {pinnedNotes.length > 0 && (
                <div className="text-xs font-semibold text-[#9C8B86] uppercase tracking-wider px-1">
                  {tf(t.savedNotes.allNotesSection, { count: regularNotes.length })}
                </div>
              )}
              <div className="space-y-3">{regularNotes.map(renderNoteCard)}</div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
