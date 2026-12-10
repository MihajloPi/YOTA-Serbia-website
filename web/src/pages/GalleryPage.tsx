import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Caption, type GalleryImage } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { Modal, ModalActions } from '../components/Modal';
import { Slot } from '../lib/themeSlots';

const MAX_BYTES = 8 * 1024 * 1024;
const EMPTY: Caption = { sender: '', date: '', note: '' };

function CaptionFields({ idPrefix, value, onChange }: { idPrefix: string; value: Caption; onChange: (c: Caption) => void }) {
  const { t } = useI18n();
  return (
    <>
      <div className="grid two">
        <div className="field">
          <label htmlFor={`${idPrefix}-sender`}>{t('gallery.sender')}</label>
          <input id={`${idPrefix}-sender`} maxLength={20} value={value.sender} onChange={(e) => onChange({ ...value, sender: e.target.value })} autoCapitalize="characters" spellCheck={false} />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-date`}>{t('gallery.date')}</label>
          <input id={`${idPrefix}-date`} type="date" value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-note`}>{t('note.label')}</label>
        <input id={`${idPrefix}-note`} maxLength={200} value={value.note} onChange={(e) => onChange({ ...value, note: e.target.value })} />
      </div>
    </>
  );
}

/** Public gallery of received QSL cards; upload and editing controls appear for the admin only (the server enforces it). */
export function GalleryPage() {
  const { user, toast } = useApp();
  const { t, locale } = useI18n();
  const errText = useErrorText();
  const isAdmin = user?.role === 'admin';
  const [images, setImages] = useState<GalleryImage[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<Caption>(EMPTY);
  const [caption, setCaption] = useState<Caption>(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setImages((await api.gallery()).images); } catch (e) { setErr(errText(e)); setImages([]); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void load(); }, [load]);

  const current = open === null ? null : images?.[open] ?? null;
  const show = (i: number) => {
    const img = images![i];
    setOpen(i); setErr(null); setEdit({ sender: img.sender, date: img.date, note: img.note });
  };
  const step = (n: number) => { if (open !== null && images?.length) show((open + n + images.length) % images.length); };
  const fmtDay = (d: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC' }) : '');
  const captionText = (i: GalleryImage) => [i.sender, fmtDay(i.date), i.note].filter(Boolean).join(' · ');
  const alt = (i: GalleryImage) => (i.sender ? t('gallery.altFrom', { sender: i.sender }) : t('gallery.alt'));

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || busy) return;
    if (file.size > MAX_BYTES) { setErr(t('err.payload_too_large')); return; }
    setBusy(true); setErr(null);
    try {
      const { image } = await api.galleryUpload(file);
      if (caption.sender || caption.date || caption.note) await api.galleryCaption(image.id, caption);
      setCaption(EMPTY); setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      toast(t('gallery.uploaded'));
    } catch (ex) { setErr(errText(ex)); }
    setBusy(false);
    await load();
  }
  async function saveCaption(e: React.FormEvent) {
    e.preventDefault();
    try { await api.galleryCaption(current!.id, edit); await load(); toast(t('toast.saved')); }
    catch (ex) { setErr(errText(ex)); }
  }
  async function remove() {
    if (!confirm(t('gallery.confirmDelete'))) return;
    try { await api.galleryDelete(current!.id); setOpen(null); await load(); toast(t('gallery.deleted')); }
    catch (ex) { setErr(errText(ex)); }
  }

  return (
    <div className="container">
      <h1 style={{ fontSize: 'clamp(1.6rem,4vw,2.4rem)' }}>{t('gallery.title')}</h1>
      <p className="muted">{t('gallery.intro')}</p>
      {isAdmin && (
        <form className="card" onSubmit={upload} style={{ marginBottom: 16 }}>
          <h2>{t('gallery.add')}</h2>
          <div className="field">
            <label htmlFor="up-file">{t('gallery.file')}</label>
            <input id="up-file" ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required />
            <p className="hint">{t('gallery.fileHint')}</p>
          </div>
          <CaptionFields idPrefix="up" value={caption} onChange={setCaption} />
          <button className="btn primary" disabled={busy || !file}>{busy ? t('common.wait') : t('gallery.upload')}</button>
        </form>
      )}
      {err && open === null && <div className="alert error" role="alert">{err}</div>}
      {images === null && <p className="muted" role="status">{t('common.loading')}</p>}
      {images?.length === 0 && (
        <div className="card card-festive empty">
          <Slot name="EmptyArt" kind="gallery" />
          <p className="muted">{t('gallery.empty')}</p>
        </div>
      )}
      {!!images?.length && (
        <ul className="gallery-grid">
          {images.map((img, i) => (
            <li key={img.id}>
              <button type="button" className="gallery-thumb" onClick={() => show(i)}>
                <img src={img.thumbUrl} alt={alt(img)} loading="lazy" />
                {captionText(img) && <span>{captionText(img)}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {current && (
        <Modal title={alt(current)} onClose={() => setOpen(null)} wide>
          <img className="lightbox-img" src={current.url} alt={alt(current)} width={current.width} height={current.height} />
          {captionText(current) && <p className="note-text">{captionText(current)}</p>}
          <div className="row between">
            <button type="button" className="btn small" onClick={() => step(-1)} disabled={images!.length < 2}>{'←'} {t('cal.prev')}</button>
            <span className="muted">{open! + 1} / {images!.length}</span>
            <button type="button" className="btn small" onClick={() => step(1)} disabled={images!.length < 2}>{t('cal.next')} {'→'}</button>
          </div>
          {isAdmin && (
            <form onSubmit={saveCaption} style={{ marginTop: 14 }}>
              <CaptionFields idPrefix="ed" value={edit} onChange={setEdit} />
              <div className="row">
                <button className="btn small">{t('gallery.saveCaption')}</button>
                <button type="button" className="btn small danger" onClick={remove}>{t('gallery.delete')}</button>
              </div>
            </form>
          )}
          <ModalActions error={err}><button type="button" className="btn" onClick={() => setOpen(null)}>{t('common.close')}</button></ModalActions>
        </Modal>
      )}
    </div>
  );
}
