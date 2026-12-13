import { useEffect, useState } from 'react';
import { Modal, ModalActions } from './Modal';
import { api, type AdminUser, type BookingInput } from '../lib/api';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { useErrorText } from '../lib/errors';
import { useTerm } from '../lib/terms';
import { toIsoUtc } from '../lib/time';
import type { Span } from '../lib/spans';
import { ModePicker } from './ModePicker';
import { BandPicker } from './BandPicker';

const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const timeOf = (ms: number) => new Date(ms).toISOString().slice(11, 16);

export interface AdminDraft { span?: Span; station: string; startMs: number; endMs: number }

/** Admin only: create a booking for an operator, or edit/delete an existing one. All times are UTC; past times are allowed. */
export function AdminBookingDialog({ draft, onClose }: { draft: AdminDraft; onClose: () => void }) {
  const { config, updateBookings, removeIds, toast } = useApp();
  const { t } = useI18n();
  const errText = useErrorText();
  const term = useTerm();
  const { span } = draft;
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [userId, setUserId] = useState('');
  const [station, setStation] = useState(span?.station ?? draft.station);
  const [bands, setBands] = useState<string[]>(span?.bands ?? [config!.bands[0]]);
  const [modes, setModes] = useState<string[]>(span?.modes ?? [config!.modes[0]]);
  const [d1, setD1] = useState(dayOf(draft.startMs));
  const [t1, setT1] = useState(timeOf(draft.startMs));
  const [d2, setD2] = useState(dayOf(draft.endMs));
  const [t2, setT2] = useState(timeOf(draft.endMs));
  const [note, setNote] = useState(span?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.adminUsers().then((r) => {
      const ops = r.users.filter((u) => u.role !== 'admin').sort((a, b) => a.callsign.localeCompare(b.callsign));
      setUsers(ops);
      const mine = ops.find((u) => u.callsign === span?.callsign);
      if (mine) setUserId(String(mine.id));
    }).catch((e) => setErr(errText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startMs = Date.parse(`${d1}T${t1}:00Z`);
  const endMs = Date.parse(`${d2}T${t2}:00Z`);
  const minDay = dayOf(Date.parse(config!.startUtc));
  const maxDay = dayOf(Date.parse(config!.endUtc) + 1000);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!userId) { setErr(t('err.invalid_user')); return; }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) { setErr(t('err.invalid_time')); return; }
    if (bands.length === 0) { setErr(t('book.pickBand')); return; }
    if (modes.length === 0) { setErr(t('book.pickMode')); return; }
    if (bands.length * modes.length > 12) { setErr(t('err.too_many_combinations')); return; }
    setBusy(true); setErr(null);
    const p: BookingInput = { userId: Number(userId), station, bands, modes, start: toIsoUtc(startMs), end: toIsoUtc(endMs), note };
    try {
      const noteOnly = span && span.station === station && span.bands.join('+') === bands.join('+') && span.modes.join('+') === modes.join('+') &&
        span.startMs === startMs && span.endMs === endMs && users.find((u) => String(u.id) === userId)?.callsign === span.callsign;
      if (noteOnly) updateBookings([], (await api.adminSetNote(span.ids, note)).bookings);
      else {
        const r = span ? await api.adminUpdateBooking(span.ids, p) : await api.adminCreateBooking(p);
        updateBookings(r.removedIds, r.bookings);
      }
      toast(t('toast.saved'));
      onClose();
    } catch (ex) { setErr(errText(ex)); setBusy(false); }
  }
  async function remove() {
    if (!span || !confirm(t('admin.confirmDeleteBooking', { callsign: span.callsign, station: span.station, band: span.bands.map(term).join('+'), mode: span.modes.map(term).join('+') }))) return;
    setBusy(true); setErr(null);
    try { await api.cancel(span.ids); removeIds(span.ids); toast(t('admin.bookingDeleted')); onClose(); }
    catch (ex) { setErr(errText(ex)); setBusy(false); }
  }

  const when = (id: string, label: string, d: string, setD: (v: string) => void, tm: string, setTm: (v: string) => void) => (
    <div className="field when-row">
      <div>
        <label htmlFor={`${id}-d`}>{t(label === 'start' ? 'admin.startDate' : 'admin.endDate')}</label>
        <input id={`${id}-d`} type="date" min={minDay} max={maxDay} value={d} onChange={(e) => setD(e.target.value)} required />
      </div>
      <div>
        <label htmlFor={`${id}-t`}>{t(label === 'start' ? 'admin.startTime' : 'admin.endTime')}</label>
        <select id={`${id}-t`} value={tm} onChange={(e) => setTm(e.target.value)}>
          {TIMES.map((x) => <option key={x}>{x}</option>)}
        </select>
      </div>
    </div>
  );

  return (
    <Modal title={span ? t('admin.editBooking') : t('admin.newBooking')} onClose={onClose}>
      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="ab-user">{t('admin.operator')}</label>
          <select id="ab-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">{t('admin.chooseOperator')}</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.callsign}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="ab-station">{t('book.station', { callsigns: config!.callsigns.join(' / ') })}</label>
          <select id="ab-station" value={station} onChange={(e) => setStation(e.target.value)}>
            {config!.callsigns.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <BandPicker value={bands} onChange={setBands} />
        <ModePicker value={modes} onChange={setModes} />
        {when('ab-s', 'start', d1, setD1, t1, setT1)}
        {when('ab-e', 'end', d2, setD2, t2, setT2)}
        <div className="field">
          <label htmlFor="ab-note">{t('note.label')}</label>
          <textarea id="ab-note" maxLength={200} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="hint">{t('note.hint')}</p>
        </div>
        <ModalActions error={err}>
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          {span && <button type="button" className="btn danger" onClick={remove} disabled={busy}>{t('admin.delete')}</button>}
          <button className="btn primary" disabled={busy}>{busy ? t('common.wait') : t('common.save')}</button>
        </ModalActions>
      </form>
    </Modal>
  );
}
