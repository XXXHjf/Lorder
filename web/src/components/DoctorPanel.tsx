import type { DoctorReport, ToolCheck } from '../../../src/runner/types.js';
import type { UiDictionary } from '../i18n.js';

interface DoctorPanelProps {
  report: DoctorReport | null;
  loading: boolean;
  error: string | null;
  t: UiDictionary;
  onRefresh: () => void;
}

type ToolDisplayKey = keyof UiDictionary['doctor']['toolNames'];

function ToolCard({
  label,
  check,
  t,
}: {
  label: string;
  check: ToolCheck;
  t: UiDictionary;
}) {
  return (
    <article className="panel-card doctor-card">
      <div className="worker-card-header">
        <h3>{label}</h3>
        <span className={`status-pill ${check.available ? 'status-pill--ready' : 'status-pill--missing'}`}>
          {check.available ? t.doctor.ready : t.doctor.unavailable}
        </span>
      </div>
      <dl className="doctor-meta">
        <div>
          <dt>{t.doctor.sourceLabel}</dt>
          <dd>{t.doctor.sources[check.source]}</dd>
        </div>
        <div>
          <dt>{t.doctor.versionLabel}</dt>
          <dd className="mono-cell">{check.version ?? '—'}</dd>
        </div>
        <div>
          <dt>{t.doctor.executableLabel}</dt>
          <dd className="mono-cell">{check.executable ?? '—'}</dd>
        </div>
        <div>
          <dt>{t.doctor.detailsLabel}</dt>
          <dd>{check.details}</dd>
        </div>
      </dl>
    </article>
  );
}

export function DoctorPanel({ report, loading, error, t, onRefresh }: DoctorPanelProps) {
  const entries: Array<{ key: ToolDisplayKey; check: ToolCheck }> = report
    ? [
        { key: 'node', check: report.node },
        { key: 'git', check: report.git },
        { key: 'codex', check: report.workers.codex },
        { key: 'claude-code', check: report.workers['claude-code'] },
        { key: 'custom', check: report.workers.custom },
      ]
    : [];

  return (
    <section className="panel-stack" aria-labelledby="doctor-heading">
      <div className="panel-card">
        <div className="panel-header-row">
          <div>
            <h2 id="doctor-heading">{t.doctor.heading}</h2>
            <p className="muted-copy">{t.doctor.lead}</p>
          </div>
          <button type="button" className="btn btn-secondary" disabled={loading} onClick={onRefresh}>
            {loading ? t.doctor.checking : t.doctor.rerunButton}
          </button>
        </div>

        {report && (
          <div className="doctor-summary-bar">
            <span>
              <strong>{t.doctor.platformLabel}:</strong> {report.platform} / {report.arch}
            </span>
            <span>
              <strong>{t.doctor.checkedAtLabel}:</strong> {report.checkedAt}
            </span>
          </div>
        )}

        {error && (
          <div className="banner banner--error" role="alert">
            {error}
          </div>
        )}
      </div>

      {report && (
        <div className="doctor-grid">
          {entries.map(({ key, check }) => (
            <ToolCard key={key} label={t.doctor.toolNames[key]} check={check} t={t} />
          ))}
        </div>
      )}
    </section>
  );
}
