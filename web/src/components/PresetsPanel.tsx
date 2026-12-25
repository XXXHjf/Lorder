import { useState, type FormEvent } from 'react';
import { EFFORT_LEVELS, HOST_TARGETS, type EffortLevel, type HostTarget, type LorderConfig } from '../../../src/config/schema.js';
import type { MachineAuditReport, PresetRecord, PresetStore } from '../../../src/presets/index.js';
import type { UiDictionary } from '../i18n.js';

interface PresetsPanelProps {
  config: LorderConfig;
  store: Pick<PresetStore, 'activePresetId' | 'presets'> | null;
  audit: MachineAuditReport | null;
  busy: boolean;
  checking: boolean;
  dirty: boolean;
  t: UiDictionary;
  onApply: (id: string) => void;
  onDelete: (id: string) => void;
  onSave: (preset: PresetRecord) => void;
  onRefresh: () => void;
}

type Activation = PresetRecord['activation'];
const activationChoices = {
  antigravity: { plugins: ['lorder', 'legacy-codex-commander'], codexRoles: ['worker', 'none'] },
  codex: { plugins: ['disabled'], codexRoles: ['commander'] },
  'claude-code': { plugins: ['disabled'], codexRoles: ['none', 'worker'] },
  cursor: { plugins: ['disabled'], codexRoles: ['none', 'worker'] },
} as const satisfies Record<HostTarget, {
  plugins: readonly Activation['antigravityPlugin'][];
  codexRoles: readonly Activation['codexRole'][];
}>;

function AuditBadge({ ok, labels }: { ok: boolean; labels: UiDictionary['presets'] }) {
  return (
    <span className={`status-pill ${ok ? 'status-pill--ready' : 'status-pill--error'}`}>
      {ok ? labels.auditPassed : labels.auditFailed}
    </span>
  );
}

function auditValue(value: unknown) {
  if (value == null) return '—';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function PresetsPanel({ config, store, audit, busy, checking, dirty, t, onApply, onDelete, onSave, onRefresh }: PresetsPanelProps) {
  const labels = t.presets;
  const [commanderHost, setCommanderHost] = useState<HostTarget>(config.defaultWorker === 'antigravity' ? 'codex' : 'antigravity');
  const { plugins, codexRoles } = activationChoices[commanderHost];
  const workerConflict = config.defaultWorker === commanderHost;
  const hasPresets = !!store?.presets.length;
  const [presetId, setPresetId] = useState('');
  const id = presetId.trim();
  const duplicate = store?.presets.some((preset) => preset.id === id);
  const cannotCreate = !store || workerConflict || duplicate;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cannotCreate || busy) return;

    const fields = new FormData(event.currentTarget);
    const model = String(fields.get('commanderModel')).trim() || undefined;
    const effort = (fields.get('commanderEffort') as EffortLevel | '') || undefined;
    onSave({
      id,
      name: String(fields.get('name')).trim(),
      description: String(fields.get('description')).trim(),
      commander: { host: commanderHost, model, effort },
      activation: {
        antigravityPlugin: (fields.get('antigravityPlugin') as Activation['antigravityPlugin'] | null) ?? plugins[0],
        codexRole: (fields.get('codexRole') as Activation['codexRole'] | null) ?? codexRoles[0],
        codexConfigModel: commanderHost === 'codex' ? model : String(fields.get('codexConfigModel')).trim() || undefined,
        codexConfigEffort: commanderHost === 'codex' ? effort : (fields.get('codexConfigEffort') as EffortLevel | '') || undefined,
      },
      config,
      updatedAt: new Date().toISOString(),
    });
  }

  return (
    <div className="panel-stack">
      <section className="panel-card" aria-labelledby="presets-heading">
        <h2 id="presets-heading">{labels.heading}</h2>
        {!hasPresets && <p className="muted-copy">{store ? labels.empty : labels.unavailable}</p>}
        {dirty && hasPresets && <p className="inline-warning">{labels.replaceDraft}</p>}
        {hasPresets && (
          <div className="preset-cards-grid">
            {store?.presets.map(({ id, name, description, commander, activation, config: snapshot }) => {
              const isActive = store.activePresetId === id;
              const worker = snapshot.workers[snapshot.defaultWorker];
              const model = commander.host === 'codex' ? activation.codexConfigModel : commander.model;
              const effort = commander.host === 'codex' ? activation.codexConfigEffort : commander.effort;
              return (
                <article key={id} className={`preset-card${isActive ? ' preset-card--active' : ''}`} aria-label={name}>
                  <div className="preset-card-heading">
                    <div>
                      <h3>{name}</h3>
                      <code className="preset-id">{id}</code>
                    </div>
                    {isActive && <span className="status-pill status-pill--active">{labels.active}</span>}
                  </div>
                  {description && <p className="muted-copy">{description}</p>}
                  <dl className="preset-route">
                    <div>
                      <dt>{t.delegation.routes.commander}</dt>
                      <dd>{t.preview.hosts[commander.host]} · {model ?? labels.noOverride}{effort && ` · ${t.workers.efforts[effort]}`}</dd>
                    </div>
                    <div>
                      <dt><span className="preset-route-arrow" aria-hidden="true">→</span>{t.delegation.routes.worker}</dt>
                      <dd>{t.workers.workerNames[snapshot.defaultWorker]} · {worker.defaultModel} · {t.workers.efforts[worker.defaultEffort]}</dd>
                    </div>
                  </dl>
                  <div className="preset-card-actions">
                    <span className="status-pill status-pill--missing">
                      {snapshot.delegation.strategy === 'adaptive'
                        ? t.delegation.strategies.adaptive
                        : t.delegation.levelLabels[snapshot.delegation.level]}
                    </span>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onApply(id)}>{labels.apply}</button>
                    <button type="button" className="btn btn-secondary" disabled={busy || isActive} onClick={() => onDelete(id)}>{labels.delete}</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel-card" aria-labelledby="machine-audit-heading">
        <div className="panel-header-row">
          <div>
            <h2 id="machine-audit-heading">{labels.auditHeading}</h2>
            {audit && <AuditBadge ok={audit.ok} labels={labels} />}
          </div>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onRefresh}>
            {checking ? labels.auditChecking : labels.auditRefresh}
          </button>
        </div>
        {audit ? (
          <>
            <p className="audit-timestamp muted-copy">
              {t.doctor.checkedAtLabel} <time dateTime={audit.checkedAt}>{audit.checkedAt}</time>
            </p>
            <ul className="audit-list">
              {audit.checks.map(({ id, label, ok, expected, actual }) => (
                <li key={id} className="audit-row">
                  <div className="audit-check-title">
                    <h3>{labels.auditChecks[id] ?? label}</h3>
                    <AuditBadge ok={ok} labels={labels} />
                  </div>
                  <dl className="audit-values">
                    <div><dt>{labels.auditExpected}</dt><dd><code>{auditValue(expected)}</code></dd></div>
                    <div><dt>{labels.auditObserved}</dt><dd><code>{auditValue(actual)}</code></dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="muted-copy">{labels.auditUnavailable}</p>}
      </section>

      <section className="panel-card" aria-labelledby="preset-form-heading">
        <h2 id="preset-form-heading">{labels.formHeading}</h2>
        <form onSubmit={handleSubmit} aria-labelledby="preset-form-heading">
          <fieldset className="preset-form-grid" disabled={busy}>
            <div className="text-field">
              <label htmlFor="preset-id" className="field-label">{labels.id}</label>
              <input id="preset-id" name="id" required maxLength={64} aria-describedby="preset-id-hint"
                value={presetId} aria-invalid={duplicate} onChange={(event) => setPresetId(event.currentTarget.value)} />
              <span id="preset-id-hint" className={duplicate ? 'inline-warning' : 'field-hint'}>
                {duplicate ? labels.duplicateId : labels.idHint}
              </span>
            </div>
            <label className="text-field">
              <span className="field-label">{labels.name}</span>
              <input name="name" required maxLength={100} />
            </label>
            <label className="text-field preset-form-wide">
              <span className="field-label">{labels.description}</span>
              <textarea name="description" rows={2} maxLength={400} />
            </label>
            <label className="text-field">
              <span className="field-label">{labels.commanderHost}</span>
              <select
                value={commanderHost}
                aria-invalid={workerConflict}
                aria-describedby={workerConflict ? 'preset-worker-conflict' : undefined}
                onChange={(event) => setCommanderHost(event.currentTarget.value as HostTarget)}
              >
                {HOST_TARGETS.map((host) => <option key={host} value={host}>{t.preview.hosts[host]}</option>)}
              </select>
            </label>
            <label className="text-field">
              <span className="field-label">{labels.commanderEffort}</span>
              <select key={commanderHost} name="commanderEffort">
                <option value="">{labels.noOverride}</option>
                {EFFORT_LEVELS.map((effort) => <option key={effort} value={effort}>{t.workers.efforts[effort]}</option>)}
              </select>
            </label>
            <label className="text-field preset-form-wide">
              <span className="field-label">{labels.commanderModel}</span>
              <input key={commanderHost} name="commanderModel" placeholder={labels.noOverride} aria-describedby="preset-model-hint" />
            </label>
            <span id="preset-model-hint" className="field-hint preset-form-wide">{labels.commanderModelHint}</span>
            <label className="text-field">
              <span className="field-label">{labels.antigravityPlugin}</span>
              <select key={commanderHost} name="antigravityPlugin" disabled={plugins.length === 1}>
                {plugins.map((mode) => <option key={mode} value={mode}>{labels.antigravityPlugins[mode]}</option>)}
              </select>
            </label>
            <label className="text-field">
              <span className="field-label">{labels.codexRole}</span>
              <select key={commanderHost} name="codexRole" disabled={codexRoles.length === 1}>
                {codexRoles.map((role) => <option key={role} value={role}>{labels.codexRoles[role]}</option>)}
              </select>
            </label>
            {commanderHost !== 'codex' && (
              <>
                <label className="text-field">
                  <span className="field-label">{labels.codexConfigModel}</span>
                  <input name="codexConfigModel" placeholder={labels.noOverride} />
                </label>
                <label className="text-field">
                  <span className="field-label">{labels.codexConfigEffort}</span>
                  <select name="codexConfigEffort">
                    <option value="">{labels.noOverride}</option>
                    {EFFORT_LEVELS.map((effort) => <option key={effort} value={effort}>{t.workers.efforts[effort]}</option>)}
                  </select>
                </label>
              </>
            )}
            {workerConflict && <p id="preset-worker-conflict" className="inline-warning preset-form-wide" role="alert">{labels.workerConflict}</p>}
            <div className="preset-form-wide">
              <button type="submit" className="btn btn-primary" disabled={cannotCreate}>{labels.save}</button>
            </div>
          </fieldset>
        </form>
      </section>
    </div>
  );
}
