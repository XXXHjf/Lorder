import { useId, useLayoutEffect, useRef } from 'react';
import {
  applyDelegationPreset,
  updateDelegationDomain,
  updateDelegationThreshold,
} from '../../../src/config/presets.js';
import {
  DELEGATION_STRATEGIES,
  DOMAIN_KEYS,
  PRESET_LEVELS,
  ROUTE_TARGETS,
  type LorderConfig,
  type PresetLevel,
} from '../../../src/config/schema.js';
import type { UiDictionary } from '../i18n.js';

interface DelegationPanelProps {
  config: LorderConfig;
  t: UiDictionary;
  onChange: (next: LorderConfig) => void;
}

const SLIDER_LEVELS: readonly PresetLevel[] = PRESET_LEVELS;

function levelToSliderValue(config: LorderConfig): number {
  if (config.delegation.level !== 'custom') {
    return SLIDER_LEVELS.indexOf(config.delegation.level) + 1;
  }
  const workerCount = DOMAIN_KEYS.filter((key) => config.delegation.domains[key] === 'worker').length;
  if (workerCount <= 2) return 1;
  if (workerCount <= 4) return 2;
  if (workerCount === 5) return 3;
  return 4;
}

function StrictSettings({ config, t, onChange }: DelegationPanelProps) {
  const sliderId = useId();
  const sliderRef = useRef<HTMLInputElement>(null);
  const { delegation } = config;
  const adaptive = delegation.strategy === 'adaptive';
  const sliderValue = levelToSliderValue(config);
  const isCustom = delegation.level === 'custom';

  useLayoutEffect(() => {
    const element = sliderRef.current;
    if (!element) return;
    element.style.setProperty('--attr-min', '1');
    element.style.setProperty('--attr-max', '4');
    element.style.setProperty('--control-value', String(sliderValue));
  }, [sliderValue, adaptive]);

  const counts = DOMAIN_KEYS.reduce(
    (acc, key) => {
      acc[delegation.domains[key]] += 1;
      return acc;
    },
    { commander: 0, worker: 0, auto: 0 },
  );

  const totalDomains = DOMAIN_KEYS.length;
  const commanderPct = Math.round((counts.commander / totalDomains) * 100);
  const workerPct = Math.round((counts.worker / totalDomains) * 100);
  const autoPct = Math.max(0, 100 - commanderPct - workerPct);

  const summaryText = isCustom
    ? t.delegation.formatCustomSummary(counts, delegation.thresholds)
    : t.delegation.presets[delegation.level as PresetLevel].summary;

  const picker = (
    <div className="panel-card">
      <div className="panel-header-row">
        <div>
          {adaptive ? (
            <p className="muted-copy">{t.delegation.strictShortcut}</p>
          ) : (
            <>
              <h3>{t.delegation.heading}</h3>
              <p className="muted-copy">{t.delegation.lead}</p>
            </>
          )}
        </div>
        <span
          className={`status-pill ${adaptive ? 'status-pill--missing' : isCustom ? 'status-pill--custom' : 'status-pill--active'}`}
          data-testid="delegation-level-badge"
        >
          {t.delegation.levelLabels[delegation.level]}
        </span>
      </div>

      <div className="slider-card">
        <div className="slider-label-row">
          <label htmlFor={sliderId} className="field-label">
            {t.delegation.sliderLabel}
          </label>
          <span className="mono-chip">
            {isCustom ? t.delegation.customBadge : t.delegation.presets[delegation.level as PresetLevel].ratio}
          </span>
        </div>

        <input
          ref={sliderRef}
          id={sliderId}
          type="range"
          min={1}
          max={4}
          step={1}
          value={sliderValue}
          aria-valuetext={t.delegation.levelLabels[delegation.level]}
          onChange={(event) => {
            const idx = Number(event.currentTarget.value) - 1;
            const nextLevel = SLIDER_LEVELS[idx] ?? 'L2';
            event.currentTarget.style.setProperty('--control-value', event.currentTarget.value);
            onChange(applyDelegationPreset(config, nextLevel));
          }}
        />

        <div className="preset-grid" role="group" aria-label={t.delegation.presetActiveBadge}>
          {PRESET_LEVELS.map((preset) => {
            const selected = !adaptive && delegation.level === preset;
            return (
              <button
                key={preset}
                type="button"
                className={`preset-btn ${selected ? 'is-selected' : ''}`}
                aria-pressed={selected}
                onClick={() => onChange(applyDelegationPreset(config, preset))}
              >
                <span className="preset-btn-title">{t.delegation.presets[preset].name}</span>
                <span className="preset-btn-ratio">{t.delegation.presets[preset].ratio}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (adaptive) {
    return (
      <details>
        <summary>{t.delegation.strategies.strict} · {t.delegation.levelLabels[delegation.level]}</summary>
        {picker}
      </details>
    );
  }

  return (
    <>
      {picker}
      <div className="panel-card">
        <div className="split-meter" aria-label={t.delegation.splitTitle}>
          <div className="split-meter-header">
            <span className="field-label">{t.delegation.splitTitle}</span>
            <span className="split-legend">
              <span>{t.delegation.commanderShare}: {counts.commander}</span>
              <span>{t.delegation.workerShare}: {counts.worker}</span>
              <span>{t.delegation.autoShare}: {counts.auto}</span>
            </span>
          </div>
          <div className="split-bar" role="img" aria-label={`${commanderPct}% ${t.delegation.commanderShare}, ${workerPct}% ${t.delegation.workerShare}, ${autoPct}% ${t.delegation.autoShare}`}>
            {commanderPct > 0 && <div className="split-seg split-seg--commander" style={{ width: `${commanderPct}%` }} />}
            {workerPct > 0 && <div className="split-seg split-seg--worker" style={{ width: `${workerPct}%` }} />}
            {autoPct > 0 && <div className="split-seg split-seg--auto" style={{ width: `${autoPct}%` }} />}
          </div>
        </div>

        <div className="summary-callout">
          <strong>{t.delegation.summaryTitle}:</strong> {summaryText}
        </div>
      </div>

      <div className="two-col-grid">
        <div className="panel-card">
          <h3>{t.delegation.domainsHeading}</h3>
          <div className="domain-list">
            {DOMAIN_KEYS.map((domainKey) => {
              const currentTarget = delegation.domains[domainKey];
              const domainCopy = t.delegation.domains[domainKey];
              return (
                <div className="domain-row" key={domainKey}>
                  <div className="domain-meta">
                    <div className="domain-title">{domainCopy.label}</div>
                    <div className="domain-hint">{domainCopy.hint}</div>
                  </div>
                  <div className="segmented-control" role="group" aria-label={domainCopy.label}>
                    {ROUTE_TARGETS.map((target) => (
                      <button
                        key={target}
                        type="button"
                        className={`seg-btn ${currentTarget === target ? 'is-active' : ''}`}
                        aria-pressed={currentTarget === target}
                        onClick={() => onChange(updateDelegationDomain(config, domainKey, target))}
                      >
                        {t.delegation.routes[target]}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="panel-card">
          <h3>{t.delegation.thresholdsHeading}</h3>
          <div className="threshold-grid">
            {(
              [
                ['maxDirectEditLines', 0, 500],
                ['inspectTriggerFiles', 1, 50],
                ['inspectMaxSummaryLines', 5, 200],
                ['maxRetryAttemptsBeforeHandoff', 0, 10],
              ] as const
            ).map(([key, min, max]) => {
              const inputId = `${sliderId}-threshold-${key}`;
              const hintId = `${sliderId}-hint-${key}`;
              return (
                <div className="number-field" key={key}>
                  <label htmlFor={inputId} className="field-label">
                    {t.delegation.thresholds[key].label}
                  </label>
                  <input
                    id={inputId}
                    aria-describedby={hintId}
                    type="number"
                    min={min}
                    max={max}
                    step={1}
                    value={delegation.thresholds[key]}
                    onChange={(event) => {
                      const raw = Number(event.currentTarget.value);
                      if (!Number.isFinite(raw)) return;
                      const clamped = Math.min(max, Math.max(min, Math.trunc(raw)));
                      onChange(updateDelegationThreshold(config, key, clamped));
                    }}
                  />
                  <span id={hintId} className="field-hint">{t.delegation.thresholds[key].hint}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}

export function DelegationPanel(props: DelegationPanelProps) {
  const { config, t, onChange } = props;
  const { delegation, review, contracts } = config;
  const strategy = delegation.strategy ?? 'strict';
  const adaptive = strategy === 'adaptive';

  return (
    <section className="panel-stack" aria-labelledby="delegation-heading">
      <div className="panel-card">
        <div className="panel-header-row">
          <h2 id="delegation-heading">{t.delegation.strategyHeading}</h2>
          <div className="segmented-control" role="group" aria-labelledby="delegation-heading">
            {DELEGATION_STRATEGIES.map((option) => (
              <button
                key={option}
                type="button"
                className={`seg-btn ${strategy === option ? 'is-active' : ''}`}
                aria-pressed={strategy === option}
                onClick={() => onChange({ ...config, delegation: { ...delegation, strategy: option } })}
              >
                {t.delegation.strategies[option]}
              </button>
            ))}
          </div>
        </div>
        {adaptive && <p className="muted-copy">{t.delegation.adaptiveLead}</p>}
      </div>
      <StrictSettings {...props} />

      <div className="panel-card">
        <h3>{t.delegation.reviewHeading}</h3>
        <div className="switch-list">
          <label className="switch-row">
            <span>{t.delegation.review.enabled}</span>
            <input
              type="checkbox"
              {...({ switch: '' } as Record<string, string>)}
              checked={review.enabled}
              onChange={(event) =>
                onChange({
                  ...config,
                  review: { ...review, enabled: event.currentTarget.checked },
                })
              }
            />
          </label>

          <label className="switch-row">
            <span>{t.delegation.review.requireOnCriticalPaths}</span>
            <input
              type="checkbox"
              {...({ switch: '' } as Record<string, string>)}
              checked={review.requireOnCriticalPaths}
              onChange={(event) =>
                onChange({
                  ...config,
                  review: { ...review, requireOnCriticalPaths: event.currentTarget.checked },
                })
              }
            />
          </label>
        </div>

        <div className="threshold-grid compact-grid">
          {!adaptive && (
            <>
              <label className="number-field">
                <span className="field-label">{t.delegation.review.minFilesChanged}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={review.minFilesChanged}
                  onChange={(event) => {
                    const value = Math.min(100, Math.max(1, Math.trunc(Number(event.currentTarget.value) || 1)));
                    onChange({ ...config, review: { ...review, minFilesChanged: value } });
                  }}
                />
              </label>
              <label className="number-field">
                <span className="field-label">{t.delegation.review.minNetLinesChanged}</span>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={review.minNetLinesChanged}
                  onChange={(event) => {
                    const value = Math.min(5000, Math.max(1, Math.trunc(Number(event.currentTarget.value) || 1)));
                    onChange({ ...config, review: { ...review, minNetLinesChanged: value } });
                  }}
                />
              </label>
            </>
          )}
          <label className="number-field">
            <span className="field-label">{t.delegation.review.maxRounds}</span>
            <input
              type="number"
              min={1}
              max={5}
              value={review.maxRounds}
              onChange={(event) => {
                const value = Math.min(5, Math.max(1, Math.trunc(Number(event.currentTarget.value) || 1)));
                onChange({ ...config, review: { ...review, maxRounds: value } });
              }}
            />
          </label>
        </div>
      </div>

      <div className="panel-card">
        <h3>{t.delegation.contractsHeading}</h3>
        <div className="switch-grid">
          {(Object.keys(t.delegation.contracts) as Array<keyof LorderConfig['contracts']>).map((key) => (
            <label className="switch-row" key={key}>
              <span>{adaptive && key === 'requireFivePartBrief' ? t.delegation.adaptiveBrief : t.delegation.contracts[key]}</span>
              <input
                type="checkbox"
                {...({ switch: '' } as Record<string, string>)}
                checked={contracts[key]}
                onChange={(event) =>
                  onChange({
                    ...config,
                    contracts: { ...contracts, [key]: event.currentTarget.checked },
                  })
                }
              />
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
