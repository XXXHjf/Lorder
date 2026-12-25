import { MODEL_PRESETS } from '../../../src/config/presets.js';
import {
  EFFORT_LEVELS,
  SERVICE_TIERS,
  WORKER_ADAPTER_IDS,
  type EffortLevel,
  type LorderConfig,
  type ServiceTier,
  type WorkerAdapterId,
} from '../../../src/config/schema.js';
import type { UiDictionary } from '../i18n.js';

interface WorkersPanelProps {
  config: LorderConfig;
  t: UiDictionary;
  onChange: (next: LorderConfig) => void;
}

const CUSTOM_SENTINEL = '__custom__';
const CLI_WORKERS = WORKER_ADAPTER_IDS.filter((id) => id !== 'custom');
type CliWorkerId = (typeof CLI_WORKERS)[number];

interface ModelPickerProps {
  label: string;
  presetLabel: string;
  customOptionLabel: string;
  placeholder: string;
  value: string;
  presets: readonly string[];
  inputTestId: string;
  onChange: (nextValue: string) => void;
}

function ModelPicker({
  label,
  presetLabel,
  customOptionLabel,
  placeholder,
  value,
  presets,
  inputTestId,
  onChange,
}: ModelPickerProps) {
  const matchedPreset = presets.includes(value) ? value : CUSTOM_SENTINEL;

  return (
    <div className="model-picker">
      <div className="field-label">{label}</div>
      <div className="model-picker-controls">
        <select
          aria-label={`${label} (${presetLabel})`}
          value={matchedPreset}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (next !== CUSTOM_SENTINEL) {
              onChange(next);
            }
          }}
        >
          {presets.map((preset) => (
            <option key={preset} value={preset}>
              {preset}
            </option>
          ))}
          <option value={CUSTOM_SENTINEL}>{customOptionLabel}</option>
        </select>
        <input
          type="text"
          aria-label={label}
          data-testid={inputTestId}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      </div>
    </div>
  );
}

export function WorkersPanel({ config, t, onChange }: WorkersPanelProps) {
  const { workers, guardrails } = config;

  function updateCliWorker(id: CliWorkerId, patch: Partial<LorderConfig['workers'][CliWorkerId]>) {
    onChange({
      ...config,
      workers: { ...workers, [id]: { ...workers[id], ...patch } },
    });
  }

  function updateCustom(patch: Partial<LorderConfig['workers']['custom']>) {
    onChange({
      ...config,
      workers: { ...workers, custom: { ...workers.custom, ...patch } },
    });
  }

  return (
    <section className="panel-stack" aria-labelledby="workers-heading">
      <div className="panel-card">
        <div className="panel-header-row">
          <div>
            <h2 id="workers-heading">{t.workers.heading}</h2>
            <p className="muted-copy">{t.workers.lead}</p>
          </div>

          <label className="inline-select-field">
            <span className="field-label">{t.workers.defaultWorkerLabel}</span>
            <select
              value={config.defaultWorker}
              onChange={(event) => {
                const nextWorker = event.currentTarget.value as WorkerAdapterId;
                onChange({ ...config, defaultWorker: nextWorker });
              }}
            >
              {WORKER_ADAPTER_IDS.map((id) => (
                <option key={id} value={id}>
                  {t.workers.workerNames[id]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="workers-grid">
        {CLI_WORKERS.map((id) => {
          const worker = workers[id];
          const testIdPrefix = id === 'claude-code' ? 'claude' : id;
          return (
            <article key={id} className="panel-card worker-card">
              <div className="worker-card-header">
                <h3>{t.workers.workerNames[id]}</h3>
                <label className="switch-inline">
                  <span>{t.workers.enabledLabel}</span>
                  <input
                    type="checkbox"
                    {...({ switch: '' } as Record<string, string>)}
                    checked={worker.enabled}
                    onChange={(event) => updateCliWorker(id, { enabled: event.currentTarget.checked })}
                  />
                </label>
              </div>

              <ModelPicker
                label={t.workers.defaultModelLabel}
                presetLabel={t.workers.modelPresetLabel}
                customOptionLabel={t.workers.modelCustomOption}
                placeholder={t.workers.customModelInputPlaceholder}
                value={worker.defaultModel}
                presets={MODEL_PRESETS[id]}
                inputTestId={`${testIdPrefix}-default-model`}
                onChange={(defaultModel) => updateCliWorker(id, { defaultModel })}
              />

              <label className="text-field">
                <span className="field-label">{t.workers.defaultEffortLabel}</span>
                <select
                  value={worker.defaultEffort}
                  onChange={(event) => updateCliWorker(id, { defaultEffort: event.currentTarget.value as EffortLevel })}
                >
                  {EFFORT_LEVELS.map((effort) => (
                    <option key={effort} value={effort}>{t.workers.efforts[effort]}</option>
                  ))}
                </select>
              </label>

              <ModelPicker
                label={t.workers.escalationModelLabel}
                presetLabel={t.workers.modelPresetLabel}
                customOptionLabel={t.workers.modelCustomOption}
                placeholder={t.workers.customModelInputPlaceholder}
                value={worker.escalationModel}
                presets={MODEL_PRESETS[id]}
                inputTestId={`${testIdPrefix}-escalation-model`}
                onChange={(escalationModel) => updateCliWorker(id, { escalationModel })}
              />

              <label className="text-field">
                <span className="field-label">{t.workers.escalationEffortLabel}</span>
                <select
                  value={worker.escalationEffort}
                  onChange={(event) => updateCliWorker(id, { escalationEffort: event.currentTarget.value as EffortLevel })}
                >
                  {EFFORT_LEVELS.map((effort) => (
                    <option key={effort} value={effort}>{t.workers.efforts[effort]}</option>
                  ))}
                </select>
              </label>

              <label className="text-field">
                <span className="field-label">{t.workers.binaryPathLabel}</span>
                <input
                  type="text"
                  value={worker.binaryPath}
                  placeholder={t.workers.binaryPathPlaceholder}
                  onChange={(event) => updateCliWorker(id, { binaryPath: event.currentTarget.value })}
                />
              </label>
            </article>
          );
        })}

        <article className="panel-card worker-card">
          <div className="worker-card-header">
            <h3>{t.workers.workerNames.custom}</h3>
            <label className="switch-inline">
              <span>{t.workers.enabledLabel}</span>
              <input
                type="checkbox"
                {...({ switch: '' } as Record<string, string>)}
                checked={workers.custom.enabled}
                onChange={(event) => updateCustom({ enabled: event.currentTarget.checked })}
              />
            </label>
          </div>

          {workers.custom.enabled && workers.custom.command.trim() === '' && (
            <div className="inline-warning" role="status">
              {t.workers.customMissingCommandWarning}
            </div>
          )}

          <label className="text-field">
            <span className="field-label">{t.workers.customCommandLabel}</span>
            <input
              type="text"
              value={workers.custom.command}
              placeholder={t.workers.customCommandPlaceholder}
              onChange={(event) => updateCustom({ command: event.currentTarget.value })}
            />
          </label>

          <label className="text-field">
            <span className="field-label">{t.workers.customArgsLabel}</span>
            <textarea
              rows={3}
              value={workers.custom.argsTemplate.join('\n')}
              onChange={(event) => {
                const tokens = event.currentTarget.value
                  .split(/\r?\n/)
                  .map((line) => line.trim())
                  .filter(Boolean);
                updateCustom({ argsTemplate: tokens });
              }}
            />
            <span className="field-hint">{t.workers.customArgsHint}</span>
          </label>

          <ModelPicker
            label={t.workers.defaultModelLabel}
            presetLabel={t.workers.modelPresetLabel}
            customOptionLabel={t.workers.modelCustomOption}
            placeholder={t.workers.customModelInputPlaceholder}
            value={workers.custom.defaultModel}
            presets={MODEL_PRESETS.custom}
            inputTestId="custom-default-model"
            onChange={(defaultModel) => updateCustom({ defaultModel })}
          />

          <ModelPicker
            label={t.workers.escalationModelLabel}
            presetLabel={t.workers.modelPresetLabel}
            customOptionLabel={t.workers.modelCustomOption}
            placeholder={t.workers.customModelInputPlaceholder}
            value={workers.custom.escalationModel}
            presets={MODEL_PRESETS.custom}
            inputTestId="custom-escalation-model"
            onChange={(escalationModel) => updateCustom({ escalationModel })}
          />
        </article>
      </div>

      <div className="panel-card">
        <h3>{t.workers.guardrailsHeading}</h3>
        <div className="guardrails-layout">
          <label className="text-field">
            <span className="field-label">{t.workers.serviceTierLabel}</span>
            <select
              value={guardrails.serviceTier}
              onChange={(event) =>
                onChange({
                  ...config,
                  guardrails: { ...guardrails, serviceTier: event.currentTarget.value as ServiceTier },
                })
              }
            >
              {SERVICE_TIERS.map((tier) => (
                <option key={tier} value={tier}>
                  {t.workers.serviceTiers[tier]}
                </option>
              ))}
            </select>
          </label>

          <div className="switch-grid">
            <label className="switch-row">
              <span>{t.workers.disableHeavyDesktopPlugins}</span>
              <input
                type="checkbox"
                {...({ switch: '' } as Record<string, string>)}
                checked={guardrails.disableHeavyDesktopPlugins}
                onChange={(event) =>
                  onChange({
                    ...config,
                    guardrails: { ...guardrails, disableHeavyDesktopPlugins: event.currentTarget.checked },
                  })
                }
              />
            </label>

            <label className="switch-row">
              <span>{t.workers.worktreeIsolation}</span>
              <input
                type="checkbox"
                {...({ switch: '' } as Record<string, string>)}
                checked={guardrails.worktreeIsolation}
                onChange={(event) =>
                  onChange({
                    ...config,
                    guardrails: { ...guardrails, worktreeIsolation: event.currentTarget.checked },
                  })
                }
              />
            </label>

            <label className="switch-row">
              <span>{t.workers.forbidEscalationXhigh}</span>
              <input
                type="checkbox"
                {...({ switch: '' } as Record<string, string>)}
                checked={guardrails.forbidEscalationXhigh}
                onChange={(event) =>
                  onChange({
                    ...config,
                    guardrails: { ...guardrails, forbidEscalationXhigh: event.currentTarget.checked },
                  })
                }
              />
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
