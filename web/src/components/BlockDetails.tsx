import { Modal, ModalActions } from './Modal';
import { BandChip } from './BandChip';
import { useApp } from '../lib/state';
import { useI18n } from '../i18n';
import { fmtLocalRange, fmtUtcRange } from '../lib/time';
import { groupPairs, type Span } from '../lib/spans';

/** Everything about one booking, readable however narrow its block is; the note is plain text (React escapes it). */
export function BlockDetails({ span, onClose, onBookOther, onManage, onEdit }: {
  span: Span;
  onClose: () => void;
  onBookOther?: () => void;
  onManage?: () => void;
  onEdit?: () => void;
}) {
  const { localTz, config } = useApp();
  const groups = groupPairs(span.pairs, config?.bands, config?.modes);
  const { t } = useI18n();
  return (
    <Modal title={t('details.title')} onClose={onClose}>
      <dl className="details">
        <dt>{t('details.operator')}</dt><dd className="mono">{span.callsign}</dd>
        <dt>{t('book.callsign')}</dt><dd className="mono">{span.station}</dd>
        {groups.length === 1 ? (
          <>
            <dt>{t(span.bands.length > 1 ? 'details.bands' : 'details.band')}</dt><dd className="chip-list">{span.bands.map((b) => <BandChip key={b} band={b} />)}</dd>
            <dt>{t(span.modes.length > 1 ? 'details.modes' : 'details.mode')}</dt><dd><BandChip bands={[span.band]} modes={span.modes} expand modesOnly /></dd>
          </>
        ) : (
          <><dt>{t('details.combos')}</dt><dd className="chip-list"><BandChip pairs={span.pairs} expand /></dd></>
        )}
        <dt>{t('details.time')}</dt>
        <dd>
          <div>{fmtUtcRange(span.startMs, span.endMs)}</div>
          <div className="muted">{t('book.local', { range: fmtLocalRange(span.startMs, span.endMs, localTz) })}</div>
        </dd>
        {span.note && (<><dt>{t('note.label')}</dt><dd className="note-text">{span.note}</dd></>)}
      </dl>
      {onBookOther && <button type="button" className="btn primary wrap" onClick={onBookOther}>{t('details.bookOther')}</button>}
      <ModalActions>
        <button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>
        {onManage && <button type="button" className="btn" onClick={onManage}>{t('slots.manage')}</button>}
        {onEdit && <button type="button" className="btn" onClick={onEdit}>{t('admin.edit')}</button>}
      </ModalActions>
    </Modal>
  );
}
